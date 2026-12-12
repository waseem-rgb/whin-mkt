// M07-07: push notifications to a list or segment — the people in it with an active subscription
// for the brand and push consent — now or at a time in a time zone, through the Compliance guard
// (consent "push", the country pack's promotional window for promotional pushes, WD-05). A person
// outside the window waits for its next opening (moved, never dropped). One delivery per
// subscription (a restart never sends twice). Stats: sent, delivered, clicked (the link goes
// through the tracked /r/<token> address), failed, skipped; CSV. The mock push service on this
// computer records each push; "Simulate delivered / clicked" (local only) stands in for the browser.
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import type { Language } from '../../errors/messages.js';
import { csvCell } from '../../security/csv-cell.js';
import { AuditService } from '../audit/audit.service.js';
import { ComplianceGuardService, type GuardContext, type GuardResult, type GuardSummary, summarise } from '../compliance/compliance-guard.service.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { clickToken } from '../email/report-rules.js';
import { MAX_RECIPIENTS, validTimeZone, zonedInstant } from '../email/sends.service.js';
import { can, type CompanyContext, mayUseBrand } from '../identity/session-context.js';
import { windowMove } from '../messaging/broadcast-rules.js';
import { SegmentsService } from '../segments/segments.service.js';
import { recordPushClick } from './push-clicks.js';
import { recordPushOpened } from './app-tokens.service.js';
import { ContactEventsService } from '../contacts/contact-events.service.js';
import { pushRate } from './push-rules.js';
import { mocksAllowed } from '../../mocks.js';
import { ApprovalLimitsService } from '../identity/approval-limits.service.js';
import { SendApprovals } from '../inbox/send-approval.js';

export const PUSH_CATEGORIES = ['promotional', 'transactional', 'service'] as const;
export type PushCategory = (typeof PUSH_CATEGORIES)[number];
const INPUT_FIELDS = ['brandId', 'name', 'category', 'title', 'body', 'link', 'icon', 'segmentId', 'language'];
const HTTPS = /^https:\/\/[^\s<>"]+$/;

export type SendRow = {
  id: string;
  tenant_id: string;
  brand_id: string;
  name: string;
  category: PushCategory;
  title: string;
  body: string;
  link: string | null;
  icon: string | null;
  language: Language;
  segment_id: string;
  status: 'draft' | 'awaiting_approval' | 'scheduled' | 'sending' | 'sent' | 'cancelled';
  inbox_request_id: string | null;
  requested_at: Date | null;
  scheduled_at: Date | null;
  time_zone: string;
  compliance_summary: GuardSummary | null;
  audience: Breakdown | null;
  started_at: Date | null;
  finished_at: Date | null;
  cancelled_at: Date | null;
  created_by_name: string;
  created_at: Date;
  updated_at: Date;
};

export type Breakdown = { members: number; notSubscribed: number; noConsent: number; blocked: number; subscribers: number; willSend: number; moved: number };
export type Audience = { breakdown: Breakdown; summary: GuardSummary; targets: { subscriptionId: string; contactId: string; dueAt: Date; moved: boolean }[]; firstAt: Date | null };

type Counts = { total: number; queued: number; sending: number; sent: number; delivered: number; clicked: number; failed: number; skipped: number; cancelled: number; moved: number };

const CONSENT_CODES = ['consent_missing', 'consent_withdrawn', 'marketing_objection'];

@Injectable()
export class PushSendsService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ComplianceGuardService) private readonly guard: ComplianceGuardService,
    @Inject(SegmentsService) private readonly segments: SegmentsService,
    @Inject(ApprovalLimitsService) private readonly limits: ApprovalLimitsService,
    @Inject(SendApprovals) private readonly approvals: SendApprovals,
    @Inject(ContactEventsService) private readonly contactEvents: ContactEventsService,
  ) {}

  // ------------------------------------------------------------ reading

  async row(client: pg.PoolClient, company: CompanyContext, id: string, lock = false): Promise<SendRow> {
    if (!isUuid(id)) throw ApiError.notFound();
    const { rows } = await client.query<SendRow>(`SELECT * FROM push.sends WHERE id = $1${lock ? ' FOR UPDATE' : ''}`, [id]);
    const row = rows[0];
    if (!row || !mayUseBrand(company, row.brand_id)) throw ApiError.notFound();
    return row;
  }

  /** What the set-up form needs: the brands (with their push set-up) and the lists and segments. */
  async options(company: CompanyContext) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const company_ = (await client.query<{ country: string; time_zone: string }>(`SELECT country, time_zone FROM tenant.companies WHERE id = current_setting('app.tenant_id')::uuid`)).rows[0]!;
      const brands = await client.query<{ id: string; name: string; configured: boolean; subscribers: number }>(
        `SELECT b.id, b.name, (s.vapid_public_key IS NOT NULL) AS configured,
                (SELECT count(*)::int FROM push.subscriptions x WHERE x.brand_id = b.id AND x.status = 'active') AS subscribers
           FROM tenant.brands b LEFT JOIN push.settings s ON s.brand_id = b.id
          WHERE b.status = 'active' AND ($1::uuid[] IS NULL OR b.id = ANY($1::uuid[])) ORDER BY b.name`,
        [company.brandIds],
      );
      const audiences = await client.query<{ id: string; name: string; kind: string; brand_id: string | null }>(
        `SELECT id, name, kind, brand_id FROM segments.segments WHERE status = 'active' AND (brand_id IS NULL OR $1::uuid[] IS NULL OR brand_id = ANY($1::uuid[])) ORDER BY name`,
        [company.brandIds],
      );
      return {
        country: company_.country,
        timeZone: company_.time_zone,
        categories: PUSH_CATEGORIES,
        brands: brands.rows,
        audiences: audiences.rows.map((row) => ({ id: row.id, name: row.name, kind: row.kind, brandId: row.brand_id })),
      };
    });
  }

  async list(company: CompanyContext) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const { rows } = await client.query<SendRow & { brand_name: string; counts: Counts }>(
        `SELECT s.*, b.name AS brand_name,
                (SELECT json_build_object('total', count(*), 'sent', count(*) FILTER (WHERE d.status IN ('sent', 'delivered')), 'delivered', count(*) FILTER (WHERE d.status = 'delivered'),
                                          'clicked', count(*) FILTER (WHERE d.clicked_at IS NOT NULL)) FROM push.deliveries d WHERE d.send_id = s.id) AS counts
           FROM push.sends s JOIN tenant.brands b ON b.id = s.brand_id
          WHERE ($1::uuid[] IS NULL OR s.brand_id = ANY($1::uuid[])) ORDER BY coalesce(s.scheduled_at, s.created_at) DESC LIMIT 200`,
        [company.brandIds],
      );
      return {
        items: rows.map((row) => ({
          id: row.id,
          name: row.name,
          brand: { id: row.brand_id, name: row.brand_name },
          status: row.status,
          category: row.category,
          title: row.title,
          scheduledAt: row.scheduled_at?.toISOString() ?? null,
          timeZone: row.time_zone,
          total: row.counts.total,
          sent: row.counts.sent,
          delivered: row.counts.delivered,
          clicked: row.counts.clicked,
        })),
      };
    });
  }

  async get(company: CompanyContext, id: string, language: Language, now = new Date()) {
    const row = await this.database.inTenant(company.tenantId, (client) => this.row(client, company, id));
    return this.view(company, row, language, now);
  }

  private async view(company: CompanyContext, row: SendRow, language: Language, now: Date) {
    const { brand, segment, settings, counts } = await this.database.inTenant(company.tenantId, async (client) => ({
      brand: (await client.query<{ name: string }>('SELECT name FROM tenant.brands WHERE id = $1', [row.brand_id])).rows[0]?.name ?? '',
      segment: (await client.query<{ name: string }>('SELECT name FROM segments.segments WHERE id = $1', [row.segment_id])).rows[0]?.name ?? null,
      settings: (await client.query<{ vapid_public_key: string | null; mode: string }>('SELECT vapid_public_key, mode FROM push.settings WHERE brand_id = $1', [row.brand_id])).rows[0] ?? null,
      counts: await this.counts(client, row.id),
    }));
    // A draft (and a scheduled push) shows who would get it now and why the others would not.
    const pending = row.status === 'draft' || row.status === 'scheduled';
    const audience = pending ? await this.audience(company.tenantId, row, row.scheduled_at ?? now, language, now) : null;
    const editable = row.status === 'draft' && can(company, 'sends:send');
    return {
      id: row.id,
      name: row.name,
      brand: { id: row.brand_id, name: brand },
      category: row.category,
      title: row.title,
      body: row.body,
      link: row.link,
      icon: row.icon,
      language: row.language,
      audience: { id: row.segment_id, name: segment },
      status: row.status,
      requestedAt: row.requested_at?.toISOString() ?? null,
      scheduledAt: row.scheduled_at?.toISOString() ?? null,
      timeZone: row.time_zone,
      startedAt: row.started_at?.toISOString() ?? null,
      finishedAt: row.finished_at?.toISOString() ?? null,
      createdBy: row.created_by_name,
      configured: Boolean(settings?.vapid_public_key),
      mode: settings?.mode ?? 'mock',
      breakdown: audience?.breakdown ?? row.audience,
      compliance: audience?.summary ?? row.compliance_summary,
      firstAt: audience?.firstAt?.toISOString() ?? null,
      stats: stats(counts),
      can: {
        edit: editable,
        schedule: editable,
        cancel: (row.status === 'awaiting_approval' || row.status === 'scheduled' || row.status === 'sending') && can(company, 'sends:send'),
        export: can(company, 'campaigns:view'),
        simulate: mocksAllowed(this.config) && settings?.mode !== 'live' && can(company, 'sends:send') && row.status !== 'draft',
      },
    };
  }

  private async counts(client: pg.PoolClient, sendId: string): Promise<Counts> {
    const { rows } = await client.query<Counts>(
      `SELECT count(*)::int AS total, count(*) FILTER (WHERE status = 'queued')::int AS queued, count(*) FILTER (WHERE status = 'sending')::int AS sending,
              count(*) FILTER (WHERE status IN ('sent', 'delivered'))::int AS sent, count(*) FILTER (WHERE status = 'delivered')::int AS delivered,
              count(*) FILTER (WHERE clicked_at IS NOT NULL)::int AS clicked, count(*) FILTER (WHERE status = 'failed')::int AS failed,
              count(*) FILTER (WHERE status = 'skipped')::int AS skipped, count(*) FILTER (WHERE status = 'cancelled')::int AS cancelled, count(*) FILTER (WHERE moved)::int AS moved
         FROM push.deliveries WHERE send_id = $1`,
      [sendId],
    );
    return rows[0]!;
  }

  // ------------------------------------------------------------ the audience

  /** The guard's context for this push at `at`. */
  guardContext(row: SendRow, stage: 'schedule' | 'send', at: Date): GuardContext {
    return { channel: 'push', category: row.category, stage, brandId: row.brand_id, scheduledAt: at.toISOString(), sender: {}, template: null, content: { text: `${row.title}\n${row.body}`, language: row.language } };
  }

  /** Who gets it: the list or segment's people with an active subscription for the brand, through the guard. */
  async audience(tenantId: string, row: SendRow, at: Date, language: Language, now: Date): Promise<Audience> {
    const members: string[] = [];
    let after: string | undefined;
    while (members.length < MAX_RECIPIENTS) {
      const page = await this.segments.members(tenantId, row.segment_id, { marketableFor: [], limit: 5000, ...(after ? { after } : {}) }).catch(() => [] as string[]);
      members.push(...page);
      if (page.length < 5000) break;
      after = page[page.length - 1];
    }
    const subscriptions = await this.database.inTenant(tenantId, async (client) =>
      (
        await client.query<{ id: string; contact_id: string }>(
          `SELECT s.id, s.contact_id FROM push.subscriptions s JOIN contacts.contacts c ON c.id = s.contact_id
            WHERE s.brand_id = $1 AND s.status = 'active' AND s.contact_id = ANY($2::uuid[]) AND c.status = 'active' AND c.erased_at IS NULL AND c.merged_into IS NULL ORDER BY s.contact_id, s.id`,
          [row.brand_id, members],
        )
      ).rows,
    );
    const contacts = [...new Set(subscriptions.map((item) => item.contact_id))];
    const results = await this.guard.checkMany(tenantId, this.guardContext(row, 'schedule', at), contacts.map((contactId) => ({ contactId })), language, now);
    const byContact = new Map<string, GuardResult>(contacts.map((contactId, index) => [contactId, results[index]!]));
    const breakdown: Breakdown = { members: members.length, notSubscribed: members.length - contacts.length, noConsent: 0, blocked: 0, subscribers: contacts.length, willSend: 0, moved: 0 };
    const targets: Audience['targets'] = [];
    const due = new Map<string, { at: Date; moved: boolean } | null>();
    for (const [contactId, result] of byContact) {
      const move = windowMove(result);
      if (move.blocked || (result.decision === 'block' && !move.next)) {
        if (result.reasons.some((reason) => CONSENT_CODES.includes(reason.code))) breakdown.noConsent += 1;
        else breakdown.blocked += 1;
        due.set(contactId, null);
        continue;
      }
      const moved = Boolean(move.next && move.next.getTime() > at.getTime());
      if (moved) breakdown.moved += 1;
      due.set(contactId, { at: moved ? move.next! : at, moved });
    }
    for (const item of subscriptions) {
      const when = due.get(item.contact_id);
      if (!when) continue;
      targets.push({ subscriptionId: item.id, contactId: item.contact_id, dueAt: when.at, moved: when.moved });
    }
    breakdown.willSend = targets.length;
    const firstAt = targets.length ? new Date(Math.min(...targets.map((item) => item.dueAt.getTime()))) : null;
    return { breakdown, summary: summarise('schedule', results, now), targets, firstAt };
  }

  // ------------------------------------------------------------ set-up

  private async readInput(client: pg.PoolClient, company: CompanyContext, body: unknown, current: SendRow | null) {
    const raw = objectWithOnly(body ?? {}, INPUT_FIELDS);
    const merged: Record<string, unknown> = current
      ? { brandId: current.brand_id, name: current.name, category: current.category, title: current.title, body: current.body, link: current.link ?? '', icon: current.icon ?? '', segmentId: current.segment_id, language: current.language, ...raw }
      : { category: 'promotional', language: 'en', link: '', icon: '', ...raw };
    const problems: FieldProblem[] = [];
    const text = (field: string, max: number) => {
      const value = typeof merged[field] === 'string' ? (merged[field] as string).trim() : '';
      if (!value) problems.push({ field, code: 'field_required' });
      else if (value.length > max) problems.push({ field, code: 'field_too_long' });
      return value;
    };
    const name = text('name', 120);
    const title = text('title', 65);
    const message = text('body', 240);
    const url = (field: string) => {
      const value = typeof merged[field] === 'string' ? (merged[field] as string).trim() : '';
      if (value && (!HTTPS.test(value) || value.length > 2000)) problems.push({ field, code: 'field_invalid' });
      return value || null;
    };
    const link = url('link');
    const icon = url('icon');
    if (!(PUSH_CATEGORIES as readonly unknown[]).includes(merged.category)) problems.push({ field: 'category', code: 'invalid_choice' });
    if (!['en', 'ar', 'hi'].includes(merged.language as string)) problems.push({ field: 'language', code: 'invalid_choice' });
    const brandId = typeof merged.brandId === 'string' ? merged.brandId : '';
    if (!isUuid(brandId) || !mayUseBrand(company, brandId) || !(await client.query(`SELECT 1 FROM tenant.brands WHERE id = $1 AND status = 'active'`, [brandId])).rowCount) problems.push({ field: 'brandId', code: 'invalid_choice' });
    const segmentId = typeof merged.segmentId === 'string' ? merged.segmentId : '';
    if (!isUuid(segmentId)) problems.push({ field: 'segmentId', code: merged.segmentId ? 'invalid_choice' : 'field_required' });
    else {
      const segment = (await client.query<{ brand_id: string | null }>(`SELECT brand_id FROM segments.segments WHERE id = $1 AND status = 'active'`, [segmentId])).rows[0];
      if (!segment || (segment.brand_id !== null && segment.brand_id !== brandId) || (segment.brand_id && !mayUseBrand(company, segment.brand_id))) problems.push({ field: 'segmentId', code: 'invalid_choice' });
    }
    if (problems.length) throw ApiError.invalidFields(problems);
    return { brandId, name, title, body: message, link, icon, segmentId, category: merged.category as PushCategory, language: merged.language as Language };
  }

  async create(company: CompanyContext, body: unknown, language: Language) {
    if (!can(company, 'sends:send')) throw ApiError.forbidden();
    const row = await this.database.inTenant(company.tenantId, async (client) => {
      const input = await this.readInput(client, company, body, null);
      const { rows } = await client.query<SendRow>(
        `INSERT INTO push.sends (brand_id, name, category, title, body, link, icon, language, segment_id, created_by, created_by_name, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $10) RETURNING *`,
        [input.brandId, input.name, input.category, input.title, input.body, input.link, input.icon, input.language, input.segmentId, company.userId, company.userName],
      );
      await this.audit.record(client, { action: 'create', record: { type: 'push_send', id: rows[0]!.id, label: input.name }, after: { brandId: input.brandId, category: input.category, segmentId: input.segmentId, link: input.link } });
      return rows[0]!;
    });
    return this.view(company, row, language, new Date());
  }

  async update(company: CompanyContext, id: string, body: unknown, language: Language) {
    if (!can(company, 'sends:send')) throw ApiError.forbidden();
    const row = await this.database.inTenant(company.tenantId, async (client) => {
      const current = await this.row(client, company, id, true);
      if (current.status !== 'draft') throw new ApiError(409, 'email_send_not_draft');
      const input = await this.readInput(client, company, body, current);
      const { rows } = await client.query<SendRow>(
        `UPDATE push.sends SET brand_id = $2, name = $3, category = $4, title = $5, body = $6, link = $7, icon = $8, language = $9, segment_id = $10, updated_by = $11, updated_at = now() WHERE id = $1 RETURNING *`,
        [current.id, input.brandId, input.name, input.category, input.title, input.body, input.link, input.icon, input.language, input.segmentId, company.userId],
      );
      await this.audit.record(client, {
        action: 'update',
        record: { type: 'push_send', id: current.id, label: input.name },
        before: { name: current.name, category: current.category, segmentId: current.segment_id, link: current.link },
        after: { name: input.name, category: input.category, segmentId: input.segmentId, link: input.link },
      });
      return rows[0]!;
    });
    return this.view(company, row, language, new Date());
  }

  /** { when: now | later, at: "YYYY-MM-DDTHH:mm", timeZone }. */
  async schedule(company: CompanyContext, id: string, body: unknown, language: Language, now = new Date()) {
    if (!can(company, 'sends:send')) throw ApiError.forbidden();
    const input = objectWithOnly(body ?? {}, ['when', 'at', 'timeZone']);
    const row = await this.database.inTenant(company.tenantId, (client) => this.row(client, company, id));
    if (row.status !== 'draft') throw new ApiError(409, 'email_send_not_draft');
    if (input.when !== 'now' && input.when !== 'later') throw ApiError.invalidFields([{ field: 'when', code: 'invalid_choice' }]);
    const timeZone = input.timeZone === undefined ? row.time_zone : input.timeZone;
    if (!validTimeZone(timeZone)) throw ApiError.invalidFields([{ field: 'timeZone', code: 'invalid_choice' }]);
    let at = now;
    if (input.when === 'later') {
      const parsed = typeof input.at === 'string' ? zonedInstant(input.at, timeZone) : null;
      if (!parsed) throw ApiError.invalidFields([{ field: 'at', code: input.at === undefined ? 'field_required' : 'field_invalid' }]);
      if (parsed.getTime() < now.getTime() + 5 * 60_000 || parsed.getTime() > now.getTime() + 90 * 86_400_000) throw new ApiError(400, 'email_send_time_past', [{ field: 'at', code: 'email_send_time_past' }]);
      at = parsed;
    }
    const configured = await this.database.inTenant(company.tenantId, async (client) => (await client.query<{ ok: boolean }>('SELECT vapid_public_key IS NOT NULL AS ok FROM push.settings WHERE brand_id = $1', [row.brand_id])).rows[0]?.ok ?? false);
    if (!configured) throw new ApiError(409, 'push_not_configured');
    const audience = await this.audience(company.tenantId, row, at, language, now);
    if (audience.breakdown.willSend === 0) {
      if (audience.summary.total > 0) throw new ApiError(409, 'compliance_all_blocked', [], {}, { compliance: audience.summary, breakdown: audience.breakdown });
      throw new ApiError(409, 'push_no_subscribers', [], {}, { breakdown: audience.breakdown });
    }
    // QA-14 (WD-227): over the sender's audience limit it waits for approval in the Inbox.
    const overLimit = await this.limits.sendOverLimit(company, audience.breakdown.willSend);
    const scheduledAt = new Date(Math.max(audience.firstAt!.getTime(), at.getTime()));
    await this.database.inTenant(company.tenantId, async (client) => {
      const locked = await this.row(client, company, id, true);
      if (locked.status !== 'draft') throw new ApiError(409, 'email_send_not_draft');
      const requestId =
        overLimit === null
          ? null
          : await this.approvals.raise(client, company, { kind: 'push_send', id: row.id, name: row.name, previousRequestId: locked.inbox_request_id }, { size: audience.breakdown.willSend, limit: overLimit }, {
              channel: 'Push',
              recipients: String(audience.breakdown.willSend),
              when: input.when === 'now' ? 'As soon as approved' : `${scheduledAt.toISOString()} (${timeZone})`,
            });
      const status = requestId ? 'awaiting_approval' : 'scheduled';
      await client.query(
        `UPDATE push.sends SET status = $8, inbox_request_id = coalesce($9, inbox_request_id), requested_at = $2, scheduled_at = $3, time_zone = $4, compliance_summary = $5, audience = $6, cancelled_at = NULL, updated_by = $7, updated_at = now() WHERE id = $1`,
        [row.id, at, scheduledAt, timeZone, JSON.stringify(audience.summary), JSON.stringify(audience.breakdown), company.userId, status, requestId],
      );
      await this.audit.record(client, {
        action: requestId ? 'submit' : input.when === 'now' ? 'send' : 'schedule',
        record: { type: 'push_send', id: row.id, label: row.name },
        before: { status: 'draft' },
        after: { status, when: input.when as string, at: scheduledAt.toISOString(), timeZone, recipients: audience.breakdown.willSend, moved: audience.breakdown.moved, compliance: `${audience.summary.allow} allowed, ${audience.summary.warn} warned, ${audience.summary.block} blocked` },
      });
    });
    return this.get(company, id, language, now);
  }

  async cancel(company: CompanyContext, id: string, language: Language) {
    if (!can(company, 'sends:send')) throw ApiError.forbidden();
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id, true);
      if (row.status === 'awaiting_approval') {
        // WD-227: waiting for approval: its Inbox request is withdrawn and the send is a Draft again.
        await this.approvals.withdraw(client, company, row.inbox_request_id);
        await client.query(`UPDATE push.sends SET status = 'draft', requested_at = NULL, scheduled_at = NULL, cancelled_at = now(), updated_by = $2, updated_at = now() WHERE id = $1`, [row.id, company.userId]);
        await this.audit.record(client, { action: 'cancel', record: { type: 'push_send', id: row.id, label: row.name }, before: { status: row.status }, after: { status: 'draft' } });
        return;
      }
      if (row.status !== 'scheduled' && row.status !== 'sending') throw new ApiError(409, 'email_send_not_cancellable');
      await client.query(`UPDATE push.sends SET status = 'cancelled', cancelled_at = now(), finished_at = CASE WHEN status = 'sending' THEN now() END, updated_by = $2, updated_at = now() WHERE id = $1`, [row.id, company.userId]);
      const left = await client.query(`UPDATE push.deliveries SET status = 'cancelled', updated_at = now() WHERE send_id = $1 AND status = 'queued'`, [row.id]);
      await this.audit.record(client, { action: 'cancel', record: { type: 'push_send', id: row.id, label: row.name }, before: { status: row.status }, after: { status: 'cancelled', notSent: left.rowCount ?? 0 } });
    });
    return this.get(company, id, language);
  }

  // ------------------------------------------------------------ the report

  async deliveries(company: CompanyContext, id: string, query: Record<string, unknown>) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id);
      const status = typeof query.status === 'string' && ['queued', 'sent', 'delivered', 'failed', 'skipped', 'cancelled', 'clicked'].includes(query.status) ? query.status : null;
      const { rows } = await client.query<DeliveryRow>(`${DELIVERIES_SQL} AND ($2::text IS NULL OR d.status = $2 OR ($2 = 'clicked' AND d.clicked_at IS NOT NULL)) ORDER BY coalesce(d.sent_at, d.due_at), d.id LIMIT 500`, [row.id, status]);
      return { items: rows.map((item) => deliveryView(item, can(company, 'contacts:view'))) };
    });
  }

  async exportCsv(company: CompanyContext, id: string): Promise<{ csv: string; filename: string }> {
    return this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id);
      const { rows } = await client.query<DeliveryRow>(`${DELIVERIES_SQL} ORDER BY coalesce(d.sent_at, d.due_at), d.id LIMIT ${MAX_RECIPIENTS}`, [row.id]);
      const unmasked = can(company, 'contacts:view');
      const lines = [['contact', 'platform', 'status', 'reason', 'due_at', 'moved_to_window', 'sent_at', 'delivered_at', 'clicked_at'].join(',')];
      for (const item of rows) {
        const view = deliveryView(item, unmasked);
        lines.push([view.contact, view.platform, view.status, view.reason, view.dueAt, view.moved ? 'yes' : 'no', view.sentAt, view.deliveredAt, view.clickedAt].map((cell) => csvCell(cell ?? '')).join(','));
      }
      const counts = await this.counts(client, row.id);
      const totals = stats(counts);
      lines.push('');
      lines.push(['total', 'sent', 'delivered', 'clicked', 'failed', 'skipped', 'delivery_rate', 'click_rate'].join(','));
      lines.push([counts.total, counts.sent, counts.delivered, counts.clicked, counts.failed, counts.skipped, totals.deliveryRate ?? '', totals.clickRate ?? ''].map((cell) => csvCell(cell)).join(','));
      await this.audit.record(client, { action: 'export', record: { type: 'push_send', id: row.id, label: row.name }, after: { rows: rows.length, masked: !unmasked } });
      const slug = row.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'push';
      return { csv: `${lines.join('\r\n')}\r\n`, filename: `push-${slug}.csv` };
    });
  }

  /**
   * This computer only (mock push service): { event: delivered | clicked, deliveryId? } — what a
   * browser would report. delivered: that delivery, or every sent one; clicked: that delivery, or
   * the first delivered one not clicked yet (through the same click path as a real click).
   */
  async simulate(company: CompanyContext, id: string, body: unknown, language: Language) {
    if (!mocksAllowed(this.config)) throw ApiError.notFound();
    if (!can(company, 'sends:send')) throw ApiError.forbidden();
    const input = objectWithOnly(body ?? {}, ['event', 'deliveryId']);
    if (input.event !== 'delivered' && input.event !== 'clicked' && input.event !== 'opened') throw ApiError.invalidFields([{ field: 'event', code: 'invalid_choice' }]);
    const deliveryId = typeof input.deliveryId === 'string' && isUuid(input.deliveryId) ? input.deliveryId : null;
    const changed = await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id);
      const mode = (await client.query<{ mode: string }>('SELECT mode FROM push.settings WHERE brand_id = $1', [row.brand_id])).rows[0]?.mode;
      if (mode === 'live') throw new ApiError(409, 'messaging_mock_only');
      if (input.event === 'delivered') {
        const result = await client.query(
          `UPDATE push.deliveries SET status = 'delivered', delivered_at = coalesce(delivered_at, now()), updated_at = now() WHERE send_id = $1 AND status = 'sent' AND ($2::uuid IS NULL OR id = $2)`,
          [row.id, deliveryId],
        );
        return result.rowCount ?? 0;
      }
      if (input.event === 'opened') {
        // M20-04: what the app reports when it is opened from the push (timeline: push.opened).
        const opened = (await client.query<{ id: string }>(`SELECT id FROM push.deliveries WHERE send_id = $1 AND status IN ('sent', 'delivered') AND opened_at IS NULL AND ($2::uuid IS NULL OR id = $2) ORDER BY sent_at, id LIMIT 1`, [row.id, deliveryId])).rows[0];
        if (!opened) return 0;
        return (await recordPushOpened(client, this.contactEvents, opened.id, new Date(), row.brand_id, 'simulated')).opened ? 1 : 0;
      }
      const target = (
        await client.query<{ id: string }>(
          `SELECT id FROM push.deliveries WHERE send_id = $1 AND status IN ('sent', 'delivered') AND clicked_at IS NULL AND ($2::uuid IS NULL OR id = $2) ORDER BY status = 'delivered' DESC, sent_at, id LIMIT 1`,
          [row.id, deliveryId],
        )
      ).rows[0];
      if (!target) return 0;
      return (await recordPushClick(client, target.id, row.id, new Date())) ? 1 : 0;
    });
    return { changed, send: await this.get(company, id, language) };
  }

  /** The tracked address of a push's link for one delivery (/r/<token>, the M06-05 click path). */
  trackedLink(tenantId: string, deliveryId: string, sendId: string): string {
    return `${this.config.webOrigin}/r/${clickToken(this.config.authSecret, tenantId, deliveryId, sendId)}`;
  }
}

type DeliveryRow = {
  id: string;
  contact_id: string;
  contact_name: string | null;
  platform: string;
  status: string;
  reason: string | null;
  due_at: Date;
  moved: boolean;
  sent_at: Date | null;
  delivered_at: Date | null;
  clicked_at: Date | null;
};

const DELIVERIES_SQL = `SELECT d.id, d.contact_id, c.display_name AS contact_name, s.platform, d.status, d.reason, d.due_at, d.moved, d.sent_at, d.delivered_at, d.clicked_at
  FROM push.deliveries d JOIN push.subscriptions s ON s.id = d.subscription_id LEFT JOIN contacts.contacts c ON c.id = d.contact_id WHERE d.send_id = $1`;

function deliveryView(row: DeliveryRow, unmasked: boolean) {
  return {
    id: row.id,
    contact: unmasked ? (row.contact_name ?? '') : `${row.contact_id.slice(0, 4)}…`,
    contactId: unmasked ? row.contact_id : null,
    platform: row.platform,
    status: row.status,
    reason: row.reason,
    dueAt: row.due_at.toISOString(),
    moved: row.moved,
    sentAt: row.sent_at?.toISOString() ?? null,
    deliveredAt: row.delivered_at?.toISOString() ?? null,
    clickedAt: row.clicked_at?.toISOString() ?? null,
  };
}

/** The counts with their rates: delivered of sent, clicked of delivered (one decimal, whole-number maths). */
function stats(counts: Counts) {
  return { ...counts, deliveryRate: pushRate(counts.delivered, counts.sent), clickRate: pushRate(counts.clicked, counts.delivered) };
}
