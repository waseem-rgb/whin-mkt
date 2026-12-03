// M05-03, M05-04: templates and their approval — the shapes the API returns and small helpers.
import type { Tone } from '@whinora/whin-ui';
import type { MessageKey } from '@/i18n/catalogue';
import type { Translate } from '@/i18n/translate';
import type { BrandKitRendering, Lang } from './content';
import type { EmailDocument } from './email-builder';

export const CHANNELS = ['email', 'whatsapp', 'sms', 'push', 'social', 'landing_page'] as const;
export type Channel = (typeof CHANNELS)[number];
export const STATUSES = ['draft', 'awaiting_approval', 'approved', 'rejected'] as const;
export type ContentStatus = (typeof STATUSES)[number];
export const CATEGORIES = ['promotional', 'transactional', 'service'] as const;
export type Category = (typeof CATEGORIES)[number];

/** The editable text fields of each channel, in order, with their limits (the API checks them again). */
export const CHANNEL_FIELDS: Record<Channel, { field: string; max: number; multiline: boolean; required: boolean }[]> = {
  email: [
    { field: 'subject', max: 150, multiline: false, required: true },
    { field: 'preheader', max: 150, multiline: false, required: false },
    { field: 'body', max: 20000, multiline: true, required: true },
  ],
  whatsapp: [
    { field: 'header', max: 60, multiline: false, required: false },
    { field: 'body', max: 1024, multiline: true, required: true },
    { field: 'footer', max: 60, multiline: false, required: false },
  ],
  sms: [{ field: 'body', max: 1600, multiline: true, required: true }],
  push: [
    { field: 'title', max: 65, multiline: false, required: true },
    { field: 'body', max: 240, multiline: true, required: true },
  ],
  social: [{ field: 'body', max: 2200, multiline: true, required: true }],
  landing_page: [
    { field: 'headline', max: 120, multiline: false, required: true },
    { field: 'body', max: 5000, multiline: true, required: true },
    { field: 'buttonText', max: 40, multiline: false, required: false },
    { field: 'buttonUrl', max: 2000, multiline: false, required: false },
  ],
};

export const VARIABLES = ['first_name', 'last_name', 'name', 'company', 'city', 'brand_name', 'offer_code', 'offer_end_date', 'store_link', 'unsubscribe_link', 'preferences_link'] as const;
/** Allowed in public content (social posts, landing pages): nothing about a person. */
export const PUBLIC_VARIABLES = ['brand_name', 'offer_code', 'offer_end_date', 'store_link'] as const;

export type Button = { type: 'quick_reply' | 'url' | 'phone'; text: string; url: string; phone?: string };
/** M07-02: a WhatsApp media header, from the asset library. */
export type HeaderMedia = { type: 'image' | 'video' | 'document'; assetId: string };
/** M06-02: an email built from blocks keeps its document in "blocks" (its "body" is then the blocks' words). */
export type TemplateBody = { body: string; buttons?: Button[]; blocks?: EmailDocument; headerMedia?: HeaderMedia; [field: string]: string | Button[] | EmailDocument | HeaderMedia | undefined };

/** M07-02: Meta's WhatsApp template categories, and the M05 category each one follows. */
export const WHATSAPP_CATEGORIES = ['marketing', 'utility', 'authentication'] as const;
export type WhatsAppCategory = (typeof WHATSAPP_CATEGORIES)[number];
export const WHATSAPP_CONTENT_CATEGORY: Record<WhatsAppCategory, Category> = { marketing: 'promotional', utility: 'transactional', authentication: 'transactional' };
/** Meta's caps: 10 buttons in all, at most 2 links and 1 phone number. */
export const WHATSAPP_BUTTON_CAPS = { all: 10, url: 2, phone: 1 } as const;
/** The opt-out quick reply of a marketing template, in the template's language (the API knows the same words). */
export const OPT_OUT_BUTTON_TEXT: Record<Lang, string> = { en: 'Stop promotions', ar: 'إيقاف العروض', hi: 'प्रचार बंद करें' };
export const META_STATUSES = ['pending', 'approved', 'rejected', 'paused', 'disabled', 'failed'] as const;
export type MetaStatus = (typeof META_STATUSES)[number];
export const META_STATUS_TONES: Record<MetaStatus, Tone> = { pending: 'warning', approved: 'success', rejected: 'error', paused: 'warning', disabled: 'error', failed: 'error' };
export type MetaSubmission = {
  id: string;
  version: number;
  mode: 'mock' | 'live';
  wabaId: string;
  metaName: string;
  language: Lang;
  category: WhatsAppCategory;
  metaCategory: WhatsAppCategory | null;
  metaTemplateId: string | null;
  hasOptOutButton: boolean;
  status: MetaStatus;
  reason: string | null;
  statusChangedAt: string;
  lastSyncedAt: string | null;
  submittedBy: string | null;
  submittedAt: string;
  sample: boolean;
};
export type WhatsAppAtMeta = {
  category: WhatsAppCategory;
  categoryLocked: boolean;
  language: Lang;
  approvedVersion: number | null;
  number: { id: string; displayPhone: string; displayName: string; wabaId: string; mode: 'mock' | 'live' } | null;
  suggestedName: string;
  samples: { variable: string; value: string }[];
  hasOptOutButton: boolean;
  needsOptOutButton: boolean;
  submissions: MetaSubmission[];
  can: { submit: boolean; sync: boolean; suggestCategory: boolean; simulate: boolean };
};
export type CategorySuggestion = { category: WhatsAppCategory; current: WhatsAppCategory; confidence: string; reasons: string[]; callId: string | null; agentName: string };

export type Violation = { code: string; severity: 'block' | 'warn'; term: string };
export type Warning = { code: string; field?: string; params?: Record<string, string | number> };
export type SmsInfo = { encoding: 'gsm7' | 'ucs2'; units: number; segments: number; perSegment: number; characters: number };

export type Preview = {
  body: TemplateBody;
  rendered: Record<string, string>;
  html: string | null;
  /** M06-02: the plain-text part of a block-built email. */
  text?: string | null;
  sms: SmsInfo | null;
  whatsapp: { body: { position: number; variable: string }[]; header: { position: number; variable: string }[]; metaBody: string; metaHeader: string } | null;
  variables: string[];
  problems: { field: string; code: string; message: string }[];
  warnings: Warning[];
  violations: Violation[];
  blocked: boolean;
  brand: BrandKitRendering;
};

export type TemplateSummary = {
  id: string;
  name: string;
  brand: { id: string; name: string };
  channel: Channel;
  language: Lang;
  category: Category;
  season: string | null;
  version: number;
  status: ContentStatus;
  approvedVersion: number | null;
  savedAt: string;
  sample: boolean;
  /** M05-05: the newest version was written by the Content agent. */
  aiDraft?: boolean;
  snippet: { title: string; text: string };
  colours: { primary: string; background: string; text: string };
};

export type TemplateList = { canEdit: boolean; counts: Record<ContentStatus, number>; items: TemplateSummary[] };

export type StarterSummary = {
  key: string;
  season: string;
  seasonName: Record<Lang, string>;
  channel: Channel;
  language: Lang;
  category: Category;
  snippet: { title: string; text: string };
};
export type StarterList = { country: string; canEdit: boolean; previewBrand: { id: string; name: string } | null; seasons: { id: string; name: Record<Lang, string> }[]; items: StarterSummary[] };

export type VersionInfo = {
  version: number;
  status: ContentStatus;
  note: string;
  savedAt: string;
  savedBy: string;
  submittedBy: string | null;
  submittedAt: string | null;
  decidedBy: string | null;
  decidedAt: string | null;
  decisionReason: string | null;
  inboxRequestId: string | null;
  /** M05-05: the AI draft marker (null: written by a person). */
  aiDraft?: AiDraftInfo | null;
};

/** M05-05: what an AI-drafted version keeps for its AI chip. */
export type AiDraftInfo = { runId: string; agent: 'content'; confidence: string; reasons: string[]; fixes: string[]; brief: Record<string, string>; review: 'accepted' | 'dismissed' | null };

export type Usage = {
  id: string;
  version: number;
  versionStatus: ContentStatus;
  type: 'activity' | 'ab_variant';
  targetId: string;
  variant: string | null;
  campaign: { id: string; name: string };
  label: string;
  targetStatus: string | null;
};

export type TemplateDetail = {
  id: string;
  name: string;
  brand: { id: string; name: string };
  channel: Channel;
  language: Lang;
  category: Category;
  /** M07-02: Meta's category (WhatsApp templates only). */
  whatsappCategory?: WhatsAppCategory | null;
  season: string | null;
  starterKey: string | null;
  copiedFrom: string | null;
  archived: boolean;
  sample: boolean;
  createdBy: string;
  createdAt: string;
  version: number;
  status: ContentStatus;
  latest: VersionInfo & { body: TemplateBody; warnings: Warning[] };
  approvedVersion: number | null;
  versions: VersionInfo[];
  preview: Preview;
  usages: Usage[];
  approvedOnly: boolean;
  can: { edit: boolean; submit: boolean; withdraw: boolean; comment: boolean; duplicate: boolean; link: boolean; decideAiDraft?: boolean; changeCategory?: boolean; viewRun?: boolean };
};

export type TemplateReview = TemplateDetail & VersionInfo & { body: TemplateBody; approvedVersion: number | null; changes: { field: string; before: string | null; after: string | null }[] };

export type Comment = {
  id: string;
  version: number;
  parentId: string | null;
  body: string;
  author: { id: string; name: string };
  createdAt: string;
  editedAt: string | null;
  canEdit: boolean;
  editableUntil: string | null;
  replies?: Comment[];
};

export type UsageOption = { type: 'activity' | 'ab_variant'; id: string; label: string; status: string; campaign: { id: string; name: string }; variants: string[] };

export const STATUS_TONES: Record<ContentStatus, Tone> = { draft: 'neutral', awaiting_approval: 'warning', approved: 'success', rejected: 'error' };

export const statusKey = (status: ContentStatus) => `templates.status.${status.replace('_', '-')}` as MessageKey;
export const channelKey = (channel: Channel) => `templates.channel.${channel.replace('_', '-')}` as MessageKey;
export const variableKey = (name: string) => `templates.variable.${name.replace(/_/g, '-')}` as MessageKey;
export const fieldKey = (field: string) => `templates.field.${field.replace(/^body\./, '').replace(/\.\d+.*$/, '')}` as MessageKey;

const VIOLATION_KEYS: Record<string, MessageKey> = {
  banned_word: 'voice.violation.banned-word',
  unsupported_claim: 'voice.violation.unsupported-claim',
  price_without_currency: 'voice.violation.price-without-currency',
  price_not_total: 'voice.violation.price-not-total',
};

/** A content check's finding in words (opt-out per channel). */
export function violationText(t: Translate, violation: Violation, channel: Channel): string {
  if (violation.code === 'opt_out_missing') return t(channel === 'email' ? 'templates.check.unsubscribeMissing' : 'templates.check.optOutMissing');
  const key = VIOLATION_KEYS[violation.code];
  return key ? t(key, { term: violation.term }) : violation.code;
}

const WARNING_KEYS: Record<string, MessageKey> = {
  whatsapp_opt_out_button_missing: 'templates.warning.whatsappOptOut',
  whatsapp_variable_at_edge: 'templates.warning.whatsappEdge',
  sms_segments: 'templates.warning.smsSegments',
  subject_long: 'templates.warning.subjectLong',
  preheader_long: 'templates.warning.preheaderLong',
  language_mismatch: 'templates.warning.language',
  email_footer_address_missing: 'templates.warning.footerAddress',
  email_button_contrast: 'templates.warning.buttonContrast',
  price_without_currency: 'voice.violation.price-without-currency',
  price_not_total: 'voice.violation.price-not-total',
};

export function warningText(t: Translate, warning: Warning): string {
  const key = WARNING_KEYS[warning.code];
  return key ? t(key, { ...(warning.params ?? {}), term: String(warning.params?.term ?? '') }) : warning.code;
}

export type TemplateQuery = { tab?: string; channel?: string; language?: string; status?: string; q?: string; season?: string };
export const TEMPLATE_QUERY_KEYS = ['tab', 'channel', 'language', 'status', 'q', 'season'] as const;

export function templateQueryString(query: TemplateQuery): string {
  const params = new URLSearchParams();
  for (const key of TEMPLATE_QUERY_KEYS) if (query[key]) params.set(key, query[key]!);
  const text = params.toString();
  return text ? `?${text}` : '';
}

/** The email footer lines a preview shows (the kit's, with the sample unsubscribe link filled in). */
export function footerLines(preview: Preview): string[] {
  const footer = preview.brand.footer;
  if (!footer) return [];
  return [footer.senderName, footer.address, footer.registration, footer.unsubscribeLine.replace('{{unsubscribe_link}}', 'https://example.com/u/sample'), footer.legal].filter(Boolean);
}

// ------------------------------------------------------------ M05-05: Draft with AI

/** The channels the Content agent drafts (all template channels). */
export const DRAFT_CHANNELS: readonly Channel[] = ['email', 'whatsapp', 'sms', 'social', 'landing_page', 'push'];
export const BRIEF_FIELDS = [
  { field: 'goal', max: 200, multiline: false },
  { field: 'audience', max: 300, multiline: false },
  { field: 'offer', max: 300, multiline: false },
  { field: 'keyPoints', max: 600, multiline: true },
  { field: 'tone', max: 200, multiline: false },
] as const;

export type DraftReason = { code: string; field?: string; term?: string; message?: string };
export type DraftResult =
  | { language: Lang; status: 'created'; runId: string; templateId: string; name: string; confidence: string; reasons: string[]; fixes: string[]; warnings: Warning[]; preview: Preview }
  | { language: Lang; status: 'failed'; runId: string | null; reasons: DraftReason[] };

const FIX_KEYS: Record<string, MessageKey> = {
  opt_out_added: 'templates.ai.fix.optOutAdded',
  unsubscribe_added: 'templates.ai.fix.unsubscribeAdded',
  stop_button_added: 'templates.ai.fix.stopButtonAdded',
  retried: 'templates.ai.fix.retried',
  used_checked_draft: 'templates.ai.fix.usedChecked',
};

/** What the app did to an AI draft, in words. */
export function fixText(t: Translate, fix: string): string {
  const key = FIX_KEYS[fix];
  return key ? t(key) : fix;
}

const REASON_KEYS: Record<string, MessageKey> = {
  language_mismatch: 'templates.ai.reason.language',
  no_draft: 'templates.ai.reason.noDraft',
  agent_step_limit: 'templates.ai.reason.noDraft',
  agent_token_limit: 'templates.ai.reason.noDraft',
};

/** Why a language could not be drafted, in words. */
export function draftReasonText(t: Translate, reason: DraftReason, channel: Channel): string {
  if (['banned_word', 'unsupported_claim', 'opt_out_missing', 'price_without_currency', 'price_not_total'].includes(reason.code)) return violationText(t, { code: reason.code, severity: 'block', term: reason.term ?? '' }, channel);
  const key = REASON_KEYS[reason.code];
  if (key) return t(key);
  if (reason.message) return reason.field ? `${t(fieldKey(reason.field))}: ${reason.message}` : reason.message;
  return t('templates.ai.reason.other');
}

/** M05 system test (WD-35): something already scheduled or running whose template version is not approved. */
export type FlaggedUsage = { itemId: string; name: string; version: number; status: string; type: 'activity' | 'ab_variant'; targetId: string; label: string; variant: string; targetStatus: string; campaign: { id: string; name: string } };
export type ContentSettings = { approvedOnly: boolean; canEdit: boolean; flagged?: FlaggedUsage[] };
