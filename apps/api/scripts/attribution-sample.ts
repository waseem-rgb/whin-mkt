// M28 (`pnpm --filter @whin-mkt/api attribution:sample`): sample data for hand-testing Attribution 2 on
// localhost, in Lotus Retail's brand "Lotus Home":
//  - M28-01: 240 people ("Sample M28") with real-looking journeys in the last 80 days: one to three
//    visits from email, Google search, Meta ads or WhatsApp, then a lead; some become MQL, SQL and won
//    deals (email and WhatsApp journeys win more often), so the data-driven model has paths to learn.
//  - M28-03: the list "Sample M28 lift audience" (those 240 people) and two ended lift tests with
//    purchases in their windows: an audience holdout (half held out; the treatment buys more) and a
//    geo test (Mumbai and Pune against Delhi and Bengaluru; the test cities buy more during the test).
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

/** M28-03: a list of the sample people and two ended lift tests whose results are ready to read. */
async function liftTests(client: pg.Client, brand: string): Promise<number> {
  if ((await client.query(`SELECT 1 FROM attribution.lift_tests WHERE name LIKE $1 LIMIT 1`, [`${TAG} lift%`])).rowCount) return 0;
  const people = (await client.query<{ id: string; city: string }>(`SELECT id, city FROM contacts.contacts WHERE last_name = $1 ORDER BY email`, [TAG])).rows;
  if (!people.length) return 0;
  const dice = seeded(2803);
  const now = Date.now();
  const list = async (name: string, ids: string[]) => {
    const id = (await client.query<{ id: string }>(`INSERT INTO segments.segments (kind, name, brand_id, member_count, refreshed_at) VALUES ('list', $1, $2, $3, now()) RETURNING id`, [name, brand, ids.length])).rows[0]!.id;
    await client.query(`INSERT INTO segments.list_members (list_id, contact_id) SELECT $1, unnest($2::uuid[])`, [id, ids]);
    return id;
  };
  const buy = (contactId: string, at: Date) =>
    client.query(`INSERT INTO contacts.events (contact_id, type, occurred_at, channel, summary, source, amount, currency) VALUES ($1, 'purchase', $2, 'web', $3, 'import', $4, 'INR')`, [contactId, at, JSON.stringify({ sample: TAG }), String(1500 + Math.floor(dice() * 10) * 250)]);
  // Audience holdout: started 30 days ago, ended 2 days ago; 25% of the treatment and 8% of the holdout bought.
  const source = await list(`${TAG} lift audience`, people.map((person) => person.id));
  const arms = people.map((person, index) => ({ id: person.id, arm: index % 2 ? 'holdout' : 'treatment' }));
  const treatment = await list(`${TAG} lift audience · treatment`, arms.filter((item) => item.arm === 'treatment').map((item) => item.id));
  const holdout = await list(`${TAG} lift audience · holdout`, arms.filter((item) => item.arm === 'holdout').map((item) => item.id));
  const audience = (
    await client.query<{ id: string }>(
      `INSERT INTO attribution.lift_tests (brand_id, name, kind, metric, status, holdout_pct, source_id, treatment_list_id, holdout_list_id, started_at, ended_at, created_by_name)
       VALUES ($1, $2, 'audience', 'purchases', 'ended', 50, $3, $4, $5, $6, $7, 'Sample data') RETURNING id`,
      [brand, `${TAG} lift (audience)`, source, treatment, holdout, new Date(now - 30 * DAY), new Date(now - 2 * DAY)],
    )
  ).rows[0]!.id;
  for (const item of arms) {
    await client.query(`INSERT INTO attribution.lift_members (test_id, contact_id, arm) VALUES ($1, $2, $3)`, [audience, item.id, item.arm]);
    if (dice() < (item.arm === 'treatment' ? 0.25 : 0.08)) await buy(item.id, new Date(now - (3 + Math.floor(dice() * 25)) * DAY));
  }
  // Geo (before the audience test, so their purchases do not mix): Mumbai and Pune (test) against Delhi
  // and Bengaluru (control), 60 to 39 days ago, with the 28 days before it to compare.
  await client.query(
    `INSERT INTO attribution.lift_tests (brand_id, name, kind, metric, status, test_cities, control_cities, pre_days, started_at, ended_at, created_by_name)
     VALUES ($1, $2, 'geo', 'purchases', 'ended', '{Mumbai,Pune}', '{Delhi,Bengaluru}', 28, $3, $4, 'Sample data')`,
    [brand, `${TAG} lift (cities)`, new Date(now - 60 * DAY), new Date(now - 39 * DAY)],
  );
  const testCity = people.filter((person) => person.city === 'Mumbai' || person.city === 'Pune');
  const controlCity = people.filter((person) => person.city === 'Delhi' || person.city === 'Bengaluru');
  for (let day = 39; day <= 88; day++) {
    const during = day < 60;
    const perDay = (base: number) => base + Math.floor(dice() * 2);
    for (let n = 0; n < perDay(during ? 4 : 2); n++) await buy(testCity[Math.floor(dice() * testCity.length)]!.id, new Date(now - day * DAY + 3_600_000));
    for (let n = 0; n < perDay(2); n++) await buy(controlCity[Math.floor(dice() * controlCity.length)]!.id, new Date(now - day * DAY + 3_600_000));
  }
  return 2;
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
    const lifts = await liftTests(client, brand);
    await client.query('COMMIT');
    console.log(people ? `Added ${people} sample journeys with leads to Lotus Home.` : 'The attribution sample journeys are already there.');
    console.log(lifts ? 'Added the sample lift tests (audience and cities) to Lotus Home.' : 'The sample lift tests are already there.');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    await client.end();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
