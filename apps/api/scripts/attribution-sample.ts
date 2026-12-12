// M28 (`pnpm --filter @whin-mkt/api attribution:sample`): sample data for hand-testing Attribution 2 on
// localhost, in Lotus Retail's brand "Lotus Home":
//  - M28-01: 240 people ("Sample M28") with real-looking journeys in the last 80 days: one to three
//    visits from email, Google search, Meta ads or WhatsApp, then a lead; some become MQL, SQL and won
//    deals (email and WhatsApp journeys win more often), so the data-driven model has paths to learn.
// Development database only (refused in production); running it again changes nothing.
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { databaseUrls, loadLocalEnv, refuseInProduction } from './db-config.ts';
import { LOTUS_ID } from './seed.ts';

const DAY = 86_400_000;
const TAG = 'Sample M28';
const PEOPLE = 240;
const CHANNELS = [
  { utm: { utm_source: 'newsletter', utm_medium: 'email' }, win: 0.35 },
  { utm: { utm_source: 'google', utm_medium: 'cpc' }, win: 0.15 },
  { utm: { utm_source: 'facebook', utm_medium: 'paid_social' }, win: 0.1 },
  { utm: { utm_source: 'whatsapp', utm_medium: 'whatsapp' }, win: 0.3 },
] as const;

/** A small seeded random number generator (mulberry32), so every run writes the same sample. */
export function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

async function journeys(client: pg.Client, brand: string): Promise<number> {
  if ((await client.query(`SELECT 1 FROM contacts.contacts WHERE last_name = $1 LIMIT 1`, [TAG])).rowCount) return 0;
  const dice = seeded(2028);
  const now = Date.now();
  for (let index = 0; index < PEOPLE; index++) {
    const id = randomUUID();
    const leadDay = 5 + Math.floor(dice() * 70);
    const created = new Date(now - (leadDay + 20) * DAY);
    await client.query(
      `INSERT INTO contacts.contacts (id, first_name, last_name, display_name, email, country, city, source, brand_ids, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, 'IN', $6, 'import', $7, $8, $8)`,
      [id, `Journey ${index + 1}`, TAG, `Journey ${index + 1} (${TAG})`, `m28.journey${index + 1}@example.in`, ['Mumbai', 'Pune', 'Delhi', 'Bengaluru'][index % 4], [brand], created],
    );
    const visits = 1 + Math.floor(dice() * 3);
    let chance = 1;
    let last: (typeof CHANNELS)[number] = CHANNELS[0];
    for (let visit = 0; visit < visits; visit++) {
      const channel = CHANNELS[Math.floor(dice() * CHANNELS.length)]!;
      chance *= 1 - channel.win;
      last = channel;
      const at = new Date(now - (leadDay + (visits - visit) * 2) * DAY);
      await client.query(`INSERT INTO contacts.events (contact_id, type, occurred_at, channel, summary, source) VALUES ($1, 'page_view', $2, 'web', $3, 'site')`, [id, at, JSON.stringify({ page: '/offers', brandId: brand, utm: channel.utm })]);
    }
    const won = dice() < 1 - chance;
    const mql = won || dice() < 0.4;
    const leadAt = new Date(now - leadDay * DAY);
    await client.query(
      `INSERT INTO pipeline.records (kind, brand_id, contact_id, title, status, stage, sales_status, source, utm, mql_at, sql_at, closed_at, won_amount, won_currency, created_at, updated_at, sample)
       VALUES ('lead', $1, $2, $3, $4, $5, $6, 'form', $7, $8, $9, $10, $11, $12, $13, $13, true)`,
      [
        brand,
        id,
        `Enquiry from Journey ${index + 1}`,
        won ? 'won' : 'new',
        won ? 'sql' : mql ? 'mql' : 'new',
        won ? 'accepted' : null,
        JSON.stringify(last.utm),
        mql ? new Date(leadAt.getTime() + DAY) : null,
        won ? new Date(leadAt.getTime() + 2 * DAY) : null,
        won ? new Date(Math.min(now - DAY, leadAt.getTime() + 4 * DAY)) : null,
        won ? String(5000 + Math.floor(dice() * 20) * 1000) : null,
        won ? 'INR' : null,
        leadAt,
      ],
    );
  }
  return PEOPLE;
}

async function main(): Promise<void> {
  loadLocalEnv();
  refuseInProduction('Adding attribution samples');
  const client = new pg.Client({ connectionString: databaseUrls().adminUrl });
  await client.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [LOTUS_ID]);
    const brand = (await client.query<{ id: string }>(`SELECT id FROM tenant.brands WHERE name = 'Lotus Home'`)).rows[0]!.id;
    const people = await journeys(client, brand);
    await client.query('COMMIT');
    console.log(people ? `Added ${people} sample journeys with leads to Lotus Home.` : 'The attribution samples are already there.');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    await client.end();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
