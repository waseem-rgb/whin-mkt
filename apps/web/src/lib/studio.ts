// M23 AI Content Studio 2: what the Studio screens read from /v1/studio. The API decides who may
// do what; the screens only hide what the person cannot do.
import type { Tone } from '@whinora/whin-ui';
import type { MessageKey } from '@/i18n/catalogue';

export type PieceKind = 'ad_copy' | 'blog_post' | 'landing_page' | 'video_script' | 'product_description';
export type PieceStatus = 'draft' | 'ready' | 'archived';
export type Section = { heading: string; text: string };
export type Scene = { visual: string; voiceover: string; onScreenText: string; seconds: number };
export type PieceBody = Record<string, unknown>;

export type Violation = { code: string; severity: 'block' | 'warn'; term: string };
export type BodyProblem = { path: string; code: string; expected: string };
export type PieceChecks = { problems: BodyProblem[]; violations: Violation[]; languageOk: boolean; blocking: number; warnings: number };
export type InspiredBy = { id: string; name: string; channel: string; language: string; recipients: number; clickRate: number | null };
export type AiMarker = { agent: string; runId: string | null; confidence: string; reasons: string[]; review: 'proposed' | 'accepted' | 'dismissed'; inspiredBy?: InspiredBy[] };

export type Piece = {
  id: string;
  brandId: string;
  brandName: string;
  kind: PieceKind;
  language: string;
  direction: 'ltr' | 'rtl';
  name: string;
  status: PieceStatus;
  version: number;
  body: PieceBody;
  checks: PieceChecks;
  ai: AiMarker | null;
  source: Record<string, unknown> | null;
  createdBy: string;
  createdAt: string;
  updatedBy: string;
  updatedAt: string;
  can: { edit: boolean; ready: boolean; archive: boolean; restore: boolean; decideAi: boolean };
  /** M23-10: readability, capitals, emoji and link text. */
  a11y?: A11yReport;
};
export type PieceDetail = Piece & { versions: { version: number; madeBy: 'ai' | 'person'; by: string; at: string; blocking: number }[] };

export type StudioOverview = {
  brands: { id: string; name: string; defaultLanguage: string }[];
  kinds: PieceKind[];
  languages: string[];
  callsToAction: string[];
  limits: Record<string, Record<string, number | number[]>>;
  can: { view: boolean; write: boolean; edit: boolean };
};

export type WriteResult =
  | { status: 'created'; pieceId: string; runId: string; name: string; confidence: string; checks: PieceChecks }
  | { status: 'failed'; runId: string | null; reasons: { code: string; field?: string; term?: string; message?: string }[] };

export const STATUS_TONE: Record<PieceStatus, Tone> = { draft: 'neutral', ready: 'success', archived: 'neutral' };

/** Message keys have no underscores: "ad_copy" → "adCopy". */
export const camel = (code: string) => code.replace(/_([a-z0-9])/g, (_, letter: string) => letter.toUpperCase());
export const kindKey = (kind: string) => `studio.kind.${camel(kind)}` as MessageKey;
export const statusKey = (status: string) => `studio.status.${camel(status)}` as MessageKey;
export const ctaKey = (cta: string) => `studio.cta.${camel(cta)}` as MessageKey;
export const problemCodeKey = (code: string) => `studio.problem.${camel(code)}` as MessageKey;
export const violationKey = (code: string) => `studio.violation.${camel(code)}` as MessageKey;

/** The name of a content language in its own script (never translated: the person reads it as written). */
export const LANGUAGE_NATIVE: Record<string, string> = {
  en: 'English',
  ar: 'العربية',
  hi: 'हिन्दी',
  ta: 'தமிழ்',
  te: 'తెలుగు',
  bn: 'বাংলা',
  mr: 'मराठी',
  gu: 'ગુજરાતી',
  kn: 'ಕನ್ನಡ',
  ml: 'മലയാളം',
};

export function queryString(query: Record<string, string | undefined>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) if (value) params.set(key, value);
  const text = params.toString();
  return text ? `?${text}` : '';
}

// ------------------------------------------------------------ M23-02 product descriptions

export const PRODUCT_PARTS = ['seoTitle', 'short', 'long', 'bullets'] as const;
export const partKey = (part: string) => `studio.products.part.${part}` as MessageKey;
export type Product = { key: string; source: 'catalogue' | 'store'; name: string; description: string; category: string; price: string | null; currency: string | null; store: string | null; orders: number | null };
export type ProductsView = { brandId: string; catalogue: Product[]; store: Product[]; stores: { id: string; name: string }[]; storeConnected: boolean };
export type BatchItem = { key: string; name: string; source: 'catalogue' | 'store'; store: string | null } & (
  | { status: 'created'; pieceId: string; version: number; runId: string; name: string; confidence: string; checks: PieceChecks }
  | { status: 'failed'; runId: string | null; reasons: { code: string; field?: string; term?: string; message?: string }[] }
);
export type BatchResult = { items: BatchItem[]; written: number; notWritten: number };

/** The product a description was written for (source.product), if any. */
export function productOf(piece: { source: Record<string, unknown> | null }): { name: string; source: 'catalogue' | 'store'; store: string | null } | null {
  const product = piece.source?.product as { name?: unknown; source?: unknown; store?: unknown } | undefined;
  if (!product || typeof product.name !== 'string') return null;
  return { name: product.name, source: product.source === 'store' ? 'store' : 'catalogue', store: typeof product.store === 'string' ? product.store : null };
}

// ------------------------------------------------------------ M23-03 media (images; video and voice reuse it)

export type MediaReason = { code: string; severity: 'block' | 'warn'; term?: string; params?: Record<string, string | number> };
export type MediaChecks = { status: 'pass' | 'warn' | 'block'; reasons: MediaReason[]; colourShare: number; contrast: string | null; aiMark: boolean };
export type Media = {
  id: string;
  brandId: string;
  brandName: string;
  kind: 'image' | 'video' | 'voice';
  name: string;
  status: 'queued' | 'rendering' | 'ready' | 'failed' | 'archived';
  provider: string;
  ai: boolean;
  spec: Record<string, unknown>;
  checks: MediaChecks | Record<string, never>;
  parentId: string | null;
  pieceId: string | null;
  assetId: string | null;
  width: number | null;
  height: number | null;
  durationMs: number | null;
  error: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  previewUrl: string | null;
  /** M23-10: alt text per language (an AI suggestion until accepted, changed or dismissed). */
  alt?: Record<string, string> | null;
  altState?: 'suggested' | 'accepted' | 'edited' | 'dismissed' | null;
  altUndoUntil?: string | null;
  a11y?: A11yReport | null;
  can: { edit: boolean; aiEdit: boolean; library: boolean; archive: boolean; fix?: boolean };
};
export type MediaFile = { variant: string; contentType: string; width: number | null; height: number | null; size: number; url: string };
export type MediaDetail = Media & { files: MediaFile[] };
export type ProviderState = { provider: string; ready: boolean; location: string | null; allowed: boolean; practice: boolean };
export type VoiceOffer = { languages: string[]; voices: { id: string; gender: 'female' | 'male'; label: string }[]; speeds: string[]; maxCharacters: number };
export type MediaSetup = {
  image: ProviderState;
  video?: ProviderState;
  voice?: ProviderState;
  voiceOffer?: VoiceOffer;
  formats: { key: string; width: number; height: number }[];
  videoFormats?: { key: string; width: number; height: number; maxSeconds: number }[];
  aspects: { key: string; width: number; height: number }[];
  styles: string[];
  positions: string[];
  logoPositions: string[];
  can: { view: boolean; make: boolean; edit: boolean };
};

export const aspectKey = (key: string) => `studio.aspect.${camel(key)}` as MessageKey;
export const styleKey = (key: string) => `studio.style.${camel(key)}` as MessageKey;
export const positionKey = (key: string) => `studio.position.${camel(key)}` as MessageKey;
export const logoPositionKey = (key: string) => `studio.logoPosition.${camel(key)}` as MessageKey;
export const formatKey = (key: string) => `studio.format.${camel(key)}` as MessageKey;
export const rotateKey = (key: string) => `studio.media.rotate.${key}` as MessageKey;
export const mediaCheckKey = (key: string) => `studio.media.check.${camel(key)}` as MessageKey;
export const mediaReasonKey = (key: string) => `studio.media.reason.${camel(key)}` as MessageKey;

// ------------------------------------------------------------ M23-04 video

export const MEDIA_STATUS_TONE: Record<Media['status'], Tone> = { queued: 'neutral', rendering: 'info', ready: 'success', failed: 'error', archived: 'neutral' };
export const mediaStatusKey = (key: string) => `studio.mediaStatus.${camel(key)}` as MessageKey;
export const videoFormatKey = (key: string) => `studio.videoFormat.${camel(key)}` as MessageKey;

// ------------------------------------------------------------ M23-05 voice

export const speedKey = (key: string) => `studio.speed.${camel(key)}` as MessageKey;
export const genderKey = (key: string) => `studio.voiceGender.${camel(key)}` as MessageKey;

// ------------------------------------------------------------ M23-06 channel variants

export type VariantSetSummary = { id: string; brandId: string; brandName: string; name: string; language: string; pieceId: string | null; channels: { channel: string; status: 'created' | 'failed'; warnings: number }[]; createdBy: string; createdAt: string };
export type VariantItem =
  | { channel: string; status: 'created'; templateId: string; runId: string; warnings: { code: 'fact_dropped'; fact: string }[]; fixes: string[]; template: { id: string; name: string; status: string; version: number; archived: boolean } | null }
  | { channel: string; status: 'failed'; runId: string | null; reasons: { code: string; message?: string }[] };
export type VariantSet = VariantSetSummary & { master: string; truncated: boolean; facts: string[]; items: VariantItem[] };

// ------------------------------------------------------------ M23-07 languages

/** The piece an adapted piece was made from (source.adaptedFrom) and the adaptation notes. */
export function adaptedOf(piece: { source: Record<string, unknown> | null }): { id: string; name: string; language: string; notes: string[] } | null {
  const from = piece.source?.adaptedFrom as { id?: unknown; name?: unknown; language?: unknown } | undefined;
  if (!from || typeof from.id !== 'string' || typeof from.name !== 'string' || typeof from.language !== 'string') return null;
  const notes = Array.isArray(piece.source?.notes) ? (piece.source!.notes as unknown[]).filter((note): note is string => typeof note === 'string') : [];
  return { id: from.id, name: from.name, language: from.language, notes };
}

// ------------------------------------------------------------ M23-08 content memory

export type MemoryItem = { id: string; brandId: string; brandName: string; source: 'email' | 'broadcast' | 'piece'; sourceId: string; channel: string; language: string; name: string; recipients: number; clicks: number; clickRate: number | null; sentAt: string | null; small: boolean; best: boolean; excluded: boolean; excludedBy: string | null; excludedAt: string | null };
export type MemoryView = { refreshedAt: string | null; refreshedBy: 'job' | 'person' | null; sends: number; minRecipients: number; best: MemoryItem[]; items: MemoryItem[]; can: { edit: boolean } };
/** Email, WhatsApp, SMS (templates' channel words) or a piece's kind. */
export const memoryChannelKey = (channel: string) => (['email', 'whatsapp', 'sms'].includes(channel) ? (`templates.channel.${channel}` as MessageKey) : kindKey(channel));

// ------------------------------------------------------------ M23-09 predicted performance

export const SCORE_CHANNELS = ['email', 'whatsapp', 'sms'] as const;
export type ScoreChannel = (typeof SCORE_CHANNELS)[number];
export type ScoreModel = {
  channel: ScoreChannel;
  status: 'none' | 'ready' | 'refused';
  version?: number;
  trainedAt?: string;
  trainedBy?: string | null;
  sends?: number;
  reason?: 'too_few_sends' | 'too_few_holdout' | null;
  have?: number | null;
  need?: number | null;
  holdout?: number;
  maeModel?: number;
  maeNaive?: number;
  beatsNaive?: boolean | null;
};
export type ScoreModels = { items: ScoreModel[]; can: { train: boolean } };
export type ScorePart = { feature: string; present: boolean; effect: number };
export type ScoreResult =
  | { channel: ScoreChannel; available: false; model: ScoreModel }
  | { channel: ScoreChannel; available: true; model: ScoreModel; rate: number; low: number; high: number; percentile: number; raises: ScorePart[]; lowers: ScorePart[]; beatsNaive: boolean };

// ------------------------------------------------------------ M23-10 auto-accessibility

export type A11yStatus = 'pass' | 'warn' | 'fail';
export type A11yFix = 'shorten' | 'contrast' | 'captions' | 'alt';
export type A11yResult = { check: string; status: A11yStatus; code: string; params?: Record<string, string | number>; fix?: A11yFix };
export type A11yReport = { status: A11yStatus; results: A11yResult[] };
export const A11Y_TONE = { pass: 'success', warn: 'warning', fail: 'error' } as const;

// ------------------------------------------------------------ M23-11 campaign kit

export type KitItemStatus = 'queued' | 'running' | 'ready' | 'failed' | 'timed_out';
export type KitStatus = 'running' | 'ready' | 'partial' | 'failed';
export type KitItem = { key: string; status: KitItemStatus; result: Record<string, unknown>; error: string | null; attempts: number; startedAt: string | null; finishedAt: string | null };
export type Kit = {
  id: string;
  brandId: string;
  brandName: string;
  name: string;
  language: string;
  brief: { goal: string; audience: string; offer: string; keyPoints: string };
  status: KitStatus;
  estimate: string;
  startedAt: string;
  finishedAt: string | null;
  elapsedMs: number | null;
  deadlineMs: number;
  createdBy: string;
  items: KitItem[];
  can: { retry: boolean };
};
export type KitSummary = { id: string; name: string; brandName: string; language: string; status: KitStatus; ready: number; total: number; startedAt: string; elapsedMs: number | null; createdBy: string };
export const KIT_STATUS_TONE = { queued: 'neutral', running: 'info', ready: 'success', partial: 'warning', failed: 'error', timed_out: 'warning' } as const;
