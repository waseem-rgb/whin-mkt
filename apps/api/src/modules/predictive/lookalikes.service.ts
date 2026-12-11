// M24-03 Lookalike audiences (WD-275): the people most like a seed — the top 10% or 20% of
// customers by lifetime value, or the members of a list or segment — saved as a static list.
// Seed and candidates are only people with profiling consent (active, not erased or merged), and
// within the brands the person making it can see. Similarity uses the M17 behaviour features only
// (lookalike-rules.ts). A quarter of the seed is held out to show how well the method finds them.
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { AuditService } from '../audit/audit.service.js';
import { ScoresService } from '../autopilot/scores.service.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { can, type CompanyContext } from '../identity/session-context.js';
import { SegmentsService } from '../segments/segments.service.js';
import { type LookalikeMetrics, lookalike, MAX_SIZE, MIN_SEED, type Ranked } from './lookalike-rules.js';
import { USABLE } from './predictive.service.js';

/** The most candidates one lookalike ranks (the most recently changed usable people). */
export const MAX_CANDIDATES = 50_000;
/** The most seed people read from a list or segment. */
export const MAX_SEED = 10_000;
const WRITE_BATCH = 1000;

type Seed = { kind: 'top_clv'; share: 0.1 | 0.2 } | { kind: 'list' | 'segment'; id: string };
type LookalikeRow = { id: string; list_id: string; name: string; list_status: string; seed_kind: Seed['kind']; seed_share: string | null; seed_id: string | null; seed_name: string | null; size: number; metrics: LookalikeMetrics; refreshed_at: Date; created_at: Date; members: number };

const SELECT = `SELECT l.id, l.list_id, s.name, s.status AS list_status, l.seed_kind, l.seed_share::text, l.seed_id, sd.name AS seed_name, l.size, l.metrics, l.refreshed_at, l.created_at,
                       (SELECT count(*)::int FROM predict.lookalike_members m WHERE m.lookalike_id = l.id) AS members
                  FROM predict.lookalikes l JOIN segments.segments s ON s.id = l.list_id LEFT JOIN segments.segments sd ON sd.id = l.seed_id`;

@Injectable()
export class LookalikesService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ScoresService) private readonly scores: ScoresService,
    @Inject(SegmentsService) private readonly segments: SegmentsService,
  ) {}

  private view(row: LookalikeRow) {
    const seed = row.seed_kind === 'top_clv' ? { kind: row.seed_kind, share: Number(row.seed_share) } : { kind: row.seed_kind, id: row.seed_id, name: row.seed_name };
    return { id: row.id, listId: row.list_id, name: row.name, seed, size: row.size, members: row.members, metrics: row.metrics, refreshedAt: row.refreshed_at.toISOString(), createdAt: row.created_at.toISOString() };
  }

  /** Both permissions are needed for anything here: scores:view (the controller) and segments:edit. */
  private allowed(company: CompanyContext): void {
    if (!can(company, 'scores:view') || !can(company, 'segments:edit')) throw ApiError.forbidden();
  }

  private checkBody(body: unknown): { name: string; seed: Seed; size: number } {
    const input = objectWithOnly(body, ['name', 'seed', 'size']);
    const problems: FieldProblem[] = [];
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    if (!name) problems.push({ field: 'name', code: 'field_required' });
    else if (name.length > 200) problems.push({ field: 'name', code: 'field_too_long' });
    const size = input.size;
    if (typeof size !== 'number' || !Number.isInteger(size) || size < 1 || size > MAX_SIZE) problems.push({ field: 'size', code: 'field_invalid' });
    let seed: Seed | null = null;
    const raw = input.seed && typeof input.seed === 'object' && !Array.isArray(input.seed) ? (input.seed as Record<string, unknown>) : null;
    if (raw?.kind === 'top_clv' && (raw.share === 0.1 || raw.share === 0.2) && Object.keys(raw).every((key) => key === 'kind' || key === 'share')) seed = { kind: 'top_clv', share: raw.share };
    else if ((raw?.kind === 'list' || raw?.kind === 'segment') && isUuid(raw.id) && Object.keys(raw).every((key) => key === 'kind' || key === 'id')) seed = { kind: raw.kind, id: raw.id as string };
    if (!seed) problems.push({ field: 'seed', code: 'invalid_choice' });
    if (problems.length) throw ApiError.invalidFields(problems);
    return { name, seed: seed!, size: size as number };
  }

  /** The seed's people (usable, visible), the candidates and the ranked audience. */
  private async build(company: CompanyContext, seed: Seed, size: number): Promise<{ audience: Ranked[]; metrics: LookalikeMetrics }> {
    let listed: string[] | null = null;
    if (seed.kind !== 'top_clv') {
      const exists = await this.database.inTenant(company.tenantId, async (client) => {
        const { rows } = await client.query<{ status: string }>(
          `SELECT status FROM segments.segments s WHERE id = $1 AND kind = $2 AND ($3::uuid[] IS NULL OR s.brand_id IS NULL OR s.brand_id = ANY($3::uuid[]))`,
          [seed.id, seed.kind, company.brandIds],
        );
        return rows[0]?.status ?? null;
      });
      if (exists === null) throw ApiError.invalidFields([{ field: 'seed', code: 'invalid_choice' }]);
      if (exists !== 'active') throw new ApiError(409, 'lookalike_seed_gone');
      listed = await this.segments.members(company.tenantId, seed.id, { marketableFor: [], limit: MAX_SEED });
    }
    return this.database.inTenant(company.tenantId, async (client) => {
      const scope = `($1::uuid[] IS NULL OR c.brand_ids && $1::uuid[])`;
      let seedIds: string[];
      if (seed.kind === 'top_clv') {
        const fitted = await client.query(`SELECT 1 FROM predict.value_models WHERE kind = 'clv' AND status = 'active' AND outcome = 'fitted'`);
        if (!fitted.rowCount) throw new ApiError(409, 'lookalike_needs_clv');
        const { rows } = await client.query<{ id: string }>(
          `WITH valued AS (SELECT c.id, v.spend_12m FROM predict.customer_values v JOIN contacts.contacts c ON c.id = v.contact_id WHERE v.spend_12m IS NOT NULL AND ${USABLE} AND ${scope})
           SELECT id FROM valued ORDER BY spend_12m DESC, id LIMIT ceil($2::numeric * (SELECT count(*) FROM valued))::int`,
          [company.brandIds, seed.share],
        );
        seedIds = rows.map((row) => row.id);
      } else {
        const { rows } = await client.query<{ id: string }>(`SELECT c.id FROM contacts.contacts c WHERE c.id = ANY($2::uuid[]) AND ${USABLE} AND ${scope}`, [company.brandIds, listed]);
        seedIds = rows.map((row) => row.id);
      }
      if (seedIds.length < MIN_SEED) throw new ApiError(422, 'lookalike_seed_too_small', [], {}, { have: seedIds.length, need: MIN_SEED });
      const { rows: candidates } = await client.query<{ id: string }>(
        `SELECT c.id FROM contacts.contacts c WHERE ${USABLE} AND ${scope} AND NOT (c.id = ANY($2::uuid[])) ORDER BY c.updated_at DESC, c.id LIMIT ${MAX_CANDIDATES}`,
        [company.brandIds, seedIds],
      );
      if (!candidates.length) throw new ApiError(422, 'lookalike_no_candidates');
      const now = new Date();
      const all = [...seedIds, ...candidates.map((row) => row.id)];
      const values = await this.scores.features(client, all.map((id) => ({ key: id, contactId: id, asOf: now })));
      const as = (id: string) => ({ id, values: values.get(id)! });
      return lookalike(seedIds.map(as), candidates.map((row) => as(row.id)), size);
    });
  }

  /** Replaces the members of the lookalike and its list. */
  private async save(client: pg.PoolClient, lookalikeId: string, listId: string, userId: string, audience: Ranked[]): Promise<void> {
    await client.query('DELETE FROM predict.lookalike_members WHERE lookalike_id = $1', [lookalikeId]);
    await client.query('DELETE FROM segments.list_members WHERE list_id = $1', [listId]);
    for (let index = 0; index < audience.length; index += WRITE_BATCH) {
      const chunk = audience.slice(index, index + WRITE_BATCH);
      await client.query(
        `INSERT INTO predict.lookalike_members (lookalike_id, contact_id, rank, similarity, reasons)
         SELECT $1, u.id, u.rank, u.similarity, u.reasons::jsonb FROM unnest($2::uuid[], $3::int[], $4::numeric[], $5::text[]) AS u(id, rank, similarity, reasons)`,
        [lookalikeId, chunk.map((row) => row.id), chunk.map((_, offset) => index + offset + 1), chunk.map((row) => row.similarity), chunk.map((row) => JSON.stringify(row.reasons))],
      );
      await client.query(`INSERT INTO segments.list_members (list_id, contact_id, added_by) SELECT $1, u.id, $3 FROM unnest($2::uuid[]) AS u(id) ON CONFLICT DO NOTHING`, [listId, chunk.map((row) => row.id), userId]);
    }
  }

  private async row(client: pg.PoolClient, id: string, lock = false): Promise<LookalikeRow> {
    if (!isUuid(id)) throw ApiError.notFound();
    const { rows } = await client.query<LookalikeRow>(`${SELECT} WHERE l.id = $1${lock ? ' FOR UPDATE OF l' : ''}`, [id]);
    if (!rows[0] || rows[0].list_status !== 'active') throw ApiError.notFound();
    return rows[0];
  }

  /** GET /v1/predictions/lookalikes */
  async list(company: CompanyContext) {
    this.allowed(company);
    return this.database.inTenant(company.tenantId, async (client) => {
      const { rows } = await client.query<LookalikeRow>(`${SELECT} WHERE s.status = 'active' ORDER BY l.created_at DESC`);
      return { items: rows.map((row) => this.view(row)), limits: { minSeed: MIN_SEED, maxSize: MAX_SIZE } };
    });
  }

  /**
   * GET /v1/predictions/lookalikes/:id — with the first 50 members and why (names need contacts:view).
   * Only people who are still usable (profiling consent, active) are shown; the daily run removes the others.
   */
  async get(company: CompanyContext, id: string) {
    this.allowed(company);
    return this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, id);
      const seeContacts = can(company, 'contacts:view');
      const { rows } = await client.query<{ contact_id: string; display_name: string | null; rank: number; similarity: string; reasons: Ranked['reasons'] }>(
        `SELECT m.contact_id, c.display_name, m.rank, m.similarity::text, m.reasons FROM predict.lookalike_members m JOIN contacts.contacts c ON c.id = m.contact_id
          WHERE m.lookalike_id = $1 AND ${USABLE} AND ($2::uuid[] IS NULL OR c.brand_ids && $2::uuid[]) ORDER BY m.rank LIMIT 50`,
        [id, company.brandIds],
      );
      return { ...this.view(row), top: seeContacts ? rows.map((member) => ({ id: member.contact_id, name: member.display_name, rank: member.rank, similarity: Number(member.similarity), reasons: member.reasons })) : null };
    });
  }

  /** POST /v1/predictions/lookalikes { name, seed, size } */
  async create(company: CompanyContext, body: unknown) {
    this.allowed(company);
    const input = this.checkBody(body);
    const built = await this.build(company, input.seed, input.size);
    const list = await this.segments.create(company, 'list', { name: input.name, description: 'Lookalike audience' });
    try {
      const id = await this.database.inTenant(company.tenantId, async (client) => {
        const { rows } = await client.query<{ id: string }>(
          `INSERT INTO predict.lookalikes (list_id, seed_kind, seed_share, seed_id, size, metrics, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
          [list.id, input.seed.kind, input.seed.kind === 'top_clv' ? input.seed.share : null, input.seed.kind === 'top_clv' ? null : input.seed.id, input.size, JSON.stringify(built.metrics), company.userId],
        );
        const created = rows[0]!.id;
        await this.save(client, created, list.id, company.userId, built.audience);
        await this.audit.record(client, {
          action: 'update',
          record: { type: 'contact_list', id: list.id, label: input.name },
          after: { lookalike: 'created', seed: JSON.stringify(input.seed), size: input.size, members: built.audience.length, lift: built.metrics.lift },
        });
        return created;
      });
      this.segments.kick();
      return this.get(company, id);
    } catch (error) {
      await this.segments.setStatus(company, 'list', list.id, { status: 'archived' }).catch(() => undefined);
      throw error;
    }
  }

  /** POST /v1/predictions/lookalikes/:id/refresh — ranks again from the seed as it is now. */
  async refresh(company: CompanyContext, id: string) {
    this.allowed(company);
    const current = await this.database.inTenant(company.tenantId, (client) => this.row(client, id));
    const seed: Seed = current.seed_kind === 'top_clv' ? { kind: 'top_clv', share: Number(current.seed_share) as 0.1 | 0.2 } : { kind: current.seed_kind, id: current.seed_id! };
    const built = await this.build(company, seed, current.size);
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, id, true);
      await this.save(client, id, row.list_id, company.userId, built.audience);
      await client.query('UPDATE predict.lookalikes SET metrics = $2, refreshed_at = now() WHERE id = $1', [id, JSON.stringify(built.metrics)]);
      await this.audit.record(client, {
        action: 'update',
        record: { type: 'contact_list', id: row.list_id, label: row.name },
        after: { lookalike: 'refreshed', membersBefore: row.members, members: built.audience.length, liftBefore: row.metrics.lift, lift: built.metrics.lift },
      });
    });
    this.segments.kick();
    return this.get(company, id);
  }

  /** DELETE /v1/predictions/lookalikes/:id — archives its list and forgets the ranking. */
  async remove(company: CompanyContext, id: string): Promise<void> {
    this.allowed(company);
    const row = await this.database.inTenant(company.tenantId, (client) => this.row(client, id));
    await this.segments.setStatus(company, 'list', row.list_id, { status: 'archived' });
    await this.database.inTenant(company.tenantId, async (client) => {
      await client.query('DELETE FROM predict.lookalikes WHERE id = $1', [id]);
      await this.audit.record(client, { action: 'delete', record: { type: 'contact_list', id: row.list_id, label: row.name }, before: { lookalike: 'deleted', members: row.members } });
    });
  }
}
