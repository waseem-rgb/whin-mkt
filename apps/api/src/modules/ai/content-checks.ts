// M02-06: the deterministic content checks (REQUIREMENTS AI-6). No model is involved: the same text
// always gets the same answer, so the Content agent's drafts, the brand voice preview and the
// evaluation suite (M02-07) can rely on them. Checks:
//   - banned words and phrases of the brand (exact, or a simple pattern with *), in any language,
//     after folding case, Arabic diacritics and letter forms, Hindi nukta and zero-width characters;
//   - absolute claims ("best", "guaranteed", "100%", "الأفضل", "सबसे सस्ता"…) the brand has not
//     listed as proven;
//   - prices: a price without its currency (the country pack's words, UAE consumer protection) and
//     a price that is not the total ("+ VAT", "excl. GST", "غير شامل الضريبة");
//   - compliance phrases: promotional SMS must say how to opt out (the country pack's phrases).

export type CheckCode = 'banned_word' | 'unsupported_claim' | 'price_without_currency' | 'price_not_total' | 'opt_out_missing';
export type Violation = { code: CheckCode; severity: 'block' | 'warn'; term: string };
export type Script = 'latin' | 'arabic' | 'devanagari' | 'none';

export type BannedTerm = { text: string; match: 'exact' | 'pattern'; language: 'all' | 'en' | 'ar' | 'hi' };
export type ClaimRules = { noAbsoluteClaims: boolean; totalPrices: boolean; proven: string[] };
export type Pricing = { currency: string; currencyWords: string[]; priceWords: string[] };

export type CheckOptions = {
  banned: BannedTerm[];
  claims: ClaimRules;
  /** The country's price words (country pack, or the fallback for its currency). */
  pricing: Pricing | null;
  /** Phrases that count as opt-out text; null when the send does not need one. */
  optOutPhrases: string[] | null;
  /** When the pack names one: the opt-out mechanism that must also appear (e.g. "7726"). */
  optOutMechanism?: string[];
};

const ZERO_WIDTH = /[​-‏⁠﻿­]/g;
// Latin accents, Arabic harakat, hamza marks, superscript alef, Quranic marks, tatweel; Devanagari nukta.
const MARKS = /[̀-ͯؐ-ًؚ-ٰٟۖ-ۭـ़]/g;
const DIGITS: [RegExp, number][] = [
  [/[٠-٩]/g, 0x0660],
  [/[۰-۹]/g, 0x06f0],
  [/[०-९]/g, 0x0966],
];

/**
 * The form both the text and the terms are compared in: NFKD (so أ إ آ become ا plus a mark, क़
 * becomes क plus nukta), marks and zero-width characters removed, ى → ي, ة → ه, Arabic-Indic and
 * Devanagari digits → 0-9, ٪ → %, lower case, spaces folded.
 */
export function normaliseText(text: string): string {
  let out = text.normalize('NFKD').replace(ZERO_WIDTH, '').replace(MARKS, '');
  for (const [pattern, zero] of DIGITS) out = out.replace(pattern, (digit) => String(digit.charCodeAt(0) - zero));
  return out.replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/٪/g, '%').toLowerCase().replace(/\s+/g, ' ').trim();
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const WORD = '[\\p{L}\\p{N}\\p{M}]';
const ARABIC = /[؀-ۿ]/;
// Arabic attaches "and", "with", "the"… to the word: والأفضل, بالمجان.
const ARABIC_PREFIX = '(?:[وفبلك]?(?:ال)?|لل)';

function termPattern(term: string, match: 'exact' | 'pattern'): RegExp | null {
  const normal = normaliseText(term);
  if (!normal) return null;
  const body = match === 'pattern' ? normal.split('*').map(escape).join(`${WORD}*`) : escape(normal);
  const prefix = ARABIC.test(normal.charAt(0)) ? ARABIC_PREFIX : '';
  return new RegExp(`(?<!${WORD})${prefix}${body}(?!${WORD})`, 'u');
}

/** Absolute claims that need proof, in English, Arabic, Hindi and Hinglish (normalised forms). */
export const CLAIM_TERMS = [
  'best', 'the best', 'number one', 'no. 1', 'no 1', '#1', 'guaranteed', 'guarantee', '100%', '100 %', 'cheapest', 'lowest price', 'lowest prices',
  'unbeatable', 'risk-free', 'risk free', 'miracle', 'world\'s best', 'افضل', 'مضمون', 'مضمونه', 'ضمان', 'ارخص', 'رقم 1', 'لا يقبل المنافسه',
  'सबसे अच्छा', 'सबसे अच्छी', 'सबसे अच्छे', 'सर्वश्रेष्ठ', 'गारंटी', 'गारंटीड', 'सबसे सस्ता', 'सबसे सस्ती', 'सबसे सस्ते', 'नंबर 1', 'नंबर वन', 'बेस्ट',
  'sabse accha', 'sabse achha', 'sabse sasta',
  // M23-07: Tamil, Telugu, Bengali, Marathi, Gujarati, Kannada, Malayalam.
  'மிகச் சிறந்த', 'உத்தரவாதம்', 'நம்பர் 1', 'அத்யுத்தம', 'అత్యుత్తమ', 'అత్యుత్తమమైన', 'గ్యారంటీ', 'హామీ', 'నంబర్ 1',
  'সেরা', 'সর্বশ্রেষ্ঠ', 'গ্যারান্টি', 'নম্বর 1', 'सर्वोत्तम', 'हमखास', 'गॅरंटी', 'नंबर 1', 'શ્રેષ્ઠ', 'સર્વશ્રેષ્ઠ', 'ગેરંટી', 'નંબર 1',
  'ಅತ್ಯುತ್ತಮ', 'ಗ್ಯಾರಂಟಿ', 'ಖಾತರಿ', 'ನಂಬರ್ 1', 'ഏറ്റവും മികച്ച', 'ഗ്യാരണ്ടി', 'ഉറപ്പ്', 'നമ്പർ 1',
];
const CLAIMS = CLAIM_TERMS.map((term) => ({ term, pattern: termPattern(term, 'exact')! }));

/** "Not the total price" wording (normalised forms). */
const NOT_TOTAL = [
  /\+\s*(vat|gst|tax|taxes)(?!\p{L})/u,
  /(excl\.?|excluding|exclusive of|plus|before)\s+(vat|gst|tax|taxes)(?!\p{L})/u,
  /(tax|taxes|gst|vat) (extra|not included)/u,
  /غير شامل/u,
  /لا (يشمل|تشمل) (ال)?ضريبه/u,
  /\+\s*(ال)?ضريبه/u,
  /(जीएसटी|gst|टैक्स|कर) (अलग|अतिरिक्त)/u,
  /\+\s*(जीएसटी|टैक्स)/u,
];

/** Currency words for packs without a consumer protection section (India). */
export const FALLBACK_PRICING: Record<string, Pricing> = {
  INR: {
    currency: 'INR',
    currencyWords: ['₹', 'rs', 'rs.', 'inr', 'rupee', 'rupees', 'रु', 'रुपये', 'रुपए', 'रुपया', 'روبيه'],
    priceWords: ['price', 'only', 'just', 'now', 'mrp', 'कीमत', 'दाम', 'सिर्फ', 'केवल', 'मात्र', 'سعر', 'فقط'],
  },
  AED: {
    currency: 'AED',
    currencyWords: ['aed', 'dhs', 'dirham', 'درهم', 'د.ا'],
    priceWords: ['price', 'only', 'just', 'now', 'سعر', 'بسعر', 'فقط'],
  },
};

function hasWord(text: string, words: string[]): boolean {
  return words.some((word) => {
    const normal = normaliseText(word);
    if (!normal) return false;
    // Symbols (₹, $) anywhere; words on their own (so "rs" is not found in "offers").
    return /^[\p{L}\p{N}]/u.test(normal) ? termPattern(normal, 'exact')!.test(text) : text.includes(normal);
  });
}

/** Runs every check on `text`; the violations come in a fixed order (block first). */
export function runContentChecks(text: string, options: CheckOptions): Violation[] {
  const normal = normaliseText(text);
  const out: Violation[] = [];
  if (!normal) return out;

  for (const banned of options.banned) {
    const pattern = termPattern(banned.text, banned.match);
    if (pattern?.test(normal)) out.push({ code: 'banned_word', severity: 'block', term: banned.text });
  }

  if (options.claims.noAbsoluteClaims) {
    // Claims the brand can prove are allowed: their phrases are taken out first.
    let rest = normal;
    for (const proven of options.claims.proven) {
      const pattern = termPattern(proven, 'exact');
      if (pattern) rest = rest.replace(new RegExp(pattern.source, 'gu'), ' ');
    }
    const seen = new Set<string>();
    for (const claim of CLAIMS) {
      if (!claim.pattern.test(rest)) continue;
      // "the best" and "best" are one finding.
      if ([...seen].some((term) => claim.term.includes(term) || term.includes(claim.term))) continue;
      seen.add(claim.term);
      out.push({ code: 'unsupported_claim', severity: 'block', term: claim.term });
    }
  }

  const mechanismOk = !options.optOutMechanism?.length || options.optOutMechanism.some((token) => normal.includes(normaliseText(token)));
  if (options.optOutPhrases && (!mechanismOk || !options.optOutPhrases.some((phrase) => normaliseText(phrase) && normal.includes(normaliseText(phrase))))) {
    out.push({ code: 'opt_out_missing', severity: 'block', term: '' });
  }

  if (options.pricing && !hasWord(normal, options.pricing.currencyWords)) {
    const words = options.pricing.priceWords.map((word) => escape(normaliseText(word))).filter(Boolean).join('|');
    const priceLike = new RegExp(`(?<!\\p{L})(?:${words})\\s*:?\\s*\\d+(?:[.,]\\d+)?(?![\\d%:]|\\s*%)`, 'u');
    if (words && priceLike.test(normal)) out.push({ code: 'price_without_currency', severity: 'warn', term: options.pricing.currency });
  }
  if (options.claims.totalPrices) {
    const found = NOT_TOTAL.map((pattern) => pattern.exec(normal)?.[0]).find(Boolean);
    if (found) out.push({ code: 'price_not_total', severity: 'warn', term: found.trim() });
  }
  return out;
}

/** The main script of a text (letters counted), for "answered in the right language" checks. */
export function scriptOf(text: string): Script {
  const count = (pattern: RegExp) => (text.match(pattern) ?? []).length;
  const counts: [Script, number][] = [
    ['arabic', count(/[ؠ-ي]/g)],
    ['devanagari', count(/[ऀ-ॿ]/g)],
    ['latin', count(/[A-Za-z]/g)],
  ];
  counts.sort((a, b) => b[1] - a[1]);
  return counts[0]![1] > 0 ? counts[0]![0] : 'none';
}

/** Whether `text` is written in `language` (Hindi in Hinglish counts when allowed). */
export function inLanguage(text: string, language: 'en' | 'ar' | 'hi', hinglish = false): boolean {
  const script = scriptOf(text);
  if (language === 'ar') return script === 'arabic';
  if (language === 'hi') return script === 'devanagari' || (hinglish && script === 'latin');
  return script === 'latin';
}
