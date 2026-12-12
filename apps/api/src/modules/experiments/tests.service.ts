// M27-02: journey, page and offer tests (WD-384), and the list of every test of the company on the
// Experiments page (the campaigns' A/B and multivariate tests too). A test is Draft → Running →
// Completed (a person names the winner) or Stopped; a completed test can apply its winner with one
// click. Arms are chosen by a stable hash (test-rules.ts); the hooks below are called by the journey
// engine, the public landing pages and the offer chooser while a test runs.
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { registerLoop } from '../../background/loops.js';
import { onlyActive } from '../platform/site-settings.js';
import { banditShares, RECOMPUTE_MS } from './bandit-rules.js';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { firstInWindow } from '../identity/request-limits.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { AuditService } from '../audit/audit.service.js';
import { AbTestsService } from '../campaigns/ab-tests.service.js';
import { can, type CompanyContext, mayUseBrand } from '../identity/session-context.js';
import { JourneyEngine } from '../journeys/journey-engine.js';
import { JourneysService } from '../journeys/journeys.service.js';
import { PagesPublicService } from '../pages/pages-public.service.js';
import { OffersService } from '../personal/offers.service.js';
import { assess, type Method } from './stats-rules.js';
import { ARM_LABELS, armOf, evenShares, OUTCOME_DAYS, readTestInput, type TestKind, type TestStatus } from './test-rules.js';

export type Arm = { label: string; ref: string };
type TestRow = {
  id: string;
  brand_id: string;
  kind: TestKind;
  name: string;
  arms: Arm[];
  shares: number[];
  method: Method;
  bandit: boolean;
  shares_at: Date | null;
  outcome_days: number;
  status: TestStatus;
  started_at: Date | null;
  ended_at: Date | null;
  winner: string | null;
  winner_by_name: string | null;
  applied_at: Date | null;
  applied_by_name: string | null;
  seq_p: number | null;
  created_by_name: string | null;
  created_at: Date;
  updated_at: Date;
};
type Figures = { label: string; n: number; x: number };
/** What a running test needs on the hot paths (cached briefly per process). */
type Running = { id: string; arms: Arm[]; shares: number[]; status: TestStatus; winner: string | null };

const NO_COMPANY = '00000000-0000-0000-0000-000000000000';
const COLUMNS = `id, brand_id, kind, name, arms, shares, method, bandit, shares_at, outcome_days, status, started_at, ended_at, winner, winner_by_name, applied_at, applied_by_name, seq_p::float8 AS seq_p, created_by_name, created_at, updated_at`;
const CACHE_MS = 30_000;

@Injectable()
export class ExperimentTestsService implements OnModuleInit {
  private readonly logger = new Logger('ExperimentTests');
  private readonly cache = new Map<string, { at: number; value: Running[] }>();

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(AbTestsService) private readonly abTests: AbTestsService,
    @Inject(JourneyEngine) private readonly engine: JourneyEngine,
    @Inject(JourneysService) private readonly journeys: JourneysService,
    @Inject(PagesPublicService) private readonly pages: PagesPublicService,
    @Inject(OffersService) private readonly offers: OffersService,
  ) {}

  onModuleInit(): void {
    this.engine.useTests({
      route: (client, journeyId, contactId) => this.journeyArm(client, journeyId, contactId),
      exposed: (client, testId, arm, contactId, now) => this.exposed(client, testId, arm, contactId, now),
    });
    this.pages.useTests({
      route: (client, pageId, visitor) => this.pageArm(client, pageId, visitor),
      seen: (client, pageId, visitor, now) => this.pageCounted(client, pageId, visitor, now, 'exposures'),
      converted: (client, pageId, visitor, now) => (visitor ? this.pageCounted(client, pageId, visitor, now, 'conversions') : Promise.resolve()),
    });
    // M27-04: page and offer bandits recompute their shares every hour.
    registerLoop({ name: 'experiments.bandits', everyMs: 5 * 60_000, firstAfterMs: 20_000, run: () => this.recomputeEverywhere() });
    this.offers.useTests({
      running: (client, slotId) => this.offerTest(client, slotId),
      exposed: (client, testId, arm, contactId, now) => this.exposed(client, testId, arm, contactId, now),
    });
  }

  // ------------------------------------------------------------ hooks (hot paths)

  /** The company's running (and applied page) tests of a kind, cached for a short while. */
  private async live(client: pg.PoolClient, kind: TestKind): Promise<Running[]> {
    const tenant = (await client.query<{ t: string }>(`SELECT current_setting('app.tenant_id', true) AS t`)).rows[0]?.t ?? '';
    const key = `${tenant}:${kind}`;
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
    const { rows } = await client.query<Running>(
      `SELECT id, arms, shares, status, winner FROM experiments.tests WHERE kind = $1 AND (status = 'running' OR (status = 'completed' AND applied_at IS NOT NULL AND kind = 'page'))`,
      [kind],
    );
    this.cache.set(key, { at: Date.now(), value: rows });
    return rows;
  }

  private forget(): void {
    this.cache.clear();
  }

  private async journeyArm(client: pg.PoolClient, journeyId: string, contactId: string) {
    const test = (await this.live(client, 'journey')).find((t) => t.status === 'running' && t.arms.some((arm) => arm.ref === journeyId));
    if (!test) return null;
    const arm = armOf(test.id, contactId, test.shares);
    return { testId: test.id, arm, own: test.arms[arm]!.ref === journeyId };
  }

  /** The page a visitor of the first page's address gets (the winner's once applied). */
  private async pageArm(client: pg.PoolClient, pageId: string, visitor: string) {
    const test = (await this.live(client, 'page')).find((t) => t.arms[0]!.ref === pageId);
    if (!test) return null;
    if (test.status === 'completed') {
      const winner = test.arms.find((arm) => arm.label === test.winner);
      return winner ? { testId: test.id, arm: -1, pageId: winner.ref } : null;
    }
    const arm = armOf(test.id, visitor, test.shares);
    return { testId: test.id, arm, pageId: test.arms[arm]!.ref };
  }

  /**
   * Fix round 1 (WD-391): a view of (or a form answer on) a page of a running page test counts for its
   * arm only when the visitor belongs to that arm — the arm the first address routes them to — so every
   * conversion has its exposure; once per visitor, test and kind a day (repeat views add nothing).
   */
  private async pageCounted(client: pg.PoolClient, pageId: string, visitor: string, now: Date, column: 'exposures' | 'conversions') {
    const test = (await this.live(client, 'page')).find((t) => t.status === 'running' && t.arms.some((arm) => arm.ref === pageId));
    if (!test) return;
    const arm = test.arms.findIndex((entry) => entry.ref === pageId);
    if (armOf(test.id, visitor, test.shares) !== arm) return;
    if (!(await firstInWindow(this.database.pool, `page-test:${column}:${test.id}:${visitor}`, 24 * 3600))) return;
    await this.bump(client, test.id, arm, now, column);
  }

  private async offerTest(client: pg.PoolClient, slotId: string) {
    // Offer tests are found by their offers' slot (kept on the test as its brand's slot id in arms[0]).
    const tests = await this.live(client, 'offer');
    if (!tests.length) return null;
    const { rows } = await client.query<{ id: string }>(`SELECT id FROM personal.offers WHERE slot_id = $1`, [slotId]);
    const ids = new Set(rows.map((row) => row.id));
    const test = tests.find((t) => t.status === 'running' && t.arms.every((arm) => ids.has(arm.ref)));
    return test ? { id: test.id, offerIds: test.arms.map((arm) => arm.ref), shares: test.shares } : null;
  }

  private async exposed(client: pg.PoolClient, testId: string, arm: number, contactId: string, now: Date) {
    await client.query(
      `INSERT INTO experiments.exposures (test_id, arm, contact_id, exposed_at) VALUES ($1, $2, $3, $4) ON CONFLICT (tenant_id, test_id, contact_id) DO NOTHING`,
      [testId, arm, contactId, now],
    );
  }

  private async bump(client: Pick<pg.PoolClient, 'query'>, testId: string, arm: number, now: Date, column: 'exposures' | 'conversions') {
    if (arm < 0) return;
    await client.query(
      `INSERT INTO experiments.arm_stats (test_id, arm, day, ${column}) VALUES ($1, $2, $3, 1)
       ON CONFLICT (test_id, arm, day) DO UPDATE SET ${column} = experiments.arm_stats.${column} + 1`,
      [testId, arm, now.toISOString().slice(0, 10)],
    );
  }

  // ------------------------------------------------------------ reading

  private async row(client: pg.PoolClient, company: CompanyContext, id: string): Promise<TestRow> {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw ApiError.notFound();
    const row = (await client.query<TestRow>(`SELECT ${COLUMNS} FROM experiments.tests WHERE id = $1`, [id])).rows[0];
    if (!row || !mayUseBrand(company, row.brand_id)) throw ApiError.notFound();
    return row;
  }

  /** Per arm: people (or visitors) and successes so far. */
  private async figures(client: pg.PoolClient, row: TestRow, now: Date): Promise<Figures[]> {
    const counts = new Map<number, { n: number; x: number }>();
    if (row.kind === 'page') {
      const { rows } = await client.query<{ arm: number; n: number; x: number }>(
        `SELECT arm, sum(exposures)::int AS n, sum(conversions)::int AS x FROM experiments.arm_stats WHERE test_id = $1 GROUP BY arm`,
        [row.id],
      );
      for (const r of rows) counts.set(r.arm, { n: r.n, x: r.x });
    } else {
      // A purchase within the outcome days after entering (journey) or being shown the offer.
      const { rows } = await client.query<{ arm: number; n: number; x: number }>(
        `SELECT x.arm, count(*)::int AS n,
                count(*) FILTER (WHERE EXISTS (SELECT 1 FROM contacts.events e WHERE e.contact_id = x.contact_id AND e.type = 'purchase'
                                                AND e.occurred_at > x.exposed_at AND e.occurred_at <= x.exposed_at + make_interval(days => $2) AND e.occurred_at <= $3))::int AS x
           FROM experiments.exposures x WHERE x.test_id = $1 GROUP BY x.arm`,
        [row.id, row.outcome_days, now],
      );
      for (const r of rows) counts.set(r.arm, { n: r.n, x: r.x });
    }
    // Never more successes than people (older page-test figures could have more answers than views).
    return row.arms.map((arm, index) => ({ label: arm.label, n: counts.get(index)?.n ?? 0, x: Math.min(counts.get(index)?.x ?? 0, counts.get(index)?.n ?? 0) }));
  }

  private async names(client: pg.PoolClient, row: TestRow): Promise<Map<string, { name: string; status: string }>> {
    const refs = row.arms.map((arm) => arm.ref);
    const sql =
      row.kind === 'journey'
        ? `SELECT id, name, status FROM journeys.journeys WHERE id = ANY($1::uuid[])`
        : row.kind === 'page'
          ? `SELECT id, name, status FROM pages.pages WHERE id = ANY($1::uuid[])`
          : `SELECT id, name, status FROM personal.offers WHERE id = ANY($1::uuid[])`;
    return new Map((await client.query<{ id: string; name: string; status: string }>(sql, [refs])).rows.map((r) => [r.id, { name: r.name, status: r.status }]));
  }

  private async view(client: pg.PoolClient, company: CompanyContext, row: TestRow, now = new Date()) {
    const figures = await this.figures(client, row, now);
    const names = await this.names(client, row);
    // M27-04: a bandit is read the Bayesian way (no p-value); its shares move, so no split check.
    // Fix round 1 (WD-391): these tests have no planned end (a person completes them), so a fixed one is
    // read as at its end — the enough_people guardrail still holds back a recommendation on too few people.
    const assessment = assess({ method: row.bandit ? 'bayesian' : row.method, arms: figures, ...(row.bandit ? {} : { shares: row.shares }), ended: true, previousSeqP: row.seq_p, seed: row.id });
    // A sequential test keeps the running minimum of its always-valid p over every look (as A/B tests do).
    if (row.status === 'running' && !row.bandit && row.method === 'sequential' && assessment.seqP !== null && assessment.seqP !== row.seq_p && figures.some((f) => f.n > 0)) {
      await client.query('UPDATE experiments.tests SET seq_p = $2 WHERE id = $1 AND (seq_p IS NULL OR seq_p > $2)', [row.id, assessment.seqP]);
    }
    const steps = row.bandit ? (await client.query<{ step: number; shares: Record<string, number>; at: Date }>(`SELECT step, shares, at FROM experiments.bandit_steps WHERE test_kind = 'test' AND test_id = $1 ORDER BY step`, [row.id])).rows : [];
    const editable = can(company, 'campaigns:edit');
    return {
      id: row.id,
      kind: row.kind,
      name: row.name,
      brandId: row.brand_id,
      method: row.method,
      bandit: row.bandit,
      banditSteps: row.bandit ? steps.map((s) => ({ step: s.step, shares: s.shares, at: s.at.toISOString() })) : null,
      outcomeDays: row.outcome_days,
      status: row.status,
      arms: row.arms.map((arm, index) => ({
        label: arm.label,
        ref: arm.ref,
        name: names.get(arm.ref)?.name ?? '—',
        refStatus: names.get(arm.ref)?.status ?? null,
        share: row.shares[index] ?? 0,
        n: figures[index]!.n,
        x: figures[index]!.x,
        rate: figures[index]!.n > 0 ? figures[index]!.x / figures[index]!.n : null,
      })),
      assessment: figures.some((f) => f.n > 0) ? assessment : null,
      startedAt: row.started_at?.toISOString() ?? null,
      endedAt: row.ended_at?.toISOString() ?? null,
      winner: row.winner ? { label: row.winner, by: row.winner_by_name } : null,
      applied: row.applied_at ? { at: row.applied_at.toISOString(), by: row.applied_by_name } : null,
      createdBy: row.created_by_name,
      updatedAt: row.updated_at.toISOString(),
      can: {
        edit: editable && row.status === 'draft',
        start: editable && row.status === 'draft',
        stop: editable && row.status === 'running',
        complete: editable && row.status === 'running',
        apply: editable && row.status === 'completed' && Boolean(row.winner) && !row.applied_at,
      },
    };
  }

  /** GET /v1/experiments/tests: every test the person may see (A/B and multivariate tests too). */
  async list(company: CompanyContext) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const scope = company.brandIds === null ? '' : 'WHERE brand_id = ANY($1::uuid[])';
      const { rows } = await client.query<TestRow>(`SELECT ${COLUMNS} FROM experiments.tests ${scope} ORDER BY created_at DESC LIMIT 200`, company.brandIds === null ? [] : [company.brandIds]);
      const now = new Date();
      const own = await Promise.all(rows.map((row) => this.view(client, company, row, now)));
      const ab = await this.abTests.summaries(client, company);
      return { items: own, abTests: ab, can: { create: can(company, 'campaigns:edit') } };
    });
  }

  async get(company: CompanyContext, id: string) {
    return this.database.inTenant(company.tenantId, async (client) => this.view(client, company, await this.row(client, company, id)));
  }

  /** GET /v1/experiments/options: what can be tested (live journeys, published pages, live offers) per brand. */
  async options(company: CompanyContext) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const scope = (column: string) => (company.brandIds === null ? 'TRUE' : `${column} = ANY($1::uuid[])`);
      const params = company.brandIds === null ? [] : [company.brandIds];
      const journeys = (await client.query(`SELECT id, brand_id AS "brandId", name FROM journeys.journeys WHERE status = 'live' AND ${scope('brand_id')} ORDER BY name`, params)).rows;
      const pages = (await client.query(`SELECT id, brand_id AS "brandId", site_id AS "siteId", name FROM pages.pages WHERE status = 'published' AND ${scope('brand_id')} ORDER BY name`, params)).rows;
      const offers = (await client.query(`SELECT o.id, o.brand_id AS "brandId", o.slot_id AS "slotId", o.name, s.key AS "slotKey" FROM personal.offers o JOIN personal.offer_slots s ON s.id = o.slot_id WHERE o.status = 'live' AND ${scope('o.brand_id')} ORDER BY s.key, o.position, o.name`, params)).rows;
      return { journeys, pages, offers };
    });
  }

  // ------------------------------------------------------------ writing

  private editor(company: CompanyContext): void {
    if (!can(company, 'campaigns:edit')) throw ApiError.forbidden();
  }

  /** The arms must be 2–4 of one brand (pages: one site; offers: one slot); live ones to start. */
  private async checkArms(client: pg.PoolClient, company: CompanyContext, kind: TestKind, arms: string[], forStart: boolean): Promise<string> {
    const sql =
      kind === 'journey'
        ? `SELECT id, brand_id, brand_id::text AS grp, status = 'live' AS ok FROM journeys.journeys WHERE id = ANY($1::uuid[])`
        : kind === 'page'
          ? `SELECT id, brand_id, site_id::text AS grp, status = 'published' AS ok FROM pages.pages WHERE id = ANY($1::uuid[])`
          : `SELECT id, brand_id, slot_id::text AS grp, status = 'live' AS ok FROM personal.offers WHERE id = ANY($1::uuid[])`;
    const { rows } = await client.query<{ id: string; brand_id: string; grp: string; ok: boolean }>(sql, [arms]);
    if (rows.length !== arms.length || rows.some((r) => !mayUseBrand(company, r.brand_id)) || new Set(rows.map((r) => r.grp)).size !== 1) {
      throw ApiError.invalidFields([{ field: 'arms', code: 'experiment_arm_invalid' }]);
    }
    if (forStart && rows.some((r) => !r.ok)) throw new ApiError(409, 'experiment_arm_not_live');
    return rows[0]!.brand_id;
  }

  async create(company: CompanyContext, body: unknown) {
    this.editor(company);
    const problems: FieldProblem[] = [];
    const input = readTestInput(body, problems);
    if (!problems.length) {
      if (!input.name) problems.push({ field: 'name', code: 'field_required' });
      if (!input.kind) problems.push({ field: 'kind', code: 'field_required' });
      if (!input.arms) problems.push({ field: 'arms', code: 'experiment_arm_count' });
      // M27-04: page and offer tests may run as a bandit; a journey enrols each person once.
      if (input.bandit && input.kind === 'journey') problems.push({ field: 'bandit', code: 'experiment_bandit_kind' });
    }
    if (problems.length) throw ApiError.invalidFields(problems);
    return this.database.inTenant(company.tenantId, async (client) => {
      const brandId = await this.checkArms(client, company, input.kind!, input.arms!, false);
      const arms: Arm[] = input.arms!.map((ref, index) => ({ label: ARM_LABELS[index]!, ref }));
      const row = (
        await client.query<TestRow>(
          `INSERT INTO experiments.tests (brand_id, kind, name, arms, shares, method, outcome_days, created_by, created_by_name, bandit)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING ${COLUMNS}`,
          [brandId, input.kind, input.name, JSON.stringify(arms), JSON.stringify(evenShares(arms.length)), input.method ?? 'fixed', input.outcomeDays ?? OUTCOME_DAYS.default, company.userId, company.userName, input.bandit ?? false],
        )
      ).rows[0]!;
      await this.audit.record(client, { action: 'create', record: { type: 'experiment', id: row.id, label: row.name }, after: { kind: row.kind, arms: arms.map((a) => `${a.label}: ${a.ref}`), method: row.method, bandit: row.bandit, outcomeDays: row.outcome_days } });
      return this.view(client, company, row);
    });
  }

  async update(company: CompanyContext, id: string, body: unknown) {
    this.editor(company);
    const problems: FieldProblem[] = [];
    const input = readTestInput(body, problems);
    if (input.kind) problems.push({ field: 'kind', code: 'experiment_kind_fixed' });
    if (problems.length) throw ApiError.invalidFields(problems);
    return this.database.inTenant(company.tenantId, async (client) => {
      const before = await this.row(client, company, id);
      if (before.status !== 'draft') throw new ApiError(409, 'experiment_not_draft');
      if (input.bandit && before.kind === 'journey') throw ApiError.invalidFields([{ field: 'bandit', code: 'experiment_bandit_kind' }]);
      let arms = before.arms;
      let brandId = before.brand_id;
      if (input.arms) {
        brandId = await this.checkArms(client, company, before.kind, input.arms, false);
        arms = input.arms.map((ref, index) => ({ label: ARM_LABELS[index]!, ref }));
      }
      const row = (
        await client.query<TestRow>(
          `UPDATE experiments.tests SET name = $2, arms = $3, shares = $4, method = $5, outcome_days = $6, brand_id = $7, bandit = $8, updated_at = now() WHERE id = $1 RETURNING ${COLUMNS}`,
          [id, input.name ?? before.name, JSON.stringify(arms), JSON.stringify(input.arms ? evenShares(arms.length) : before.shares), input.method ?? before.method, input.outcomeDays ?? before.outcome_days, brandId, input.bandit ?? before.bandit],
        )
      ).rows[0]!;
      await this.audit.record(client, {
        action: 'update',
        record: { type: 'experiment', id, label: row.name },
        before: { name: before.name, arms: before.arms.map((a) => `${a.label}: ${a.ref}`), method: before.method, bandit: before.bandit, outcomeDays: before.outcome_days },
        after: { name: row.name, arms: row.arms.map((a) => `${a.label}: ${a.ref}`), method: row.method, bandit: row.bandit, outcomeDays: row.outcome_days },
      });
      return this.view(client, company, row);
    });
  }

  /** POST /v1/experiments/tests/:id/status { action: start | stop | complete, winner? } */
  async setStatus(company: CompanyContext, id: string, body: unknown, now = new Date()) {
    this.editor(company);
    const raw = (typeof body === 'object' && body !== null && !Array.isArray(body) ? body : {}) as Record<string, unknown>;
    const action = raw.action;
    if (action !== 'start' && action !== 'stop' && action !== 'complete') throw ApiError.invalidFields([{ field: 'action', code: 'field_invalid' }]);
    const result = await this.database.inTenant(company.tenantId, async (client) => {
      const before = await this.row(client, company, id);
      let row: TestRow;
      if (action === 'start') {
        if (before.status !== 'draft') throw new ApiError(409, 'experiment_not_draft');
        await this.checkArms(client, company, before.kind, before.arms.map((a) => a.ref), true);
        // One running test per journey, page or offer.
        const busy = await client.query(
          `SELECT 1 FROM experiments.tests t, jsonb_array_elements(t.arms) a WHERE t.status = 'running' AND t.id <> $1 AND a->>'ref' = ANY($2::text[]) LIMIT 1`,
          [id, before.arms.map((a) => a.ref)],
        );
        if (busy.rows.length) throw new ApiError(409, 'experiment_arm_busy');
        row = (await client.query<TestRow>(`UPDATE experiments.tests SET status = 'running', started_at = $2, shares_at = $2, updated_at = now() WHERE id = $1 RETURNING ${COLUMNS}`, [id, now])).rows[0]!;
        if (row.bandit) await this.logStep(client, row, 1, row.shares, [], now);
      } else {
        if (before.status !== 'running') throw new ApiError(409, 'experiment_not_running');
        if (action === 'stop') {
          row = (await client.query<TestRow>(`UPDATE experiments.tests SET status = 'stopped', ended_at = $2, updated_at = now() WHERE id = $1 RETURNING ${COLUMNS}`, [id, now])).rows[0]!;
        } else {
          const winner = raw.winner;
          if (typeof winner !== 'string' || !before.arms.some((a) => a.label === winner)) throw ApiError.invalidFields([{ field: 'winner', code: 'experiment_winner_invalid' }]);
          row = (
            await client.query<TestRow>(`UPDATE experiments.tests SET status = 'completed', ended_at = $2, winner = $3, winner_by_name = $4, updated_at = now() WHERE id = $1 RETURNING ${COLUMNS}`, [
              id,
              now,
              winner,
              company.userName,
            ])
          ).rows[0]!;
        }
      }
      const figures = action === 'start' ? null : await this.figures(client, before, now);
      await this.audit.record(client, {
        action: 'update',
        record: { type: 'experiment', id, label: row.name },
        before: { status: before.status },
        after: { status: row.status, ...(row.winner ? { winner: row.winner } : {}), ...(figures ? { results: figures.map((f) => `${f.label}: ${f.x} / ${f.n}`).join(' · ') } : {}) },
      });
      return this.view(client, company, row, now);
    });
    this.forget();
    return result;
  }

  // ------------------------------------------------------------ M27-04 bandits

  private async logStep(client: pg.PoolClient, row: TestRow, step: number, shares: number[], figures: { label: string; n: number; x: number }[], now: Date) {
    const byLabel = Object.fromEntries(row.arms.map((arm, index) => [arm.label, shares[index] ?? 0]));
    const counted = Object.fromEntries(figures.map((f) => [f.label, { n: f.n, x: f.x }]));
    await client.query(`INSERT INTO experiments.bandit_steps (test_kind, test_id, step, kind, shares, figures, at) VALUES ('test', $1, $2, 'recompute', $3, $4, $5) ON CONFLICT DO NOTHING`, [row.id, step, JSON.stringify(byLabel), JSON.stringify(counted), now]);
    if (step > 1) await this.audit.record(client, { action: 'update', record: { type: 'experiment', id: row.id, label: row.name }, after: { bandit: 'recompute', step, shares: byLabel } });
  }

  /** Every company with running page or offer bandits (the hourly loop). */
  async recomputeEverywhere(now = new Date()): Promise<number> {
    const { rows } = await this.database.inTenant(NO_COMPANY, (client) => client.query<{ id: string }>('SELECT experiments.companies_with_bandits() AS id'));
    let moved = 0;
    for (const { id } of await onlyActive(this.database.pool, rows)) {
      try {
        moved += await this.recompute(id, now);
      } catch (error) {
        this.logger.warn(`Bandit recompute failed for a company: ${(error as Error).message.split('\n')[0]}`);
      }
    }
    return moved;
  }

  /**
   * M27-04: a running page or offer bandit's shares from its results so far, once an hour —
   * Thompson sampling (seeded by test and step), at least 10% each. A visitor or person keeps their
   * arm until the shares change.
   */
  async recompute(tenantId: string, now = new Date()): Promise<number> {
    const moved = await this.database.inTenant(tenantId, async (client) => {
      const { rows } = await client.query<TestRow>(
        `SELECT ${COLUMNS} FROM experiments.tests WHERE status = 'running' AND bandit AND (shares_at IS NULL OR shares_at <= $1) FOR UPDATE`,
        [new Date(now.getTime() - RECOMPUTE_MS)],
      );
      for (const row of rows) {
        const figures = await this.figures(client, row, now);
        const step = Number((await client.query<{ n: number }>(`SELECT coalesce(max(step), 0)::int AS n FROM experiments.bandit_steps WHERE test_kind = 'test' AND test_id = $1`, [row.id])).rows[0]!.n) + 1;
        const shares = banditShares(figures, `${row.id}:${step}`);
        await client.query(`UPDATE experiments.tests SET shares = $2, shares_at = $3, updated_at = now() WHERE id = $1`, [row.id, JSON.stringify(shares), now]);
        await this.logStep(client, row, step, shares, figures, now);
      }
      return rows.length;
    });
    if (moved) this.forget();
    return moved;
  }

  /**
   * POST /v1/experiments/tests/:id/apply: the person applies the winner — the losing journeys or
   * offers are paused (through their own services, so their rules and audit apply), or the winning
   * page is served at the first page's address from now on.
   */
  async apply(company: CompanyContext, id: string, now = new Date()) {
    this.editor(company);
    const row = await this.database.inTenant(company.tenantId, async (client) => this.row(client, company, id));
    if (row.status !== 'completed' || !row.winner) throw new ApiError(409, 'experiment_not_completed');
    if (row.applied_at) throw new ApiError(409, 'experiment_already_applied');
    const losers = row.arms.filter((arm) => arm.label !== row.winner);
    const paused: string[] = [];
    if (row.kind === 'journey') {
      if (!can(company, 'journeys:edit')) throw ApiError.forbidden();
      for (const arm of losers) {
        const status = await this.database.inTenant(company.tenantId, async (client) => (await client.query<{ status: string }>('SELECT status FROM journeys.journeys WHERE id = $1', [arm.ref])).rows[0]?.status);
        if (status === 'live') {
          await this.journeys.setStatus(company, arm.ref, 'pause', now);
          paused.push(arm.label);
        }
      }
    } else if (row.kind === 'offer') {
      if (!can(company, 'content:edit')) throw ApiError.forbidden();
      for (const arm of losers) {
        const status = await this.database.inTenant(company.tenantId, async (client) => (await client.query<{ status: string }>('SELECT status FROM personal.offers WHERE id = $1', [arm.ref])).rows[0]?.status);
        if (status === 'live') {
          await this.offers.setStatus(company, arm.ref, { status: 'paused' });
          paused.push(arm.label);
        }
      }
    }
    const result = await this.database.inTenant(company.tenantId, async (client) => {
      const updated = (await client.query<TestRow>(`UPDATE experiments.tests SET applied_at = $2, applied_by_name = $3, updated_at = now() WHERE id = $1 AND applied_at IS NULL RETURNING ${COLUMNS}`, [id, now, company.userName])).rows[0];
      if (!updated) throw new ApiError(409, 'experiment_already_applied');
      await this.audit.record(client, {
        action: 'update',
        record: { type: 'experiment', id, label: row.name },
        before: { applied: false },
        after: { applied: true, winner: row.winner, ...(row.kind === 'page' ? { served: row.arms.find((a) => a.label === row.winner)!.ref } : { paused }) },
      });
      return this.view(client, company, updated, now);
    });
    this.forget();
    return result;
  }
}
