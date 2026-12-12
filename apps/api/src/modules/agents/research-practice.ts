// M29-03: the Research agent's practice sources (pure, WD-426). No paid search or trend APIs: the
// same topic and country always give the same made-up competitors, trends and keywords, every one
// labelled "Practice data". Names are invented and marked as practice, never real companies.
import { createHash } from 'node:crypto';

export const RESEARCH_COUNTRIES = ['IN', 'AE'] as const;
export type ResearchCountry = (typeof RESEARCH_COUNTRIES)[number];

export type PracticeCompetitor = { name: string; positioning: string; priceLevel: 'budget' | 'mid' | 'premium'; channels: string[]; practice: true };
export type PracticeTrend = { term: string; growthPercent: number; practice: true };
export type PracticeKeyword = { keyword: string; interest: number; practice: true };
export type PracticeResearch = { topic: string; country: ResearchCountry; source: 'practice'; competitors: PracticeCompetitor[]; trends: PracticeTrend[]; keywords: PracticeKeyword[] };

const PREFIXES = ['Nova', 'Lumen', 'Kesar', 'Sahil', 'Zafran', 'Indigo', 'Marigold', 'Oasis', 'Falcon', 'Lotus Bay', 'Amber', 'Teak'];
const SUFFIXES = ['Collective', 'House', 'Studio', 'Mart', 'Co.', 'Works'];
const POSITIONING = [
  'the lowest price, with frequent flash sales',
  'premium quality and a long warranty',
  'fast delivery in the big cities',
  'eco-friendly materials and simple design',
  'personal service in its showrooms',
  'a wide range and easy returns',
];
const CHANNELS = ['instagram', 'whatsapp', 'email', 'search ads', 'marketplaces', 'stores'];
const MODIFIERS: Record<ResearchCountry, string[]> = {
  IN: ['online', 'near me', 'price', 'best', 'Diwali', 'offers', 'EMI', 'Bengaluru', 'Mumbai', 'Delhi'],
  AE: ['online', 'near me', 'price', 'best', 'Ramadan', 'offers', 'Dubai', 'Abu Dhabi', 'delivery', 'sale'],
};
const TREND_WORDS = ['sustainable', 'handmade', 'smart', 'compact', 'festive', 'gift sets', 'minimal', 'premium', 'local', 'subscription'];

/** A deterministic stream of numbers from the topic and country. */
function stream(seed: string) {
  let counter = 0;
  return () => {
    const hash = createHash('sha256').update(`${seed}:${counter++}`).digest();
    return hash.readUInt32BE(0) / 0x1_0000_0000;
  };
}

const pick = <T>(next: () => number, list: readonly T[]): T => list[Math.floor(next() * list.length)]!;

/** The topic as it is used in the data: trimmed, single spaces, lower case, at most 80 characters. */
export function normaliseTopic(topic: string): string {
  return topic.replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 80);
}

export function practiceResearch(topicIn: string, country: ResearchCountry): PracticeResearch {
  const topic = normaliseTopic(topicIn);
  const next = stream(`${topic}|${country}`);
  const used = new Set<string>();
  const competitors: PracticeCompetitor[] = [];
  const count = 3 + Math.floor(next() * 3);
  while (competitors.length < count) {
    const name = `${pick(next, PREFIXES)} ${pick(next, SUFFIXES)} (practice)`;
    if (used.has(name)) continue;
    used.add(name);
    const channels = [...new Set([pick(next, CHANNELS), pick(next, CHANNELS)])];
    competitors.push({ name, positioning: `Sells ${topic} on ${pick(next, POSITIONING)}.`, priceLevel: pick(next, ['budget', 'mid', 'premium'] as const), channels, practice: true });
  }
  const trends: PracticeTrend[] = [];
  const trendWords = new Set<string>();
  while (trends.length < 5) {
    const word = pick(next, TREND_WORDS);
    if (trendWords.has(word)) continue;
    trendWords.add(word);
    trends.push({ term: `${word} ${topic}`, growthPercent: 5 + Math.floor(next() * 120), practice: true });
  }
  trends.sort((a, b) => b.growthPercent - a.growthPercent);
  const keywords: PracticeKeyword[] = [{ keyword: topic, interest: 100, practice: true }];
  const modifiers = new Set<string>();
  while (keywords.length < 8) {
    const modifier = pick(next, MODIFIERS[country]);
    if (modifiers.has(modifier)) continue;
    modifiers.add(modifier);
    keywords.push({ keyword: `${topic} ${modifier}`, interest: 10 + Math.floor(next() * 85), practice: true });
  }
  keywords.sort((a, b) => b.interest - a.interest);
  return { topic, country, source: 'practice', competitors, trends, keywords };
}

/** Learnings worth keeping (at most 2), labelled as practice data. */
export function suggestedLearnings(research: PracticeResearch): string[] {
  const out: string[] = [];
  const top = research.trends[0];
  if (top) out.push(`Practice data (${research.country}): interest in "${top.term}" is rising (+${top.growthPercent}% in the practice trends).`);
  const premium = research.competitors.filter((one) => one.priceLevel === 'premium').length;
  out.push(`Practice data (${research.country}): ${premium} of ${research.competitors.length} practice competitors for ${research.topic} sell at premium prices.`);
  return out.slice(0, 2);
}
