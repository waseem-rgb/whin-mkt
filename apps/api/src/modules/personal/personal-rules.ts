// M26: the pure rules of the personalisation engine (no database): who is in the always-on control
// group, which block version fits a person, the text in their language, and a seeded random source
// with Beta sampling for the bandits (WD-350, WD-351).
import { createHash } from 'node:crypto';

export const LANGUAGES = ['en', 'ar', 'hi'] as const;
export type Language = (typeof LANGUAGES)[number];
export const KEY = /^[a-z][a-z0-9_]{1,29}$/;
export const HTTPS = /^https:\/\/[^\s<>"]+$/;
/** A purchase within this many days after a decision is its outcome. */
export const OUTCOME_DAYS = 7;
export const DEFAULT_CONTROL_PCT = 10;
export const MIN_CONTROL_PCT = 5;
export const MAX_CONTROL_PCT = 50;

/** What the engine knows about a person when it decides (nothing beyond language without profiling consent). */
export type PersonContext = {
  contactId: string;
  /** Latest profiling consent is "given" and the person is active, not erased or merged. */
  profiling: boolean;
  language: Language;
  city: string | null;
  clvBand: 'top' | 'middle' | 'low' | null;
  discountBand: 'high' | 'medium' | 'low' | null;
  favourite: string | null;
  /** Products the person is likely to want (M24 affinity), lower-case keys. */
  affinity: string[];
  bestChannel: 'email' | 'whatsapp' | 'sms' | 'push' | null;
  nextPurchase: 'upcoming' | 'overdue' | null;
  segments: string[];
};

/** A visitor nobody knows (or a person not personalised): defaults only. */
export const anonymous = (language: Language = 'en'): PersonContext => ({ contactId: '', profiling: false, language, city: null, clvBand: null, discountBand: null, favourite: null, affinity: [], bestChannel: null, nextPurchase: null, segments: [] });

export const productKey = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase().slice(0, 120);

// ------------------------------------------------------------ control group

/** A stable number 0–9999 for a subject and a person (the same every time). */
export function bucketOf(subjectId: string, personKey: string): number {
  const digest = createHash('sha256').update(`${subjectId}:${personKey}`).digest();
  return digest.readUInt32BE(0) % 10_000;
}

/** In the always-on control group of this subject (control_pct %, the same people every time). */
export function inControl(subjectId: string, personKey: string, controlPct: number): boolean {
  return bucketOf(`control:${subjectId}`, personKey) < Math.round(controlPct * 100);
}

// ------------------------------------------------------------ block versions

export const RULE_KINDS = ['clv_band', 'discount_band', 'affinity', 'segment', 'language', 'best_channel', 'next_purchase', 'default'] as const;
export type RuleKind = (typeof RULE_KINDS)[number];
export const RULE_VALUES: Partial<Record<RuleKind, readonly string[]>> = {
  clv_band: ['top', 'middle', 'low'],
  discount_band: ['high', 'medium', 'low'],
  language: LANGUAGES,
  best_channel: ['email', 'whatsapp', 'sms', 'push'],
  next_purchase: ['upcoming', 'overdue'],
};
export type Rule = { kind: RuleKind; value: string | null };
export type BlockText = { title: string; text: string; button: string | null; url: string | null; imageUrl: string | null };
export type Variant = { id: string; name: string; rule: Rule; content: Partial<Record<Language, BlockText>> };

/** Whether a version's rule fits the person (the default always does). */
export function ruleFits(rule: Rule, person: PersonContext): boolean {
  switch (rule.kind) {
    case 'default':
      return true;
    case 'clv_band':
      return person.clvBand === rule.value;
    case 'discount_band':
      return person.discountBand === rule.value;
    case 'affinity': {
      const wanted = productKey(rule.value ?? '');
      return Boolean(wanted) && (person.affinity.includes(wanted) || (person.favourite !== null && productKey(person.favourite) === wanted));
    }
    case 'segment':
      return rule.value !== null && person.segments.includes(rule.value);
    case 'language':
      return person.language === rule.value;
    case 'best_channel':
      return person.bestChannel === rule.value;
    case 'next_purchase':
      return person.nextPurchase === rule.value;
  }
}

export type BlockChoice = { variant: Variant; arm: 'personal' | 'control' | 'default'; reason: { code: string; rule?: Rule } };

/**
 * The version for a person: without profiling consent the default (not profiled); in the control
 * group the default (measured against); otherwise the first version whose rule fits.
 */
export function chooseVariant(block: { id: string; control_pct: number; variants: Variant[] }, person: PersonContext, personKey: string): BlockChoice {
  const fallback = block.variants.at(-1)!;
  if (!person.profiling) return { variant: fallback, arm: 'default', reason: { code: 'no_profiling' } };
  if (inControl(block.id, personKey, block.control_pct)) return { variant: fallback, arm: 'control', reason: { code: 'control_group' } };
  const found = block.variants.find((variant) => ruleFits(variant.rule, person)) ?? fallback;
  return { variant: found, arm: 'personal', reason: { code: found.rule.kind === 'default' ? 'no_rule_fits' : 'rule_fits', rule: found.rule } };
}

/** The text in the person's language, else English, else the first written. */
export function textIn<T>(content: Partial<Record<Language, T>>, language: string | null | undefined): { language: Language; text: T } | null {
  const wanted = (LANGUAGES as readonly string[]).includes(language ?? '') ? (language as Language) : null;
  const pick = (wanted && content[wanted] ? wanted : null) ?? (content.en ? 'en' : null) ?? LANGUAGES.find((item) => content[item]) ?? null;
  return pick ? { language: pick, text: content[pick]! } : null;
}

/** A block's text as one plain text for an email: title, text and the button's link. */
export function blockAsText(text: BlockText): string {
  return [text.title, text.text, text.button && text.url ? `${text.button}: ${text.url}` : text.url].filter(Boolean).join('\n');
}

// ------------------------------------------------------------ random numbers (seeded)

export type Random = () => number;

/** mulberry32: a small, fast seeded generator (the same seed gives the same numbers). */
export function seeded(seed: number): Random {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

export function seedOf(text: string): number {
  return createHash('sha256').update(text).digest().readUInt32BE(0);
}

function normal(random: Random): number {
  let u = 0;
  while (u === 0) u = random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * random());
}

/** Gamma(shape, 1) by Marsaglia and Tsang. */
export function gammaSample(shape: number, random: Random): number {
  if (shape < 1) return gammaSample(shape + 1, random) * Math.pow(random() || 1e-12, 1 / shape);
  const d = shape - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  for (;;) {
    let x = 0;
    let v = 0;
    do {
      x = normal(random);
      v = 1 + c * x;
    } while (v <= 0);
    v = v * v * v;
    const u = random();
    if (u < 1 - 0.0331 * x ** 4 || Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
  }
}

export function betaSample(a: number, b: number, random: Random): number {
  const x = gammaSample(a, random);
  const y = gammaSample(b, random);
  return x / (x + y);
}
