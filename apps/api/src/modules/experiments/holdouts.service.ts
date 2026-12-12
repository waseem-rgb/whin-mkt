// M27-05: always-on holdout groups (WD-387) — the settings (one company-wide, one per brand; company:edit
// to change, audited) and the results per holdout and period. The Compliance guard holds the people out
// of marketing messages (compliance-guard.service.ts, holdoutBlocks); nothing is stored per person.
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { AuditService } from '../audit/audit.service.js';
import { can, type CompanyContext, mayUseBrand } from '../identity/session-context.js';
import { HOLDOUT_PERIODS_SHOWN, HOLDOUT_SHARE, readHoldout, readHoldoutInput } from './holdout-rules.js';

type HoldoutRow = { id: string; brand_id: string | null; enabled: boolean; share: number; updated_by_name: string | null; updated_at: Date };
type PeriodRow = { id: string; holdout_id: string; share: number; started_at: Date; ended_at: Date | null };
type Brand = { id: string; name: string };

const HOLDOUT_COLUMNS = 'id, brand_id, enabled, share::float8 AS share, updated_by_name, updated_at';
const PERIOD_COLUMNS = 'id, holdout_id, share::float8 AS share, started_at, ended_at';

@Injectable()
export class HoldoutsService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  /** The brands this person sees (a brand-limited person: only theirs). */
  private async brands(client: pg.PoolClient, company: CompanyContext): Promise<Brand[]> {
    const { rows } = await client.query<Brand>(`SELECT id, name FROM tenant.brands WHERE status = 'active' ORDER BY lower(name)`);
    return rows.filter((brand) => mayUseBrand(company, brand.id));
  }

  /**
   * GET /v1/experiments/holdouts: the company-wide holdout (people who see every brand only) and one
   * per brand, each with its share, whether it is on, since when, and its periods' results.
   */
  async list(company: CompanyContext, now = new Date()) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const brands = await this.brands(client, company);
      const holdouts = (await client.query<HoldoutRow>(`SELECT ${HOLDOUT_COLUMNS} FROM experiments.holdouts`)).rows;
      const periods = (await client.query<PeriodRow>(`SELECT ${PERIOD_COLUMNS} FROM experiments.holdout_periods ORDER BY started_at DESC, id`)).rows;
      const currency = (await client.query<{ currency: string }>(`SELECT currency FROM tenant.companies WHERE id = current_setting('app.tenant_id')::uuid`)).rows[0]!.currency;
      const scopes: { brand: Brand | null }[] = [...(company.brandIds === null ? [{ brand: null }] : []), ...brands.map((brand) => ({ brand }))];
      const items = [];
      for (const { brand } of scopes) {
        const row = holdouts.find((h) => h.brand_id === (brand?.id ?? null)) ?? null;
        const all = row ? periods.filter((p) => p.holdout_id === row.id) : [];
        // Fix round 1: the newest HOLDOUT_PERIODS_SHOWN periods only, all read in one pass (each
        // person hashed once per holdout, not once per period).
        const own = all.slice(0, HOLDOUT_PERIODS_SHOWN);
        const readings = row && own.length ? await this.readings(client, row, own, currency, now) : new Map<string, ReturnType<typeof readHoldout>>();
        const results = own.map((period) => ({ id: period.id, share: period.share, startedAt: period.started_at.toISOString(), endedAt: period.ended_at?.toISOString() ?? null, ...readings.get(period.id)! }));
        items.push({
          scope: brand ? ('brand' as const) : ('company' as const),
          brandId: brand?.id ?? null,
          brandName: brand?.name ?? null,
          enabled: row?.enabled ?? false,
          share: row?.share ?? HOLDOUT_SHARE.default,
          since: row?.enabled ? (all.find((p) => p.ended_at === null)?.started_at.toISOString() ?? null) : null,
          updatedBy: row?.updated_by_name ?? null,
          updatedAt: row?.updated_at.toISOString() ?? null,
          periods: results,
          olderPeriods: all.length - own.length,
        });
      }
      return { items, currency, can: { edit: can(company, 'company:edit') }, limits: HOLDOUT_SHARE };
    });
  }

  /**
   * The periods' figures, worked out now: the people of the scope (active, not erased; a brand's people
   * for a brand holdout; created before the period ended) split by each period's share, and their
   * purchases within each period. One query: each person's bucket is computed once for all periods.
   */
  private async readings(client: pg.PoolClient, holdout: HoldoutRow, periods: PeriodRow[], currency: string, now: Date) {
    const { rows } = await client.query<{ period_id: string; held: boolean; people: number; buyers: number; revenue: string }>(
      `WITH periods AS (
         SELECT * FROM unnest($3::uuid[], $4::numeric[], $5::timestamptz[], $6::timestamptz[]) AS p(id, share, started_at, ended_at)
       ), people AS (
         SELECT c.id, c.created_at, experiments.bucket_of('holdout:' || $1::text, c.id::text) AS bucket
           FROM contacts.contacts c
          WHERE c.status = 'active' AND c.erased_at IS NULL AND c.merged_into IS NULL AND c.created_at < (SELECT max(ended_at) FROM periods)
            AND ($2::uuid IS NULL OR $2::uuid = ANY(c.brand_ids))
       ), buys AS (
         SELECT p.id AS period_id, e.contact_id, coalesce(sum(e.amount) FILTER (WHERE e.currency = $7), 0) AS revenue
           FROM contacts.events e JOIN periods p ON e.occurred_at >= p.started_at AND e.occurred_at < p.ended_at
          WHERE e.type = 'purchase' AND e.occurred_at >= (SELECT min(started_at) FROM periods) AND e.occurred_at < (SELECT max(ended_at) FROM periods)
          GROUP BY p.id, e.contact_id
       )
       SELECT p.id AS period_id, pe.bucket < round(p.share * 100) AS held, count(*)::int AS people, count(b.contact_id)::int AS buyers, coalesce(sum(b.revenue), 0)::text AS revenue
         FROM periods p JOIN people pe ON pe.created_at < p.ended_at
         LEFT JOIN buys b ON b.period_id = p.id AND b.contact_id = pe.id
        GROUP BY p.id, held`,
      [holdout.id, holdout.brand_id, periods.map((p) => p.id), periods.map((p) => p.share), periods.map((p) => p.started_at), periods.map((p) => p.ended_at ?? now), currency],
    );
    const out = new Map<string, ReturnType<typeof readHoldout>>();
    for (const period of periods) {
      const group = (held: boolean) => {
        const row = rows.find((r) => r.period_id === period.id && r.held === held);
        return { people: row?.people ?? 0, buyers: row?.buyers ?? 0, revenue: Number(row?.revenue ?? 0) };
      };
      out.set(period.id, readHoldout(group(true), group(false)));
    }
    return out;
  }

  /**
   * PUT /v1/experiments/holdouts/company and …/brands/:brandId (company:edit): on or off and the share
   * (1–20 %). Switching on, or changing the share while on, starts a new period; switching off ends it.
   */
  async set(company: CompanyContext, brandId: string | null, body: unknown, now = new Date()) {
    if (!can(company, 'company:edit')) throw ApiError.forbidden();
    const problems: FieldProblem[] = [];
    const input = readHoldoutInput(body, problems);
    if (problems.length) throw ApiError.invalidFields(problems);
    if (brandId !== null && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(brandId)) throw ApiError.notFound();
    if (brandId === null ? company.brandIds !== null : !mayUseBrand(company, brandId)) throw ApiError.notFound();
    await this.database.inTenant(company.tenantId, async (client) => {
      let label = 'Company-wide holdout';
      if (brandId) {
        const brand = (await client.query<Brand>(`SELECT id, name FROM tenant.brands WHERE id = $1 AND status = 'active'`, [brandId])).rows[0];
        if (!brand) throw ApiError.notFound();
        label = `Holdout: ${brand.name}`;
      }
      const before = (await client.query<HoldoutRow>(`SELECT ${HOLDOUT_COLUMNS} FROM experiments.holdouts WHERE brand_id IS NOT DISTINCT FROM $1 FOR UPDATE`, [brandId])).rows[0] ?? null;
      const enabled = input.enabled ?? before?.enabled ?? false;
      const share = input.share ?? before?.share ?? HOLDOUT_SHARE.default;
      const row = before
        ? (await client.query<HoldoutRow>(`UPDATE experiments.holdouts SET enabled = $2, share = $3, updated_by_name = $4, updated_at = now() WHERE id = $1 RETURNING ${HOLDOUT_COLUMNS}`, [before.id, enabled, share, company.userName])).rows[0]!
        : (await client.query<HoldoutRow>(`INSERT INTO experiments.holdouts (brand_id, enabled, share, updated_by_name) VALUES ($1, $2, $3, $4) RETURNING ${HOLDOUT_COLUMNS}`, [brandId, enabled, share, company.userName])).rows[0]!;
      const wasOn = before?.enabled ?? false;
      const changed = wasOn !== enabled || (enabled && before !== null && before.share !== share);
      if (wasOn && changed) await client.query(`UPDATE experiments.holdout_periods SET ended_at = $2 WHERE holdout_id = $1 AND ended_at IS NULL`, [row.id, now]);
      if (enabled && changed) await client.query(`INSERT INTO experiments.holdout_periods (holdout_id, share, started_at) VALUES ($1, $2, $3)`, [row.id, share, now]);
      await this.audit.record(client, {
        action: before ? 'update' : 'create',
        record: { type: 'holdout', id: row.id, label },
        ...(before ? { before: { enabled: before.enabled, share: before.share } } : {}),
        after: { enabled: row.enabled, share: row.share, ...(changed && enabled ? { newPeriod: true } : {}) },
      });
    });
    return this.list(company, now);
  }
}
