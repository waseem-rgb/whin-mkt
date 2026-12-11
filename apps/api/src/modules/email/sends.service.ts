// M06-03: email sends. A send is set up (brand, approved template version, sender on one of the
// brand's domains, list or segment, offer values), checked (audience breakdown), tried on the team
// ([TEST] emails through the sending gate) and then sent now or scheduled in a chosen time zone,
// optionally with send-time optimisation (WD-39). The dispatcher (send-dispatcher.ts) lists the
// recipients when the time comes and sends them in batches within the provider's limits.
import { LIVE_SENDING_OFF, LiveSendingService } from '../channels/live-sending.service.js';
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import type { Language } from '../../errors/messages.js';
import { AuditService } from '../audit/audit.service.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { BrandKitsService } from '../content/brand-kits.service.js';
import { publicImages } from '../content/public-assets.js';
import { assetIdsOf, readLink } from '../content/email-blocks.js';
import type { TemplateBody } from '../content/template-rules.js';
import type { Category } from '../country-packs/pack-types.js';
import { ROLE_PERMISSIONS } from '../identity/permissions.js';
import { can, type CompanyContext, mayUseBrand } from '../identity/session-context.js';
import { SegmentsService } from '../segments/segments.service.js';
import { ChannelsService, type ConfigRow } from './channels.service.js';
import { EMAIL_DELIVERY, EMAIL_LIVE_CALLS_OFF, type EmailDelivery, emailLiveCallsAllowed } from './delivery.js';
import { maskEmail } from './events.service.js';
import { adapterFor } from './providers/registry.js';
import { mockAdapter } from './providers/smtp.js';
import type { OutgoingEmail, SmtpMessageSpec } from './providers/types.js';
import { type RenderKit, renderFor, valuesFor } from './send-render.js';
import { ComplianceGuardService, type GuardSummary } from '../compliance/compliance-guard.service.js';
import { SendingGateService } from './sending-gate.service.js';
import { mailboxUrl } from '../../mocks.js';
import { SendApprovals } from '../inbox/send-approval.js';
import { ApprovalLimitsService } from '../identity/approval-limits.service.js';
import { emailProviderLocation, processingAllowed, REGION_REFUSED, regionSettings } from '../tenant/data-region.js';

export type SendStatus = 'draft' | 'awaiting_approval' | 'scheduled' | 'sending' | 'sent' | 'cancelled' | 'failed';
export type SendRow = {
  id: string;
  tenant_id: string;
  brand_id: string;
  campaign_id: string | null;
  activity_id: string | null;
  name: string;
  template_id: string;
  template_version: number;
  language: Language;
  category: Category;
  domain_id: string;
  from_local: string;
  from_name: string;
  reply_to: string | null;
  segment_id: string;
  offer_values: Record<string, string>;
  subject: string;
  preheader: string;
  status: SendStatus;
  inbox_request_id: string | null;
  scheduled_at: Date | null;
  time_zone: string;
  send_now: boolean;
  sto: boolean;
  audience: Audience | null;
  started_at: Date | null;
  finished_at: Date | null;
  cancelled_at: Date | null;
  failure: string | null;
  /** M07-08: the Compliance guard over the audience when the send was scheduled. */
  compliance_summary: GuardSummary | null;
  sample: boolean;
  created_by: string | null;
  created_by_name: string;
  created_at: Date;
  updated_at: Date;
};

/** Who in the list or segment gets the email, and why the others do not. */
export type Audience = { members: number; noConsent: number; suppressed: number; sandbox: number; unreachable: number; willSend: number };

const OFFER_KEYS = ['offer_code', 'offer_end_date', 'store_link'] as const;
const INPUT_FIELDS = ['activityId', 'brandId', 'name', 'templateId', 'templateVersion', 'domainId', 'fromLocal', 'fromName', 'replyTo', 'segmentId', 'offer'];
/** At most this many people in one send (larger audiences: later, with a job queue). */
export const MAX_RECIPIENTS = 50_000;

/** A company context for the system (the dispatcher): every brand, read-only use. */
export function systemCompany(tenantId: string, userId: string | null): CompanyContext {
  return { tenantId, role: 'owner', userId: userId ?? '00000000-0000-0000-0000-000000000000', userName: 'WHIN-MKT', permissions: [...ROLE_PERMISSIONS.owner], brandIds: null };
}

export function validTimeZone(zone: unknown): zone is string {
  if (typeof zone !== 'string' || !zone || zone.length > 64) return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/** "2026-12-10T09:30" in a time zone → the instant (DST-safe: two passes of the zone's offset). */
export function zonedInstant(local: string, zone: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(local);
  if (!match) return null;
  const [, y, mo, d, h, mi] = match.map(Number) as number[];
  const wall = Date.UTC(y!, mo! - 1, d!, h!, mi!);
  const offset = (at: number) => {
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
        .formatToParts(new Date(at))
        .map((part) => [part.type, part.value]),
    );
    return Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute)) - at;
  };
  let guess = wall - offset(wall);
  guess = wall - offset(guess);
  const back = new Date(guess);
  return Number.isNaN(back.getTime()) || mo! < 1 || mo! > 12 || d! < 1 || d! > 31 || h! > 23 || mi! > 59 ? null : back;
}

/** The instant as "YYYY-MM-DDTHH:mm" in a time zone. */
export function localOf(at: Date, zone: string): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(at).map((part) => [part.type, part.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

type Input = {
  activityId: string | null;
  brandId: string;
  name: string;
  templateId: string;
  templateVersion: number;
  domainId: string;
  fromLocal: string;
  fromName: string;
  replyTo: string | null;
  segmentId: string;
  offer: Record<string, string>;
};

@Injectable()
export class SendsService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(SendingGateService) private readonly gate: SendingGateService,
    @Inject(ChannelsService) private readonly channels: ChannelsService,
    @Inject(EMAIL_DELIVERY) private readonly delivery: EmailDelivery,
    @Inject(BrandKitsService) private readonly kits: BrandKitsService,
    @Inject(SegmentsService) private readonly segments: SegmentsService,
    @Inject(ComplianceGuardService) private readonly guard: ComplianceGuardService,
    @Inject(ApprovalLimitsService) private readonly limits: ApprovalLimitsService,
    @Inject(SendApprovals) private readonly approvals: SendApprovals,
    @Inject(LiveSendingService) private readonly live: LiveSendingService,
  ) {}

  // ------------------------------------------------------------ reading

  private async companyInfo(client: pg.PoolClient) {
    const { rows } = await client.query<{ time_zone: string; country: string }>('SELECT time_zone, country FROM tenant.companies');
    return rows[0]!;
  }

  /** Everything the set-up page offers: brands with domains, approved email templates, lists and segments, the team. */
  async options(company: CompanyContext, query: Record<string, unknown>) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const info = await this.companyInfo(client);
      const brands = await client.query<{ id: string; name: string }>(
        `SELECT id, name FROM tenant.brands WHERE status = 'active' AND ($1::uuid[] IS NULL OR id = ANY($1::uuid[])) ORDER BY lower(name)`,
        [company.brandIds],
      );
      const ids = brands.rows.map((row) => row.id);
      const domains = await client.query<{ id: string; brand_id: string; domain: string; status: string }>(`SELECT id, brand_id, domain, status FROM email.sending_domains WHERE brand_id = ANY($1::uuid[]) ORDER BY domain`, [ids]);
      const configs = await client.query<{ brand_id: string; sandbox: boolean; mode: string; status: string }>(`SELECT brand_id, sandbox, mode, status FROM email.provider_configs WHERE brand_id = ANY($1::uuid[])`, [ids]);
      const templates = await client.query<{ id: string; name: string; brand_id: string; language: Language; category: string; version: number; body: TemplateBody }>(
        `SELECT i.id, i.name, i.brand_id, i.language, i.category, v.version, v.body
           FROM content.items i
           JOIN LATERAL (SELECT version, body FROM content.item_versions WHERE item_id = i.id AND status = 'approved' ORDER BY version DESC LIMIT 1) v ON true
          WHERE i.kind = 'template' AND i.channel = 'email' AND i.archived_at IS NULL AND i.brand_id = ANY($1::uuid[])
          ORDER BY lower(i.name)`,
        [ids],
      );
      const lists = await client.query<{ id: string; kind: string; name: string; brand_id: string | null; member_count: number }>(
        `SELECT id, kind, name, brand_id, member_count FROM segments.segments s WHERE status = 'active' AND ($1::uuid[] IS NULL OR s.brand_id = ANY($1::uuid[])) ORDER BY kind, lower(name)`,
        [company.brandIds],
      );
      const team = await client.query<{ id: string; name: string; email: string }>(`SELECT u.id, u.name, lower(u.email) AS email FROM identity.memberships m JOIN identity.users u ON u.id = m.user_id ORDER BY lower(u.name)`);
      let activity = null;
      if (typeof query.activityId === 'string' && query.activityId) activity = await this.activityInfo(client, company, query.activityId);
      return {
        timeZone: info.time_zone,
        brands: brands.rows.map((brand) => {
          const config = configs.rows.find((row) => row.brand_id === brand.id) ?? null;
          return {
            ...brand,
            configured: config !== null,
            sandbox: config?.sandbox ?? true,
            domains: domains.rows.filter((row) => row.brand_id === brand.id).map((row) => ({ id: row.id, domain: row.domain, status: row.status })),
          };
        }),
        templates: templates.rows.map((row) => ({
          id: row.id,
          name: row.name,
          brandId: row.brand_id,
          language: row.language,
          category: row.category,
          version: row.version,
          subject: row.body.subject ?? '',
          preheader: row.body.preheader ?? '',
          blocks: Boolean(row.body.blocks),
        })),
        audiences: lists.rows.map((row) => ({ id: row.id, kind: row.kind, name: row.name, brandId: row.brand_id, memberCount: row.member_count })),
        // Sign-in addresses are personal data: only people who may see contacts get them.
        team: team.rows.map((row) => ({ id: row.id, name: row.name, email: can(company, 'contacts:view') ? row.email : maskEmail(row.email) })),
        activity,
      };
    });
  }

  /** A campaign's email activity the person may see (its campaign's brand and audience). */
  private async activityInfo(client: pg.PoolClient, company: CompanyContext, activityId: string) {
    if (!isUuid(activityId)) throw ApiError.notFound();
    const { rows } = await client.query<{
      id: string;
      name: string;
      type: string;
      status: string;
      starts_at: Date;
      campaign_id: string;
      campaign_name: string;
      campaign_status: string;
      brand_id: string | null;
      segment_ids: string[];
      template_id: string | null;
      template_version: number | null;
    }>(
      `SELECT a.id, a.name, a.type, a.status, a.starts_at, c.id AS campaign_id, c.name AS campaign_name, c.status AS campaign_status, c.brand_id, c.segment_ids,
              u.item_id AS template_id, u.version AS template_version
         FROM campaigns.activities a JOIN campaigns.campaigns c ON c.id = a.campaign_id
         LEFT JOIN content.template_usages u ON u.used_by_type = 'activity' AND u.used_by_id = a.id
        WHERE a.id = $1 AND a.removed_at IS NULL`,
      [activityId],
    );
    const row = rows[0];
    if (!row || (company.brandIds !== null && (row.brand_id === null || !company.brandIds.includes(row.brand_id)))) throw ApiError.notFound();
    if (row.type !== 'email') throw ApiError.invalidFields([{ field: 'activityId', code: 'invalid_choice' }]);
    return {
      id: row.id,
      name: row.name,
      status: row.status,
      startsAt: row.starts_at.toISOString(),
      campaign: { id: row.campaign_id, name: row.campaign_name, status: row.campaign_status, brandId: row.brand_id, segmentIds: row.segment_ids },
      templateId: row.template_id,
      templateVersion: row.template_version,
    };
  }

  /** GET /v1/email/sends?campaignId= */
  async list(company: CompanyContext, query: Record<string, unknown>) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const campaignId = typeof query.campaignId === 'string' && isUuid(query.campaignId) ? query.campaignId : null;
      const { rows } = await client.query<SendRow & { brand_name: string; campaign_name: string | null; activity_name: string | null; sent: number; total: number }>(
        `SELECT s.*, b.name AS brand_name, c.name AS campaign_name, a.name AS activity_name,
                counts.sent, counts.total
           FROM email.sends s JOIN tenant.brands b ON b.id = s.brand_id
           LEFT JOIN campaigns.campaigns c ON c.id = s.campaign_id LEFT JOIN campaigns.activities a ON a.id = s.activity_id
           -- QA-16: a finished send keeps its final totals (migration 1770900000000); only sends still
           -- running are counted live, in one pass.
           LEFT JOIN LATERAL (SELECT (count(*) FILTER (WHERE m.status = 'sent'))::int AS sent, count(*)::int AS total FROM email.send_messages m WHERE m.send_id = s.id AND s.final_total IS NULL) live ON true
           CROSS JOIN LATERAL (SELECT coalesce(s.final_sent, live.sent) AS sent, coalesce(s.final_total, live.total) AS total) counts
          WHERE ($1::uuid[] IS NULL OR s.brand_id = ANY($1::uuid[])) AND ($2::uuid IS NULL OR s.campaign_id = $2)
          ORDER BY coalesce(s.scheduled_at, s.created_at) DESC LIMIT 200`,
        [company.brandIds, campaignId],
      );
      return {
        items: rows.map((row) => ({
          id: row.id,
          name: row.name,
          status: row.status,
          brand: { id: row.brand_id, name: row.brand_name },
          campaign: row.campaign_id ? { id: row.campaign_id, name: row.campaign_name } : null,
          activity: row.activity_id ? { id: row.activity_id, name: row.activity_name } : null,
          scheduledAt: row.scheduled_at?.toISOString() ?? null,
          timeZone: row.time_zone,
          sent: row.sent,
          total: row.total,
        })),
      };
    });
  }

  async row(client: pg.PoolClient, company: CompanyContext, id: string, lock = false): Promise<SendRow> {
    if (!isUuid(id)) throw ApiError.notFound();
    const { rows } = await client.query<SendRow>(`SELECT * FROM email.sends WHERE id = $1${lock ? ' FOR UPDATE' : ''}`, [id]);
    const row = rows[0];
    if (!row || !mayUseBrand(company, row.brand_id)) throw ApiError.notFound();
    return row;
  }

  /** GET /v1/email/sends/:id — the send, its audience (live until it starts) and its progress. */
  async get(company: CompanyContext, id: string) {
    const row = await this.database.inTenant(company.tenantId, (client) => this.row(client, company, id));
    const live = row.status === 'draft' || row.status === 'scheduled' ? await this.audience(company.tenantId, row) : null;
    // A scheduled or sending send of a campaign that is not Scheduled/Running waits for it (WD-39).
    const waitingForCampaign = (row.status === 'scheduled' || row.status === 'sending') && Boolean(row.campaign_id) && !(await this.campaignReady(company.tenantId, row).then(() => true, () => false));
    return this.database.inTenant(company.tenantId, async (client) => {
      const named = await client.query<{ brand: string; template: string | null; domain: string | null; audience: string | null; kind: string | null; campaign: string | null; activity: string | null; version_status: string | null }>(
        `SELECT (SELECT name FROM tenant.brands WHERE id = $1) AS brand, (SELECT name FROM content.items WHERE id = $2) AS template,
                (SELECT domain FROM email.sending_domains WHERE id = $3) AS domain, (SELECT name FROM segments.segments WHERE id = $4) AS audience,
                (SELECT kind FROM segments.segments WHERE id = $4) AS kind, (SELECT name FROM campaigns.campaigns WHERE id = $5) AS campaign,
                (SELECT name FROM campaigns.activities WHERE id = $6) AS activity,
                (SELECT status FROM content.item_versions WHERE item_id = $2 AND version = $7) AS version_status`,
        [row.brand_id, row.template_id, row.domain_id, row.segment_id, row.campaign_id, row.activity_id, row.template_version],
      );
      const n = named.rows[0]!;
      const progress = await client.query<Record<string, number>>(
        `SELECT count(*)::int AS total,
                count(*) FILTER (WHERE status = 'queued')::int AS queued, count(*) FILTER (WHERE status = 'sending')::int AS sending,
                count(*) FILTER (WHERE status = 'sent')::int AS sent, count(*) FILTER (WHERE status = 'failed')::int AS failed,
                count(*) FILTER (WHERE status = 'skipped')::int AS skipped, count(*) FILTER (WHERE status = 'cancelled')::int AS cancelled,
                count(*) FILTER (WHERE outcome = 'delivered' OR opened_at IS NOT NULL)::int AS delivered,
                count(*) FILTER (WHERE outcome IN ('bounced', 'soft_bounced'))::int AS bounced,
                count(*) FILTER (WHERE opened_at IS NOT NULL)::int AS opened, count(*) FILTER (WHERE clicked_at IS NOT NULL)::int AS clicked,
                count(*) FILTER (WHERE outcome = 'complained')::int AS complained, count(*) FILTER (WHERE outcome = 'unsubscribed')::int AS unsubscribed,
                min(due_at) FILTER (WHERE status = 'queued') AS next_due
           FROM email.send_messages WHERE send_id = $1`,
        [row.id],
      );
      const editable = can(company, 'sends:send');
      const { next_due: nextDue, ...counts } = progress.rows[0] as Record<string, number> & { next_due: Date | null };
      return {
        id: row.id,
        name: row.name,
        status: row.status,
        brand: { id: row.brand_id, name: n.brand },
        campaign: row.campaign_id ? { id: row.campaign_id, name: n.campaign } : null,
        activity: row.activity_id ? { id: row.activity_id, name: n.activity } : null,
        template: { id: row.template_id, name: n.template, version: row.template_version, approved: n.version_status === 'approved', language: row.language, category: row.category },
        from: { domainId: row.domain_id, domain: n.domain, local: row.from_local, name: row.from_name, address: `${row.from_local}@${n.domain}` },
        replyTo: row.reply_to,
        audience: { id: row.segment_id, name: n.audience, kind: n.kind },
        offer: row.offer_values,
        subject: row.subject,
        preheader: row.preheader,
        scheduledAt: row.scheduled_at?.toISOString() ?? null,
        scheduledLocal: row.scheduled_at ? localOf(row.scheduled_at, row.time_zone) : null,
        timeZone: row.time_zone,
        sendNow: row.send_now,
        sto: row.sto,
        breakdown: live ?? row.audience,
        progress: { ...counts, nextDue: nextDue ? new Date(nextDue).toISOString() : null },
        startedAt: row.started_at?.toISOString() ?? null,
        finishedAt: row.finished_at?.toISOString() ?? null,
        cancelledAt: row.cancelled_at?.toISOString() ?? null,
        failure: row.failure,
        compliance: row.compliance_summary,
        waitingForCampaign,
        createdBy: row.created_by_name,
        createdAt: row.created_at.toISOString(),
        can: {
          edit: editable && row.status === 'draft',
          schedule: editable && row.status === 'draft',
          cancel: editable && (row.status === 'awaiting_approval' || row.status === 'scheduled' || row.status === 'sending'),
          test: editable && row.status !== 'cancelled',
          seeAddresses: can(company, 'contacts:view'),
        },
      };
    });
  }

  /** GET /v1/email/sends/:id/messages?status= — recipients (addresses masked without contacts:view). */
  async messages(company: CompanyContext, id: string, query: Record<string, unknown>) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const send = await this.row(client, company, id);
      const status = typeof query.status === 'string' && ['queued', 'sending', 'sent', 'failed', 'skipped', 'cancelled'].includes(query.status) ? query.status : null;
      const { rows } = await client.query<{ id: string; email: string; status: string; reason: string | null; due_at: Date; sent_at: Date | null; attempts: number; outcome: string | null; opened_at: Date | null; clicked_at: Date | null }>(
        `SELECT id, email, status, reason, due_at, sent_at, attempts, outcome, opened_at, clicked_at FROM email.send_messages
          WHERE send_id = $1 AND ($2::text IS NULL OR status = $2) ORDER BY coalesce(sent_at, due_at) DESC, email LIMIT 200`,
        [send.id, status],
      );
      const unmasked = can(company, 'contacts:view');
      return {
        items: rows.map((row) => ({
          id: row.id,
          email: unmasked ? row.email : maskEmail(row.email),
          status: row.status,
          reason: row.reason,
          dueAt: row.due_at.toISOString(),
          sentAt: row.sent_at?.toISOString() ?? null,
          attempts: row.attempts,
          outcome: row.outcome,
          opened: row.opened_at !== null,
          clicked: row.clicked_at !== null,
        })),
      };
    });
  }

  /**
   * Who in the audience the email would reach now. Consent: the list or segment members with
   * current email consent (WD-37); then the brand's contacts with an address, not suppressed, and,
   * while the sandbox is on, only the team. Country rules run again per person at send time.
   */
  async audience(tenantId: string, send: Pick<SendRow, 'segment_id' | 'brand_id'>): Promise<Audience> {
    const segment = await this.database.inTenant(tenantId, async (client) => (await client.query<{ kind: string; excluded_count: number }>('SELECT kind, excluded_count FROM segments.segments WHERE id = $1', [send.segment_id])).rows[0]);
    if (!segment) return { members: 0, noConsent: 0, suppressed: 0, sandbox: 0, unreachable: 0, willSend: 0 };
    const all = await this.segments.count(tenantId, send.segment_id, { marketableFor: [] });
    const ids = await this.consentedIds(tenantId, send.segment_id);
    const noConsent = all - ids.length + (segment.kind === 'segment' ? segment.excluded_count : 0);
    return this.database.inTenant(tenantId, async (client) => {
      const config = await this.channels.configRow(client, send.brand_id);
      const { rows } = await client.query<{ unreachable: number; suppressed: number; sandbox: number; will: number }>(
        `WITH people AS (
           SELECT c.id, c.email, (c.email IS NULL OR NOT ($2::uuid = ANY(c.brand_ids))) AS unreachable,
                  EXISTS (SELECT 1 FROM email.suppressions s WHERE s.email = c.email AND s.lifted_at IS NULL) AS suppressed,
                  EXISTS (SELECT 1 FROM identity.memberships m JOIN identity.users u ON u.id = m.user_id WHERE lower(u.email) = c.email) AS team
             FROM contacts.contacts c WHERE c.id = ANY($1::uuid[]))
         SELECT count(*) FILTER (WHERE unreachable)::int AS unreachable,
                count(*) FILTER (WHERE NOT unreachable AND suppressed)::int AS suppressed,
                count(*) FILTER (WHERE NOT unreachable AND NOT suppressed AND $3 AND NOT team)::int AS sandbox,
                count(*) FILTER (WHERE NOT unreachable AND NOT suppressed AND (NOT $3 OR team))::int AS will
           FROM people`,
        [ids, send.brand_id, config?.sandbox ?? true],
      );
      const out = rows[0]!;
      return { members: all + (segment.kind === 'segment' ? segment.excluded_count : 0), noConsent: Math.max(0, noConsent), suppressed: out.suppressed, sandbox: out.sandbox, unreachable: out.unreachable, willSend: out.will };
    });
  }

  /** The members with current email consent (the consent filter), up to MAX_RECIPIENTS. */
  async consentedIds(tenantId: string, segmentId: string): Promise<string[]> {
    const out: string[] = [];
    let after: string | undefined;
    while (out.length < MAX_RECIPIENTS) {
      const page = await this.segments.members(tenantId, segmentId, { marketableFor: ['email'], limit: 5000, ...(after ? { after } : {}) });
      out.push(...page);
      if (page.length < 5000) break;
      after = page[page.length - 1];
    }
    return out.slice(0, MAX_RECIPIENTS);
  }

  // ------------------------------------------------------------ set-up

  private async readInput(client: pg.PoolClient, company: CompanyContext, body: unknown, current: SendRow | null): Promise<Input & { language: Language; category: Category; campaignId: string | null }> {
    const raw = objectWithOnly(body ?? {}, INPUT_FIELDS);
    const merged: Record<string, unknown> = current
      ? {
          activityId: current.activity_id,
          brandId: current.brand_id,
          name: current.name,
          templateId: current.template_id,
          templateVersion: current.template_version,
          domainId: current.domain_id,
          fromLocal: current.from_local,
          fromName: current.from_name,
          replyTo: current.reply_to,
          segmentId: current.segment_id,
          offer: current.offer_values,
          ...raw,
        }
      : raw;
    if (current && raw.activityId !== undefined && raw.activityId !== current.activity_id) throw ApiError.invalidFields([{ field: 'activityId', code: 'field_invalid' }]);
    const problems: FieldProblem[] = [];
    const uuid = (field: string) => {
      const value = merged[field];
      if (typeof value !== 'string' || !isUuid(value)) problems.push({ field, code: value === undefined || value === null || value === '' ? 'field_required' : 'invalid_choice' });
      return typeof value === 'string' ? value : '';
    };
    const brandId = uuid('brandId');
    const templateId = uuid('templateId');
    const domainId = uuid('domainId');
    const segmentId = uuid('segmentId');
    const templateVersion = Number(merged.templateVersion);
    if (!Number.isInteger(templateVersion) || templateVersion < 1) problems.push({ field: 'templateVersion', code: 'field_required' });
    const name = typeof merged.name === 'string' ? merged.name.replace(/\s+/g, ' ').trim() : '';
    if (!name) problems.push({ field: 'name', code: 'field_required' });
    else if (name.length > 120) problems.push({ field: 'name', code: 'field_too_long' });
    const fromLocal = typeof merged.fromLocal === 'string' ? merged.fromLocal.trim().toLowerCase() : '';
    if (!/^[a-z0-9][a-z0-9._+-]{0,63}$/.test(fromLocal)) problems.push({ field: 'fromLocal', code: fromLocal ? 'field_invalid' : 'field_required' });
    const fromName = typeof merged.fromName === 'string' ? merged.fromName.replace(/\s+/g, ' ').trim() : '';
    if (!fromName) problems.push({ field: 'fromName', code: 'field_required' });
    else if (fromName.length > 80 || /[<>"]/.test(fromName)) problems.push({ field: 'fromName', code: 'field_invalid' });
    let replyTo: string | null = null;
    if (merged.replyTo !== undefined && merged.replyTo !== null && merged.replyTo !== '') {
      const text = typeof merged.replyTo === 'string' ? merged.replyTo.trim().toLowerCase() : '';
      if (!/^[^\s@<>"]{1,64}@[^\s@<>"]{1,189}\.[a-z]{2,}$/.test(text)) problems.push({ field: 'replyTo', code: 'field_invalid' });
      else replyTo = text;
    }
    const offer: Record<string, string> = {};
    const offerIn = merged.offer ?? {};
    if (typeof offerIn !== 'object' || offerIn === null || Array.isArray(offerIn)) problems.push({ field: 'offer', code: 'field_invalid' });
    else {
      for (const [key, value] of Object.entries(offerIn)) {
        if (!(OFFER_KEYS as readonly string[]).includes(key) || (typeof value !== 'string' && value !== null)) {
          problems.push({ field: `offer.${key}`, code: 'field_invalid' });
          continue;
        }
        const text = (value ?? '').trim();
        if (!text) continue;
        if (key === 'store_link') {
          const link = readLink(text);
          if (!link || link.startsWith('{{')) problems.push({ field: 'offer.store_link', code: 'field_invalid' });
          else offer.store_link = link;
        } else if (text.length > 40 || /[{}<>]/.test(text)) problems.push({ field: `offer.${key}`, code: 'field_invalid' });
        else offer[key] = text;
      }
    }
    if (problems.length) throw ApiError.invalidFields(problems);

    // The brand, the campaign activity, the template version, the domain and the audience must fit together.
    if (!mayUseBrand(company, brandId)) throw ApiError.invalidFields([{ field: 'brandId', code: 'invalid_choice' }]);
    const brand = await client.query(`SELECT 1 FROM tenant.brands WHERE id = $1 AND status = 'active'`, [brandId]);
    if (!brand.rowCount) throw ApiError.invalidFields([{ field: 'brandId', code: 'invalid_choice' }]);
    let campaignId: string | null = null;
    const activityId = typeof merged.activityId === 'string' && merged.activityId ? merged.activityId : null;
    if (activityId) {
      const activity = await this.activityInfo(client, company, activityId);
      if (activity.campaign.brandId && activity.campaign.brandId !== brandId) throw ApiError.invalidFields([{ field: 'brandId', code: 'invalid_choice' }]);
      campaignId = activity.campaign.id;
    }
    const template = await client.query<{ brand_id: string; channel: string; language: Language; category: Category; archived_at: Date | null; status: string | null }>(
      `SELECT i.brand_id, i.channel, i.language, i.category, i.archived_at, v.status FROM content.items i
         LEFT JOIN content.item_versions v ON v.item_id = i.id AND v.version = $2 WHERE i.id = $1 AND i.kind = 'template'`,
      [templateId, templateVersion],
    );
    const t = template.rows[0];
    if (!t || t.channel !== 'email' || t.brand_id !== brandId || t.archived_at) throw ApiError.invalidFields([{ field: 'templateId', code: 'invalid_choice' }]);
    if (t.status === null) throw ApiError.invalidFields([{ field: 'templateVersion', code: 'invalid_choice' }]);
    if (t.status !== 'approved') throw new ApiError(409, 'email_send_template_not_approved', [{ field: 'templateVersion', code: 'email_send_template_not_approved' }]);
    const domain = await client.query(`SELECT 1 FROM email.sending_domains WHERE id = $1 AND brand_id = $2`, [domainId, brandId]);
    if (!domain.rowCount) throw ApiError.invalidFields([{ field: 'domainId', code: 'invalid_choice' }]);
    const segment = await client.query<{ brand_id: string | null; status: string }>(`SELECT brand_id, status FROM segments.segments WHERE id = $1`, [segmentId]);
    const s = segment.rows[0];
    if (!s || s.status !== 'active' || (s.brand_id !== null && s.brand_id !== brandId) || (s.brand_id === null && company.brandIds !== null)) throw ApiError.invalidFields([{ field: 'segmentId', code: 'invalid_choice' }]);
    return { activityId, brandId, name, templateId, templateVersion, domainId, fromLocal, fromName, replyTo, segmentId, offer, language: t.language, category: t.category, campaignId };
  }

  /** POST /v1/email/sends — a draft send. */
  async create(company: CompanyContext, body: unknown) {
    const id = await this.database.inTenant(company.tenantId, async (client) => {
      const input = await this.readInput(client, company, body, null);
      const info = await this.companyInfo(client);
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO email.sends (brand_id, campaign_id, activity_id, name, template_id, template_version, language, category, domain_id, from_local, from_name, reply_to, segment_id, offer_values, time_zone, created_by, created_by_name, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $16) RETURNING id`,
        [input.brandId, input.campaignId, input.activityId, input.name, input.templateId, input.templateVersion, input.language, input.category, input.domainId, input.fromLocal, input.fromName, input.replyTo, input.segmentId, JSON.stringify(input.offer), info.time_zone, company.userId, company.userName],
      );
      const sendId = rows[0]!.id;
      await this.audit.record(client, { action: 'create', record: { type: 'email_send', id: sendId, label: input.name }, after: auditOf(input) });
      return sendId;
    });
    return this.get(company, id);
  }

  /** PATCH /v1/email/sends/:id — only while it is a draft. */
  async update(company: CompanyContext, id: string, body: unknown) {
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id, true);
      if (row.status !== 'draft') throw new ApiError(409, 'email_send_not_draft');
      const input = await this.readInput(client, company, body, row);
      await client.query(
        `UPDATE email.sends SET brand_id = $2, name = $3, template_id = $4, template_version = $5, language = $6, category = $7, domain_id = $8, from_local = $9, from_name = $10, reply_to = $11,
                segment_id = $12, offer_values = $13, updated_by = $14, updated_at = now() WHERE id = $1`,
        [row.id, input.brandId, input.name, input.templateId, input.templateVersion, input.language, input.category, input.domainId, input.fromLocal, input.fromName, input.replyTo, input.segmentId, JSON.stringify(input.offer), company.userId],
      );
      await this.audit.record(client, { action: 'update', record: { type: 'email_send', id: row.id, label: input.name }, before: auditOf(rowInput(row)), after: auditOf(input) });
    });
    return this.get(company, id);
  }

  // ------------------------------------------------------------ the email itself

  /** The brand kit, version body and pictures a send renders from (refuses a footer without an address). */
  async renderKit(tenantId: string, send: Pick<SendRow, 'brand_id' | 'template_id' | 'template_version' | 'language' | 'created_by'>, options: { anyStatus?: boolean } = {}): Promise<RenderKit> {
    const version = await this.database.inTenant(tenantId, async (client) => {
      const { rows } = await client.query<{ body: TemplateBody; status: string }>('SELECT body, status FROM content.item_versions WHERE item_id = $1 AND version = $2', [send.template_id, send.template_version]);
      const found = rows[0];
      if (!found) throw ApiError.notFound();
      // M08-02: pictures go out with their public, unguessable addresses (no sign-in needed to see them).
      const images = found.body.blocks ? await publicImages(client, assetIdsOf(found.body.blocks), { prefer: 'email', brandId: send.brand_id, activeOnly: true }) : {};
      return { ...found, images };
    });
    if (!options.anyStatus && version.status !== 'approved') throw new ApiError(409, 'email_send_template_not_approved');
    const kit = await this.kits.forRendering(systemCompany(tenantId, send.created_by), send.brand_id, send.language);
    const logoIds = [kit.logos.light?.assetId, kit.logos.dark?.assetId].filter((value): value is string => Boolean(value));
    const logoUrls = await this.database.inTenant(tenantId, (client) => publicImages(client, logoIds, { prefer: 'email', brandId: null }));
    const logo = (found: typeof kit.logos.light) => (found ? { ...found, url: logoUrls[found.assetId]?.url ?? found.url } : null);
    const brand = { ...kit, logos: { light: logo(kit.logos.light), dark: logo(kit.logos.dark), icon: kit.logos.icon } };
    // WD-38: the footer must carry the postal address; without one the email is not sent.
    if (!brand.footer?.address?.trim()) throw new ApiError(409, 'email_footer_address_missing');
    return { language: send.language, body: version.body, document: version.body.blocks ?? null, brand, images: version.images, apiPublicUrl: this.config.apiPublicUrl };
  }

  /** Runs the provider request for one email (mock: this copy's Mailpit). */
  async deliver(config: ConfigRow, email: OutgoingEmail): Promise<{ messageId: string | null; failure: string | null }> {
    try {
      if (config.mode === 'mock') return { messageId: (await this.delivery.mock(mockAdapter.buildSend(email, { settings: {}, secrets: {} }) as SmtpMessageSpec)).messageId, failure: null };
      // M19-07: a provider outside the company's data region is refused unless the company allowed it.
      const region = await this.database.inTenant(config.tenant_id, (client) => regionSettings(client, config.tenant_id));
      if (!processingAllowed(emailProviderLocation(config.provider, config.mode, config.settings as Record<string, unknown>), region)) return { messageId: null, failure: REGION_REFUSED };
      // M20-01: no live provider is called while the company's Live sending switch is off.
      if (!(await this.live.allowed(config.tenant_id))) return { messageId: null, failure: LIVE_SENDING_OFF };
      // M20 fix round 1: and the server-wide switch (EMAIL_PROVIDER_LIVE=on), as for every other channel.
      if (!emailLiveCallsAllowed()) return { messageId: null, failure: EMAIL_LIVE_CALLS_OFF };
      const adapter = adapterFor(config.provider);
      const credentials = this.channels.credentialsOf(config);
      const spec = adapter.buildSend(email, credentials, new Date());
      const answer = spec.kind === 'smtp' ? await this.delivery.smtp(spec, credentials) : await this.delivery.http(spec);
      if (!answer.ok) return { messageId: null, failure: answer.status === 429 ? 'provider_throttled' : 'provider_error' };
      return { messageId: adapter.messageIdFrom(answer.status, answer.headers, answer.body), failure: null };
    } catch {
      return { messageId: null, failure: 'provider_unreachable' };
    }
  }

  /**
   * POST /v1/email/sends/:id/test { userIds? } — the real email, marked [TEST], to chosen team
   * members (default: the signed-in person), through the sending gate. Nothing is recorded as a
   * message of the send; the test is audited.
   */
  async testSend(company: CompanyContext, id: string, body: unknown, language: Language) {
    const input = objectWithOnly(body ?? {}, ['userIds']);
    const send = await this.database.inTenant(company.tenantId, (client) => this.row(client, company, id));
    if (send.status === 'cancelled') throw new ApiError(409, 'email_send_not_draft');
    return this.testEmail(company, send, input.userIds, language, { anyStatus: false });
  }

  /**
   * POST /v1/email/template-test { templateId, version? } — the email builder's "Send a test to me":
   * any version (drafts too: it is a test), to the signed-in person only, from the brand's first
   * verified domain.
   */
  async testTemplate(company: CompanyContext, body: unknown, language: Language) {
    const input = objectWithOnly(body ?? {}, ['templateId', 'version']);
    if (!isUuid(input.templateId)) throw ApiError.invalidFields([{ field: 'templateId', code: 'field_required' }]);
    const draft = await this.database.inTenant(company.tenantId, async (client) => {
      const { rows } = await client.query<{ brand_id: string; language: Language; category: Category; channel: string; version: number; name: string }>(
        `SELECT i.brand_id, i.language, i.category, i.channel, i.name, coalesce($2::int, (SELECT max(version) FROM content.item_versions WHERE item_id = i.id)) AS version
           FROM content.items i WHERE i.id = $1 AND i.kind = 'template'`,
        [input.templateId, Number.isInteger(input.version) ? input.version : null],
      );
      const item = rows[0];
      if (!item || !mayUseBrand(company, item.brand_id) || item.channel !== 'email') throw ApiError.notFound();
      const domain = await client.query<{ id: string }>(`SELECT id FROM email.sending_domains WHERE brand_id = $1 ORDER BY (status = 'verified') DESC, domain LIMIT 1`, [item.brand_id]);
      if (!domain.rows[0]) throw new ApiError(409, 'email_no_domain');
      const brand = await client.query<{ name: string }>('SELECT name FROM tenant.brands WHERE id = $1', [item.brand_id]);
      return { item, domainId: domain.rows[0].id, brandName: brand.rows[0]!.name };
    });
    const pseudo = {
      id: null,
      name: draft.item.name,
      brand_id: draft.item.brand_id,
      template_id: input.templateId as string,
      template_version: draft.item.version,
      language: draft.item.language,
      category: draft.item.category,
      domain_id: draft.domainId,
      from_local: 'hello',
      from_name: draft.brandName,
      reply_to: null,
      offer_values: {},
      created_by: company.userId,
    };
    return this.testEmail(company, pseudo, [company.userId], language, { anyStatus: true });
  }

  private async testEmail(
    company: CompanyContext,
    send: Pick<SendRow, 'name' | 'brand_id' | 'template_id' | 'template_version' | 'language' | 'category' | 'domain_id' | 'from_local' | 'from_name' | 'reply_to' | 'offer_values' | 'created_by'> & { id: string | null },
    userIdsIn: unknown,
    language: Language,
    options: { anyStatus: boolean },
  ) {
    const userIds = userIdsIn === undefined ? [company.userId] : userIdsIn;
    if (!Array.isArray(userIds) || !userIds.length || userIds.length > 10 || !userIds.every(isUuid)) throw ApiError.invalidFields([{ field: 'userIds', code: 'invalid_choice' }]);
    const { team, config, domain } = await this.database.inTenant(company.tenantId, async (client) => {
      const members = await client.query<{ id: string; name: string; email: string }>(
        `SELECT u.id, u.name, lower(u.email) AS email FROM identity.memberships m JOIN identity.users u ON u.id = m.user_id WHERE u.id = ANY($1::uuid[])`,
        [userIds],
      );
      if (members.rows.length !== new Set(userIds).size) throw ApiError.invalidFields([{ field: 'userIds', code: 'invalid_choice' }]);
      const found = await client.query<{ domain: string }>('SELECT domain FROM email.sending_domains WHERE id = $1', [send.domain_id]);
      return { team: members.rows, config: await this.channels.configRow(client, send.brand_id), domain: found.rows[0]?.domain ?? '' };
    });
    const from = `${send.from_local}@${domain}`;
    const kit = await this.renderKit(company.tenantId, send, { anyStatus: options.anyStatus });
    const decision = await this.gate.check(company.tenantId, { brandId: send.brand_id, from, recipients: team.map((person) => ({ email: person.email })), category: send.category, hasUnsubscribeLink: true }, language);
    const results: { email: string; sent: boolean; reasons: string[]; failure: string | null }[] = [];
    const sample = { unsubscribe: `${this.config.webOrigin}/unsubscribe/test`, preferences: `${this.config.webOrigin}/preferences/test` };
    for (const [index, person] of team.entries()) {
      const verdict = decision.recipients[index]!;
      if (!decision.allowed || !verdict.allowed || !config) {
        results.push({ email: person.email, sent: false, reasons: [...decision.reasons, ...verdict.reasons].map((reason) => reason.code), failure: null });
        continue;
      }
      const values = valuesFor(kit, { first_name: person.name.split(' ')[0] ?? person.name, display_name: person.name }, send.offer_values, sample);
      const email = renderFor(kit, values, sample);
      const answer = await this.deliver(config, {
        from: { email: from, name: send.from_name },
        to: { email: person.email, name: person.name },
        ...(send.reply_to ? { replyTo: send.reply_to } : {}),
        subject: `[TEST] ${email.subject}`.slice(0, 300),
        html: email.html,
        text: `[TEST]\n\n${email.text}`,
        headers: { 'X-Whin-Test': 'yes' },
        metadata: { whin_test: 'yes' },
      });
      results.push({ email: person.email, sent: !answer.failure, reasons: [], failure: answer.failure });
    }
    await this.database.inTenant(company.tenantId, (client) =>
      this.audit.record(client, {
        action: 'send',
        record: send.id ? { type: 'email_send', id: send.id, label: send.name } : { type: 'content_template', id: send.template_id, label: send.name },
        after: { kind: 'test_email', version: send.template_version, to: results.map((result) => maskEmail(result.email)).join(', '), sent: results.filter((result) => result.sent).length, refused: results.filter((result) => !result.sent).length },
      }),
    );
    return {
      results: results.map((result) => ({ ...result, email: can(company, 'contacts:view') || result.email === team.find((p) => p.id === company.userId)?.email ? result.email : maskEmail(result.email) })),
      mailpitUrl: config?.mode === 'mock' ? mailboxUrl(this.config) : null,
    };
  }

  // ------------------------------------------------------------ schedule and cancel

  /**
   * POST /v1/email/sends/:id/schedule { when: now|later, at?: "YYYY-MM-DDTHH:mm", timeZone?, sto? }.
   * Refused when the version is not approved, the footer has no postal address, the brand cannot send
   * (gate), the campaign is not approved, or nobody in the audience can receive it.
   */
  async schedule(company: CompanyContext, id: string, body: unknown, language: Language, now = new Date()) {
    const input = objectWithOnly(body ?? {}, ['when', 'at', 'timeZone', 'sto']);
    const row = await this.database.inTenant(company.tenantId, (client) => this.row(client, company, id));
    if (row.status !== 'draft') throw new ApiError(409, 'email_send_not_draft');
    if (input.when !== 'now' && input.when !== 'later') throw ApiError.invalidFields([{ field: 'when', code: 'invalid_choice' }]);
    const timeZone = input.timeZone === undefined ? row.time_zone : input.timeZone;
    if (!validTimeZone(timeZone)) throw ApiError.invalidFields([{ field: 'timeZone', code: 'invalid_choice' }]);
    if (input.sto !== undefined && typeof input.sto !== 'boolean') throw ApiError.invalidFields([{ field: 'sto', code: 'field_invalid' }]);
    const sto = input.when === 'later' && input.sto === true;
    let at = now;
    if (input.when === 'later') {
      const parsed = typeof input.at === 'string' ? zonedInstant(input.at, timeZone) : null;
      if (!parsed) throw ApiError.invalidFields([{ field: 'at', code: input.at === undefined ? 'field_required' : 'field_invalid' }]);
      if (parsed.getTime() < now.getTime() + 5 * 60_000 || parsed.getTime() > now.getTime() + 90 * 86_400_000) throw new ApiError(400, 'email_send_time_past', [{ field: 'at', code: 'email_send_time_past' }]);
      at = parsed;
    }
    // The checks a send must pass before it is accepted (they run again when it goes out).
    const kit = await this.renderKit(company.tenantId, row);
    await this.campaignReady(company.tenantId, row);
    const domain = await this.database.inTenant(company.tenantId, async (client) => (await client.query<{ domain: string }>('SELECT domain FROM email.sending_domains WHERE id = $1', [row.domain_id])).rows[0]!.domain);
    const gate = await this.gate.check(company.tenantId, { brandId: row.brand_id, from: `${row.from_local}@${domain}`, recipients: [], category: row.category, hasUnsubscribeLink: true }, language, now);
    if (!gate.allowed) throw new ApiError(409, 'email_send_blocked', [], {}, { reasons: gate.reasons.map((reason) => reason.code) });
    const audience = await this.audience(company.tenantId, row);
    if (audience.willSend === 0) throw new ApiError(409, 'email_send_no_recipients', [], {}, { breakdown: audience });
    // QA-14 (WD-227): outside a campaign, over the sender's audience limit it waits for approval.
    const overLimit = row.campaign_id ? null : await this.limits.sendOverLimit(company, audience.willSend);
    // M07-08: the Compliance guard over the audience at schedule time (it runs again per message
    // when each one goes out). Kept with the send; nobody allowed → refused with the reasons.
    const recipients = (await this.consentedIds(company.tenantId, row.segment_id)).map((contactId) => ({ contactId }));
    const { summary } = await this.guard.checkAudience(
      company.tenantId,
      { channel: 'email', category: row.category, stage: 'schedule', scheduledAt: at.toISOString(), sender: { emailFrom: `${row.from_local}@${domain}`, hasUnsubscribeLink: true } },
      recipients,
      language,
      now,
    );
    if (summary.total > 0 && summary.allow + summary.warn === 0) throw new ApiError(409, 'compliance_all_blocked', [], {}, { compliance: summary });
    await this.database.inTenant(company.tenantId, async (client) => {
      const locked = await this.row(client, company, id, true);
      if (locked.status !== 'draft') throw new ApiError(409, 'email_send_not_draft');
      const requestId =
        overLimit === null
          ? null
          : await this.approvals.raise(client, company, { kind: 'email_send', id: row.id, name: row.name, previousRequestId: locked.inbox_request_id }, { size: audience.willSend, limit: overLimit }, {
              channel: 'Email',
              recipients: String(audience.willSend),
              when: input.when === 'now' ? 'As soon as approved' : `${at.toISOString()} (${timeZone})`,
            });
      const status = requestId ? 'awaiting_approval' : 'scheduled';
      await client.query(
        `UPDATE email.sends SET status = $10, inbox_request_id = coalesce($11, inbox_request_id), scheduled_at = $2, time_zone = $3, send_now = $4, sto = $5, subject = $6, preheader = $7, cancelled_at = NULL, updated_by = $8, compliance_summary = $9, updated_at = now() WHERE id = $1`,
        [row.id, at, timeZone, input.when === 'now', sto, (kit.body.subject ?? '').slice(0, 300), (kit.body.preheader ?? '').slice(0, 300), company.userId, JSON.stringify(summary), status, requestId],
      );
      await this.audit.record(client, {
        action: requestId ? 'submit' : input.when === 'now' ? 'send' : 'schedule',
        record: { type: 'email_send', id: row.id, label: row.name },
        before: { status: 'draft' },
        after: { status, when: input.when as string, scheduledAt: at.toISOString(), timeZone, sendTimeOptimisation: sto, expectedRecipients: audience.willSend, complianceAllowed: summary.allow, complianceWarned: summary.warn, complianceBlocked: summary.block },
      });
    });
    return this.get(company, id);
  }

  /** A campaign's send goes only while the campaign is approved (Scheduled or Running). */
  async campaignReady(tenantId: string, send: Pick<SendRow, 'campaign_id' | 'activity_id'>): Promise<void> {
    if (!send.campaign_id) return;
    const ok = await this.database.inTenant(tenantId, async (client) => {
      const { rows } = await client.query<{ status: string; activity_status: string | null }>(
        `SELECT c.status, (SELECT status FROM campaigns.activities WHERE id = $2 AND removed_at IS NULL) AS activity_status FROM campaigns.campaigns c WHERE c.id = $1`,
        [send.campaign_id, send.activity_id],
      );
      return rows[0] && ['scheduled', 'running'].includes(rows[0].status) && rows[0].activity_status !== 'cancelled' && rows[0].activity_status !== null;
    });
    if (!ok) throw new ApiError(409, 'email_send_campaign_not_ready');
  }

  /**
   * POST /v1/email/sends/:id/cancel — a scheduled send goes back to Draft (nothing was sent); a send
   * that is going out stops: the people not sent to yet are marked cancelled.
   */
  async cancel(company: CompanyContext, id: string) {
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id, true);
      if (row.status === 'scheduled' || row.status === 'awaiting_approval') {
        // WD-227: waiting for approval, its Inbox request is withdrawn too.
        if (row.status === 'awaiting_approval') await this.approvals.withdraw(client, company, row.inbox_request_id);
        await client.query(`UPDATE email.sends SET status = 'draft', scheduled_at = NULL, send_now = false, sto = false, cancelled_at = now(), updated_by = $2, updated_at = now() WHERE id = $1`, [row.id, company.userId]);
        await this.audit.record(client, { action: 'cancel', record: { type: 'email_send', id: row.id, label: row.name }, before: { status: row.status, scheduledAt: row.scheduled_at?.toISOString() ?? null }, after: { status: 'draft' } });
        return;
      }
      if (row.status !== 'sending') throw new ApiError(409, 'email_send_not_cancellable');
      const stopped = await client.query(`UPDATE email.send_messages SET status = 'cancelled', reason = 'send_cancelled', updated_at = now() WHERE send_id = $1 AND status = 'queued'`, [row.id]);
      await client.query(`UPDATE email.sends SET status = 'cancelled', cancelled_at = now(), finished_at = now(), updated_by = $2, updated_at = now() WHERE id = $1`, [row.id, company.userId]);
      await this.audit.record(client, { action: 'cancel', record: { type: 'email_send', id: row.id, label: row.name }, before: { status: 'sending' }, after: { status: 'cancelled', notSent: stopped.rowCount ?? 0 } });
    });
    return this.get(company, id);
  }
}

function rowInput(row: SendRow): Input {
  return {
    activityId: row.activity_id,
    brandId: row.brand_id,
    name: row.name,
    templateId: row.template_id,
    templateVersion: row.template_version,
    domainId: row.domain_id,
    fromLocal: row.from_local,
    fromName: row.from_name,
    replyTo: row.reply_to,
    segmentId: row.segment_id,
    offer: row.offer_values,
  };
}

function auditOf(input: Input) {
  return {
    name: input.name,
    brandId: input.brandId,
    activityId: input.activityId,
    template: `${input.templateId} v${input.templateVersion}`,
    from: `${input.fromName} <${input.fromLocal}@…>`,
    domainId: input.domainId,
    replyTo: input.replyTo ? maskEmail(input.replyTo) : null,
    audience: input.segmentId,
    ...Object.fromEntries(Object.entries(input.offer).map(([key, value]) => [`offer.${key}`, value])),
  };
}
