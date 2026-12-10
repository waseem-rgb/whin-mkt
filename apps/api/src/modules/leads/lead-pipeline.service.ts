// M08-05 (MQL → SQL hand-off) and M08-09 (the lead inbox): the built-in lead pipeline on
// pipeline.records (THE lead record, WD-56), working with no CRM (ADR-0002):
//  - every new lead (any source, through LeadIntakeService) gets an owner by the owner rules
//    (round robin, by brand, country / city, source; else the fallback owner), an SLA timer and,
//    when its consent basis allows a reply, a queued auto-reply (LeadAutoReplyService);
//  - new → MQL (score threshold, M08-04) → SQL ("Hand to sales", or automatically at MQL when the
//    company's rules say so) → the sales owner accepts or rejects (reason) → won / lost (reason);
//  - a lead nobody contacted (reply sent, call logged, status changed by a person) within the set
//    hours raises one Inbox alert (on behalf of its owner, so managers see it waiting and the owner
//    sees it as theirs); contacting it withdraws the alert;
//  - when the company's WHIN-CRM link is connected (the local mock here), an SQL is created in the
//    CRM (and updated there on new activity); the CRM's lead.accepted / lead.rejected /
//    deal.stage_changed webhooks set the sales status back here — the CRM wins (WD-68).
// Everything is audited and goes on the lead's own timeline (pipeline.lead_events).
import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { AuditService, SYSTEM } from '../audit/audit.service.js';
import { maskEmail } from '../audit/audit-values.js';
import { maskName } from '../ai/redaction.js';
import { isUuid, maskPhone, objectWithOnly } from '../contacts/contact-input.js';
import { InboxService } from '../inbox/inbox.service.js';
import { can, type CompanyContext, mayUseBrand } from '../identity/session-context.js';
import { IntegrationsService } from '../integrations/integrations.service.js';
import { ConversationsService } from '../messaging/conversations.service.js';
import { type LeadEvent, LeadIntakeService } from './lead-intake.service.js';
import {
  ACTIONS,
  type Action,
  actionForColumn,
  applyAction,
  type AutoHandoff,
  autoHandoffApplies,
  type Column,
  COLUMNS,
  columnOf,
  type OwnerRule,
  pickOwner,
  readAutoHandoff,
  readOwnerRules,
  readSla,
  type SalesStatus,
  type SlaSettings,
  slaDue,
  slaHours,
  slaState,
  SOURCES,
  type Stage,
} from './pipeline-rules.js';
import { onlyActive } from '../platform/site-settings.js';

export const SLA_ALERT = 'lead.sla-breach';
const background = process.env.NODE_ENV !== 'test' && !process.env.VITEST;
const JOB_EVERY_MS = 30_000;
const OPEN = `('new', 'working', 'qualified')`;
const CONTACT_KINDS = ['call', 'email', 'whatsapp', 'sms', 'meeting', 'other'] as const;

type Language = 'en' | 'ar' | 'hi';

export type LeadRow = {
  id: string;
  brand_id: string;
  brand_name: string;
  contact_id: string | null;
  display_name: string | null;
  email: string | null;
  phone: string | null;
  whatsapp: string | null;
  city: string | null;
  country: string | null;
  contact_language: string | null;
  crm_contact_id: string | null;
  title: string;
  status: string;
  stage: Stage;
  sales_status: SalesStatus | null;
  status_reason: string | null;
  owner_id: string | null;
  owner_name: string | null;
  source: string;
  system: 'built_in' | 'crm';
  crm_id: string | null;
  crm_status: string | null;
  crm_error: string | null;
  crm_synced_at: Date | null;
  utm: Record<string, string>;
  campaign_id: string | null;
  campaign_name: string | null;
  consent_basis: string;
  score: number;
  mql_at: Date | null;
  sql_at: Date | null;
  accepted_at: Date | null;
  contacted_at: Date | null;
  sla_due_at: Date | null;
  sla_alerted_at: Date | null;
  sla_request_id: string | null;
  auto_reply: Record<string, unknown> | null;
  auto_reply_due_at: Date | null;
  quality_grade: string | null;
  quality_score: number | null;
  quality_checks: { id: string; result: string; reason: string }[] | null;
  quality_checked_at: Date | null;
  quality_review: string | null;
  quality_reviewed_by_name: string | null;
  quality_reviewed_at: Date | null;
  ai_line: Record<string, { text: string; need?: string; budget?: string; urgency?: string; at: string }>;
  ai_summary: Record<string, { text: string; at: string }>;
  details: Record<string, string>;
  channel: string | null;
  created_at: Date;
  updated_at: Date;
  closed_at: Date | null;
  last_activity_at: Date | null;
  handed_by_name: string | null;
  /** M08-06 / M08-08: the ad that brought the lead. */
  ad: Record<string, string> | null;
  /** M08-10: the amount of a won deal (its own currency). */
  won_amount: string | null;
  won_currency: string | null;
};

export const LEAD_SELECT = `SELECT r.id, r.brand_id, b.name AS brand_name, r.contact_id, c.display_name, c.email, c.phone, c.whatsapp, c.city, c.country, c.language AS contact_language, c.crm_id AS crm_contact_id,
  r.title, r.status, r.stage, r.sales_status, r.status_reason, r.owner_id, r.owner_name, r.source, r.system, r.crm_id, r.crm_status, r.crm_error, r.crm_synced_at,
  r.utm, r.campaign_id, cm.name AS campaign_name, r.consent_basis, r.score, r.mql_at, r.sql_at, r.accepted_at, r.contacted_at, r.sla_due_at, r.sla_alerted_at, r.sla_request_id,
  r.auto_reply, r.auto_reply_due_at, r.ai_line, r.ai_summary, r.details, r.channel, r.created_at, r.updated_at, r.closed_at, r.last_activity_at, r.handed_by_name, r.ad, r.won_amount::text AS won_amount, r.won_currency,
  r.quality_grade, r.quality_score, r.quality_checks, r.quality_checked_at, r.quality_review, r.quality_reviewed_by_name, r.quality_reviewed_at
  FROM pipeline.records r JOIN tenant.brands b ON b.id = r.brand_id LEFT JOIN contacts.contacts c ON c.id = r.contact_id LEFT JOIN campaigns.campaigns cm ON cm.id = r.campaign_id`;

type SettingsRow = { owner_rules: OwnerRule[]; fallback_owner_id: string | null; round_robin: Record<string, number>; sla: SlaSettings; auto_handoff: AutoHandoff; updated_by_name: string; updated_at: Date | null };
const DEFAULT_SETTINGS: SettingsRow = { owner_rules: [], fallback_owner_id: null, round_robin: {}, sla: { default: 24 }, auto_handoff: { enabled: false, conditions: [] }, updated_by_name: '', updated_at: null };

const COLUMN_SQL: Record<Column | 'open', string> = {
  open: `r.status IN ${OPEN}`,
  new: `r.stage = 'new' AND r.status IN ${OPEN}`,
  mql: `r.stage = 'mql' AND r.status IN ${OPEN}`,
  sql: `r.stage = 'sql' AND r.sales_status = 'pending' AND r.status IN ${OPEN}`,
  accepted: `r.stage = 'sql' AND r.sales_status = 'accepted' AND r.status IN ${OPEN}`,
  won: `r.status = 'won'`,
  lost: `r.status = 'lost'`,
  rejected: `r.status = 'rejected'`,
};

const isOpen = (status: string) => ['new', 'working', 'qualified'].includes(status);
const iso = (value: Date | null) => value?.toISOString() ?? null;

@Injectable()
export class LeadPipelineService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('LeadPipeline');
  private timer: NodeJS.Timeout | null = null;
  /** Other jobs run on the same timer (the auto-reply queue registers itself). */
  private readonly jobs: ((tenantId: string, now: Date) => Promise<unknown>)[] = [];

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(InboxService) private readonly inbox: InboxService,
    @Inject(IntegrationsService) private readonly integrations: IntegrationsService,
    @Inject(LeadIntakeService) private readonly intake: LeadIntakeService,
    @Inject(ConversationsService) private readonly conversations: ConversationsService,
  ) {}

  onModuleInit(): void {
    this.inbox.registerType(SLA_ALERT, {
      permission: 'contacts:view',
      notice: true,
      describe: {
        name: { en: 'Lead not contacted in time', ar: 'لم يتم التواصل مع العميل المحتمل في الوقت المحدد', hi: 'लीड से समय पर संपर्क नहीं हुआ' },
        fields: {
          owner: { en: 'Owner', ar: 'المسؤول', hi: 'ज़िम्मेदार' },
          source: { en: 'Source', ar: 'المصدر', hi: 'स्रोत' },
          due: { en: 'Due by', ar: 'الموعد النهائي', hi: 'समय सीमा' },
        },
        reasons: {
          lead_sla_breached: {
            en: 'Nobody has contacted this lead within {hours} hours. Owner: {owner}.',
            ar: 'لم يتواصل أحد مع هذا العميل المحتمل خلال {hours} ساعة. المسؤول: {owner}.',
            hi: '{hours} घंटे में किसी ने इस लीड से संपर्क नहीं किया। ज़िम्मेदार: {owner}।',
          },
        },
      },
    });
    this.intake.onLead((client, tenantId, lead, now) => this.onLead(client, tenantId, lead, now));
    this.intake.onMql((client, tenantId, leadIds, now) => this.onMql(client, tenantId, leadIds, now));
    // A person's reply from Conversations counts as contacting that person's open leads.
    this.conversations.onReplySent((client, input) => this.contactedByReply(client, input));
    // WHIN-CRM's answers (webhooks through the signed integrations path): the CRM wins.
    for (const type of ['lead.accepted', 'lead.rejected', 'deal.stage_changed']) {
      this.integrations.onInbound('crm', type, (client, tenantId, event, now) => this.fromCrm(client, event, now));
    }
    if (!background) return;
    this.timer = setInterval(() => void this.tick().catch((error: Error) => this.logger.warn(`Lead jobs failed: ${error.message.split('\n')[0]}`)), JOB_EVERY_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** The auto-reply queue (and later jobs) run on the pipeline's timer. */
  addJob(job: (tenantId: string, now: Date) => Promise<unknown>): void {
    this.jobs.push(job);
  }

  /** One round of the background jobs for every company with due work (tests call the parts). */
  async tick(now = new Date()): Promise<void> {
    const rows = await onlyActive(this.database.pool, (await this.database.pool.query<{ id: string }>('SELECT pipeline.companies_with_due_work($1) AS id', [now])).rows);
    for (const { id } of rows) {
      await this.checkSla(id, now);
      for (const job of this.jobs) await job(id, now);
    }
    const crm = await this.database.pool.query<{ id: string }>('SELECT pipeline.companies_with_crm_work() AS id');
    for (const { id } of await onlyActive(this.database.pool, crm.rows)) await this.syncCrm(id, now);
  }

  // ------------------------------------------------------------ settings

  async settingsRow(client: pg.PoolClient, lock = false): Promise<SettingsRow> {
    const { rows } = await client.query<SettingsRow>(`SELECT owner_rules, fallback_owner_id, round_robin, sla, auto_handoff, updated_by_name, updated_at FROM pipeline.settings${lock ? ' FOR UPDATE' : ''}`);
    return rows[0] ?? DEFAULT_SETTINGS;
  }

  private async members(client: pg.PoolClient): Promise<{ id: string; name: string; email: string; role: string }[]> {
    const { rows } = await client.query<{ id: string; name: string; email: string; role: string }>(
      `SELECT u.id, u.name, u.email, m.role FROM identity.memberships m JOIN identity.users u ON u.id = m.user_id
        WHERE m.tenant_id = current_setting('app.tenant_id')::uuid AND m.role <> 'viewer' ORDER BY u.name`,
    );
    return rows;
  }

  /** GET /v1/leads/settings: the owner rules, SLA hours, automatic hand-off and WhatsApp lead brands. */
  async settings(company: CompanyContext) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.settingsRow(client);
      const members = can(company, 'users:view') || can(company, 'contacts:edit') ? await this.members(client) : [];
      const brands = await client.query<{ id: string; name: string; whatsapp_leads: boolean }>(`SELECT id, name, whatsapp_leads FROM tenant.brands WHERE status = 'active' ORDER BY name`);
      return {
        ownerRules: row.owner_rules,
        fallbackOwnerId: row.fallback_owner_id,
        sla: row.sla,
        autoHandoff: row.auto_handoff,
        whatsappLeadBrands: brands.rows.filter((brand) => brand.whatsapp_leads && mayUseBrand(company, brand.id)).map((brand) => brand.id),
        members: members.map((member) => ({ id: member.id, name: member.name, role: member.role })),
        brands: brands.rows.filter((brand) => mayUseBrand(company, brand.id)).map((brand) => ({ id: brand.id, name: brand.name })),
        sources: SOURCES,
        updatedBy: row.updated_by_name || null,
        updatedAt: iso(row.updated_at),
        canEdit: can(company, 'company:edit'),
      };
    });
  }

  /** PUT /v1/leads/settings { ownerRules, fallbackOwnerId, sla, autoHandoff, whatsappLeadBrands }. */
  async saveSettings(company: CompanyContext, body: unknown) {
    if (!can(company, 'company:edit')) throw ApiError.forbidden();
    const input = objectWithOnly(body, ['ownerRules', 'fallbackOwnerId', 'sla', 'autoHandoff', 'whatsappLeadBrands']);
    await this.database.inTenant(company.tenantId, async (client) => {
      const members = new Set((await this.members(client)).map((member) => member.id));
      const before = await this.settingsRow(client, true);
      const ownerRules = readOwnerRules(input.ownerRules ?? [], members);
      const brands = new Set((await client.query<{ id: string }>('SELECT id FROM tenant.brands')).rows.map((row) => row.id));
      for (const rule of ownerRules) if (rule.match.brandIds?.some((id) => !brands.has(id))) throw ApiError.invalidFields([{ field: `ownerRules`, code: 'invalid_choice' }]);
      const fallback = input.fallbackOwnerId ?? null;
      if (fallback !== null && (typeof fallback !== 'string' || !members.has(fallback))) throw ApiError.invalidFields([{ field: 'fallbackOwnerId', code: 'invalid_choice' }]);
      const sla = readSla(input.sla ?? { default: 24 });
      const autoHandoff = readAutoHandoff(input.autoHandoff ?? { enabled: false, conditions: [] });
      const whatsapp = input.whatsappLeadBrands ?? [];
      if (!Array.isArray(whatsapp) || !whatsapp.every((id) => typeof id === 'string' && brands.has(id))) throw ApiError.invalidFields([{ field: 'whatsappLeadBrands', code: 'invalid_choice' }]);
      // Round-robin counts of rules that are gone are dropped.
      const counts = Object.fromEntries(Object.entries(before.round_robin).filter(([id]) => ownerRules.some((rule) => rule.id === id)));
      await client.query(
        `INSERT INTO pipeline.settings (tenant_id, owner_rules, fallback_owner_id, round_robin, sla, auto_handoff, updated_by, updated_by_name, updated_at)
         VALUES (current_setting('app.tenant_id')::uuid, $1, $2, $3, $4, $5, $6, $7, now())
         ON CONFLICT (tenant_id) DO UPDATE SET owner_rules = EXCLUDED.owner_rules, fallback_owner_id = EXCLUDED.fallback_owner_id, round_robin = EXCLUDED.round_robin,
           sla = EXCLUDED.sla, auto_handoff = EXCLUDED.auto_handoff, updated_by = EXCLUDED.updated_by, updated_by_name = EXCLUDED.updated_by_name, updated_at = now()`,
        [JSON.stringify(ownerRules), fallback, JSON.stringify(counts), JSON.stringify(sla), JSON.stringify(autoHandoff), company.userId, company.userName],
      );
      // Brands an Agency member cannot see keep their setting.
      const visible = [...brands].filter((id) => mayUseBrand(company, id));
      await client.query(`UPDATE tenant.brands SET whatsapp_leads = (id = ANY($1::uuid[])) WHERE id = ANY($2::uuid[]) AND whatsapp_leads <> (id = ANY($1::uuid[]))`, [whatsapp, visible]);
      await this.audit.record(client, {
        action: 'update',
        record: { type: 'lead_pipeline', id: null, label: 'Lead pipeline' },
        before: { ownerRules: before.owner_rules.length, fallbackOwnerId: before.fallback_owner_id, sla: JSON.stringify(before.sla), autoHandoff: JSON.stringify(before.auto_handoff) },
        after: { ownerRules: ownerRules.length, fallbackOwnerId: fallback, sla: JSON.stringify(sla), autoHandoff: JSON.stringify(autoHandoff), whatsappLeadBrands: whatsapp.length },
      });
    });
    return this.settings(company);
  }

  // ------------------------------------------------------------ hooks from the intake and scoring

  /** A lead came in: a new one gets its owner, SLA timer and queued auto-reply; an old one a timeline line. */
  private async onLead(client: pg.PoolClient, _tenantId: string, lead: LeadEvent, now: Date): Promise<void> {
    if (!lead.created) {
      await this.event(client, lead.leadId, 'activity', { source: lead.source }, null, now);
      return;
    }
    const settings = await this.settingsRow(client, true);
    const facts = await client.query<{ country: string | null; city: string | null; consent_basis: string; stage: Stage }>(
      `SELECT c.country, c.city, r.consent_basis, r.stage FROM pipeline.records r LEFT JOIN contacts.contacts c ON c.id = r.contact_id WHERE r.id = $1`,
      [lead.leadId],
    );
    const fact = facts.rows[0]!;
    const members = await this.members(client);
    const active = new Set(members.map((member) => member.id));
    const picked = pickOwner(settings.owner_rules, settings.fallback_owner_id, { brandId: lead.brandId, country: fact.country, city: fact.city, source: lead.source }, settings.round_robin, active);
    if (picked.counts !== settings.round_robin) await client.query('UPDATE pipeline.settings SET round_robin = $1', [JSON.stringify(picked.counts)]);
    const owner = members.find((member) => member.id === picked.userId) ?? null;
    const due = slaDue(settings.sla, fact.stage, lead.source, now);
    await client.query(
      `UPDATE pipeline.records SET owner_id = coalesce(owner_id, $2), owner_name = coalesce(owner_name, $3), assigned_at = CASE WHEN $2::uuid IS NOT NULL THEN $4::timestamptz END,
         sla_due_at = $5, auto_reply_due_at = CASE WHEN consent_basis <> 'none' THEN $4::timestamptz END WHERE id = $1`,
      [lead.leadId, owner?.id ?? null, owner?.name ?? null, now, due],
    );
    await this.event(client, lead.leadId, 'created', { source: lead.source }, null, now);
    if (owner) await this.event(client, lead.leadId, 'assigned', { owner: owner.name, rule: picked.ruleId ?? 'fallback' }, null, now);
    await this.audit.record(client, {
      action: 'assign',
      actor: SYSTEM,
      record: { type: 'pipeline_record', id: lead.leadId, label: 'lead' },
      after: { owner: owner?.name ?? null, rule: picked.ruleId ?? (owner ? 'fallback' : null), slaDueAt: due.toISOString() },
    });
  }

  /** Leads that became MQL: timeline, and the automatic hand-off when its rules hold. */
  private async onMql(client: pg.PoolClient, _tenantId: string, leadIds: string[], now: Date): Promise<void> {
    const settings = await this.settingsRow(client);
    for (const id of leadIds) {
      await this.event(client, id, 'mql', {}, null, now);
      const lead = await this.lockedLead(client, id);
      if (!lead || !autoHandoffApplies(settings.auto_handoff, { source: lead.source, brandId: lead.brand_id, consentBasis: lead.consent_basis, country: lead.country })) continue;
      if (lead.stage === 'sql' || !isOpen(lead.status)) continue;
      await this.applyMove(client, lead, 'hand_off', null, { name: null, system: true }, now, settings);
    }
  }

  /** A reply sent from Conversations: the person's open leads in that brand count as contacted. */
  private async contactedByReply(client: pg.PoolClient, input: { contactId: string | null; brandId: string; channel: string; by: string; now: Date }): Promise<void> {
    if (!input.contactId) return;
    const { rows } = await client.query<{ id: string }>(
      `SELECT id FROM pipeline.records WHERE kind = 'lead' AND contact_id = $1 AND brand_id = $2 AND status IN ${OPEN} AND contacted_at IS NULL FOR UPDATE`,
      [input.contactId, input.brandId],
    );
    for (const row of rows) await this.markContacted(client, row.id, { kind: input.channel, by: input.by, auto: false }, input.now);
  }

  // ------------------------------------------------------------ reading

  private brandScope(company: CompanyContext, params: unknown[]): string {
    params.push(company.brandIds);
    return `($${params.length}::uuid[] IS NULL OR r.brand_id = ANY($${params.length}::uuid[]))`;
  }

  /** GET /v1/leads: the lead inbox, newest first, with filters (source, column, owner, score, brand, campaign, dates, SLA). */
  async list(company: CompanyContext, query: Record<string, unknown>, language: Language, now = new Date()) {
    const params: unknown[] = [];
    const where = [`r.kind = 'lead'`, this.brandScope(company, params)];
    const add = (sql: (n: number) => string, value: unknown) => {
      params.push(value);
      where.push(sql(params.length));
    };
    const text = (key: string) => (typeof query[key] === 'string' && (query[key] as string).trim() ? (query[key] as string).trim() : null);
    const status = text('status');
    if (status && (status in COLUMN_SQL)) where.push(COLUMN_SQL[status as Column]);
    const source = text('source');
    if (source) add((n) => `r.source = $${n}`, source.slice(0, 40));
    const brandId = text('brandId');
    if (brandId && isUuid(brandId)) add((n) => `r.brand_id = $${n}`, brandId);
    const campaignId = text('campaignId');
    if (campaignId && isUuid(campaignId)) add((n) => `r.campaign_id = $${n}`, campaignId);
    const owner = text('ownerId');
    if (owner === 'me') add((n) => `r.owner_id = $${n}`, company.userId);
    else if (owner === 'none') where.push('r.owner_id IS NULL');
    else if (owner && isUuid(owner)) add((n) => `r.owner_id = $${n}`, owner);
    const grade = text('grade');
    if (grade && ['A', 'B', 'C', 'D'].includes(grade)) add((n) => `r.quality_grade = $${n}`, grade);
    const minScore = Number(text('minScore'));
    if (text('minScore') && Number.isFinite(minScore)) add((n) => `r.score >= $${n}`, Math.trunc(minScore));
    const maxScore = Number(text('maxScore'));
    if (text('maxScore') && Number.isFinite(maxScore)) add((n) => `r.score <= $${n}`, Math.trunc(maxScore));
    const from = text('from');
    if (from && /^\d{4}-\d{2}-\d{2}$/.test(from)) add((n) => `r.created_at >= $${n}::date`, from);
    const to = text('to');
    if (to && /^\d{4}-\d{2}-\d{2}$/.test(to)) add((n) => `r.created_at < ($${n}::date + 1)`, to);
    const sla = text('sla');
    if (sla === 'breached') add((n) => `r.status IN ${OPEN} AND r.contacted_at IS NULL AND r.sla_due_at < $${n}`, now);
    else if (sla === 'running') add((n) => `r.status IN ${OPEN} AND r.contacted_at IS NULL AND r.sla_due_at >= $${n}`, now);
    const q = text('q');
    if (q && can(company, 'contacts:view')) add((n) => `(c.display_name ILIKE $${n} OR c.email ILIKE $${n} OR c.phone LIKE $${n} OR r.title ILIKE $${n})`, `%${q.slice(0, 80).replace(/[%_\\]/g, (m) => `\\${m}`)}%`);
    const limit = Math.min(Math.max(Number(query.limit) || 100, 1), 200);
    return this.database.inTenant(company.tenantId, async (client) => {
      const { rows } = await client.query<LeadRow>(`${LEAD_SELECT} WHERE ${where.join(' AND ')} ORDER BY r.created_at DESC, r.id LIMIT ${limit + 1}`, params);
      const countParams: unknown[] = [];
      const scope = this.brandScope(company, countParams);
      countParams.push(now);
      const counts = (
        await client.query<{ open: number; breached: number; mine: number; unassigned: number }>(
          `SELECT count(*) FILTER (WHERE r.status IN ${OPEN})::int AS open,
                  count(*) FILTER (WHERE r.status IN ${OPEN} AND r.contacted_at IS NULL AND r.sla_due_at < $2)::int AS breached,
                  count(*) FILTER (WHERE r.status IN ${OPEN} AND r.owner_id = $3)::int AS mine,
                  count(*) FILTER (WHERE r.status IN ${OPEN} AND r.owner_id IS NULL)::int AS unassigned
             FROM pipeline.records r WHERE r.kind = 'lead' AND ${scope}`,
          [...countParams, company.userId],
        )
      ).rows[0]!;
      return {
        items: rows.slice(0, limit).map((row) => this.item(row, company, language, now)),
        more: rows.length > limit,
        counts,
        masked: !can(company, 'contacts:view'),
        canEdit: can(company, 'contacts:edit'),
      };
    });
  }

  /** GET /v1/leads/board: the same leads by column (at most 50 per column). */
  async board(company: CompanyContext, query: Record<string, unknown>, language: Language, now = new Date()) {
    const columns = {} as Record<Column, ReturnType<LeadPipelineService['item']>[]>;
    const totals = {} as Record<Column, number>;
    const params: unknown[] = [];
    const where = [`r.kind = 'lead'`, this.brandScope(company, params)];
    const add = (sql: (n: number) => string, value: unknown) => {
      params.push(value);
      where.push(sql(params.length));
    };
    if (typeof query.brandId === 'string' && isUuid(query.brandId)) add((n) => `r.brand_id = $${n}`, query.brandId);
    if (query.ownerId === 'me') add((n) => `r.owner_id = $${n}`, company.userId);
    else if (typeof query.ownerId === 'string' && isUuid(query.ownerId)) add((n) => `r.owner_id = $${n}`, query.ownerId);
    if (typeof query.source === 'string' && query.source) add((n) => `r.source = $${n}`, query.source.slice(0, 40));
    return this.database.inTenant(company.tenantId, async (client) => {
      for (const column of COLUMNS) {
        // Closed columns show the last 30 days only.
        const recent = ['won', 'lost', 'rejected'].includes(column) ? ` AND coalesce(r.closed_at, r.updated_at) > $${params.length + 1}::timestamptz - interval '30 days'` : '';
        const extra = recent ? [now] : [];
        const { rows } = await client.query<LeadRow>(`${LEAD_SELECT} WHERE ${where.join(' AND ')} AND ${COLUMN_SQL[column]}${recent} ORDER BY r.score DESC, r.created_at DESC LIMIT 51`, [...params, ...extra]);
        columns[column] = rows.slice(0, 50).map((row) => this.item(row, company, language, now));
        totals[column] = rows.length;
      }
      return { columns, totals, order: COLUMNS, masked: !can(company, 'contacts:view'), canEdit: can(company, 'contacts:edit') };
    });
  }

  item(row: LeadRow, company: CompanyContext, language: Language, now: Date) {
    const masked = !can(company, 'contacts:view');
    const sla = slaState({ contactedAt: row.contacted_at, slaDueAt: row.sla_due_at, open: isOpen(row.status) }, now);
    const line = row.ai_line[language];
    const reply = row.auto_reply as { status?: string; channel?: string; at?: string } | null;
    return {
      id: row.id,
      title: row.title,
      brand: { id: row.brand_id, name: row.brand_name },
      contact: row.contact_id
        ? {
            id: masked ? null : row.contact_id,
            name: masked ? maskName(row.display_name ?? '') : (row.display_name ?? ''),
            email: row.email ? (masked ? maskEmail(row.email) : row.email) : null,
            phone: masked ? maskPhone(row.phone ?? row.whatsapp) : (row.phone ?? row.whatsapp),
            city: masked ? null : row.city,
          }
        : null,
      column: columnOf({ stage: row.stage, status: row.status, salesStatus: row.sales_status }),
      stage: row.stage,
      status: row.status,
      salesStatus: row.sales_status,
      reason: row.status_reason,
      owner: row.owner_id ? { id: row.owner_id, name: row.owner_name ?? '' } : null,
      source: row.source,
      channel: row.channel,
      campaign: row.campaign_id ? { id: row.campaign_id, name: row.campaign_name ?? '' } : null,
      consentBasis: row.consent_basis,
      score: row.score,
      // M18-06: the quality check (grade, score, each check with its reason).
      quality: row.quality_grade
        ? { grade: row.quality_grade, score: row.quality_score ?? 0, checks: row.quality_checks ?? [], checkedAt: iso(row.quality_checked_at), review: row.quality_review, reviewedByName: row.quality_reviewed_by_name, reviewedAt: iso(row.quality_reviewed_at) }
        : null,
      mql: row.mql_at !== null,
      system: row.system,
      crm: row.crm_id || row.crm_error ? { id: row.crm_id, status: row.crm_status, error: row.crm_error, syncedAt: iso(row.crm_synced_at) } : null,
      sla: { ...sla, dueAt: iso(row.sla_due_at), alerted: row.sla_alerted_at !== null },
      autoReply: reply ? { status: reply.status ?? 'queued', channel: reply.channel ?? null, at: reply.at ?? null } : row.auto_reply_due_at ? { status: 'queued', channel: row.channel, at: null } : null,
      line: line ? { text: line.text, need: line.need ?? null, budget: line.budget ?? null, urgency: line.urgency ?? null } : null,
      createdAt: row.created_at.toISOString(),
      lastActivityAt: iso(row.last_activity_at),
    };
  }

  private async visibleLead(client: pg.PoolClient, company: CompanyContext, id: string, lock = false): Promise<LeadRow> {
    if (!isUuid(id)) throw ApiError.notFound();
    const { rows } = await client.query<LeadRow>(`${LEAD_SELECT} WHERE r.id = $1 AND r.kind = 'lead'${lock ? ' FOR UPDATE OF r' : ''}`, [id]);
    const row = rows[0];
    if (!row || !mayUseBrand(company, row.brand_id)) throw ApiError.notFound();
    return row;
  }

  async lockedLead(client: pg.PoolClient, id: string): Promise<LeadRow | null> {
    const { rows } = await client.query<LeadRow>(`${LEAD_SELECT} WHERE r.id = $1 AND r.kind = 'lead' FOR UPDATE OF r`, [id]);
    return rows[0] ?? null;
  }

  /** GET /v1/leads/:id: the lead, its timeline, what the source said, its score history and the cached AI summary. */
  async get(company: CompanyContext, id: string, language: Language, now = new Date()) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.visibleLead(client, company, id);
      const masked = !can(company, 'contacts:view');
      const events = await client.query<{ id: string; type: string; data: Record<string, unknown>; actor_name: string | null; occurred_at: Date }>(
        'SELECT id, type, data, actor_name, occurred_at FROM pipeline.lead_events WHERE lead_id = $1 ORDER BY seq DESC LIMIT 100',
        [id],
      );
      const history =
        row.contact_id && !masked
          ? (
              await client.query<{ score_before: number; score_after: number; trigger: string; became_mql: boolean; occurred_at: Date }>(
                'SELECT score_before, score_after, trigger, became_mql, occurred_at FROM scoring.history WHERE contact_id = $1 ORDER BY seq DESC LIMIT 20',
                [row.contact_id],
              )
            ).rows.map((item) => ({ before: item.score_before, after: item.score_after, trigger: item.trigger, becameMql: item.became_mql, at: item.occurred_at.toISOString() }))
          : [];
      const summary = row.ai_summary[language];
      const reply = row.auto_reply as Record<string, unknown> | null;
      const crmLinked = (await client.query<{ status: string; mode: string }>(`SELECT status, mode FROM integrations.connections WHERE system = 'crm'`)).rows[0];
      const lead = this.item(row, company, language, now);
      return {
        ...lead,
        utm: row.utm,
        ad: row.ad,
        details: masked ? {} : row.details,
        handedBy: row.handed_by_name,
        mqlAt: iso(row.mql_at),
        sqlAt: iso(row.sql_at),
        acceptedAt: iso(row.accepted_at),
        contactedAt: iso(row.contacted_at),
        closedAt: iso(row.closed_at),
        won: row.won_amount !== null && row.won_currency ? { amount: row.won_amount.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, ''), currency: row.won_currency } : null,
        companyCurrency: (await client.query<{ currency: string }>(`SELECT currency FROM tenant.companies WHERE id = current_setting('app.tenant_id')::uuid`)).rows[0]!.currency,
        autoReply: reply ? { ...lead.autoReply, template: reply.template ?? null, reasons: reply.reasons ?? [], failure: reply.failure ?? null } : lead.autoReply,
        summary: summary ? { text: summary.text, at: summary.at } : null,
        history,
        timeline: events.rows.map((event) => ({ id: event.id, type: event.type, data: event.data, by: event.actor_name, at: event.occurred_at.toISOString() })),
        actions: this.allowedActions(row),
        crmLink: crmLinked ? { connected: crmLinked.status === 'connected', mock: crmLinked.mode === 'mock' } : { connected: false, mock: false },
        masked,
        canEdit: can(company, 'contacts:edit'),
      };
    });
  }

  private allowedActions(row: LeadRow): Action[] {
    return ACTIONS.filter((action) => {
      if (row.system === 'crm' && ['accept', 'reject', 'won', 'lost'].includes(action)) return false;
      try {
        applyAction({ stage: row.stage, status: row.status, salesStatus: row.sales_status }, action, 'x');
        return true;
      } catch {
        return false;
      }
    });
  }

  // ------------------------------------------------------------ changing a lead

  /** POST /v1/leads/:id/move { action | column, reason? }: hand to sales, accept, reject, won, lost, mark MQL. */
  async move(company: CompanyContext, id: string, body: unknown, language: Language, now = new Date()) {
    if (!can(company, 'contacts:edit')) throw ApiError.forbidden();
    const input = objectWithOnly(body, ['action', 'column', 'reason', 'ownerId', 'amount', 'currency']);
    const action = (typeof input.action === 'string' && (ACTIONS as readonly string[]).includes(input.action) ? input.action : typeof input.column === 'string' && (COLUMNS as readonly string[]).includes(input.column) ? actionForColumn(input.column as Column) : null) as Action | null;
    if (!action) throw ApiError.invalidFields([{ field: 'action', code: 'invalid_choice' }]);
    const reason = typeof input.reason === 'string' && input.reason.trim() ? input.reason.trim().slice(0, 300) : null;
    let handedOff = false;
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.visibleLead(client, company, id, true);
      // WD-68: once a lead lives in WHIN-CRM its sales statuses come from the CRM only.
      if (row.system === 'crm' && ['accept', 'reject', 'won', 'lost'].includes(action)) throw new ApiError(409, 'lead_crm_owned');
      if (action === 'hand_off' && input.ownerId !== undefined && input.ownerId !== null) await this.setOwner(client, company, row, input.ownerId, now);
      await this.applyMove(client, row, action, reason, { name: company.userName, system: false }, now);
      // M08-10: the deal's amount, typed on "Won" (optional; can be added later).
      if (action === 'won' && input.amount !== undefined && input.amount !== null && input.amount !== '') await this.saveWonAmount(client, row, input.amount, input.currency, company.userName, now);
      handedOff = action === 'hand_off';
    });
    if (handedOff) await this.syncCrm(company.tenantId, now, id);
    return this.get(company, id, language, now);
  }

  /** M08-10: checks an amount ("125000.50", up to the currency's decimals) and its currency. */
  private readMoney(amount: unknown, currency: unknown): { amount: string; currency: string } {
    const problems: FieldProblem[] = [];
    const text = typeof amount === 'number' ? String(amount) : typeof amount === 'string' ? amount.trim().replace(/,/g, '') : '';
    const code = typeof currency === 'string' ? currency.trim().toUpperCase() : '';
    if (!/^[A-Z]{3}$/.test(code) || !Intl.supportedValuesOf('currency').includes(code)) problems.push({ field: 'currency', code: 'invalid_choice' });
    const match = /^(\d{1,14})(?:\.(\d{1,4}))?$/.exec(text);
    if (!match) problems.push({ field: 'amount', code: 'field_invalid' });
    else if (!problems.length) {
      const decimals = new Intl.NumberFormat('en', { style: 'currency', currency: code }).resolvedOptions().maximumFractionDigits ?? 2;
      if (/[1-9]/.test((match[2] ?? '').slice(decimals))) problems.push({ field: 'amount', code: 'field_invalid' });
    }
    if (problems.length) throw ApiError.invalidFields(problems);
    return { amount: text, currency: code };
  }

  private async saveWonAmount(client: pg.PoolClient, row: LeadRow, amount: unknown, currency: unknown, by: string, now: Date): Promise<void> {
    const money = this.readMoney(amount, currency);
    await client.query('UPDATE pipeline.records SET won_amount = $2::numeric, won_currency = $3, updated_at = $4 WHERE id = $1', [row.id, money.amount, money.currency, now]);
    await this.event(client, row.id, 'won_amount', { amount: money.amount, currency: money.currency }, by, now);
    await this.audit.record(client, { action: 'update', record: { type: 'pipeline_record', id: row.id, label: 'lead' }, before: { wonAmount: row.won_amount, wonCurrency: row.won_currency }, after: { wonAmount: money.amount, wonCurrency: money.currency } });
  }

  /** POST /v1/leads/:id/won-amount { amount, currency }: the amount of a won deal (typed later, or corrected). */
  async setWonAmount(company: CompanyContext, id: string, body: unknown, language: Language, now = new Date()) {
    if (!can(company, 'contacts:edit')) throw ApiError.forbidden();
    const input = objectWithOnly(body, ['amount', 'currency']);
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.visibleLead(client, company, id, true);
      if (row.status !== 'won') throw new ApiError(409, 'lead_move_not_allowed');
      await this.saveWonAmount(client, row, input.amount, input.currency, company.userName, now);
    });
    return this.get(company, id, language, now);
  }

  private async applyMove(client: pg.PoolClient, row: LeadRow, action: Action, reason: string | null, by: { name: string | null; system: boolean }, now: Date, settings?: SettingsRow): Promise<void> {
    const next = applyAction({ stage: row.stage, status: row.status, salesStatus: row.sales_status }, action, reason);
    const closed = !isOpen(next.status);
    if (action === 'hand_off') {
      // The sales owner's own SLA starts now (WD-67).
      const sla = (settings ?? (await this.settingsRow(client))).sla;
      await client.query(
        `UPDATE pipeline.records SET stage = 'sql', status = 'qualified', sales_status = 'pending', sql_at = $2, handed_by_name = $3, mql_at = coalesce(mql_at, $2),
           contacted_at = NULL, sla_due_at = $4, sla_alerted_at = NULL, sla_request_id = NULL, crm_synced_at = NULL, crm_error = NULL, updated_at = $2 WHERE id = $1`,
        [row.id, now, by.name ?? 'Lead agent', slaDue(sla, 'sql', row.source, now)],
      );
      await this.withdrawAlert(client, row);
    } else {
      await client.query(
        `UPDATE pipeline.records SET stage = $2, status = $3, sales_status = $4, status_reason = $5, mql_at = CASE WHEN $2 = 'mql' THEN coalesce(mql_at, $6) ELSE mql_at END,
           accepted_at = CASE WHEN $4 = 'accepted' THEN coalesce(accepted_at, $6) ELSE accepted_at END, closed_at = CASE WHEN $7 THEN $6 ELSE NULL END,
           contacted_at = CASE WHEN $8 THEN contacted_at ELSE coalesce(contacted_at, $6) END, updated_at = $6 WHERE id = $1`,
        [row.id, next.stage, next.status, next.salesStatus, next.reason, now, closed, by.system],
      );
      if (!by.system) await this.withdrawAlert(client, row);
    }
    await this.event(client, row.id, action, { from: columnOf({ stage: row.stage, status: row.status, salesStatus: row.sales_status }), to: columnOf(next), ...(reason ? { reason } : {}) }, by.name ?? 'Lead agent', now);
    await this.audit.record(client, {
      action: 'update',
      ...(by.system ? { actor: SYSTEM } : {}),
      record: { type: 'pipeline_record', id: row.id, label: 'lead' },
      before: { stage: row.stage, status: row.status, salesStatus: row.sales_status },
      after: { stage: next.stage, status: next.status, salesStatus: next.salesStatus, reason: next.reason, move: action, automatic: by.system },
    });
  }

  private async setOwner(client: pg.PoolClient, company: CompanyContext, row: LeadRow, ownerId: unknown, now: Date): Promise<void> {
    if (typeof ownerId !== 'string' || !isUuid(ownerId)) throw ApiError.invalidFields([{ field: 'ownerId', code: 'invalid_choice' }]);
    const member = (await this.members(client)).find((person) => person.id === ownerId);
    if (!member) throw ApiError.invalidFields([{ field: 'ownerId', code: 'invalid_choice' }]);
    if (row.owner_id === member.id) return;
    await client.query(`UPDATE pipeline.records SET owner_id = $2, owner_name = $3, assigned_at = $4, crm_synced_at = CASE WHEN crm_id IS NOT NULL THEN NULL ELSE crm_synced_at END, updated_at = $4 WHERE id = $1`, [row.id, member.id, member.name, now]);
    await this.event(client, row.id, 'assigned', { owner: member.name, from: row.owner_name ?? null }, company.userName, now);
    await this.audit.record(client, { action: 'assign', record: { type: 'pipeline_record', id: row.id, label: 'lead' }, before: { owner: row.owner_name }, after: { owner: member.name } });
  }

  /** M18-07: a lead marked junk in the quality review is closed as lost (when still open). */
  async closeAsJunk(client: pg.PoolClient, company: CompanyContext, id: string, now: Date): Promise<void> {
    const row = await this.visibleLead(client, company, id, true);
    if (!isOpen(row.status)) return;
    await this.applyMove(client, row, 'lost', 'Junk lead (quality check)', { name: company.userName, system: false }, now);
  }

  /** M18-05: sets the owner of a lead just made in the caller's transaction (a lead added by hand). */
  async assignIn(client: pg.PoolClient, company: CompanyContext, id: string, ownerId: unknown, now: Date): Promise<void> {
    const row = await this.visibleLead(client, company, id, true);
    await this.setOwner(client, company, row, ownerId, now);
  }

  /** POST /v1/leads/:id/assign { ownerId } */
  async assign(company: CompanyContext, id: string, body: unknown, language: Language, now = new Date()) {
    if (!can(company, 'contacts:edit')) throw ApiError.forbidden();
    const input = objectWithOnly(body, ['ownerId']);
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.visibleLead(client, company, id, true);
      await this.setOwner(client, company, row, input.ownerId, now);
    });
    return this.get(company, id, language, now);
  }

  /** POST /v1/leads/assign { ids: [...], ownerId }: bulk assign (at most 100). */
  async bulkAssign(company: CompanyContext, body: unknown, now = new Date()) {
    if (!can(company, 'contacts:edit')) throw ApiError.forbidden();
    const input = objectWithOnly(body, ['ids', 'ownerId']);
    if (!Array.isArray(input.ids) || !input.ids.length || input.ids.length > 100 || !input.ids.every(isUuid)) throw ApiError.invalidFields([{ field: 'ids', code: 'field_invalid' }]);
    return this.database.inTenant(company.tenantId, async (client) => {
      let assigned = 0;
      for (const id of new Set(input.ids as string[])) {
        const row = await this.visibleLead(client, company, id, true);
        await this.setOwner(client, company, row, input.ownerId, now);
        assigned += 1;
      }
      return { assigned };
    });
  }

  /** POST /v1/leads/:id/contacted { kind, note? }: a call, email, meeting… logged; stops the SLA timer. */
  async logContact(company: CompanyContext, id: string, body: unknown, language: Language, now = new Date()) {
    if (!can(company, 'contacts:edit')) throw ApiError.forbidden();
    const input = objectWithOnly(body, ['kind', 'note']);
    if (!(CONTACT_KINDS as readonly unknown[]).includes(input.kind)) throw ApiError.invalidFields([{ field: 'kind', code: 'invalid_choice' }]);
    if (input.note !== undefined && input.note !== null && (typeof input.note !== 'string' || input.note.length > 500)) throw ApiError.invalidFields([{ field: 'note', code: 'field_too_long' }]);
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.visibleLead(client, company, id, true);
      if (!isOpen(row.status)) throw new ApiError(409, 'lead_move_not_allowed');
      await this.markContacted(client, row.id, { kind: input.kind as string, by: company.userName, auto: false, note: typeof input.note === 'string' && input.note.trim() ? input.note.trim() : null }, now);
      await this.audit.record(client, { action: 'update', record: { type: 'pipeline_record', id: row.id, label: 'lead' }, after: { contacted: input.kind as string } });
    });
    return this.get(company, id, language, now);
  }

  async markContacted(client: pg.PoolClient, leadId: string, input: { kind: string; by: string; auto: boolean; note?: string | null }, now: Date): Promise<void> {
    const { rows } = await client.query<LeadRow>(`${LEAD_SELECT} WHERE r.id = $1`, [leadId]);
    const row = rows[0];
    if (!row) return;
    await client.query(`UPDATE pipeline.records SET contacted_at = coalesce(contacted_at, $2), status = CASE WHEN status = 'new' THEN 'working' ELSE status END, updated_at = $2 WHERE id = $1`, [leadId, now]);
    // The note is the person's own words about the lead: kept on the lead's timeline only.
    await this.event(client, leadId, 'contacted', { kind: input.kind, ...(input.note ? { note: input.note.slice(0, 500) } : {}) }, input.by, now);
    await this.withdrawAlert(client, row);
  }

  private async withdrawAlert(client: pg.PoolClient, row: Pick<LeadRow, 'sla_request_id' | 'owner_id' | 'owner_name'>): Promise<void> {
    if (!row.sla_request_id) return;
    await this.inbox.withdrawByModule(client, row.sla_request_id, { type: 'agent', agentName: 'Lead agent', onBehalfOf: { id: row.owner_id ?? '00000000-0000-0000-0000-000000000000', name: row.owner_name ?? 'Lead agent' } }, 'Contacted');
  }

  // ------------------------------------------------------------ SLA alerts

  /** Leads past their SLA with no contact: one Inbox alert each, on behalf of the owner (or the company Owner). */
  async checkSla(tenantId: string, now = new Date(), only?: string[]): Promise<number> {
    return this.database.inTenant(tenantId, async (client) => {
      const { rows } = await client.query<LeadRow>(
        `${LEAD_SELECT} WHERE r.kind = 'lead' AND r.status IN ${OPEN} AND r.contacted_at IS NULL AND r.sla_alerted_at IS NULL AND r.sla_due_at <= $1 AND ($2::uuid[] IS NULL OR r.id = ANY($2::uuid[]))
          ORDER BY r.sla_due_at LIMIT 100 FOR UPDATE OF r SKIP LOCKED`,
        [now, only ?? null],
      );
      if (!rows.length) return 0;
      const settings = await this.settingsRow(client);
      const companyOwner = (
        await client.query<{ id: string; name: string }>(`SELECT u.id, u.name FROM identity.memberships m JOIN identity.users u ON u.id = m.user_id WHERE m.tenant_id = current_setting('app.tenant_id')::uuid AND m.role = 'owner' ORDER BY m.created_at LIMIT 1`)
      ).rows[0];
      let raised = 0;
      for (const row of rows) {
        const person = row.owner_id ? { id: row.owner_id, name: row.owner_name ?? '' } : companyOwner;
        if (!person) continue;
        const hours = slaHours(settings.sla, row.stage, row.source);
        const requestId = await this.inbox.raise(client, {
          type: SLA_ALERT,
          title: `${row.title} · ${row.brand_name}`.slice(0, 200),
          record: { type: 'pipeline_record', id: row.id, label: row.title },
          requestedBy: { type: 'agent', agentName: 'Lead agent', onBehalfOf: person },
          after: { owner: row.owner_name ?? '—', source: row.source, due: row.sla_due_at!.toISOString() },
          reasons: [{ code: 'lead_sla_breached', params: { hours, owner: row.owner_name ?? '—' } }],
          risk: 'normal',
        });
        await client.query('UPDATE pipeline.records SET sla_alerted_at = $2, sla_request_id = $3 WHERE id = $1', [row.id, now, requestId]);
        await this.event(client, row.id, 'sla_breached', { hours }, null, now);
        await this.audit.record(client, { action: 'send', actor: SYSTEM, record: { type: 'pipeline_record', id: row.id, label: 'lead' }, after: { slaAlert: requestId, hours, owner: row.owner_name } });
        raised += 1;
      }
      return raised;
    });
  }

  // ------------------------------------------------------------ WHIN-CRM

  private async crmConnected(tenantId: string): Promise<boolean> {
    return this.database.inTenant(tenantId, async (client) => (await client.query<{ status: string }>(`SELECT status FROM integrations.connections WHERE system = 'crm'`)).rows[0]?.status === 'connected');
  }

  /**
   * SQLs not yet in the CRM (or changed since): created there (handOffLead) or updated
   * (updateLead). One lead (`only`) after a person's hand-off; else every waiting one (the job).
   */
  async syncCrm(tenantId: string, now = new Date(), only?: string): Promise<number> {
    if (!(await this.crmConnected(tenantId))) return 0;
    const leads = await this.database.inTenant(tenantId, async (client) =>
      (
        await client.query<LeadRow & { owner_email: string | null }>(
          `${LEAD_SELECT.replace(' FROM pipeline.records r', ', (SELECT u.email FROM identity.users u WHERE u.id = r.owner_id) AS owner_email FROM pipeline.records r')}
            WHERE r.kind = 'lead' AND r.stage = 'sql' AND r.contact_id IS NOT NULL AND r.crm_synced_at IS NULL AND r.crm_error IS NULL AND ($1::uuid IS NULL OR r.id = $1) LIMIT 50`,
          [only ?? null],
        )
      ).rows,
    );
    if (!leads.length) return 0;
    const crm = await this.integrations.crm(tenantId);
    let done = 0;
    for (const lead of leads) {
      const note = lead.ai_summary.en?.text ?? lead.title;
      let result: { id: string; status: string } | null = null;
      let failure: string | null = null;
      try {
        result = lead.crm_id
          ? await crm.updateLead(lead.id, { score: lead.score, note, ownerEmail: lead.owner_email })
          : await crm.handOffLead({ marketingLeadId: lead.id, contactId: lead.crm_contact_id ?? lead.contact_id!, score: lead.score, campaignId: lead.campaign_id, source: lead.source, note });
      } catch (error) {
        this.logger.warn(`CRM lead ${lead.crm_id ? 'update' : 'hand-off'} failed (${(error as Error).name})`);
        failure = 'crm_failed';
      }
      await this.database.inTenant(tenantId, async (client) => {
        if (!result) {
          await client.query('UPDATE pipeline.records SET crm_error = $2 WHERE id = $1', [lead.id, failure]);
          await this.event(client, lead.id, 'crm_failed', {}, null, now);
          return;
        }
        const first = !lead.crm_id;
        // The CRM's answer to a new hand-off is its status (the mock accepts at once): the CRM wins.
        await client.query(
          `UPDATE pipeline.records SET system = 'crm', crm_id = $2, crm_synced_at = $3, crm_error = NULL,
             crm_status = CASE WHEN $4 THEN $5 ELSE crm_status END,
             sales_status = CASE WHEN $4 AND $5 = 'accepted' AND status IN ${OPEN} THEN 'accepted' ELSE sales_status END,
             accepted_at = CASE WHEN $4 AND $5 = 'accepted' THEN coalesce(accepted_at, $3) ELSE accepted_at END WHERE id = $1`,
          [lead.id, result.id, now, first, result.status],
        );
        await this.event(client, lead.id, first ? 'crm_handed_off' : 'crm_updated', { crmId: result.id, ...(first ? { status: result.status } : {}) }, 'WHIN-CRM', now);
        await this.audit.record(client, { action: 'send', actor: SYSTEM, record: { type: 'pipeline_record', id: lead.id, label: 'lead' }, after: { crm: first ? 'handed_off' : 'updated', crmId: result.id, crmStatus: result.status } });
      });
      done += 1;
    }
    return done;
  }

  /** POST /v1/leads/:id/crm-retry: the hand-off failed; try again now. */
  async crmRetry(company: CompanyContext, id: string, language: Language, now = new Date()) {
    if (!can(company, 'contacts:edit')) throw ApiError.forbidden();
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.visibleLead(client, company, id, true);
      if (row.stage !== 'sql') throw new ApiError(409, 'lead_move_not_allowed');
      await client.query('UPDATE pipeline.records SET crm_error = NULL, crm_synced_at = NULL WHERE id = $1', [id]);
    });
    await this.syncCrm(company.tenantId, now, id);
    return this.get(company, id, language, now);
  }

  /**
   * POST /v1/leads/:id/crm-mock-status { status: accepted | rejected | won | lost, reason? } — mock
   * mode only: the mock CRM sends its signed webhook through the real path (so the status comes
   * back exactly as a live CRM's would).
   */
  async crmMockStatus(company: CompanyContext, id: string, body: unknown, language: Language) {
    if (!can(company, 'contacts:edit')) throw ApiError.forbidden();
    const input = objectWithOnly(body, ['status', 'reason']);
    if (!['accepted', 'rejected', 'won', 'lost'].includes(input.status as string)) throw ApiError.invalidFields([{ field: 'status', code: 'invalid_choice' }]);
    const row = await this.database.inTenant(company.tenantId, (client) => this.visibleLead(client, company, id));
    if (!row.crm_id) throw new ApiError(409, 'lead_not_in_crm');
    const reason = typeof input.reason === 'string' ? input.reason.slice(0, 200) : null;
    const event =
      input.status === 'accepted' || input.status === 'rejected'
        ? { type: `lead.${input.status}`, data: { object: 'lead', id: row.crm_id, marketingLeadId: row.id, ...(reason ? { reason } : {}) } }
        : { type: 'deal.stage_changed', data: { object: 'deal', id: `deal-${row.crm_id}`, marketingLeadId: row.id, outcome: input.status, stage: input.status, ...(reason ? { reason } : {}) } };
    await this.integrations.sendMockEvent(company.tenantId, 'crm', event);
    return this.get(company, id, language);
  }

  /** A CRM webhook about one of our leads: its sales status is applied here (the CRM wins). */
  private async fromCrm(client: pg.PoolClient, event: { type: string; data: Record<string, unknown> }, now: Date): Promise<void> {
    const ourId = typeof event.data.marketingLeadId === 'string' && isUuid(event.data.marketingLeadId) ? event.data.marketingLeadId : null;
    const crmId = typeof event.data.id === 'string' ? event.data.id.slice(0, 100) : null;
    const { rows } = await client.query<{ id: string }>(`SELECT id FROM pipeline.records WHERE kind = 'lead' AND (id = $1 OR ($2::text IS NOT NULL AND crm_id = $2)) LIMIT 1`, [ourId, crmId]);
    if (!rows[0]) return;
    const lead = (await this.lockedLead(client, rows[0].id))!;
    const reason = typeof event.data.reason === 'string' ? event.data.reason.slice(0, 300) : null;
    const outcome = event.type === 'lead.accepted' ? 'accepted' : event.type === 'lead.rejected' ? 'rejected' : event.data.outcome === 'won' ? 'won' : event.data.outcome === 'lost' ? 'lost' : null;
    if (!outcome) return;
    const next =
      outcome === 'accepted'
        ? { status: isOpen(lead.status) ? 'qualified' : lead.status, sales: 'accepted' }
        : outcome === 'rejected'
          ? { status: 'rejected', sales: 'rejected' }
          : { status: outcome, sales: 'accepted' };
    if (lead.crm_status === outcome && lead.status === next.status) return;
    const closed = !isOpen(next.status);
    await client.query(
      `UPDATE pipeline.records SET stage = 'sql', status = $2, sales_status = $3, crm_status = $4, status_reason = coalesce($5, status_reason),
         accepted_at = CASE WHEN $3 = 'accepted' THEN coalesce(accepted_at, $6) ELSE accepted_at END, sql_at = coalesce(sql_at, $6),
         closed_at = CASE WHEN $7 THEN coalesce(closed_at, $6) ELSE NULL END, contacted_at = coalesce(contacted_at, $6), updated_at = $6 WHERE id = $1`,
      [lead.id, next.status, next.sales, outcome, reason, now, closed],
    );
    // M08-10: WHIN-CRM may send the deal's amount with "won" ({ amount, currency }).
    const money = event.data.amount && typeof event.data.amount === 'object' ? (event.data.amount as Record<string, unknown>) : null;
    if (outcome === 'won' && money) {
      try {
        const checked = this.readMoney(money.amount, money.currency);
        await client.query('UPDATE pipeline.records SET won_amount = $2::numeric, won_currency = $3 WHERE id = $1', [lead.id, checked.amount, checked.currency]);
      } catch {
        // A malformed amount is ignored (the status still applies); a person can type it on the lead.
      }
    }
    await this.withdrawAlert(client, lead);
    await this.event(client, lead.id, 'crm_status', { status: outcome, ...(reason ? { reason } : {}) }, 'WHIN-CRM', now);
    await this.audit.record(client, {
      action: 'update',
      actor: SYSTEM,
      record: { type: 'pipeline_record', id: lead.id, label: 'lead' },
      before: { status: lead.status, salesStatus: lead.sales_status },
      after: { status: next.status, salesStatus: next.sales, crmStatus: outcome, from: 'WHIN-CRM' },
    });
  }

  // ------------------------------------------------------------ timeline

  async event(client: pg.PoolClient, leadId: string, type: string, data: Record<string, unknown>, by: string | null, now: Date): Promise<void> {
    await client.query('INSERT INTO pipeline.lead_events (lead_id, type, data, actor_name, occurred_at) VALUES ($1, $2, $3, $4, $5)', [leadId, type, JSON.stringify(data), by, now]);
  }
}
