// M28-08: the budget simulator on the latest mix model (WD-402). A weekly budget per channel goes in;
// out comes the revenue the model expects per week from it (mean and 90% credible interval, from the
// posterior draws kept with the run), next to what the current weekly spend is expected to bring, and
// the split of the same total the model expects to bring the most (each channel kept within 0 to
// 1.5× the most it ever spent in a week: the model knows nothing beyond its data). Forecasts change
// nothing. Scenarios can be saved (plan:edit, audited) to compare later; a saved one keeps what the
// model expected when it was saved and names the run it came from.
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { AuditService } from '../audit/audit.service.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { can, type CompanyContext } from '../identity/session-context.js';
import { bestSplit, compare, type MmmResult, simulate } from './mmm-rules.js';
import { MmmService } from './mmm.service.js';

const SOURCES = ['company', 'practice'] as const;
type Source = (typeof SOURCES)[number];
const MAX_WEEKLY = 1e11;
export const STRETCH = 1.5;

type ScenarioRow = { id: string; name: string; run_id: string; source: Source; currency: string; budget: Record<string, number>; weekly_total: string; expected: Forecast; created_by_name: string | null; created_at: Date };
type Band = { mean: number; low: number; high: number };
type Forecast = { total: Band; perChannel: ({ key: string } & Band)[] };

const round = (value: number) => Math.round(value * 100) / 100;
const roundBand = <T extends Band>(band: T): T => ({ ...band, mean: round(band.mean), low: round(band.low), high: round(band.high) });
const roundForecast = (forecast: Forecast): Forecast => ({ total: roundBand(forecast.total), perChannel: forecast.perChannel.map(roundBand) });
/** Change vs the current split (money per week) and return per 1 spent, each with its 90% interval (paired draws). */
const versus = (result: MmmResult, budget: Record<string, number>, current: Record<string, number>) => {
  const { change, roi } = compare(result, budget, current);
  return { vsCurrent: roundBand(change), roi: roi && { mean: Math.round(roi.mean * 1000) / 1000, low: Math.round(roi.low * 1000) / 1000, high: Math.round(roi.high * 1000) / 1000 } };
};
const sum = (budget: Record<string, number>) => round(Object.values(budget).reduce((total, value) => total + value, 0));

@Injectable()
export class SimulatorService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(MmmService) private readonly mmm: MmmService,
  ) {}

  private static source(value: unknown): Source {
    const source = (value === undefined || value === '' ? 'company' : value) as Source;
    if (!SOURCES.includes(source)) throw ApiError.invalidFields([{ field: 'source', code: 'invalid_choice' }]);
    return source;
  }

  private async model(client: pg.PoolClient, source: Source) {
    const latest = await this.mmm.latestResult(client, source);
    if (!latest || latest.source !== source || !latest.result.samples?.length) return null;
    return latest;
  }

  /** A budget { key: weekly amount } for exactly the model's channels (missing ones are 0). */
  private static budget(value: unknown, result: MmmResult, field = 'budget'): Record<string, number> {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw ApiError.invalidFields([{ field, code: 'field_invalid' }]);
    const problems: FieldProblem[] = [];
    const keys = new Set(result.channels.map((channel) => channel.key));
    const budget: Record<string, number> = {};
    for (const [key, amount] of Object.entries(value as Record<string, unknown>)) {
      if (!keys.has(key)) problems.push({ field: `${field}.${key}`.slice(0, 100), code: 'invalid_choice' });
      else if (typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0 || amount > MAX_WEEKLY) problems.push({ field: `${field}.${key}`, code: 'field_invalid' });
      else budget[key] = round(amount);
    }
    if (problems.length) throw ApiError.invalidFields(problems.slice(0, 20));
    for (const key of keys) budget[key] ??= 0;
    return budget;
  }

  private static current(result: MmmResult): Record<string, number> {
    return Object.fromEntries(result.channels.map((channel) => [channel.key, round(channel.weeklyMean)]));
  }

  private view(row: ScenarioRow) {
    return { id: row.id, name: row.name, runId: row.run_id, source: row.source, currency: row.currency.trim(), budget: row.budget, weeklyTotal: Number(row.weekly_total), expected: row.expected, createdBy: row.created_by_name, createdAt: row.created_at.toISOString() };
  }

  /**
   * GET /v1/attribution/simulator?source: the model's channels with their current weekly spend and
   * the most they spent in a week, what the current spend is expected to bring, the best split of the
   * same total, and the saved scenarios of that source.
   */
  async overview(company: CompanyContext, query: Record<string, unknown>) {
    MmmService.check(company);
    const source = SimulatorService.source(query.source);
    return this.database.inTenant(company.tenantId, async (client) => {
      const latest = await this.model(client, source);
      const scenarios = (await client.query<ScenarioRow>(`SELECT * FROM attribution.budget_scenarios WHERE source = $1 ORDER BY created_at DESC LIMIT 50`, [source])).rows.map((row) => ({ ...this.view(row), current: row.run_id === latest?.id }));
      if (!latest) return { source, status: 'no_model' as const, canSave: can(company, 'plan:edit'), scenarios };
      const result = latest.result;
      const current = SimulatorService.current(result);
      const total = sum(current);
      const best = bestSplit(result, total);
      return {
        source,
        status: 'ready' as const,
        canSave: can(company, 'plan:edit'),
        run: { id: latest.id, finishedAt: latest.finishedAt, from: result.from, to: result.to, weeks: result.weeks },
        currency: latest.currency,
        stretch: STRETCH,
        channels: result.channels.map((channel) => ({ key: channel.key, weeklyMean: round(channel.weeklyMean), weeklyMax: round(channel.weeklyMax), limit: round(Math.max(channel.weeklyMax, 1) * STRETCH) })),
        baseline: roundBand({ mean: result.baseline.mean / result.weeks, low: result.baseline.low / result.weeks, high: result.baseline.high / result.weeks }),
        current: { budget: current, total, expected: roundForecast(simulate(result, current)), ...versus(result, current, current) },
        best: { budget: best, total: sum(best), expected: roundForecast(simulate(result, best)), ...versus(result, best, current) },
        scenarios,
      };
    });
  }

  /** POST /v1/attribution/simulator/forecast { source, budget }: what that weekly budget is expected to bring, and the best split of its total. Changes nothing. */
  async forecast(company: CompanyContext, body: unknown) {
    MmmService.check(company);
    const input = objectWithOnly(body ?? {}, ['source', 'budget']);
    const source = SimulatorService.source(input.source);
    return this.database.inTenant(company.tenantId, async (client) => {
      const latest = await this.model(client, source);
      if (!latest) throw new ApiError(409, 'mmm_no_model');
      const budget = SimulatorService.budget(input.budget, latest.result);
      const total = sum(budget);
      const best = bestSplit(latest.result, total);
      const limits = Object.fromEntries(latest.result.channels.map((channel) => [channel.key, Math.max(channel.weeklyMax, 1) * STRETCH]));
      const current = SimulatorService.current(latest.result);
      return {
        runId: latest.id,
        currency: latest.currency,
        budget,
        total,
        expected: roundForecast(simulate(latest.result, budget)),
        ...versus(latest.result, budget, current),
        beyond: Object.entries(budget).filter(([key, value]) => value > limits[key]!).map(([key]) => key),
        best: { budget: best, total: sum(best), expected: roundForecast(simulate(latest.result, best)), ...versus(latest.result, best, current) },
      };
    });
  }

  /** POST /v1/attribution/simulator/scenarios { source, name, budget } (plan:edit). Audited. */
  async save(company: CompanyContext, body: unknown) {
    MmmService.check(company);
    if (!can(company, 'plan:edit')) throw ApiError.forbidden();
    const input = objectWithOnly(body ?? {}, ['source', 'name', 'budget']);
    const source = SimulatorService.source(input.source);
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    if (!name) throw ApiError.invalidFields([{ field: 'name', code: 'field_required' }]);
    if (name.length > 100) throw ApiError.invalidFields([{ field: 'name', code: 'field_too_long' }]);
    return this.database.inTenant(company.tenantId, async (client) => {
      const latest = await this.model(client, source);
      if (!latest) throw new ApiError(409, 'mmm_no_model');
      const budget = SimulatorService.budget(input.budget, latest.result);
      const expected = roundForecast(simulate(latest.result, budget));
      const row = (
        await client.query<ScenarioRow>(
          `INSERT INTO attribution.budget_scenarios (name, run_id, source, currency, budget, weekly_total, expected, created_by, created_by_name)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
          [name, latest.id, source, latest.currency, JSON.stringify(budget), sum(budget), JSON.stringify(expected), company.userId, company.userName],
        )
      ).rows[0]!;
      await this.audit.record(client, { action: 'create', record: { type: 'budget_scenario', id: row.id, label: name }, after: { source, budget, weeklyTotal: sum(budget), expectedMean: expected.total.mean, runId: latest.id } });
      return { ...this.view(row), current: true };
    });
  }

  /** DELETE /v1/attribution/simulator/scenarios/:id (plan:edit). Audited. */
  async remove(company: CompanyContext, id: string) {
    MmmService.check(company);
    if (!can(company, 'plan:edit')) throw ApiError.forbidden();
    if (!isUuid(id)) throw ApiError.notFound();
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = (await client.query<ScenarioRow>(`DELETE FROM attribution.budget_scenarios WHERE id = $1 RETURNING *`, [id])).rows[0];
      if (!row) throw ApiError.notFound();
      await this.audit.record(client, { action: 'delete', record: { type: 'budget_scenario', id, label: row.name }, before: { source: row.source, budget: row.budget, weeklyTotal: Number(row.weekly_total) } });
    });
  }
}
