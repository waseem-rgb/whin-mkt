// M23-02: product descriptions are written from the product's own entry only. The facts of a
// product are its name, description, category and (catalogue only) price with currency; a store
// product seen on orders has only its name and store, never a price. A description that states a
// number (a price, a percentage, a size, a count…) that is not in those facts is blocked with
// `fact_not_given`: the model may not invent a price, discount or statistic. Pure.
import { createHash } from 'node:crypto';
import type { StudioViolation } from './studio-checks.js';

export type ProductSource = 'catalogue' | 'store';
export type ProductFacts = { name: string; description: string; category: string; price: string | null; currency: string | null; store: string | null };
export type Product = ProductFacts & { key: string; source: ProductSource; orders: number | null };

export { PRODUCT_PARTS, type ProductPart } from './studio-kinds.js';
export const MAX_BATCH = 20;

/** A stable key for a product: survives a catalogue re-import (rows are replaced) and keeps the link. */
export function productKey(source: ProductSource, name: string, store: string | null = null): string {
  const folded = name.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
  return `${source}:${createHash('sha256').update(`${store ?? ''}\u0000${folded}`).digest('hex').slice(0, 20)}`;
}

/** The facts as the data block the model sees. */
export function factsText(product: ProductFacts): string {
  return [
    `Product: ${product.name}`,
    product.category ? `Category: ${product.category}` : '',
    product.description ? `Description: ${product.description}` : '',
    product.price && product.currency ? `Price: ${product.price} ${product.currency}` : 'Price: not given (write no price)',
    product.store ? `Sold on: ${product.store}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

/** Arabic-Indic, Eastern Arabic and Devanagari digits read as ASCII digits. */
function asciiDigits(text: string): string {
  return text
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x0966));
}

/** Numbers in a text, grouping separators removed, trailing ".00" dropped ("1,299.00" → "1299"). */
export function numbersIn(text: string): string[] {
  const found = asciiDigits(text).match(/\d[\d,٬]*(?:[.٫]\d+)?/g) ?? [];
  return found.map((item) => item.replace(/[,٬]/g, '').replace('٫', '.').replace(/\.0+$/, '').replace(/(\.\d*?)0+$/, '$1'));
}

/** Every number in the copy must be in the product's facts. */
export function factChecks(texts: string[], facts: ProductFacts): StudioViolation[] {
  const known = new Set(numbersIn([facts.name, facts.description, facts.category, facts.price ?? ''].join(' ')));
  const seen = new Set<string>();
  const out: StudioViolation[] = [];
  for (const number of numbersIn(texts.join('\n'))) {
    if (known.has(number) || seen.has(number)) continue;
    seen.add(number);
    out.push({ code: 'fact_not_given', severity: 'block', term: number });
  }
  return out.slice(0, 10);
}

/** The facts kept on a product description piece (source.facts), or null. */
export function readFacts(source: Record<string, unknown> | null): ProductFacts | null {
  const facts = source?.facts;
  if (!facts || typeof facts !== 'object' || Array.isArray(facts)) return null;
  const f = facts as Record<string, unknown>;
  const text = (value: unknown) => (typeof value === 'string' ? value : '');
  const maybe = (value: unknown) => (typeof value === 'string' && value ? value : null);
  return { name: text(f.name), description: text(f.description), category: text(f.category), price: maybe(f.price), currency: maybe(f.currency), store: maybe(f.store) };
}
