// M05-02: the asset library. Upload (checked by first bytes and size; SVGs that could do more than
// draw are refused; videos with location data are refused), tags, search, nested folders, a
// rendition per channel preset with metadata removed (originals kept, also without metadata),
// "Used in" (brand kit logos, campaigns), delete only when unused (archive otherwise). Files live in
// the database per company (row-level security), never on a path. Everything is audited.
import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { AuditService } from '../audit/audit.service.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { can, type CompanyContext, mayUseBrand } from '../identity/session-context.js';
import {
  type AssetKind,
  ASSET_KINDS,
  type AssetType,
  cleanFileName,
  cleanTags,
  detectType,
  kindOf,
  MAX_UPLOAD_BYTES,
  processImage,
  type ProcessedAsset,
  SIZE_LIMITS,
  type StoredFile,
  svgProblem,
  VARIANTS,
  videoHasLocation,
} from './asset-rules.js';

export type AltText = { en?: string; ar?: string; hi?: string };

type AssetRow = {
  id: string;
  brand_id: string | null;
  brand_name: string | null;
  folder_id: string | null;
  name: string;
  file_name: string;
  kind: AssetKind;
  content_type: AssetType;
  size_bytes: number;
  width: number | null;
  height: number | null;
  colours: string[];
  tags: string[];
  alt_text: AltText;
  status: 'active' | 'archived';
  sample: boolean;
  created_by_name: string;
  created_at: Date;
  updated_at: Date;
  usage_count: number;
};

type FolderRow = { id: string; parent_id: string | null; name: string; sample: boolean; asset_count: number };

const SELECT = `SELECT a.id, a.brand_id, b.name AS brand_name, a.folder_id, a.name, a.file_name, a.kind, a.content_type, a.size_bytes, a.width, a.height, a.colours,
  a.tags, a.alt_text, a.status, a.sample, a.created_by_name, a.created_at, a.updated_at,
  (SELECT count(*)::int FROM content.asset_usages u WHERE u.asset_id = a.id) AS usage_count
  FROM content.assets a LEFT JOIN tenant.brands b ON b.id = a.brand_id`;

export const ALT_TEXT_MAX = 250;

/** { en, ar, hi } from a body: each a string up to 250 characters (empty = none). */
export function cleanAltText(value: unknown): AltText | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const out: AltText = {};
  for (const [key, text] of Object.entries(value)) {
    if (!['en', 'ar', 'hi'].includes(key) || typeof text !== 'string') return null;
    const clean = text.replace(/\s+/g, ' ').trim();
    if (clean.length > ALT_TEXT_MAX || /[<>]/.test(clean)) return null;
    if (clean) out[key as keyof AltText] = clean;
  }
  return out;
}

@Injectable()
export class AssetsService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  // ------------------------------------------------------------ helpers

  /** SQL that keeps an Agency member to their brands' assets (company-wide assets are hidden). */
  private scope(company: CompanyContext, alias = 'a'): { sql: string; params: unknown[] } {
    if (company.brandIds === null) return { sql: 'TRUE', params: [] };
    return { sql: `${alias}.brand_id = ANY($SCOPE::uuid[])`, params: [company.brandIds.filter(isUuid)] };
  }

  private async find(client: pg.PoolClient, company: CompanyContext, id: string, lock = false): Promise<AssetRow> {
    if (!isUuid(id)) throw ApiError.notFound();
    const { rows } = await client.query<AssetRow>(`${SELECT} WHERE a.id = $1${lock ? ' FOR UPDATE OF a' : ''}`, [id]);
    const row = rows[0];
    if (!row || (company.brandIds !== null && (!row.brand_id || !company.brandIds.includes(row.brand_id)))) throw ApiError.notFound();
    return row;
  }

  private out(row: AssetRow, company: CompanyContext) {
    const raster = row.kind === 'image';
    return {
      id: row.id,
      name: row.name,
      fileName: row.file_name,
      kind: row.kind,
      contentType: row.content_type,
      size: row.size_bytes,
      width: row.width,
      height: row.height,
      colours: row.colours,
      tags: row.tags,
      altText: row.alt_text ?? {},
      brandId: row.brand_id,
      brandName: row.brand_name,
      folderId: row.folder_id,
      status: row.status,
      sample: row.sample,
      createdBy: row.created_by_name,
      createdAt: row.created_at.toISOString(),
      updatedAt: row.updated_at.toISOString(),
      usageCount: row.usage_count,
      thumbUrl: raster ? `/v1/assets/${row.id}/file?variant=thumb&inline=1` : null,
      canEdit: can(company, 'content:edit'),
    };
  }

  private async brandChoice(client: pg.PoolClient, company: CompanyContext, value: unknown, problems: FieldProblem[]): Promise<string | null> {
    if (value === null || value === undefined || value === '') {
      // Agency members always file an asset under one of their brands.
      if (company.brandIds !== null) problems.push({ field: 'brandId', code: 'field_required' });
      return null;
    }
    if (!isUuid(value) || !mayUseBrand(company, value)) {
      problems.push({ field: 'brandId', code: 'field_invalid' });
      return null;
    }
    const { rows } = await client.query(`SELECT status FROM tenant.brands WHERE id = $1`, [value]);
    if (!rows[0] || rows[0].status !== 'active') problems.push({ field: 'brandId', code: 'field_invalid' });
    return value.toLowerCase();
  }

  private async folderChoice(client: pg.PoolClient, value: unknown, problems: FieldProblem[]): Promise<string | null> {
    if (value === null || value === undefined || value === '') return null;
    if (!isUuid(value) || !(await client.query('SELECT 1 FROM content.folders WHERE id = $1', [value])).rowCount) {
      problems.push({ field: 'folderId', code: 'field_invalid' });
      return null;
    }
    return value.toLowerCase();
  }

  // ------------------------------------------------------------ list and read

  /** GET /v1/assets?q=&tag=&type=&brand=&folder=&status=: newest first, at most 500. */
  list(company: CompanyContext, query: Record<string, unknown>) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const where: string[] = [];
      const params: unknown[] = [];
      const add = (sql: string, value: unknown) => {
        params.push(value);
        where.push(sql.replaceAll('$?', `$${params.length}`));
      };
      const scope = this.scope(company);
      if (scope.params.length) add(scope.sql.replace('$SCOPE', '$?'), scope.params[0]);
      const status = query.status === 'archived' || query.status === 'all' ? query.status : 'active';
      if (status !== 'all') add('a.status = $?', status);
      const q = typeof query.q === 'string' ? query.q.trim().slice(0, 100) : '';
      if (q) {
        params.push(`%${q.replace(/[\\%_]/g, (match) => `\\${match}`)}%`, q.toLocaleLowerCase());
        where.push(`(a.name ILIKE $${params.length - 1} OR a.file_name ILIKE $${params.length - 1} OR $${params.length} = ANY(a.tags) OR EXISTS (SELECT 1 FROM unnest(a.tags) t WHERE t ILIKE $${params.length - 1}))`);
      }
      if (typeof query.tag === 'string' && query.tag) add('$? = ANY(a.tags)', query.tag.toLocaleLowerCase());
      if (typeof query.type === 'string' && query.type) {
        if (!(ASSET_KINDS as readonly string[]).includes(query.type)) throw ApiError.invalidFields([{ field: 'type', code: 'field_invalid' }]);
        add('a.kind = $?', query.type);
      }
      if (query.brand === 'company') where.push('a.brand_id IS NULL');
      else if (typeof query.brand === 'string' && query.brand) {
        if (!isUuid(query.brand)) throw ApiError.invalidFields([{ field: 'brand', code: 'field_invalid' }]);
        add('a.brand_id = $?', query.brand);
      }
      if (query.folder === 'none') where.push('a.folder_id IS NULL');
      else if (typeof query.folder === 'string' && query.folder) {
        if (!isUuid(query.folder)) throw ApiError.invalidFields([{ field: 'folder', code: 'field_invalid' }]);
        // The folder and everything inside it.
        add(`a.folder_id IN (WITH RECURSIVE tree AS (SELECT id FROM content.folders WHERE id = $? UNION ALL SELECT f.id FROM content.folders f JOIN tree ON f.parent_id = tree.id) SELECT id FROM tree)`, query.folder);
      }
      const { rows } = await client.query<AssetRow>(`${SELECT} WHERE ${where.length ? where.join(' AND ') : 'TRUE'} ORDER BY a.created_at DESC, a.id LIMIT 500`, params);
      const tags = await client.query<{ tag: string; n: number }>(
        `SELECT t AS tag, count(*)::int AS n FROM content.assets a, unnest(a.tags) t WHERE a.status = 'active' AND ${scope.sql.replace('$SCOPE', '$1')} GROUP BY t ORDER BY n DESC, t LIMIT 50`,
        scope.params,
      );
      return { items: rows.map((row) => this.out(row, company)), tags: tags.rows.map((row) => row.tag), canEdit: can(company, 'content:edit'), canManageFolders: this.mayManageFolders(company) };
    });
  }

  /** GET /v1/assets/:id: the asset, its renditions and where it is used. */
  get(company: CompanyContext, id: string) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.find(client, company, id);
      return { ...this.out(row, company), ...(await this.details(client, company, row)) };
    });
  }

  private async details(client: pg.PoolClient, company: CompanyContext, row: AssetRow) {
    const files = await client.query<{ variant: string; content_type: string; width: number | null; height: number | null; size_bytes: number }>(
      `SELECT variant, content_type, width, height, size_bytes FROM content.asset_files WHERE asset_id = $1`,
      [row.id],
    );
    const order = (variant: string) => (VARIANTS as readonly string[]).indexOf(variant);
    return {
      renditions: files.rows
        .sort((a, b) => order(a.variant) - order(b.variant))
        .map((file) => ({ variant: file.variant, contentType: file.content_type, width: file.width, height: file.height, size: file.size_bytes, url: `/v1/assets/${row.id}/file?variant=${file.variant}` })),
      usage: await this.usage(client, company, row.id),
      canDelete: can(company, 'content:edit') && row.usage_count === 0,
    };
  }

  /** "Used in": each brand kit and campaign that uses the asset (names only where this person may see them). */
  private async usage(client: pg.PoolClient, company: CompanyContext, assetId: string) {
    const { rows } = await client.query<{ used_by_type: 'brand_kit' | 'campaign' | 'template' | 'social_post'; used_by_id: string; slot: string; label: string | null; brand_id: string | null }>(
      `SELECT u.used_by_type, u.used_by_id, u.slot,
              CASE u.used_by_type WHEN 'brand_kit' THEN b.name WHEN 'template' THEN i.name WHEN 'social_post' THEN sp.name ELSE c.name END AS label,
              CASE u.used_by_type WHEN 'brand_kit' THEN b.id WHEN 'template' THEN i.brand_id WHEN 'social_post' THEN sp.brand_id ELSE c.brand_id END AS brand_id
         FROM content.asset_usages u
         LEFT JOIN tenant.brands b ON u.used_by_type = 'brand_kit' AND b.id = u.used_by_id
         LEFT JOIN campaigns.campaigns c ON u.used_by_type = 'campaign' AND c.id = u.used_by_id
         LEFT JOIN content.items i ON u.used_by_type = 'template' AND i.id = u.used_by_id
         LEFT JOIN social.posts sp ON u.used_by_type = 'social_post' AND sp.id = u.used_by_id
        WHERE u.asset_id = $1 ORDER BY u.used_by_type, label`,
      [assetId],
    );
    return rows.map((row) => {
      const visible = company.brandIds === null || (row.brand_id !== null && company.brandIds.includes(row.brand_id));
      return {
        type: row.used_by_type,
        id: row.used_by_id,
        slot: row.slot,
        label: visible ? row.label : null,
        href: !visible ? null : row.used_by_type === 'brand_kit' ? `/content/brand-kit/${row.used_by_id}` : row.used_by_type === 'template' ? `/content/templates/${row.used_by_id}` : row.used_by_type === 'social_post' ? `/social/posts/${row.used_by_id}` : `/campaigns/${row.used_by_id}?tab=assets`,
      };
    });
  }

  /** GET /v1/assets/:id/file?variant=: the stored file (authorised like the asset itself). */
  file(company: CompanyContext, id: string, variantIn: unknown) {
    const variant = typeof variantIn === 'string' && variantIn ? variantIn : 'original';
    if (!(VARIANTS as readonly string[]).includes(variant)) throw ApiError.notFound();
    return this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.find(client, company, id);
      const { rows } = await client.query<{ content_type: string; data: Buffer }>('SELECT content_type, data FROM content.asset_files WHERE asset_id = $1 AND variant = $2', [row.id, variant]);
      if (!rows[0]) throw ApiError.notFound();
      const base = row.file_name.replace(/\.[^.]*$/, '') || 'asset';
      const extension = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'image/svg+xml': 'svg', 'application/pdf': 'pdf', 'video/mp4': 'mp4' }[rows[0].content_type] ?? 'bin';
      return { fileName: variant === 'original' ? row.file_name : `${base}-${variant.replace(/_/g, '-')}.${extension}`, contentType: rows[0].content_type, data: rows[0].data };
    });
  }

  // ------------------------------------------------------------ upload

  /** POST /v1/assets { fileName, content: base64, name?, brandId?, folderId?, tags? } */
  async upload(company: CompanyContext, body: unknown) {
    if (!can(company, 'content:edit')) throw ApiError.forbidden();
    const input = objectWithOnly(body, ['fileName', 'content', 'name', 'brandId', 'folderId', 'tags']);
    const fileName = cleanFileName(input.fileName);
    if (!fileName) throw ApiError.invalidFields([{ field: 'fileName', code: 'field_required' }]);
    if (typeof input.content !== 'string' || !input.content) throw ApiError.invalidFields([{ field: 'content', code: 'field_required' }]);
    if (input.content.length > Math.ceil((MAX_UPLOAD_BYTES * 4) / 3) + 4) throw new ApiError(400, 'asset_too_large');
    const data = Buffer.from(input.content, 'base64');
    if (!data.length) throw ApiError.invalidFields([{ field: 'content', code: 'field_required' }]);
    const type = detectType(data);
    if (!type) throw new ApiError(400, 'asset_type_refused');
    if (data.length > SIZE_LIMITS[type]) throw new ApiError(400, 'asset_too_large');
    const name = typeof input.name === 'string' && input.name.trim() ? input.name.trim() : fileName.replace(/\.[^.]*$/, '') || fileName;
    if (name.length > 120) throw ApiError.invalidFields([{ field: 'name', code: 'field_too_long' }]);
    const tags = cleanTags(input.tags);
    if (tags === null) throw ApiError.invalidFields([{ field: 'tags', code: 'field_invalid' }]);

    let processed: ProcessedAsset;
    if (type === 'image/svg+xml') {
      const reason = svgProblem(data.toString('utf8'));
      if (reason) throw new ApiError(400, 'asset_svg_unsafe', [], {}, { reason });
    }
    if (type === 'video/mp4' && videoHasLocation(data)) throw new ApiError(400, 'asset_video_location');
    if (kindOf(type) === 'image') {
      try {
        processed = await processImage(data, type);
      } catch (error) {
        throw new ApiError(400, (error as Error).message === 'too_many_pixels' ? 'asset_too_large' : 'asset_image_unreadable');
      }
    } else {
      // PDFs and MP4 videos are kept as they are (no renditions; KNOWN_GAPS).
      processed = { original: { variant: 'original', contentType: type, width: null, height: null, data }, renditions: [], width: null, height: null, colours: [] };
    }

    return this.database.inTenant(company.tenantId, async (client) => {
      const problems: FieldProblem[] = [];
      const brandId = await this.brandChoice(client, company, input.brandId, problems);
      const folderId = await this.folderChoice(client, input.folderId, problems);
      if (problems.length) throw ApiError.invalidFields(problems);
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO content.assets (brand_id, folder_id, name, file_name, kind, content_type, size_bytes, width, height, colours, tags, sha256, created_by, created_by_name, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $13) RETURNING id`,
        [brandId, folderId, name, fileName, kindOf(type), type, processed.original.data.length, processed.width, processed.height, processed.colours, tags, createHash('sha256').update(data).digest('hex'), company.userId, company.userName],
      );
      const id = rows[0]!.id;
      await this.storeFiles(client, id, [processed.original, ...processed.renditions]);
      await this.audit.record(client, {
        action: 'create',
        record: { type: 'asset', id, label: name },
        after: { fileName, kind: kindOf(type), contentType: type, size: processed.original.data.length, renditions: processed.renditions.map((file) => file.variant).join(', ') || null, tags: tags.join(', ') || null, brandId, folderId },
      });
      const row = await this.find(client, company, id);
      return { ...this.out(row, company), ...(await this.details(client, company, row)) };
    });
  }

  private async storeFiles(client: pg.PoolClient, assetId: string, files: StoredFile[]) {
    for (const file of files) {
      await client.query(`INSERT INTO content.asset_files (asset_id, variant, content_type, width, height, size_bytes, data) VALUES ($1, $2, $3, $4, $5, $6, $7)`, [
        assetId,
        file.variant,
        file.contentType,
        file.width,
        file.height,
        file.data.length,
        file.data,
      ]);
    }
  }

  // ------------------------------------------------------------ changes

  /** PATCH /v1/assets/:id { name?, tags?, folderId?, brandId?, altText? } */
  async update(company: CompanyContext, id: string, body: unknown) {
    if (!can(company, 'content:edit')) throw ApiError.forbidden();
    const input = objectWithOnly(body, ['name', 'tags', 'folderId', 'brandId', 'altText']);
    return this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.find(client, company, id, true);
      if (row.status !== 'active') throw new ApiError(409, 'asset_archived');
      const problems: FieldProblem[] = [];
      const set: Record<string, unknown> = {};
      const before: Record<string, unknown> = {};
      const after: Record<string, unknown> = {};
      const change = (column: string, label: string, old: unknown, value: unknown) => {
        if (JSON.stringify(old) === JSON.stringify(value)) return;
        set[column] = value;
        before[label] = Array.isArray(old) ? old.join(', ') : typeof old === 'object' && old ? JSON.stringify(old) : (old as string | null);
        after[label] = Array.isArray(value) ? value.join(', ') : typeof value === 'object' && value ? JSON.stringify(value) : (value as string | null);
      };
      if ('name' in input) {
        const name = typeof input.name === 'string' ? input.name.trim() : '';
        if (!name) problems.push({ field: 'name', code: 'field_required' });
        else if (name.length > 120) problems.push({ field: 'name', code: 'field_too_long' });
        else change('name', 'name', row.name, name);
      }
      if ('tags' in input) {
        const tags = cleanTags(input.tags);
        if (tags === null) problems.push({ field: 'tags', code: 'field_invalid' });
        // WD-323 (M23 review fix): an AI-made picture keeps its ai-generated tag.
        else change('tags', 'tags', row.tags, row.tags.includes('ai-generated') && !tags.includes('ai-generated') ? ['ai-generated', ...tags].slice(0, 20) : tags);
      }
      if ('folderId' in input) change('folder_id', 'folderId', row.folder_id, await this.folderChoice(client, input.folderId, problems));
      if ('brandId' in input) {
        const brandId = await this.brandChoice(client, company, input.brandId, problems);
        // A used asset keeps its brand: a brand kit or a campaign relies on it.
        if (brandId !== row.brand_id && row.usage_count > 0) throw new ApiError(409, 'asset_in_use_brand');
        change('brand_id', 'brandId', row.brand_id, brandId);
      }
      if ('altText' in input) {
        const alt = cleanAltText(input.altText);
        if (alt === null) problems.push({ field: 'altText', code: 'field_invalid' });
        else change('alt_text', 'altText', row.alt_text ?? {}, alt);
      }
      if (problems.length) throw ApiError.invalidFields(problems);
      const columns = Object.keys(set);
      if (columns.length) {
        await client.query(
          `UPDATE content.assets SET ${columns.map((column, index) => `${column} = $${index + 2}`).join(', ')}, updated_by = $${columns.length + 2}, updated_at = now() WHERE id = $1`,
          [id, ...columns.map((column) => (column === 'alt_text' ? JSON.stringify(set[column]) : set[column])), company.userId],
        );
        await this.audit.record(client, { action: 'update', record: { type: 'asset', id, label: row.name }, before, after });
      }
      const fresh = await this.find(client, company, id);
      return { ...this.out(fresh, company), ...(await this.details(client, company, fresh)) };
    });
  }

  /** Accepting an AI alt text (the suggestion target): sets the texts, returns what was there before. */
  async setAltText(client: pg.PoolClient, company: CompanyContext, id: string, alt: AltText, note: Record<string, string>): Promise<AltText> {
    const row = await this.find(client, company, id, true);
    if (row.status !== 'active') throw new ApiError(409, 'asset_archived');
    const merged = { ...(row.alt_text ?? {}), ...alt };
    await client.query(`UPDATE content.assets SET alt_text = $2, updated_by = $3, updated_at = now() WHERE id = $1`, [id, JSON.stringify(merged), company.userId]);
    await this.audit.record(client, { action: 'update', record: { type: 'asset', id, label: row.name }, before: { altText: JSON.stringify(row.alt_text ?? {}) }, after: { altText: JSON.stringify(merged), ...note } });
    return row.alt_text ?? {};
  }

  async archive(company: CompanyContext, id: string, archived: boolean) {
    if (!can(company, 'content:edit')) throw ApiError.forbidden();
    return this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.find(client, company, id, true);
      const status = archived ? 'archived' : 'active';
      if (row.status !== status) {
        await client.query(`UPDATE content.assets SET status = $2, updated_by = $3, updated_at = now() WHERE id = $1`, [id, status, company.userId]);
        await this.audit.record(client, { action: archived ? 'archive' : 'restore', record: { type: 'asset', id, label: row.name }, before: { status: row.status }, after: { status } });
      }
      const fresh = await this.find(client, company, id);
      return { ...this.out(fresh, company), ...(await this.details(client, company, fresh)) };
    });
  }

  /** DELETE /v1/assets/:id: only an asset nobody uses (409 asset_in_use otherwise: archive it). */
  async remove(company: CompanyContext, id: string) {
    if (!can(company, 'content:edit')) throw ApiError.forbidden();
    return this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.find(client, company, id, true);
      const used = await client.query('SELECT 1 FROM content.asset_usages WHERE asset_id = $1 LIMIT 1', [id]);
      if (used.rowCount) throw new ApiError(409, 'asset_in_use');
      // Brand kit versions may still name it (history): restoring one leaves the logo out.
      await client.query('DELETE FROM content.asset_files WHERE asset_id = $1', [id]);
      await client.query(`UPDATE ai.suggestions SET status = 'dismissed', decided_at = now(), decided_by = $2 WHERE target_type = 'asset_alt_text' AND target_id = $1 AND status = 'proposed'`, [id, company.userId]);
      await client.query('DELETE FROM content.assets WHERE id = $1', [id]);
      await this.audit.record(client, { action: 'delete', record: { type: 'asset', id, label: row.name }, before: { fileName: row.file_name, kind: row.kind, size: row.size_bytes } });
      return { deleted: true };
    });
  }

  // ------------------------------------------------------------ folders

  /**
   * WD-33: anyone with content:edit may add a folder; renaming, moving and deleting the shared tree
   * is for people who see every brand (not Agency members).
   */
  mayManageFolders(company: CompanyContext): boolean {
    return can(company, 'content:edit') && company.brandIds === null;
  }

  folders(company: CompanyContext) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const scope = this.scope(company);
      const { rows } = await client.query<FolderRow>(
        `SELECT f.id, f.parent_id, f.name, f.sample,
                (SELECT count(*)::int FROM content.assets a WHERE a.folder_id = f.id AND a.status = 'active' AND ${scope.sql.replace('$SCOPE', '$1')}) AS asset_count
           FROM content.folders f ORDER BY lower(f.name)`,
        scope.params,
      );
      return { items: rows.map((row) => ({ id: row.id, parentId: row.parent_id, name: row.name, assetCount: row.asset_count, sample: row.sample })), canManage: this.mayManageFolders(company), canCreate: can(company, 'content:edit') };
    });
  }

  private folderName(value: unknown): string {
    const name = typeof value === 'string' ? value.trim() : '';
    if (!name) throw ApiError.invalidFields([{ field: 'name', code: 'field_required' }]);
    if (name.length > 80) throw ApiError.invalidFields([{ field: 'name', code: 'field_too_long' }]);
    if (/[/\\<>]/.test(name)) throw ApiError.invalidFields([{ field: 'name', code: 'field_invalid' }]);
    return name;
  }

  /** The folder's ancestors (itself first), to refuse a move into its own sub-folder. */
  private async ancestors(client: pg.PoolClient, id: string): Promise<string[]> {
    const { rows } = await client.query<{ id: string }>(
      `WITH RECURSIVE up AS (SELECT id, parent_id, 1 AS depth FROM content.folders WHERE id = $1
         UNION ALL SELECT f.id, f.parent_id, up.depth + 1 FROM content.folders f JOIN up ON f.id = up.parent_id WHERE up.depth < 60)
       SELECT id FROM up`,
      [id],
    );
    return rows.map((row) => row.id);
  }

  private async nameTaken(client: pg.PoolClient, parentId: string | null, name: string, except: string | null) {
    const { rowCount } = await client.query(`SELECT 1 FROM content.folders WHERE parent_id IS NOT DISTINCT FROM $1 AND lower(name) = lower($2) AND id IS DISTINCT FROM $3`, [parentId, name, except]);
    if (rowCount) throw new ApiError(409, 'folder_name_taken');
  }

  async createFolder(company: CompanyContext, body: unknown) {
    if (!can(company, 'content:edit')) throw ApiError.forbidden();
    const input = objectWithOnly(body, ['name', 'parentId']);
    const name = this.folderName(input.name);
    return this.database.inTenant(company.tenantId, async (client) => {
      const problems: FieldProblem[] = [];
      const parentId = await this.folderChoice(client, input.parentId, problems);
      if (problems.length) throw ApiError.invalidFields(problems.map((problem) => ({ ...problem, field: 'parentId' })));
      await this.nameTaken(client, parentId, name, null);
      const { rows } = await client.query<{ id: string }>(`INSERT INTO content.folders (parent_id, name, created_by) VALUES ($1, $2, $3) RETURNING id`, [parentId, name, company.userId]);
      await this.audit.record(client, { action: 'create', record: { type: 'asset_folder', id: rows[0]!.id, label: name }, after: { name, parentId } });
      return { id: rows[0]!.id, parentId, name, assetCount: 0 };
    });
  }

  /** PATCH /v1/asset-folders/:id { name?, parentId? }: rename or move (never into itself or below). */
  async updateFolder(company: CompanyContext, id: string, body: unknown) {
    if (!can(company, 'content:edit') || !isUuid(id)) throw isUuid(id) ? ApiError.forbidden() : ApiError.notFound();
    const input = objectWithOnly(body, ['name', 'parentId']);
    return this.database.inTenant(company.tenantId, async (client) => {
      const { rows } = await client.query<{ id: string; parent_id: string | null; name: string }>('SELECT id, parent_id, name FROM content.folders WHERE id = $1 FOR UPDATE', [id]);
      const folder = rows[0];
      if (!folder) throw ApiError.notFound();
      if (!this.mayManageFolders(company)) throw ApiError.forbidden();
      const name = 'name' in input ? this.folderName(input.name) : folder.name;
      let parentId = folder.parent_id;
      if ('parentId' in input) {
        const problems: FieldProblem[] = [];
        parentId = await this.folderChoice(client, input.parentId, problems);
        if (problems.length) throw ApiError.invalidFields(problems.map((problem) => ({ ...problem, field: 'parentId' })));
        if (parentId && (await this.ancestors(client, parentId)).includes(id)) throw new ApiError(409, 'folder_cycle');
      }
      if (name === folder.name && parentId === folder.parent_id) return { id, parentId, name };
      await this.nameTaken(client, parentId, name, id);
      await client.query('UPDATE content.folders SET name = $2, parent_id = $3, updated_at = now() WHERE id = $1', [id, name, parentId]);
      await this.audit.record(client, {
        action: 'update',
        record: { type: 'asset_folder', id, label: name },
        before: { ...(name !== folder.name && { name: folder.name }), ...(parentId !== folder.parent_id && { parentId: folder.parent_id }) },
        after: { ...(name !== folder.name && { name }), ...(parentId !== folder.parent_id && { parentId }) },
      });
      return { id, parentId, name };
    });
  }

  /** DELETE /v1/asset-folders/:id: only an empty folder (no sub-folders, no assets, archived included). */
  async removeFolder(company: CompanyContext, id: string) {
    if (!can(company, 'content:edit') || !isUuid(id)) throw isUuid(id) ? ApiError.forbidden() : ApiError.notFound();
    return this.database.inTenant(company.tenantId, async (client) => {
      const { rows } = await client.query<{ name: string }>('SELECT name FROM content.folders WHERE id = $1 FOR UPDATE', [id]);
      if (!rows[0]) throw ApiError.notFound();
      if (!this.mayManageFolders(company)) throw ApiError.forbidden();
      const children = await client.query('SELECT 1 FROM content.folders WHERE parent_id = $1 UNION ALL SELECT 1 FROM content.assets WHERE folder_id = $1 LIMIT 1', [id]);
      if (children.rowCount) throw new ApiError(409, 'folder_not_empty');
      await client.query('DELETE FROM content.folders WHERE id = $1', [id]);
      await this.audit.record(client, { action: 'delete', record: { type: 'asset_folder', id, label: rows[0].name }, before: { name: rows[0].name } });
      return { deleted: true };
    });
  }

  // ------------------------------------------------------------ campaigns (M04's Assets tab)

  private async campaign(client: pg.PoolClient, company: CompanyContext, id: string) {
    if (!isUuid(id)) throw ApiError.notFound();
    const { rows } = await client.query<{ id: string; name: string; brand_id: string | null; status: string }>('SELECT id, name, brand_id, status FROM campaigns.campaigns WHERE id = $1', [id]);
    const row = rows[0];
    if (!row || (company.brandIds !== null && (!row.brand_id || !company.brandIds.includes(row.brand_id)))) throw ApiError.notFound();
    return row;
  }

  /** GET /v1/campaigns/:id/assets */
  campaignAssets(company: CompanyContext, campaignId: string) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const campaign = await this.campaign(client, company, campaignId);
      const { rows } = await client.query<AssetRow>(`${SELECT} JOIN content.asset_usages u ON u.asset_id = a.id AND u.used_by_type = 'campaign' AND u.used_by_id = $1 ORDER BY u.created_at, a.name`, [campaign.id]);
      const editable = can(company, 'campaigns:edit') && campaign.status !== 'archived';
      return { items: rows.filter((row) => company.brandIds === null || (row.brand_id && company.brandIds.includes(row.brand_id))).map((row) => this.out(row, company)), canEdit: editable, brandId: campaign.brand_id };
    });
  }

  /** POST /v1/campaigns/:id/assets { assetId }: an active asset of the campaign's brand (or company-wide). */
  async attach(company: CompanyContext, campaignId: string, body: unknown) {
    if (!can(company, 'campaigns:edit') || !can(company, 'content:view')) throw ApiError.forbidden();
    const { assetId } = objectWithOnly(body, ['assetId']);
    if (!isUuid(assetId)) throw ApiError.invalidFields([{ field: 'assetId', code: 'field_invalid' }]);
    return this.database.inTenant(company.tenantId, async (client) => {
      const campaign = await this.campaign(client, company, campaignId);
      if (campaign.status === 'archived') throw new ApiError(409, 'campaign_asset_archived_campaign');
      const asset = await this.find(client, company, assetId);
      if (asset.status !== 'active') throw new ApiError(409, 'asset_archived');
      if (asset.brand_id !== null && campaign.brand_id !== null && asset.brand_id !== campaign.brand_id) throw new ApiError(409, 'asset_brand_mismatch');
      const { rowCount } = await client.query(`INSERT INTO content.asset_usages (asset_id, used_by_type, used_by_id, slot, created_by) VALUES ($1, 'campaign', $2, 'asset', $3) ON CONFLICT DO NOTHING`, [asset.id, campaign.id, company.userId]);
      if (rowCount) await this.audit.record(client, { action: 'create', record: { type: 'asset_usage', id: asset.id, label: `${asset.name} → ${campaign.name}` }, after: { asset: asset.name, campaign: campaign.name, campaignId: campaign.id } });
      return { attached: true };
    });
  }

  /** DELETE /v1/campaigns/:id/assets/:assetId */
  async detach(company: CompanyContext, campaignId: string, assetId: string) {
    if (!can(company, 'campaigns:edit')) throw ApiError.forbidden();
    return this.database.inTenant(company.tenantId, async (client) => {
      const campaign = await this.campaign(client, company, campaignId);
      if (campaign.status === 'archived') throw new ApiError(409, 'campaign_asset_archived_campaign');
      const asset = await this.find(client, company, assetId);
      const { rowCount } = await client.query(`DELETE FROM content.asset_usages WHERE asset_id = $1 AND used_by_type = 'campaign' AND used_by_id = $2`, [asset.id, campaign.id]);
      if (!rowCount) throw ApiError.notFound();
      await this.audit.record(client, { action: 'delete', record: { type: 'asset_usage', id: asset.id, label: `${asset.name} → ${campaign.name}` }, before: { asset: asset.name, campaign: campaign.name, campaignId: campaign.id } });
      return { detached: true };
    });
  }

  /** For the alt text suggestion: the asset as this person may see it. */
  async forSuggestion(company: CompanyContext, id: string) {
    return this.database.inTenant(company.tenantId, (client) => this.find(client, company, id));
  }
}
