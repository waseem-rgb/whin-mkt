// M27-05: always-on holdout groups (WD-387) — the settings (one company-wide, one per brand; company:edit
// to change, audited) and the results per holdout and period. The Compliance guard holds the people out
// of marketing messages (compliance-guard.service.ts, holdoutBlocks); nothing is stored per person.
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { AuditService } from '../audit/audit.service.js';
import { can, type CompanyContext, mayUseBrand } from '../identity/session-context.js';
import { HOLDOUT_SHARE, readHoldout, readHoldoutInput } from './holdout-rules.js';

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
      const periods = (await client.query<PeriodRow>(`SELECT ${PERIOD_COLUMNS} FROM experiments.holdout_periods ORDER BY started_at DESC`)).rows;
      const currency = (await client.query<{ currency: string }>(`SELECT currency FROM tenant.companies WHERE id = current_setting('app.tenant_id')::uuid`)).rows[0]!.currency;
      const scopes: { brand: Brand | null }[] = [...(company.brandIds === null ? [{ brand: null }] : []), ...brands.map((brand) => ({ brand }))];
      const items = [];
      for (const { brand } of scopes) {
        const row = holdouts.find((h) => h.brand_id === (brand?.id ?? null)) ?? null;
        const own = row ? periods.filter((p) => p.holdout_id === row.id) : [];
        const results = [];
        for (const period of own) results.push({ id: period.id, share: period.share, startedAt: period.started_at.toISOString(), endedAt: period.ended_at?.toISOString() ?? null, ...(await this.reading(client, row!, period, currency, now)) });
        items.push({
          scope: brand ? ('brand' as const) : ('company' as const),
          brandId: brand?.id ?? null,
          brandName: brand?.name ?? null,
          enabled: row?.enabled ?? false,
          share: row?.share ?? HOLDOUT_SHARE.default,
          since: row?.enabled ? (own.find((p) => p.ended_at === null)?.started_at.toISOString() ?? null) : null,
          updatedBy: row?.updated_by_name ?? null,
          updatedAt: row?.updated_at.toISOString() ?? null,
          periods: results,
        });
      }
      return { items, currency, can: { edit: can(company, 'company:edit') }, limits: HOLDOUT_SHARE };
    });
  }

  /**
   * A period's figures, worked out now: the people of the scope (active, not erased; a brand's people
   * for a brand holdout) split by the period's share, and their purchases within the period.
   */
  private async reading(client: pg.PoolClient, holdout: HoldoutRow, period: PeriodRow, currency: string, now: Date) {
    const end = period.ended_at ?? now;
    const { rows } = await client.query<{ held: boolean; people: number; buyers: number; revenue: string }>(
      `WITH people AS (
         SELECT c.id, experiments.bucket_of('holdout:' || $1::text, c.id::text) < round($2::numeric * 100) AS held
           FROM contacts.contacts c
          WHERE c.status = 'active' AND c.erased_at IS NULL AND c.merged_into IS NULL AND c.created_at < $4
            AND ($5::uuid IS NULL OR $5::uuid = ANY(c.brand_ids))
       ), buys AS (
         SELECT e.contact_id, coalesce(sum(e.amount) FILTER (WHERE e.currency = $6), 0) AS revenue
           FROM contacts.events e
          WHERE e.type = 'purchase' AND e.occurred_at >= $3 AND e.occurred_at < $4
          GROUP BY e.contact_id
       )
       SELECT p.held, count(*)::int AS people, count(b.contact_id)::int AS buyers, coalesce(sum(b.revenue), 0)::text AS revenue
         FROM people p LEFT JOIN buys b ON b.contact_id = p.id
        GROUP BY p.held`,
      [holdout.id, period.share, period.started_at, end, holdout.brand_id, currency],
    );
    const group = (held: boolean) => {
      const row = rows.find((r) => r.held === held);
      return { people: row?.people ?? 0, buyers: row?.buyers ?? 0, revenue: Number(row?.revenue ?? 0) };
    };
    return readHoldout(group(true), group(false));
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
