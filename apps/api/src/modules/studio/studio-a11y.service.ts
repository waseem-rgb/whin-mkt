// M23-10: auto-accessibility actions. The alt text suggestion of a generated image or video is
// accepted, changed or dismissed (Undo for 30 s); one-click fixes: overlay text re-rendered in
// the brand colour that passes WCAG AA (a new image, the original stays), a WebVTT captions track
// for a video, a fresh alt text suggestion, and long sentences shortened by the Content agent as
// a new version of the piece. Every decision and fix is audited.
import { Inject, Injectable } from '@nestjs/common';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import type { Language } from '../../errors/messages.js';
import { AgentsService } from '../ai/agents.service.js';
import { AuditService } from '../audit/audit.service.js';
import { contrastRatio } from '../content/brand-kit-rules.js';
import { objectWithOnly } from '../contacts/contact-input.js';
import { can, type CompanyContext } from '../identity/session-context.js';
import { meanColour, type Overlay, overlayBox } from './image-compose.js';
import { AA_CONTRAST, ALT_MAX, altFor, LONG_SENTENCE, sentencesOf, webVtt } from './studio-a11y.js';
import { textsOf } from './studio-kinds.js';
import { type ContentLanguage, isContentLanguage } from './studio-languages.js';
import { ALT_UNDO_MS, StudioMediaService } from './studio-media.service.js';
import { StudioPiecesService } from './studio-pieces.service.js';
import { productRules, StudioWriterService, type WriteResult } from './studio-writer.service.js';

/** The overlay colour: the first brand colour that passes AA on the background, else black or white. */
export function passingColour(background: string, brandColours: string[]): string {
  const passing = brandColours.find((colour) => contrastRatio(colour, background) >= AA_CONTRAST);
  if (passing) return passing;
  return contrastRatio('#ffffff', background) >= contrastRatio('#111111', background) ? '#ffffff' : '#111111';
}

@Injectable()
export class StudioA11yService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(AgentsService) private readonly agents: AgentsService,
    @Inject(StudioMediaService) private readonly media: StudioMediaService,
    @Inject(StudioPiecesService) private readonly pieces: StudioPiecesService,
    @Inject(StudioWriterService) private readonly writer: StudioWriterService,
  ) {}

  /** POST /v1/studio/media/:id/alt { action: accept | edit | dismiss | undo, alt? } */
  async decideAlt(company: CompanyContext, id: string, bodyIn: unknown) {
    if (!can(company, 'content:edit')) throw ApiError.forbidden();
    const input = objectWithOnly(bodyIn, ['action', 'alt']);
    const action = input.action;
    if (!['accept', 'edit', 'dismiss', 'undo'].includes(action as string)) throw ApiError.invalidFields([{ field: 'action', code: 'invalid_choice' }]);
    let edited: Record<string, string> | null = null;
    if (action === 'edit') {
      const raw = input.alt;
      const entries = raw && typeof raw === 'object' && !Array.isArray(raw) ? Object.entries(raw as Record<string, unknown>) : [];
      const clean = entries.filter(([code, value]) => isContentLanguage(code) && typeof value === 'string').map(([code, value]) => [code, (value as string).replace(/[<>{}]/g, '').replace(/\s+/g, ' ').trim()] as const);
      if (!clean.length || clean.every(([, value]) => !value)) throw ApiError.invalidFields([{ field: 'alt', code: 'field_required' }]);
      if (clean.some(([, value]) => value.length > ALT_MAX)) throw ApiError.invalidFields([{ field: 'alt', code: 'field_too_long' }]);
      edited = Object.fromEntries(clean.filter(([, value]) => value));
    }
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.media.findRow(client, company, id, true);
      if (row.kind === 'voice' || row.status === 'archived') throw new ApiError(409, 'studio_media_archived');
      if (action === 'undo') {
        if (!row.alt_previous || !row.alt_changed_at || Date.now() - row.alt_changed_at.getTime() > ALT_UNDO_MS) throw new ApiError(409, 'studio_alt_undo_expired');
        await client.query(`UPDATE studio.media SET alt = $2, alt_state = $3, alt_previous = NULL, alt_changed_at = NULL, updated_by = $4, updated_by_name = $5, updated_at = now() WHERE id = $1`, [
          id,
          row.alt_previous.alt ? JSON.stringify(row.alt_previous.alt) : null,
          row.alt_previous.state,
          company.userId,
          company.userName,
        ]);
        await this.audit.record(client, { action: 'update', record: { type: 'studio_media', id, label: row.name }, before: { altState: row.alt_state }, after: { altState: row.alt_previous.state, undone: true } });
        return;
      }
      if (action !== 'edit' && !row.alt) throw new ApiError(409, 'studio_alt_none');
      const state = action === 'accept' ? 'accepted' : action === 'edit' ? 'edited' : 'dismissed';
      const alt = action === 'edit' ? edited : row.alt;
      await client.query(`UPDATE studio.media SET alt = $2, alt_state = $3, alt_previous = $4, alt_changed_at = now(), updated_by = $5, updated_by_name = $6, updated_at = now() WHERE id = $1`, [
        id,
        alt ? JSON.stringify(alt) : null,
        state,
        JSON.stringify({ alt: row.alt, state: row.alt_state }),
        company.userId,
        company.userName,
      ]);
      await this.audit.record(client, { action: 'update', record: { type: 'studio_media', id, label: row.name }, before: { altState: row.alt_state }, after: { altState: state, ...(alt ? { alt: Object.keys(alt).join(', ') } : {}) } });
    });
    return this.media.get(company, id);
  }

  /** POST /v1/studio/media/:id/fix { fix: alt | contrast | captions } */
  async fixMedia(company: CompanyContext, id: string, bodyIn: unknown) {
    if (!can(company, 'content:edit')) throw ApiError.forbidden();
    const input = objectWithOnly(bodyIn, ['fix']);
    const fix = input.fix;
    if (!['alt', 'contrast', 'captions'].includes(fix as string)) throw ApiError.invalidFields([{ field: 'fix', code: 'invalid_choice' }]);
    const row = await this.database.inTenant(company.tenantId, (client) => this.media.findRow(client, company, id));
    if (row.kind === 'voice' || row.status !== 'ready') throw new ApiError(409, 'studio_fix_not_needed');
    const spec = row.spec as { prompt?: string; instruction?: string; title?: string; overlay?: Overlay | null; logo?: string; language?: ContentLanguage; scenes?: { voiceover: string; seconds: number; onScreenText?: string }[] };
    const language = spec.language && isContentLanguage(spec.language) ? spec.language : 'en';

    if (fix === 'contrast') {
      if (row.kind !== 'image' || !spec.overlay?.text) throw new ApiError(409, 'studio_fix_not_needed');
      const kit = await this.media.kitFor(company.tenantId, row.brand_id);
      const base = await this.database.inTenant(company.tenantId, async (client) => (await client.query<{ data: Buffer; width: number | null; height: number | null }>(`SELECT data, width, height FROM studio.media_files WHERE media_id = $1 AND variant = 'base'`, [id])).rows[0]);
      if (!base) throw new ApiError(409, 'studio_fix_not_needed');
      const width = base.width ?? row.width ?? 1;
      const height = base.height ?? row.height ?? 1;
      const box = overlayBox(width, height, spec.overlay.position);
      const behind = await meanColour(base.data, { left: 0, top: Math.max(0, box.top), width, height: Math.max(1, Math.min(box.height, height - box.top)) });
      const colour = passingColour(behind, kit.colours);
      const made = await this.media.edit(company, id, { overlay: { text: spec.overlay.text, position: spec.overlay.position, colour }, logo: spec.logo ?? 'none' });
      await this.database.inTenant(company.tenantId, (client) =>
        this.audit.record(client, { action: 'update', record: { type: 'studio_media', id, label: row.name }, after: { accessibilityFix: 'contrast', colour, ratio: contrastRatio(colour, behind).toFixed(2), newImage: made.id } }),
      );
      return made;
    }

    await this.database.inTenant(company.tenantId, async (client) => {
      if (fix === 'captions') {
        const scenes = Array.isArray(spec.scenes) ? spec.scenes : [];
        if (row.kind !== 'video' || !scenes.some((scene) => scene.voiceover?.trim())) throw new ApiError(409, 'studio_fix_not_needed');
        const vtt = Buffer.from(webVtt(scenes), 'utf8');
        await this.media.storeFile(client, id, 'captions', vtt, null, null, 'text/vtt');
        await this.audit.record(client, { action: 'update', record: { type: 'studio_media', id, label: row.name }, after: { accessibilityFix: 'captions', cues: scenes.filter((scene) => scene.voiceover?.trim()).length } });
        return;
      }
      const described = row.kind === 'video' ? spec.title || row.name : spec.prompt || spec.instruction || row.name;
      const overlay = row.kind === 'video' ? (spec.scenes?.[0]?.onScreenText ?? null) : (spec.overlay?.text ?? null);
      const alt = altFor(row.kind as 'image' | 'video', described, overlay || null, language);
      await client.query(`UPDATE studio.media SET alt = $2, alt_state = 'suggested', alt_previous = $3, alt_changed_at = now(), updated_by = $4, updated_by_name = $5, updated_at = now() WHERE id = $1`, [
        id,
        JSON.stringify(alt),
        JSON.stringify({ alt: row.alt, state: row.alt_state }),
        company.userId,
        company.userName,
      ]);
      await this.audit.record(client, { action: 'update', record: { type: 'studio_media', id, label: row.name }, before: { altState: row.alt_state }, after: { accessibilityFix: 'alt', altState: 'suggested' } });
    });
    return this.media.get(company, id);
  }

  /**
   * POST /v1/studio/pieces/:id/fix { fix: shorten }: the Content agent rewrites the piece with
   * shorter sentences as a new version (Draft, AI chip). Charged as one write action.
   */
  async fixPiece(company: CompanyContext, uiLanguage: Language, id: string, bodyIn: unknown): Promise<WriteResult> {
    if (!can(company, 'content:edit') || !can(company, 'agents:use')) throw ApiError.forbidden();
    const input = objectWithOnly(bodyIn, ['fix']);
    if (input.fix !== 'shorten') throw ApiError.invalidFields([{ field: 'fix', code: 'invalid_choice' }]);
    const piece = await this.database.inTenant(company.tenantId, (client) => this.pieces.find(client, company, id));
    if (piece.status === 'archived') throw new ApiError(409, 'studio_piece_archived');
    const brand = await this.writer.brandFor(company, piece.brand_id);
    await this.agents.ensureDailyRoom(company, 'content', 1);
    await this.agents.ensureFeature(company, 'content', 'studio.fix');
    const text = textsOf(piece.kind, piece.body).filter(Boolean).join('\n').slice(0, 3000);
    const long = sentencesOf(text).filter((sentence) => sentence.split(/\s+/).length > LONG_SENTENCE).length;
    const storedBrief = await this.agents.maskForStorage(company, { goal: `Shorter sentences for "${piece.name}"`.slice(0, 200) });
    // M23-02: a product description keeps its facts rule and parts (review fix).
    const rules = productRules(piece);
    const result = await this.writer.writeOne(company, uiLanguage, {
      brandId: brand.id,
      brandName: brand.name,
      kind: piece.kind,
      language: piece.language as ContentLanguage,
      request: [
        `Rewrite the piece given as data (current_piece) so it is easier to read: sentences of at most 20 words, plain everyday words, one idea per sentence.`,
        `It has ${long} sentences over ${LONG_SENTENCE} words. Keep its offer, facts, structure and tone; change nothing else.`,
        piece.kind === 'product_description' ? `Product: ${piece.name}` : '',
      ]
        .filter(Boolean)
        .join('\n'),
      storedBrief,
      name: piece.name,
      context: [{ label: 'current_piece', text }],
      versionOf: piece.id,
      source: piece.source ?? null,
      extraChecks: rules.extraChecks,
      shapeBody: rules.shapeBody,
      instructions: rules.instructions,
    });
    if (result.status === 'created') {
      await this.database.inTenant(company.tenantId, (client) =>
        this.audit.record(client, { action: 'update', record: { type: 'studio_piece', id: piece.id, label: piece.name }, after: { accessibilityFix: 'shorten', version: result.version } }),
      );
    }
    return result;
  }
}
