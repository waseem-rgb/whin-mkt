// M24: seeded simulators of customer behaviour, for the tests and the sample data. They follow the
// models' own assumptions, so a fit must recover what they were given.
import type { Purchase } from './clv-rules.js';

/** A small seeded random number generator (mulberry32). */
export function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function normal(rand: () => number): number {
  const u = Math.max(rand(), 1e-12);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rand());
}

/** A Gamma(shape, 1) draw (Marsaglia–Tsang). */
export function gamma(rand: () => number, shape: number): number {
  if (shape < 1) return gamma(rand, shape + 1) * rand() ** (1 / shape);
  const d = shape - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  for (;;) {
    let x: number;
    let v: number;
    do {
      x = normal(rand);
      v = 1 + c * x;
    } while (v <= 0);
    v = v * v * v;
    const u = rand();
    if (u < 1 - 0.0331 * x ** 4 || Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
  }
}

export type SimulationOptions = { customers: number; seed: number; endDay: number; spanDays: number; r: number; alpha: number; a: number; b: number; p: number; q: number; v: number };

/**
 * Customers who start buying uniformly over `spanDays` before `endDay`: purchase rate λ ~ Gamma(r, α)
 * per week, after each repeat purchase they drop out with probability p ~ Beta(a, b); spend per purchase
 * ~ Gamma(p, ν) with ν ~ Gamma(q, γ). Purchases run past endDay too (the "future", for holdouts).
 */
export function simulateCustomers(options: SimulationOptions, futureDays = 0): Purchase[][] {
  const rand = random(options.seed);
  const out: Purchase[][] = [];
  for (let i = 0; i < options.customers; i += 1) {
    const lambda = gamma(rand, options.r) / options.alpha;
    const ga = gamma(rand, options.a);
    const drop = ga / (ga + gamma(rand, options.b));
    const nu = gamma(rand, options.q) / options.v;
    const start = options.endDay - Math.floor(rand() * options.spanDays);
    const spend = () => Math.max(1, Math.round((gamma(rand, options.p) / nu) * 100) / 100);
    const purchases: Purchase[] = [{ day: start, amount: spend() }];
    let at = start;
    // As BG/NBD assumes: alive after the first purchase; may drop out after each repeat purchase.
    for (;;) {
      at += (-Math.log(Math.max(rand(), 1e-12)) / Math.max(lambda, 1e-9)) * 7;
      if (at > options.endDay + futureDays) break;
      purchases.push({ day: Math.floor(at), amount: spend() });
      if (rand() < drop) break;
    }
    out.push(purchases);
  }
  return out;
}
