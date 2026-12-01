// M02-06: the brand voice's shape, its checks and how it becomes instructions for the Content agent.
// Pure functions (no database): brand-voice.service.ts loads and saves.
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import type { Language } from '../../errors/messages.js';
import type { BannedTerm, ClaimRules } from './content-checks.js';

export type Formality = 'formal' | 'neutral' | 'friendly';
export type Tone = {
  formality: Formality;
  emoji: boolean;
  sentenceLength: 'short' | 'medium' | 'long';
  /** Arabic only: Modern Standard Arabic or Gulf. */
  dialect?: 'msa' | 'gulf';
  /** Hindi only: Devanagari or Hinglish (Hindi in Latin letters). */
  script?: 'devanagari' | 'hinglish';
};
export type Tones = Record<Language, Tone>;
export type VoiceGuide = { description: string; do: string[]; dont: string[]; examples: string[] };

/** One stored row. A brand's null section uses the company default. */
export type VoiceSections = { guide: VoiceGuide | null; tone: Tones | null; banned: BannedTerm[]; claims: ClaimRules | null };
export type EffectiveVoice = { guide: VoiceGuide; tone: Tones; banned: BannedTerm[]; claims: ClaimRules };

export type CatalogueItem = { name: string; description: string; price: string | null; currency: string | null; category: string; url: string; languages: string[] };

export const DEFAULT_GUIDE: VoiceGuide = { description: '', do: [], dont: [], examples: [] };
export const DEFAULT_TONES: Tones = {
  en: { formality: 'neutral', emoji: false, sentenceLength: 'short' },
  ar: { formality: 'formal', emoji: false, sentenceLength: 'short', dialect: 'msa' },
  hi: { formality: 'neutral', emoji: false, sentenceLength: 'short', script: 'devanagari' },
};
/** The most conservative start: no absolute claims without proof, total prices only. */
export const DEFAULT_CLAIMS: ClaimRules = { noAbsoluteClaims: true, totalPrices: true, proven: [] };

export const LIMITS = { description: 1000, line: 200, lines: 20, banned: 200, term: 80, proven: 20 } as const;

/** Company default + brand override: sections replace, banned words add up (company first). */
export function effectiveVoice(company: VoiceSections | null, brand: VoiceSections | null): EffectiveVoice {
  const banned = [...(company?.banned ?? []), ...(brand?.banned ?? [])];
  const unique = banned.filter((item, index) => banned.findIndex((other) => other.text.toLowerCase() === item.text.toLowerCase() && other.match === item.match && other.language === item.language) === index);
  const tone = { ...DEFAULT_TONES };
  for (const language of ['en', 'ar', 'hi'] as const) tone[language] = brand?.tone?.[language] ?? company?.tone?.[language] ?? DEFAULT_TONES[language];
  return { guide: brand?.guide ?? company?.guide ?? DEFAULT_GUIDE, tone, banned: unique, claims: brand?.claims ?? company?.claims ?? DEFAULT_CLAIMS };
}

// ------------------------------------------------------------ input checks

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

function lines(value: unknown, field: string, problems: FieldProblem[]): string[] {
  if (!Array.isArray(value) || value.length > LIMITS.lines || value.some((item) => typeof item !== 'string' || item.length > LIMITS.line)) {
    problems.push({ field, code: 'field_invalid' });
    return [];
  }
  return (value as string[]).map((item) => item.trim()).filter(Boolean);
}

function onlyKeys(value: Record<string, unknown>, keys: string[], field: string, problems: FieldProblem[]): void {
  if (Object.keys(value).some((key) => !keys.includes(key))) problems.push({ field, code: 'field_invalid' });
}

function guideOf(value: unknown, problems: FieldProblem[]): VoiceGuide | null {
  if (value === null) return null;
  if (!isRecord(value)) return problems.push({ field: 'guide', code: 'field_invalid' }), null;
  onlyKeys(value, ['description', 'do', 'dont', 'examples'], 'guide', problems);
  const description = typeof value.description === 'string' ? value.description.trim() : '';
  if (value.description !== undefined && typeof value.description !== 'string') problems.push({ field: 'guide.description', code: 'field_invalid' });
  if (description.length > LIMITS.description) problems.push({ field: 'guide.description', code: 'field_too_long' });
  return {
    description,
    do: lines(value.do ?? [], 'guide.do', problems),
    dont: lines(value.dont ?? [], 'guide.dont', problems),
    examples: lines(value.examples ?? [], 'guide.examples', problems),
  };
}

function toneOf(value: unknown, language: Language, problems: FieldProblem[]): Tone {
  const field = `tone.${language}`;
  if (!isRecord(value)) return problems.push({ field, code: 'field_invalid' }), DEFAULT_TONES[language];
  onlyKeys(value, ['formality', 'emoji', 'sentenceLength', ...(language === 'ar' ? ['dialect'] : language === 'hi' ? ['script'] : [])], field, problems);
  const ok =
    ['formal', 'neutral', 'friendly'].includes(value.formality as string) &&
    typeof value.emoji === 'boolean' &&
    ['short', 'medium', 'long'].includes(value.sentenceLength as string) &&
    (language !== 'ar' || ['msa', 'gulf'].includes(value.dialect as string)) &&
    (language !== 'hi' || ['devanagari', 'hinglish'].includes(value.script as string));
  if (!ok) problems.push({ field, code: 'field_invalid' });
  return {
    formality: value.formality as Formality,
    emoji: value.emoji as boolean,
    sentenceLength: value.sentenceLength as Tone['sentenceLength'],
    ...(language === 'ar' && { dialect: value.dialect as Tone['dialect'] }),
    ...(language === 'hi' && { script: value.script as Tone['script'] }),
  };
}

function tonesOf(value: unknown, problems: FieldProblem[]): Tones | null {
  if (value === null) return null;
  if (!isRecord(value)) return problems.push({ field: 'tone', code: 'field_invalid' }), null;
  onlyKeys(value, ['en', 'ar', 'hi'], 'tone', problems);
  return { en: toneOf(value.en, 'en', problems), ar: toneOf(value.ar, 'ar', problems), hi: toneOf(value.hi, 'hi', problems) };
}

function bannedOf(value: unknown, problems: FieldProblem[]): BannedTerm[] {
  if (!Array.isArray(value) || value.length > LIMITS.banned) return problems.push({ field: 'banned', code: 'field_invalid' }), [];
  return value.flatMap((item, index) => {
    const field = `banned[${index}]`;
    if (!isRecord(item)) return problems.push({ field, code: 'field_invalid' }), [];
    const text = typeof item.text === 'string' ? item.text.trim() : '';
    const match = item.match ?? 'exact';
    const language = item.language ?? 'all';
    // A pattern is words with * (any letters): never a regular expression (no runaway matching).
    if (!text || text.length > LIMITS.term || text.replace(/\*/g, '').trim().length < 2 || !['exact', 'pattern'].includes(match as string) || !['all', 'en', 'ar', 'hi'].includes(language as string)) {
      return problems.push({ field, code: 'field_invalid' }), [];
    }
    return [{ text, match: match as BannedTerm['match'], language: language as BannedTerm['language'] }];
  });
}

function claimsOf(value: unknown, problems: FieldProblem[]): ClaimRules | null {
  if (value === null) return null;
  if (!isRecord(value) || typeof value.noAbsoluteClaims !== 'boolean' || typeof value.totalPrices !== 'boolean') return problems.push({ field: 'claims', code: 'field_invalid' }), null;
  onlyKeys(value, ['noAbsoluteClaims', 'totalPrices', 'proven'], 'claims', problems);
  const proven = lines(value.proven ?? [], 'claims.proven', problems).slice(0, LIMITS.proven);
  return { noAbsoluteClaims: value.noAbsoluteClaims, totalPrices: value.totalPrices, proven };
}

/**
 * A PUT body → the sections to store. On the company default every section is required; on a
 * brand, null (or leaving it out) means "use the company default".
 */
export function parseVoice(body: unknown, isCompany: boolean): VoiceSections {
  if (!isRecord(body)) throw ApiError.invalidFields([{ field: 'body', code: 'field_invalid' }]);
  const problems: FieldProblem[] = [];
  onlyKeys(body, ['guide', 'tone', 'banned', 'claims'], 'body', problems);
  const sections: VoiceSections = {
    guide: guideOf(body.guide ?? null, problems),
    tone: tonesOf(body.tone ?? null, problems),
    banned: bannedOf(body.banned ?? [], problems),
    claims: claimsOf(body.claims ?? null, problems),
  };
  if (isCompany) {
    sections.guide ??= DEFAULT_GUIDE;
    sections.tone ??= DEFAULT_TONES;
    sections.claims ??= DEFAULT_CLAIMS;
  }
  if (problems.length) throw ApiError.invalidFields(problems);
  return sections;
}

// ------------------------------------------------------------ instructions for the model

const LANGUAGE_NAMES: Record<Language, string> = { en: 'English', ar: 'Arabic', hi: 'Hindi' };

function toneLine(tone: Tone, language: Language): string {
  const parts = [
    `${tone.formality} tone`,
    tone.emoji ? 'emoji allowed (at most one or two)' : 'no emoji',
    { short: 'short sentences (under 15 words)', medium: 'medium sentences (15 to 25 words)', long: 'longer sentences are fine' }[tone.sentenceLength],
  ];
  if (language === 'ar') parts.push(tone.dialect === 'gulf' ? 'Gulf Arabic (Khaleeji), natural and warm' : 'Modern Standard Arabic');
  if (language === 'hi') parts.push(tone.script === 'hinglish' ? 'Hinglish: Hindi written in Latin letters, English words where people use them' : 'Hindi in Devanagari script');
  return `${LANGUAGE_NAMES[language]}: ${parts.join(', ')}.`;
}

/** The brand voice block the Content agent's prompts carry (BrandVoiceService.promptFor). */
export function voicePrompt(brandName: string, voice: EffectiveVoice, language: Language, catalogue: CatalogueItem[]): string {
  const list = (title: string, items: string[]) => (items.length ? `${title}\n${items.map((item) => `- ${item}`).join('\n')}` : '');
  const banned = voice.banned.filter((item) => item.language === 'all' || item.language === language).map((item) => (item.match === 'pattern' ? `${item.text} (* = any letters)` : item.text));
  const claims = [
    voice.claims.noAbsoluteClaims ? 'No absolute claims ("best", "guaranteed", "100%", "cheapest", "number one" and the same in Arabic and Hindi) unless listed as proven below.' : '',
    voice.claims.proven.length ? `Proven claims you may use as written: ${voice.claims.proven.map((item) => `"${item}"`).join(', ')}.` : '',
    'Every price shows its currency.',
    voice.claims.totalPrices ? 'Every price is the total the customer pays (tax included); never "+ VAT" or "excl. GST".' : '',
  ].filter(Boolean);
  const products = catalogue
    .filter((item) => !item.languages.length || item.languages.includes(language))
    .slice(0, 30)
    .map((item) => [item.name, item.price && item.currency ? `${item.currency} ${item.price}` : '', item.category, item.url].filter(Boolean).join(' | ') + (item.description ? ` — ${item.description.slice(0, 160)}` : ''));
  return [
    `Brand voice of ${brandName} (follow it exactly):`,
    voice.guide.description ? `About the voice: ${voice.guide.description}` : '',
    list('Do:', voice.guide.do),
    list("Don't:", voice.guide.dont),
    list('Example lines in this voice:', voice.guide.examples),
    `Tone for ${toneLine(voice.tone[language], language)}`,
    banned.length ? `Never use these words or phrases: ${banned.join(', ')}.` : '',
    list('Claims and prices:', claims),
    list('Products you may mention (use these names, prices and links only; never invent a product or a price):', products),
  ]
    .filter(Boolean)
    .join('\n');
}
