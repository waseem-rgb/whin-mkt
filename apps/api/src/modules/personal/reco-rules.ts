// M26-03: recommendations, the pure part (WD-353). An item-to-item model fitted on who bought what:
//  - collaborative filtering: cosine similarity of two products over the people who bought them;
//  - in-house item embeddings: a hashed vector of the words and letter triples of a product's name,
//    category and description (no outside model), so new or rarely bought products still have
//    neighbours;
//  - each product keeps its best neighbours (CF + 0.3 × embedding similarity).
// A person's candidates are the neighbours of what they bought; business rules then drop what they
// already bought, products out of stock or switched off, and lift higher-margin products by the
// company's margin weight. Too little data refuses. The holdout hides each customer's last product
// and compares the top-3 hit rate with simply suggesting the best sellers.
import { createHash } from 'node:crypto';
import { productKey } from './personal-rules.js';

export const MIN_BUYERS = 30;
export const MIN_PRODUCTS = 5;
/** A product counts for the model when this many people bought it. */
export const MIN_PRODUCT_BUYERS = 3;
export const NEIGHBOURS = 12;
export const MAX_PRODUCTS = 400;
export const EMBEDDING_WEIGHT = 0.3;
const DIMENSIONS = 256;

export type Bought = { id: string; items: { key: string; day: number }[] };
export type Product = { key: string; name: string; category: string; description: string; marginPct: number | null; stock: number | null; active: boolean; never: boolean };
export type RecoParams = { neighbours: Record<string, [string, number][]>; popular: string[] };
export type RecoMetrics = { buyers: number; products: number; holdout: { judged: number; hitRate: number; baselineHitRate: number } };
export type RecoFit = { outcome: 'fitted'; params: RecoParams; metrics: RecoMetrics } | { outcome: 'refused'; refusal: { code: string; have: number; need: number } };
/**
 * The stored form of the model: each product key once, neighbours as index and score pairs, so a
 * catalogue of long names still fits (the database keeps at most 600,000 characters).
 */
export type StoredParams = { v: 2; keys: string[]; neighbours: number[][]; popular: number[] };
/** The most characters a stored model may take (the column's limit is 600,000). */
export const MAX_STORED_CHARS = 590_000;

// ------------------------------------------------------------ embeddings

/** Word and letter-triple features of a text, hashed into a fixed-size vector (L2-normalised). */
export function embed(text: string): Float64Array {
  const vector = new Float64Array(DIMENSIONS);
  const words = text.toLowerCase().normalize('NFKC').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const add = (feature: string, weight: number) => {
    const digest = createHash('md5').update(feature).digest();
    const index = digest.readUInt16BE(0) % DIMENSIONS;
    vector[index]! += (digest[2]! & 1 ? 1 : -1) * weight;
  };
  for (const word of words) {
    add(`w:${word}`, 1);
    const padded = `#${word}#`;
    for (let at = 0; at + 3 <= padded.length; at += 1) add(`t:${padded.slice(at, at + 3)}`, 0.5);
  }
  let norm = 0;
  for (const value of vector) norm += value * value;
  norm = Math.sqrt(norm);
  if (norm > 0) for (let at = 0; at < DIMENSIONS; at += 1) vector[at]! /= norm;
  return vector;
}

export function cosine(a: Float64Array, b: Float64Array): number {
  let dot = 0;
  for (let at = 0; at < a.length; at += 1) dot += a[at]! * b[at]!;
  return dot;
}

// ------------------------------------------------------------ the model

const round = (value: number) => Math.round(value * 10_000) / 10_000;

/** Fits the item-to-item model on people's distinct products (no holdout). */
export function buildModel(people: Bought[], catalogue: Product[]): RecoParams {
  const buyers = new Map<string, Set<string>>();
  for (const person of people) for (const item of person.items) {
    let set = buyers.get(item.key);
    if (!set) buyers.set(item.key, (set = new Set()));
    set.add(person.id);
  }
  const popular = [...buyers.entries()].sort((a, b) => b[1].size - a[1].size || a[0].localeCompare(b[0])).map(([key]) => key);
  const usable = popular.filter((key) => buyers.get(key)!.size >= MIN_PRODUCT_BUYERS).slice(0, MAX_PRODUCTS);
  const texts = new Map<string, string>(catalogue.map((product) => [product.key, `${product.name} ${product.category} ${product.description}`]));
  const keys = [...new Set([...usable, ...catalogue.slice(0, MAX_PRODUCTS).map((product) => product.key)])];
  const vectors = new Map(keys.map((key) => [key, embed(texts.get(key) ?? key)]));
  const neighbours: Record<string, [string, number][]> = {};
  for (const a of keys) {
    const scores: [string, number][] = [];
    const setA = buyers.get(a);
    for (const b of keys) {
      if (a === b) continue;
      const setB = buyers.get(b);
      let cf = 0;
      if (setA && setB && setA.size >= MIN_PRODUCT_BUYERS && setB.size >= MIN_PRODUCT_BUYERS) {
        let both = 0;
        const [small, large] = setA.size < setB.size ? [setA, setB] : [setB, setA];
        for (const id of small) if (large.has(id)) both += 1;
        cf = both / Math.sqrt(setA.size * setB.size);
      }
      const content = Math.max(0, cosine(vectors.get(a)!, vectors.get(b)!));
      const score = cf + EMBEDDING_WEIGHT * content;
      if (score > 0.02) scores.push([b, round(score)]);
    }
    scores.sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]));
    if (scores.length) neighbours[a] = scores.slice(0, NEIGHBOURS);
  }
  return { neighbours, popular: popular.slice(0, 50) };
}

export type Rules = { marginWeight: number; products: Map<string, Product> };

/** May this product be recommended at all (stock, switched off, never)? Unknown products may. */
export function recommendable(key: string, rules: Rules): boolean {
  const product = rules.products.get(key);
  if (!product) return rules.products.size === 0;
  return product.active && !product.never && product.stock !== 0;
}

/** The person's top n: neighbours of what they bought, business rules applied, best sellers to fill. */
export function recommend(params: RecoParams, bought: string[], rules: Rules, n = 3): { key: string; score: number; because: string[] }[] {
  const have = new Set(bought);
  const scores = new Map<string, { score: number; because: string[] }>();
  for (const key of have) {
    for (const [other, score] of params.neighbours[key] ?? []) {
      if (have.has(other) || !recommendable(other, rules)) continue;
      const entry = scores.get(other) ?? { score: 0, because: [] };
      entry.score += score;
      if (entry.because.length < 3) entry.because.push(key);
      scores.set(other, entry);
    }
  }
  const lifted = [...scores.entries()].map(([key, entry]) => {
    const margin = rules.products.get(key)?.marginPct ?? null;
    return { key, score: round(entry.score * (1 + (rules.marginWeight / 100) * ((margin ?? 0) / 100))), because: entry.because };
  });
  lifted.sort((a, b) => b.score - a.score || a.key.localeCompare(b.key));
  const out = lifted.slice(0, n);
  if (out.length < n) for (const key of bestSellers(params, [...have, ...out.map((item) => item.key)], rules, n - out.length)) out.push({ key, score: 0, because: [] });
  return out;
}

/** The best sellers (what the control group and people without profiling consent get). */
export function bestSellers(params: RecoParams, exclude: string[], rules: Rules, n = 3): string[] {
  const skip = new Set(exclude);
  return params.popular.filter((key) => !skip.has(key) && recommendable(key, rules)).slice(0, n);
}

/** People's distinct products in buying order (the last time each was bought). */
export function distinctItems(person: Bought): string[] {
  const last = new Map<string, number>();
  for (const item of person.items) last.set(item.key, Math.max(last.get(item.key) ?? -Infinity, item.day));
  return [...last.entries()].sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0])).map(([key]) => key);
}

/** Fits with the holdout check, or refuses with what is missing. */
export function fitReco(people: Bought[], catalogue: Product[]): RecoFit {
  const buyers = people.filter((person) => person.items.length > 0);
  if (buyers.length < MIN_BUYERS) return { outcome: 'refused', refusal: { code: 'too_few_buyers', have: buyers.length, need: MIN_BUYERS } };
  const counts = new Map<string, number>();
  for (const person of buyers) for (const key of new Set(person.items.map((item) => item.key))) counts.set(key, (counts.get(key) ?? 0) + 1);
  const usable = [...counts.values()].filter((count) => count >= MIN_PRODUCT_BUYERS).length;
  if (usable < MIN_PRODUCTS) return { outcome: 'refused', refusal: { code: 'too_few_products', have: usable, need: MIN_PRODUCTS } };
  // Holdout: each customer with two or more products loses their last one; the model is fitted on the rest.
  const training: Bought[] = [];
  const hidden = new Map<string, { last: string; rest: string[] }>();
  for (const person of buyers) {
    const items = distinctItems(person);
    if (items.length >= 2) {
      const last = items.at(-1)!;
      hidden.set(person.id, { last, rest: items.slice(0, -1) });
      training.push({ id: person.id, items: person.items.filter((item) => item.key !== last) });
    } else training.push(person);
  }
  const rules: Rules = { marginWeight: 0, products: new Map() };
  const checkModel = buildModel(training, catalogue);
  let hits = 0;
  let baselineHits = 0;
  for (const { last, rest } of hidden.values()) {
    if (recommend(checkModel, rest, rules).some((item) => item.key === last)) hits += 1;
    if (bestSellers(checkModel, rest, rules).includes(last)) baselineHits += 1;
  }
  const judged = hidden.size;
  const params = buildModel(buyers, catalogue);
  return {
    outcome: 'fitted',
    params,
    metrics: { buyers: buyers.length, products: usable, holdout: { judged, hitRate: judged ? round(hits / judged) : 0, baselineHitRate: judged ? round(baselineHits / judged) : 0 } },
  };
}

// ------------------------------------------------------------ storing the model

/** The compact stored form (neighbour lists trimmed to `perProduct`). */
export function packParams(params: RecoParams, perProduct = NEIGHBOURS): StoredParams {
  const keys: string[] = [];
  const index = new Map<string, number>();
  const at = (key: string) => {
    let found = index.get(key);
    if (found === undefined) {
      found = keys.length;
      keys.push(key);
      index.set(key, found);
    }
    return found;
  };
  const lists: [number, number[]][] = [];
  for (const [key, list] of Object.entries(params.neighbours)) {
    const pairs = list.slice(0, perProduct).flatMap(([other, score]) => [at(other), score]);
    lists.push([at(key), pairs]);
  }
  const popular = params.popular.map(at);
  const neighbours: number[][] = keys.map(() => []);
  for (const [position, pairs] of lists) neighbours[position] = pairs;
  return { v: 2, keys, neighbours, popular };
}

/** The model from its stored form (the first, uncompacted form is read as it is). */
export function unpackParams(stored: StoredParams | RecoParams): RecoParams {
  if (!('v' in stored)) return stored;
  const neighbours: Record<string, [string, number][]> = {};
  stored.neighbours.forEach((pairs, position) => {
    if (!pairs.length) return;
    const list: [string, number][] = [];
    for (let at = 0; at + 1 < pairs.length; at += 2) list.push([stored.keys[pairs[at]!]!, pairs[at + 1]!]);
    neighbours[stored.keys[position]!] = list;
  });
  return { neighbours, popular: stored.popular.map((position) => stored.keys[position]!) };
}

/**
 * The stored JSON of a fitted model, trimming the neighbour lists if needed; a model that still does
 * not fit is refused (model_too_large, in thousands of characters) instead of failing the database.
 */
export function storable(params: RecoParams, limit = MAX_STORED_CHARS): { json: string } | { refusal: { code: 'model_too_large'; have: number; need: number } } {
  let json = '';
  for (const perProduct of [NEIGHBOURS, 8, 5, 3]) {
    json = JSON.stringify(packParams(params, perProduct));
    if (json.length <= limit) return { json };
  }
  return { refusal: { code: 'model_too_large', have: Math.ceil(json.length / 1000), need: Math.floor(limit / 1000) } };
}

export { productKey };
