// M23-04: short videos — reels (9:16), square, landscape (16:9), UGC-style (captions over a product
// or generated photo) and animated banners (300×250, 728×90) — from a video script piece (M23-01)
// or a short brief. The studio draws every frame (brand colours, on-screen text, captions of every
// spoken line, the logo in the first and last scene, the AI mark) and the configured provider turns
// them into the video (practice: an animated GIF here; Shotstack or Creatomate: MP4, live accounts).
// Renders run through the job queue (M19): queued → rendering → ready | failed, with retries. The
// render's price is reserved from the AI budget before it is queued and settled when it ends.
// Length limits (reels 90 s, banners 15 s) are checked before rendering; the brand checker looks at
// every scene's text, the text contrast on its frame, the brand colours, the logo, the AI mark and
// the duration, and a Block stops Save to library.
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { altFor } from './studio-a11y.js';
import sharp from 'sharp';
import { JobsService } from '../../background/jobs.service.js';
import { registerJobHandler } from '../../background/jobs.js';
import { registerLoop } from '../../background/loops.js';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { AiGateway } from '../ai/ai-gateway.js';
import { AuditService } from '../audit/audit.service.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { can, type CompanyContext, mayUseBrand } from '../identity/session-context.js';
import { processingAllowed, regionSettings } from '../tenant/data-region.js';
import { brandColourShare, compose, judge, type MediaReason, SHARP_INPUT } from './image-compose.js';
import { PracticeImageProvider } from './image-providers.js';
import { StudioMediaService } from './studio-media.service.js';
import type { VideoScript } from './studio-kinds.js';
import { CONTENT_LANGUAGES, type ContentLanguage, directionOf } from './studio-languages.js';
import { type Frame, type VideoProvider, videoProviderFor } from './video-providers.js';

export const RENDER_JOB = 'studio.render';

export const VIDEO_FORMATS = {
  reel: { width: 1080, height: 1920, maxSeconds: 90 },
  square: { width: 1080, height: 1080, maxSeconds: 90 },
  landscape: { width: 1920, height: 1080, maxSeconds: 90 },
  ugc: { width: 1080, height: 1920, maxSeconds: 90 },
  banner_300x250: { width: 300, height: 250, maxSeconds: 15 },
  banner_728x90: { width: 728, height: 90, maxSeconds: 15 },
} as const;
export type VideoFormat = keyof typeof VIDEO_FORMATS;
export const VIDEO_FORMAT_KEYS = Object.keys(VIDEO_FORMATS) as VideoFormat[];
const BANNERS: VideoFormat[] = ['banner_300x250', 'banner_728x90'];

export type VideoScene = { visual: string; onScreenText: string; voiceover: string; seconds: number };
type VideoSpec = { format: VideoFormat; language: ContentLanguage; scenes: VideoScene[]; imageId: string | null; logo: boolean; reservation: string; price: string; title: string; textReasons: MediaReason[] };

const text = (value: unknown, max: number) => (typeof value === 'string' ? value.replace(/[<>{}]/g, '').replace(/\s+/g, ' ').trim().slice(0, max + 1) : '');

@Injectable()
export class StudioVideoService implements OnModuleInit {
  private readonly logger = new Logger('StudioVideo');
  private provider: VideoProvider | null;

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(JobsService) private readonly jobs: JobsService,
    @Inject(AiGateway) private readonly gateway: AiGateway,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(StudioMediaService) private readonly media: StudioMediaService,
  ) {
    this.provider = videoProviderFor(media.mediaConfig.video, media.mediaConfig.keys);
  }

  onModuleInit(): void {
    registerJobHandler({ type: RENDER_JOB, maxAttempts: 3, run: (payload, context) => this.render(String(payload.mediaId), context.tenantId!, context.attempt) });
    registerLoop({ name: 'studio.render-sweep', everyMs: 60_000, firstAfterMs: 90_000, run: () => this.sweepFailedRenders() });
  }

  /** Tests only: another video provider (null = off). */
  useVideoProvider(provider: VideoProvider | null): void {
    this.provider = provider;
  }
  get videoProvider(): VideoProvider | null {
    return this.provider;
  }

  /** The video part of GET /v1/studio/media/setup. */
  async setupPart(company: CompanyContext) {
    const settings = await this.database.inTenant(company.tenantId, (client) => regionSettings(client, company.tenantId));
    const provider = this.provider;
    return {
      video: provider ? { provider: provider.id, ready: provider.ready(), location: provider.location, allowed: processingAllowed(provider.location, settings), practice: provider.id === 'practice' } : { provider: 'off', ready: false, location: null, allowed: false, practice: false },
      videoFormats: VIDEO_FORMAT_KEYS.map((key) => ({ key, ...VIDEO_FORMATS[key] })),
    };
  }

  /** POST /v1/studio/media/videos { brandId?, format, pieceId? | brief?: { lines, secondsPerLine }, imageId?, logo?, name? } */
  async create(company: CompanyContext, bodyIn: unknown) {
    if (!can(company, 'content:edit') || !can(company, 'agents:use')) throw ApiError.forbidden();
    const input = objectWithOnly(bodyIn, ['brandId', 'format', 'pieceId', 'brief', 'imageId', 'logo', 'name', 'language']);
    const problems: FieldProblem[] = [];
    const format = input.format as VideoFormat;
    if (!VIDEO_FORMAT_KEYS.includes(format)) problems.push({ field: 'format', code: input.format === undefined ? 'field_required' : 'invalid_choice' });
    let scenes: VideoScene[] = [];
    let brandId = input.brandId;
    let language: ContentLanguage = (CONTENT_LANGUAGES as readonly unknown[]).includes(input.language) ? (input.language as ContentLanguage) : 'en';
    let title = '';
    let pieceId: string | null = null;
    if (input.pieceId !== undefined) {
      if (typeof input.pieceId !== 'string' || !isUuid(input.pieceId)) throw ApiError.invalidFields([{ field: 'pieceId', code: 'field_invalid' }]);
      const piece = await this.database.inTenant(company.tenantId, async (client) => (await client.query<{ id: string; brand_id: string; kind: string; language: string; name: string; body: VideoScript; status: string; checks: { blocking?: number } | null }>('SELECT id, brand_id, kind, language, name, body, status, checks FROM studio.pieces WHERE id = $1', [input.pieceId])).rows[0]);
      if (!piece || !mayUseBrand(company, piece.brand_id)) throw ApiError.notFound();
      if (piece.kind !== 'video_script') throw new ApiError(409, 'studio_video_needs_script');
      if (piece.status === 'archived') throw new ApiError(409, 'studio_piece_archived');
      // A script with blocking problems (its fields may not even be complete) is refused before any cost.
      if ((piece.checks?.blocking ?? 0) > 0 || !Array.isArray(piece.body?.scenes) || !piece.body.scenes.length) throw new ApiError(409, 'studio_video_script_blocked');
      pieceId = piece.id;
      brandId = piece.brand_id;
      language = (CONTENT_LANGUAGES as readonly string[]).includes(piece.language) ? (piece.language as ContentLanguage) : 'en';
      title = piece.name;
      scenes = piece.body.scenes.map((scene) => ({ visual: String(scene.visual ?? ''), onScreenText: String(scene.onScreenText ?? ''), voiceover: String(scene.voiceover ?? ''), seconds: Number.isInteger(scene.seconds) && scene.seconds > 0 ? scene.seconds : 3 }));
    } else {
      const brief = objectWithOnly(input.brief ?? {}, ['lines', 'secondsPerLine', 'title']);
      const lines = Array.isArray(brief.lines) ? brief.lines.map((line) => text(line, 80)).filter(Boolean) : [];
      if (!lines.length) problems.push({ field: 'brief.lines', code: 'field_required' });
      else if (lines.length > 6) problems.push({ field: 'brief.lines', code: 'field_too_long' });
      if (lines.some((line) => line.length > 80)) problems.push({ field: 'brief.lines', code: 'field_too_long' });
      const seconds = brief.secondsPerLine === undefined ? 3 : Number(brief.secondsPerLine);
      if (!Number.isInteger(seconds) || seconds < 1 || seconds > 15) problems.push({ field: 'brief.secondsPerLine', code: 'field_invalid' });
      title = text(brief.title, 90) || lines[0] || '';
      scenes = lines.map((line) => ({ visual: line, onScreenText: line.slice(0, 80), voiceover: '', seconds: Number.isInteger(seconds) ? seconds : 3 }));
    }
    const imageId = input.imageId === undefined || input.imageId === null ? null : input.imageId;
    if (imageId !== null && (typeof imageId !== 'string' || !isUuid(imageId))) problems.push({ field: 'imageId', code: 'field_invalid' });
    if (format === 'ugc' && !imageId) problems.push({ field: 'imageId', code: 'field_required' });
    const logo = input.logo === undefined ? true : input.logo === true;
    if (problems.length) throw ApiError.invalidFields(problems);
    const brand = await this.media.brandFor(company, brandId);
    if (imageId) {
      const image = await this.database.inTenant(company.tenantId, (client) => this.media.findRow(client, company, imageId as string));
      if (image.kind !== 'image' || image.status !== 'ready') throw new ApiError(409, 'studio_media_not_image');
    }
    // Length limits before any cost: reels up to 90 s, banners up to 15 s.
    const total = scenes.reduce((sum, scene) => sum + scene.seconds, 0);
    if (total > VIDEO_FORMATS[format].maxSeconds) throw new ApiError(400, 'studio_video_too_long', [], {}, { seconds: total, max: VIDEO_FORMATS[format].maxSeconds });
    if (BANNERS.includes(format)) scenes = scenes.map((scene) => ({ ...scene, voiceover: '' }));
    const name = input.name === undefined || input.name === '' ? (title || brand.name).slice(0, 120) : text(input.name, 120).slice(0, 120);

    // The brand text checks on every scene's words, now (the render job runs without the person).
    const options = await this.media.checkOptionsFor(company, brand.id, language);
    const textReasons: MediaReason[] = [];
    for (const scene of scenes)
      for (const item of this.media.textChecks(`${scene.onScreenText}\n${scene.voiceover}`, options))
        if (!textReasons.some((known) => known.code === item.code && known.term === item.term)) textReasons.push(item);

    const provider = this.provider;
    const price = provider?.price(total) ?? '0';
    const reservation = await this.media.gate(company, provider, 'studio.video', 'media.video.render', price);
    const spec: VideoSpec = { format, language, scenes, imageId: imageId as string | null, logo, reservation, price, title, textReasons: textReasons.slice(0, 20) };
    const { width, height } = VIDEO_FORMATS[format];
    // Anything failing after the reservation gives it back (never a reserved row left behind).
    let id: string;
    try {
      id = await this.queue(company, { brandId: brand.id, name, provider: provider!, spec, pieceId, width, height, total, price, title, scenes, language, format });
    } catch (error) {
      await this.gateway.settleSpend(company.tenantId, reservation, { ok: false, cost: '0', latencyMs: 0 });
      throw error;
    }
    return this.media.get(company, id);
  }

  private async queue(
    company: CompanyContext,
    input: { brandId: string; name: string; provider: VideoProvider; spec: VideoSpec; pieceId: string | null; width: number; height: number; total: number; price: string; title: string; scenes: VideoScene[]; language: ContentLanguage; format: VideoFormat },
  ): Promise<string> {
    const { brandId, name, provider, spec, pieceId, width, height, total, price, title, scenes, language, format } = input;
    const brand = { id: brandId };
    return this.database.inTenant(company.tenantId, async (client) => {
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO studio.media (brand_id, kind, name, status, provider, model, ai, spec, piece_id, width, height, duration_ms, cost, created_by, created_by_name, updated_by, updated_by_name, alt, alt_state)
         VALUES ($1, 'video', $2, 'queued', $3, $4, true, $5, $6, $7, $8, $9, $10, $11, $12, $11, $12, $13, 'suggested') RETURNING id`,
        // M23-10: the alt text suggestion, from the title and the first on-screen line.
        [brand.id, name, provider!.id, provider!.model, JSON.stringify(spec), pieceId, width, height, total * 1000, price, company.userId, company.userName, JSON.stringify(altFor('video', title || name, scenes[0]?.onScreenText || null, language))],
      );
      const mediaId = rows[0]!.id;
      await this.jobs.enqueue({ type: RENDER_JOB, tenantId: company.tenantId, payload: { mediaId, by: company.userId, name: company.userName }, idempotencyKey: `studio.render:${mediaId}` }, client);
      await this.audit.record(client, { action: 'create', record: { type: 'studio_media', id: mediaId, label: name }, after: { kind: 'video', format, seconds: total, scenes: scenes.length, provider: provider!.id, fromScript: pieceId, reserved: price } });
      return mediaId;
    });
  }

  /**
   * The render sweeper (review fix): a render whose job the queue Failed without the handler's
   * last-failure path (the process died on its last try) or that was cancelled is marked Failed and
   * its reservation released. Only rows still queued or rendering, whose job is failed or cancelled.
   */
  async sweepFailedRenders(): Promise<number> {
    const { rows } = await this.database.pool.query<{ tenant_id: string; media_id: string }>(
      `SELECT tenant_id, payload->>'mediaId' AS media_id FROM platform.jobs
        WHERE type = $1 AND status IN ('failed', 'cancelled') AND tenant_id IS NOT NULL AND finished_at > now() - interval '2 days'`,
      [RENDER_JOB],
    );
    let swept = 0;
    for (const row of rows) {
      if (!isUuid(row.media_id)) continue;
      try {
        swept += await this.database.inTenant(row.tenant_id, async (client) => {
          const { rows: failed } = await client.query<{ name: string; status: string; reservation: string | null }>(
            `UPDATE studio.media m SET status = 'failed', error = 'render_failed', updated_at = now()
              WHERE m.id = $1 AND m.kind = 'video' AND m.status IN ('queued', 'rendering')
                AND EXISTS (SELECT 1 FROM platform.jobs j WHERE j.type = $2 AND j.tenant_id = m.tenant_id AND j.idempotency_key = 'studio.render:' || m.id::text AND j.status IN ('failed', 'cancelled'))
              RETURNING m.name, m.spec->>'reservation' AS reservation, 'failed' AS status`,
            [row.media_id, RENDER_JOB],
          );
          const media = failed[0];
          if (!media) return 0;
          if (media.reservation && isUuid(media.reservation)) await client.query(`UPDATE ai.calls SET outcome = 'failed', cost = 0, attempts = 1 WHERE id = $1 AND outcome = 'reserved'`, [media.reservation]);
          await this.audit.record(client, { action: 'update', record: { type: 'studio_media', id: row.media_id, label: media.name }, after: { status: 'failed', reason: 'render job stopped' } });
          return 1;
        });
      } catch (error) {
        this.logger.warn(`Sweeping render ${row.media_id} failed: ${(error as Error).message.split('\n')[0]}`);
      }
    }
    return swept;
  }

  /** The render job: draw the frames, render, check, store. Retried by the queue; the last failure settles the reservation. */
  async render(mediaId: string, tenantId: string, attempt: number): Promise<{ status: string }> {
    const row = await this.database.inTenant(tenantId, async (client) => (await client.query<{ id: string; brand_id: string; status: string; spec: VideoSpec; name: string }>(`SELECT id, brand_id, status, spec, name FROM studio.media WHERE id = $1 FOR UPDATE`, [mediaId])).rows[0]);
    if (!row || row.status === 'ready' || row.status === 'failed' || row.status === 'archived') return { status: row?.status ?? 'missing' };
    await this.database.inTenant(tenantId, (client) => client.query(`UPDATE studio.media SET status = 'rendering', updated_at = now() WHERE id = $1`, [mediaId]));
    const provider = this.provider;
    const started = performance.now();
    try {
      if (!provider || !provider.ready()) throw new Error('provider not ready');
      const spec = row.spec;
      const { width, height } = VIDEO_FORMATS[spec.format];
      const size = { width: Math.max(2, Math.round(width * (BANNERS.includes(spec.format) ? 1 : provider.scale))), height: Math.max(2, Math.round(height * (BANNERS.includes(spec.format) ? 1 : provider.scale))) };
      const drawn = await this.frames(tenantId, row.brand_id, spec, size);
      const video = await provider.render(drawn.frames, size);
      const checks = judge({ colourShare: drawn.colourShare, kitHasLogo: drawn.kitHasLogo, logoPlaced: drawn.logoPlaced, overlayContrast: drawn.worstContrast, largeText: false, textReasons: spec.textReasons ?? [], aiMark: true, sourceSmall: false });
      await this.database.inTenant(tenantId, async (client) => {
        await this.media.storeFile(client, mediaId, 'original', video.data, size.width, size.height);
        await this.media.storeFile(client, mediaId, 'poster', drawn.frames[0]!.png, size.width, size.height);
        await client.query(`UPDATE studio.media SET status = 'ready', checks = $2, width = $3, height = $4, error = NULL, updated_at = now() WHERE id = $1`, [mediaId, JSON.stringify(checks), size.width, size.height]);
        await this.audit.record(client, { action: 'update', record: { type: 'studio_media', id: mediaId, label: row.name }, after: { status: 'ready', check: checks.status, bytes: video.data.length, contentType: video.contentType } });
      });
      await this.gateway.settleSpend(tenantId, spec.reservation, { ok: true, cost: spec.price, latencyMs: Math.round(performance.now() - started) });
      return { status: 'ready' };
    } catch (error) {
      const last = attempt >= 3;
      this.logger.warn(`Render ${mediaId} failed (try ${attempt}): ${(error as Error).message}`);
      await this.database.inTenant(tenantId, async (client) => {
        await client.query(`UPDATE studio.media SET status = $2, error = $3, updated_at = now() WHERE id = $1`, [mediaId, last ? 'failed' : 'queued', 'render_failed']);
        if (last) await this.audit.record(client, { action: 'update', record: { type: 'studio_media', id: mediaId, label: row.name }, after: { status: 'failed', tries: attempt } });
      });
      if (last) {
        await this.gateway.settleSpend(tenantId, row.spec.reservation, { ok: false, cost: '0', latencyMs: Math.round(performance.now() - started) });
        return { status: 'failed' };
      }
      throw error;
    }
  }

  /** One frame per scene: background, on-screen text, captions, the logo first and last, the AI mark. */
  private async frames(tenantId: string, brandId: string, spec: VideoSpec, size: { width: number; height: number }) {
    const kit = await this.media.kitFor(tenantId, brandId);
    const background = spec.imageId
      ? await this.database.inTenant(tenantId, async (client) => (await client.query<{ data: Buffer }>(`SELECT data FROM studio.media_files WHERE media_id = $1 AND variant = 'base'`, [spec.imageId])).rows[0]?.data ?? null)
      : null;
    const logo = spec.logo ? await this.database.inTenant(tenantId, (client) => this.media.logoBytes(client, kit.logoAssetId)) : null;
    const painter = new PracticeImageProvider();
    const direction = directionOf(spec.language);
    const frames: Frame[] = [];
    let worst: number | null = null;
    for (const [index, scene] of spec.scenes.entries()) {
      const base = background ? await sharp(background, SHARP_INPUT).resize(size.width, size.height, { fit: 'cover' }).png().toBuffer() : await painter.generate({ prompt: scene.visual, width: size.width, height: size.height, style: 'flat', colours: kit.colours });
      const edge = index === 0 || index === spec.scenes.length - 1;
      const first = await compose(base, { overlay: scene.onScreenText ? { text: scene.onScreenText, position: scene.voiceover ? 'top' : 'center', colour: null } : null, logo: logo && edge ? { data: logo, position: 'top_end' } : null, aiMark: !scene.voiceover, direction });
      let png = first.data;
      let contrast = first.overlayContrast;
      if (scene.voiceover) {
        // Captions: every spoken line, at the bottom.
        const captioned = await compose(png, { overlay: { text: scene.voiceover.slice(0, 160), position: 'bottom', colour: null }, logo: null, aiMark: true, direction });
        png = captioned.data;
        contrast = Math.min(contrast ?? Infinity, captioned.overlayContrast ?? Infinity);
      }
      if (contrast !== null && Number.isFinite(contrast)) worst = worst === null ? contrast : Math.min(worst, contrast);
      frames.push({ png, seconds: scene.seconds });
    }
    const colourShare = await brandColourShare(frames[0]!.png, kit.colours);
    return { frames, colourShare, worstContrast: worst, kitHasLogo: Boolean(kit.logoAssetId), logoPlaced: Boolean(logo) };
  }
}

