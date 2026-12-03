// M07-02: the pure rules of a WhatsApp template at Meta — the template's Meta name, the components
// Meta's template API takes (header text or media, body, footer, buttons) with the numbered
// placeholders and their sample values, the opt-out quick reply of marketing templates, and the
// category a template looks like (the fake AI provider and tests use it). No database here.
import type { Language } from '../../errors/messages.js';
import { normaliseText } from '../ai/content-checks.js';
import { type Button, OPT_OUT_BUTTON_TEXT, sampleValues, type TemplateBody, type VariableName, type WhatsAppCategory, whatsappMapping } from '../content/template-rules.js';

export { WHATSAPP_CATEGORIES, type WhatsAppCategory } from '../content/template-rules.js';

/** Meta's template name: lower case letters, digits and "_" (at most 512). */
export function metaNameFrom(name: string): string {
  const ascii = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60);
  return ascii || 'template';
}

export const META_NAME = /^[a-z0-9_]{1,512}$/;

/** Words of an opt-out button (any language), and the payload our opt-out button replies carry. */
export const OPT_OUT_PAYLOAD = 'WHIN_OPT_OUT';
const OPT_OUT_WORDS = ['stop', 'opt out', 'unsubscribe', ...Object.values(OPT_OUT_BUTTON_TEXT)];

/** A quick reply that stops promotions (the M05 rule's stop words plus our own button text). */
export function isOptOutText(text: string, extraStopWords: readonly string[] = []): boolean {
  const said = normaliseText(text);
  return [...OPT_OUT_WORDS, ...extraStopWords].map((word) => normaliseText(word)).some((word) => word.length >= 3 && said.includes(word));
}

export function hasOptOutButton(body: TemplateBody, extraStopWords: readonly string[] = []): boolean {
  return (body.buttons ?? []).some((button) => button.type === 'quick_reply' && isOptOutText(button.text, extraStopWords));
}

export type SampleValues = Partial<Record<VariableName, string>>;
export type Mapping = ReturnType<typeof whatsappMapping>;

/** The variables a template uses (header and body), each with the sample value to show Meta. */
export function samplesFor(body: TemplateBody, language: Language, brandName: string, given: SampleValues = {}): { variable: VariableName; value: string }[] {
  const mapping = whatsappMapping(body);
  const defaults = sampleValues(language, brandName);
  const names = [...new Set([...mapping.header, ...mapping.body].map((item) => item.variable))];
  return names.map((variable) => ({ variable, value: (Object.prototype.hasOwnProperty.call(given, variable) ? given[variable] : defaults[variable]) ?? '' }));
}

export type HeaderMediaHandle = { format: 'IMAGE' | 'VIDEO' | 'DOCUMENT'; handle: string };

/**
 * The components Meta's template API takes. Text placeholders are numbered {{1}}, {{2}}… (header
 * and body each from 1) with an example value for each; a media header carries an example handle.
 * Authentication templates use Meta's fixed wording (a code with a copy button): our text is only
 * the preview.
 */
export function buildComponents(category: WhatsAppCategory, body: TemplateBody, samples: Record<string, string>, media: HeaderMediaHandle | null): unknown[] {
  if (category === 'authentication') {
    return [
      { type: 'BODY', add_security_recommendation: true },
      { type: 'FOOTER', code_expiration_minutes: 10 },
      { type: 'BUTTONS', buttons: [{ type: 'OTP', otp_type: 'COPY_CODE', text: 'Copy code' }] },
    ];
  }
  const mapping = whatsappMapping(body);
  const value = (variable: VariableName) => samples[variable] ?? '';
  const components: unknown[] = [];
  if (media) components.push({ type: 'HEADER', format: media.format, example: { header_handle: [media.handle] } });
  else if (body.header) {
    components.push({ type: 'HEADER', format: 'TEXT', text: mapping.metaHeader, ...(mapping.header.length ? { example: { header_text: mapping.header.map((item) => value(item.variable)) } } : {}) });
  }
  components.push({ type: 'BODY', text: mapping.metaBody, ...(mapping.body.length ? { example: { body_text: [mapping.body.map((item) => value(item.variable))] } } : {}) });
  if (body.footer) components.push({ type: 'FOOTER', text: body.footer });
  const buttons = (body.buttons ?? []).map(metaButton);
  if (buttons.length) components.push({ type: 'BUTTONS', buttons });
  return components;
}

function metaButton(button: Button): Record<string, string> {
  if (button.type === 'url') return { type: 'URL', text: button.text, url: button.url };
  if (button.type === 'phone') return { type: 'PHONE_NUMBER', text: button.text, phone_number: button.phone ?? '' };
  return { type: 'QUICK_REPLY', text: button.text };
}

// ------------------------------------------------------------ what a template looks like

export type CategoryGuess = { category: WhatsAppCategory; reasons: ('code_words' | 'offer_words' | 'order_words' | 'opt_out_button' | 'no_offer')[]; confidence: number };

const CODE_WORDS = ['otp', 'one-time', 'one time', 'verification code', 'verify', 'login code', 'passcode', 'رمز التحقق', 'ओटीपी', 'सत्यापन कोड'];
const OFFER_WORDS = ['offer', 'sale', 'discount', '% off', 'deal', 'shop now', 'new collection', 'festive', 'coupon', 'free', 'عرض', 'خصم', 'تخفيض', 'ऑफ़र', 'छूट', 'सेल'];
const ORDER_WORDS = ['order', 'delivery', 'delivered', 'shipped', 'appointment', 'receipt', 'invoice', 'payment', 'booking', 'reminder', 'طلب', 'توصيل', 'موعد', 'ऑर्डर', 'डिलीवरी', 'भुगतान'];

/** A plain guess from the words (the fake AI provider answers with it; the real model decides itself). */
export function guessCategory(text: string, optOutButton: boolean): CategoryGuess {
  const said = normaliseText(text);
  const has = (words: string[]) => words.some((word) => said.includes(normaliseText(word)));
  if (has(CODE_WORDS)) return { category: 'authentication', reasons: ['code_words'], confidence: 0.9 };
  if (has(OFFER_WORDS)) return { category: 'marketing', reasons: ['offer_words', ...(optOutButton ? (['opt_out_button'] as const) : [])], confidence: 0.88 };
  if (has(ORDER_WORDS)) return { category: 'utility', reasons: ['order_words', 'no_offer'], confidence: 0.8 };
  return { category: 'marketing', reasons: ['no_offer'], confidence: 0.55 };
}
