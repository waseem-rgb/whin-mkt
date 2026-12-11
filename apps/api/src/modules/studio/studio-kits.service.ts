// M23-11: the one-click campaign kit. From one brief (goal, audience, offer, key points), a brand
// and a language, Make campaign kit drafts an email, a landing page, WhatsApp, SMS and push as
// Draft templates (the approval workflow applies), a hero image in 10 ad sizes, a 4-card carousel
// with captions and a reel rendered through the job queue — each with its brand check,
// accessibility check and predicted score where a model exists. Before anything starts it checks
// the Content agent switch, its daily action cap, the person's limits and the AI budget for the
// whole kit, and refuses up front saying what is short. The kit runs in this process in three
// lanes (templates; hero then reel and carousel) and records when it started and finished; an item
// not ready 60 seconds after the start shows as timed out with Retry. Nothing is sent or approved.
import { Inject, Injectable, Logger } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { type Language, messageIn } from '../../errors/messages.js';
import { AgentsService } from '../ai/agents.service.js';
import { AiGateway } from '../ai/ai-gateway.js';
import { maskPersonalData } from '../ai/redaction.js';
import { peekUse } from '../ai/ai-scope.js';
import { AuditService } from '../audit/audit.service.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { ContentDraftService } from '../content/content-draft.service.js';
import { can, type CompanyContext, mayUseBrand } from '../identity/session-context.js';
import { type AdFormat } from './image-compose.js';
import { type A11yStatus, checkPieceA11y } from './studio-a11y.js';
import { StudioMediaService } from './studio-media.service.js';
import { wordsOf } from './studio-memory.service.js';
import { StudioScoresService } from './studio-scores.service.js';
import { StudioVideoService } from './studio-video.service.js';

export const KIT_LANGUAGES = ['en', 'ar', 'hi'] as const;
export const KIT_TEMPLATES = ['email', 'landing_page', 'whatsapp', 'sms', 'push'] as const;
export const KIT_KEYS = [...KIT_TEMPLATES, 'hero', 'carousel', 'reel'] as const;
export type KitKey = (typeof KIT_KEYS)[number];
/** The hero image's 10 ad sizes (of the 12 the studio knows: the two smallest banners are left out). */
export const KIT_SIZES: readonly AdFormat[] = ['meta_square', 'meta_portrait', 'story', 'landscape', 'linkedin', 'youtube_thumbnail', 'display_300x250', 'display_336x280', 'display_300x600', 'display_728x90'];
export const KIT_DEADLINE_MS = 60_000;
export const CAROUSEL_CARDS = 4;
const REEL_SECONDS = 3;
const IMAGES = 1 + CAROUSEL_CARDS;

export type KitItemStatus = 'queued' | 'running' | 'ready' | 'failed' | 'timed_out';
type ItemRow = { kit_id: string; key: KitKey; status: KitItemStatus; result: Record<string, unknown>; error: string | null; started_at: Date | null; finished_at: Date | null; attempts: number };
type KitRow = {
  id: string;
  brand_id: string;
  brand_name: string;
  name: string;
  language: string;
  brief: { goal: string; audience: string; offer: string; keyPoints: string };
  status: 'running' | 'ready' | 'partial' | 'failed';
  estimate: string;
  started_at: Date;
  finished_at: Date | null;
  elapsed_ms: number | null;
  created_by: string | null;
  created_by_name: string;
};
export type KitBrief = KitRow['brief'];
type Shortage = { check: string; need?: number | string; have?: number | string; feature?: string };

const clean = (value: unknown, max: number) => (typeof value === 'string' ? value.replace(/[<>{}]/g, '').replace(/[ \t]+/g, ' ').trim() : '').slice(0, max + 1);
const worst = (list: (string | null | undefined)[]): string | null => {
  const present = list.filter((value): value is string => Boolean(value));
  if (!present.length) return null;
  for (const level of ['block', 'fail', 'warn']) if (present.includes(level)) return level;
  return 'pass';
};

/** The carousel's 4 captions and the reel's lines: the key points first, then the offer, goal and audience. */
export function captionsOf(brief: KitBrief, brandName: string): string[] {
  const points = brief.keyPoints
    .split(/\n|;|•|(?<=[.!?])\s+/u)
    .map((line) => line.replace(/^[-*\d.)\s]+/u, '').trim())
    .filter((line) => line.length >= 3);
  const out: string[] = [];
  for (const line of [...points, brief.offer, brief.goal, brief.audience, brandName]) {
    const caption = line.trim().slice(0, 80);
    if (caption && !out.some((known) => known.toLowerCase() === caption.toLowerCase())) out.push(caption);
    if (out.length === CAROUSEL_CARDS) break;
  }
  while (out.length < CAROUSEL_CARDS) out.push(brandName.slice(0, 80));
  return out;
}

@Injectable()
export class StudioKitsService {
  private readonly logger = new Logger('StudioKits');
  /** Kits running in this process (tests wait for them). */
  private readonly running = new Map<string, Promise<void>>();
  /**
   * The brief as typed (emails and phone numbers removed), for the kit's runs in this process. The
   * stored brief is masked like every studio brief (known contact names too, which can hit everyday
   * words); a run after a restart uses the stored one.
   */
  private readonly typed = new Map<string, KitBrief>();

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(AgentsService) private readonly agents: AgentsService,
    @Inject(AiGateway) private readonly gateway: AiGateway,
    @Inject(ContentDraftService) private readonly drafts: ContentDraftService,
    @Inject(StudioMediaService) private readonly media: StudioMediaService,
    @Inject(StudioVideoService) private readonly video: StudioVideoService,
    @Inject(StudioScoresService) private readonly scores: StudioScoresService,
  ) {}

  /** Tests: wait until the kit's lanes in this process are done. */
  async settled(id: string): Promise<void> {
    await this.running.get(id);
  }

  // ------------------------------------------------------------------ reading

  private async rows(client: pg.PoolClient, id: string) {
    const kit = (await client.query<KitRow>(`SELECT k.*, k.estimate::text AS estimate, b.name AS brand_name FROM studio.kits k JOIN tenant.brands b ON b.id = k.brand_id WHERE k.id = $1`, [id])).rows[0];
    const items = (await client.query<ItemRow>(`SELECT * FROM studio.kit_items WHERE kit_id = $1 ORDER BY sort`, [id])).rows;
    return { kit, items };
  }

  private kitOut(kit: KitRow, items: ItemRow[], company: CompanyContext) {
    const now = Date.now();
    const overdue = kit.started_at.getTime() + KIT_DEADLINE_MS;
    return {
      id: kit.id,
      brandId: kit.brand_id,
      brandName: kit.brand_name,
      name: kit.name,
      language: kit.language,
      brief: kit.brief,
      status: kit.status,
      estimate: kit.estimate,
      startedAt: kit.started_at.toISOString(),
      finishedAt: kit.finished_at?.toISOString() ?? null,
      elapsedMs: kit.elapsed_ms ?? (kit.finished_at ? null : now - kit.started_at.getTime()),
      deadlineMs: KIT_DEADLINE_MS,
      createdBy: kit.created_by_name,
      items: items.map((item) => ({
        key: item.key,
        // Still going after the minute: shown as timed out (the lane may still finish it).
        status: (item.status === 'queued' || item.status === 'running') && now > overdue ? 'timed_out' : item.status,
        result: item.result,
        error: item.error,
        attempts: item.attempts,
        startedAt: item.started_at?.toISOString() ?? null,
        finishedAt: item.finished_at?.toISOString() ?? null,
      })),
      can: { retry: can(company, 'content:edit') && can(company, 'agents:use') },
    };
  }

  /** GET /v1/studio/kits */
  async list(company: CompanyContext) {
    if (!can(company, 'content:view')) throw ApiError.forbidden();
    return this.database.inTenant(company.tenantId, async (client) => {
      const { rows } = await client.query<KitRow & { ready: number; total: number }>(
        `SELECT k.*, k.estimate::text AS estimate, b.name AS brand_name,
                (SELECT count(*)::int FROM studio.kit_items i WHERE i.kit_id = k.id AND i.status = 'ready') AS ready,
                (SELECT count(*)::int FROM studio.kit_items i WHERE i.kit_id = k.id) AS total
           FROM studio.kits k JOIN tenant.brands b ON b.id = k.brand_id
          WHERE ($1::uuid[] IS NULL OR k.brand_id = ANY($1::uuid[])) ORDER BY k.started_at DESC LIMIT 100`,
        [company.brandIds ?? null],
      );
      return {
        items: rows.map((row) => ({ id: row.id, name: row.name, brandName: row.brand_name, language: row.language, status: row.status, ready: row.ready, total: row.total, startedAt: row.started_at.toISOString(), elapsedMs: row.elapsed_ms, createdBy: row.created_by_name })),
        can: { make: can(company, 'content:edit') && can(company, 'agents:use') },
      };
    });
  }

  /** GET /v1/studio/kits/:id: the kit with each item's status, refreshed from the reel's render. */
  async get(company: CompanyContext, id: string) {
    if (!can(company, 'content:view')) throw ApiError.forbidden();
    if (!isUuid(id)) throw ApiError.notFound();
    await this.followReel(company, id);
    return this.database.inTenant(company.tenantId, async (client) => {
      const { kit, items } = await this.rows(client, id);
      if (!kit || !mayUseBrand(company, kit.brand_id)) throw ApiError.notFound();
      return this.kitOut(kit, items, company);
    });
  }

  // ------------------------------------------------------------------ before anything starts

  /** Every shortage for the whole kit, or none: the agent, today's cap, the person's limits, the providers, the budget. */
  async shortages(company: CompanyContext): Promise<{ short: Shortage[]; estimate: string }> {
    const short: Shortage[] = [];
    try {
      await this.agents.ensureDailyRoom(company, 'content', KIT_TEMPLATES.length);
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      short.push(error.code === 'agent_daily_cap' ? { check: 'daily_actions', need: KIT_TEMPLATES.length } : { check: error.code === 'agent_off' ? 'agent_off' : error.code });
    }
    for (const [feature, need] of [['content.draft', KIT_TEMPLATES.length], ['studio.image', IMAGES], ['studio.video', 1]] as const) {
      const left = await peekUse(this.database.pool, company, feature);
      if (left < need) short.push({ check: 'person_limit', feature, need, have: left });
    }
    const image = this.media.imageProvider;
    const video = this.video.videoProvider;
    if (!image || !image.ready()) short.push({ check: 'image_provider' });
    if (!video || !video.ready()) short.push({ check: 'video_provider' });
    const mediaCost = (image ? Number(image.price) * IMAGES : 0) + (video ? Number(video.price(CAROUSEL_CARDS * REEL_SECONDS)) : 0);
    const room = await this.gateway.kitRoom(company.tenantId, KIT_TEMPLATES.length * 3);
    const estimate = (mediaCost + Number(room.text)).toFixed(4);
    if (Number(estimate) > Number(room.left)) short.push({ check: 'budget', need: estimate, have: room.left });
    return { short, estimate };
  }

  // ------------------------------------------------------------------ making

  /** POST /v1/studio/kits { brandId, language, brief: { goal, audience?, offer?, keyPoints? }, name? } */
  async make(company: CompanyContext, uiLanguage: Language, bodyIn: unknown) {
    if (!can(company, 'content:edit') || !can(company, 'agents:use')) throw ApiError.forbidden();
    const input = objectWithOnly(bodyIn, ['brandId', 'language', 'brief', 'name']);
    const problems: FieldProblem[] = [];
    const briefIn = input.brief && typeof input.brief === 'object' && !Array.isArray(input.brief) ? (input.brief as Record<string, unknown>) : {};
    const brief: KitBrief = { goal: clean(briefIn.goal, 300), audience: clean(briefIn.audience, 300), offer: clean(briefIn.offer, 300), keyPoints: clean(briefIn.keyPoints, 1000) };
    if (!brief.goal) problems.push({ field: 'brief.goal', code: 'field_required' });
    for (const [field, max] of [['goal', 300], ['audience', 300], ['offer', 300], ['keyPoints', 1000]] as const) if (brief[field].length > max) problems.push({ field: `brief.${field}`, code: 'field_too_long' });
    if (!(KIT_LANGUAGES as readonly unknown[]).includes(input.language)) problems.push({ field: 'language', code: input.language === undefined ? 'field_required' : 'invalid_choice' });
    const name = clean(input.name, 120) || brief.goal.slice(0, 120);
    if (problems.length) throw ApiError.invalidFields(problems);
    const brand = await this.media.brandFor(company, input.brandId);
    const language = input.language as (typeof KIT_LANGUAGES)[number];

    const { short, estimate } = await this.shortages(company);
    if (short.length) throw new ApiError(409, 'studio_kit_short', [], {}, { short });

    // Stored masked, as studio briefs are (WD-36): emails, phone numbers
    // and known contact names never sit in the kit, its templates' names or its media.
    const masked = await this.agents.maskForStorage(company, { ...brief, name: name.slice(0, 120) });
    const storedBrief: KitBrief = { goal: masked.goal.slice(0, 300), audience: masked.audience.slice(0, 300), offer: masked.offer.slice(0, 300), keyPoints: masked.keyPoints.slice(0, 1000) };
    const storedName = masked.name.slice(0, 120) || storedBrief.goal.slice(0, 120);
    const id = await this.database.inTenant(company.tenantId, async (client) => {
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO studio.kits (brand_id, name, language, brief, estimate, created_by, created_by_name) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
        [brand.id, storedName, language, JSON.stringify(storedBrief), estimate, company.userId, company.userName],
      );
      const kitId = rows[0]!.id;
      for (const [sort, key] of KIT_KEYS.entries()) await client.query(`INSERT INTO studio.kit_items (kit_id, key, sort) VALUES ($1, $2, $3)`, [kitId, key, sort]);
      await this.audit.record(client, { action: 'create', record: { type: 'studio_kit', id: kitId, label: storedName }, after: { brandId: brand.id, language, items: KIT_KEYS.join(', '), estimate } });
      return kitId;
    });
    this.typed.set(id, maskPersonalData(brief) as KitBrief);
    if (this.typed.size > 500) this.typed.delete(this.typed.keys().next().value!);
    this.start(company, uiLanguage, id, [...KIT_KEYS]);
    return this.get(company, id);
  }

  /** POST /v1/studio/kits/:id/items/:key/retry: a failed or timed-out item again (the up-front checks apply). */
  async retry(company: CompanyContext, uiLanguage: Language, id: string, key: string) {
    if (!can(company, 'content:edit') || !can(company, 'agents:use')) throw ApiError.forbidden();
    if (!(KIT_KEYS as readonly string[]).includes(key)) throw ApiError.notFound();
    const current = await this.get(company, id);
    const item = current.items.find((entry) => entry.key === key)!;
    if (item.status !== 'failed' && item.status !== 'timed_out') throw new ApiError(409, 'studio_kit_not_retryable');
    if (this.running.has(id) && item.status !== 'timed_out') throw new ApiError(409, 'studio_kit_not_retryable');
    const { short } = await this.shortages(company);
    if (short.length) throw new ApiError(409, 'studio_kit_short', [], {}, { short });
    await this.database.inTenant(company.tenantId, async (client) => {
      await client.query(`UPDATE studio.kits SET status = 'running', started_at = now(), finished_at = NULL, elapsed_ms = NULL WHERE id = $1`, [id]);
      await client.query(`UPDATE studio.kit_items SET status = 'queued', error = NULL, attempts = attempts + 1 WHERE kit_id = $1 AND key = $2`, [id, key]);
      await this.audit.record(client, { action: 'update', record: { type: 'studio_kit', id, label: current.name }, after: { retried: key } });
    });
    this.start(company, uiLanguage, id, [key as KitKey]);
    return this.get(company, id);
  }

  private start(company: CompanyContext, uiLanguage: Language, id: string, keys: KitKey[]): void {
    const before = this.running.get(id) ?? Promise.resolve();
    const run = before
      .then(() => this.run(company, uiLanguage, id, keys))
      .catch((error: unknown) => this.logger.warn(`A campaign kit stopped: ${(error as Error).message.split('\n')[0]}`))
      .finally(() => {
        if (this.running.get(id) === run) this.running.delete(id);
      });
    this.running.set(id, run);
  }

  private async setItem(company: CompanyContext, id: string, key: KitKey, status: KitItemStatus, result: Record<string, unknown> = {}, error: string | null = null) {
    await this.database.inTenant(company.tenantId, (client) =>
      client.query(
        `UPDATE studio.kit_items SET status = $3, result = result || $4::jsonb, error = $5,
            started_at = CASE WHEN $3 = 'running' THEN now() ELSE started_at END,
            finished_at = CASE WHEN $3 IN ('ready', 'failed', 'timed_out') THEN now() ELSE NULL END
          WHERE kit_id = $1 AND key = $2`,
        [id, key, status, JSON.stringify(result), error],
      ),
    );
  }

  /** Runs one item; a refusal or error marks it failed with the reason (the other items go on). */
  private async attempt(company: CompanyContext, uiLanguage: Language, id: string, key: KitKey, work: () => Promise<Record<string, unknown>>) {
    await this.setItem(company, id, key, 'running');
    try {
      const result = await work();
      await this.setItem(company, id, key, result.pending ? 'running' : 'ready', result);
      return result;
    } catch (error) {
      const code = error instanceof ApiError ? error.code : 'internal_error';
      if (!(error instanceof ApiError)) this.logger.warn(`A campaign kit item failed: ${(error as Error).message.split('\n')[0]}`);
      await this.setItem(company, id, key, 'failed', {}, messageIn(code, uiLanguage));
      return null;
    }
  }

  private async run(company: CompanyContext, uiLanguage: Language, id: string, keysIn: KitKey[]): Promise<void> {
    const { kit, items, reelMedia } = await this.database.inTenant(company.tenantId, async (client) => {
      const read = await this.rows(client, id);
      const reelId = read.items.find((item) => item.key === 'reel')?.result.mediaId;
      const media = typeof reelId === 'string' && isUuid(reelId) ? ((await client.query<{ status: string }>('SELECT status FROM studio.media WHERE id = $1', [reelId])).rows[0]?.status ?? null) : null;
      return { ...read, reelMedia: media };
    });
    if (!kit) return;
    kit.brief = this.typed.get(id) ?? kit.brief;
    // A retry runs after the lanes still going in this process (start chains it): what they made
    // meanwhile is never made (or charged) again — a ready item, or a reel whose render is still
    // queued, rendering or ready (it is followed instead).
    const reelAlive = reelMedia === 'queued' || reelMedia === 'rendering' || reelMedia === 'ready';
    const keys = keysIn.filter((key) => items.find((item) => item.key === key)?.status !== 'ready' && !(key === 'reel' && reelAlive));
    const brand = { id: kit.brand_id, name: kit.brand_name };
    const captions = captionsOf(kit.brief, brand.name);
    const heroId = () => items.find((item) => item.key === 'hero')?.result.mediaId as string | undefined;

    // Lane 1: the five templates, one after another (each is one Content agent action).
    const templates = (async () => {
      for (const channel of KIT_TEMPLATES) {
        if (!keys.includes(channel)) continue;
        await this.attempt(company, uiLanguage, id, channel, () => this.template(company, uiLanguage, kit, channel));
      }
    })();

    // Lane 2: the hero image in 10 sizes, then the reel (queued with the hero as its picture) and the carousel.
    const visuals = (async () => {
      let hero = heroId() ?? null;
      if (keys.includes('hero')) {
        const made = await this.attempt(company, uiLanguage, id, 'hero', () => this.hero(company, kit, captions));
        hero = (made?.mediaId as string | undefined) ?? null;
      }
      const reel = keys.includes('reel') ? this.attempt(company, uiLanguage, id, 'reel', () => this.reel(company, kit, captions, hero)) : Promise.resolve(null);
      if (keys.includes('carousel')) await this.attempt(company, uiLanguage, id, 'carousel', () => this.carousel(company, kit, captions));
      const queued = await reel;
      if (queued?.mediaId) await this.waitForReel(company, id);
      else if (keysIn.includes('reel') && reelAlive) await this.waitForReel(company, id);
    })();

    await Promise.all([templates, visuals]);
    await this.finish(company, id);
  }

  private async template(company: CompanyContext, uiLanguage: Language, kit: KitRow, channel: (typeof KIT_TEMPLATES)[number]) {
    const { results } = await this.drafts.draft(company, uiLanguage, {
      brandId: kit.brand_id,
      channel,
      languages: [kit.language],
      brief: { goal: kit.brief.goal, ...(kit.brief.audience && { audience: kit.brief.audience }), ...(kit.brief.offer && { offer: kit.brief.offer }), ...(kit.brief.keyPoints && { keyPoints: kit.brief.keyPoints }) },
      name: `${kit.name} · ${channel}`.slice(0, 120),
    });
    const result = results[0];
    if (!result || result.status !== 'created') throw new ApiError(409, 'studio_kit_item_failed');
    const body = await this.database.inTenant(company.tenantId, async (client) => (await client.query<{ body: unknown }>(`SELECT body FROM content.item_versions WHERE item_id = $1 ORDER BY version DESC LIMIT 1`, [result.templateId])).rows[0]?.body);
    const a11y = checkPieceA11y(channel === 'landing_page' ? 'landing_page' : 'ad_copy', kit.language as 'en', [wordsOf(body ?? {})]);
    let score: Record<string, unknown> | null = null;
    if (channel === 'email' || channel === 'whatsapp' || channel === 'sms') {
      const scored = await this.scores.score(company, { templateId: result.templateId });
      score = scored.available ? { rate: scored.rate, low: scored.low, high: scored.high, percentile: scored.percentile, beatsNaive: scored.beatsNaive } : { available: false, reason: 'reason' in scored.model ? scored.model.reason : 'none' };
    }
    return { templateId: result.templateId, runId: result.runId, brand: result.warnings.length ? 'warn' : 'pass', fixes: result.fixes.length, a11y: a11y.status, a11yIssues: a11y.results.filter((r) => r.status !== 'pass').map((r) => r.code), score };
  }

  private async hero(company: CompanyContext, kit: KitRow, captions: string[]) {
    const made = await this.media.generate(company, {
      brandId: kit.brand_id,
      prompt: `${kit.brief.goal}. ${kit.brief.offer}`.slice(0, 400),
      style: 'photo',
      aspect: 'square',
      overlay: { text: (kit.brief.offer || captions[0] || kit.name).slice(0, 120), position: 'bottom' },
      language: kit.language,
      name: `${kit.name} · hero`.slice(0, 120),
    });
    await this.media.formats(company, made.id, KIT_SIZES);
    const ready = await this.media.get(company, made.id);
    return { mediaId: made.id, sizes: KIT_SIZES.length, brand: (ready.checks as { status?: string }).status ?? null, a11y: ready.a11y?.status ?? null };
  }

  private async carousel(company: CompanyContext, kit: KitRow, captions: string[]) {
    const ids: string[] = [];
    const brand: (string | null)[] = [];
    const a11y: (A11yStatus | null)[] = [];
    for (const [index, caption] of captions.entries()) {
      const made = await this.media.generate(company, {
        brandId: kit.brand_id,
        prompt: `${kit.brief.goal}. ${caption}`.slice(0, 400),
        style: 'photo',
        aspect: 'square',
        overlay: { text: caption.slice(0, 120), position: 'bottom' },
        language: kit.language,
        name: `${kit.name} · card ${index + 1}`.slice(0, 120),
      });
      ids.push(made.id);
      brand.push((made.checks as { status?: string }).status ?? null);
      a11y.push(made.a11y?.status ?? null);
    }
    return { mediaIds: ids, captions, brand: worst(brand), a11y: worst(a11y) };
  }

  private async reel(company: CompanyContext, kit: KitRow, captions: string[], heroId: string | null) {
    const queued = await this.video.create(company, {
      brandId: kit.brand_id,
      format: 'reel',
      brief: { lines: captions, secondsPerLine: REEL_SECONDS, title: kit.name.slice(0, 90) },
      language: kit.language,
      ...(heroId ? { imageId: heroId } : {}),
      name: `${kit.name} · reel`.slice(0, 120),
    });
    return { mediaId: queued.id, pending: true };
  }

  /** The reel renders through the job queue: follow it until ready or failed, at most until the minute is up. */
  private async waitForReel(company: CompanyContext, id: string): Promise<void> {
    const kit = await this.database.inTenant(company.tenantId, async (client) => (await client.query<{ started_at: Date }>('SELECT started_at FROM studio.kits WHERE id = $1', [id])).rows[0]);
    const deadline = (kit?.started_at.getTime() ?? Date.now()) + KIT_DEADLINE_MS;
    while (Date.now() < deadline) {
      if (await this.followReel(company, id)) return;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }

  /** The reel item follows its video's render; true when it is final. */
  private async followReel(company: CompanyContext, id: string): Promise<boolean> {
    const row = await this.database.inTenant(company.tenantId, async (client) =>
      (
        await client.query<{ status: KitItemStatus; media_id: string | null; media_status: string | null }>(
          `SELECT i.status, i.result->>'mediaId' AS media_id, m.status AS media_status FROM studio.kit_items i LEFT JOIN studio.media m ON m.id = (i.result->>'mediaId')::uuid WHERE i.kit_id = $1 AND i.key = 'reel'`,
          [id],
        )
      ).rows[0],
    );
    if (!row?.media_id) return row ? row.status === 'ready' || row.status === 'failed' : true;
    if (row.status === 'ready' || row.status === 'failed') return true;
    if (row.media_status === 'ready') {
      const video = await this.media.get(company, row.media_id);
      await this.setItem(company, id, 'reel', 'ready', { pending: false, brand: (video.checks as { status?: string }).status ?? null, a11y: video.a11y?.status ?? null });
      await this.finishIfDone(company, id);
      return true;
    }
    if (row.media_status === 'failed') {
      await this.setItem(company, id, 'reel', 'failed', { pending: false }, null);
      await this.finishIfDone(company, id);
      return true;
    }
    return false;
  }

  private async finishIfDone(company: CompanyContext, id: string): Promise<void> {
    if (this.running.has(id)) return;
    await this.finish(company, id);
  }

  /** The kit's outcome: ready when every item is, partial when some are, failed when none (audited once per run). */
  private async finish(company: CompanyContext, id: string): Promise<void> {
    await this.database.inTenant(company.tenantId, async (client) => {
      const kit = (await client.query<KitRow>('SELECT * FROM studio.kits WHERE id = $1 FOR UPDATE', [id])).rows[0];
      if (!kit) return;
      const items = (await client.query<ItemRow>('SELECT * FROM studio.kit_items WHERE kit_id = $1', [id])).rows;
      // Past the minute, what is not ready yet is timed out (Retry); the render may still finish it.
      const overdue = Date.now() > kit.started_at.getTime() + KIT_DEADLINE_MS;
      if (overdue) await client.query(`UPDATE studio.kit_items SET status = 'timed_out', finished_at = now() WHERE kit_id = $1 AND status IN ('queued', 'running')`, [id]);
      const open = items.filter((item) => item.status === 'queued' || item.status === 'running').length;
      if (open && !overdue) return;
      const ready = items.filter((item) => item.status === 'ready').length;
      const status = ready === items.length ? 'ready' : ready === 0 ? 'failed' : 'partial';
      if (kit.finished_at && kit.status === status) return;
      await client.query(`UPDATE studio.kits SET status = $2, finished_at = now(), elapsed_ms = (extract(epoch FROM now() - started_at) * 1000)::int WHERE id = $1`, [id, status]);
      await this.audit.record(client, {
        action: 'update',
        record: { type: 'studio_kit', id, label: kit.name },
        after: { status, ready, items: items.length, failed: items.filter((item) => item.status === 'failed').map((item) => item.key).join(', ') || null },
      });
    });
  }
}
