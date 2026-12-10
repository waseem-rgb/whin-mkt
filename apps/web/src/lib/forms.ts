// M08-01: forms as the API sends them, and the small helpers the builder and the public form share.

export type FormLanguage = 'en' | 'ar' | 'hi';
export type LocalText = Partial<Record<FormLanguage, string>>;
export type FieldType = 'text' | 'email' | 'phone' | 'number' | 'select' | 'multi_select' | 'checkbox' | 'textarea' | 'date' | 'hidden';
export type FieldMap = 'first_name' | 'last_name' | 'name' | 'email' | 'phone' | 'whatsapp' | 'company_name' | 'city';
export type ConsentPurpose = 'email' | 'whatsapp' | 'sms' | 'calls';
export type FormStatus = 'draft' | 'live' | 'paused' | 'archived';

export const FIELD_TYPES: FieldType[] = ['text', 'email', 'phone', 'number', 'select', 'multi_select', 'checkbox', 'textarea', 'date', 'hidden'];
export const FIELD_MAPS: FieldMap[] = ['first_name', 'last_name', 'name', 'email', 'phone', 'whatsapp', 'company_name', 'city'];
export const CONSENT_PURPOSES: ConsentPurpose[] = ['email', 'whatsapp', 'sms', 'calls'];
export const FORM_LANGUAGES: FormLanguage[] = ['en', 'ar', 'hi'];
export const UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content'] as const;
/** M13-03: the ad click ids a form passes on. */
export const CLICK_ID_KEYS = ['gclid', 'fbclid', 'li_fat_id'] as const;

export type FormField = {
  key: string;
  type: FieldType;
  label: LocalText;
  help?: LocalText;
  required: boolean;
  maps?: FieldMap | null;
  options?: { value: string; label: LocalText }[];
  minLength?: number | null;
  maxLength?: number | null;
  pattern?: string | null;
  min?: number | null;
  max?: number | null;
  defaultCountry?: string | null;
  value?: string | null;
};

export type FormDefinition = {
  languages: FormLanguage[];
  defaultLanguage: FormLanguage;
  title: LocalText;
  intro: LocalText;
  submitLabel: LocalText;
  fields: FormField[];
  consents: ConsentPurpose[];
  thankYou: { kind: 'message'; message: LocalText } | { kind: 'redirect'; url: string };
  spam: { minSeconds: number; challenge: 'none' | 'proof_of_work'; captcha: 'none' | 'hcaptcha' | 'turnstile' };
  doubleOptIn: boolean;
};

export type FormSummary = {
  id: string;
  name: string;
  brand: { id: string; name: string };
  status: FormStatus;
  publishedVersion: number | null;
  draftChanged: boolean;
  campaign: { id: string; name: string } | null;
  submissions: number;
  leads: number;
  lastSubmissionAt: string | null;
  updatedAt: string;
};

export type FormDetail = FormSummary & {
  publicKey: string;
  draft: FormDefinition;
  hostedUrl: string;
  embed: { iframe: string; script: string };
  consentPreview: Record<string, Record<string, string>>;
  noticeLink: Record<string, { text: string; url: string | null }>;
  createdBy: string;
  createdAt: string;
};

export type FormOptions = {
  brands: { id: string; name: string; defaultLanguage: FormLanguage }[];
  campaigns: { id: string; name: string; brandId: string | null }[];
  country: string;
  languages: FormLanguage[];
  doubleOptInDefault: boolean;
  captchaLive: boolean;
};

export type Submission = {
  id: string;
  number: number;
  status: string;
  version: number;
  language: string;
  receivedAt: string;
  answers: Record<string, string | string[] | boolean>;
  utm: Record<string, string>;
  page: string | null;
  referrer: string | null;
  consents: string[];
  consentStatus: 'none' | 'recorded' | 'pending' | 'confirmed' | 'expired';
  /** WD-89: WhatsApp / SMS / call boxes ticked next to a typed phone (kept, not recorded). */
  consentsNotRecorded: string[];
  /** WD-89: whether the answer reached a contact. */
  linkStatus: 'linked' | 'awaiting_confirmation' | 'not_confirmed' | 'not_linked';
  contact: { id: string; name: string } | null;
  lead: { id: string; status: string; score: number; mql: boolean } | null;
  campaign: { id: string; name: string } | null;
  masked: boolean;
};

export type SubmissionPage = {
  items: Submission[];
  nextCursor: string | null;
  fields: { key: string; type: string; label: LocalText }[];
  blocked: { spam: number; duplicate: number };
  masked: boolean;
};

export type PublicField = { key: string; type: FieldType; label: string; help: string; required: boolean; options: { value: string; label: string }[]; minLength: number | null; maxLength: number | null; min: number | null; max: number | null; defaultCountry: string | null };

export type PublicForm = {
  key: string;
  brand: string;
  language: FormLanguage;
  languages: FormLanguage[];
  direction: 'ltr' | 'rtl';
  closed: boolean;
  title: string;
  intro: string;
  submitLabel: string;
  fields: PublicField[];
  consents: { purpose: ConsentPurpose; text: string }[];
  notice: { text: string; url: string | null };
  token: string;
  challenge: { kind: 'none' | 'proof_of_work'; bits: number };
  captcha: 'none' | 'hcaptcha' | 'turnstile';
  minSeconds: number;
};

export type SubmitAnswer = { received: boolean; thankYou: { kind: 'message'; message: string } | { kind: 'redirect'; url: string }; confirmByEmail: boolean; /** M11-01: for the brand's site script (a linked answer only). */ receipt?: string };

export const STATUS_TONE: Record<FormStatus, 'success' | 'warning' | 'neutral' | 'info'> = { draft: 'neutral', live: 'success', paused: 'warning', archived: 'neutral' };

/** The text in a language, else the form's default language, else any. */
export function textIn(text: LocalText | undefined, language: FormLanguage, fallback: FormLanguage): string {
  return text?.[language] || text?.[fallback] || Object.values(text ?? {}).find(Boolean) || '';
}

/** A field key from a label: lower case, letters, digits and underscores. */
export function keyFrom(label: string, taken: string[]): string {
  const base =
    label
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 30) || 'field';
  const start = /^[a-z]/.test(base) ? base : `f_${base}`;
  let key = start;
  for (let n = 2; taken.includes(key) || /^utm_|^(website|page|referrer|gclid|fbclid|li_fat_id)$/.test(key); n++) key = `${start}_${n}`;
  return key;
}

/**
 * The tracking a page carries: UTM tags from the address (or the embedding page's, passed on by
 * embed.js), the page itself and where the visitor came from.
 */
export function trackingFrom(search: URLSearchParams, page: string, referrer: string): Record<string, string> {
  const tracking: Record<string, string> = {};
  for (const key of UTM_KEYS) {
    const value = search.get(key);
    if (value) tracking[key] = value.slice(0, 200);
  }
  // M13-03 (WD-178): ad click ids (Google, Meta, LinkedIn) for offline conversions; the API keeps
  // them on the lead and sends them only with the consent the country pack asks.
  for (const key of CLICK_ID_KEYS) {
    const value = search.get(key);
    if (value && /^[A-Za-z0-9._-]{8,200}$/.test(value)) tracking[key] = value;
  }
  tracking.page = (search.get('page') || page).slice(0, 1000);
  const from = search.get('ref') || referrer;
  if (from) tracking.referrer = from.slice(0, 1000);
  // M08-02 / M08-03: the landing page or pop-up the form is shown on; M18-02: a prospect's invitation (pr_) (the API checks it).
  const via = search.get('via');
  if (via && /^(lp_[A-Za-z0-9_-]{16,40}|pu_[0-9a-f-]{36}_[ab]|pr_[A-Za-z0-9_-]{32})$/.test(via)) tracking.via = via;
  return tracking;
}

function zeroBits(bytes: Uint8Array): number {
  let bits = 0;
  for (const byte of bytes) {
    if (byte === 0) {
      bits += 8;
      continue;
    }
    bits += Math.clz32(byte) - 24;
    break;
  }
  return bits;
}

/**
 * The proof of work (WD-64): a number whose SHA-256 with the start token begins with `bits` zero
 * bits. A person's browser finds one in about a second; a flood of posts costs a bot a lot.
 */
export async function solveProofOfWork(token: string, bits: number, digest: (data: Uint8Array) => Promise<ArrayBuffer> = (data) => crypto.subtle.digest('SHA-256', data as BufferSource)): Promise<string> {
  const encoder = new TextEncoder();
  for (let nonce = 0; nonce < 1e9; nonce++) {
    const hash = new Uint8Array(await digest(encoder.encode(`${token}:${nonce}`)));
    if (zeroBits(hash) >= bits) return String(nonce);
  }
  throw new Error('no nonce');
}
