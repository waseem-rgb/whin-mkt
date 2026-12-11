// M24 (`pnpm --filter @whin-mkt/api predict:sample`): sample customers for hand-testing the
// predictions on localhost. Adds 300 customers to Lotus Retail (India, INR) with two years of
// simulated purchases and profiling consent (the last 10 without it), so lifetime value and the other
// models have enough data. Purchases name a product (kurtas go with dupattas, sarees with blouses…)
// and every third customer mostly buys with a coupon. Then sign in as the Lotus Owner and press Recompute now on Predictions.
// Development database only (refused in production); running it again adds nothing.
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { random, simulateCustomers } from '../src/modules/predictive/simulate.ts';
import { databaseUrls, loadLocalEnv, refuseInProduction } from './db-config.ts';
import { LOTUS_ID } from './seed.ts';

const DAY = 86_400_000;
const COUNT = 300;
const TAG = 'Sample M24';
const PAIRS = [['Cotton Kurta', 'Dupatta'], ['Silk Saree', 'Blouse'], ['Bedsheet', 'Pillow Covers'], ['Table Lamp', 'Bulb Pack']];

async function main(): Promise<void> {
  loadLocalEnv();
  refuseInProduction('Adding prediction samples');
  const client = new pg.Client({ connectionString: databaseUrls().adminUrl });
  await client.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [LOTUS_ID]);
    if ((await client.query(`SELECT 1 FROM contacts.contacts WHERE last_name = $1 LIMIT 1`, [TAG])).rowCount) {
      console.log('The prediction samples are already there.');
      await client.query('ROLLBACK');
      return;
    }
    const brand = (await client.query<{ id: string }>(`SELECT id FROM tenant.brands WHERE name = 'Lotus Home'`)).rows[0]!.id;
    const endDay = Math.floor(Date.now() / DAY) - 1;
    const histories = simulateCustomers({ customers: COUNT, seed: 2024, endDay, spanDays: 730, r: 0.8, alpha: 10, a: 0.9, b: 3, p: 5, q: 4, v: 3000 });
    let purchases = 0;
    const dice = random(2025);
    for (const [index, history] of histories.entries()) {
      const id = randomUUID();
      const created = new Date(history[0]!.day * DAY - 20 * DAY);
      await client.query(
        `INSERT INTO contacts.contacts (id, first_name, last_name, display_name, email, country, source, brand_ids, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, 'IN', 'import', $6, $7, $7)`,
        [id, `Customer ${index + 1}`, TAG, `Customer ${index + 1} (${TAG})`, `m24.customer${index + 1}@example.in`, [brand], created],
      );
      await client.query(`INSERT INTO contacts.consent_records (contact_id, purpose, status, source, occurred_at) VALUES ($1, 'email', 'given', 'import', $2)`, [id, created]);
      if (index < COUNT - 10) await client.query(`INSERT INTO contacts.consent_records (contact_id, purpose, status, source, occurred_at) VALUES ($1, 'profiling', 'given', 'import', $2)`, [id, created]);
      const pair = PAIRS[index % PAIRS.length]!;
      for (const [n, purchase] of history.entries()) {
        const product = n % 3 === 2 ? PAIRS[(index + 1) % PAIRS.length]![0]! : pair[n % 2]!;
        const coupon = dice() < (index % 3 === 0 ? 0.8 : 0.1) ? 'FESTIVE10' : null;
        const summary = coupon ? { item: product, coupon } : { item: product };
        await client.query(`INSERT INTO contacts.events (contact_id, type, occurred_at, source, amount, currency, summary) VALUES ($1, 'purchase', $2, 'store', $3::numeric, 'INR', $4)`, [id, new Date(purchase.day * DAY + 11 * 3_600_000), purchase.amount.toFixed(2), summary]);
        purchases += 1;
      }
    }
    await client.query('COMMIT');
    console.log(`Added ${COUNT} sample customers with ${purchases} purchases to Lotus Retail.`);
  } finally {
    await client.end();
  }
}

await main();
