import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { type ErrorCode, type Language, messageIn } from '../../errors/messages.js';
import { csvCell } from '../../security/csv-cell.js';
import { AuditService } from '../audit/audit.service.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { ApprovalLimitsService } from '../identity/approval-limits.service.js';
import { normaliseAmount, toUnits } from '../identity/decimal-amount.js';
import { can, type CompanyContext, mayUseBrand } from '../identity/session-context.js';
import type { Decider, RequestForType } from '../inbox/inbox-types.js';
import { ContentApprovalService } from '../content/content-approval.service.js';
import { InboxService } from '../inbox/inbox.service.js';
import { formatMoney, type NumberFormat } from '../inbox/reason-texts.js';
import { groupAmount } from '../planning/plan-rules.js';
import { PlansService } from '../planning/plans.service.js';
import { SegmentsService } from '../segments/segments.service.js';
import { SpendService } from '../spend/spend.service.js';
import {
  type ApprovalRules,
  approvalReasons,
  CAMPAIGN_APPROVAL,
  type CampaignInput,
  type CampaignStatus,
  canMove,
  CHANNELS,
  clearedStatus,
  DEFAULT_RULES,
  INPUT_FIELDS,
  MANUAL_MOVES,
  type ManualMove,
  type Material,
  MATERIAL,
  materialDiff,
  missingForSubmit,
  purposesOf,
  readInput,
  roiPercent,
  STATUSES,
  subtract,
} from './campaign-rules.js';
import { CAMPAIGN_CHANNEL, isCost, MESSAGING_TYPES } from './activity-rules.js';
import { onlyActive } from '../platform/site-settings.js';

type Row = {
  id: string;
  brand_id: string | null;
  brand_name: string | null;
  name: string;
  objective: string;
  plan_id: string | null;
  plan_name: string | null;
  goal_id: string | null;
  slot_id: string | null;
  segment_ids: string[];
  channels: string[];
  message: string;
  starts_on: string | null;
  ends_on: string | null;
  budget: string | null;
  currency: string;
  lead_source: string | null;
  status: CampaignStatus;
  version: number;
  approved_version: number | null;
  approved_by: string | null;
  approved_by_name: string | null;
  approved_at: Date | null;
  approval_mode: 'inbox' | 'within_rules' | null;
  inbox_request_id: string | null;
  approved_snapshot: Material | null;
  ab_digest: string | null;
  ics_sequence: number;
  owner_id: string;
  owner_name: string;
  sample: boolean;
  created_at: Date;
  updated_at: Date;
};

const COLUMNS = `c.id, c.brand_id, b.name AS brand_name, c.name, c.objective, c.plan_id, p.name AS plan_name, c.goal_id, c.slot_id, c.segment_ids,
  c.channels, c.message, c.starts_on::text, c.ends_on::text, c.budget::text, c.currency, c.lead_source, c.status, c.version, c.approved_version,
  c.approved_by, c.approved_by_name, c.approved_at, c.approval_mode, c.inbox_request_id, c.approved_snapshot, c.ab_digest, c.ics_sequence, c.owner_id, c.owner_name, c.sample,
  c.created_at, c.updated_at`;
const FROM = 'campaigns.campaigns c LEFT JOIN tenant.brands b ON b.id = c.brand_id LEFT JOIN planning.plans p ON p.id = c.plan_id';

function shiftDate(date: string, days: number): string {
  const moment = new Date(`${date}T00:00:00Z`);
  moment.setUTCDate(moment.getUTCDate() + days);
  return moment.toISOString().slice(0, 10);
}

export type ListQuery = { q?: string; status?: string; channel?: string; brand?: string; plan?: string; owner?: string; from?: string; to?: string };
const QUERY_KEYS = ['q', 'status', 'channel', 'brand', 'plan', 'owner', 'from', 'to'] as const;
type Info = { currency: string; timeZone: string; today: string; numberFormat: string };
export type Audience = { total: number; reachable: number; leftOut: number; segments: { id: string; name: string; kind: string; total: number; reachable: number }[] };
type Figures = {
  spent: string | null;
  committed: string | null;
  leads: number | null;
  revenue: string | null;
  roi: string | null;
  roiSource: 'estimated_mkt_purchases' | 'not_tracked' | 'no_spend_yet' | 'no_revenue_yet';
  // M04-02: where Spent and Leads come from, and the activities' reach and clicks.
  spentSource: 'activities' | 'budget_line' | null;
  leadsSource: 'activities' | 'lead_source' | null;
  reach: number | null;
  clicks: number | null;
  activityCount: number;
};
/** M04-02: the activities' totals of one campaign (sums only over activities where the figure is filled in). */
export type ActivityTotals = { count: number; cost: string | null; reach: number | null; clicks: number | null; leads: number | null };
/**
 * M04 system test (MF3): a calendar move shifts the campaign's Draft and Scheduled A/B tests with it
 * (AbTestsService re-checks their send times); returns the campaign's new A/B digest, or undefined
 * when no test moved.
 */
export type AbTestShift = (client: pg.PoolClient, company: CompanyContext, campaignId: string, days: number) => Promise<string | null | undefined>;

const NOBODY = '00000000-0000-0000-0000-000000000000';
const CSV_HEADERS: Record<Language, string[]> = {
  en: ['Name', 'Status', 'Channels', 'Brand', 'Plan', 'Owner', 'Starts', 'Ends', 'Currency', 'Budget', 'Spent', 'Leads', 'ROI %'],
  ar: ['الاسم', 'الحالة', 'القنوات', 'العلامة التجارية', 'الخطة', 'المسؤول', 'البداية', 'النهاية', 'العملة', 'الميزانية', 'المُنفق', 'العملاء المحتملون', 'العائد %'],
  hi: ['नाम', 'स्थिति', 'चैनल', 'ब्रांड', 'प्लान', 'ज़िम्मेदार', 'शुरू', 'ख़त्म', 'मुद्रा', 'बजट', 'ख़र्च', 'लीड', 'ROI %'],
};

/**
 * M04-01, M04-04, M04-06: campaigns. A guided create saves a Draft; Submit checks the company's
 * approval rules and the submitter's limits and either raises a campaign.approval request in the
 * Inbox or schedules it. A change to audience, budget, dates, channels or message after approval
 * needs approval again (version bump, the diff in the Inbox). A scheduler moves Scheduled →
 * Running → Completed by the dates in the company's time zone. Every write: activity log + audit.
 */
@Injectable()
export class CampaignsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Campaigns');
  private timer: NodeJS.Timeout | null = null;
  private abTestShift: AbTestShift | null = null;

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(InboxService) private readonly inbox: InboxService,
    @Inject(ApprovalLimitsService) private readonly limits: ApprovalLimitsService,
    @Inject(SegmentsService) private readonly segments: SegmentsService,
    @Inject(SpendService) private readonly spend: SpendService,
    @Inject(PlansService) private readonly plans: PlansService,
    // M05-04: only approved content can be scheduled (company setting).
    @Inject(ContentApprovalService) private readonly contentApproval: ContentApprovalService,
  ) {}

  onModuleInit(): void {
    // The plan hierarchy shows each slot's campaigns (the link is kept on the campaign side).
    this.plans.useSlotCampaigns(async (client, planId) => {
      const { rows } = await client.query<{ slot_id: string; id: string; name: string; status: string }>(
        `SELECT slot_id, id, name, status FROM campaigns.campaigns WHERE plan_id = $1 AND slot_id IS NOT NULL AND status <> 'archived' ORDER BY created_at`,
        [planId],
      );
      const out = new Map<string, { id: string; name: string; status: string }[]>();
      for (const row of rows) out.set(row.slot_id, [...(out.get(row.slot_id) ?? []), { id: row.id, name: row.name, status: row.status }]);
      return out;
    });
    if (process.env.NODE_ENV !== 'test' && !process.env.VITEST) {
      const run = () => void this.scheduleEverywhere().catch((error: Error) => this.logger.warn(`Campaign schedule failed: ${error.message.split('\n')[0]}`));
      setTimeout(run, 5_000).unref();
      this.timer = setInterval(run, 60_000);
      this.timer.unref();
    }
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** AbTestsService moves its tests with a calendar move (it owns the quiet-hours check). */
  useAbTestShift(shift: AbTestShift): void {
    this.abTestShift = shift;
  }

  // ------------------------------------------------------------ reading

  /** What the wizard offers: plans (goals, slots with what is left), lists and segments, brands. */
  options(company: CompanyContext, exceptCampaign?: string) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const info = await this.info(client);
      const { rows: plans } = await client.query(
        `SELECT p.id, p.name, p.status, p.brand_id, p.current_version_id FROM planning.plans p WHERE p.status <> 'archived' AND ${this.brandScope(company, 'p')} ORDER BY p.starts_on DESC`,
      );
      const out = [];
      for (const plan of plans) {
        const goals = await client.query(`SELECT id, metric, label, target_value::text AS target FROM planning.goals WHERE version_id = $1 AND NOT removed ORDER BY position`, [plan.current_version_id]);
        const slots = await this.slotsOf(client, plan.id, plan.current_version_id, exceptCampaign ?? null);
        out.push({ id: plan.id, name: plan.name, status: plan.status, brandId: plan.brand_id, goals: goals.rows.map((goal) => ({ id: goal.id, metric: goal.metric, label: goal.label, target: normaliseAmount(goal.target) })), slots });
      }
      const segmentScope = company.brandIds === null ? 'TRUE' : `brand_id = ANY($1::uuid[])`;
      const { rows: segments } = await client.query(
        `SELECT id, kind, name, member_count FROM segments.segments WHERE status = 'active' AND ${segmentScope} ORDER BY kind, name`,
        company.brandIds === null ? [] : [company.brandIds],
      );
      const { rows: brands } = await client.query(`SELECT id, name FROM tenant.brands WHERE status = 'active' ORDER BY name`);
      // Where this company's contacts come from (form, business finder, webhook…), most used first:
      // the choices for a campaign's lead source (its leads are the contacts with that source).
      const { rows: sources } = await client.query<{ source: string }>(
        `SELECT source FROM contacts.contacts WHERE source ~ '^[a-z][a-z0-9_]{0,39}$' AND merged_into IS NULL GROUP BY source ORDER BY count(*) DESC, source LIMIT 40`,
      );
      return {
        ...info,
        channels: CHANNELS,
        plans: out,
        segments: segments.map((segment) => ({ id: segment.id, kind: segment.kind, name: segment.name, memberCount: segment.member_count })),
        brands: brands.filter((brand) => mayUseBrand(company, brand.id)),
        brandRequired: company.brandIds !== null,
        leadSources: sources.map((row) => row.source),
      };
    });
  }

  /** The slots of a plan's version in force: budget, other campaigns' budgets, what is left. */
  private async slotsOf(client: pg.PoolClient, planId: string, versionId: string, exceptCampaign: string | null) {
    const { rows } = await client.query(
      `SELECT l.slot_id, l.campaign_name, l.channel, l.period, l.amount::text,
              (SELECT coalesce(sum(c.budget), 0)::text FROM campaigns.campaigns c
                WHERE c.plan_id = $2 AND c.slot_id = l.slot_id AND c.status <> 'archived' AND c.budget IS NOT NULL AND ($3::uuid IS NULL OR c.id <> $3::uuid)) AS used
         FROM planning.budget_lines l WHERE l.version_id = $1 AND NOT l.removed ORDER BY l.position`,
      [versionId, planId, exceptCampaign],
    );
    return rows.map((row) => ({
      slotId: row.slot_id as string,
      name: row.campaign_name as string,
      channel: row.channel as string,
      period: row.period as string,
      amount: normaliseAmount(row.amount),
      used: normaliseAmount(row.used),
      remaining: subtract(normaliseAmount(row.amount), normaliseAmount(row.used)),
    }));
  }

  /** Live audience: everyone in the chosen lists and segments, who can be reached with consent, and who is left out. */
  async audience(company: CompanyContext, segmentIds: string[], channels: readonly string[]): Promise<Audience> {
    if (!segmentIds.length) return { total: 0, reachable: 0, leftOut: 0, segments: [] };
    const found = await this.database.inTenant(company.tenantId, (client) => this.visibleSegments(client, company, segmentIds));
    const purposes = purposesOf(channels);
    const per = [];
    for (const segment of found) {
      const total = await this.segments.count(company.tenantId, segment.id, { marketableFor: [] });
      const reachable = await this.segments.count(company.tenantId, segment.id, purposes.length ? { marketableFor: purposes } : {});
      per.push({ ...segment, total, reachable });
    }
    let total = per[0]?.total ?? 0;
    let reachable = per[0]?.reachable ?? 0;
    if (per.length > 1) {
      // Several lists or segments: count each person once.
      const everyone = await this.union(company.tenantId, found.map((segment) => segment.id), []);
      const reached = await this.union(company.tenantId, found.map((segment) => segment.id), purposes);
      total = everyone;
      reachable = reached;
    }
    return { total, reachable, leftOut: Math.max(total - reachable, 0), segments: per };
  }

  private async union(tenantId: string, ids: string[], purposes: ReturnType<typeof purposesOf>): Promise<number> {
    const seen = new Set<string>();
    for (const id of ids) {
      let after: string | undefined;
      for (let page = 0; page < 50; page += 1) {
        const batch = await this.segments.members(tenantId, id, { marketableFor: purposes, limit: 10_000, after });
        for (const member of batch) seen.add(member);
        if (batch.length < 10_000) break;
        after = batch[batch.length - 1];
      }
    }
    return seen.size;
  }

  private async visibleSegments(client: pg.PoolClient, company: CompanyContext, ids: string[]) {
    if (!ids.every(isUuid)) throw ApiError.invalidFields([{ field: 'segmentIds', code: 'field_invalid' }]);
    const { rows } = await client.query<{ id: string; name: string; kind: string; brand_id: string | null }>(`SELECT id, name, kind, brand_id FROM segments.segments WHERE id = ANY($1::uuid[]) AND status = 'active'`, [ids]);
    if (rows.length !== ids.length || rows.some((row) => company.brandIds !== null && (row.brand_id === null || !company.brandIds.includes(row.brand_id)))) {
      throw ApiError.invalidFields([{ field: 'segmentIds', code: 'field_invalid' }]);
    }
    return ids.map((id) => rows.find((row) => row.id === id)!).map((row) => ({ id: row.id, name: row.name, kind: row.kind }));
  }

  audiencePreview(company: CompanyContext, body: unknown) {
    const input = objectWithOnly(body, ['segmentIds', 'channels']);
    const problems: FieldProblem[] = [];
    // Only the lists and channels are read here (no budget), so the currency does not matter.
    const read = readInput(input, 'INR', problems);
    if (problems.length) throw ApiError.invalidFields(problems);
    return this.audience(company, read.segmentIds ?? [], read.channels ?? []);
  }

  list(company: CompanyContext, raw: Record<string, unknown>) {
    const query = this.readQuery(raw);
    return this.database.inTenant(company.tenantId, async (client) => {
      const info = await this.info(client);
      const rows = await this.rows(client, company, query);
      const figures = await this.figuresOf(client, rows, info);
      return {
        currency: info.currency,
        today: info.today,
        items: rows.map((row) => ({ ...this.summaryOf(row), ...figures.get(row.id)! })),
        can: { edit: can(company, 'campaigns:edit') },
      };
    });
  }

  /** Export CSV with the same filters; every cell through the shared CSV rule. */
  async exportCsv(company: CompanyContext, language: Language, raw: Record<string, unknown>): Promise<{ csv: string; today: string }> {
    const page = await this.list(company, raw);
    const lines = [CSV_HEADERS[language].map((header) => csvCell(header)).join(',')];
    for (const item of page.items) {
      lines.push(
        [item.name, item.status, item.channels.join(' '), item.brandName ?? '', item.planName ?? '', item.ownerName, item.startsOn ?? '', item.endsOn ?? '', page.currency, item.budget ?? '', item.spent ?? '', item.leads ?? '', item.roi ?? '']
          .map((cell) => csvCell(cell))
          .join(','),
      );
    }
    return { csv: `${lines.join('\r\n')}\r\n`, today: page.today };
  }

  get(company: CompanyContext, id: string) {
    return this.database.inTenant(company.tenantId, (client) => this.detail(client, company, id));
  }

  private async detail(client: pg.PoolClient, company: CompanyContext, id: string) {
    const info = await this.info(client);
    const row = await this.find(client, company, id);
    const figures = (await this.figuresOf(client, [row], info)).get(row.id)!;
    let slot = null;
    let goal = null;
    if (row.plan_id) {
      const plan = (await client.query('SELECT current_version_id FROM planning.plans WHERE id = $1', [row.plan_id])).rows[0];
      if (plan && row.slot_id) slot = (await this.slotsOf(client, row.plan_id, plan.current_version_id, row.id)).find((item) => item.slotId === row.slot_id) ?? null;
      if (row.goal_id) goal = (await client.query(`SELECT id, metric, label, target_value::text AS target FROM planning.goals WHERE id = $1`, [row.goal_id])).rows[0] ?? null;
    }
    const segments = row.segment_ids.length ? (await client.query(`SELECT id, name, kind FROM segments.segments WHERE id = ANY($1::uuid[])`, [row.segment_ids])).rows : [];
    const moves = (Object.keys(MANUAL_MOVES) as ManualMove[]).filter((move) => (MANUAL_MOVES[move].from as readonly string[]).includes(row.status));
    const editable = can(company, 'campaigns:edit');
    return {
      ...this.summaryOf(row),
      ...figures,
      objective: row.objective,
      goal: goal ? { id: goal.id, metric: goal.metric, label: goal.label, target: normaliseAmount(goal.target) } : null,
      slot,
      segments: row.segment_ids.map((sid) => segments.find((segment) => segment.id === sid)).filter(Boolean),
      message: row.message,
      leadSource: row.lead_source,
      version: row.version,
      approvedVersion: row.approved_version,
      approval: row.approved_at ? { mode: row.approval_mode, by: row.approved_by ? { id: row.approved_by, name: row.approved_by_name } : null, at: row.approved_at } : null,
      inboxRequestId: row.inbox_request_id,
      timeZone: info.timeZone,
      today: info.today,
      numberFormat: info.numberFormat,
      can: {
        edit: editable && !['completed', 'archived'].includes(row.status),
        submit: editable && row.status === 'draft',
        moves: editable ? moves : [],
      },
    };
  }

  activity(company: CompanyContext, id: string) {
    return this.database.inTenant(company.tenantId, async (client) => {
      await this.find(client, company, id);
      const { rows } = await client.query(
        `SELECT id, version, event, before, after, actor_id, actor_name, comment, occurred_at FROM campaigns.activity WHERE campaign_id = $1 ORDER BY seq DESC LIMIT 200`,
        [id],
      );
      return {
        items: rows.map((row) => ({ id: row.id, version: row.version, event: row.event, before: row.before, after: row.after, actor: row.actor_id ? { id: row.actor_id, name: row.actor_name } : null, comment: row.comment, occurredAt: row.occurred_at })),
      };
    });
  }

  // ------------------------------------------------------------ writing

  create(company: CompanyContext, body: unknown) {
    const input = objectWithOnly(body, INPUT_FIELDS);
    return this.database.inTenant(company.tenantId, async (client) => {
      const info = await this.info(client);
      const problems: FieldProblem[] = [];
      const read = readInput(input, info.currency, problems);
      if (!read.name && !problems.some((p) => p.field === 'name')) problems.push({ field: 'name', code: 'field_required' });
      if (!read.objective && !problems.some((p) => p.field === 'objective')) problems.push({ field: 'objective', code: 'field_required' });
      await this.checkLinks(client, company, read, null, problems);
      if (problems.length) throw ApiError.invalidFields(problems);
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO campaigns.campaigns (brand_id, name, objective, plan_id, goal_id, slot_id, segment_ids, channels, message, starts_on, ends_on, budget, currency, lead_source, owner_id, owner_name, created_by, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $15, $15) RETURNING id`,
        [
          read.brandId ?? null,
          read.name,
          read.objective,
          read.planId ?? null,
          read.goalId ?? null,
          read.slotId ?? null,
          read.segmentIds ?? [],
          read.channels ?? [],
          read.message ?? '',
          read.startsOn ?? null,
          read.endsOn ?? null,
          read.budget ?? null,
          info.currency,
          read.leadSource ?? null,
          company.userId,
          company.userName,
        ],
      );
      const id = rows[0]!.id;
      await this.log(client, id, 1, 'created', null, { name: read.name, status: 'draft' }, company);
      await this.audit.record(client, { action: 'create', record: { type: 'campaign', id, label: read.name! }, after: { name: read.name, status: 'draft', budget: read.budget ?? null } });
      return this.detail(client, company, id);
    });
  }

  /** Changes; after approval a change to audience, budget, dates, channels or message needs approval again. */
  async update(company: CompanyContext, id: string, body: unknown, shiftActivities = 0) {
    const input = objectWithOnly(body, INPUT_FIELDS);
    // The audience is counted (outside the change's transaction) when it may be needed for re-approval.
    const { preview, currency } = await this.database.inTenant(company.tenantId, async (client) => ({ preview: await this.find(client, company, id), currency: (await this.info(client)).currency }));
    const problems: FieldProblem[] = [];
    const read = readInput(input, currency, problems);
    if (problems.length) throw ApiError.invalidFields(problems);
    const audience = await this.audience(company, read.segmentIds ?? preview.segment_ids, read.channels ?? preview.channels);
    return this.database.inTenant(company.tenantId, async (client) => {
      const info = await this.info(client);
      const row = await this.find(client, company, id, true);
      if (row.status === 'completed' || row.status === 'archived') throw new ApiError(409, 'campaign_not_editable');
      await this.checkLinks(client, company, read, row, problems);
      if (problems.length) throw ApiError.invalidFields(problems);
      const next = { ...this.inputOf(row), ...read };
      if (next.startsOn && next.endsOn && next.endsOn < next.startsOn) throw ApiError.invalidFields([{ field: 'endsOn', code: 'field_invalid' }]);
      // M04-03: a calendar move shifts the campaign's activities by the same number of days, and
      // (MF3) its Draft and Scheduled A/B tests, their send times checked again.
      if (shiftActivities) {
        await this.shiftActivities(client, company, row, shiftActivities, info);
        const digest = this.abTestShift ? await this.abTestShift(client, company, id, shiftActivities) : undefined;
        if (digest !== undefined && digest !== row.ab_digest) await client.query('UPDATE campaigns.campaigns SET ab_digest = $2 WHERE id = $1', [id, digest]);
      }
      // M04-02: the campaign's dates must still hold every activity, and its budget their costs.
      await this.checkActivitiesFit(client, id, next.startsOn ?? null, next.endsOn ?? null, next.budget ?? null, info);
      // MF3: and its dates every A/B test not yet finished; a channel stays while something uses it.
      await this.checkAbTestsFit(client, id, next.startsOn ?? null, next.endsOn ?? null, info);
      const removedChannels = row.channels.filter((channel) => !(next.channels ?? []).includes(channel as never));
      if (removedChannels.length) await this.checkChannelsUnused(client, id, removedChannels);
      const beforeAll = this.inputOf(row);
      const changed = Object.keys(read).filter((key) => JSON.stringify(beforeAll[key as keyof CampaignInput] ?? null) !== JSON.stringify(read[key as keyof CampaignInput] ?? null));
      if (!changed.length) return this.detail(client, company, id);
      const material = changed.some((key) => (MATERIAL as readonly string[]).includes(key));
      await client.query(
        `UPDATE campaigns.campaigns SET brand_id = $2, name = $3, objective = $4, plan_id = $5, goal_id = $6, slot_id = $7, segment_ids = $8, channels = $9, message = $10,
           starts_on = $11, ends_on = $12, budget = $13, lead_source = $14, updated_by = $15, updated_at = now() WHERE id = $1`,
        [id, next.brandId, next.name, next.objective, next.planId, next.goalId, next.slotId, next.segmentIds, next.channels, next.message, next.startsOn, next.endsOn, next.budget, next.leadSource, company.userId],
      );
      const pick = (source: CampaignInput) => Object.fromEntries(changed.map((key) => [key, source[key as keyof CampaignInput] ?? null]));
      await this.log(client, id, row.version, 'updated', pick(beforeAll), pick(next), company);
      await this.audit.record(client, { action: 'update', record: { type: 'campaign', id, label: next.name! }, before: pick(beforeAll), after: pick(next) });
      if (material && row.status === 'awaiting_approval') {
        // The waiting request no longer shows what would run: it is withdrawn, the campaign is a Draft again.
        if (row.inbox_request_id) await this.inbox.withdrawByModule(client, row.inbox_request_id, { type: 'user', id: company.userId, name: company.userName });
        await client.query(`UPDATE campaigns.campaigns SET status = 'draft', inbox_request_id = NULL WHERE id = $1`, [id]);
        await this.log(client, id, row.version, 'returned_to_draft', { status: row.status }, { status: 'draft' }, company);
      } else if (material && ['scheduled', 'running', 'paused'].includes(row.status)) {
        const updated = await this.find(client, company, id, true);
        const evaluation = await this.evaluate(client, company, updated, audience, info);
        if (row.approval_mode === 'inbox' || evaluation.reasons.length) {
          await this.raiseApproval(client, company, updated, audience, info, evaluation, true);
        } else {
          await client.query(`UPDATE campaigns.campaigns SET version = version + 1, approved_version = version + 1, approved_snapshot = $2 WHERE id = $1`, [id, JSON.stringify(this.materialOf(updated))]);
          await this.log(client, id, row.version + 1, 'changed_within_rules', null, null, company);
        }
      }
      return this.detail(client, company, id);
    });
  }

  /** Submit a Draft: an Inbox request when the rules or the submitter's limits say so, else Scheduled (or Running). */
  async submit(company: CompanyContext, id: string) {
    const peek = await this.database.inTenant(company.tenantId, (client) => this.find(client, company, id));
    const audience = await this.audience(company, peek.segment_ids, peek.channels);
    return this.database.inTenant(company.tenantId, async (client) => {
      const info = await this.info(client);
      const row = await this.find(client, company, id, true);
      if (!canMove(row.status, 'awaiting_approval') || row.status !== 'draft') throw new ApiError(409, 'campaign_transition_refused');
      const missing = missingForSubmit({ name: row.name, segmentIds: row.segment_ids, channels: row.channels, message: row.message, startsOn: row.starts_on, endsOn: row.ends_on, budget: row.budget });
      if (missing.length) throw ApiError.invalidFields(missing);
      // M05-04: every template its activities and A/B tests use must be approved (when the setting is on).
      await this.contentApproval.refuseUnapproved(client, { campaignId: id });
      const evaluation = await this.evaluate(client, company, row, audience, info);
      // CW1: a request that was sent back is answered by submitting the campaign again (not by
      // Resubmit in the Inbox): the old request is closed so nothing is left waiting.
      if (row.inbox_request_id) {
        await this.inbox.withdrawByModule(client, row.inbox_request_id, { type: 'user', id: company.userId, name: company.userName });
        await client.query('UPDATE campaigns.campaigns SET inbox_request_id = NULL WHERE id = $1', [id]);
      }
      // Once approved by a person, a later version always goes back to an approver.
      if (evaluation.reasons.length || row.approval_mode === 'inbox') {
        await this.raiseApproval(client, company, row, audience, info, evaluation, row.approved_version !== null);
      } else {
        const to = clearedStatus(row.starts_on!, row.ends_on!, info.today);
        await client.query(
          `UPDATE campaigns.campaigns SET status = $2, approval_mode = 'within_rules', approved_by = $3, approved_by_name = $4, approved_at = now(),
             approved_version = version, approved_snapshot = $5, updated_at = now() WHERE id = $1`,
          [id, to, company.userId, company.userName, JSON.stringify(this.materialOf(row))],
        );
        await this.log(client, id, row.version, 'cleared_within_rules', { status: row.status }, { status: to, audience: audience.reachable, budget: row.budget }, company);
        await this.audit.record(client, { action: 'submit', record: { type: 'campaign', id, label: row.name }, before: { status: row.status }, after: { status: to, approval: 'within_rules' } });
      }
      return this.detail(client, company, id);
    });
  }

  private async evaluate(client: pg.PoolClient, company: CompanyContext, row: Row, audience: Audience, info: Info) {
    const rules = await this.rulesOf(client);
    const limit = await this.limits.limitOf(company.tenantId, company.role);
    let slotRemaining: string | null = null;
    if (row.plan_id && row.slot_id) {
      const plan = (await client.query('SELECT current_version_id FROM planning.plans WHERE id = $1', [row.plan_id])).rows[0];
      slotRemaining = (await this.slotsOf(client, row.plan_id, plan.current_version_id, row.id)).find((slot) => slot.slotId === row.slot_id)?.remaining ?? null;
    }
    const budget = row.budget ?? '0';
    // An Owner has no role limits (M00-05); the company rules still apply to everyone.
    const reasons = approvalReasons({ audience: audience.reachable, budget, currency: info.currency, slotRemaining }, rules, company.role === 'owner' ? { maxAudience: null, maxSpend: null } : limit);
    return { reasons, slotRemaining };
  }

  private async raiseApproval(client: pg.PoolClient, company: CompanyContext, row: Row, audience: Audience, info: Info, evaluation: Awaited<ReturnType<CampaignsService['evaluate']>>, isChange: boolean) {
    const version = isChange ? Math.max(row.version, (row.approved_version ?? 0) + 1) : row.version;
    const material = this.materialOf(row);
    // MF1: the same exact amount as the reasons (formatMoney), never cut to fewer decimals.
    const money = (amount: string | null) => (amount === null ? '' : formatMoney(amount, info.currency, info.numberFormat as NumberFormat));
    const count = (value: number) => groupAmount(String(value), info.numberFormat);
    // MF2: the budget line by name (plan · line), before and after.
    const lineNow = await this.lineLabel(client, row.plan_id, row.slot_id);
    const lineBefore = row.approved_snapshot ? await this.lineLabel(client, row.approved_snapshot.planId ?? null, row.approved_snapshot.slotId ?? null) : '';
    const summary = (m: Partial<Material>, a: Audience | null, line: string) => ({
      ...(a ? { audience: count(a.reachable), leftOut: count(a.leftOut) } : {}),
      ...('budget' in m ? { budget: money(m.budget ?? null) } : {}),
      ...('channels' in m ? { channels: (m.channels ?? []).join(', ') } : {}),
      ...('startsOn' in m || 'endsOn' in m ? { dates: `${m.startsOn ?? material.startsOn} – ${m.endsOn ?? material.endsOn}` } : {}),
      ...('message' in m ? { message: m.message } : {}),
      ...('segmentIds' in m ? { segments: audience.segments.map((s) => s.name).join(', ') } : {}),
      ...('abTests' in m && (m.abTests || isChange) ? { abTests: m.abTests ?? '' } : {}),
      ...('planId' in m || 'slotId' in m ? { budgetLine: line } : {}),
    });
    let before: Record<string, unknown> | null = null;
    let after: Record<string, unknown>;
    if (isChange && row.approved_snapshot) {
      const diff = materialDiff(row.approved_snapshot, material);
      before = summary(diff.before as Partial<Material>, null, lineBefore);
      after = { ...summary(diff.after as Partial<Material>, audience, lineNow), budgetLine: lineNow, slotRemaining: evaluation.slotRemaining === null ? '' : money(evaluation.slotRemaining) };
    } else {
      after = { ...summary(material, audience, lineNow), budgetLine: lineNow, slotRemaining: evaluation.slotRemaining === null ? '' : money(evaluation.slotRemaining) };
    }
    const reasons = [...(isChange ? [{ code: 'campaign_change', params: { version } }] : []), ...evaluation.reasons, { code: 'contacts_customers' }].slice(0, 10);
    const requestId = await this.inbox.raise(client, {
      type: CAMPAIGN_APPROVAL,
      title: (isChange ? `${row.name} · v${version}` : row.name).slice(0, 200),
      record: { type: 'campaign', id: row.id, label: row.name },
      requestedBy: { type: 'user', id: company.userId, name: company.userName },
      before,
      after,
      reasons,
      risk: 'normal',
      audienceSize: audience.reachable,
      spend: row.budget ?? '0',
    });
    await client.query(`UPDATE campaigns.campaigns SET status = 'awaiting_approval', version = $2, inbox_request_id = $3, updated_at = now() WHERE id = $1`, [row.id, version, requestId]);
    await this.log(client, row.id, version, isChange ? 'reapproval_requested' : 'submitted', { status: row.status }, { status: 'awaiting_approval', inboxRequestId: requestId, reasons: evaluation.reasons.map((r) => r.code) }, company);
    await this.audit.record(client, { action: 'submit', record: { type: 'campaign', id: row.id, label: row.name }, before: { status: row.status }, after: { status: 'awaiting_approval', version } });
  }

  /** Pause, Resume, Complete, Archive. */
  move(company: CompanyContext, id: string, body: unknown) {
    const input = objectWithOnly(body, ['action']);
    const action = input.action as ManualMove;
    if (!Object.hasOwn(MANUAL_MOVES, action as string)) throw ApiError.invalidFields([{ field: 'action', code: 'invalid_choice' }]);
    return this.database.inTenant(company.tenantId, async (client) => {
      await this.moveIn(client, company, id, action);
      return this.detail(client, company, id);
    });
  }

  private async moveIn(client: pg.PoolClient, company: CompanyContext, id: string, action: ManualMove) {
    const info = await this.info(client);
    const row = await this.find(client, company, id, true);
    const rule = MANUAL_MOVES[action];
    if (!(rule.from as readonly string[]).includes(row.status)) throw new ApiError(409, 'campaign_transition_refused');
    let to: CampaignStatus = rule.to;
    if (action === 'resume' && row.starts_on && row.starts_on > info.today) to = 'scheduled';
    if (!canMove(row.status, to) && !(action === 'resume' && to === 'scheduled')) throw new ApiError(409, 'campaign_transition_refused');
    await client.query(`UPDATE campaigns.campaigns SET status = $2, updated_by = $3, updated_at = now() WHERE id = $1`, [id, to, company.userId]);
    await this.log(client, id, row.version, action === 'resume' ? 'resumed' : action === 'pause' ? 'paused' : action === 'complete' ? 'completed' : 'archived', { status: row.status }, { status: to }, company);
    await this.audit.record(client, { action: action === 'archive' ? 'archive' : 'update', record: { type: 'campaign', id, label: row.name }, before: { status: row.status }, after: { status: to } });
  }

  /** Bulk Pause / Archive: each row on its own, with its own result. */
  async bulk(company: CompanyContext, language: Language, body: unknown) {
    const input = objectWithOnly(body, ['action', 'ids']);
    if (input.action !== 'pause' && input.action !== 'archive') throw ApiError.invalidFields([{ field: 'action', code: 'invalid_choice' }]);
    const ids = input.ids;
    if (!Array.isArray(ids) || !ids.length || ids.length > 100) throw ApiError.invalidFields([{ field: 'ids', code: 'field_invalid' }]);
    const results: { id: string; ok: boolean; status?: string; code?: ErrorCode; message?: string }[] = [];
    for (const id of ids) {
      try {
        const status = await this.database.inTenant(company.tenantId, async (client) => {
          await this.moveIn(client, company, String(id), input.action as ManualMove);
          return (await this.find(client, company, String(id))).status;
        });
        results.push({ id: String(id), ok: true, status });
      } catch (error) {
        const code: ErrorCode = error instanceof ApiError ? error.code : 'campaign_transition_refused';
        if (!(error instanceof ApiError)) this.logger.warn(`Bulk ${input.action} failed for a campaign: ${(error as Error).message.split('\n')[0]}`);
        results.push({ id: String(id), ok: false, code, message: messageIn(code, language) });
      }
    }
    return { results };
  }

  // ------------------------------------------------------------ A/B tests (M04-05)

  /** The campaign as the A/B tests need it (brand scope applies; locked when `lock`). */
  async forAbTests(client: pg.PoolClient, company: CompanyContext, id: string, lock = false) {
    const row = await this.find(client, company, id, lock);
    return { id: row.id, name: row.name, status: row.status, brandId: row.brand_id, channels: row.channels, segmentIds: row.segment_ids, startsOn: row.starts_on, endsOn: row.ends_on, abDigest: row.ab_digest, approvedVersion: row.approved_version };
  }

  /**
   * M04-05: the campaign's A/B tests changed (their text is message content, a material field).
   * The wave-1 rules apply as to a change of the message: waiting in the Inbox → the request is
   * withdrawn and the campaign is a Draft again; approved (Scheduled, Running, Paused) → approval
   * again (always when an approver cleared it, else by the company rules), with the old and new text.
   * `audience` is counted by the caller outside the transaction. Returns true when re-approval was asked.
   */
  async abTestsChanged(client: pg.PoolClient, company: CompanyContext, id: string, digest: string | null, audience: Audience | null): Promise<boolean> {
    const info = await this.info(client);
    const row = await this.find(client, company, id, true);
    if ((row.ab_digest ?? null) === (digest ?? null)) return false;
    await client.query(`UPDATE campaigns.campaigns SET ab_digest = $2, updated_by = $3, updated_at = now() WHERE id = $1`, [id, digest, company.userId]);
    await this.audit.record(client, { action: 'update', record: { type: 'campaign', id, label: row.name }, before: { abTests: row.ab_digest }, after: { abTests: digest } });
    if (row.status === 'awaiting_approval') {
      if (row.inbox_request_id) await this.inbox.withdrawByModule(client, row.inbox_request_id, { type: 'user', id: company.userId, name: company.userName });
      await client.query(`UPDATE campaigns.campaigns SET status = 'draft', inbox_request_id = NULL WHERE id = $1`, [id]);
      await this.log(client, id, row.version, 'returned_to_draft', { status: row.status }, { status: 'draft' }, company);
      return false;
    }
    if (!['scheduled', 'running', 'paused'].includes(row.status)) return false;
    const updated = await this.find(client, company, id, true);
    const counted = audience ?? (await this.audience(company, row.segment_ids, row.channels));
    const evaluation = await this.evaluate(client, company, updated, counted, info);
    if (row.approval_mode === 'inbox' || evaluation.reasons.length) {
      await this.raiseApproval(client, company, updated, counted, info, evaluation, true);
      return true;
    }
    await client.query(`UPDATE campaigns.campaigns SET version = version + 1, approved_version = version + 1, approved_snapshot = $2 WHERE id = $1`, [id, JSON.stringify(this.materialOf(updated))]);
    await this.log(client, id, row.version + 1, 'changed_within_rules', null, null, company);
    return false;
  }

  /** M04-05: an entry in the campaign's own log (for its A/B tests). */
  async logEvent(client: pg.PoolClient, campaignId: string, event: string, before: Record<string, unknown> | null, after: Record<string, unknown> | null, actor: { userId: string; userName: string } | null) {
    const version = (await client.query<{ version: number }>('SELECT version FROM campaigns.campaigns WHERE id = $1', [campaignId])).rows[0]?.version ?? null;
    await this.log(client, campaignId, version, event, before, after, actor);
  }

  // ------------------------------------------------------------ Inbox decisions

  async onApproved(client: pg.PoolClient, request: RequestForType, decider: Decider): Promise<void> {
    const row = await this.forRequest(client, request);
    const info = await this.info(client);
    const to = clearedStatus(row.starts_on!, row.ends_on!, info.today);
    await client.query(
      `UPDATE campaigns.campaigns SET status = $2, approval_mode = 'inbox', approved_by = $3, approved_by_name = $4, approved_at = now(), approved_version = version,
         approved_snapshot = $5, updated_at = now() WHERE id = $1`,
      [row.id, to, decider.userId, decider.name, JSON.stringify(this.materialOf(row))],
    );
    await this.log(client, row.id, row.version, 'approved', { status: row.status }, { status: to, approvedBy: decider.name }, { userId: decider.userId, userName: decider.name });
    await this.audit.record(client, { action: 'approve', record: { type: 'campaign', id: row.id, label: row.name }, before: { status: row.status }, after: { status: to, version: row.version } });
  }

  async onReturned(client: pg.PoolClient, request: RequestForType, decider: Decider | null, event: 'sent_back' | 'rejected' | 'withdrawn'): Promise<void> {
    const { rows } = await client.query<{ id: string; version: number; status: string }>(`SELECT id, version, status FROM campaigns.campaigns WHERE inbox_request_id = $1 FOR UPDATE`, [request.id]);
    const row = rows[0];
    if (!row || row.status !== 'awaiting_approval') return;
    await client.query(`UPDATE campaigns.campaigns SET status = 'draft', updated_at = now() WHERE id = $1`, [row.id]);
    await this.log(client, row.id, row.version, event, { status: row.status }, { status: 'draft' }, decider ? { userId: decider.userId, userName: decider.name } : null);
  }

  private async forRequest(client: pg.PoolClient, request: RequestForType): Promise<Row> {
    const { rows } = await client.query<Row>(`SELECT ${COLUMNS} FROM ${FROM} WHERE c.inbox_request_id = $1 FOR UPDATE OF c`, [request.id]);
    const row = rows[0];
    if (!row || row.status !== 'awaiting_approval') throw new ApiError(409, 'campaign_request_outdated');
    return row;
  }

  // ------------------------------------------------------------ scheduler

  async scheduleEverywhere(now = new Date()): Promise<number> {
    const rows = await onlyActive(this.database.pool, (await this.database.inTenant(NOBODY, (client) => client.query<{ id: string }>('SELECT campaigns.companies_with_dated() AS id'))).rows);
    let moved = 0;
    for (const row of rows) moved += await this.runSchedule(row.id, now);
    return moved;
  }

  /** Scheduled → Running on the first day, Running/Paused → Completed after the last, in the company's time zone. */
  runSchedule(tenantId: string, now = new Date()): Promise<number> {
    return this.database.inTenant(tenantId, async (client) => {
      const today = (await client.query<{ today: string }>(`SELECT ($1::timestamptz AT TIME ZONE time_zone)::date::text AS today FROM tenant.companies`, [now.toISOString()])).rows[0]!.today;
      const { rows } = await client.query<{ id: string; name: string; status: CampaignStatus; version: number; starts_on: string; ends_on: string }>(
        `SELECT id, name, status, version, starts_on::text, ends_on::text FROM campaigns.campaigns
          WHERE (status = 'scheduled' AND starts_on <= $1::date) OR (status IN ('scheduled', 'running', 'paused') AND ends_on < $1::date) FOR UPDATE`,
        [today],
      );
      for (const row of rows) {
        const to: CampaignStatus = row.ends_on < today ? 'completed' : 'running';
        await client.query(`UPDATE campaigns.campaigns SET status = $2, updated_at = now() WHERE id = $1`, [row.id, to]);
        await this.log(client, row.id, row.version, to === 'running' ? 'started' : 'ended', { status: row.status }, { status: to, on: today }, null);
        await this.audit.record(client, { action: 'update', record: { type: 'campaign', id: row.id, label: row.name }, before: { status: row.status }, after: { status: to } });
      }
      return rows.length;
    });
  }

  // ------------------------------------------------------------ approval rules (M04-04)

  approvalRules(company: CompanyContext) {
    return this.database.inTenant(company.tenantId, async (client) => ({ ...(await this.rulesOf(client)), currency: (await this.info(client)).currency, can: { edit: can(company, 'limits:edit') } }));
  }

  setApprovalRules(company: CompanyContext, body: unknown) {
    const input = objectWithOnly(body, ['always', 'maxAudience', 'maxBudget']);
    const problems: FieldProblem[] = [];
    if (typeof input.always !== 'boolean') problems.push({ field: 'always', code: 'field_invalid' });
    const audience = input.maxAudience;
    if (!(audience === null || (typeof audience === 'number' && Number.isInteger(audience) && audience >= 0 && audience <= 2_000_000_000))) problems.push({ field: 'maxAudience', code: 'field_invalid' });
    const budget = input.maxBudget;
    return this.database.inTenant(company.tenantId, async (client) => {
      // MF1: no more decimals than the company's currency allows.
      if (!(budget === null || isCost(budget, (await this.info(client)).currency))) problems.push({ field: 'maxBudget', code: 'field_invalid' });
      if (problems.length) throw ApiError.invalidFields(problems);
      const before = await this.rulesOf(client);
      await client.query(
        `INSERT INTO campaigns.approval_rules (always, max_audience, max_budget, updated_by) VALUES ($1, $2, $3, $4)
         ON CONFLICT (tenant_id) DO UPDATE SET always = excluded.always, max_audience = excluded.max_audience, max_budget = excluded.max_budget, updated_by = excluded.updated_by, updated_at = now()`,
        [input.always, audience, budget, company.userId],
      );
      const after = await this.rulesOf(client);
      await this.audit.record(client, { action: 'update', record: { type: 'campaign_approval_rules', id: company.tenantId, label: 'campaign approval rules' }, before, after });
      return { ...after, currency: (await this.info(client)).currency, can: { edit: true } };
    });
  }

  private async rulesOf(client: pg.PoolClient): Promise<ApprovalRules> {
    const { rows } = await client.query(`SELECT always, max_audience, max_budget::text FROM campaigns.approval_rules`);
    const row = rows[0];
    if (!row) return { ...DEFAULT_RULES };
    return { always: row.always, maxAudience: row.max_audience, maxBudget: row.max_budget === null ? null : normaliseAmount(row.max_budget) };
  }

  // ------------------------------------------------------------ saved views (M04-06)

  views(company: CompanyContext) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const { rows } = await client.query(`SELECT id, user_id, name, query, shared FROM campaigns.saved_views WHERE user_id = $1 OR shared ORDER BY (user_id = $1) DESC, name`, [company.userId]);
      return { items: rows.map((row) => ({ id: row.id, name: row.name, query: row.query, shared: row.shared, mine: row.user_id === company.userId })) };
    });
  }

  saveView(company: CompanyContext, body: unknown) {
    const input = objectWithOnly(body, ['name', 'query', 'shared']);
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    if (!name || name.length > 60) throw ApiError.invalidFields([{ field: 'name', code: name ? 'field_invalid' : 'field_required' }]);
    const query = this.readQuery((input.query ?? {}) as Record<string, unknown>);
    // CW5: anyone may keep their own views; sharing one with the whole company needs campaigns:edit.
    if (input.shared === true && !can(company, 'campaigns:edit')) throw ApiError.forbidden();
    return this.database.inTenant(company.tenantId, async (client) => {
      const taken = await client.query('SELECT 1 FROM campaigns.saved_views WHERE user_id = $1 AND lower(name) = lower($2)', [company.userId, name]);
      if (taken.rowCount) throw new ApiError(409, 'campaign_view_name_taken');
      const { rows } = await client.query(`INSERT INTO campaigns.saved_views (user_id, name, query, shared) VALUES ($1, $2, $3, $4) RETURNING id`, [company.userId, name, JSON.stringify(query), input.shared === true]);
      await this.audit.record(client, { action: 'create', record: { type: 'campaign_view', id: rows[0].id, label: name }, after: { name, query, shared: input.shared === true } });
      return { id: rows[0].id, name, query, shared: input.shared === true, mine: true };
    });
  }

  removeView(company: CompanyContext, id: string) {
    if (!isUuid(id)) throw ApiError.notFound();
    return this.database.inTenant(company.tenantId, async (client) => {
      const { rows } = await client.query('DELETE FROM campaigns.saved_views WHERE id = $1 AND user_id = $2 RETURNING name', [id, company.userId]);
      if (!rows[0]) throw ApiError.notFound();
      await this.audit.record(client, { action: 'delete', record: { type: 'campaign_view', id, label: rows[0].name } });
      return { removed: true };
    });
  }

  // ------------------------------------------------------------ helpers

  private readQuery(raw: Record<string, unknown>): ListQuery {
    const out: ListQuery = {};
    for (const key of QUERY_KEYS) {
      const value = raw[key];
      if (typeof value !== 'string' || !value.trim()) continue;
      const text = value.trim().slice(0, 120);
      if (key === 'status' && !(STATUSES as readonly string[]).includes(text)) continue;
      if (key === 'channel' && !(CHANNELS as readonly string[]).includes(text)) continue;
      if ((key === 'brand' || key === 'plan' || key === 'owner') && !isUuid(text)) continue;
      if ((key === 'from' || key === 'to') && !/^\d{4}-\d{2}-\d{2}$/.test(text)) continue;
      out[key] = text;
    }
    return out;
  }

  private async rows(client: pg.PoolClient, company: CompanyContext, query: ListQuery): Promise<Row[]> {
    const where = [this.brandScope(company, 'c')];
    const params: unknown[] = [];
    const p = (value: unknown) => {
      params.push(value);
      return `$${params.length}`;
    };
    if (query.q) where.push(`c.name ILIKE ${p(`%${query.q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`)}`);
    // Archived campaigns show only when asked for.
    where.push(query.status ? `c.status = ${p(query.status)}` : `c.status <> 'archived'`);
    if (query.channel) where.push(`${p(query.channel)} = ANY(c.channels)`);
    if (query.brand) where.push(`c.brand_id = ${p(query.brand)}::uuid`);
    if (query.plan) where.push(`c.plan_id = ${p(query.plan)}::uuid`);
    if (query.owner) where.push(`c.owner_id = ${p(query.owner)}::uuid`);
    if (query.from) where.push(`(c.ends_on IS NULL OR c.ends_on >= ${p(query.from)}::date)`);
    if (query.to) where.push(`(c.starts_on IS NULL OR c.starts_on <= ${p(query.to)}::date)`);
    const { rows } = await client.query<Row>(`SELECT ${COLUMNS} FROM ${FROM} WHERE ${where.join(' AND ')} ORDER BY c.starts_on DESC NULLS FIRST, c.created_at DESC LIMIT 500`, params);
    return rows;
  }

  /** Spent (the slot's actual spend from the active spend source), leads and an estimated ROI. */
  private async figuresOf(client: pg.PoolClient, rows: Row[], info: Info): Promise<Map<string, Figures>> {
    const bySlot = new Map<string, Map<string, { committed: string; actual: string }>>();
    for (const planId of new Set(rows.map((row) => row.plan_id).filter((id): id is string => Boolean(id)))) bySlot.set(planId, await this.spend.spendBySlot(client, planId));
    const out = new Map<string, Figures>();
    const activityTotals = await this.activityTotals(client, rows.map((row) => row.id));
    for (const row of rows) {
      const totals = row.plan_id && row.slot_id ? bySlot.get(row.plan_id)?.get(row.slot_id) : undefined;
      const fromActivities = activityTotals.get(row.id);
      // M04-02: the activities' costs when any is filled in; otherwise the budget line's spend (wave 1).
      const slotSpent = row.slot_id ? normaliseAmount(totals?.actual ?? '0') : null;
      const spent = fromActivities?.cost ?? slotSpent;
      const spentSource = fromActivities?.cost != null ? 'activities' : slotSpent !== null ? 'budget_line' : null;
      let leads: number | null = null;
      let revenue: string | null = null;
      if (row.lead_source && row.starts_on) {
        const to = row.ends_on && row.ends_on < info.today ? row.ends_on : info.today;
        const counted = await client.query<{ leads: number; revenue: string }>(
          `SELECT count(*)::int AS leads,
                  (SELECT coalesce(sum(e.amount), 0)::text FROM contacts.events e JOIN contacts.contacts x ON x.id = e.contact_id
                    WHERE e.type = 'purchase' AND e.currency = $5 AND x.source = $1 AND x.merged_into IS NULL
                      AND e.occurred_at >= ($2::date::timestamp AT TIME ZONE $4) AND e.occurred_at < (($3::date + 1)::timestamp AT TIME ZONE $4)) AS revenue
             FROM contacts.contacts c WHERE c.source = $1 AND c.merged_into IS NULL
              AND c.created_at >= ($2::date::timestamp AT TIME ZONE $4) AND c.created_at < (($3::date + 1)::timestamp AT TIME ZONE $4)`,
          [row.lead_source, row.starts_on, to < row.starts_on ? row.starts_on : to, info.timeZone, info.currency],
        );
        leads = counted.rows[0]!.leads;
        revenue = normaliseAmount(counted.rows[0]!.revenue);
      }
      const leadsSource = fromActivities?.leads != null ? 'activities' : leads !== null ? 'lead_source' : null;
      if (fromActivities?.leads != null) leads = fromActivities.leads;
      const noRevenue = revenue !== null && toUnits(revenue) === 0n;
      const roi = revenue !== null && spent !== null && !noRevenue ? roiPercent(revenue, spent) : null;
      const roiSource = revenue === null ? 'not_tracked' : spent === null || toUnits(spent) === 0n ? 'no_spend_yet' : noRevenue ? 'no_revenue_yet' : 'estimated_mkt_purchases';
      out.set(row.id, {
        spent,
        committed: row.slot_id ? normaliseAmount(totals?.committed ?? '0') : null,
        leads,
        revenue,
        roi,
        roiSource,
        spentSource,
        leadsSource,
        reach: fromActivities?.reach ?? null,
        clicks: fromActivities?.clicks ?? null,
        activityCount: fromActivities?.count ?? 0,
      });
    }
    return out;
  }

  private summaryOf(row: Row) {
    return {
      id: row.id,
      name: row.name,
      status: row.status,
      brandId: row.brand_id,
      brandName: row.brand_name,
      planId: row.plan_id,
      planName: row.plan_name,
      goalId: row.goal_id,
      slotId: row.slot_id,
      segmentIds: row.segment_ids,
      channels: row.channels,
      startsOn: row.starts_on,
      endsOn: row.ends_on,
      budget: row.budget === null ? null : normaliseAmount(row.budget),
      currency: row.currency.trim(),
      owner: { id: row.owner_id, name: row.owner_name },
      ownerName: row.owner_name,
      sample: row.sample,
      updatedAt: row.updated_at,
    };
  }

  private inputOf(row: Row): CampaignInput {
    return {
      name: row.name,
      objective: row.objective as CampaignInput['objective'],
      brandId: row.brand_id,
      planId: row.plan_id,
      goalId: row.goal_id,
      slotId: row.slot_id,
      segmentIds: row.segment_ids,
      channels: row.channels as CampaignInput['channels'],
      message: row.message,
      startsOn: row.starts_on,
      endsOn: row.ends_on,
      budget: row.budget === null ? null : normaliseAmount(row.budget),
      leadSource: row.lead_source,
    };
  }

  private materialOf(row: Row): Material {
    return {
      segmentIds: row.segment_ids,
      channels: row.channels as Material['channels'],
      message: row.message,
      startsOn: row.starts_on,
      endsOn: row.ends_on,
      budget: row.budget === null ? null : normaliseAmount(row.budget),
      abTests: row.ab_digest,
      planId: row.plan_id,
      slotId: row.slot_id,
    };
  }

  /** Brand (Agency: one of theirs, required), plan, goal of the plan's version in force, slot of it, lists and segments. */
  private async checkLinks(client: pg.PoolClient, company: CompanyContext, read: CampaignInput, row: Row | null, problems: FieldProblem[]) {
    const brandId = read.brandId !== undefined ? read.brandId : (row?.brand_id ?? null);
    if (company.brandIds !== null && (!brandId || !mayUseBrand(company, brandId))) problems.push({ field: 'brandId', code: brandId ? 'field_invalid' : 'field_required' });
    else if (read.brandId) {
      const found = await client.query('SELECT 1 FROM tenant.brands WHERE id = $1', [read.brandId]);
      if (!found.rowCount) problems.push({ field: 'brandId', code: 'field_invalid' });
    }
    const planId = read.planId !== undefined ? read.planId : (row?.plan_id ?? null);
    // A plan change without a new goal or slot clears them.
    if (read.planId !== undefined && row && read.planId !== row.plan_id) {
      if (read.goalId === undefined) read.goalId = null;
      if (read.slotId === undefined) read.slotId = null;
    }
    const goalId = read.goalId !== undefined ? read.goalId : (row?.goal_id ?? null);
    const slotId = read.slotId !== undefined ? read.slotId : (row?.slot_id ?? null);
    if (planId) {
      const plan = (await client.query(`SELECT id, current_version_id, status, brand_id, starts_on::text, ends_on::text FROM planning.plans p WHERE id = $1 AND ${this.brandScope(company, 'p')}`, [planId])).rows[0];
      if (!plan || plan.status === 'archived') problems.push({ field: 'planId', code: 'field_invalid' });
      else {
        // WF review: a campaign that runs wholly outside its plan's period cannot spend that plan's money.
        const startsOn = read.startsOn !== undefined ? read.startsOn : (row?.starts_on ?? null);
        const endsOn = read.endsOn !== undefined ? read.endsOn : (row?.ends_on ?? null);
        if ((startsOn && startsOn > plan.ends_on) || (endsOn && endsOn < plan.starts_on)) problems.push({ field: 'startsOn', code: 'campaign_outside_plan' });
        if (read.goalId) {
          const goal = await client.query('SELECT 1 FROM planning.goals WHERE id = $1 AND version_id = $2 AND NOT removed', [read.goalId, plan.current_version_id]);
          if (!goal.rowCount) problems.push({ field: 'goalId', code: 'field_invalid' });
        }
        if (read.slotId) {
          const slot = await client.query('SELECT 1 FROM planning.budget_lines WHERE slot_id = $1 AND version_id = $2 AND NOT removed', [read.slotId, plan.current_version_id]);
          if (!slot.rowCount) problems.push({ field: 'slotId', code: 'field_invalid' });
        }
      }
    } else {
      if (goalId) problems.push({ field: 'goalId', code: 'field_invalid' });
      if (slotId) problems.push({ field: 'slotId', code: 'field_invalid' });
    }
    if (read.segmentIds?.length) {
      try {
        await this.visibleSegments(client, company, read.segmentIds);
      } catch {
        problems.push({ field: 'segmentIds', code: 'field_invalid' });
      }
    }
  }

  /** M04-02: per campaign, the number of activities and the sums of cost, reach, clicks and leads (exact; null when none is filled in). */
  async activityTotals(client: pg.PoolClient, campaignIds: string[]): Promise<Map<string, ActivityTotals>> {
    const out = new Map<string, ActivityTotals>();
    if (!campaignIds.length) return out;
    const { rows } = await client.query<{ campaign_id: string; n: number; cost: string | null; reach: string | null; clicks: string | null; leads: string | null }>(
      // CW6: a Cancelled activity's cost is not spent (it still counts as an activity, with its results).
      `SELECT campaign_id, count(*)::int AS n, (sum(cost) FILTER (WHERE status <> 'cancelled'))::text AS cost, sum(reach)::text AS reach, sum(clicks)::text AS clicks, sum(leads)::text AS leads
         FROM campaigns.activities WHERE campaign_id = ANY($1::uuid[]) AND removed_at IS NULL GROUP BY campaign_id`,
      [campaignIds],
    );
    for (const row of rows) {
      out.set(row.campaign_id, {
        count: row.n,
        cost: row.cost === null ? null : normaliseAmount(row.cost),
        reach: row.reach === null ? null : Number(row.reach),
        clicks: row.clicks === null ? null : Number(row.clicks),
        leads: row.leads === null ? null : Number(row.leads),
      });
    }
    return out;
  }

  /** M04-02: refuses campaign dates that leave an activity outside, or a budget below the activities' costs. */
  private async checkActivitiesFit(client: pg.PoolClient, id: string, startsOn: string | null, endsOn: string | null, budget: string | null, info: Info) {
    const { rows } = await client.query<{ first: string | null; last: string | null; cost: string | null; n: number }>(
      `SELECT min((starts_at AT TIME ZONE $2)::date)::text AS first, max((ends_at AT TIME ZONE $2)::date)::text AS last,
              (sum(cost) FILTER (WHERE status <> 'cancelled'))::text AS cost, count(*)::int AS n
         FROM campaigns.activities WHERE campaign_id = $1 AND removed_at IS NULL`,
      [id, info.timeZone],
    );
    const found = rows[0]!;
    if (!found.n) return;
    if (!startsOn || !endsOn || (found.first && found.first < startsOn) || (found.last && found.last > endsOn)) {
      throw new ApiError(409, 'campaign_activities_outside', [], {}, { firstActivity: found.first, lastActivity: found.last });
    }
    if (budget !== null && found.cost !== null && toUnits(normaliseAmount(found.cost)) > toUnits(budget)) {
      throw new ApiError(409, 'campaign_budget_below_activities', [], {}, { activitiesCost: normaliseAmount(found.cost) });
    }
  }

  /**
   * MF3: the campaign's dates must hold every A/B test that is not finished (Draft, Scheduled,
   * Running, waiting for a decision): its first send and the moment its winner is picked.
   */
  private async checkAbTestsFit(client: pg.PoolClient, id: string, startsOn: string | null, endsOn: string | null, info: Info) {
    const { rows } = await client.query<{ name: string; first: string; decide: string }>(
      `SELECT name, (starts_at AT TIME ZONE $2)::date::text AS first, (decide_at AT TIME ZONE $2)::date::text AS decide
         FROM campaigns.ab_tests WHERE campaign_id = $1 AND status IN ('draft', 'scheduled', 'running', 'needs_decision') ORDER BY created_at`,
      [id, info.timeZone],
    );
    const outside = rows.filter((row) => !startsOn || !endsOn || row.first < startsOn || row.decide > endsOn);
    if (outside.length) throw new ApiError(409, 'campaign_ab_tests_outside', [], {}, { tests: outside.map((row) => ({ name: row.name, startsOn: row.first, decidesOn: row.decide })) });
  }

  /**
   * MF3 (WD-31): a channel may leave the campaign only when nothing still uses it: no messaging
   * activity that is not Cancelled, no A/B test that is not Completed or Cancelled. Otherwise those
   * would stay on a channel whose audience is no longer counted (and approved) with its consent.
   */
  private async checkChannelsUnused(client: pg.PoolClient, id: string, removed: string[]) {
    const types = MESSAGING_TYPES.filter((type) => removed.includes(CAMPAIGN_CHANNEL[type]));
    if (!types.length) return;
    const activities = await client.query<{ name: string; type: string }>(
      `SELECT name, type FROM campaigns.activities WHERE campaign_id = $1 AND removed_at IS NULL AND status <> 'cancelled' AND type = ANY($2::text[]) ORDER BY starts_at`,
      [id, types],
    );
    const tests = await client.query<{ name: string; channel: string }>(
      `SELECT name, channel FROM campaigns.ab_tests WHERE campaign_id = $1 AND status NOT IN ('completed', 'cancelled') AND channel = ANY($2::text[]) ORDER BY created_at`,
      [id, types],
    );
    if (activities.rowCount || tests.rowCount) {
      throw new ApiError(409, 'campaign_channel_in_use', [], {}, {
        channels: [...new Set([...activities.rows.map((row) => row.type), ...tests.rows.map((row) => row.channel)])].map((type) => CAMPAIGN_CHANNEL[type as keyof typeof CAMPAIGN_CHANNEL]),
        activities: activities.rows.map((row) => row.name),
        abTests: tests.rows.map((row) => row.name),
      });
    }
  }

  /** MF2: "Plan · budget line" for the Inbox (the line's name in the plan's version in force). */
  private async lineLabel(client: pg.PoolClient, planId: string | null, slotId: string | null): Promise<string> {
    if (!planId) return '';
    const { rows } = await client.query<{ plan: string; line: string | null }>(
      `SELECT p.name AS plan, (SELECT l.campaign_name FROM planning.budget_lines l WHERE l.version_id = p.current_version_id AND l.slot_id = $2 AND NOT l.removed LIMIT 1) AS line
         FROM planning.plans p WHERE p.id = $1`,
      [planId, slotId],
    );
    const row = rows[0];
    if (!row) return '';
    return row.line ? `${row.plan} · ${row.line}` : row.plan;
  }

  /** M04-03: moves every activity of a campaign by whole days (same wall-clock time in the company's time zone). */
  private async shiftActivities(client: pg.PoolClient, company: CompanyContext, row: Row, days: number, info: Info) {
    const { rows } = await client.query<{ id: string; name: string; starts_at: string; ends_at: string }>(
      `UPDATE campaigns.activities SET starts_at = ((starts_at AT TIME ZONE $3) + make_interval(days => $2)) AT TIME ZONE $3,
              ends_at = ((ends_at AT TIME ZONE $3) + make_interval(days => $2)) AT TIME ZONE $3, updated_by = $4, updated_at = now()
        WHERE campaign_id = $1 AND removed_at IS NULL
        RETURNING id, name, to_char(starts_at AT TIME ZONE $3, 'YYYY-MM-DD"T"HH24:MI') AS starts_at, to_char(ends_at AT TIME ZONE $3, 'YYYY-MM-DD"T"HH24:MI') AS ends_at`,
      [row.id, days, info.timeZone, company.userId],
    );
    for (const activity of rows) {
      await this.audit.record(client, { action: 'update', record: { type: 'campaign_activity', id: activity.id, label: activity.name }, after: { startsAt: activity.starts_at, endsAt: activity.ends_at, shiftDays: days } });
    }
    if (rows.length) await this.log(client, row.id, row.version, 'activities_moved', null, { days, count: rows.length }, company);
  }

  /**
   * M04-03: the calendar moves a campaign by whole days (its activities with it). A dry run says
   * whether the move sends an approved campaign back for approval (the wave-1 rules decide).
   * Refused while it waits in the Inbox, and once Completed or Archived.
   */
  async reschedule(company: CompanyContext, id: string, body: unknown) {
    const input = objectWithOnly(body, ['shiftDays', 'dryRun']);
    const days = input.shiftDays;
    if (typeof days !== 'number' || !Number.isInteger(days) || days === 0 || Math.abs(days) > 366) throw ApiError.invalidFields([{ field: 'shiftDays', code: 'field_invalid' }]);
    const row = await this.database.inTenant(company.tenantId, (client) => this.find(client, company, id));
    if (row.status === 'completed' || row.status === 'archived') throw new ApiError(409, 'campaign_not_editable');
    if (row.status === 'awaiting_approval') throw new ApiError(409, 'campaign_waiting_locked');
    if (!row.starts_on || !row.ends_on) throw new ApiError(409, 'activity_campaign_no_dates');
    const startsOn = shiftDate(row.starts_on, days);
    const endsOn = shiftDate(row.ends_on, days);
    if (input.dryRun === true) {
      let reapproval = false;
      if (row.approved_version !== null && ['scheduled', 'running', 'paused'].includes(row.status)) {
        if (row.approval_mode === 'inbox') reapproval = true;
        else {
          const audience = await this.audience(company, row.segment_ids, row.channels);
          reapproval = await this.database.inTenant(company.tenantId, async (client) => (await this.evaluate(client, company, { ...row, starts_on: startsOn, ends_on: endsOn }, audience, await this.info(client))).reasons.length > 0);
        }
      }
      return { startsOn, endsOn, reapproval };
    }
    return this.update(company, id, { startsOn, endsOn }, days);
  }

  private async find(client: pg.PoolClient, company: CompanyContext, id: string, lock = false): Promise<Row> {
    if (!isUuid(id)) throw ApiError.notFound();
    const { rows } = await client.query<Row>(`SELECT ${COLUMNS} FROM ${FROM} WHERE c.id = $1 AND ${this.brandScope(company, 'c')}${lock ? ' FOR UPDATE OF c' : ''}`, [id]);
    if (!rows[0]) throw ApiError.notFound();
    return rows[0];
  }

  private brandScope(company: CompanyContext, alias: string): string {
    if (company.brandIds === null) return 'TRUE';
    const ids = company.brandIds.filter(isUuid).map((id) => `'${id}'::uuid`);
    return ids.length ? `${alias}.brand_id IN (${ids.join(', ')})` : 'FALSE';
  }

  private async info(client: pg.PoolClient): Promise<Info> {
    const { rows } = await client.query(`SELECT currency, time_zone, number_format, (now() AT TIME ZONE time_zone)::date::text AS today FROM tenant.companies`);
    const row = rows[0]!;
    return { currency: String(row.currency).trim(), timeZone: row.time_zone, today: row.today, numberFormat: row.number_format };
  }

  private async log(client: pg.PoolClient, campaignId: string, version: number | null, event: string, before: Record<string, unknown> | null, after: Record<string, unknown> | null, actor: { userId: string; userName: string } | null) {
    await client.query(`INSERT INTO campaigns.activity (campaign_id, version, event, before, after, actor_id, actor_name) VALUES ($1, $2, $3, $4, $5, $6, $7)`, [
      campaignId,
      version,
      event,
      before === null ? null : JSON.stringify(before),
      after === null ? null : JSON.stringify(after),
      actor?.userId ?? null,
      actor?.userName ?? null,
    ]);
  }
}

