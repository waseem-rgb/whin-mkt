// M23-05: voice-overs from a video script's voice-over lines or from text (up to 3,000 characters),
// in a chosen language, stock voice and speed. The provider must speak the language (refused
// before any cost); the text passes the brand checks first (banned words and claims block); the
// price per character is charged to the AI budget and the per-person limit applies. The audio is
// stored per company (WAV or MP3 by its first bytes, at most 10 MB), plays in the page with its
// transcript and an AI voice label, downloads as an attachment, and is audited.
import { Inject, Injectable } from '@nestjs/common';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { AiGateway } from '../ai/ai-gateway.js';
import { AuditService } from '../audit/audit.service.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { can, type CompanyContext, mayUseBrand } from '../identity/session-context.js';
import { processingAllowed, regionSettings } from '../tenant/data-region.js';
import { MAX_MEDIA_BYTES } from './image-compose.js';
import { audioType, StudioMediaService } from './studio-media.service.js';
import type { VideoScript } from './studio-kinds.js';
import { isContentLanguage, scriptMatches } from './studio-languages.js';
import { SPEEDS, type Speed, type VoiceProvider, voiceProviderFor } from './voice-providers.js';

export const MAX_VOICE_CHARACTERS = 3000;

@Injectable()
export class StudioVoiceService {
  private provider: VoiceProvider | null;

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AiGateway) private readonly gateway: AiGateway,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(StudioMediaService) private readonly media: StudioMediaService,
  ) {
    this.provider = voiceProviderFor(media.mediaConfig.voice, media.mediaConfig.keys);
  }

  /** Tests only: another voice provider (null = off). */
  useVoiceProvider(provider: VoiceProvider | null): void {
    this.provider = provider;
  }
  get voiceProvider(): VoiceProvider | null {
    return this.provider;
  }

  /** What the voice provider offers (for the setup answer). */
  async setupPart(company: CompanyContext) {
    const settings = await this.database.inTenant(company.tenantId, (client) => regionSettings(client, company.tenantId));
    const provider = this.provider;
    return {
      voice: provider ? { provider: provider.id, ready: provider.ready(), location: provider.location, allowed: processingAllowed(provider.location, settings), practice: provider.id === 'practice' } : { provider: 'off', ready: false, location: null, allowed: false, practice: false },
      voiceOffer: provider ? { languages: provider.languages.filter(isContentLanguage), voices: provider.voices.map((voice) => ({ id: voice.id, gender: voice.gender, label: voice.label })), speeds: SPEEDS, maxCharacters: MAX_VOICE_CHARACTERS } : { languages: [], voices: [], speeds: SPEEDS, maxCharacters: MAX_VOICE_CHARACTERS },
    };
  }

  /** POST /v1/studio/media/voices { brandId?, pieceId? | text, language, voice, speed?, name? } */
  async create(company: CompanyContext, bodyIn: unknown) {
    if (!can(company, 'content:edit') || !can(company, 'agents:use')) throw ApiError.forbidden();
    const input = objectWithOnly(bodyIn, ['brandId', 'pieceId', 'text', 'language', 'voice', 'speed', 'name']);
    const problems: FieldProblem[] = [];
    let brandId = input.brandId;
    let transcript = '';
    let language = typeof input.language === 'string' ? input.language : '';
    let pieceId: string | null = null;
    let title = '';
    if (input.pieceId !== undefined) {
      if (typeof input.pieceId !== 'string' || !isUuid(input.pieceId)) throw ApiError.invalidFields([{ field: 'pieceId', code: 'field_invalid' }]);
      const piece = await this.database.inTenant(company.tenantId, async (client) => (await client.query<{ id: string; brand_id: string; kind: string; language: string; name: string; body: VideoScript; status: string }>('SELECT id, brand_id, kind, language, name, body, status FROM studio.pieces WHERE id = $1', [input.pieceId])).rows[0]);
      if (!piece || !mayUseBrand(company, piece.brand_id)) throw ApiError.notFound();
      if (piece.kind !== 'video_script') throw new ApiError(409, 'studio_video_needs_script');
      if (piece.status === 'archived') throw new ApiError(409, 'studio_piece_archived');
      pieceId = piece.id;
      brandId = piece.brand_id;
      language ||= piece.language;
      title = piece.name;
      transcript = piece.body.scenes.map((scene) => scene.voiceover.trim()).filter(Boolean).join('\n');
      if (!transcript) problems.push({ field: 'pieceId', code: 'field_required' });
    } else {
      transcript = typeof input.text === 'string' ? input.text.replace(/[<>{}]/g, '').replace(/[ \t]+/g, ' ').trim() : '';
      if (!transcript) problems.push({ field: 'text', code: 'field_required' });
      title = transcript.slice(0, 60);
    }
    if (transcript.length > MAX_VOICE_CHARACTERS) problems.push({ field: input.pieceId ? 'pieceId' : 'text', code: 'field_too_long' });
    const speed = (input.speed === undefined ? 'normal' : input.speed) as Speed;
    if (!SPEEDS.includes(speed)) problems.push({ field: 'speed', code: 'invalid_choice' });
    if (!language) problems.push({ field: 'language', code: 'field_required' });
    if (problems.length) throw ApiError.invalidFields(problems);
    const brand = await this.media.brandFor(company, brandId);

    const provider = this.provider;
    if (!provider) throw new ApiError(503, 'studio_media_off');
    // An unsupported language or voice is refused before any cost.
    if (!isContentLanguage(language) || !provider.languages.includes(language)) throw new ApiError(400, 'studio_voice_language', [{ field: 'language', code: 'invalid_choice' }]);
    const voice = provider.voices.find((item) => item.id === input.voice);
    if (!voice) throw ApiError.invalidFields([{ field: 'voice', code: 'invalid_choice' }]);
    if (!scriptMatches(transcript, language)) throw new ApiError(400, 'studio_voice_script', [{ field: 'text', code: 'field_invalid' }]);
    // The brand checks first: banned words and unproven claims block.
    const reasons = this.media.textChecks(transcript, await this.media.checkOptionsFor(company, brand.id, language)).filter((item) => item.severity === 'block');
    if (reasons.length) throw new ApiError(422, 'studio_voice_blocked', [], {}, { reasons });

    const price = provider.price(transcript.length);
    const reservation = await this.media.gate(company, provider, 'studio.voice', 'media.voice.speak', price);
    const started = performance.now();
    let speech: { data: Buffer; durationMs: number };
    try {
      speech = await provider.speak({ text: transcript, language, voice: voice.id, speed });
      if (!audioType(speech.data) || speech.data.length > MAX_MEDIA_BYTES) throw new Error('unreadable');
      await this.gateway.settleSpend(company.tenantId, reservation, { ok: true, cost: price, latencyMs: Math.round(performance.now() - started) });
    } catch {
      await this.gateway.settleSpend(company.tenantId, reservation, { ok: false, cost: '0', latencyMs: Math.round(performance.now() - started) });
      throw new ApiError(502, 'studio_media_failed');
    }
    const name = input.name === undefined || input.name === '' ? (title || brand.name).slice(0, 120) : String(input.name).replace(/[<>{}]/g, '').trim().slice(0, 120) || brand.name;
    const id = await this.database.inTenant(company.tenantId, async (client) => {
      const spec = { transcript, language, voice: { id: voice.id, gender: voice.gender, label: voice.label }, speed, characters: transcript.length };
      const checks = { status: 'pass', reasons: [], colourShare: 0, contrast: null, aiMark: true };
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO studio.media (brand_id, kind, name, status, provider, model, ai, spec, checks, piece_id, duration_ms, cost, created_by, created_by_name, updated_by, updated_by_name)
         VALUES ($1, 'voice', $2, 'ready', $3, $4, true, $5, $6, $7, $8, $9, $10, $11, $10, $11) RETURNING id`,
        [brand.id, name, provider.id, provider.model, JSON.stringify(spec), JSON.stringify(checks), pieceId, Math.min(600_000, speech.durationMs), price, company.userId, company.userName],
      );
      const mediaId = rows[0]!.id;
      await this.media.storeFile(client, mediaId, 'original', speech.data, null, null);
      await this.audit.record(client, { action: 'create', record: { type: 'studio_media', id: mediaId, label: name }, after: { kind: 'voice', language, voice: voice.label, speed, characters: transcript.length, provider: provider.id, cost: price, fromScript: pieceId } });
      return mediaId;
    });
    return this.media.get(company, id);
  }
}
