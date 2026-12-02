// M05-02: AI alt text for an asset, in English, Arabic and Hindi, as an AI chip (Accept / Change /
// Dismiss, Undo 30 s). The AI gateway takes text only, so the picture itself is never sent: only
// safe facts about it (its name and file name, tags, brand, kind, size in pixels and the dominant
// colours found here), framed as data and redacted by the gateway (KNOWN_GAPS). The Content agent
// must be on, and each person is held to the "assets.alt_text" limit.
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { AiGateway } from '../ai/ai-gateway.js';
import { AgentsService } from '../ai/agents.service.js';
import { SuggestionTargets } from '../ai/suggestion-targets.js';
import { type SuggestionReason, SuggestionsService, type SuggestionView } from '../ai/suggestions.service.js';
import { can, type CompanyContext } from '../identity/session-context.js';
import { type AltText, AssetsService, cleanAltText } from './assets.service.js';

export const ASSET_ALT_TEXT = 'asset_alt_text';
/** The reasons the app can put into words (EN/AR/HI); others are dropped. */
export const ALT_REASONS = ['name', 'tags', 'colours', 'brand', 'size'] as const;

const SYSTEM =
  'You are the Content agent of WHIN-MKT. Write short alt text (what a screen reader says) for a marketing image, in English, Arabic and Hindi, ' +
  'from the facts given about it (you cannot see the image: never describe details that are not in the facts, never add prices, offers or claims). ' +
  'At most 125 characters each. Answer with one JSON object: {"altText":{"en":"...","ar":"...","hi":"..."},"confidence":<0 to 1>,"reasons":[{"code":"name|tags|colours|brand|size"}]}.';

const SCHEMA = {
  type: 'object',
  properties: {
    altText: { type: 'object', properties: { en: { type: 'string' }, ar: { type: 'string' }, hi: { type: 'string' } } },
    confidence: { type: 'number' },
    reasons: { type: 'array', items: { type: 'object' } },
  },
  required: ['altText', 'confidence'],
};

/** The model's three texts, cleaned: each trimmed and cut to 125 characters; null when none is usable. */
export function cleanSuggestedAlt(value: unknown): AltText | null {
  if (!value || typeof value !== 'object') return null;
  const out: AltText = {};
  for (const language of ['en', 'ar', 'hi'] as const) {
    const text = (value as Record<string, unknown>)[language];
    if (typeof text === 'string' && text.trim()) out[language] = text.replace(/[<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 125);
  }
  return Object.keys(out).length ? out : null;
}

@Injectable()
export class AssetAltText implements OnModuleInit {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(SuggestionTargets) private readonly targets: SuggestionTargets,
    @Inject(SuggestionsService) private readonly suggestions: SuggestionsService,
    @Inject(AiGateway) private readonly gateway: AiGateway,
    @Inject(AgentsService) private readonly agents: AgentsService,
    @Inject(AssetsService) private readonly assets: AssetsService,
  ) {}

  onModuleInit(): void {
    this.targets.register({
      type: ASSET_ALT_TEXT,
      permission: 'content:edit',
      check: (value) => {
        const alt = cleanAltText(value);
        if (!alt || !Object.keys(alt).length) throw ApiError.invalidFields([{ field: 'value', code: 'field_invalid' }]);
        return alt;
      },
      apply: async (client, company, change) => {
        const before = await this.assets.setAltText(client, company, change.targetId, change.value as AltText, { suggestedBy: change.agentName });
        return { before, after: change.value };
      },
      revert: async (client, company, change) => {
        const applied = (change.applied ?? {}) as { before?: AltText };
        const { rows } = await client.query<{ alt_text: AltText }>('SELECT alt_text FROM content.assets WHERE id = $1 FOR UPDATE', [change.targetId]);
        if (!rows[0]) return;
        // Put back exactly what was there (languages the suggestion did not touch stay as they are).
        const restored: AltText = { ...(rows[0].alt_text ?? {}) };
        for (const language of ['en', 'ar', 'hi'] as const) {
          if (applied.before?.[language]) restored[language] = applied.before[language];
          else delete restored[language];
        }
        await client.query(`UPDATE content.assets SET alt_text = $2, updated_at = now() WHERE id = $1`, [change.targetId, JSON.stringify(restored)]);
      },
      describe: (value) => {
        const alt = ((value as { after?: unknown })?.after ?? value) as AltText | null;
        return alt ? (['en', 'ar', 'hi'] as const).filter((language) => alt[language]).map((language) => `${language}: ${alt[language]}`).join(' | ') : '';
      },
      visible: async (company, targetId) => {
        await this.assets.forSuggestion(company, targetId);
      },
    });
  }

  /** POST /v1/assets/:id/alt-text/suggest: the open suggestion, or a new one. */
  async suggest(company: CompanyContext, assetId: string): Promise<SuggestionView> {
    if (!can(company, 'content:edit')) throw ApiError.forbidden();
    const asset = await this.assets.forSuggestion(company, assetId);
    if (asset.status !== 'active') throw new ApiError(409, 'asset_archived');
    if (asset.kind !== 'image') throw new ApiError(409, 'asset_alt_text_images_only');
    const open = await this.database.inTenant(company.tenantId, (client) => this.suggestions.open(client, ASSET_ALT_TEXT, asset.id));
    if (open) return (await this.suggestions.list(company, { targetType: ASSET_ALT_TEXT, targetId: asset.id })).items.find((item) => item.id === open.id)!;
    // The Content agent must be on (409 agent_off), and the person within the chip's limit (429).
    await this.agents.ensureFeature(company, 'content', 'assets.alt_text');

    const facts = {
      name: asset.name,
      fileName: asset.file_name,
      tags: asset.tags,
      brand: asset.brand_name,
      kind: asset.content_type === 'image/svg+xml' ? 'vector image' : 'image',
      width: asset.width,
      height: asset.height,
      orientation: asset.width && asset.height ? (asset.width > asset.height ? 'landscape' : asset.width < asset.height ? 'portrait' : 'square') : null,
      dominantColours: asset.colours,
    };
    const answer = await this.gateway.complete({
      tenantId: company.tenantId,
      agent: 'content',
      purpose: 'suggest.asset_alt_text',
      system: SYSTEM,
      messages: [{ role: 'user', content: 'Write alt text in English, Arabic and Hindi for this image.' }],
      data: [{ label: 'image_facts', text: JSON.stringify(facts) }],
      json: true,
      schema: SCHEMA,
      validate: (value: unknown) => typeof value === 'object' && value !== null && typeof (value as { altText?: unknown }).altText === 'object',
      maxTokens: 500,
      meta: { facts },
    });
    const json = answer.json as { altText: unknown; confidence?: unknown; reasons?: unknown };
    const alt = cleanSuggestedAlt(json.altText);
    if (!alt) throw new ApiError(409, 'suggestion_none');
    const confidence = typeof json.confidence === 'number' && Number.isFinite(json.confidence) ? json.confidence : 0.5;
    const reasons: SuggestionReason[] = (Array.isArray(json.reasons) ? json.reasons : [])
      .map((reason) => (reason as { code?: unknown })?.code)
      .filter((code): code is (typeof ALT_REASONS)[number] => (ALT_REASONS as readonly unknown[]).includes(code))
      .slice(0, 5)
      .map((code) => ({ code, params: {} }));
    return this.database.inTenant(company.tenantId, (client) =>
      this.suggestions.create(client, company, { agent: 'content', targetType: ASSET_ALT_TEXT, targetId: asset.id, field: 'alt_text', proposed: alt, confidence, reasons }),
    );
  }
}
