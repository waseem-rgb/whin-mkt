// M24: customers with purchase histories for the prediction tests (simulated with the models' own
// assumptions, seeded, so every run is the same). Written straight into the database as a company's
// own data would be.
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { simulateCustomers } from '../src/modules/predictive/simulate.js';
import { asAdmin } from './test-app.js';

const DAY = 86_400_000;

export type PredictPeople = { ids: string[]; noConsent: string[] };

/** Runs work in one company's scope as the admin (row-level security still applies through tenant_id defaults). */
export async function inCompany<T>(tenantId: string, work: (client: pg.Client) => Promise<T>): Promise<T> {
  return asAdmin(async (client) => {
    await client.query('BEGIN');
    await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  });
}

/**
 * `count` customers who started buying over the last `spanDays` (purchases in `currency`), with
 * email consent and profiling consent (except the last `withoutConsent`). Returns their ids.
 */
export async function seedBuyers(
  tenantId: string,
  brandId: string,
  tag: string,
  options: { count: number; seed: number; spanDays?: number; currency: string; withoutConsent?: number; products?: string[]; now?: Date },
): Promise<PredictPeople> {
  const now = options.now ?? new Date();
  const endDay = Math.floor(now.getTime() / DAY);
  const histories = simulateCustomers({ customers: options.count, seed: options.seed, endDay, spanDays: options.spanDays ?? 700, r: 0.8, alpha: 10, a: 0.9, b: 3, p: 5, q: 4, v: 3000 });
  const ids: string[] = [];
  const noConsent: string[] = [];
  await inCompany(tenantId, async (client) => {
    const contactRows: unknown[][] = [];
    const events: { id: string; at: Date; amount: string; product: string | null }[] = [];
    histories.forEach((purchases, index) => {
      const id = randomUUID();
      const consent = index < options.count - (options.withoutConsent ?? 0);
      (consent ? ids : noConsent).push(id);
      const first = new Date(purchases[0]!.day * DAY - 30 * DAY);
      contactRows.push([id, `Buyer${index}`, tag, `Buyer${index} ${tag}`, `buyer${index}.${tag}@example.in`, first, consent]);
      purchases.forEach((purchase, n) => {
        const product = options.products?.length ? options.products[(index + n * 3) % options.products.length]! : null;
        events.push({ id, at: new Date(purchase.day * DAY + 11 * 3_600_000), amount: purchase.amount.toFixed(2), product });
      });
    });
    for (const [id, first, last, display, email, created, consent] of contactRows as [string, string, string, string, string, Date, boolean][]) {
      await client.query(
        `INSERT INTO contacts.contacts (id, first_name, last_name, display_name, email, country, source, brand_ids, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, 'IN', 'manual', $6, $7, $7)`,
        [id, first, last, display, email, [brandId], created],
      );
      await client.query(`INSERT INTO contacts.consent_records (contact_id, purpose, status, source, occurred_at) VALUES ($1, 'email', 'given', 'manual', $2)`, [id, created]);
      if (consent) await client.query(`INSERT INTO contacts.consent_records (contact_id, purpose, status, source, occurred_at) VALUES ($1, 'profiling', 'given', 'manual', $2)`, [id, created]);
    }
    await client.query(
      `INSERT INTO contacts.events (contact_id, type, occurred_at, source, amount, currency, summary)
       SELECT u.id, 'purchase', u.at, 'store', u.amount::numeric, $5, CASE WHEN u.product IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('item', u.product) END
         FROM unnest($1::uuid[], $2::timestamptz[], $3::text[], $4::text[]) AS u(id, at, amount, product)
        WHERE u.at <= now()`,
      [events.map((e) => e.id), events.map((e) => e.at), events.map((e) => e.amount), events.map((e) => e.product), options.currency],
    );
  });
  return { ids, noConsent };
}
