// M24 (`pnpm --filter @whin-mkt/api predict:sample`): sample customers for hand-testing the
// predictions on localhost. Adds 300 customers to Lotus Retail (India, INR) with two years of
// simulated purchases and profiling consent (the last 10 without it), so lifetime value and the other
// models have enough data. Purchases name a product (kurtas go with dupattas, sarees with blouses…)
// and every third customer mostly buys with a coupon. M24-05: they also get a phone, WhatsApp and SMS
// consent and 210 days of email / WhatsApp / SMS messages, each answering one channel far more than
// the others. Then sign in as the Lotus Owner and press Recompute now on Predictions.
// Development database only (refused in production); running it again adds only what is missing.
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
      const added = await addMessages(client);
      await client.query('COMMIT');
      console.log(added ? `The prediction samples were there; added ${added} messages and answers.` : 'The prediction samples are already there.');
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
    const messages = await addMessages(client);
    await client.query('COMMIT');
    console.log(`Added ${COUNT} sample customers with ${purchases} purchases and ${messages} messages and answers to Lotus Retail.`);
  } finally {
    await client.end();
  }
}

/** M24-05: phones, WhatsApp / SMS consent and 210 days of messages with answers (once). */
async function addMessages(client: pg.Client): Promise<number> {
  if ((await client.query(`SELECT 1 FROM contacts.events WHERE source = 'sample_m24' LIMIT 1`)).rowCount) return 0;
  const { rows } = await client.query<{ id: string; created_at: Date }>(`SELECT id, created_at FROM contacts.contacts WHERE last_name = $1 ORDER BY first_name`, [TAG]);
  const channels = ['email', 'whatsapp', 'sms'] as const;
  const dice = random(2026);
  const today = Math.floor(Date.now() / DAY);
  let added = 0;
  for (const [index, row] of rows.entries()) {
    await client.query(`UPDATE contacts.contacts SET phone = $2 WHERE id = $1 AND phone IS NULL`, [row.id, `+9198${String(index + 1).padStart(8, '0')}`]);
    for (const purpose of ['whatsapp', 'sms']) await client.query(`INSERT INTO contacts.consent_records (contact_id, purpose, status, source, occurred_at) VALUES ($1, $2, 'given', 'import', $3)`, [row.id, purpose, row.created_at]);
    // One customer in three each prefers email, WhatsApp or SMS; every tenth has only two messages.
    const favourite = channels[index % 3]!;
    for (const channel of channels) {
      const count = index % 10 === 9 ? (channel === 'email' ? 2 : 0) : channel === 'sms' ? 4 : 6;
      for (let n = 0; n < count; n += 1) {
        const at = new Date((today - 1 - Math.floor(dice() * 209)) * DAY + 10 * 3_600_000);
        await client.query(`INSERT INTO contacts.events (contact_id, type, channel, occurred_at, source, summary) VALUES ($1, 'message_sent', $2, $3, 'sample_m24', '{}')`, [row.id, channel, at]);
        added += 1;
        if (dice() < (channel === favourite ? 0.55 : 0.06)) {
          await client.query(`INSERT INTO contacts.events (contact_id, type, channel, occurred_at, source, summary) VALUES ($1, 'message_clicked', $2, $3, 'sample_m24', '{}')`, [row.id, channel, new Date(at.getTime() + 2 * 3_600_000)]);
          added += 1;
        }
      }
    }
  }
  return added;
}

await main();
