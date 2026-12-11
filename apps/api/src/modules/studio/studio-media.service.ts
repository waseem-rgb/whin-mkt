// M23-03: studio images. Generate (prompt, brand, style, aspect, overlay text, logo) through the
// configured image provider; edit a generated or library image (crop, rotate, brightness,
// contrast, background, overlay, logo, or an AI edit by instruction); resize to the 12 ad formats;
// save to the asset library (tagged ai-generated). Every generated or AI-edited file carries the
// burned-in AI-generated mark; every generation or AI edit is charged to the company's monthly AI
// budget, counts against the per-person limit and needs the Content agent on; the provider's data
// location must be allowed by the company's data region. Files live in studio.media_files (per
// company, type by first bytes, at most 10 MB) and download as attachments with nosniff.
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import sharp from 'sharp';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { AgentsService } from '../ai/agents.service.js';
import { AiGateway } from '../ai/ai-gateway.js';
import { maskPersonalData } from '../ai/redaction.js';
import { runContentChecks } from '../ai/content-checks.js';
import { AuditService } from '../audit/audit.service.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { detectType } from '../content/asset-rules.js';
import { AssetsService } from '../content/assets.service.js';
import { DEFAULT_KIT, normaliseHex } from '../content/brand-kit-rules.js';
import { can, type CompanyContext, mayUseBrand } from '../identity/session-context.js';
import { processingAllowed, regionSettings } from '../tenant/data-region.js';
import {
  AD_FORMAT_KEYS,
  AD_FORMATS,
  type AdFormat,
  applyEdits,
  type Aspect,
  ASPECT_KEYS,
  ASPECTS,
  brandColourShare,
  compose,
  judge,
  LOGO_POSITIONS,
  type LogoPosition,
  MAX_MEDIA_BYTES,
  type MediaChecks,
  type MediaReason,
  type Overlay,
  POSITIONS,
  SHARP_INPUT,
  STYLES,
  toFormat,
} from './image-compose.js';
import { type ImageProvider, imageProviderFor } from './image-providers.js';
import { type MediaConfig, readMediaConfig } from './media-config.js';
import { StudioPiecesService } from './studio-pieces.service.js';
import { type AltState, altFor, checkMediaA11y } from './studio-a11y.js';
import { CONTENT_LANGUAGES, type ContentLanguage, directionOf } from './studio-languages.js';

export const MEDIA_CONFIG = Symbol('MEDIA_CONFIG');

type MediaRow = {
  id: string;
  alt: Record<string, string> | null;
  alt_state: AltState | null;
  alt_previous: { alt: Record<string, string> | null; state: AltState | null } | null;
  alt_changed_at: Date | null;
  has_captions: boolean;
  brand_id: string;
  brand_name: string;
  kind: 'image' | 'video' | 'voice';
  name: string;
  status: string;
  provider: string;
  model: string;
  ai: boolean;
  spec: Record<string, unknown>;
  checks: MediaChecks | Record<string, never>;
  parent_id: string | null;
  piece_id: string | null;
  asset_id: string | null;
  width: number | null;
  height: number | null;
  duration_ms: number | null;
  cost: string;
  error: string | null;
  created_by_name: string;
  created_at: Date;
  updated_at: Date;
};
const SELECT = `SELECT m.*, m.cost::text AS cost, b.name AS brand_name,
  EXISTS (SELECT 1 FROM studio.media_files f WHERE f.media_id = m.id AND f.variant = 'captions') AS has_captions
  FROM studio.media m JOIN tenant.brands b ON b.id = m.brand_id`;
/** M23-10: Undo of an alt text decision is possible for 30 seconds. */
export const ALT_UNDO_MS = 30_000;

type ImageSpec = {
  prompt?: string;
  style?: string;
  aspect?: Aspect | null;
  overlay: Overlay | null;
  language: ContentLanguage;
  logo: LogoPosition;
  edits?: Record<string, unknown>;
  instruction?: string;
  source?: { kind: 'media' | 'asset'; id: string };
};

const text = (value: unknown, max: number) => (typeof value === 'string' ? value.replace(/[<>{}]/g, '').replace(/\s+/g, ' ').trim().slice(0, max + 1) : '');

@Injectable()
export class StudioMediaService {
  private config: MediaConfig;
  private image: ImageProvider | null;

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AgentsService) private readonly agents: AgentsService,
    @Inject(AiGateway) private readonly gateway: AiGateway,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(AssetsService) private readonly assets: AssetsService,
    @Inject(StudioPiecesService) private readonly pieces: StudioPiecesService,
  ) {
    this.config = readMediaConfig();
    this.image = imageProviderFor(this.config.image, this.config.keys);
  }

  /** Tests and the practice set-up only: another image provider (null = off). */
  useImageProvider(provider: ImageProvider | null): void {
    this.image = provider;
  }
  get imageProvider(): ImageProvider | null {
    return this.image;
  }
  get mediaConfig(): MediaConfig {
    return this.config;
  }

  /** GET /v1/studio/media/setup: what this server can make and the choices. */
  async setup(company: CompanyContext) {
    const settings = await this.database.inTenant(company.tenantId, (client) => regionSettings(client, company.tenantId));
    const state = (provider: { id: string; location: string; ready(): boolean } | null) =>
      provider ? { provider: provider.id, ready: provider.ready(), location: provider.location, allowed: processingAllowed(provider.location as never, settings), practice: provider.id === 'practice' } : { provider: 'off', ready: false, location: null, allowed: false, practice: false };
    return {
      image: state(this.image),
      formats: AD_FORMAT_KEYS.map((key) => ({ key, width: AD_FORMATS[key][0], height: AD_FORMATS[key][1] })),
      aspects: ASPECT_KEYS.map((key) => ({ key, width: ASPECTS[key][0], height: ASPECTS[key][1] })),
      styles: STYLES,
      positions: POSITIONS,
      logoPositions: LOGO_POSITIONS,
      can: { view: can(company, 'content:view'), make: can(company, 'content:edit') && can(company, 'agents:use'), edit: can(company, 'content:edit') },
    };
  }

  // ------------------------------------------------------------------ reading

  async findRow(client: pg.PoolClient, company: CompanyContext, id: string, lock = false): Promise<MediaRow> {
    if (!isUuid(id)) throw ApiError.notFound();
    const { rows } = await client.query<MediaRow>(`${SELECT} WHERE m.id = $1${lock ? ' FOR UPDATE OF m' : ''}`, [id]);
    const row = rows[0];
    if (!row || !mayUseBrand(company, row.brand_id)) throw ApiError.notFound();
    return row;
  }

  private async files(client: pg.PoolClient, id: string) {
    const { rows } = await client.query<{ variant: string; content_type: string; width: number | null; height: number | null; size_bytes: number }>(
      `SELECT variant, content_type, width, height, size_bytes FROM studio.media_files WHERE media_id = $1 AND variant <> 'base' ORDER BY created_at, variant`,
      [id],
    );
    const order = (variant: string) => (variant === 'original' ? -1 : variant === 'poster' ? 99 : AD_FORMAT_KEYS.indexOf(variant as AdFormat));
    return rows
      .sort((a, b) => order(a.variant) - order(b.variant))
      .map((file) => ({ variant: file.variant, contentType: file.content_type, width: file.width, height: file.height, size: file.size_bytes, url: `/v1/studio/media/${id}/file?variant=${file.variant}` }));
  }

  out(row: MediaRow, company: CompanyContext) {
    const blocked = (row.checks as MediaChecks).status === 'block';
    return {
      id: row.id,
      brandId: row.brand_id,
      brandName: row.brand_name,
      kind: row.kind,
      name: row.name,
      status: row.status,
      provider: row.provider,
      ai: row.ai,
      spec: row.spec,
      checks: row.checks,
      parentId: row.parent_id,
      pieceId: row.piece_id,
      assetId: row.asset_id,
      width: row.width,
      height: row.height,
      durationMs: row.duration_ms,
      error: row.error,
      createdBy: row.created_by_name,
      createdAt: row.created_at.toISOString(),
      updatedAt: row.updated_at.toISOString(),
      alt: row.alt,
      altState: row.alt_state,
      altUndoUntil: row.alt_previous && row.alt_changed_at && Date.now() - row.alt_changed_at.getTime() < ALT_UNDO_MS ? new Date(row.alt_changed_at.getTime() + ALT_UNDO_MS).toISOString() : null,
      a11y: row.kind === 'voice' ? null : this.a11yOf(row),
      previewUrl: row.status === 'ready' ? `/v1/studio/media/${row.id}/file?variant=${row.kind === 'video' ? 'poster' : 'original'}&inline=1` : null,
      can: {
        edit: can(company, 'content:edit') && row.kind === 'image' && row.status === 'ready',
        aiEdit: can(company, 'content:edit') && can(company, 'agents:use') && row.kind === 'image' && row.status === 'ready',
        library: can(company, 'content:edit') && row.kind !== 'voice' && row.status === 'ready' && !row.asset_id && !blocked,
        archive: can(company, 'content:edit') && row.status !== 'archived' && row.status !== 'queued' && row.status !== 'rendering',
        fix: can(company, 'content:edit') && row.kind !== 'voice' && row.status === 'ready',
      },
    };
  }

  /** M23-10: the accessibility report of an image or video, from what is stored. */
  a11yOf(row: MediaRow) {
    const spec = row.spec as { overlay?: { text?: string } | null; scenes?: { voiceover?: string; onScreenText?: string }[] };
    const checks = row.checks as Partial<MediaChecks>;
    const scenes = Array.isArray(spec.scenes) ? spec.scenes : [];
    const spoken = scenes.filter((scene) => (scene.voiceover ?? '').trim()).length;
    const hasText = row.kind === 'video' ? scenes.some((scene) => (scene.onScreenText ?? '').trim() || (scene.voiceover ?? '').trim()) : Boolean(spec.overlay?.text);
    return checkMediaA11y({
      kind: row.kind,
      alt: row.alt,
      altState: row.alt_state,
      contrast: checks.contrast === null || checks.contrast === undefined ? null : Number(checks.contrast),
      hasOverlay: hasText,
      spokenLines: spoken,
      // The studio draws a caption of every spoken line on the frames (M23-04).
      captionsBurned: spoken > 0,
      captionsTrack: row.has_captions,
    });
  }

  /** GET /v1/studio/media?kind=&brandId=&status= */
  async list(company: CompanyContext, query: Record<string, unknown>) {
    const kind = ['image', 'video', 'voice'].includes(query.kind as string) ? (query.kind as string) : null;
    const status = typeof query.status === 'string' && ['ready', 'queued', 'rendering', 'failed', 'archived'].includes(query.status) ? query.status : null;
    return this.database.inTenant(company.tenantId, async (client) => {
      const { rows } = await client.query<MediaRow>(
        `${SELECT} WHERE ($1::text IS NULL OR m.kind = $1) AND (CASE WHEN $2::text IS NULL THEN m.status <> 'archived' ELSE m.status = $2 END)
          AND ($3::uuid[] IS NULL OR m.brand_id = ANY($3::uuid[])) ORDER BY m.created_at DESC LIMIT 200`,
        [kind, status, company.brandIds ?? null],
      );
      return { items: rows.map((row) => this.out(row, company)) };
    });
  }

  /** GET /v1/studio/media/:id */
  async get(company: CompanyContext, id: string) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.findRow(client, company, id);
      return { ...this.out(row, company), files: await this.files(client, row.id) };
    });
  }

  /** GET /v1/studio/media/:id/file?variant= (never the unmarked base). */
  async file(company: CompanyContext, id: string, variantIn: unknown) {
    const variant = typeof variantIn === 'string' && variantIn ? variantIn : 'original';
    if (variant === 'base' || !/^[a-z0-9_]{1,40}$/.test(variant)) throw ApiError.notFound();
    return this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.findRow(client, company, id);
      const { rows } = await client.query<{ content_type: string; data: Buffer }>('SELECT content_type, data FROM studio.media_files WHERE media_id = $1 AND variant = $2', [row.id, variant]);
      if (!rows[0]) throw ApiError.notFound();
      const extension = { 'text/vtt': 'vtt', 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'video/mp4': 'mp4', 'audio/wav': 'wav', 'audio/mpeg': 'mp3' }[rows[0].content_type] ?? 'bin';
      const base = row.name.replace(/[^\p{L}\p{N} _-]/gu, '').trim().slice(0, 60) || 'studio-media';
      return { fileName: `${base}${variant === 'original' ? '' : `-${variant.replace(/_/g, '-')}`}.${extension}`, contentType: rows[0].content_type, data: rows[0].data };
    });
  }

  // ------------------------------------------------------------------ the money and the gates

  /**
   * Before a provider call: images on and ready, the region allows the provider, the Content
   * agent on, the per-person limit, then the cost reserved from the monthly AI budget.
   */
  async gate(company: CompanyContext, provider: { id: string; model: string; location: string; ready(): boolean } | null, feature: 'studio.image' | 'studio.video' | 'studio.voice', purpose: string, cost: string) {
    if (!provider) throw new ApiError(503, 'studio_media_off');
    if (!provider.ready()) throw new ApiError(503, 'studio_media_not_ready');
    const settings = await this.database.inTenant(company.tenantId, (client) => regionSettings(client, company.tenantId));
    if (!processingAllowed(provider.location as never, settings)) throw new ApiError(403, 'ai_region_not_allowed');
    await this.agents.ensureFeature(company, 'content', feature);
    return this.gateway.reserveSpend({ tenantId: company.tenantId, agent: 'content', purpose, provider: provider.id, model: provider.model, cost });
  }

  // ------------------------------------------------------------------ images

  /** The brand kit's colours and logo (straight from the kit, so render jobs can read it too). */
  async kitFor(tenantId: string, brandId: string): Promise<{ colours: string[]; logoAssetId: string | null }> {
    return this.database.inTenant(tenantId, async (client) => {
      const row = (await client.query<{ kit: { colours?: Record<string, string>; logos?: Record<string, string | null> } }>('SELECT kit FROM content.brand_kit_versions WHERE brand_id = $1 ORDER BY version DESC LIMIT 1', [brandId])).rows[0];
      const colours = row?.kit.colours ?? DEFAULT_KIT.colours;
      const logos = row?.kit.logos ?? {};
      const ids = [logos.light, logos.dark, logos.icon].filter((id): id is string => typeof id === 'string' && isUuid(id));
      const active = ids.length ? (await client.query<{ id: string }>(`SELECT id FROM content.assets WHERE id = ANY($1::uuid[]) AND status = 'active'`, [ids])).rows.map((item) => item.id) : [];
      return { colours: [colours.primary, colours.secondary, colours.accent].filter((hex): hex is string => typeof hex === 'string'), logoAssetId: ids.find((id) => active.includes(id)) ?? null };
    });
  }

  async logoBytes(client: pg.PoolClient, assetId: string | null): Promise<Buffer | null> {
    if (!assetId) return null;
    const { rows } = await client.query<{ data: Buffer }>(`SELECT data FROM content.asset_files WHERE asset_id = $1 AND variant = 'original'`, [assetId]);
    return rows[0]?.data ?? null;
  }

  /** The brand's text checks for a language (the same rules as studio pieces). */
  checkOptionsFor(company: CompanyContext, brandId: string, language: ContentLanguage) {
    return this.pieces.checkOptions(company, brandId, language);
  }

  /** The brand text checks (banned words, claims, prices) as media reasons. */
  textChecks(value: string, options: Awaited<ReturnType<StudioMediaService['checkOptionsFor']>>): MediaReason[] {
    if (!value.trim()) return [];
    return runContentChecks(value, options).map((item) => ({ code: item.code, severity: item.severity, term: item.term }));
  }

  private readOverlay(value: unknown, problems: FieldProblem[]): Overlay | null {
    if (value === undefined || value === null) return null;
    const input = objectWithOnly(value, ['text', 'position', 'colour']);
    const overlayText = text(input.text, 120);
    if (!overlayText) return null;
    if (overlayText.length > 120) problems.push({ field: 'overlay.text', code: 'field_too_long' });
    const position = input.position === undefined ? 'bottom' : input.position;
    if (!(POSITIONS as readonly unknown[]).includes(position)) problems.push({ field: 'overlay.position', code: 'invalid_choice' });
    const colour = input.colour === undefined || input.colour === null || input.colour === '' ? null : normaliseHex(input.colour);
    if (colour === null && input.colour) problems.push({ field: 'overlay.colour', code: 'field_invalid' });
    return { text: overlayText.slice(0, 120), position: position as Overlay['position'], colour };
  }

  /** The brand checks on the overlay text (banned words, claims, prices) as image reasons. */
  private async textReasons(company: CompanyContext, brandId: string, overlay: Overlay | null, language: ContentLanguage): Promise<MediaReason[]> {
    if (!overlay?.text) return [];
    return this.textChecks(overlay.text, await this.checkOptionsFor(company, brandId, language));
  }

  /** Overlay, logo and mark on the base; the brand checker; the stored files. Returns the row id. */
  private async finish(
    company: CompanyContext,
    input: { brandId: string; name: string; base: Buffer; ai: boolean; spec: ImageSpec; provider: string; model: string; cost: string; parentId: string | null; sourceSmall: boolean },
  ): Promise<string> {
    const kit = await this.kitFor(company.tenantId, input.brandId);
    const textReasons = await this.textReasons(company, input.brandId, input.spec.overlay, input.spec.language);
    return this.database.inTenant(company.tenantId, async (client) => {
      const logo = input.spec.logo !== 'none' ? await this.logoBytes(client, kit.logoAssetId) : null;
      const made = await compose(input.base, { overlay: input.spec.overlay, logo: logo ? { data: logo, position: input.spec.logo } : null, aiMark: input.ai, direction: directionOf(input.spec.language) });
      if (made.data.length > MAX_MEDIA_BYTES || input.base.length > MAX_MEDIA_BYTES) throw new ApiError(400, 'studio_media_too_large');
      const share = await brandColourShare(made.data, kit.colours);
      const checks = judge({ colourShare: share, kitHasLogo: Boolean(kit.logoAssetId), logoPlaced: Boolean(logo), overlayContrast: made.overlayContrast, largeText: false, textReasons, aiMark: input.ai, sourceSmall: input.sourceSmall });
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO studio.media (brand_id, kind, name, status, provider, model, ai, spec, checks, parent_id, width, height, cost, created_by, created_by_name, updated_by, updated_by_name)
         VALUES ($1, 'image', $2, 'ready', $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $12, $13) RETURNING id`,
        [input.brandId, input.name, input.provider, input.model, input.ai, JSON.stringify(input.spec), JSON.stringify(checks), input.parentId, made.width, made.height, input.cost, company.userId, company.userName],
      );
      const id = rows[0]!.id;
      // M23-10: generated images get alt text (EN/AR/HI and the content's language) as a suggestion.
      if (input.ai) {
        const described = input.spec.prompt ?? input.spec.instruction ?? input.name;
        await client.query(`UPDATE studio.media SET alt = $2, alt_state = 'suggested' WHERE id = $1`, [id, JSON.stringify(altFor('image', described, input.spec.overlay?.text ?? null, input.spec.language))]);
      }
      const baseMeta = await sharp(input.base, SHARP_INPUT).metadata();
      await this.storeFile(client, id, 'base', input.base, baseMeta.width ?? null, baseMeta.height ?? null);
      await this.storeFile(client, id, 'original', made.data, made.width, made.height);
      await this.audit.record(client, {
        action: 'create',
        record: { type: 'studio_media', id, label: input.name },
        after: { kind: 'image', brandId: input.brandId, provider: input.provider, madeBy: input.ai ? 'AI' : 'person', aiMark: input.ai, check: checks.status, cost: input.cost, ...(input.parentId ? { editedFrom: input.parentId } : {}) },
      });
      return id;
    });
  }

  async storeFile(client: pg.PoolClient, mediaId: string, variant: string, data: Buffer, width: number | null, height: number | null, textType?: 'text/vtt'): Promise<void> {
    const type = detectType(data);
    const allowed = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'video/mp4'];
    const contentType = textType ?? (type && allowed.includes(type) ? type : audioType(data));
    if (!contentType) throw new ApiError(502, 'studio_media_failed');
    if (data.length > MAX_MEDIA_BYTES) throw new ApiError(400, 'studio_media_too_large');
    await client.query(
      `INSERT INTO studio.media_files (media_id, variant, content_type, width, height, size_bytes, data) VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (media_id, variant) DO UPDATE SET content_type = EXCLUDED.content_type, width = EXCLUDED.width, height = EXCLUDED.height, size_bytes = EXCLUDED.size_bytes, data = EXCLUDED.data, created_at = now()`,
      [mediaId, variant, contentType, width, height, data.length, data],
    );
  }

  /** The brand, checked: the person may use it and it is active. */
  async brandFor(company: CompanyContext, value: unknown): Promise<{ id: string; name: string; language: ContentLanguage }> {
    if (typeof value !== 'string' || !isUuid(value) || !mayUseBrand(company, value)) throw ApiError.invalidFields([{ field: 'brandId', code: value === undefined ? 'field_required' : 'field_invalid' }]);
    const brand = await this.database.inTenant(company.tenantId, async (client) => (await client.query<{ id: string; name: string; status: string; default_language: string }>('SELECT id, name, status, default_language FROM tenant.brands WHERE id = $1', [value])).rows[0]);
    if (!brand) throw ApiError.invalidFields([{ field: 'brandId', code: 'field_invalid' }]);
    if (brand.status !== 'active') throw new ApiError(409, 'template_brand_archived');
    return { id: brand.id, name: brand.name, language: (CONTENT_LANGUAGES as readonly string[]).includes(brand.default_language) ? (brand.default_language as ContentLanguage) : 'en' };
  }

  private readLanguage(value: unknown, fallback: ContentLanguage, problems: FieldProblem[]): ContentLanguage {
    if (value === undefined) return fallback;
    if (!(CONTENT_LANGUAGES as readonly unknown[]).includes(value)) problems.push({ field: 'language', code: 'invalid_choice' });
    return (CONTENT_LANGUAGES as readonly unknown[]).includes(value) ? (value as ContentLanguage) : fallback;
  }

  /** POST /v1/studio/media/images { brandId, prompt, style, aspect, overlay?, logo?, language?, name? } */
  async generate(company: CompanyContext, bodyIn: unknown) {
    if (!can(company, 'content:edit') || !can(company, 'agents:use')) throw ApiError.forbidden();
    const input = objectWithOnly(bodyIn, ['brandId', 'prompt', 'style', 'aspect', 'overlay', 'logo', 'language', 'name']);
    const brand = await this.brandFor(company, input.brandId);
    const problems: FieldProblem[] = [];
    const prompt = text(input.prompt, 1000);
    if (!prompt) problems.push({ field: 'prompt', code: 'field_required' });
    else if (prompt.length > 1000) problems.push({ field: 'prompt', code: 'field_too_long' });
    const style = input.style === undefined ? 'photo' : input.style;
    if (!(STYLES as readonly unknown[]).includes(style)) problems.push({ field: 'style', code: 'invalid_choice' });
    const aspect = input.aspect === undefined ? 'square' : input.aspect;
    if (!(ASPECT_KEYS as readonly unknown[]).includes(aspect)) problems.push({ field: 'aspect', code: 'invalid_choice' });
    const logo = input.logo === undefined ? 'bottom_start' : input.logo;
    if (!(LOGO_POSITIONS as readonly unknown[]).includes(logo)) problems.push({ field: 'logo', code: 'invalid_choice' });
    const language = this.readLanguage(input.language, brand.language, problems);
    const overlay = this.readOverlay(input.overlay, problems);
    const name = input.name === undefined || input.name === '' ? prompt.slice(0, 80) : text(input.name, 120);
    if (!name || name.length > 120) problems.push({ field: 'name', code: name ? 'field_too_long' : 'field_required' });
    if (problems.length) throw ApiError.invalidFields(problems);

    // Everything that can fail without the provider runs before the cost is reserved. The prompt
    // and name are stored masked (emails, phone numbers, known contact names); the image provider
    // gets the prompt without emails and phone numbers (M23 review fix; WD-370).
    // sent to the image provider (WD-36, M23 review fix).
    const masked = await this.agents.maskForStorage(company, { prompt, name });
    const [width, height] = ASPECTS[aspect as Aspect];
    const kit = await this.kitFor(company.tenantId, brand.id);
    const provider = this.image;
    const reservation = await this.gate(company, provider, 'studio.image', 'media.image.generate', provider?.price ?? '0');
    const started = performance.now();
    let base: Buffer;
    try {
      const raw = await provider!.generate({ prompt: maskPersonalData(prompt) as string, width, height, style: style as string, colours: kit.colours });
      if (!detectType(raw) || raw.length > MAX_MEDIA_BYTES) throw new Error('unreadable');
      base = await sharp(raw, SHARP_INPUT).resize(width, height, { fit: 'cover' }).png().toBuffer();
      await this.gateway.settleSpend(company.tenantId, reservation, { ok: true, cost: provider!.price, latencyMs: Math.round(performance.now() - started) });
    } catch {
      await this.gateway.settleSpend(company.tenantId, reservation, { ok: false, cost: '0', latencyMs: Math.round(performance.now() - started) });
      throw new ApiError(502, 'studio_media_failed');
    }
    const spec: ImageSpec = { prompt: masked.prompt, style: style as string, aspect: aspect as Aspect, overlay, language, logo: logo as LogoPosition };
    const id = await this.finish(company, { brandId: brand.id, name: masked.name.slice(0, 120) || name, base, ai: true, spec, provider: provider!.id, model: provider!.model, cost: provider!.price, parentId: null, sourceSmall: false });
    return this.get(company, id);
  }

  /**
   * POST /v1/studio/media/from-asset { assetId }: a library image to edit. A person's own picture
   * gets no AI mark; one tagged ai-generated, or first made by the studio with AI, stays AI-made
   * (WD-323): the mark is burned in again and kept through edits, formats and library saves.
   */
  async fromAsset(company: CompanyContext, bodyIn: unknown) {
    if (!can(company, 'content:edit')) throw ApiError.forbidden();
    const input = objectWithOnly(bodyIn, ['assetId']);
    if (typeof input.assetId !== 'string' || !isUuid(input.assetId)) throw ApiError.invalidFields([{ field: 'assetId', code: 'field_invalid' }]);
    const asset = await this.database.inTenant(company.tenantId, async (client) => {
      const { rows } = await client.query<{ id: string; brand_id: string | null; name: string; content_type: string; status: string; data: Buffer; ai: boolean }>(
        `SELECT a.id, a.brand_id, a.name, a.content_type, a.status, f.data,
                ('ai-generated' = ANY(a.tags) OR EXISTS (SELECT 1 FROM studio.media m WHERE m.asset_id = a.id AND m.ai)) AS ai
           FROM content.assets a JOIN content.asset_files f ON f.asset_id = a.id AND f.variant = 'original' WHERE a.id = $1`,
        [input.assetId],
      );
      return rows[0];
    });
    if (!asset || (asset.brand_id && !mayUseBrand(company, asset.brand_id)) || (!asset.brand_id && company.brandIds)) throw ApiError.notFound();
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(asset.content_type)) throw new ApiError(409, 'studio_media_not_image');
    const brandId = asset.brand_id ?? (await this.defaultBrand(company));
    const brand = await this.brandFor(company, brandId);
    let base: Buffer;
    try {
      base = await sharp(asset.data, SHARP_INPUT).rotate().png().toBuffer();
    } catch {
      throw new ApiError(409, 'studio_media_not_image');
    }
    const meta = await sharp(base, SHARP_INPUT).metadata();
    const spec: ImageSpec = { overlay: null, language: brand.language, logo: 'none', source: { kind: 'asset', id: asset.id } };
    const id = await this.finish(company, { brandId: brand.id, name: asset.name.slice(0, 120), base, ai: asset.ai, spec, provider: 'library', model: '', cost: '0', parentId: null, sourceSmall: Math.min(meta.width ?? 0, meta.height ?? 0) < 600 });
    return this.get(company, id);
  }

  private async defaultBrand(company: CompanyContext): Promise<string> {
    return this.database.inTenant(company.tenantId, async (client) => (await client.query<{ id: string }>(`SELECT id FROM tenant.brands WHERE status = 'active' ORDER BY created_at LIMIT 1`)).rows[0]!.id);
  }

  /**
   * POST /v1/studio/media/:id/edit { aspect?, rotate?, brightness?, contrast?, background?, overlay?, logo?, instruction?, language? }:
   * a new image from this one (the original stays). An instruction is an AI edit through the
   * provider (charged, AI mark); the other edits are done here.
   */
  async edit(company: CompanyContext, id: string, bodyIn: unknown) {
    if (!can(company, 'content:edit')) throw ApiError.forbidden();
    const input = objectWithOnly(bodyIn, ['aspect', 'rotate', 'brightness', 'contrast', 'background', 'overlay', 'logo', 'instruction', 'language', 'name']);
    const parent = await this.database.inTenant(company.tenantId, (client) => this.findRow(client, company, id));
    if (parent.kind !== 'image') throw new ApiError(409, 'studio_media_not_image');
    if (parent.status === 'archived') throw new ApiError(409, 'studio_media_archived');
    const parentSpec = parent.spec as ImageSpec;
    const problems: FieldProblem[] = [];
    const aspect = input.aspect === undefined || input.aspect === null || input.aspect === '' ? null : input.aspect;
    if (aspect !== null && !(ASPECT_KEYS as readonly unknown[]).includes(aspect)) problems.push({ field: 'aspect', code: 'invalid_choice' });
    const rotate = input.rotate === undefined ? 0 : Number(input.rotate);
    if (![0, 90, 180, 270].includes(rotate)) problems.push({ field: 'rotate', code: 'invalid_choice' });
    const level = (value: unknown, field: string) => {
      if (value === undefined || value === null || value === '') return 1;
      const n = Number(value);
      if (!Number.isFinite(n) || n < 0.5 || n > 1.5) problems.push({ field, code: 'field_invalid' });
      return Number.isFinite(n) ? Math.min(1.5, Math.max(0.5, n)) : 1;
    };
    const brightness = level(input.brightness, 'brightness');
    const contrast = level(input.contrast, 'contrast');
    const background = input.background === undefined || input.background === null || input.background === '' ? null : normaliseHex(input.background);
    if (input.background && !background) problems.push({ field: 'background', code: 'field_invalid' });
    const overlay = input.overlay === undefined ? parentSpec.overlay : this.readOverlay(input.overlay, problems);
    const logo = input.logo === undefined ? parentSpec.logo : input.logo;
    if (!(LOGO_POSITIONS as readonly unknown[]).includes(logo)) problems.push({ field: 'logo', code: 'invalid_choice' });
    const instruction = input.instruction === undefined ? '' : text(input.instruction, 500);
    if (instruction.length > 500) problems.push({ field: 'instruction', code: 'field_too_long' });
    const language = this.readLanguage(input.language, parentSpec.language ?? 'en', problems);
    if (problems.length) throw ApiError.invalidFields(problems);
    if (instruction && !can(company, 'agents:use')) throw ApiError.forbidden();
    const masked = await this.agents.maskForStorage(company, { instruction, name: input.name === undefined || input.name === '' ? '' : text(input.name, 120).slice(0, 120) });

    const baseRow = await this.database.inTenant(company.tenantId, async (client) => (await client.query<{ data: Buffer }>(`SELECT data FROM studio.media_files WHERE media_id = $1 AND variant = 'base'`, [parent.id])).rows[0]);
    if (!baseRow) throw ApiError.notFound();
    let base = await applyEdits(baseRow.data, { aspect: aspect as Aspect | null, rotate: rotate as 0 | 90 | 180 | 270, brightness, contrast, background });
    let ai = parent.ai;
    let cost = '0';
    let providerId = parent.provider;
    let model = parent.model;
    if (instruction) {
      const provider = this.image;
      const meta = await sharp(base, SHARP_INPUT).metadata();
      const reservation = await this.gate(company, provider, 'studio.image', 'media.image.edit', provider?.price ?? '0');
      const started = performance.now();
      try {
        const raw = await provider!.edit({ image: base, instruction: maskPersonalData(instruction) as string, width: meta.width ?? 1080, height: meta.height ?? 1080 });
        if (!detectType(raw) || raw.length > MAX_MEDIA_BYTES) throw new Error('unreadable');
        base = await sharp(raw, SHARP_INPUT).resize(meta.width, meta.height, { fit: 'cover' }).png().toBuffer();
        await this.gateway.settleSpend(company.tenantId, reservation, { ok: true, cost: provider!.price, latencyMs: Math.round(performance.now() - started) });
      } catch {
        await this.gateway.settleSpend(company.tenantId, reservation, { ok: false, cost: '0', latencyMs: Math.round(performance.now() - started) });
        throw new ApiError(502, 'studio_media_failed');
      }
      ai = true;
      cost = provider!.price;
      providerId = provider!.id;
      model = provider!.model;
    }
    const edits = { aspect, rotate, brightness, contrast, background };
    const spec: ImageSpec = { ...parentSpec, aspect: (aspect as Aspect | null) ?? parentSpec.aspect ?? null, overlay, logo: logo as LogoPosition, language, edits, ...(instruction ? { instruction: masked.instruction } : {}) };
    const name = masked.name || `${parent.name}`.slice(0, 120);
    const meta = await sharp(base, SHARP_INPUT).metadata();
    const newId = await this.finish(company, { brandId: parent.brand_id, name, base, ai, spec, provider: providerId, model, cost, parentId: parent.id, sourceSmall: Math.min(meta.width ?? 0, meta.height ?? 0) < 600 });
    return this.get(company, newId);
  }

  /** POST /v1/studio/media/:id/formats: every ad format, exact in pixels, each with the AI mark when AI made it. */
  async formats(company: CompanyContext, id: string, only: readonly AdFormat[] = AD_FORMAT_KEYS) {
    if (!can(company, 'content:edit')) throw ApiError.forbidden();
    const row = await this.database.inTenant(company.tenantId, (client) => this.findRow(client, company, id));
    if (row.kind !== 'image') throw new ApiError(409, 'studio_media_not_image');
    if (row.status === 'archived') throw new ApiError(409, 'studio_media_archived');
    const spec = row.spec as ImageSpec;
    const kit = await this.kitFor(company.tenantId, row.brand_id);
    return this.database.inTenant(company.tenantId, async (client) => {
      const base = (await client.query<{ data: Buffer }>(`SELECT data FROM studio.media_files WHERE media_id = $1 AND variant = 'base'`, [row.id])).rows[0];
      if (!base) throw ApiError.notFound();
      const logo = spec.logo !== 'none' ? await this.logoBytes(client, kit.logoAssetId) : null;
      const baseMeta = await sharp(base.data, SHARP_INPUT).metadata();
      const small: AdFormat[] = [];
      for (const format of only) {
        const [w, h] = AD_FORMATS[format];
        if ((baseMeta.width ?? 0) < w || (baseMeta.height ?? 0) < h) small.push(format);
        const sized = await toFormat(base.data, format);
        // Banners under 100 px high are too small for overlay text: the text stays on the larger formats.
        const made = await compose(sized, { overlay: h >= 100 ? spec.overlay : null, logo: logo && h >= 90 ? { data: logo, position: spec.logo } : null, aiMark: row.ai, direction: directionOf(spec.language ?? 'en') });
        await this.storeFile(client, row.id, format, made.data, w, h);
      }
      await this.audit.record(client, { action: 'update', record: { type: 'studio_media', id: row.id, label: row.name }, after: { formats: only.length, upscaled: small.join(', ') || null } });
      return { ...this.out(row, company), files: await this.files(client, row.id), upscaled: small };
    });
  }

  /** POST /v1/studio/media/:id/library: into the asset library, tagged ai-generated (never when blocked). */
  async toLibrary(company: CompanyContext, id: string) {
    if (!can(company, 'content:edit')) throw ApiError.forbidden();
    const row = await this.database.inTenant(company.tenantId, (client) => this.findRow(client, company, id));
    if (row.status !== 'ready') throw new ApiError(409, 'studio_media_archived');
    if ((row.checks as MediaChecks).status === 'block') throw new ApiError(409, 'studio_media_blocked');
    if (row.asset_id) throw new ApiError(409, 'studio_media_in_library');
    // The asset library holds pictures, PDFs and videos, not audio.
    if (row.kind === 'voice') throw new ApiError(409, 'studio_voice_not_in_library');
    const file = await this.file(company, row.id, 'original');
    const asset = await this.assets.upload(company, {
      fileName: file.fileName,
      content: file.data.toString('base64'),
      name: row.name,
      brandId: row.brand_id,
      tags: row.ai ? ['ai-generated', 'studio'] : ['studio'],
    });
    return this.database.inTenant(company.tenantId, async (client) => {
      await client.query(`UPDATE studio.media SET asset_id = $2, updated_by = $3, updated_by_name = $4, updated_at = now() WHERE id = $1`, [row.id, asset.id, company.userId, company.userName]);
      await this.audit.record(client, { action: 'update', record: { type: 'studio_media', id: row.id, label: row.name }, after: { savedToLibrary: asset.id } });
      return { ...this.out(await this.findRow(client, company, row.id), company), files: await this.files(client, row.id) };
    });
  }

  /** POST /v1/studio/media/:id/archive */
  async archive(company: CompanyContext, id: string) {
    if (!can(company, 'content:edit')) throw ApiError.forbidden();
    return this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.findRow(client, company, id, true);
      if (row.status === 'archived') throw new ApiError(409, 'studio_media_archived');
      if (row.status === 'queued' || row.status === 'rendering') throw new ApiError(409, 'studio_media_busy');
      await client.query(`UPDATE studio.media SET status = 'archived', updated_by = $2, updated_by_name = $3, updated_at = now() WHERE id = $1`, [row.id, company.userId, company.userName]);
      await this.audit.record(client, { action: 'archive', record: { type: 'studio_media', id: row.id, label: row.name }, before: { status: row.status }, after: { status: 'archived' } });
      return this.out(await this.findRow(client, company, row.id), company);
    });
  }
}

/** WAV ("RIFF....WAVE") or MP3 (ID3 tag or an MPEG frame sync) by the first bytes. */
export function audioType(data: Buffer): 'audio/wav' | 'audio/mpeg' | null {
  if (data.length >= 12 && data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WAVE') return 'audio/wav';
  if (data.length >= 3 && data.toString('ascii', 0, 3) === 'ID3') return 'audio/mpeg';
  if (data.length >= 2 && data[0] === 0xff && (data[1]! & 0xe0) === 0xe0) return 'audio/mpeg';
  return null;
}
