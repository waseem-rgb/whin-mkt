// M01-06: segment count-preview performance (`pnpm --filter @whin-mkt/api perf:segments`).
// Builds a separate "<db>_perf" database (never the dev or test one), seeds 100,000 contacts with
// consent records and timeline events, then runs 10 representative rules 20 times each, exactly as
// the preview endpoint does (count + excluded count + 20 sample rows, as the API role with row-level
// security), and prints p50 / p95. Not part of `pnpm test`. Results: docs/integrations/segments.md.
import pg from 'pg';
import { BASE_SQL, compileRules, consentSql, Params, type RuleDocument } from '../src/modules/segments/segment-rules.ts';
import { databaseUrls, loadLocalEnv, refuseInProduction } from './db-config.ts';
import { migrate } from './migrate.ts';

const CONTACTS = Number(process.env.PERF_CONTACTS ?? 100_000);
const RUNS = 20;
const TENANT = 'f0f00000-0000-4000-8000-000000000001';

function withDatabase(url: string, name: string): string {
  const parsed = new URL(url);
  parsed.pathname = `/${name}`;
  return parsed.toString();
}

async function setUp(adminUrl: string, appUrl: string, name: string): Promise<void> {
  const server = new pg.Client({ connectionString: adminUrl.replace(/\/[^/]+$/, '/postgres') });
  await server.connect();
  await server.query(`DROP DATABASE IF EXISTS ${server.escapeIdentifier(name)} WITH (FORCE)`);
  await server.query(`CREATE DATABASE ${server.escapeIdentifier(name)}`);
  await server.end();
  await migrate(adminUrl, appUrl, () => {});
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  const started = Date.now();
  await admin.query('BEGIN');
  await admin.query(`SELECT set_config('app.tenant_id', $1, true)`, [TENANT]);
  await admin.query(
    `INSERT INTO tenant.companies (id, legal_name, display_name, country, currency, time_zone, fiscal_year_start_month, jurisdiction, number_format)
     VALUES ($1, 'Perf Co LLC', 'Perf Co', 'AE', 'AED', 'Asia/Dubai', 1, 'mainland', 'international')`,
    [TENANT],
  );
  await admin.query(`INSERT INTO tenant.brands (name, default_language) VALUES ('Perf', 'en')`);
  const cities = `ARRAY['Dubai','Abu Dhabi','Sharjah','Ajman','Al Ain','Fujairah','Mumbai','Delhi','Pune','Chennai']`;
  await admin.query(
    `INSERT INTO contacts.contacts (display_name, email, phone, language, city, country, source, tags, brand_ids, created_at, updated_at)
     SELECT 'Person ' || g, 'p' || g || '@' || (ARRAY['gmail.com','yahoo.com','perf.ae','outlook.com'])[1 + g % 4],
            '+9715' || lpad(g::text, 8, '0'), (ARRAY['en','ar','hi'])[1 + g % 3], (${cities})[1 + g % 10],
            CASE WHEN g % 10 < 6 THEN 'AE' ELSE 'IN' END, (ARRAY['manual','import','form','api'])[1 + g % 4],
            CASE WHEN g % 5 = 0 THEN ARRAY['vip'] WHEN g % 7 = 0 THEN ARRAY['wholesale','vip'] ELSE ARRAY['retail'] END,
            ARRAY[(SELECT id FROM tenant.brands LIMIT 1)], now() - (g % 720) * interval '1 day', now() - (g % 90) * interval '1 day'
       FROM generate_series(1, $1::int) g`,
    [CONTACTS],
  );
  // Consent: email for 70 %, WhatsApp for 40 %; 10 % later withdrew email.
  await admin.query(
    `INSERT INTO contacts.consent_records (contact_id, purpose, status, source, occurred_at)
     SELECT c.id, p.purpose, 'given', 'form', now() - interval '200 days'
       FROM contacts.contacts c CROSS JOIN (VALUES ('email', 10), ('whatsapp', 4)) p(purpose, share)
      WHERE (c.seq / 10) % 10 < p.share - (CASE WHEN p.purpose = 'email' THEN 3 ELSE 0 END)`,
  );
  await admin.query(
    `INSERT INTO contacts.consent_records (contact_id, purpose, status, source, occurred_at)
     SELECT id, 'email', 'withdrawn', 'preference_centre', now() - interval '20 days' FROM contacts.contacts WHERE (seq / 10) % 10 = 0`,
  );
  // Events: 4 per contact (purchases, opens, visits) over two years.
  await admin.query(
    `INSERT INTO contacts.events (contact_id, type, channel, occurred_at, source, amount, currency)
     SELECT c.id, (ARRAY['purchase','message_opened','page_visit'])[1 + ((c.seq / 4) + k * (c.seq % 2 + 1)) % 3],
            CASE WHEN ((c.seq / 4) + k * (c.seq % 2 + 1)) % 3 = 1 THEN 'email' END, now() - ((c.seq * 7 + k * 53) % 700) * interval '1 day', 'store',
            CASE WHEN ((c.seq / 4) + k * (c.seq % 2 + 1)) % 3 = 0 THEN (100 + (c.seq % 900))::numeric END, CASE WHEN ((c.seq / 4) + k * (c.seq % 2 + 1)) % 3 = 0 THEN 'AED' END
       FROM contacts.contacts c CROSS JOIN generate_series(0, 3) k`,
  );
  await admin.query('DELETE FROM segments.changes');
  await admin.query('COMMIT');
  await admin.query('ANALYZE');
  await admin.end();
  console.log(`Seeded ${CONTACTS.toLocaleString('en')} contacts with consent and events in ${((Date.now() - started) / 1000).toFixed(1)} s.`);
}

const f = (field: string, operator: string, value?: unknown) => ({ type: 'field', field, operator, ...(value === undefined ? {} : { value }) });
const and = (...rules: unknown[]) => ({ version: 1, root: { op: 'and', rules } }) as RuleDocument;
const RULES: [string, RuleDocument, string[]][] = [
  ['City is Dubai', and(f('city', 'equals', 'Dubai')), ['email']],
  ['Gmail addresses, Arabic speakers', and(f('email_domain', 'equals', 'gmail.com'), f('language', 'in', ['ar'])), ['email']],
  ['Tags has any vip/wholesale', and(f('tags', 'has_any', ['vip', 'wholesale'])), ['email']],
  ['Signed up in last 30 days', and(f('created_at', 'within_last_days', 30)), ['email']],
  ['Purchased at least once', and({ type: 'event', event: 'purchase', did: true }), ['email']],
  ['Repeat buyers not in 90 days', and({ type: 'event', event: 'purchase', did: true, atLeast: 2 }, { type: 'event', event: 'purchase', did: false, lastDays: 90 }), ['email']],
  ['Spent ≥ 1,000 AED in a year', and({ type: 'event', event: 'purchase', did: true, lastDays: 365, amountAtLeast: '1000' }), ['email', 'whatsapp']],
  ['Opened an email, WhatsApp consent', and({ type: 'event', event: 'message_opened', channel: 'email', did: true, lastDays: 180 }, { type: 'consent', purpose: 'whatsapp', status: 'given' }), ['whatsapp']],
  [
    'OR group: Dubai vip or Hindi in India',
    { version: 1, root: { op: 'or', rules: [{ op: 'and', rules: [f('city', 'equals', 'Dubai'), f('tags', 'has_any', ['vip'])] }, { op: 'and', rules: [f('language', 'in', ['hi']), f('country', 'in', ['IN'])] }] } } as RuleDocument,
    ['email'],
  ],
  ['Name contains "99", no SMS consent', and(f('name', 'contains', '99'), { type: 'consent', purpose: 'sms', status: 'none' }), ['email']],
];

async function measure(appUrl: string): Promise<void> {
  const client = new pg.Client({ connectionString: appUrl });
  await client.connect();
  const context = { timeZone: 'Asia/Dubai', currency: 'AED', customFields: new Map(), references: new Map() };
  const all: number[] = [];
  console.log(`\n${'Rule'.padEnd(40)} ${'members'.padStart(8)} ${'left out'.padStart(8)} ${'p50 ms'.padStart(8)} ${'p95 ms'.padStart(8)}`);
  for (const [label, rules, purposes] of RULES) {
    const times: number[] = [];
    let counts = { matched: 0, included: 0 };
    for (let run = 0; run < RUNS; run += 1) {
      const started = performance.now();
      await client.query('BEGIN');
      await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [TENANT]);
      const params = new Params();
      const matched = `${BASE_SQL} AND ${compileRules(rules, context, params)}`;
      const consent = consentSql(purposes, params);
      const result = await client.query(`SELECT count(*)::int AS matched, count(*) FILTER (WHERE ${consent})::int AS included FROM contacts.contacts c WHERE ${matched}`, params.values);
      await client.query(`SELECT c.id, c.display_name, c.email, c.city FROM contacts.contacts c WHERE ${matched} AND ${consent} ORDER BY lower(c.display_name), c.id LIMIT 20`, params.values);
      await client.query('COMMIT');
      times.push(performance.now() - started);
      counts = result.rows[0];
    }
    times.sort((a, b) => a - b);
    all.push(...times);
    const p = (q: number) => times[Math.min(times.length - 1, Math.ceil(q * times.length) - 1)]!.toFixed(0);
    console.log(`${label.padEnd(40)} ${String(counts.included).padStart(8)} ${String(counts.matched - counts.included).padStart(8)} ${p(0.5).padStart(8)} ${p(0.95).padStart(8)}`);
  }
  all.sort((a, b) => a - b);
  const p = (q: number) => all[Math.min(all.length - 1, Math.ceil(q * all.length) - 1)]!.toFixed(0);
  console.log(`\nAll ${RULES.length} rules × ${RUNS} runs: p50 ${p(0.5)} ms, p95 ${p(0.95)} ms (target: p95 < 2000 ms).`);
  await client.end();
}

loadLocalEnv();
refuseInProduction('perf:segments');
const { adminUrl, appUrl } = databaseUrls();
const name = `${new URL(adminUrl).pathname.slice(1)}_perf`;
if (!process.argv.includes('--reuse')) await setUp(withDatabase(adminUrl, name), withDatabase(appUrl, name), name);
await measure(withDatabase(appUrl, name));
