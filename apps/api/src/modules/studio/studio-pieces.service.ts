// M23-01: studio pieces — list, read, save as a new version (checks run again), Mark ready (refused
// while a blocking problem remains), archive and restore, and the AI chip of an AI draft (Accept
// keeps it, Dismiss archives it). Agency members work on their brands only. Everything is audited.
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { AuditService } from '../audit/audit.service.js';
import { BrandVoiceService } from '../ai/brand-voice.service.js';
import type { CheckOptions } from '../ai/content-checks.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { can, type CompanyContext, mayUseBrand } from '../identity/session-context.js';
import { factChecks, readFacts } from './product-facts.js';
import { checkPieceA11y } from './studio-a11y.js';
import { checkPiece, type PieceChecks, bannedFor } from './studio-checks.js';
import { BRIEF_KINDS, CALLS_TO_ACTION, LIMITS, type PieceBody, type PieceKind, PIECE_KINDS, textsOf } from './studio-kinds.js';
import { CONTENT_LANGUAGES, type ContentLanguage, directionOf } from './studio-languages.js';

export type PieceStatus = 'draft' | 'ready' | 'archived';
export type AiMarker = { agent: 'content'; runId: string | null; confidence: string; reasons: string[]; brief: Record<string, string>; review: 'proposed' | 'accepted' | 'dismissed'; inspiredBy?: unknown[] };

export type PieceRow = {
  id: string;
  brand_id: string;
  brand_name: string;
  kind: PieceKind;
  language: ContentLanguage;
  name: string;
  status: PieceStatus;
  version: number;
  body: PieceBody;
  checks: PieceChecks;
  ai: AiMarker | null;
  source: Record<string, unknown> | null;
  created_by_name: string;
  created_at: Date;
  updated_by_name: string;
  updated_at: Date;
};

const SELECT = `SELECT p.id, p.brand_id, b.name AS brand_name, p.kind, p.language, p.name, p.status, p.version, p.body, p.checks, p.ai, p.source,
  p.created_by_name, p.created_at, p.updated_by_name, p.updated_at FROM studio.pieces p JOIN tenant.brands b ON b.id = p.brand_id`;

/** Brand-checks options for a piece (the brand's voice in the piece's language, the company's country). */
export type OptionsFor = (company: CompanyContext, brandId: string, language: ContentLanguage) => Promise<CheckOptions>;

@Injectable()
export class StudioPiecesService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(BrandVoiceService) private readonly voices: BrandVoiceService,
  ) {}

  /** The brand checks of a brand in a language (the company's country pack for prices). */
  async checkOptions(company: CompanyContext, brandId: string, language: ContentLanguage): Promise<CheckOptions> {
    const { voice } = await this.voices.effective(company, brandId);
    const country = await this.database.inTenant(company.tenantId, async (client) => (await client.query<{ country: string }>('SELECT country FROM tenant.companies')).rows[0]?.country ?? 'IN');
    // Banned words in every language apply; the pack's price words come with the country.
    const base = this.voices.checkOptions(voice, { language: language as 'en', country: ['IN', 'AE'].includes(country) ? country : 'IN', channel: 'ads', category: 'promotional' });
    return { ...base, banned: bannedFor(voice.banned, language) };
  }

  async find(client: pg.PoolClient, company: CompanyContext, id: string, lock = false): Promise<PieceRow> {
    if (!isUuid(id)) throw ApiError.notFound();
    const { rows } = await client.query<PieceRow>(`${SELECT} WHERE p.id = $1${lock ? ' FOR UPDATE OF p' : ''}`, [id]);
    const row = rows[0];
    if (!row || !mayUseBrand(company, row.brand_id)) throw ApiError.notFound();
    return row;
  }

  out(row: PieceRow, company: CompanyContext) {
    const editable = can(company, 'content:edit') && row.status !== 'archived';
    return {
      id: row.id,
      brandId: row.brand_id,
      brandName: row.brand_name,
      kind: row.kind,
      language: row.language,
      direction: directionOf(row.language),
      name: row.name,
      status: row.status,
      version: row.version,
      body: row.body,
      checks: row.checks,
      // M23-10: readability, capitals, emoji and link text, checked on every read.
      a11y: checkPieceA11y(row.kind, row.language as ContentLanguage, textsOf(row.kind, row.body), row.kind === 'landing_page' ? [String((row.body as { ctaLabel?: string }).ctaLabel ?? '')] : []),
      ai: row.ai,
      source: row.source,
      createdBy: row.created_by_name,
      createdAt: row.created_at.toISOString(),
      updatedBy: row.updated_by_name,
      updatedAt: row.updated_at.toISOString(),
      can: { edit: editable, ready: editable && row.status === 'draft', archive: can(company, 'content:edit') && row.status !== 'archived', restore: can(company, 'content:edit') && row.status === 'archived', decideAi: editable && row.ai?.review === 'proposed' },
    };
  }

  /** GET /v1/studio: what the Studio needs to start (brands, kinds, languages, limits, permissions). */
  overview(company: CompanyContext) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const brands = await client.query<{ id: string; name: string; default_language: string }>(`SELECT id, name, default_language FROM tenant.brands WHERE status = 'active' ORDER BY lower(name)`);
      return {
        brands: brands.rows.filter((brand) => mayUseBrand(company, brand.id)).map((brand) => ({ id: brand.id, name: brand.name, defaultLanguage: brand.default_language })),
        kinds: BRIEF_KINDS,
        languages: CONTENT_LANGUAGES,
        callsToAction: CALLS_TO_ACTION,
        limits: LIMITS,
        can: { view: true, write: can(company, 'content:edit') && can(company, 'agents:use'), edit: can(company, 'content:edit') },
      };
    });
  }

  /** GET /v1/studio/pieces?status=&kind=&brand=&language=&q=: newest first, at most 300. */
  list(company: CompanyContext, query: Record<string, unknown>) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const where: string[] = [];
      const params: unknown[] = [];
      const add = (sql: string, value: unknown) => {
        params.push(value);
        where.push(sql.replaceAll('$?', `$${params.length}`));
      };
      if (company.brandIds !== null) add('p.brand_id = ANY($?::uuid[])', company.brandIds.filter(isUuid));
      const status = typeof query.status === 'string' && ['draft', 'ready', 'archived', 'all'].includes(query.status) ? query.status : 'active';
      if (status === 'active') where.push(`p.status <> 'archived'`);
      else if (status !== 'all') add('p.status = $?', status);
      if (typeof query.kind === 'string' && query.kind) {
        if (!(PIECE_KINDS as readonly string[]).includes(query.kind)) throw ApiError.invalidFields([{ field: 'kind', code: 'invalid_choice' }]);
        add('p.kind = $?', query.kind);
      }
      if (typeof query.brand === 'string' && query.brand) {
        if (!isUuid(query.brand)) throw ApiError.invalidFields([{ field: 'brand', code: 'field_invalid' }]);
        add('p.brand_id = $?', query.brand);
      }
      if (typeof query.language === 'string' && query.language) add('p.language = $?', query.language);
      const q = typeof query.q === 'string' ? query.q.trim().slice(0, 100) : '';
      if (q) add('p.name ILIKE $?', `%${q.replace(/[\\%_]/g, (match) => `\\${match}`)}%`);
      const { rows } = await client.query<PieceRow>(`${SELECT} WHERE ${where.length ? where.join(' AND ') : 'TRUE'} ORDER BY p.updated_at DESC, p.id LIMIT 300`, params);
      return { items: rows.map((row) => this.out(row, company)) };
    });
  }

  /** GET /v1/studio/pieces/:id: the piece and its versions. */
  get(company: CompanyContext, id: string) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.find(client, company, id);
      const versions = await client.query<{ version: number; made_by: string; created_by_name: string; created_at: Date; blocking: number }>(
        `SELECT version, made_by, created_by_name, created_at, coalesce((checks->>'blocking')::int, 0) AS blocking FROM studio.piece_versions WHERE piece_id = $1 ORDER BY version DESC LIMIT 50`,
        [row.id],
      );
      return { ...this.out(row, company), versions: versions.rows.map((item) => ({ version: item.version, madeBy: item.made_by, by: item.created_by_name, at: item.created_at.toISOString(), blocking: item.blocking })) };
    });
  }

  /** GET /v1/studio/pieces/:id/versions/:version */
  version(company: CompanyContext, id: string, versionIn: string) {
    const version = Number(versionIn);
    if (!Number.isInteger(version) || version < 1) throw ApiError.notFound();
    return this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.find(client, company, id);
      const { rows } = await client.query<{ body: PieceBody; checks: PieceChecks; made_by: string; created_by_name: string; created_at: Date }>(
        'SELECT body, checks, made_by, created_by_name, created_at FROM studio.piece_versions WHERE piece_id = $1 AND version = $2',
        [row.id, version],
      );
      if (!rows[0]) throw ApiError.notFound();
      return { version, body: rows[0].body, checks: rows[0].checks, madeBy: rows[0].made_by, by: rows[0].created_by_name, at: rows[0].created_at.toISOString() };
    });
  }

  /**
   * Saves a new piece (the writer, M23-02 batches, M23-07 adaptations) with version 1, in the
   * caller's transaction. Audited as made by the Content agent for the person when `ai` is given.
   */
  async insert(
    client: pg.PoolClient,
    company: CompanyContext,
    input: { brandId: string; kind: PieceKind; language: ContentLanguage; name: string; body: PieceBody; checks: PieceChecks; ai: AiMarker | null; source?: Record<string, unknown> | null },
  ): Promise<string> {
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO studio.pieces (brand_id, kind, language, name, body, checks, ai, source, created_by, created_by_name, updated_by, updated_by_name)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $9, $10) RETURNING id`,
      [input.brandId, input.kind, input.language, input.name, JSON.stringify(input.body), JSON.stringify(input.checks), input.ai ? JSON.stringify(input.ai) : null, input.source ? JSON.stringify(input.source) : null, company.userId, company.userName],
    );
    const id = rows[0]!.id;
    await client.query(`INSERT INTO studio.piece_versions (piece_id, version, body, checks, made_by, created_by, created_by_name) VALUES ($1, 1, $2, $3, $4, $5, $6)`, [
      id,
      JSON.stringify(input.body),
      JSON.stringify(input.checks),
      input.ai ? 'ai' : 'person',
      company.userId,
      company.userName,
    ]);
    await this.audit.record(client, {
      action: 'create',
      record: { type: 'studio_piece', id, label: input.name },
      after: { kind: input.kind, language: input.language, brandId: input.brandId, version: 1, madeBy: input.ai ? 'Content agent' : 'person', blocking: input.checks.blocking, ...(input.source ? { source: JSON.stringify(input.source).slice(0, 200) } : {}) },
    });
    return id;
  }

  /**
   * M23-02: the piece written for this source (a product) in this brand and language gets a new
   * version (made by the AI, back to Draft with a fresh AI marker); with none, a new piece.
   */
  async insertOrVersion(
    client: pg.PoolClient,
    company: CompanyContext,
    input: Parameters<StudioPiecesService['insert']>[2] & { ai: AiMarker },
    sourceKey: string,
  ): Promise<{ id: string; version: number }> {
    const { rows } = await client.query<{ id: string; version: number; status: PieceStatus; name: string }>(
      `SELECT id, version, status, name FROM studio.pieces
        WHERE brand_id = $1 AND kind = $2 AND language = $3 AND source->'product'->>'key' = $4 AND status <> 'archived'
        ORDER BY created_at LIMIT 1 FOR UPDATE`,
      [input.brandId, input.kind, input.language, sourceKey],
    );
    const row = rows[0];
    if (!row) return { id: await this.insert(client, company, input), version: 1 };
    return this.versionRow(client, company, row, input);
  }

  /** M23-10: a new AI-made version of this piece (the Shorten fix). */
  async addAiVersion(client: pg.PoolClient, company: CompanyContext, id: string, input: Parameters<StudioPiecesService['insert']>[2] & { ai: AiMarker }): Promise<{ id: string; version: number }> {
    const row = await this.find(client, company, id, true);
    if (row.status === 'archived') throw new ApiError(409, 'studio_piece_archived');
    return this.versionRow(client, company, row, input);
  }

  private async versionRow(
    client: pg.PoolClient,
    company: CompanyContext,
    row: { id: string; version: number; status: PieceStatus; name: string },
    input: Parameters<StudioPiecesService['insert']>[2] & { ai: AiMarker },
  ): Promise<{ id: string; version: number }> {
    const version = row.version + 1;
    await client.query(
      `UPDATE studio.pieces SET body = $2, checks = $3, ai = $4, source = $5, version = $6, status = 'draft', updated_by = $7, updated_by_name = $8, updated_at = now() WHERE id = $1`,
      [row.id, JSON.stringify(input.body), JSON.stringify(input.checks), JSON.stringify(input.ai), input.source ? JSON.stringify(input.source) : null, version, company.userId, company.userName],
    );
    await client.query(`INSERT INTO studio.piece_versions (piece_id, version, body, checks, made_by, created_by, created_by_name) VALUES ($1, $2, $3, $4, 'ai', $5, $6)`, [
      row.id,
      version,
      JSON.stringify(input.body),
      JSON.stringify(input.checks),
      company.userId,
      company.userName,
    ]);
    await this.audit.record(client, { action: 'update', record: { type: 'studio_piece', id: row.id, label: row.name }, before: { version: row.version, status: row.status }, after: { version, status: 'draft', madeBy: 'Content agent', blocking: input.checks.blocking } });
    return { id: row.id, version };
  }

  /** PUT /v1/studio/pieces/:id { name?, body }: a new version with the checks run again (back to Draft). */
  async save(company: CompanyContext, id: string, bodyIn: unknown) {
    if (!can(company, 'content:edit')) throw ApiError.forbidden();
    const input = objectWithOnly(bodyIn, ['name', 'body', 'version']);
    // The version the person edited is required: a save never silently overwrites another (review fix).
    if (typeof input.version !== 'number' || !Number.isInteger(input.version) || input.version < 1) throw ApiError.invalidFields([{ field: 'version', code: input.version === undefined ? 'field_required' : 'field_invalid' }]);
    const current = await this.database.inTenant(company.tenantId, (client) => this.find(client, company, id));
    if (current.status === 'archived') throw new ApiError(409, 'studio_piece_archived');
    const name = input.name === undefined ? current.name : typeof input.name === 'string' ? input.name.replace(/[<>{}]/g, '').trim() : '';
    if (!name || name.length > 120) throw ApiError.invalidFields([{ field: 'name', code: name ? 'field_too_long' : 'field_required' }]);
    // M23-02: a product description keeps its facts rule on every save.
    const facts = current.kind === 'product_description' ? readFacts(current.source) : null;
    const parsed = checkPiece(current.kind, input.body, current.language, await this.checkOptions(company, current.brand_id, current.language));
    const { body, checks } = facts ? checkPiece(current.kind, input.body, current.language, await this.checkOptions(company, current.brand_id, current.language), factChecks(textsOf(current.kind, parsed.body), facts)) : parsed;
    return this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.find(client, company, id, true);
      // Someone else saved meanwhile: the person reloads (never a silent overwrite).
      if (input.version !== row.version) throw new ApiError(409, 'studio_piece_changed');
      const version = row.version + 1;
      await client.query(
        `UPDATE studio.pieces SET name = $2, body = $3, checks = $4, version = $5, status = 'draft', updated_by = $6, updated_by_name = $7, updated_at = now() WHERE id = $1`,
        [row.id, name, JSON.stringify(body), JSON.stringify(checks), version, company.userId, company.userName],
      );
      await client.query(`INSERT INTO studio.piece_versions (piece_id, version, body, checks, made_by, created_by, created_by_name) VALUES ($1, $2, $3, $4, 'person', $5, $6)`, [
        row.id,
        version,
        JSON.stringify(body),
        JSON.stringify(checks),
        company.userId,
        company.userName,
      ]);
      await this.audit.record(client, { action: 'update', record: { type: 'studio_piece', id: row.id, label: name }, before: { version: row.version, status: row.status, name: row.name }, after: { version, status: 'draft', name, blocking: checks.blocking } });
      return this.out(await this.find(client, company, row.id), company);
    });
  }

  /** POST /v1/studio/pieces/:id/{ready|draft|archive|restore} */
  async setStatus(company: CompanyContext, id: string, action: 'ready' | 'draft' | 'archive' | 'restore') {
    if (!can(company, 'content:edit')) throw ApiError.forbidden();
    return this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.find(client, company, id, true);
      const next: PieceStatus = action === 'ready' ? 'ready' : action === 'archive' ? 'archived' : 'draft';
      if (action === 'ready') {
        if (row.status !== 'draft') throw new ApiError(409, 'studio_piece_not_draft');
        if (row.checks.blocking > 0) throw new ApiError(409, 'studio_piece_blocked');
      } else if (action === 'draft' && row.status !== 'ready') throw new ApiError(409, 'studio_piece_not_ready');
      else if (action === 'archive' && row.status === 'archived') throw new ApiError(409, 'studio_piece_archived');
      else if (action === 'restore' && row.status !== 'archived') throw new ApiError(409, 'studio_piece_not_archived');
      await client.query(`UPDATE studio.pieces SET status = $2, updated_by = $3, updated_by_name = $4, updated_at = now() WHERE id = $1`, [row.id, next, company.userId, company.userName]);
      await this.audit.record(client, { action: action === 'archive' ? 'archive' : action === 'restore' ? 'restore' : 'update', record: { type: 'studio_piece', id: row.id, label: row.name }, before: { status: row.status }, after: { status: next } });
      return this.out(await this.find(client, company, row.id), company);
    });
  }

  /** POST /v1/studio/pieces/:id/ai { decision: accepted | dismissed }: the AI chip. Dismiss archives the draft. */
  async decideAi(company: CompanyContext, id: string, bodyIn: unknown) {
    if (!can(company, 'content:edit')) throw ApiError.forbidden();
    const input = objectWithOnly(bodyIn, ['decision']);
    if (input.decision !== 'accepted' && input.decision !== 'dismissed') throw ApiError.invalidFields([{ field: 'decision', code: 'invalid_choice' }]);
    return this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.find(client, company, id, true);
      if (!row.ai || row.ai.review !== 'proposed') throw new ApiError(409, 'suggestion_decided');
      const ai = { ...row.ai, review: input.decision };
      const status = input.decision === 'dismissed' ? 'archived' : row.status;
      await client.query(`UPDATE studio.pieces SET ai = $2, status = $3, updated_by = $4, updated_by_name = $5, updated_at = now() WHERE id = $1`, [row.id, JSON.stringify(ai), status, company.userId, company.userName]);
      await this.audit.record(client, { action: input.decision === 'accepted' ? 'accept' : 'dismiss', record: { type: 'studio_piece', id: row.id, label: row.name }, before: { review: 'proposed', status: row.status }, after: { review: input.decision, status, suggestedBy: 'Content agent' } });
      return this.out(await this.find(client, company, row.id), company);
    });
  }
}
