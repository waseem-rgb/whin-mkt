// M28-03: incrementality from geo and audience holdouts (WD-403). A lift test belongs to a brand:
//  - audience: at start, the members of a list or segment (active, not erased or merged) are split by
//    a stable hash into treatment and holdout (5–50%, default 10%) and written to two new static lists
//    "<name> · treatment" and "<name> · holdout"; the campaign is sent to the treatment list only;
//  - geo: test cities and control cities (contacts' cities) and a pre-period (14–90 days).
// Draft → Running → Ended. The results compare the groups in the test window (purchases or leads)
// with lift-rules.ts. Read: analytics:view; change: campaigns:edit (and segments:edit, which writes
// lists); every change is audited. Works on its own (it does not use M27's code).
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { AuditService } from '../audit/audit.service.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { can, type CompanyContext, mayUseBrand } from '../identity/session-context.js';
import { armOf, audienceLift, geoLift } from './lift-rules.js';

const KINDS = ['audience', 'geo'] as const;
const METRICS = ['purchases', 'leads'] as const;
const DAY_MS = 86_400_000;
type Kind = (typeof KINDS)[number];
type Metric = (typeof METRICS)[number];

type TestRow = {
  id: string;
  brand_id: string;
  name: string;
  kind: Kind;
  metric: Metric;
  status: 'draft' | 'running' | 'ended';
  holdout_pct: number;
  source_id: string | null;
  treatment_list_id: string | null;
  holdout_list_id: string | null;
  test_cities: string[];
  control_cities: string[];
  pre_days: number;
  started_at: Date | null;
  ended_at: Date | null;
  created_by_name: string | null;
  created_at: Date;
  updated_at: Date;
};

const cityKey = (city: string) => city.trim().toLowerCase();

@Injectable()
export class LiftService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  private canEdit(company: CompanyContext): boolean {
    return can(company, 'campaigns:edit') && can(company, 'segments:edit');
  }

  private view(row: TestRow, sources: Map<string, string>, canEdit: boolean) {
    return {
      id: row.id,
      brandId: row.brand_id,
      name: row.name,
      kind: row.kind,
      metric: row.metric,
      status: row.status,
      holdoutPct: row.holdout_pct,
      sourceId: row.source_id,
      sourceName: row.source_id ? (sources.get(row.source_id) ?? null) : null,
      treatmentListId: row.treatment_list_id,
      holdoutListId: row.holdout_list_id,
      testCities: row.test_cities,
      controlCities: row.control_cities,
      preDays: row.pre_days,
      startedAt: row.started_at?.toISOString() ?? null,
      endedAt: row.ended_at?.toISOString() ?? null,
      createdBy: row.created_by_name,
      createdAt: row.created_at.toISOString(),
      canEdit,
    };
  }

  private async names(client: pg.PoolClient, ids: (string | null)[]): Promise<Map<string, string>> {
    const wanted = ids.filter((id): id is string => id !== null);
    if (!wanted.length) return new Map();
    const { rows } = await client.query<{ id: string; name: string }>(`SELECT id, name FROM segments.segments WHERE id = ANY($1::uuid[])`, [wanted]);
    return new Map(rows.map((row) => [row.id, row.name]));
  }

  /** GET /v1/attribution/lift-tests: the tests of the brands the person may see, and what a new one can use. */
  async list(company: CompanyContext) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const rows = (await client.query<TestRow>(`SELECT * FROM attribution.lift_tests ORDER BY created_at DESC LIMIT 200`)).rows.filter((row) => mayUseBrand(company, row.brand_id));
      const sources = await this.names(client, rows.map((row) => row.source_id));
      const brands = (await client.query<{ id: string; name: string }>(`SELECT id, name FROM tenant.brands WHERE status = 'active' ORDER BY name`)).rows.filter((brand) => mayUseBrand(company, brand.id));
      const audiences = (
        await client.query<{ id: string; name: string; kind: string; brand_id: string | null; member_count: number }>(
          `SELECT id, name, kind, brand_id, member_count FROM segments.segments WHERE status = 'active' ORDER BY name LIMIT 500`,
        )
      ).rows.filter((row) => row.brand_id === null || mayUseBrand(company, row.brand_id));
      const cities = (
        await client.query<{ city: string; people: number }>(
          `SELECT min(btrim(city)) AS city, count(*)::int AS people FROM contacts.contacts
            WHERE status = 'active' AND erased_at IS NULL AND merged_into IS NULL AND city IS NOT NULL AND btrim(city) <> ''
            GROUP BY lower(btrim(city)) ORDER BY people DESC LIMIT 200`,
        )
      ).rows;
      const editable = this.canEdit(company);
      return {
        items: rows.map((row) => this.view(row, sources, editable)),
        canEdit: editable,
        options: { brands, audiences: audiences.map((row) => ({ id: row.id, name: row.name, kind: row.kind, brandId: row.brand_id, members: row.member_count })), cities },
      };
    });
  }

  private async load(client: pg.PoolClient, company: CompanyContext, id: string, lock = false): Promise<TestRow> {
    if (!isUuid(id)) throw ApiError.notFound();
    const row = (await client.query<TestRow>(`SELECT * FROM attribution.lift_tests WHERE id = $1 ${lock ? 'FOR UPDATE' : ''}`, [id])).rows[0];
    if (!row || !mayUseBrand(company, row.brand_id)) throw ApiError.notFound();
    return row;
  }

  /** Checks a test's fields (create, or change a draft). */
  private async input(client: pg.PoolClient, company: CompanyContext, body: unknown, before: TestRow | null) {
    const input = objectWithOnly(body, ['brandId', 'name', 'kind', 'metric', 'holdoutPct', 'sourceId', 'testCities', 'controlCities', 'preDays']);
    const problems: FieldProblem[] = [];
    const brandId = input.brandId ?? before?.brand_id;
    if (!isUuid(brandId) || !mayUseBrand(company, brandId) || !(await client.query(`SELECT 1 FROM tenant.brands WHERE id = $1 AND status = 'active'`, [brandId])).rowCount) problems.push({ field: 'brandId', code: 'invalid_choice' });
    const name = typeof input.name === 'string' ? input.name.trim() : before?.name;
    if (!name) problems.push({ field: 'name', code: 'field_required' });
    else if (name.length > 100) problems.push({ field: 'name', code: 'field_too_long' });
    const kind = (input.kind ?? before?.kind) as Kind;
    if (!KINDS.includes(kind)) problems.push({ field: 'kind', code: 'invalid_choice' });
    const metric = (input.metric ?? before?.metric ?? 'purchases') as Metric;
    if (!METRICS.includes(metric)) problems.push({ field: 'metric', code: 'invalid_choice' });
    const holdoutPct = input.holdoutPct ?? before?.holdout_pct ?? 10;
    if (!Number.isInteger(holdoutPct) || (holdoutPct as number) < 5 || (holdoutPct as number) > 50) problems.push({ field: 'holdoutPct', code: 'field_invalid' });
    const preDays = input.preDays ?? before?.pre_days ?? 28;
    if (!Number.isInteger(preDays) || (preDays as number) < 14 || (preDays as number) > 90) problems.push({ field: 'preDays', code: 'field_invalid' });
    let sourceId: string | null = null;
    let testCities: string[] = [];
    let controlCities: string[] = [];
    const cities = (value: unknown, field: string, fallback: string[]) => {
      if (value === undefined) return fallback;
      if (!Array.isArray(value) || value.length > 50 || !value.every((city) => typeof city === 'string' && city.trim().length >= 1 && city.trim().length <= 100)) {
        problems.push({ field, code: 'field_invalid' });
        return [];
      }
      return [...new Map((value as string[]).map((city) => [cityKey(city), city.trim()])).values()];
    };
    if (kind === 'audience') {
      const wanted = input.sourceId ?? before?.source_id;
      const found = isUuid(wanted) ? (await client.query<{ brand_id: string | null }>(`SELECT brand_id FROM segments.segments WHERE id = $1 AND status = 'active'`, [wanted])).rows[0] : undefined;
      if (!found || (found.brand_id !== null && (found.brand_id !== brandId || !mayUseBrand(company, found.brand_id)))) problems.push({ field: 'sourceId', code: 'invalid_choice' });
      else sourceId = wanted as string;
    } else if (kind === 'geo') {
      testCities = cities(input.testCities, 'testCities', before?.test_cities ?? []);
      controlCities = cities(input.controlCities, 'controlCities', before?.control_cities ?? []);
      if (!testCities.length && !problems.some((item) => item.field === 'testCities')) problems.push({ field: 'testCities', code: 'field_required' });
      if (!controlCities.length && !problems.some((item) => item.field === 'controlCities')) problems.push({ field: 'controlCities', code: 'field_required' });
      const overlap = testCities.some((city) => controlCities.some((other) => cityKey(other) === cityKey(city)));
      if (overlap) problems.push({ field: 'controlCities', code: 'lift_cities_overlap' });
    }
    if (problems.length) throw ApiError.invalidFields(problems);
    return { brandId: brandId as string, name: name!, kind, metric, holdoutPct: holdoutPct as number, preDays: preDays as number, sourceId, testCities, controlCities };
  }

  /** POST /v1/attribution/lift-tests (campaigns:edit and segments:edit): a draft. Audited. */
  async create(company: CompanyContext, body: unknown) {
    if (!this.canEdit(company)) throw ApiError.forbidden();
    return this.database.inTenant(company.tenantId, async (client) => {
      const value = await this.input(client, company, body, null);
      const row = (
        await client.query<TestRow>(
          `INSERT INTO attribution.lift_tests (brand_id, name, kind, metric, holdout_pct, source_id, test_cities, control_cities, pre_days, created_by, created_by_name)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING *`,
          [value.brandId, value.name, value.kind, value.metric, value.holdoutPct, value.sourceId, value.testCities, value.controlCities, value.preDays, company.userId, company.userName],
        )
      ).rows[0]!;
      await this.audit.record(client, { action: 'create', record: { type: 'lift_test', id: row.id, label: row.name }, after: value });
      return this.view(row, await this.names(client, [row.source_id]), true);
    });
  }

  /** PUT /v1/attribution/lift-tests/:id: only a draft changes (a running test's groups stay as they are). Audited. */
  async update(company: CompanyContext, id: string, body: unknown) {
    if (!this.canEdit(company)) throw ApiError.forbidden();
    return this.database.inTenant(company.tenantId, async (client) => {
      const before = await this.load(client, company, id, true);
      if (before.status !== 'draft') throw new ApiError(409, 'lift_not_draft');
      const value = await this.input(client, company, body, before);
      const row = (
        await client.query<TestRow>(
          `UPDATE attribution.lift_tests SET brand_id = $2, name = $3, kind = $4, metric = $5, holdout_pct = $6, source_id = $7, test_cities = $8, control_cities = $9, pre_days = $10, updated_at = now() WHERE id = $1 RETURNING *`,
          [id, value.brandId, value.name, value.kind, value.metric, value.holdoutPct, value.sourceId, value.testCities, value.controlCities, value.preDays],
        )
      ).rows[0]!;
      await this.audit.record(client, {
        action: 'update',
        record: { type: 'lift_test', id, label: row.name },
        before: { name: before.name, kind: before.kind, metric: before.metric, holdoutPct: before.holdout_pct, sourceId: before.source_id, testCities: before.test_cities, controlCities: before.control_cities, preDays: before.pre_days },
        after: value,
      });
      return this.view(row, await this.names(client, [row.source_id]), true);
    });
  }

  /**
   * POST /v1/attribution/lift-tests/:id/start: Draft → Running. An audience test splits the list or
   * segment now and writes the two lists. Audited.
   */
  async start(company: CompanyContext, id: string) {
    if (!this.canEdit(company)) throw ApiError.forbidden();
    return this.database.inTenant(company.tenantId, async (client) => {
      const test = await this.load(client, company, id, true);
      if (test.status !== 'draft') throw new ApiError(409, 'lift_not_draft');
      let treatmentListId: string | null = null;
      let holdoutListId: string | null = null;
      let split = { treatment: 0, holdout: 0 };
      if (test.kind === 'audience') {
        const source = (await client.query<{ kind: string; name: string }>(`SELECT kind, name FROM segments.segments WHERE id = $1 AND status = 'active'`, [test.source_id])).rows[0];
        if (!source) throw ApiError.invalidFields([{ field: 'sourceId', code: 'invalid_choice' }]);
        const members = (
          await client.query<{ id: string }>(
            `SELECT c.id FROM contacts.contacts c
              WHERE c.status = 'active' AND c.erased_at IS NULL AND c.merged_into IS NULL
                AND c.id IN (SELECT contact_id FROM segments.list_members WHERE list_id = $1 UNION SELECT contact_id FROM segments.memberships WHERE segment_id = $1)
              ORDER BY c.id`,
            [test.source_id],
          )
        ).rows.map((row) => row.id);
        if (!members.length) throw new ApiError(409, 'lift_no_members');
        const arms = members.map((contactId) => ({ contactId, arm: armOf(test.id, contactId, test.holdout_pct) }));
        const makeList = async (suffix: string, ids: string[]) => {
          const name = `${test.name} · ${suffix}`.slice(0, 120);
          const list = (
            await client.query<{ id: string }>(
              `INSERT INTO segments.segments (kind, name, description, brand_id, member_count, created_by, updated_by, refreshed_at) VALUES ('list', $1, $2, $3, $4, $5, $5, now()) RETURNING id`,
              [await this.freeName(client, name), `Lift test ${test.name} (${suffix})`.slice(0, 500), test.brand_id, ids.length, company.userId],
            )
          ).rows[0]!.id;
          if (ids.length) await client.query(`INSERT INTO segments.list_members (list_id, contact_id, added_by) SELECT $1, unnest($2::uuid[]), $3`, [list, ids, company.userId]);
          return list;
        };
        const treatment = arms.filter((item) => item.arm === 'treatment').map((item) => item.contactId);
        const holdout = arms.filter((item) => item.arm === 'holdout').map((item) => item.contactId);
        treatmentListId = await makeList('treatment', treatment);
        holdoutListId = await makeList('holdout', holdout);
        await client.query(`INSERT INTO attribution.lift_members (test_id, contact_id, arm) SELECT $1, (m->>'contactId')::uuid, m->>'arm' FROM jsonb_array_elements($2::jsonb) m`, [test.id, JSON.stringify(arms)]);
        split = { treatment: treatment.length, holdout: holdout.length };
      }
      const row = (
        await client.query<TestRow>(`UPDATE attribution.lift_tests SET status = 'running', started_at = now(), treatment_list_id = $2, holdout_list_id = $3, updated_at = now() WHERE id = $1 RETURNING *`, [id, treatmentListId, holdoutListId])
      ).rows[0]!;
      await this.audit.record(client, { action: 'update', record: { type: 'lift_test', id, label: row.name }, before: { status: 'draft' }, after: { status: 'running', ...split } });
      return this.view(row, await this.names(client, [row.source_id]), true);
    });
  }

  /** A list name not taken by an active list ("… (2)"). */
  private async freeName(client: pg.PoolClient, name: string): Promise<string> {
    for (let n = 1; n < 50; n++) {
      const candidate = n === 1 ? name : `${name.slice(0, 114)} (${n})`;
      if (!(await client.query(`SELECT 1 FROM segments.segments WHERE kind = 'list' AND status = 'active' AND lower(name) = lower($1)`, [candidate])).rowCount) return candidate;
    }
    return `${name.slice(0, 100)} ${Date.now()}`;
  }

  /** POST /v1/attribution/lift-tests/:id/end: Running → Ended. Audited. */
  async end(company: CompanyContext, id: string) {
    if (!this.canEdit(company)) throw ApiError.forbidden();
    return this.database.inTenant(company.tenantId, async (client) => {
      const test = await this.load(client, company, id, true);
      if (test.status !== 'running') throw new ApiError(409, 'lift_not_running');
      const row = (await client.query<TestRow>(`UPDATE attribution.lift_tests SET status = 'ended', ended_at = now(), updated_at = now() WHERE id = $1 RETURNING *`, [id])).rows[0]!;
      await this.audit.record(client, { action: 'update', record: { type: 'lift_test', id, label: row.name }, before: { status: 'running' }, after: { status: 'ended' } });
      return this.view(row, await this.names(client, [row.source_id]), true);
    });
  }

  /** DELETE /v1/attribution/lift-tests/:id: a draft or an ended test (its lists are kept). Audited. */
  async remove(company: CompanyContext, id: string) {
    if (!this.canEdit(company)) throw ApiError.forbidden();
    return this.database.inTenant(company.tenantId, async (client) => {
      const test = await this.load(client, company, id, true);
      if (test.status === 'running') throw new ApiError(409, 'lift_running');
      await client.query(`DELETE FROM attribution.lift_members WHERE test_id = $1`, [id]);
      await client.query(`DELETE FROM attribution.lift_tests WHERE id = $1`, [id]);
      await this.audit.record(client, { action: 'delete', record: { type: 'lift_test', id, label: test.name }, before: { name: test.name, kind: test.kind, status: test.status } });
      return { deleted: true };
    });
  }

  /** GET /v1/attribution/lift-tests/:id/results */
  async results(company: CompanyContext, id: string, now = new Date()) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const test = await this.load(client, company, id);
      const view = this.view(test, await this.names(client, [test.source_id]), this.canEdit(company));
      if (!test.started_at) return { test: view, status: 'not_started' as const };
      const from = test.started_at;
      const to = test.ended_at ?? now;
      const currency = (await client.query<{ currency: string; time_zone: string }>(`SELECT currency, time_zone FROM tenant.companies WHERE id = app.current_tenant_id()`)).rows[0]!;
      const moneyVisible = can(company, 'budget:view');
      if (test.kind === 'audience') {
        const outcome =
          test.metric === 'purchases'
            ? `SELECT m.arm, count(DISTINCT m.contact_id)::int AS people,
                      count(DISTINCT m.contact_id) FILTER (WHERE p.bought)::int AS converters, coalesce(sum(p.amount), 0)::float AS revenue
                 FROM attribution.lift_members m
                 -- Revenue net of refunds in the window (review fix), as the forecasts count it.
                 LEFT JOIN (SELECT contact_id, bool_or(type = 'purchase') AS bought, sum(CASE WHEN type = 'purchase' THEN amount ELSE -amount END) FILTER (WHERE currency = $4) AS amount
                              FROM contacts.events WHERE type IN ('purchase', 'purchase_refunded') AND occurred_at >= $2 AND occurred_at < $3 GROUP BY contact_id) p ON p.contact_id = m.contact_id
                WHERE m.test_id = $1 GROUP BY m.arm`
            : `SELECT m.arm, count(DISTINCT m.contact_id)::int AS people,
                      count(DISTINCT m.contact_id) FILTER (WHERE l.contact_id IS NOT NULL)::int AS converters, 0::float AS revenue
                 FROM attribution.lift_members m
                 LEFT JOIN (SELECT DISTINCT contact_id FROM pipeline.records WHERE kind = 'lead' AND brand_id = $5 AND created_at >= $2 AND created_at < $3) l ON l.contact_id = m.contact_id
                WHERE m.test_id = $1 GROUP BY m.arm`;
        const rows = (await client.query<{ arm: string; people: number; converters: number; revenue: number }>(outcome, test.metric === 'purchases' ? [id, from, to, currency.currency] : [id, from, to, currency.currency, test.brand_id])).rows;
        const group = (arm: string) => {
          const row = rows.find((item) => item.arm === arm);
          return { people: row?.people ?? 0, converters: row?.converters ?? 0, revenue: row?.revenue ?? 0 };
        };
        const lift = audienceLift(group('treatment'), group('holdout'));
        const hide = <T extends { revenue: number; revenuePerPerson: number }>(value: T) => (moneyVisible ? value : { ...value, revenue: null, revenuePerPerson: null });
        return { test: view, status: 'measured' as const, from: from.toISOString(), to: to.toISOString(), currency: currency.currency, moneyVisible, audience: { ...lift, treatment: hide(lift.treatment), holdout: hide(lift.holdout) } };
      }
      // Geo: day-level outcomes of the test and the control cities (company time zone), the pre-period then the test days.
      const tz = currency.time_zone.replace(/'/g, '');
      const preFrom = new Date(from.getTime() - test.pre_days * DAY_MS);
      const events =
        test.metric === 'purchases'
          ? `SELECT (e.occurred_at AT TIME ZONE '${tz}')::date::text AS day, lower(btrim(c.city)) AS city, count(*)::int AS n
               FROM contacts.events e JOIN contacts.contacts c ON c.id = e.contact_id
              WHERE e.type = 'purchase' AND e.occurred_at >= $1 AND e.occurred_at < $2 AND $3::uuid = ANY(c.brand_ids) AND lower(btrim(c.city)) = ANY($4::text[]) GROUP BY 1, 2`
          : `SELECT (r.created_at AT TIME ZONE '${tz}')::date::text AS day, lower(btrim(c.city)) AS city, count(*)::int AS n
               FROM pipeline.records r JOIN contacts.contacts c ON c.id = r.contact_id
              WHERE r.kind = 'lead' AND r.created_at >= $1 AND r.created_at < $2 AND r.brand_id = $3 AND lower(btrim(c.city)) = ANY($4::text[]) GROUP BY 1, 2`;
      const testKeys = test.test_cities.map(cityKey);
      const controlKeys = test.control_cities.map(cityKey);
      const rows = (await client.query<{ day: string; city: string; n: number }>(events, [preFrom, to, test.brand_id, [...testKeys, ...controlKeys]])).rows;
      const startDay = (await client.query<{ d: string }>(`SELECT ($1::timestamptz AT TIME ZONE '${tz}')::date::text AS d`, [from])).rows[0]!.d;
      const endDay = (await client.query<{ d: string }>(`SELECT ($1::timestamptz AT TIME ZONE '${tz}')::date::text AS d`, [to])).rows[0]!.d;
      const preStart = new Date(new Date(`${startDay}T00:00:00Z`).getTime() - test.pre_days * DAY_MS).toISOString().slice(0, 10);
      const days = (fromDay: string, toDay: string) => {
        const out: string[] = [];
        for (let at = new Date(`${fromDay}T00:00:00Z`).getTime(); at < new Date(`${toDay}T00:00:00Z`).getTime(); at += DAY_MS) out.push(new Date(at).toISOString().slice(0, 10));
        return out;
      };
      const count = (day: string, keys: string[]) => rows.filter((row) => row.day === day && keys.includes(row.city)).reduce((sum, row) => sum + row.n, 0);
      const series = (list: string[]) => list.map((day) => ({ test: count(day, testKeys), control: count(day, controlKeys) }));
      // Only whole days of the test count (today is not over yet unless the test has ended).
      const during = days(startDay, test.ended_at ? new Date(new Date(`${endDay}T00:00:00Z`).getTime() + DAY_MS).toISOString().slice(0, 10) : endDay);
      const lift = geoLift({ pre: series(days(preStart, startDay)), during: series(during) });
      return { test: view, status: 'measured' as const, from: from.toISOString(), to: to.toISOString(), currency: currency.currency, moneyVisible, geo: { ...lift, preDays: test.pre_days, testDays: during.length } };
    });
  }
}
