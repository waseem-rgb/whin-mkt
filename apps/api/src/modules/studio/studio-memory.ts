// M23-08: the content memory's retrieval, built in-house (no external search service): the text of
// a memory item and of a brief become tokens, and Okapi BM25 ranks the items for the brief. Best
// performers are the top quarter by click rate of a channel among items sent to at least 50 people.
// Pure.
import { normaliseText } from '../ai/content-checks.js';

export const MIN_RECIPIENTS = 50;
export const MAX_EXAMPLES = 3;
const K1 = 1.2;
const B = 0.75;

/** Lower-case word tokens (any script), {{variables}} and links left out, 2+ characters. */
export function tokens(text: string): string[] {
  const plain = text.replace(/\{\{[^}]*\}\}/g, ' ').replace(/https?:\/\/\S+/g, ' ');
  return (normaliseText(plain).match(/[\p{L}\p{M}\p{N}]{2,}/gu) ?? []).slice(0, 2000);
}

export type Doc = { id: string; tokens: string[] };

/** BM25 score of every document for the query (documents with no shared word score 0). */
export function bm25(query: string[], docs: Doc[]): Map<string, number> {
  const scores = new Map<string, number>();
  if (!docs.length) return scores;
  const average = docs.reduce((sum, doc) => sum + doc.tokens.length, 0) / docs.length || 1;
  const containing = new Map<string, number>();
  for (const doc of docs) for (const term of new Set(doc.tokens)) containing.set(term, (containing.get(term) ?? 0) + 1);
  const terms = [...new Set(query)];
  for (const doc of docs) {
    const counts = new Map<string, number>();
    for (const term of doc.tokens) counts.set(term, (counts.get(term) ?? 0) + 1);
    let score = 0;
    for (const term of terms) {
      const f = counts.get(term);
      if (!f) continue;
      const n = containing.get(term) ?? 0;
      const idf = Math.log(1 + (docs.length - n + 0.5) / (n + 0.5));
      score += (idf * (f * (K1 + 1))) / (f + K1 * (1 - B + (B * doc.tokens.length) / average));
    }
    scores.set(doc.id, score);
  }
  return scores;
}

export type Performer = { id: string; channel: string; recipients: number; clickRate: number | null; excluded: boolean };

/** The best performers: per channel, the top quarter (at least one) by click rate of the items sent to 50+ people. */
export function bestPerformers<T extends Performer>(items: T[]): T[] {
  const byChannel = new Map<string, T[]>();
  for (const item of items) {
    if (item.excluded || item.clickRate === null || item.recipients < MIN_RECIPIENTS) continue;
    byChannel.set(item.channel, [...(byChannel.get(item.channel) ?? []), item]);
  }
  const out: T[] = [];
  for (const list of byChannel.values()) {
    list.sort((a, b) => b.clickRate! - a.clickRate! || b.recipients - a.recipients);
    out.push(...list.slice(0, Math.max(1, Math.ceil(list.length / 4))));
  }
  return out;
}

/** Up to 3 examples for a brief: same language first, then the BM25 score; only items sharing words. */
export function pickExamples<T extends Performer & { language: string; tokens: string[] }>(best: T[], all: Doc[], query: string, language: string): T[] {
  const scores = bm25(tokens(query), all);
  return best
    .map((item) => ({ item, score: scores.get(item.id) ?? 0 }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => Number(b.item.language === language) - Number(a.item.language === language) || b.score - a.score)
    .slice(0, MAX_EXAMPLES)
    .map((entry) => entry.item);
}
