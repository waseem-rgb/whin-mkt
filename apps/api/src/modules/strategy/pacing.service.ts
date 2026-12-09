// M03-06: pacing alerts. Every day (an in-process timer) and whenever a plan's pacing is opened,
// each budget line of each APPROVED plan gets a forecast of its end spend (pacing-rules.ts). A line
// at ≥ 80 % used, or forecast over its budget, gets an alert: stored once per line and level while
// it holds (the daily check refreshes its figures), shown as chips on the plan's Budget tab and on
// Budget & spend, as a notice in the Inbox (planning.pacing-alert: Acknowledge closes it) and in the
// header bell. It is resolved (and its Inbox notice withdrawn) when the line is back on pace.
// Suggested fix: a deterministic rule (no model call, no AI cost) proposes moving the overshoot from
// the line with the most room; it is an AI chip (Strategist agent) whose Accept opens a CHANGE
// REQUEST on the approved plan (never an edit of the locked plan); Dismiss and Undo as M02-03.
import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { AGENTS } from '../ai/agents.js';
import { SuggestionTargets } from '../ai/suggestion-targets.js';
import { SuggestionsService, type SuggestionView } from '../ai/suggestions.service.js';
import { isUuid } from '../contacts/contact-input.js';
import { can, type CompanyContext } from '../identity/session-context.js';
import type { Requester } from '../inbox/inbox-types.js';
import { InboxService } from '../inbox/inbox.service.js';
import { PlansService } from '../planning/plans.service.js';
import { SpendService } from '../spend/spend.service.js';
import { type BudgetMove, forecastLine, lineDates, type PacedLine, type PacingLevel, suggestMove } from './pacing-rules.js';
import { onlyActive } from '../platform/site-settings.js';

export const PACING_ALERT = 'planning.pacing-alert';
export const BUDGET_MOVE = 'plan_budget_move';
const NOBODY = '00000000-0000-0000-0000-000000000000';
const background = process.env.NODE_ENV !== 'test' && !process.env.VITEST;
const CHECK_EVERY_MS = 60 * 60 * 1000;
const STRATEGIST = AGENTS.strategist.name;

export type LinePacing = PacedLine & { lineId: string; actual: string; committed: string; used: string; usedPercent: number; startsOn: string; endsOn: string };
export type AlertView = {
  id: string;
  planId: string;
  planName: string;
  slotId: string;
  level: PacingLevel;
  period: string;
  campaignName: string;
  channel: string;
  budget: string;
  used: string;
  forecast: string;
  currency: string;
  status: 'open' | 'acknowledged';
  raisedOn: string;
  checkedOn: string;
  inboxRequestId: string | null;
};

type PlanRow = { id: string; name: string; starts_on: string; ends_on: string; owner_id: string; owner_name: string; brand_id: string | null; pending_version_id: string | null };

@Injectable()
export class PacingService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Pacing');
  private timer: NodeJS.Timeout | null = null;
  private readonly checkedOn = new Map<string, string>();
  /** Tests only: the company's "today" for forecasts (null: the real date in the company's time zone). */
  testToday: string | null = null;

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(SpendService) private readonly spend: SpendService,
    @Inject(PlansService) private readonly plans: PlansService,
    @Inject(InboxService) private readonly inbox: InboxService,
    @Inject(SuggestionsService) private readonly suggestions: SuggestionsService,
    @Inject(SuggestionTargets) private readonly targets: SuggestionTargets,
  ) {}

  onModuleInit(): void {
    this.inbox.registerType(PACING_ALERT, {
      permission: 'budget:view',
      notice: true,
      describe: {
        name: { en: 'Budget pacing alert', ar: 'تنبيه وتيرة الإنفاق', hi: 'बजट ख़र्च की रफ़्तार की चेतावनी' },
        fields: {
          line: { en: 'Budget line', ar: 'بند الميزانية', hi: 'बजट लाइन' },
          budget: { en: 'Budget', ar: 'الميزانية', hi: 'बजट' },
          used: { en: 'Used (actual + committed)', ar: 'المستخدم (فعلي + ملتزم به)', hi: 'इस्तेमाल (वास्तविक + प्रतिबद्ध)' },
          forecast: { en: 'Forecast end spend', ar: 'الإنفاق المتوقع حتى النهاية', hi: 'अंत तक अनुमानित ख़र्च' },
        },
        reasons: {
          pacing_used_80: {
            en: '{line} has used {percent} % of its budget of {budget} (actual and committed).',
            ar: 'استخدم {line} نسبة {percent}٪ من ميزانيته البالغة {budget} (فعلي وملتزم به).',
            hi: '{line} ने अपने {budget} के बजट का {percent}% इस्तेमाल कर लिया है (वास्तविक और प्रतिबद्ध)।',
          },
          pacing_over_forecast: {
            en: 'At the current rate {line} will spend about {forecast} by its end, over its budget of {budget}.',
            ar: 'بالوتيرة الحالية سينفق {line} نحو {forecast} حتى نهايته، أي أكثر من ميزانيته البالغة {budget}.',
            hi: 'मौजूदा रफ़्तार से {line} अपने अंत तक लगभग {forecast} ख़र्च करेगी, जो उसके {budget} के बजट से ज़्यादा है।',
          },
        },
      },
      onApproved: async (client, request, decider) => {
        await client.query(`UPDATE planning.pacing_alerts SET status = 'acknowledged', acknowledged_by = $2 WHERE inbox_request_id = $1 AND status = 'open'`, [request.id, decider.userId]);
      },
    });

    this.targets.register({
      type: BUDGET_MOVE,
      permission: 'plan:edit',
      check: () => {
        // The amount is the rule's own; a person who wants another split edits the change request.
        throw ApiError.invalidFields([{ field: 'value', code: 'field_invalid' }]);
      },
      apply: async (client, company, change) => {
        const alert = await this.alertRow(client, change.targetId);
        const move = change.value as BudgetMove & { fromLabel: string; toLabel: string; currency: string };
        const reason = `Pacing: move ${move.currency} ${move.amount} from ${move.fromLabel} to ${move.toLabel} (suggested by the ${change.agentName}).`;
        const made = await this.plans.proposeLineMove(client, company, alert.plan_id, move, reason);
        return { planId: alert.plan_id, versionId: made.versionId, version: made.number };
      },
      revert: async (client, company, change) => {
        const applied = change.applied as { planId: string; versionId: string };
        await this.plans.withdrawProposedChange(client, company, applied.planId, applied.versionId);
      },
      describe: (value) => {
        const move = value as { amount?: string; currency?: string; fromLabel?: string; toLabel?: string };
        return `${move.currency ?? ''} ${move.amount ?? ''}: ${move.fromLabel ?? ''} → ${move.toLabel ?? ''}`.trim();
      },
      visible: async (company, targetId) => {
        await this.database.inTenant(company.tenantId, async (client) => {
          const alert = await this.alertRow(client, targetId);
          await this.plans.get(company, alert.plan_id).catch(() => {
            throw ApiError.notFound();
          });
        });
      },
    });

    if (!background) return;
    this.timer = setInterval(() => void this.tick().catch((error: Error) => this.logger.warn(`Pacing check failed: ${error.message.split('\n')[0]}`)), CHECK_EVERY_MS);
    this.timer.unref();
    setTimeout(() => void this.tick().catch(() => undefined), 10_000).unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** The daily run: each company with an approved plan, once a day. */
  async tick(): Promise<void> {
    const rows = await onlyActive(this.database.pool, (await this.database.inTenant(NOBODY, (client) => client.query<{ id: string }>('SELECT planning.companies_to_pace() AS id'))).rows);
    for (const { id } of rows) {
      const today = await this.database.inTenant(id, async (client) => (await client.query<{ today: string }>(`SELECT (now() AT TIME ZONE time_zone)::date::text AS today FROM tenant.companies`)).rows[0]?.today);
      if (!today || this.checkedOn.get(id) === today) continue;
      await this.check(id).catch((error: Error) => this.logger.warn(`Pacing check failed: ${error.message.split('\n')[0]}`));
    }
  }

  /** Recomputes every approved plan's lines and keeps the alerts in step (idempotent). */
  check(tenantId: string, today?: string): Promise<void> {
    return this.database.inTenant(tenantId, async (client) => {
      // One check at a time per company (the timer and a page open may meet).
      await client.query(`SELECT pg_advisory_xact_lock(hashtext('pacing:' || $1))`, [tenantId]);
      const info = (await client.query(`SELECT currency, fiscal_year_start_month, (now() AT TIME ZONE time_zone)::date::text AS today FROM tenant.companies`)).rows[0];
      if (!info) return;
      const day = today ?? this.testToday ?? info.today;
      const source = (await this.spend.settings(client)).source;
      const holding = new Set<string>();
      const { rows: plans } = await client.query<PlanRow>(`SELECT id, name, starts_on::text, ends_on::text, owner_id, owner_name, brand_id, pending_version_id FROM planning.plans WHERE status = 'approved'`);
      for (const plan of plans) {
        const lines = await this.linesOf(client, plan, info.fiscal_year_start_month, day);
        for (const line of lines) {
          for (const level of line.levels) {
            holding.add(`${line.slotId}:${level}`);
            await this.raise(client, plan, line, level, day, info.currency.trim(), source);
          }
        }
      }
      const { rows: active } = await client.query<{ id: string; slot_id: string; level: PacingLevel; inbox_request_id: string | null; owner_id: string; owner_name: string; source: string | null }>(
        `SELECT a.id, a.slot_id, a.level, a.inbox_request_id, a.source, p.owner_id, p.owner_name FROM planning.pacing_alerts a JOIN planning.plans p ON p.id = a.plan_id WHERE a.status <> 'resolved'`,
      );
      for (const alert of active) {
        if (holding.has(`${alert.slot_id}:${alert.level}`)) continue;
        // CW4: an alert that stops holding only because the spend source changed is marked so; switching back revives it (acknowledgement kept).
        const reason = alert.source && alert.source !== source ? 'source_switch' : 'back_on_pace';
        await client.query(`UPDATE planning.pacing_alerts SET status = 'resolved', resolved_at = now(), resolved_reason = $3, checked_on = $2 WHERE id = $1`, [alert.id, day, reason]);
        if (alert.inbox_request_id) await this.inbox.withdrawByModule(client, alert.inbox_request_id, this.requester(alert), 'Back on pace');
      }
      this.checkedOn.set(tenantId, day);
    });
  }

  private requester(plan: { owner_id: string; owner_name: string }): Requester {
    return { type: 'agent', agentName: STRATEGIST, onBehalfOf: { id: plan.owner_id, name: plan.owner_name } };
  }

  private async linesOf(client: pg.PoolClient, plan: PlanRow, fiscalStart: number, today: string): Promise<LinePacing[]> {
    const totals = await this.spend.planTotals(client, plan.id);
    return totals.byLine.map((line) => {
      const dates = lineDates(line.period, { startsOn: plan.starts_on, endsOn: plan.ends_on }, fiscalStart);
      const result = forecastLine({ budget: line.budget, actual: line.actual, committed: line.committed, ...dates }, today);
      return {
        slotId: line.slotId,
        lineId: line.lineId,
        period: line.period,
        campaignName: line.campaignName,
        channel: line.channel,
        budget: line.budget,
        actual: line.actual,
        committed: line.committed,
        used: result.used,
        forecast: result.forecast,
        usedPercent: result.usedPercent,
        levels: result.levels,
        ...dates,
      };
    });
  }

  private async raise(client: pg.PoolClient, plan: PlanRow, line: LinePacing, level: PacingLevel, day: string, currency: string, source: string): Promise<void> {
    // CW4: the same slot and level keeps its alert (figures recomputed in place, status and acknowledgement kept), whatever the source.
    const updated = await client.query(
      `UPDATE planning.pacing_alerts SET budget = $3, used = $4, forecast = $5, checked_on = $6, source = $7 WHERE slot_id = $1 AND level = $2 AND status <> 'resolved'`,
      [line.slotId, level, line.budget, line.used, line.forecast, day, source],
    );
    if (updated.rowCount) return;
    // CW4: an acknowledged alert resolved only by a source switch comes back acknowledged (no new notice) when the level holds again.
    const revived = await client.query(
      `UPDATE planning.pacing_alerts SET status = 'acknowledged', resolved_at = NULL, resolved_reason = NULL, budget = $3, used = $4, forecast = $5, checked_on = $6, source = $7
        WHERE id = (SELECT id FROM planning.pacing_alerts WHERE slot_id = $1 AND level = $2 AND status = 'resolved' ORDER BY resolved_at DESC LIMIT 1)
          AND resolved_reason = 'source_switch' AND acknowledged_by IS NOT NULL`,
      [line.slotId, level, line.budget, line.used, line.forecast, day, source],
    );
    if (revived.rowCount) return;
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO planning.pacing_alerts (plan_id, slot_id, level, period, campaign_name, channel, budget, used, forecast, raised_on, checked_on, source)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $10, $11) ON CONFLICT DO NOTHING RETURNING id`,
      [plan.id, line.slotId, level, line.period, line.campaignName, line.channel, line.budget, line.used, line.forecast, day, source],
    );
    if (!rows[0]) return;
    const label = `${line.campaignName} · ${line.channel} · ${line.period}`;
    const money = (amount: string) => ({ amount, currency });
    const requestId = await this.inbox.raise(client, {
      type: PACING_ALERT,
      title: `${plan.name}: ${label}`.slice(0, 200),
      record: { type: 'plan', id: plan.id, label: plan.name },
      requestedBy: this.requester(plan),
      after: { line: label, budget: `${currency} ${line.budget}`, used: `${currency} ${line.used}`, forecast: `${currency} ${line.forecast}` },
      reasons: [
        level === 'used_80'
          ? { code: 'pacing_used_80', params: { line: label.slice(0, 200), percent: line.usedPercent, budget: money(line.budget) } }
          : { code: 'pacing_over_forecast', params: { line: label.slice(0, 200), forecast: money(line.forecast), budget: money(line.budget) } },
      ],
      risk: 'low',
    });
    await client.query('UPDATE planning.pacing_alerts SET inbox_request_id = $2 WHERE id = $1', [rows[0].id, requestId]);
  }

  private async alertRow(client: pg.PoolClient, id: string) {
    if (!isUuid(id)) throw ApiError.notFound();
    const { rows } = await client.query<{ id: string; plan_id: string; status: string }>('SELECT id, plan_id, status FROM planning.pacing_alerts WHERE id = $1', [id]);
    if (!rows[0]) throw ApiError.notFound();
    return rows[0];
  }

  /** GET /v1/plans/:id/pacing — the lines' forecasts, the active alerts and their suggested fixes. */
  async planPacing(company: CompanyContext, planId: string) {
    const detail = await this.plans.get(company, planId);
    await this.check(company.tenantId);
    const result = await this.database.inTenant(company.tenantId, async (client) => {
      const info = (await client.query(`SELECT currency, fiscal_year_start_month, (now() AT TIME ZONE time_zone)::date::text AS today FROM tenant.companies`)).rows[0];
      const currency = info.currency.trim();
      const plan = (await client.query<PlanRow>(`SELECT id, name, starts_on::text, ends_on::text, owner_id, owner_name, brand_id, pending_version_id FROM planning.plans WHERE id = $1`, [planId])).rows[0]!;
      const asOf = this.testToday ?? info.today;
      const paced = detail.status === 'approved' ? await this.linesOf(client, plan, info.fiscal_year_start_month, asOf) : [];
      const alerts = await this.activeAlerts(client, company, planId);
      const mayAct = can(company, 'plan:edit') && can(company, 'budget:edit') && can(company, 'agents:use');
      if (mayAct && !plan.pending_version_id) {
        for (const alert of alerts.filter((item) => item.level === 'over_forecast')) {
          // One suggestion per alert: a new one only after an Undo (a dismissed one stays dismissed).
          const { rowCount: existing } = await client.query(`SELECT 1 FROM ai.suggestions WHERE target_type = $1 AND target_id = $2 AND status <> 'undone'`, [BUDGET_MOVE, alert.id]);
          if (!existing) {
            const target = paced.find((line) => line.slotId === alert.slotId);
            const move = target && suggestMove(target, paced);
            if (!move) continue;
            const from = paced.find((line) => line.slotId === move.fromSlotId)!;
            const label = (line: LinePacing) => `${line.campaignName} · ${line.channel} · ${line.period}`;
            await this.suggestions.create(client, company, {
              agent: 'strategist',
              targetType: BUDGET_MOVE,
              targetId: alert.id,
              field: 'lines',
              proposed: { ...move, planId, currency, fromLabel: label(from), toLabel: label(target), fromLine: { campaignName: from.campaignName, channel: from.channel, period: from.period }, toLine: { campaignName: target.campaignName, channel: target.channel, period: target.period } },
              // A fixed rule, not a model guess: medium-high, below "high" because spend may still change.
              confidence: 0.8,
              reasons: [
                { code: 'pacing_forecast_over', params: { forecast: target.forecast, budget: target.budget, needed: move.needed, currency } },
                { code: 'pacing_donor_room', params: { line: label(from), room: move.headroom, currency } },
                { code: 'pacing_change_request', params: {} },
              ],
            });
          }
        }
      }
      return {
        planId,
        currency,
        asOf,
        status: detail.status,
        lines: paced.map((line) => ({ slotId: line.slotId, lineId: line.lineId, period: line.period, campaignName: line.campaignName, channel: line.channel, budget: line.budget, actual: line.actual, committed: line.committed, used: line.used, usedPercent: line.usedPercent, forecast: line.forecast, levels: line.levels, startsOn: line.startsOn, endsOn: line.endsOn })),
        // MF-1: spend on lines a change request removed has no budget to pace against: reported here, never dropped.
        removedLines: detail.status === 'approved' ? (await this.spend.planTotals(client, planId)).removedLines : null,
        alerts,
        suggestions: [] as (SuggestionView & { alertId: string })[],
        pendingChange: plan.pending_version_id !== null,
      };
    });
    // Listed after the commit above (the suggestions service reads in its own transaction).
    if (can(company, 'plan:edit') && can(company, 'budget:edit') && can(company, 'agents:use')) result.suggestions = await this.listSuggestions(company, planId);
    return result;
  }

  private async listSuggestions(company: CompanyContext, planId: string): Promise<(SuggestionView & { alertId: string })[]> {
    const rows = await this.database.inTenant(company.tenantId, async (client) =>
      (
        await client.query<{ id: string; target_id: string }>(
          `SELECT s.id, s.target_id FROM ai.suggestions s JOIN planning.pacing_alerts a ON a.id = s.target_id
            WHERE s.target_type = $1 AND a.plan_id = $2 AND a.status <> 'resolved'
              AND (s.status = 'proposed' OR (s.status IN ('accepted', 'changed') AND s.decided_by = $3 AND s.decided_at > now() - interval '30 seconds'))
            ORDER BY s.created_at DESC`,
          [BUDGET_MOVE, planId, company.userId],
        )
      ).rows,
    );
    const out: (SuggestionView & { alertId: string })[] = [];
    for (const row of rows) {
      if (out.some((item) => item.alertId === row.target_id)) continue;
      const listed = (await this.suggestions.list(company, { targetType: BUDGET_MOVE, targetId: row.target_id })).items.find((item) => item.id === row.id);
      if (listed) out.push({ ...listed, alertId: row.target_id });
    }
    return out;
  }

  private async activeAlerts(client: pg.PoolClient, company: CompanyContext, planId: string | null): Promise<AlertView[]> {
    const currency = (await client.query<{ currency: string }>('SELECT currency FROM tenant.companies')).rows[0]!.currency.trim();
    const scoped = company.brandIds === null ? 'TRUE' : company.brandIds.filter(isUuid).length ? `p.brand_id IN (${company.brandIds.filter(isUuid).map((id) => `'${id}'::uuid`).join(', ')})` : 'FALSE';
    const { rows } = await client.query(
      `SELECT a.id, a.plan_id, p.name AS plan_name, a.slot_id, a.level, a.period, a.campaign_name, a.channel, a.budget::text, a.used::text, a.forecast::text, a.status,
              a.raised_on::text, a.checked_on::text, a.inbox_request_id
         FROM planning.pacing_alerts a JOIN planning.plans p ON p.id = a.plan_id
        WHERE a.status <> 'resolved' AND ${scoped} AND ($1::uuid IS NULL OR a.plan_id = $1)
        ORDER BY (a.status = 'open') DESC, (a.level = 'over_forecast') DESC, a.created_at DESC LIMIT 50`,
      [planId],
    );
    const short = (value: string) => this.short(value);
    return rows.map((row) => ({
      id: row.id,
      planId: row.plan_id,
      planName: row.plan_name,
      slotId: row.slot_id,
      level: row.level,
      period: row.period,
      campaignName: row.campaign_name,
      channel: row.channel,
      budget: short(row.budget),
      used: short(row.used),
      forecast: short(row.forecast),
      currency,
      status: row.status,
      raisedOn: row.raised_on,
      checkedOn: row.checked_on,
      inboxRequestId: row.inbox_request_id,
    }));
  }

  private short(value: string): string {
    return value.includes('.') ? value.replace(/0+$/, '').replace(/\.$/, '') : value;
  }

  /** GET /v1/bell — the header bell: active pacing alerts for people who see budgets. */
  async notices(company: CompanyContext) {
    if (!can(company, 'budget:view')) return { count: 0, items: [] as AlertView[] };
    return this.database.inTenant(company.tenantId, async (client) => {
      const items = await this.activeAlerts(client, company, null);
      return { count: items.filter((item) => item.status === 'open').length, items };
    });
  }
}
