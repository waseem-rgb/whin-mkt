// M28-02: the marketing mix model as a background job (WD-401). "Run now" writes a queued run and puts
// an `attribution.mmm` job on the M19 queue; the weekly loop does the same for every company with
// spend (once a week). The job builds the weekly series from the company's own data (or the practice
// series), fits the model (mmm-rules.ts) and keeps the result with the run, so the page never waits.
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type pg from 'pg';
import { registerJobHandler } from '../../background/jobs.js';
import { JobsService } from '../../background/jobs.service.js';
import { registerLoop } from '../../background/loops.js';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { AuditService, SYSTEM } from '../audit/audit.service.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { can, type CompanyContext } from '../identity/session-context.js';
import { fitMmm, MAX_WEEKS, missingFor, type MmmResult, practiceSeries, type Series } from './mmm-rules.js';

export const MMM_JOB = 'attribution.mmm';
const DAY_MS = 86_400_000;
const SOURCES = ['company', 'practice'] as const;
type Source = (typeof SOURCES)[number];

type RunRow = {
  id: string;
  source: Source;
  trigger: 'manual' | 'weekly';
  status: 'queued' | 'running' | 'done' | 'failed' | 'not_enough_data';
  currency: string;
  requested_by_name: string | null;
  created_at: Date;
  started_at: Date | null;
  finished_at: Date | null;
  missing: unknown;
  error: string | null;
  result?: MmmResult | null;
};

/** The Monday (YYYY-MM-DD) of a date's ISO week. */
export function mondayOf(day: string): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
  return date.toISOString().slice(0, 10);
}

/** Rounds every number of a result so it is kept small (2 decimals; 4 for shares and ROI). */
function compact(result: MmmResult): MmmResult {
  const r2 = (value: number) => Math.round(value * 100) / 100;
  const r4 = (value: number) => Math.round(value * 10_000) / 10_000;
  const band = (value: { mean: number; low: number; high: number }, f = r2) => ({ mean: f(value.mean), low: f(value.low), high: f(value.high) });
  return {
    ...result,
    revenue: r2(result.revenue),
    baseline: band(result.baseline),
    channels: result.channels.map((channel) => ({
      ...channel,
      half: r2(channel.half),
      spend: r2(channel.spend),
      contribution: band(channel.contribution),
      roi: channel.roi ? band(channel.roi, r4) : null,
      share: r4(channel.share),
      weeklyMean: r2(channel.weeklyMean),
      weeklyMax: r2(channel.weeklyMax),
      curve: channel.curve.map((point) => ({ spend: r2(point.spend), ...band(point) })),
    })),
    fit: { r2: r4(result.fit.r2), holdoutMape: result.fit.holdoutMape === null ? null : r4(result.fit.holdoutMape) },
    samples: result.samples.map((row) => row.map(r2)),
    actual: result.actual.map(r2),
    fitted: result.fitted.map(r2),
  };
}

@Injectable()
export class MmmService implements OnModuleInit {
  private readonly logger = new Logger('MarketingMix');

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(JobsService) private readonly jobs: JobsService,
  ) {}

  onModuleInit(): void {
    registerJobHandler({ type: MMM_JOB, maxAttempts: 2, run: async (payload, context) => this.runJob(context.tenantId!, String(payload.runId)) });
    registerLoop({ name: 'attribution.mmm-weekly', everyMs: 6 * 60 * 60_000, firstAfterMs: 20 * 60_000, run: () => this.enqueueWeekly() });
  }

  /** The mix model is company-wide money: analytics:view and budget:view, and every brand (not Agency). */
  static check(company: CompanyContext): void {
    if (!can(company, 'analytics:view') || !can(company, 'budget:view') || company.brandIds !== null) throw ApiError.forbidden();
  }

  /** GET /v1/attribution/mmm: the runs (newest first) and the latest finished one of each source with its result. */
  async overview(company: CompanyContext) {
    MmmService.check(company);
    return this.database.inTenant(company.tenantId, async (client) => {
      const runs = (await client.query<RunRow>(`SELECT id, source, trigger, status, currency, requested_by_name, created_at, started_at, finished_at, missing, error FROM attribution.mmm_runs ORDER BY created_at DESC LIMIT 20`)).rows;
      const latest = async (source: Source) => (await client.query<RunRow>(`SELECT * FROM attribution.mmm_runs WHERE source = $1 AND status IN ('done', 'not_enough_data') ORDER BY created_at DESC LIMIT 1`, [source])).rows[0] ?? null;
      const currency = (await client.query<{ currency: string }>(`SELECT currency FROM tenant.companies WHERE id = app.current_tenant_id()`)).rows[0]!.currency;
      return { currency, canRun: true, runs: runs.map((row) => this.view(row)), latest: { company: this.full(await latest('company')), practice: this.full(await latest('practice')) } };
    });
  }

  /** GET /v1/attribution/mmm/runs/:id */
  async get(company: CompanyContext, id: string) {
    MmmService.check(company);
    if (!isUuid(id)) throw ApiError.notFound();
    return this.database.inTenant(company.tenantId, async (client) => {
      const row = (await client.query<RunRow>(`SELECT * FROM attribution.mmm_runs WHERE id = $1`, [id])).rows[0];
      if (!row) throw ApiError.notFound();
      return this.full(row);
    });
  }

  /** The newest finished run with a result (for the simulator and the CFO report). */
  async latestResult(client: pg.PoolClient, source?: Source): Promise<{ id: string; source: Source; finishedAt: string; currency: string; result: MmmResult } | null> {
    const row = (
      await client.query<RunRow>(`SELECT * FROM attribution.mmm_runs WHERE status = 'done' AND ($1::text IS NULL OR source = $1) ORDER BY (source = 'company') DESC, created_at DESC LIMIT 1`, [source ?? null])
    ).rows[0];
    return row?.result ? { id: row.id, source: row.source, finishedAt: row.finished_at!.toISOString(), currency: row.currency.trim(), result: row.result } : null;
  }

  private view(row: RunRow) {
    return {
      id: row.id,
      source: row.source,
      trigger: row.trigger,
      status: row.status,
      currency: row.currency.trim(),
      requestedBy: row.requested_by_name,
      createdAt: row.created_at.toISOString(),
      startedAt: row.started_at?.toISOString() ?? null,
      finishedAt: row.finished_at?.toISOString() ?? null,
      missing: (row.missing as unknown[] | null) ?? [],
      error: row.error,
    };
  }

  private full(row: RunRow | null) {
    if (!row) return null;
    const result = row.result ?? null;
    // The posterior samples stay on the server (the simulator uses them).
    return { ...this.view(row), result: result ? { ...result, samples: undefined } : null };
  }

  /** POST /v1/attribution/mmm/runs { source } → the queued run (audited). */
  async request(company: CompanyContext, body: unknown) {
    MmmService.check(company);
    // Anyone who may see the mix model may run it (WD-401: analytics:view + budget:view, every brand);
    // one waiting or running per data source per hour, and the route's rate limit, keep it cheap.
    const input = objectWithOnly(body ?? {}, ['source']);
    const source = (input.source === undefined ? 'company' : input.source) as Source;
    if (!SOURCES.includes(source)) throw ApiError.invalidFields([{ field: 'source', code: 'invalid_choice' }]);
    const run = await this.database.inTenant(company.tenantId, async (client) => {
      const busy = (await client.query(`SELECT 1 FROM attribution.mmm_runs WHERE source = $1 AND status IN ('queued', 'running') AND created_at > now() - interval '1 hour'`, [source])).rowCount;
      if (busy) throw new ApiError(409, 'mmm_run_busy');
      const row = (
        await client.query<RunRow>(
          `INSERT INTO attribution.mmm_runs (source, trigger, status, currency, requested_by, requested_by_name)
           VALUES ($1, 'manual', 'queued', (SELECT currency FROM tenant.companies WHERE id = app.current_tenant_id()), $2, $3) RETURNING *`,
          [source, company.userId, company.userName],
        )
      ).rows[0]!;
      await this.audit.record(client, { action: 'create', record: { type: 'mmm_run', id: row.id, label: source }, after: { source, trigger: 'manual' } });
      await this.jobs.enqueue({ type: MMM_JOB, tenantId: company.tenantId, payload: { runId: row.id }, idempotencyKey: `${MMM_JOB}:${row.id}` }, client);
      return row;
    });
    return this.view(run);
  }

  /** The weekly loop: one company run per company with spend, at most once a week. */
  async enqueueWeekly(now = new Date()): Promise<number> {
    const { rows } = await this.database.pool.query<{ id: string }>('SELECT attribution.companies_with_spend() AS id');
    let queued = 0;
    for (const { id } of rows) {
      try {
        const added = await this.database.inTenant(id, async (client) => {
          const recent = (await client.query(`SELECT 1 FROM attribution.mmm_runs WHERE source = 'company' AND created_at > $1::timestamptz - interval '7 days'`, [now])).rowCount;
          if (recent) return false;
          const row = (
            await client.query<{ id: string }>(
              `INSERT INTO attribution.mmm_runs (source, trigger, status, currency, created_at) VALUES ('company', 'weekly', 'queued', (SELECT currency FROM tenant.companies WHERE id = app.current_tenant_id()), $1) RETURNING id`,
              [now],
            )
          ).rows[0]!;
          await this.audit.record(client, { action: 'create', record: { type: 'mmm_run', id: row.id, label: 'company' }, after: { source: 'company', trigger: 'weekly' }, actor: SYSTEM });
          await this.jobs.enqueue({ type: MMM_JOB, tenantId: id, payload: { runId: row.id }, idempotencyKey: `${MMM_JOB}:${row.id}` }, client);
          return true;
        });
        if (added) queued += 1;
      } catch (error) {
        this.logger.warn(`Queueing a company's mix model failed: ${(error as Error).message.split('\n')[0]}`);
      }
    }
    return queued;
  }

  /** The job: running → done, not_enough_data or failed (each step in its own transaction, so the page sees it). */
  async runJob(tenantId: string, runId: string, now = new Date()): Promise<void> {
    if (!isUuid(runId)) return;
    const run = await this.database.inTenant(tenantId, async (client) => {
      const row = (await client.query<RunRow>(`UPDATE attribution.mmm_runs SET status = 'running', started_at = now() WHERE id = $1 AND status IN ('queued', 'running') RETURNING *`, [runId])).rows[0];
      return row ?? null;
    });
    if (!run) return;
    try {
      const series = run.source === 'practice' ? practiceSeries(mondayOf(new Date(now.getTime() - 7 * DAY_MS).toISOString().slice(0, 10))).series : await this.database.inTenant(tenantId, (client) => this.companySeries(client, now));
      const missing = missingFor(series);
      const result = missing.length ? null : compact(fitMmm(series));
      await this.database.inTenant(tenantId, (client) =>
        client.query(`UPDATE attribution.mmm_runs SET status = $2, finished_at = now(), missing = $3, result = $4, weeks = $5 WHERE id = $1`, [
          runId,
          missing.length ? 'not_enough_data' : 'done',
          JSON.stringify(missing),
          result ? JSON.stringify(result) : null,
          series.weeks.length,
        ]),
      );
    } catch (error) {
      this.logger.warn(`A mix model run failed: ${(error as Error).message.split('\n')[0]}`);
      await this.database.inTenant(tenantId, (client) => client.query(`UPDATE attribution.mmm_runs SET status = 'failed', finished_at = now(), error = 'fit_failed' WHERE id = $1`, [runId]));
    }
  }

  /**
   * The company's weekly series (company currency only; WD-401): spend from the ad platforms' days
   * (one channel per platform) and the other spend entries by channel (synced ad entries left out,
   * they are the same money); revenue from won deals (by close week) and purchases.
   */
  async companySeries(client: pg.PoolClient, now = new Date()): Promise<Series> {
    const company = (await client.query<{ currency: string; time_zone: string; today: string }>(`SELECT currency, time_zone, ($1::timestamptz AT TIME ZONE time_zone)::date::text AS today FROM tenant.companies WHERE id = app.current_tenant_id()`, [now])).rows[0]!;
    const lastWeek = mondayOf(new Date(new Date(`${company.today}T00:00:00Z`).getTime() - 7 * DAY_MS).toISOString().slice(0, 10));
    const firstAllowed = new Date(new Date(`${lastWeek}T00:00:00Z`).getTime() - (MAX_WEEKS - 1) * 7 * DAY_MS).toISOString().slice(0, 10);
    const tz = company.time_zone.replace(/'/g, '');
    const spend = (
      await client.query<{ week: string; channel: string; amount: string }>(
        `SELECT date_trunc('week', d.day)::date::text AS week, 'ads_' || a.platform AS channel, sum(d.spend)::text AS amount
           FROM ads.campaign_days d JOIN ads.campaigns c ON c.id = d.ad_campaign_id JOIN ads.accounts a ON a.id = c.account_id
          WHERE d.currency = $1 AND d.day >= $2::date AND d.day < $3::date + 7 GROUP BY 1, 2
         UNION ALL
         SELECT date_trunc('week', e.entry_date)::date::text, coalesce(e.channel, 'other'), sum(e.amount)::text
           FROM spend.entries e
          WHERE NOT e.removed AND e.status = 'actual' AND e.ads_campaign_id IS NULL AND e.currency = $1 AND e.entry_date >= $2::date AND e.entry_date < $3::date + 7 GROUP BY 1, 2`,
        [company.currency, firstAllowed, lastWeek],
      )
    ).rows;
    const revenue = (
      await client.query<{ week: string; amount: string }>(
        `SELECT week, sum(amount)::text AS amount FROM (
           SELECT date_trunc('week', (r.closed_at AT TIME ZONE '${tz}'))::date::text AS week, r.won_amount AS amount
             FROM pipeline.records r WHERE r.kind = 'lead' AND r.status = 'won' AND r.won_currency = $1 AND r.won_amount > 0 AND r.closed_at IS NOT NULL
              AND (r.closed_at AT TIME ZONE '${tz}')::date >= $2::date AND (r.closed_at AT TIME ZONE '${tz}')::date < $3::date + 7
           UNION ALL
           -- Purchases net of refunds (review fix), as the forecasts count them.
           SELECT date_trunc('week', (e.occurred_at AT TIME ZONE '${tz}'))::date::text, CASE WHEN e.type = 'purchase' THEN e.amount ELSE -e.amount END
             FROM contacts.events e WHERE e.type IN ('purchase', 'purchase_refunded') AND e.currency = $1 AND e.amount > 0
              AND (e.occurred_at AT TIME ZONE '${tz}')::date >= $2::date AND (e.occurred_at AT TIME ZONE '${tz}')::date < $3::date + 7) x
         GROUP BY week`,
        [company.currency, firstAllowed, lastWeek],
      )
    ).rows;
    const seen = [...spend.map((row) => row.week), ...revenue.map((row) => row.week)].sort();
    const first = seen[0] && seen[0] > firstAllowed ? seen[0] : firstAllowed;
    const weeks: string[] = [];
    for (let at = new Date(`${first}T00:00:00Z`).getTime(); at <= new Date(`${lastWeek}T00:00:00Z`).getTime(); at += 7 * DAY_MS) weeks.push(new Date(at).toISOString().slice(0, 10));
    const index = new Map(weeks.map((week, i) => [week, i]));
    const channels = new Map<string, number[]>();
    for (const row of spend) {
      const i = index.get(row.week);
      if (i === undefined) continue;
      const list = channels.get(row.channel) ?? weeks.map(() => 0);
      list[i] = list[i]! + Number(row.amount);
      channels.set(row.channel, list);
    }
    const income = weeks.map(() => 0);
    for (const row of revenue) {
      const i = index.get(row.week);
      if (i !== undefined) income[i] = income[i]! + Number(row.amount);
    }
    return {
      weeks,
      channels: [...channels.entries()].filter(([, values]) => values.some((v) => v > 0)).sort(([a], [b]) => a.localeCompare(b)).map(([key, values]) => ({ key, spend: values })),
      revenue: income,
    };
  }
}
