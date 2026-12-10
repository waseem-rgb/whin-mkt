import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import type { Language } from '../../errors/messages.js';
import { AuditService } from '../audit/audit.service.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { CountryPacksService } from '../country-packs/country-packs.service.js';
import { normaliseAmount } from '../identity/decimal-amount.js';
import { can, type CompanyContext, mayUseBrand } from '../identity/session-context.js';
import type { Decider, RequestForType } from '../inbox/inbox-types.js';
import { InboxService } from '../inbox/inbox.service.js';
import { GoalProgressService, type ProgressSource } from './goal-progress.js';
import {
  CHANNELS,
  defaultPeriod, draftPeriod,
  type GoalInput,
  groupAmount,
  isDate,
  isMoney,
  type LineInput,
  percentOf,
  PERIOD_TYPES,
  type PeriodType,
  periodFits,
  quartersOf,
  readGoals,
  readLines,
  reconcile,
  sumAmounts,
} from './plan-rules.js';

export const PLAN_APPROVAL = 'plan.approval';

export type PlanStatus = 'draft' | 'awaiting_approval' | 'approved' | 'closed' | 'archived';
type VersionStatus = 'draft' | 'awaiting_approval' | 'approved' | 'superseded' | 'rejected' | 'withdrawn';

type Company = { displayName: string; currency: string; country: string; timeZone: string; fiscalStart: number; numberFormat: string; today: string };

type PlanRow = {
  id: string;
  brand_id: string | null;
  brand_name: string | null;
  name: string;
  period_type: PeriodType;
  starts_on: string;
  ends_on: string;
  status: PlanStatus;
  currency: string;
  owner_id: string;
  owner_name: string;
  current_version_id: string;
  pending_version_id: string | null;
  approved_at: Date | null;
  sample: boolean;
  updated_at: Date;
};
type VersionRow = { id: string; number: number; status: VersionStatus; total_amount: string; tax_note: string; reason: string | null; inbox_request_id: string | null; submitted_at: Date | null };

export type Goal = GoalInput & { id: string };
export type Line = LineInput & { id: string };
export type Version = {
  id: string;
  number: number;
  status: VersionStatus;
  total: string;
  taxNote: string;
  reason: string | null;
  inboxRequestId: string | null;
  returned: { event: 'sent_back' | 'rejected'; by: string; at: string; comment: string | null } | null;
  goals: Goal[];
  lines: Line[];
  allocated: string;
  remaining: string;
  reconciled: boolean;
};
export type Progress = { goalId: string; value: string | null; percent: number | null; source: ProgressSource };

const PLAN_COLUMNS = `p.id, p.brand_id, b.name AS brand_name, p.name, p.period_type, p.starts_on::text, p.ends_on::text, p.status, p.currency,
  p.owner_id, p.owner_name, p.current_version_id, p.pending_version_id, p.approved_at, p.sample, p.updated_at`;

/**
 * M03-01, M03-02: marketing plans, goals and the budget split. A plan's goals and lines belong to
 * a version; an approved plan is locked and changes go through a change request (a new version)
 * approved in the Inbox. Every change writes the plan's history and the audit log.
 */
@Injectable()
export class PlansService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(InboxService) private readonly inbox: InboxService,
    @Inject(CountryPacksService) private readonly packs: CountryPacksService,
    @Inject(GoalProgressService) private readonly progress: GoalProgressService,
  ) {}

  /** What the guided create starts with: period dates from the fiscal year, currency, tax label. */
  defaults(company: CompanyContext, periodType: unknown) {
    const type = (PERIOD_TYPES as readonly string[]).includes(periodType as string) ? (periodType as PeriodType) : 'year';
    return this.database.inTenant(company.tenantId, async (client) => {
      const info = await this.company(client);
      const period = defaultPeriod(type, info.today, info.fiscalStart);
      return {
        periodType: type,
        ...period,
        quarters: quartersOf(period, info.fiscalStart),
        // M03-05: what "Draft a plan with AI" suggests for this period type (the next quarter, or its year).
        draft: type === 'custom' ? null : draftPeriod(type, info.today, info.fiscalStart),
        currency: info.currency,
        taxLabel: this.taxLabel(info),
        fiscalYearStartMonth: info.fiscalStart,
        numberFormat: info.numberFormat,
      };
    });
  }

  list(company: CompanyContext) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const { rows } = await client.query<PlanRow & { total_amount: string; allocated: string }>(
        `SELECT ${PLAN_COLUMNS}, v.total_amount::text,
           (SELECT coalesce(sum(l.amount), 0)::text FROM planning.budget_lines l WHERE l.version_id = v.id AND NOT l.removed) AS allocated
           FROM planning.plans p JOIN planning.plan_versions v ON v.id = p.current_version_id LEFT JOIN tenant.brands b ON b.id = p.brand_id
          WHERE ${this.brandScope(company, 'p')} ORDER BY p.starts_on DESC, p.created_at DESC`,
      );
      return {
        items: rows.map((row) => ({
          ...this.planOut(row),
          total: normaliseAmount(row.total_amount),
          allocated: normaliseAmount(row.allocated),
        })),
      };
    });
  }

  get(company: CompanyContext, id: string) {
    return this.database.inTenant(company.tenantId, (client) => this.detail(client, company, id));
  }

  private readonly approvedHandlers: ((client: pg.PoolClient, planId: string) => Promise<void>)[] = [];

  // M04-01: the campaigns on each budget line slot (the link is kept on the campaign side: a plan
  // version in force is locked in the database, so budget_lines.campaign_id is never written).
  private slotCampaigns: ((client: pg.PoolClient, planId: string) => Promise<Map<string, { id: string; name: string; status: string }[]>>) | null = null;

  useSlotCampaigns(source: (client: pg.PoolClient, planId: string) => Promise<Map<string, { id: string; name: string; status: string }[]>>): void {
    this.slotCampaigns = source;
  }

  /** M03-03: runs inside the approval's transaction when a plan version (first or a change) is approved. */
  onPlanApproved(handler: (client: pg.PoolClient, planId: string) => Promise<void>): void {
    this.approvedHandlers.push(handler);
  }

  /** Guided create: { name, brandId?, periodType, startsOn?, endsOn?, total, taxNote?, goals?, lines? }. */
  create(company: CompanyContext, body: unknown) {
    const input = objectWithOnly(body, ['name', 'brandId', 'periodType', 'startsOn', 'endsOn', 'total', 'taxNote', 'goals', 'lines']);
    return this.database.inTenant(company.tenantId, async (client) => {
      const info = await this.company(client);
      const problems: FieldProblem[] = [];
      const name = typeof input.name === 'string' ? input.name.trim() : '';
      if (!name || name.length > 120) problems.push({ field: 'name', code: name ? 'field_invalid' : 'field_required' });
      const periodType = (PERIOD_TYPES as readonly string[]).includes(input.periodType as string) ? (input.periodType as PeriodType) : null;
      if (!periodType) problems.push({ field: 'periodType', code: 'invalid_choice' });
      const suggested = defaultPeriod(periodType ?? 'year', info.today, info.fiscalStart);
      const period = { startsOn: (input.startsOn ?? suggested.startsOn) as string, endsOn: (input.endsOn ?? suggested.endsOn) as string };
      if (!isDate(period.startsOn)) problems.push({ field: 'startsOn', code: 'field_invalid' });
      if (!isDate(period.endsOn)) problems.push({ field: 'endsOn', code: 'field_invalid' });
      else if (periodType && isDate(period.startsOn) && !periodFits(periodType, period, info.fiscalStart)) problems.push({ field: 'endsOn', code: 'plan_period_invalid' });
      const brandId = (input.brandId ?? null) as string | null;
      await this.checkBrand(client, company, brandId, 'brandId', problems);
      if (!isMoney(input.total)) problems.push({ field: 'total', code: input.total === undefined ? 'field_required' : 'field_invalid' });
      const taxNote = this.readTaxNote(input.taxNote, problems);
      const quarters = isDate(period.startsOn) && isDate(period.endsOn) ? quartersOf(period, info.fiscalStart).map((q) => q.label) : [];
      const goals = input.goals === undefined ? [] : readGoals(input.goals, period, problems);
      for (const [index, goal] of goals.entries()) await this.checkBrand(client, company, goal.brandId, `goals.${index}.brandId`, problems, true);
      const lines = (input.lines === undefined ? [] : readLines(input.lines, quarters, problems)).map((line) => ({ ...line, slotId: null }));
      if (input.lines !== undefined && !can(company, 'budget:edit')) throw ApiError.forbidden();
      if (problems.length) throw ApiError.invalidFields(problems);
      const total = normaliseAmount(input.total as string);
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO planning.plans (brand_id, name, period_type, starts_on, ends_on, currency, owner_id, owner_name, created_by, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $7, $7) RETURNING id`,
        [brandId, name, periodType, period.startsOn, period.endsOn, info.currency, company.userId, company.userName],
      );
      const planId = rows[0]!.id;
      const versionId = await this.insertVersion(client, planId, 1, total, taxNote, null, company.userId);
      await this.writeContent(client, versionId, goals, lines);
      await client.query('UPDATE planning.plans SET current_version_id = $2 WHERE id = $1', [planId, versionId]);
      const after = this.snapshotOf({ name, startsOn: period.startsOn, endsOn: period.endsOn, total, taxNote, goals, lines });
      await this.history(client, planId, 1, 'created', null, after, company);
      await this.audit.record(client, { action: 'create', record: { type: 'plan', id: planId, label: name }, after: { name, periodType, ...period, total, currency: info.currency, goals: goals.length, lines: lines.length } });
      return this.detail(client, company, planId);
    });
  }

  /**
   * Changes the editable version (a draft plan, or an approved plan's change request): any of
   * { name, total, taxNote, goals, lines }. Goals and lines are replaced as a whole.
   */
  update(company: CompanyContext, id: string, body: unknown) {
    const input = objectWithOnly(body, ['name', 'total', 'taxNote', 'goals', 'lines']);
    if (input.lines !== undefined && !can(company, 'budget:edit')) throw ApiError.forbidden();
    return this.database.inTenant(company.tenantId, async (client) => {
      const info = await this.company(client);
      const plan = await this.lockPlan(client, company, id);
      const { version } = await this.editable(client, plan);
      const current = await this.readVersion(client, version.id);
      const period = { startsOn: plan.starts_on, endsOn: plan.ends_on };
      const problems: FieldProblem[] = [];
      let name = plan.name;
      if (input.name !== undefined) {
        name = typeof input.name === 'string' ? input.name.trim() : '';
        if (!name || name.length > 120) problems.push({ field: 'name', code: name ? 'field_invalid' : 'field_required' });
        // The plan's name is not part of a version: on a locked plan it is changed by its change request's approval only.
        if (plan.status === 'approved' && name !== plan.name) problems.push({ field: 'name', code: 'plan_locked' });
      }
      if (input.total !== undefined && !isMoney(input.total)) problems.push({ field: 'total', code: 'field_invalid' });
      const taxNote = input.taxNote === undefined ? current.taxNote : this.readTaxNote(input.taxNote, problems);
      const goals = input.goals === undefined ? current.goals : readGoals(input.goals, period, problems);
      if (input.goals !== undefined) for (const [index, goal] of goals.entries()) await this.checkBrand(client, company, goal.brandId, `goals.${index}.brandId`, problems, true);
      const lines = input.lines === undefined ? current.lines : readLines(input.lines, quartersOf(period, info.fiscalStart).map((q) => q.label), problems);
      if (problems.length) throw ApiError.invalidFields(problems);
      if (input.lines !== undefined) await this.keepKnownSlots(client, id, lines);
      const total = input.total === undefined ? current.total : normaliseAmount(input.total as string);
      const before = this.snapshotOf({ name: plan.name, startsOn: plan.starts_on, endsOn: plan.ends_on, ...current });
      const after = this.snapshotOf({ name, startsOn: plan.starts_on, endsOn: plan.ends_on, total, taxNote, goals, lines });
      const [changedBefore, changedAfter] = changedOnly(before, after);
      if (!Object.keys(changedAfter).length) return this.detail(client, company, id);
      await client.query('UPDATE planning.plan_versions SET total_amount = $2, tax_note = $3 WHERE id = $1', [version.id, total, taxNote]);
      if (input.goals !== undefined) await client.query('UPDATE planning.goals SET removed = true WHERE version_id = $1 AND NOT removed', [version.id]);
      if (input.lines !== undefined) await client.query('UPDATE planning.budget_lines SET removed = true WHERE version_id = $1 AND NOT removed', [version.id]);
      await this.writeContent(client, version.id, input.goals !== undefined ? goals : [], input.lines !== undefined ? lines : []);
      await client.query('UPDATE planning.plans SET name = $2, updated_by = $3, updated_at = now() WHERE id = $1', [id, name, company.userId]);
      await this.history(client, id, version.number, 'updated', changedBefore, changedAfter, company);
      await this.audit.record(client, { action: 'update', record: { type: 'plan', id, label: name }, before: changedBefore, after: changedAfter });
      return this.detail(client, company, id);
    });
  }

  /** On an approved (locked) plan: opens a change request, a draft copy of the approved version. */
  requestChange(company: CompanyContext, id: string, body: unknown) {
    const input = objectWithOnly(body ?? {}, ['reason']);
    const reason = typeof input.reason === 'string' ? input.reason.trim().slice(0, 500) : '';
    return this.database.inTenant(company.tenantId, async (client) => {
      const plan = await this.lockPlan(client, company, id);
      if (plan.status !== 'approved') throw new ApiError(409, 'plan_not_editable');
      if (plan.pending_version_id) throw new ApiError(409, 'plan_change_open');
      const current = await this.readVersion(client, plan.current_version_id);
      const number = await this.nextNumber(client, id);
      const versionId = await this.insertVersion(client, id, number, current.total, current.taxNote, reason || null, company.userId);
      await this.writeContent(client, versionId, current.goals, current.lines);
      await client.query('UPDATE planning.plans SET pending_version_id = $2, updated_at = now() WHERE id = $1', [id, versionId]);
      await this.history(client, id, number, 'change_requested', null, reason ? { reason } : null, company);
      await this.audit.record(client, { action: 'request_change', record: { type: 'plan', id, label: plan.name }, after: { version: number, reason: reason || null } });
      return this.detail(client, company, id);
    });
  }

  /** Drops an open change request that is still a draft; the approved version stays. */
  discardChange(company: CompanyContext, id: string) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const plan = await this.lockPlan(client, company, id);
      // CW7: no open change request (e.g. it was already approved) is a conflict, not a missing plan.
      if (!plan.pending_version_id) throw new ApiError(409, 'plan_no_change_open');
      const pending = await this.readVersion(client, plan.pending_version_id);
      if (pending.status !== 'draft') throw new ApiError(409, 'plan_not_editable');
      await client.query(`UPDATE planning.plan_versions SET status = 'withdrawn', decided_at = now(), decided_by = $2 WHERE id = $1`, [pending.id, company.userId]);
      await client.query('UPDATE planning.plans SET pending_version_id = NULL, updated_at = now() WHERE id = $1', [id]);
      await this.history(client, id, pending.number, 'change_discarded', null, null, company);
      await this.audit.record(client, { action: 'withdraw', record: { type: 'plan', id, label: plan.name }, after: { version: pending.number } });
      return this.detail(client, company, id);
    });
  }

  /**
   * M03-06: a suggested budget move becomes a CHANGE REQUEST on the approved plan (never a direct
   * edit of the locked plan), in the caller's transaction: a draft copy of the approved version
   * with `amount` moved from one line slot to another (the total is unchanged). The person submits
   * it for approval as usual. Returns the new version's id.
   */
  async proposeLineMove(client: pg.PoolClient, company: CompanyContext, planId: string, move: { fromSlotId: string; toSlotId: string; amount: string }, reason: string): Promise<{ versionId: string; number: number }> {
    if (!can(company, 'plan:edit') || !can(company, 'budget:edit')) throw ApiError.forbidden();
    const plan = await this.lockPlan(client, company, planId);
    if (plan.status !== 'approved') throw new ApiError(409, 'plan_not_editable');
    if (plan.pending_version_id) throw new ApiError(409, 'plan_change_open');
    const current = await this.readVersion(client, plan.current_version_id);
    const from = current.lines.find((line) => line.slotId === move.fromSlotId);
    const to = current.lines.find((line) => line.slotId === move.toSlotId);
    if (!from || !to || !isMoney(move.amount)) throw new ApiError(409, 'pacing_suggestion_outdated');
    const left = reconcile(from.amount, [{ amount: move.amount }]);
    if (left.remaining.startsWith('-')) throw new ApiError(409, 'pacing_suggestion_outdated');
    const lines = current.lines.map((line) =>
      line.slotId === from.slotId ? { ...line, amount: left.remaining } : line.slotId === to.slotId ? { ...line, amount: sumAmounts([line.amount, move.amount]) } : { ...line },
    );
    const number = await this.nextNumber(client, planId);
    const versionId = await this.insertVersion(client, planId, number, current.total, current.taxNote, reason.slice(0, 500), company.userId);
    await this.writeContent(client, versionId, current.goals, lines);
    await client.query('UPDATE planning.plans SET pending_version_id = $2, updated_at = now() WHERE id = $1', [planId, versionId]);
    const before = { lines: this.snapshotOf({ name: plan.name, startsOn: plan.starts_on, endsOn: plan.ends_on, ...current }).lines };
    const after = { lines: this.snapshotOf({ name: plan.name, startsOn: plan.starts_on, endsOn: plan.ends_on, ...current, lines }).lines };
    await this.history(client, planId, number, 'change_requested', before, after, company, reason.slice(0, 1000));
    await this.audit.record(client, { action: 'request_change', record: { type: 'plan', id: planId, label: plan.name }, after: { version: number, reason, moved: move.amount } });
    return { versionId, number };
  }

  /** M03-06 Undo: withdraws a change request made by proposeLineMove while it is still a draft. */
  async withdrawProposedChange(client: pg.PoolClient, company: CompanyContext, planId: string, versionId: string): Promise<void> {
    const plan = await this.lockPlan(client, company, planId);
    if (plan.pending_version_id !== versionId) throw new ApiError(409, 'pacing_undo_too_late');
    const pending = await this.readVersion(client, versionId);
    if (pending.status !== 'draft') throw new ApiError(409, 'pacing_undo_too_late');
    await client.query(`UPDATE planning.plan_versions SET status = 'withdrawn', decided_at = now(), decided_by = $2 WHERE id = $1`, [versionId, company.userId]);
    await client.query('UPDATE planning.plans SET pending_version_id = NULL, updated_at = now() WHERE id = $1', [planId]);
    await this.history(client, planId, pending.number, 'change_discarded', null, null, company);
    await this.audit.record(client, { action: 'withdraw', record: { type: 'plan', id: planId, label: plan.name }, after: { version: pending.number, undo: true } });
  }

  /**
   * Submit for approval: the lines must add up to exactly the total and there must be a goal.
   * Raises a plan.approval request in the Inbox with the totals and the split per quarter and channel.
   */
  submit(company: CompanyContext, id: string, body: unknown) {
    const input = objectWithOnly(body ?? {}, ['comment']);
    void input;
    return this.database.inTenant(company.tenantId, async (client) => {
      const info = await this.company(client);
      const plan = await this.lockPlan(client, company, id);
      const { version, isChange } = await this.editable(client, plan);
      const content = await this.readVersion(client, version.id);
      if (!content.goals.length) throw new ApiError(400, 'plan_no_goals');
      if (!content.reconciled) throw new ApiError(400, 'plan_budget_not_reconciled', [], {}, { remaining: content.remaining, allocated: content.allocated, total: content.total, currency: plan.currency });
      const summary = this.summary(info, plan, content);
      const before = isChange ? this.summary(info, plan, await this.readVersion(client, plan.current_version_id)) : null;
      const requestId = await this.inbox.raise(client, {
        type: PLAN_APPROVAL,
        title: (isChange ? `${plan.name} · v${version.number}` : plan.name).slice(0, 200),
        record: { type: 'plan', id: plan.id, label: plan.name },
        requestedBy: { type: 'user', id: company.userId, name: company.userName },
        before,
        after: summary,
        reasons: [
          { code: isChange ? 'plan_change' : 'plan_new', params: { total: { amount: content.total, currency: plan.currency } } },
          // MF-1: the approver sees that a removed line has spend tagged to it.
          ...(isChange ? (await this.removedWithSpend(client, plan, content)).map((line) => ({ code: 'plan_removes_spent_line', params: { line: line.label.slice(0, 200), spent: { amount: line.spent, currency: plan.currency.trim() } } })) : []),
        ],
        risk: 'normal',
        spend: content.total,
      });
      await client.query(`UPDATE planning.plan_versions SET status = 'awaiting_approval', inbox_request_id = $2, submitted_at = now() WHERE id = $1`, [version.id, requestId]);
      if (!isChange) await client.query(`UPDATE planning.plans SET status = 'awaiting_approval', updated_at = now() WHERE id = $1`, [id]);
      await this.history(client, id, version.number, 'submitted', null, { total: content.total, inboxRequestId: requestId }, company);
      await this.audit.record(client, { action: 'submit', record: { type: 'plan', id, label: plan.name }, after: { version: version.number, total: content.total, currency: plan.currency } });
      return this.detail(client, company, id);
    });
  }

  /** { status: "closed" | "archived" }: an approved plan is closed at its end; a draft or closed one archived. */
  setStatus(company: CompanyContext, id: string, body: unknown) {
    const input = objectWithOnly(body, ['status']);
    return this.database.inTenant(company.tenantId, async (client) => {
      const plan = await this.lockPlan(client, company, id);
      const to = input.status;
      const allowed = (to === 'closed' && plan.status === 'approved' && !plan.pending_version_id) || (to === 'archived' && (plan.status === 'draft' || plan.status === 'closed'));
      if (to !== 'closed' && to !== 'archived') throw ApiError.invalidFields([{ field: 'status', code: 'invalid_choice' }]);
      if (!allowed) throw new ApiError(409, 'plan_not_editable');
      await client.query('UPDATE planning.plans SET status = $2, updated_by = $3, updated_at = now() WHERE id = $1', [id, to, company.userId]);
      await this.history(client, id, null, to, { status: plan.status }, { status: to }, company);
      await this.audit.record(client, { action: to === 'closed' ? 'close' : 'archive', record: { type: 'plan', id, label: plan.name }, before: { status: plan.status }, after: { status: to } });
      return this.detail(client, company, id);
    });
  }

  /** The plan's history, newest first. */
  historyOf(company: CompanyContext, id: string) {
    return this.database.inTenant(company.tenantId, async (client) => {
      await this.findPlan(client, company, id);
      const { rows } = await client.query(
        `SELECT id, version_number, event, before, after, actor_id, actor_name, comment, occurred_at FROM planning.history WHERE plan_id = $1 ORDER BY seq DESC LIMIT 200`,
        [id],
      );
      return {
        items: rows.map((row) => ({
          id: row.id,
          version: row.version_number,
          event: row.event,
          before: row.before,
          after: row.after,
          actor: row.actor_id ? { id: row.actor_id, name: row.actor_name } : null,
          comment: row.comment,
          occurredAt: row.occurred_at,
        })),
      };
    });
  }

  /** Company → brand → plan → goals → budget (quarters → lines) → campaigns (empty slots until M04). */
  hierarchy(company: CompanyContext, id: string) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const info = await this.company(client);
      const detail = await this.detail(client, company, id);
      const bySlot = (await this.slotCampaigns?.(client, id)) ?? new Map<string, { id: string; name: string; status: string }[]>();
      const quarters = detail.quarters.map((quarter) => {
        const lines = detail.version.lines.filter((line) => line.period === quarter.label);
        return {
          ...quarter,
          amount: sumAmounts(lines.map((line) => line.amount)),
          lines: lines.map((line) => {
            const campaigns = bySlot.get(line.slotId ?? '') ?? [];
            return { ...line, campaign: (campaigns[0] ?? null) as null | { id: string; name: string; status: string }, campaigns };
          }),
        };
      });
      return {
        company: { name: info.displayName, currency: info.currency },
        brand: detail.brandId ? { id: detail.brandId, name: detail.brandName } : null,
        plan: { id: detail.id, name: detail.name, status: detail.status, startsOn: detail.startsOn, endsOn: detail.endsOn, total: detail.version.total, currency: detail.currency },
        goals: detail.version.goals.map((goal) => ({ ...goal, progress: detail.progress.find((item) => item.goalId === goal.id) ?? null })),
        budget: { total: detail.version.total, allocated: detail.version.allocated, remaining: detail.version.remaining, quarters },
      };
    });
  }

  // ---- Inbox decisions (run inside the decision's transaction) ----

  async onApproved(client: pg.PoolClient, request: RequestForType, decider: Decider): Promise<void> {
    const { plan, version } = (await this.forRequest(client, request))!;
    const content = await this.readVersion(client, version.id);
    // Totals must reconcile again on approval (exact decimals).
    if (!content.reconciled) throw new ApiError(409, 'plan_budget_not_reconciled', [], {}, { remaining: content.remaining });
    await client.query(`UPDATE planning.plan_versions SET status = 'approved', decided_at = now(), decided_by = $2 WHERE id = $1`, [version.id, decider.userId]);
    if (plan.current_version_id !== version.id) {
      await client.query(`UPDATE planning.plan_versions SET status = 'superseded' WHERE id = $1`, [plan.current_version_id]);
    }
    await client.query(
      `UPDATE planning.plans SET status = 'approved', current_version_id = $2, pending_version_id = NULL, approved_at = now(), updated_at = now() WHERE id = $1`,
      [plan.id, version.id],
    );
    const before = plan.current_version_id !== version.id ? this.snapshotOf({ name: plan.name, startsOn: plan.starts_on, endsOn: plan.ends_on, ...(await this.readVersion(client, plan.current_version_id)) }) : null;
    const after = this.snapshotOf({ name: plan.name, startsOn: plan.starts_on, endsOn: plan.ends_on, ...content });
    await this.history(client, plan.id, version.number, 'approved', before, after, { userId: decider.userId, userName: decider.name });
    await this.audit.record(client, { action: 'approve', record: { type: 'plan', id: plan.id, label: plan.name }, after: { version: version.number, total: content.total } });
    for (const handler of this.approvedHandlers) await handler(client, plan.id);
  }

  /** Sent back, rejected or withdrawn: the version is editable again (a change request: the approved version is untouched). */
  async onReturned(client: pg.PoolClient, request: RequestForType, decider: Decider | null, event: 'sent_back' | 'rejected' | 'withdrawn'): Promise<void> {
    const found = await this.forRequest(client, request, false);
    if (!found) return;
    const { plan, version } = found;
    const isChange = plan.current_version_id !== version.id;
    if (isChange && event !== 'sent_back') {
      await client.query(`UPDATE planning.plan_versions SET status = $2, decided_at = now(), decided_by = $3 WHERE id = $1`, [version.id, event, decider?.userId ?? null]);
      await client.query('UPDATE planning.plans SET pending_version_id = NULL, updated_at = now() WHERE id = $1', [plan.id]);
    } else {
      await client.query(`UPDATE planning.plan_versions SET status = 'draft' WHERE id = $1`, [version.id]);
      if (!isChange) await client.query(`UPDATE planning.plans SET status = 'draft', updated_at = now() WHERE id = $1`, [plan.id]);
    }
    const actor = decider ? { userId: decider.userId, userName: decider.name } : null;
    // The decider's note (e.g. "reduce the budget") is kept with the plan's history.
    await this.history(client, plan.id, version.number, event, null, null, actor, decider?.comment ?? null);
  }

  private async forRequest(client: pg.PoolClient, request: RequestForType, strict = true): Promise<{ plan: PlanRow; version: VersionRow } | null> {
    const { rows } = await client.query<VersionRow & { plan_id: string }>(
      `SELECT id, plan_id, number, status, total_amount::text, tax_note, reason, inbox_request_id, submitted_at FROM planning.plan_versions WHERE inbox_request_id = $1 FOR UPDATE`,
      [request.id],
    );
    const version = rows[0];
    const usable = version && (version.status === 'awaiting_approval' || version.status === 'draft');
    if (!version || !usable) {
      if (strict) throw new ApiError(409, 'plan_request_outdated');
      return null;
    }
    const plan = (await client.query<PlanRow>(`SELECT ${PLAN_COLUMNS} FROM planning.plans p LEFT JOIN tenant.brands b ON b.id = p.brand_id WHERE p.id = $1 FOR UPDATE OF p`, [version.plan_id])).rows[0]!;
    if (plan.current_version_id !== version.id && plan.pending_version_id !== version.id) {
      if (strict) throw new ApiError(409, 'plan_request_outdated');
      return null;
    }
    return { plan, version };
  }

  // ---- Reading ----

  private async detail(client: pg.PoolClient, company: CompanyContext, id: string) {
    const info = await this.company(client);
    const plan = await this.findPlan(client, company, id);
    const version = await this.readVersion(client, plan.current_version_id);
    const pending = plan.pending_version_id ? await this.readVersion(client, plan.pending_version_id) : null;
    const period = { startsOn: plan.starts_on, endsOn: plan.ends_on };
    const progress: Progress[] = [];
    for (const goal of version.goals) {
      const measured = await this.progress.measure(client, goal.metric, {
        from: plan.starts_on,
        to: goal.targetDate,
        timeZone: info.timeZone,
        currency: plan.currency,
        brandId: goal.brandId ?? plan.brand_id,
        channel: goal.channel,
      });
      progress.push({ goalId: goal.id, value: measured.value, percent: measured.value === null ? null : percentOf(measured.value, goal.target), source: measured.source });
    }
    const editing = plan.status === 'draft' && version.status === 'draft' ? 'current' : pending?.status === 'draft' ? 'pending' : null;
    const showBudget = can(company, 'budget:view');
    const hideLines = (v: Version): Version => (showBudget ? v : { ...v, lines: [] });
    return {
      ...this.planOut(plan),
      quarters: quartersOf(period, info.fiscalStart),
      taxLabel: this.taxLabel(info),
      numberFormat: info.numberFormat,
      version: hideLines(version),
      pending: pending ? hideLines(pending) : null,
      editing,
      progress,
      // MF-1: lines of the approved version that the open change request removes while spend is tagged to them.
      removedLinesWithSpend: pending && showBudget ? await this.removedWithSpend(client, plan, pending) : [],
      can: {
        edit: can(company, 'plan:edit') && editing !== null,
        editBudget: can(company, 'budget:edit') && editing !== null,
        submit: can(company, 'plan:edit') && editing !== null,
        requestChange: can(company, 'plan:edit') && plan.status === 'approved' && !pending,
        discardChange: can(company, 'plan:edit') && pending?.status === 'draft',
        close: can(company, 'plan:edit') && plan.status === 'approved' && !pending,
        archive: can(company, 'plan:edit') && (plan.status === 'draft' || plan.status === 'closed'),
      },
    };
  }

  /**
   * MF-1: the approved version's lines that `next` no longer has, with the spend (committed +
   * actual, active source) still tagged to them. That spend stays counted in the plan's totals as
   * "Spend on removed lines" and is listed under Untagged to be tagged again.
   */
  private async removedWithSpend(client: pg.PoolClient, plan: PlanRow, next: Version) {
    if (!plan.current_version_id || plan.status !== 'approved') return [];
    const current = await this.readVersion(client, plan.current_version_id);
    const kept = new Set(next.lines.map((line) => line.slotId));
    const gone = current.lines.filter((line) => line.slotId && !kept.has(line.slotId));
    if (!gone.length) return [];
    const spend = await this.progress.spendBySlot(client, plan.id);
    return gone.flatMap((line) => {
      const totals = spend.get(line.slotId!);
      if (!totals) return [];
      const spent = sumAmounts([totals.committed, totals.actual]);
      if (!/[1-9]/.test(spent)) return [];
      return [{ slotId: line.slotId!, label: `${line.campaignName} · ${line.channel} · ${line.period}`, campaignName: line.campaignName, channel: line.channel, period: line.period, committed: totals.committed, actual: totals.actual, spent }];
    });
  }

  private planOut(row: PlanRow) {
    return {
      id: row.id,
      name: row.name,
      brandId: row.brand_id,
      brandName: row.brand_name,
      periodType: row.period_type,
      startsOn: row.starts_on,
      endsOn: row.ends_on,
      status: row.status,
      locked: row.status === 'approved',
      currency: row.currency.trim(),
      owner: { id: row.owner_id, name: row.owner_name },
      approvedAt: row.approved_at,
      sample: row.sample,
      updatedAt: row.updated_at,
    };
  }

  private async readVersion(client: pg.PoolClient, versionId: string): Promise<Version> {
    const version = (
      await client.query<VersionRow>(`SELECT id, number, status, total_amount::text, tax_note, reason, inbox_request_id, submitted_at FROM planning.plan_versions WHERE id = $1`, [versionId])
    ).rows[0]!;
    const goals = await client.query(
      `SELECT id, metric, label, target_value::text AS target, target_date::text, brand_id, channel FROM planning.goals WHERE version_id = $1 AND NOT removed ORDER BY position`,
      [versionId],
    );
    const lines = await client.query(
      `SELECT id, period, campaign_name, campaign_id, channel, amount::text, slot_id FROM planning.budget_lines WHERE version_id = $1 AND NOT removed ORDER BY position`,
      [versionId],
    );
    const lineList: Line[] = lines.rows.map((row) => ({ id: row.id, slotId: row.slot_id, period: row.period, campaignName: row.campaign_name, campaignId: row.campaign_id, channel: row.channel, amount: normaliseAmount(row.amount) }));
    const total = normaliseAmount(version.total_amount);
    // A version sent back or rejected in the Inbox shows who decided, when, and their note on the plan.
    const returned = version.inbox_request_id
      ? (
          await client.query<{ event: 'sent_back' | 'rejected'; actor_name: string; comment: string | null; occurred_at: Date }>(
            `SELECT h.event, h.actor_name, h.comment, h.occurred_at FROM inbox.requests r
               JOIN LATERAL (SELECT event, actor_name, comment, occurred_at FROM inbox.request_history WHERE request_id = r.id AND event IN ('sent_back', 'rejected') ORDER BY seq DESC LIMIT 1) h ON true
              WHERE r.id = $1 AND r.status IN ('sent_back', 'rejected')`,
            [version.inbox_request_id],
          )
        ).rows[0]
      : undefined;
    return {
      id: version.id,
      number: version.number,
      status: version.status,
      total,
      taxNote: version.tax_note,
      reason: version.reason,
      inboxRequestId: version.inbox_request_id,
      returned: returned ? { event: returned.event, by: returned.actor_name, at: returned.occurred_at.toISOString(), comment: returned.comment } : null,
      goals: goals.rows.map((row) => ({ id: row.id, metric: row.metric, label: row.label, target: normaliseAmount(row.target), targetDate: row.target_date, brandId: row.brand_id, channel: row.channel })),
      lines: lineList,
      ...reconcile(total, lineList),
    };
  }

  private async findPlan(client: pg.PoolClient, company: CompanyContext, id: string, lock = false): Promise<PlanRow> {
    if (!isUuid(id)) throw ApiError.notFound();
    const { rows } = await client.query<PlanRow>(
      `SELECT ${PLAN_COLUMNS} FROM planning.plans p LEFT JOIN tenant.brands b ON b.id = p.brand_id WHERE p.id = $1 AND ${this.brandScope(company, 'p')}${lock ? ' FOR UPDATE OF p' : ''}`,
      [id],
    );
    if (!rows[0]) throw ApiError.notFound();
    return rows[0];
  }

  private lockPlan(client: pg.PoolClient, company: CompanyContext, id: string) {
    return this.findPlan(client, company, id, true);
  }

  /** The version a person may change now: a draft plan's version, or an open change request. */
  private async editable(client: pg.PoolClient, plan: PlanRow): Promise<{ version: VersionRow & { id: string }; isChange: boolean }> {
    const read = async (id: string) =>
      (await client.query<VersionRow>(`SELECT id, number, status, total_amount::text, tax_note, reason, inbox_request_id, submitted_at FROM planning.plan_versions WHERE id = $1`, [id])).rows[0]!;
    if (plan.status === 'draft') {
      const version = await read(plan.current_version_id);
      if (version.status === 'draft') return { version, isChange: false };
    }
    if (plan.status === 'approved') {
      if (!plan.pending_version_id) throw new ApiError(409, 'plan_locked');
      const version = await read(plan.pending_version_id);
      if (version.status === 'draft') return { version, isChange: true };
    }
    throw new ApiError(409, 'plan_not_editable');
  }

  private brandScope(company: CompanyContext, alias: string): string {
    if (company.brandIds === null) return 'TRUE';
    const ids = company.brandIds.filter(isUuid).map((id) => `'${id}'::uuid`);
    return ids.length ? `${alias}.brand_id IN (${ids.join(', ')})` : 'FALSE';
  }

  private async checkBrand(client: pg.PoolClient, company: CompanyContext, brandId: unknown, field: string, problems: FieldProblem[], optional = false) {
    if (brandId === null || brandId === undefined) {
      // Agency members plan only for their brands.
      if (!optional && company.brandIds !== null) problems.push({ field, code: 'field_required' });
      return;
    }
    if (!isUuid(brandId) || !mayUseBrand(company, brandId)) {
      problems.push({ field, code: 'invalid_choice' });
      return;
    }
    const { rowCount } = await client.query('SELECT 1 FROM tenant.brands WHERE id = $1', [brandId]);
    if (!rowCount) problems.push({ field, code: 'invalid_choice' });
  }

  private readTaxNote(value: unknown, problems: FieldProblem[]): string {
    if (value === undefined || value === null) return '';
    if (typeof value !== 'string' || value.trim().length > 120) {
      problems.push({ field: 'taxNote', code: 'field_invalid' });
      return '';
    }
    return value.trim();
  }

  private async company(client: pg.PoolClient): Promise<Company> {
    const { rows } = await client.query(
      `SELECT display_name, currency, country, time_zone, fiscal_year_start_month, number_format, (now() AT TIME ZONE time_zone)::date::text AS today FROM tenant.companies`,
    );
    const row = rows[0];
    if (!row) throw ApiError.notFound();
    return {
      displayName: row.display_name,
      currency: row.currency.trim(),
      country: row.country,
      timeZone: row.time_zone,
      fiscalStart: row.fiscal_year_start_month,
      numberFormat: row.number_format,
      today: row.today,
    };
  }

  /** The country pack's tax name (GST, VAT): the screens write "Amounts exclude {tax}" when no note is set. */
  private taxLabel(info: Company): string {
    try {
      return this.packs.get(info.country).tax.label;
    } catch {
      return '';
    }
  }

  private async insertVersion(client: pg.PoolClient, planId: string, number: number, total: string, taxNote: string, reason: string | null, userId: string): Promise<string> {
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO planning.plan_versions (plan_id, number, total_amount, tax_note, reason, created_by) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [planId, number, total, taxNote, reason, userId],
    );
    return rows[0]!.id;
  }

  private async nextNumber(client: pg.PoolClient, planId: string): Promise<number> {
    const { rows } = await client.query<{ n: number }>('SELECT coalesce(max(number), 0) + 1 AS n FROM planning.plan_versions WHERE plan_id = $1', [planId]);
    return rows[0]!.n;
  }

  private async writeContent(client: pg.PoolClient, versionId: string, goals: readonly GoalInput[], lines: readonly LineInput[]) {
    for (const [position, goal] of goals.entries()) {
      await client.query(
        `INSERT INTO planning.goals (version_id, position, metric, label, target_value, target_date, brand_id, channel) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [versionId, position, goal.metric, goal.label, goal.target, goal.targetDate, goal.brandId, goal.channel],
      );
    }
    for (const [position, line] of lines.entries()) {
      await client.query(
        `INSERT INTO planning.budget_lines (version_id, position, period, campaign_name, campaign_id, channel, amount, slot_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [versionId, position, line.period, line.campaignName, line.campaignId, line.channel, line.amount, line.slotId ?? null],
      );
    }
  }

  /** M03-04: a line keeps its slot only when the slot is this plan's and not used twice; else it is a new line. */
  private async keepKnownSlots(client: pg.PoolClient, planId: string, lines: LineInput[]) {
    const { rows } = await client.query<{ slot_id: string }>(
      'SELECT DISTINCT l.slot_id FROM planning.budget_lines l JOIN planning.plan_versions v ON v.id = l.version_id WHERE v.plan_id = $1',
      [planId],
    );
    const known = new Set(rows.map((row) => row.slot_id));
    const used = new Set<string>();
    for (const line of lines) {
      if (!line.slotId || !known.has(line.slotId) || used.has(line.slotId)) line.slotId = null;
      else used.add(line.slotId);
    }
  }

  private snapshotOf(source: { name: string; startsOn: string; endsOn: string; total: string; taxNote: string; goals: readonly GoalInput[]; lines: readonly LineInput[] }): Record<string, unknown> {
    return {
      name: source.name,
      period: `${source.startsOn} – ${source.endsOn}`,
      total: source.total,
      taxNote: source.taxNote,
      goals: source.goals.map((goal) => ({ metric: goal.metric, label: goal.label, target: goal.target, targetDate: goal.targetDate, brandId: goal.brandId, channel: goal.channel })),
      lines: source.lines.map((line) => ({ period: line.period, campaignName: line.campaignName, channel: line.channel, amount: line.amount })),
    };
  }

  /** The Inbox request's before/after: the total and the split per quarter and per channel, as the company writes amounts. */
  private summary(info: Company, plan: PlanRow, version: Version): Record<string, string> {
    const money = (amount: string) => `${plan.currency.trim()} ${groupAmount(amount, info.numberFormat)}`;
    const by = (key: 'period' | 'channel', order: readonly string[]) =>
      order
        .map((value) => [value, version.lines.filter((line) => line[key] === value)] as const)
        .filter(([, lines]) => lines.length)
        .map(([value, lines]) => `${value}: ${money(sumAmounts(lines.map((line) => line.amount)))}`)
        .join(' · ');
    return {
      total: money(version.total),
      period: `${plan.starts_on} – ${plan.ends_on}`,
      byQuarter: by('period', ['Q1', 'Q2', 'Q3', 'Q4', 'P1']),
      byChannel: by('channel', CHANNELS),
      goals: version.goals.map((goal) => `${goal.metric === 'custom' ? goal.label : goal.metric}: ${goal.metric === 'revenue' ? money(goal.target) : goal.metric === 'roi' ? `${goal.target} %` : groupAmount(goal.target, info.numberFormat)}`).join(' · '),
      ...(version.taxNote ? { taxNote: version.taxNote } : {}),
    };
  }

  private async history(
    client: pg.PoolClient,
    planId: string,
    version: number | null,
    event: string,
    before: Record<string, unknown> | null,
    after: Record<string, unknown> | null,
    actor: { userId: string; userName: string } | null,
    comment: string | null = null,
  ) {
    await client.query(
      `INSERT INTO planning.history (plan_id, version_number, event, before, after, actor_id, actor_name, comment) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [planId, version, event, before === null ? null : JSON.stringify(before), after === null ? null : JSON.stringify(after), actor?.userId ?? null, actor?.userName ?? null, comment],
    );
  }
}

/** Only the top-level fields that changed (goals and lines as whole lists). */
function changedOnly(before: Record<string, unknown>, after: Record<string, unknown>): [Record<string, unknown>, Record<string, unknown>] {
  const b: Record<string, unknown> = {};
  const a: Record<string, unknown> = {};
  for (const key of Object.keys(after)) {
    if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) {
      b[key] = before[key];
      a[key] = after[key];
    }
  }
  return [b, a];
}

export type { Language };
