// M12-03, M12-04: the pure rules of the social inbox and listening, tested without a database
// (social-inbox-rules.test.ts):
// - the sentiment of a comment, message or mention: a small local classifier (word lists in English,
//   Arabic and Hindi, with negation), deterministic and free — no AI call (WD-154);
// - the language of a text (by its script);
// - the reply window of a direct message per network (WD-156): Facebook and Instagram 24 hours after
//   the person's last message (Meta's standard messaging window), X none; LinkedIn and YouTube have
//   no direct messages here;
// - listening keywords (cleaning, the limit per brand) and the spike rule (WD-157);
// - the week a weekly summary covers (Monday to Sunday in the company's time zone, WD-158).
// No imports besides types, so the seed script can load it directly.
import type { Network } from './social-networks.js';

export const ITEM_KINDS = ['comment', 'dm', 'mention'] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];
export const SENTIMENTS = ['positive', 'neutral', 'negative'] as const;
export type Sentiment = (typeof SENTIMENTS)[number];
export type Lang = 'en' | 'ar' | 'hi';

/** Networks whose direct messages reach this inbox. */
export const DM_NETWORKS: readonly Network[] = ['facebook', 'instagram', 'x'];
/** Hours after the person's last message within which a free reply may go (null: no window). */
export const DM_WINDOW_HOURS: Record<Network, number | null> = { facebook: 24, instagram: 24, x: null, linkedin: null, youtube: null, tiktok: null };

export type DmWindow = { applies: boolean; open: boolean; closesAt: string | null; minutesLeft: number };

/** The reply window of a direct message whose person last wrote at `lastInboundAt`. */
export function dmWindow(network: Network, kind: ItemKind, lastInboundAt: Date | null, now: Date): DmWindow {
  const hours = kind === 'dm' ? DM_WINDOW_HOURS[network] : null;
  if (hours === null) return { applies: false, open: true, closesAt: null, minutesLeft: 0 };
  if (!lastInboundAt) return { applies: true, open: false, closesAt: null, minutesLeft: 0 };
  const closes = lastInboundAt.getTime() + hours * 3_600_000;
  const left = closes - now.getTime();
  return { applies: true, open: left > 0, closesAt: new Date(closes).toISOString(), minutesLeft: left > 0 ? Math.floor(left / 60_000) : 0 };
}

/** The longest reply per network and kind (a public reply follows the network's post limit; a DM 2,000 here). */
export function replyLimit(network: Network, kind: ItemKind): number {
  if (kind === 'dm') return 2000;
  return network === 'x' ? 280 : 2000;
}

// ------------------------------------------------------------------ language and sentiment

export function languageOf(text: string): Lang {
  const arabic = (text.match(/[؀-ۿ]/g) ?? []).length;
  const devanagari = (text.match(/[ऀ-ॿ]/g) ?? []).length;
  if (arabic === 0 && devanagari === 0) return 'en';
  return arabic >= devanagari ? 'ar' : 'hi';
}

// Words people use about a shop, its products and its service. Latin words are matched as whole
// words (lower case); Arabic and Devanagari words as parts of words (prefixes like "ال" / "و").
const POSITIVE_EN = ['love', 'loved', 'lovely', 'great', 'excellent', 'amazing', 'awesome', 'beautiful', 'good', 'happy', 'thanks', 'thank', 'best', 'perfect', 'recommend', 'fantastic', 'nice', 'wonderful', 'helpful', 'fast', 'gorgeous', 'superb', 'pleased', 'delighted', 'badhiya', 'accha', 'mast'];
const NEGATIVE_EN = ['bad', 'worst', 'terrible', 'awful', 'poor', 'broken', 'damaged', 'late', 'delay', 'delayed', 'refund', 'angry', 'disappointed', 'disappointing', 'rude', 'scam', 'fraud', 'never', 'waste', 'useless', 'cheated', 'complaint', 'complaints', 'horrible', 'faulty', 'missing', 'cancelled', 'unhappy', 'overpriced', 'fake', 'bekar', 'ghatiya', 'kharab'];
const POSITIVE_AR = ['جيد', 'رائع', 'ممتاز', 'جميل', 'شكرا', 'شكراً', 'أحب', 'احب', 'سعيد', 'افضل', 'أفضل', 'روعة', 'مذهل', 'جودة عالية', 'أنصح', 'انصح', 'سريع'];
const NEGATIVE_AR = ['سيء', 'سيئ', 'سيئة', 'أسوأ', 'اسوأ', 'متأخر', 'تأخير', 'تأخر', 'مكسور', 'استرجاع', 'استرداد', 'غاضب', 'خيبة', 'محبط', 'احتيال', 'نصب', 'مزيف', 'شكوى', 'تالف', 'رديء'];
const POSITIVE_HI = ['बढ़िया', 'बहुत अच्छा', 'अच्छा', 'शानदार', 'धन्यवाद', 'खुश', 'सुंदर', 'बेहतरीन', 'पसंद', 'कमाल', 'तेज़'];
const NEGATIVE_HI = ['खराब', 'ख़राब', 'बेकार', 'घटिया', 'देरी', 'देर से', 'टूटा', 'टूटी', 'रिफंड', 'शिकायत', 'धोखा', 'नाराज़', 'नाराज', 'निराश', 'नकली'];
const NEGATORS_EN = new Set(['not', 'no', "don't", 'dont', "didn't", 'didnt', "isn't", 'isnt', "wasn't", 'wasnt', 'never', 'hardly']);
const NEGATORS_OTHER = ['لا ', 'ليس', 'غير ', 'ما ', 'नहीं', 'ना ', 'मत '];
// A negation reaches only to the next punctuation mark ("no complaints, great service" is positive).
const CLAUSE_END = /[.,!?;:؛،؟।\n]/;
// "never" is negative on its own ("never again") and flips a positive word after it ("never good").

export type SentimentResult = { sentiment: Sentiment; score: number; positive: number; negative: number };

/** The sentiment of a text: positive, neutral or negative, with a score from -100 to 100. */
export function classifySentiment(text: string): SentimentResult {
  let positive = 0;
  let negative = 0;
  const lower = text.toLowerCase();
  // Words and punctuation marks: a punctuation mark ends what a "not" before it reaches.
  const words = lower.match(/[a-z']+|[.,!?;:]/g) ?? [];
  words.forEach((word, index) => {
    const before = [words[index - 1], words[index - 2]];
    const stop = before.findIndex((token) => token !== undefined && CLAUSE_END.test(token));
    const negated = (stop < 0 ? before : before.slice(0, stop)).some((token) => token !== undefined && NEGATORS_EN.has(token));
    if (POSITIVE_EN.includes(word)) {
      if (negated) negative += 1;
      else positive += 1;
    } else if (NEGATIVE_EN.includes(word) && word !== 'never') {
      if (negated) positive += 0.5;
      else negative += 1;
    } else if (word === 'never' && !POSITIVE_EN.includes(words[index + 1] ?? '') && !POSITIVE_EN.includes(words[index + 2] ?? '')) {
      negative += 1;
    }
  });
  const scan = (list: string[], add: (negated: boolean) => void) => {
    for (const term of list) {
      let from = 0;
      for (;;) {
        const at = lower.indexOf(term, from);
        if (at < 0) break;
        const before = lower.slice(Math.max(0, at - 6), at).split(CLAUSE_END).at(-1) ?? '';
        // Hindi puts "नहीं" after the word ("अच्छा नहीं है").
        const after = lower.slice(at + term.length, at + term.length + 8).split(CLAUSE_END)[0] ?? '';
        add(NEGATORS_OTHER.some((negator) => before.includes(negator)) || after.includes('नहीं'));
        from = at + term.length;
      }
    }
  };
  // Longer terms first so "बहुत अच्छा" is not also counted as "अच्छा".
  const byLength = (list: string[]) => [...list].sort((a, b) => b.length - a.length);
  let rest = lower;
  for (const term of byLength([...POSITIVE_HI, ...POSITIVE_AR])) {
    if (!rest.includes(term)) continue;
    scan([term], (negated) => (negated ? (negative += 1) : (positive += 1)));
    rest = rest.split(term).join(' ');
  }
  for (const term of byLength([...NEGATIVE_HI, ...NEGATIVE_AR])) {
    if (!rest.includes(term)) continue;
    scan([term], (negated) => (negated ? (positive += 0.5) : (negative += 1)));
    rest = rest.split(term).join(' ');
  }
  const total = positive + negative;
  if (total === 0) return { sentiment: 'neutral', score: 0, positive: 0, negative: 0 };
  const score = Math.round(((positive - negative) / total) * 100);
  const sentiment: Sentiment = negative > positive ? 'negative' : positive > negative ? 'positive' : 'neutral';
  return { sentiment, score: Math.max(-100, Math.min(100, score)), positive, negative };
}

// ------------------------------------------------------------------ listening

/** Active keywords a brand may listen for (WD-157). */
export const MAX_KEYWORDS_PER_BRAND = 10;

/** "  Diwali   Sale " → { keyword: "Diwali Sale", norm: "diwali sale" }; null when not 2–60 characters or no letter. */
export function cleanKeyword(value: unknown): { keyword: string; norm: string } | null {
  if (typeof value !== 'string') return null;
  const keyword = value.normalize('NFC').replace(/\s+/g, ' ').trim();
  if ([...keyword].length < 2 || [...keyword].length > 60) return null;
  if (!/[\p{L}\p{N}]/u.test(keyword)) return null;
  if (/[<>{}]/.test(keyword)) return null;
  return { keyword, norm: keyword.toLowerCase() };
}

/** The spike rule (WD-157): the last 24 hours against the average day of the 7 days before. */
export const SPIKE = { minMentions: 10, minNegative: 5, factor: 2, baselineDays: 7 } as const;

export type SpikeInput = { last24h: number; previous7d: number };
export type SpikeResult = { spike: boolean; baseline: number };

export function isSpike(input: SpikeInput, kind: 'mentions' | 'negative'): SpikeResult {
  const baseline = Math.round((input.previous7d / SPIKE.baselineDays) * 100) / 100;
  const minimum = kind === 'mentions' ? SPIKE.minMentions : SPIKE.minNegative;
  return { spike: input.last24h >= minimum && input.last24h >= SPIKE.factor * baseline, baseline };
}

/**
 * The week a summary covers, from the company's local date and hour now: the Monday-to-Sunday
 * week before this one. Due from Monday 09:00 local (the job catches up later in the week).
 */
export function summaryWeek(localDate: string, localHour: number): { weekStart: string; weekEnd: string; due: boolean } {
  const day = new Date(`${localDate}T00:00:00Z`);
  const weekday = (day.getUTCDay() + 6) % 7; // Monday = 0
  const thisMonday = new Date(day.getTime() - weekday * 86_400_000);
  const start = new Date(thisMonday.getTime() - 7 * 86_400_000);
  const end = new Date(thisMonday.getTime() - 86_400_000);
  const iso = (value: Date) => value.toISOString().slice(0, 10);
  return { weekStart: iso(start), weekEnd: iso(end), due: weekday > 0 || localHour >= SUMMARY_HOUR };
}
export const SUMMARY_HOUR = 9;
