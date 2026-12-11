// M24-02: product affinity, the pure part (WD-273).
//  - Baskets are per customer (every product they ever bought, by name, case and spaces ignored).
//  - Products bought by fewer than MIN_SUPPORT customers are left out (too few to learn from).
//  - For a product C the person has not bought: score = Σ over products A they bought of
//    P(C | A) = customers with A and C / customers with A (pairs seen at least twice), and the lift
//    of the strongest pair = P(A and C) / (P(A) P(C)). Up to 3 products, highest score first, with
//    the products that led to them.
//  - Bounded (review issue 5): the MAX_PRODUCTS products bought by the most customers are kept, and
//    for each the MAX_PAIRS_PER_PRODUCT pairs bought together most often (a pair stays when it is in
//    the top of either product). If the model is still over PARAMS_BUDGET characters the weakest
//    pairs go first; if even without pairs it is too large, the fit is refused (model_too_large).
//  - Holdout: for customers whose last purchase brought a product new to them, that product is
//    hidden (also from the counts) and we check whether it is in their top 3 — next to simply
//    suggesting the 3 best sellers they do not have.
import { round } from './numeric.js';

export const MIN_SUPPORT = 3;
export const MIN_PAIR = 2;
export const MIN_CUSTOMERS_WITH_PRODUCTS = 30;
export const MIN_PRODUCTS = 3;
export const MIN_JUDGED = 20;
export const TOP = 3;
/** Review issue 5: the model's size is bounded so it always fits its column (200,000 characters). */
export const MAX_PRODUCTS = 200;
export const MAX_PAIRS_PER_PRODUCT = 10;
export const PARAMS_BUDGET = 150_000;

export type ProductPurchase = { day: number; product: string };
export type ProductHistory = { id: string; purchases: ProductPurchase[] };
export type Suggestion = { product: string; score: number; lift: number; because: string[] };
export type AffinityParams = { names: Record<string, string>; customers: number; counts: Record<string, number>; pairs: Record<string, number> };
export type AffinityMetrics = { customers: number; products: number; holdout: { judged: number; hitRate: number; baselineHitRate: number } };
export type AffinityRefusal = { code: 'too_few_customers_with_products' | 'too_few_products' | 'too_few_to_check' | 'model_too_large'; have: number; need: number };

/** "  Blue  Kurta " → "blue kurta" (the key); the most common spelling is shown. */
export const productKey = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase().slice(0, 120);
const pairKey = (a: string, b: string) => (a < b ? `${a}\u0001${b}` : `${b}\u0001${a}`);

function build(baskets: Map<string, Set<string>>, names: Record<string, string>): AffinityParams {
  const counts: Record<string, number> = {};
  for (const basket of baskets.values()) for (const product of basket) counts[product] = (counts[product] ?? 0) + 1;
  const kept = new Set(
    Object.keys(counts)
      .filter((product) => counts[product]! >= MIN_SUPPORT)
      .sort((a, b) => counts[b]! - counts[a]! || (a < b ? -1 : 1))
      .slice(0, MAX_PRODUCTS),
  );
  const all: Record<string, number> = {};
  for (const basket of baskets.values()) {
    const items = [...basket].filter((product) => kept.has(product)).sort();
    for (let i = 0; i < items.length; i += 1) for (let j = i + 1; j < items.length; j += 1) all[pairKey(items[i]!, items[j]!)] = (all[pairKey(items[i]!, items[j]!)] ?? 0) + 1;
  }
  // The strongest pairs of each product (by customers, then key), so no product's list grows without end.
  const byProduct = new Map<string, [string, number][]>();
  for (const [key, n] of Object.entries(all)) {
    if (n < MIN_PAIR) continue;
    const [a, b] = key.split('\u0001') as [string, string];
    for (const product of [a, b]) {
      const list = byProduct.get(product) ?? [];
      list.push([key, n]);
      byProduct.set(product, list);
    }
  }
  const chosen = new Map<string, number>();
  for (const list of byProduct.values()) for (const [key, n] of list.sort((x, y) => y[1] - x[1] || (x[0] < y[0] ? -1 : 1)).slice(0, MAX_PAIRS_PER_PRODUCT)) chosen.set(key, n);
  const keptCounts = Object.fromEntries([...kept].sort().map((product) => [product, counts[product]!]));
  const params: AffinityParams = { names: Object.fromEntries([...kept].sort().map((product) => [product, names[product] ?? product])), customers: baskets.size, counts: keptCounts, pairs: {} };
  // Within the budget: the weakest pairs go first.
  const pairs = [...chosen.entries()].sort((x, y) => y[1] - x[1] || (x[0] < y[0] ? -1 : 1));
  const cost = ([key, n]: [string, number]) => JSON.stringify(key).length + String(n).length + 2;
  let total = JSON.stringify(params).length;
  for (const pair of pairs) total += cost(pair);
  while (total > PARAMS_BUDGET && pairs.length) total -= cost(pairs.pop()!);
  params.pairs = Object.fromEntries(pairs.sort((x, y) => (x[0] < y[0] ? -1 : 1)));
  return params;
}

/** The model's size as stored (characters of JSON). */
export const paramsSize = (params: AffinityParams) => JSON.stringify(params).length;

/** Up to 3 products the person has not bought yet. */
export function suggestionsFor(params: AffinityParams, owned: Set<string>): Suggestion[] {
  const scores = new Map<string, { score: number; lift: number; because: { product: string; p: number }[] }>();
  for (const a of owned) {
    const countA = params.counts[a];
    if (!countA) continue;
    for (const c of Object.keys(params.counts)) {
      if (owned.has(c)) continue;
      const both = params.pairs[pairKey(a, c)];
      if (!both) continue;
      const p = both / countA;
      const lift = (both * params.customers) / (countA * params.counts[c]!);
      const entry = scores.get(c) ?? { score: 0, lift: 0, because: [] };
      entry.score += p;
      entry.lift = Math.max(entry.lift, lift);
      entry.because.push({ product: a, p });
      scores.set(c, entry);
    }
  }
  return [...scores.entries()]
    .sort((x, y) => y[1].score - x[1].score || x[0].localeCompare(y[0]))
    .slice(0, TOP)
    .map(([product, entry]) => ({
      product: params.names[product] ?? product,
      score: round(entry.score, 3),
      lift: round(entry.lift, 2),
      because: entry.because.sort((x, y) => y.p - x.p).slice(0, 2).map((one) => params.names[one.product] ?? one.product),
    }));
}

/** The person's favourite (most bought) product, by its shown name. */
export function favouriteOf(history: ProductHistory): string | null {
  const counts = new Map<string, number>();
  for (const purchase of history.purchases) counts.set(productKey(purchase.product), (counts.get(productKey(purchase.product)) ?? 0) + 1);
  const best = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
  if (!best) return null;
  return history.purchases.find((purchase) => productKey(purchase.product) === best[0])!.product.trim().replace(/\s+/g, ' ');
}

export function basketsOf(histories: ProductHistory[]): { baskets: Map<string, Set<string>>; names: Record<string, string> } {
  const spellings = new Map<string, Map<string, number>>();
  const baskets = new Map<string, Set<string>>();
  for (const history of histories) {
    const basket = new Set<string>();
    for (const purchase of history.purchases) {
      const key = productKey(purchase.product);
      if (!key) continue;
      basket.add(key);
      const shown = purchase.product.trim().replace(/\s+/g, ' ').slice(0, 120);
      const forms = spellings.get(key) ?? new Map<string, number>();
      forms.set(shown, (forms.get(shown) ?? 0) + 1);
      spellings.set(key, forms);
    }
    if (basket.size) baskets.set(history.id, basket);
  }
  const names = Object.fromEntries([...spellings.entries()].map(([key, forms]) => [key, [...forms.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]![0]]));
  return { baskets, names };
}

/** Fits after the holdout check, or refuses. */
export function fitAffinity(histories: ProductHistory[]): { outcome: 'fitted'; params: AffinityParams; metrics: AffinityMetrics } | { outcome: 'refused'; refusal: AffinityRefusal } {
  const { baskets, names } = basketsOf(histories);
  if (baskets.size < MIN_CUSTOMERS_WITH_PRODUCTS) return { outcome: 'refused', refusal: { code: 'too_few_customers_with_products', have: baskets.size, need: MIN_CUSTOMERS_WITH_PRODUCTS } };
  const params = build(baskets, names);
  const products = Object.keys(params.counts).length;
  if (products < MIN_PRODUCTS) return { outcome: 'refused', refusal: { code: 'too_few_products', have: products, need: MIN_PRODUCTS } };
  const size = paramsSize(params);
  if (size > PARAMS_BUDGET) return { outcome: 'refused', refusal: { code: 'model_too_large', have: size, need: PARAMS_BUDGET } };

  // Holdout: hide each customer's last new product.
  const hidden = new Map<string, string>();
  for (const history of histories) {
    const sorted = [...history.purchases].filter((purchase) => productKey(purchase.product)).sort((a, b) => a.day - b.day);
    if (sorted.length < 2) continue;
    const lastDay = sorted.at(-1)!.day;
    const earlier = new Set(sorted.filter((purchase) => purchase.day < lastDay).map((purchase) => productKey(purchase.product)));
    const fresh = sorted.filter((purchase) => purchase.day === lastDay).map((purchase) => productKey(purchase.product)).find((key) => !earlier.has(key));
    if (fresh && earlier.size) hidden.set(history.id, fresh);
  }
  const reduced = new Map<string, Set<string>>();
  for (const [id, basket] of baskets) {
    const copy = new Set(basket);
    const gone = hidden.get(id);
    if (gone) copy.delete(gone);
    if (copy.size) reduced.set(id, copy);
  }
  const check = build(reduced, names);
  const bestSellers = Object.entries(check.counts).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([product]) => product);
  let judged = 0;
  let hits = 0;
  let baselineHits = 0;
  for (const [id, product] of hidden) {
    if (!check.counts[product]) continue;
    const owned = reduced.get(id) ?? new Set<string>();
    judged += 1;
    if (suggestionsFor(check, owned).some((one) => productKey(one.product) === product)) hits += 1;
    if (bestSellers.filter((one) => !owned.has(one)).slice(0, TOP).includes(product)) baselineHits += 1;
  }
  if (judged < MIN_JUDGED) return { outcome: 'refused', refusal: { code: 'too_few_to_check', have: judged, need: MIN_JUDGED } };
  return { outcome: 'fitted', params, metrics: { customers: baskets.size, products, holdout: { judged, hitRate: round(hits / judged, 3), baselineHitRate: round(baselineHits / judged, 3) } } };
}
