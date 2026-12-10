// M25-09: the "why" words written by code: the fallback when the Analyst's text states a number
// the drivers do not hold, and the fake provider's answer (WD-244).
import type { Lang } from './semantic-layer.js';

export type WhyFacts = {
  metricName: string;
  total: { nowText: string; beforeText: string; change: string | null; direction: 'up' | 'down' | 'flat' | null };
  drivers: { dimensionName: string; label: string; contributionText: string; share: string | null }[];
};

const ltr = (text: string, language: Lang) => (language === 'ar' ? `⁦${text}⁩` : text);

const WORDS: Record<Lang, { moved: (name: string, before: string, now: string, change: string | null) => string; flat: (name: string, now: string) => string; biggest: (list: string) => string; none: string; item: (label: string, by: string, contribution: string, share: string | null) => string; join: string }> = {
  en: {
    moved: (name, before, now, change) => `${name} went from ${before} to ${now}${change ? ` (${change})` : ''}.`,
    flat: (name, now) => `${name} did not change (${now}).`,
    biggest: (list) => `The biggest contributors: ${list}.`,
    none: 'No single brand, campaign, source or channel stands out.',
    item: (label, by, contribution, share) => `${label} (${by}) ${contribution}${share ? `, ${share} of the change` : ''}`,
    join: '; ',
  },
  ar: {
    moved: (name, before, now, change) => `تغيّر ${name} من ${before} إلى ${now}${change ? ` (${change})` : ''}.`,
    flat: (name, now) => `لم يتغيّر ${name} (${now}).`,
    biggest: (list) => `أكبر المساهمين: ${list}.`,
    none: 'لا تبرز علامة تجارية أو حملة أو مصدر أو قناة بعينها.',
    item: (label, by, contribution, share) => `${label} (${by}) ${contribution}${share ? `، ${share} من التغيّر` : ''}`,
    join: '؛ ',
  },
  hi: {
    moved: (name, before, now, change) => `${name} ${before} से ${now} हो गया${change ? ` (${change})` : ''}।`,
    flat: (name, now) => `${name} में कोई बदलाव नहीं हुआ (${now})।`,
    biggest: (list) => `सबसे बड़े योगदान: ${list}।`,
    none: 'कोई एक ब्रांड, अभियान, स्रोत या चैनल अलग से नहीं दिखता।',
    item: (label, by, contribution, share) => `${label} (${by}) ${contribution}${share ? `, बदलाव का ${share}` : ''}`,
    join: '; ',
  },
};

/** Two or three sentences from the figures alone. */
export function whyFallback(facts: WhyFacts, language: Lang): string {
  const words = WORDS[language];
  const show = (text: string) => ltr(text, language);
  const first = facts.total.direction === 'flat' ? words.flat(facts.metricName, show(facts.total.nowText)) : words.moved(facts.metricName, show(facts.total.beforeText), show(facts.total.nowText), facts.total.change ? show(facts.total.change) : null);
  const top = facts.drivers.slice(0, 3);
  const second = top.length ? words.biggest(top.map((driver) => words.item(driver.label, driver.dimensionName, show(driver.contributionText), driver.share ? show(driver.share) : null)).join(words.join)) : words.none;
  return `${first} ${second}`;
}

const REASONS: Record<Lang, string[]> = {
  en: ['Compared with the period just before, of the same length.', 'Each brand, campaign, source and channel is ranked by how much it moved the figure.'],
  ar: ['مقارنة بالفترة التي سبقتها مباشرة وبالطول نفسه.', 'رُتّبت كل علامة تجارية وحملة ومصدر وقناة حسب مقدار تحريكها للرقم.'],
  hi: ['ठीक पहले की उतनी ही लंबी अवधि से तुलना की गई।', 'हर ब्रांड, अभियान, स्रोत और चैनल को इस हिसाब से क्रम दिया गया कि उसने आँकड़े को कितना बदला।'],
};

/** The fake provider's "why": the code's text, with a fixed confidence and reasons. */
export function fakeWhy(meta: { result?: WhyFacts; language?: Lang } | undefined): Record<string, unknown> {
  const language = meta?.language ?? 'en';
  if (!meta?.result) return { summary: '', confidence: 0, reasons: [] };
  return { summary: whyFallback(meta.result, language), confidence: 0.8, reasons: REASONS[language] };
}
