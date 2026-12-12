// M19-06: the load-test kit for the blueprint's numbers. Runs the real API code (the built
// apps/api/dist) against a separate LOCAL database (<name>_load) filled with generated companies and
// people, never against real customers, and writes a report with pass/fail per target:
//   messages queued and handed to the provider per hour   ≥ 1,000,000
//   profile lookup p95                                    ≤ 50 ms
//   event-to-action p95                                   ≤ 5 s
//   decision p95 (the Compliance guard's send check)      ≤ 100 ms
// M21-08, the CDP:
//   lookup by email / phone / user id / anonymous id p95  ≤ 50 ms (100,000 profiles)
//   real-time segment: event to membership p95            ≤ 5 s at 50 events a second
//   batch Events API: 1,000,000 events                    ≤ 15 minutes (a scaled run, extrapolated)
// M20-13, the send path (--only channels):
//   messages through the Compliance guard, the Send Governor and the practice providers over
//   email, WhatsApp, SMS, push and RCS per hour             ≥ 1,000,000
//   Send Governor decision p95 (one batch of 100)         ≤ 100 ms
//   people over the cap + duplicates sent                 = 0
//
//   pnpm --filter @whin-mkt/api build      (once, and after code changes)
//   pnpm load:test [--people 20000] [--companies 2] [--messages 20000] [--workers 4] [--samples 500] [--events 300]
//                  [--rt-events 500] [--rt-rate 50] [--cdp-events 20000] [--only core|cdp|channels] [--keep]
//
// Safety: refuses NODE_ENV=production, and any database host that is not this machine unless
// --allow-test-server is given (a test server with generated data only).
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DIST = join(ROOT, 'apps', 'api', 'dist');
// The API's own packages (pg, Nest), resolved from apps/api so this folder needs no install.
const fromApi = createRequire(join(ROOT, 'apps', 'api', 'package.json'));
const pg = fromApi('pg');
const TARGETS = { messagesPerHour: 1_000_000, profileP95Ms: 50, eventToActionP95Ms: 5_000, decisionP95Ms: 100, cdpLookupP95Ms: 50, cdpRealtimeP95Ms: 5_000, cdpMillionMinutes: 15, channelsPerHour: 1_000_000, governorP95Ms: 100 };

// ------------------------------------------------------------------ options and safety
const args = process.argv.slice(2);
const option = (name, fallback) => {
  const at = args.indexOf(`--${name}`);
  return at >= 0 && args[at + 1] && !args[at + 1].startsWith('--') ? Number(args[at + 1]) : fallback;
};
const flag = (name) => args.includes(`--${name}`);
const settings = {
  companies: option('companies', 2),
  people: option('people', 20_000),
  messages: option('messages', 20_000),
  workers: option('workers', 4),
  samples: option('samples', 500),
  events: option('events', 300),
  // M21-08: the CDP scenarios.
  rtEvents: option('rt-events', 500),
  rtRate: option('rt-rate', 50),
  cdpEvents: option('cdp-events', 20_000),
};
const onlyAt = args.indexOf('--only');
const only = onlyAt >= 0 ? args[onlyAt + 1] : null;
if (only !== null && !['core', 'cdp', 'channels', 'decisions'].includes(only)) fail('--only takes core, cdp, channels or decisions.');
/**
 * Which group of scenarios runs: core (M19-06: messages, profile, event to action, decision), cdp
 * (M21-08), channels (M20-13: the send path through the Send Governor) and decisions (M26-07: the
 * personalisation engine's decisions per kind). With no --only: all four.
 */
const wanted = (group) => only === null || only === group;

const envFile = join(ROOT, '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);
if (process.env.NODE_ENV === 'production') fail('NODE_ENV is production: the load test never runs there.');
const adminBase = process.env.DATABASE_URL;
const appBase = process.env.DATABASE_APP_URL;
if (!adminBase || !appBase) fail('DATABASE_URL and DATABASE_APP_URL are needed (copy .env.example to .env).');
const host = new URL(adminBase).hostname;
if (!['localhost', '127.0.0.1', '::1', '[::1]'].includes(host) && !flag('allow-test-server')) {
  fail(`The database host ${host} is not this machine. Use a local database, or --allow-test-server for a test server with generated data only.`);
}
const withDb = (url, name) => {
  const next = new URL(url);
  next.pathname = `/${name}`;
  return next.toString();
};
const loadDb = `${decodeURIComponent(new URL(adminBase).pathname.slice(1))}_load`;
const adminUrl = withDb(adminBase, loadDb);
const appUrl = withDb(appBase, loadDb);
if (!existsSync(join(DIST, 'app.module.js'))) fail('The API is not built: run `pnpm --filter @whin-mkt/api build` first.');

function fail(message) {
  console.error(`load test: ${message}`);
  process.exit(1);
}

const log = (message) => console.log(`[load] ${message}`);
const percentile = (values, p) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
};
const round = (value) => (value === null ? null : Math.round(value * 10) / 10);

// ------------------------------------------------------------------ database: create, migrate, fill
const { ensureDatabase, migrate } = await import(pathToFileURL(join(ROOT, 'apps', 'api', 'scripts', 'migrate.ts')).href);
log(`database ${loadDb} on ${host}`);
await ensureDatabase(adminUrl);
await migrate(adminUrl, appUrl, () => undefined);

const admin = new pg.Client({ connectionString: adminUrl });
await admin.connect();
const companies = [];
for (let n = 1; n <= settings.companies; n++) {
  const name = `Load Test Co ${n}`;
  let id = (await admin.query('SELECT id FROM tenant.companies WHERE display_name = $1', [name])).rows[0]?.id;
  if (!id) {
    id = randomUUID();
    await admin.query(
      `INSERT INTO tenant.companies (id, tenant_id, legal_name, display_name, country, currency, time_zone, fiscal_year_start_month, number_format) VALUES ($1, $1, $2, $2, 'IN', 'INR', 'Asia/Kolkata', 4, 'lakh')`,
      [id, name],
    );
    await admin.query(`INSERT INTO tenant.brands (tenant_id, name) VALUES ($1, $2)`, [id, `${name} Brand`]).catch(() => undefined);
  }
  const have = Number((await admin.query('SELECT count(*) FROM contacts.contacts WHERE tenant_id = $1', [id])).rows[0].count);
  if (have < settings.people) {
    const started = Date.now();
    // Generated people only (example.invalid addresses, fake +91 99 numbers); half gave email consent.
    await admin.query(
      `INSERT INTO contacts.contacts (tenant_id, display_name, email, phone, country, language, brand_ids, source)
       SELECT $1::uuid, 'Person ' || g, 'person' || g || '-' || left($1::text, 8) || '@example.invalid', '+9199' || lpad(g::text, 8, '0'), 'IN', 'en',
              (SELECT coalesce(array_agg(b.id), '{}') FROM tenant.brands b WHERE b.tenant_id = $1::uuid), 'import'
         FROM generate_series($2::int + 1, $3::int) g`,
      [id, have, settings.people],
    );
    await admin.query(
      `INSERT INTO contacts.consent_records (tenant_id, contact_id, purpose, status, source, occurred_at)
       SELECT tenant_id, id, 'email', 'given', 'import', now() - interval '1 day' FROM contacts.contacts
        WHERE tenant_id = $1 AND seq % 2 = 0 AND NOT EXISTS (SELECT 1 FROM contacts.consent_records r WHERE r.contact_id = contacts.id)`,
      [id],
    );
    log(`${name}: ${settings.people - have} people generated in ${Date.now() - started} ms`);
  }
  companies.push({ id, name });
}
const people = new Map();
for (const company of companies) {
  people.set(company.id, (await admin.query('SELECT id FROM contacts.contacts WHERE tenant_id = $1 ORDER BY random() LIMIT $2', [company.id, Math.max(settings.samples, 1000)])).rows.map((row) => row.id));
}
const pick = (company) => {
  const list = people.get(company.id);
  return list[Math.floor(Math.random() * list.length)];
};

// ------------------------------------------------------------------ the API's code, on the load database
process.env.DATABASE_URL = adminUrl;
process.env.DATABASE_APP_URL = appUrl;
process.env.PROCESS_ROLE = 'api'; // no background loops: the test drives the work itself
process.env.NODE_ENV = process.env.NODE_ENV === 'test' ? 'development' : (process.env.NODE_ENV ?? 'development');
fromApi('reflect-metadata');
const { NestFactory } = fromApi('@nestjs/core');
const dist = (path) => import(pathToFileURL(join(DIST, path)).href);
const { AppModule } = await dist('app.module.js');
const { JobsService } = await dist('background/jobs.service.js');
const { registerJobHandler } = await dist('background/jobs.js');
const { EventLogService, registerSubscriber } = await dist('eventlog/eventlog.service.js');
const { CacheService, RedisStore } = await dist('cache/cache.service.js');
const { RedisClient } = await dist('cache/redis-client.js');
const { ContactProfileService } = await dist('modules/contacts/contact-profile.service.js');
const { ConsentService } = await dist('modules/contacts/consent.service.js');
const { ComplianceGuardService } = await dist('modules/compliance/compliance-guard.service.js');
const { PersonalSendService } = await dist('modules/personal/personal-send.service.js');
const { RecoService } = await dist('modules/personal/reco.service.js');
const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error'] });
const jobs = app.get(JobsService);
const eventLog = app.get(EventLogService);
const cache = app.get(CacheService);
const profiles = app.get(ContactProfileService);
const consent = app.get(ConsentService);
const guard = app.get(ComplianceGuardService);

let redis = 'not used (REDIS_URL empty)';
if (process.env.REDIS_URL) {
  const client = new RedisClient(process.env.REDIS_URL);
  if ((await client.command('PING').catch(() => null)) === 'PONG') {
    await cache.use(new RedisStore(client));
    redis = 'on';
  } else redis = 'not reachable (reads go to the database)';
}
log(`cache: ${redis}`);

const results = {};

// ------------------------------------------------------------------ 1. messages queued and handed to the provider
if (wanted('core')) {
  const handed = [];
  registerJobHandler({
    type: 'load.message',
    maxAttempts: 1,
    run: async (payload, context) => {
      // What a send does before the provider: the person's consent for the channel (cached), then the hand-off.
      const answer = await consent.forCompliance(context.tenantId, payload.contactId, 'email');
      handed.push({ contactId: payload.contactId, consents: answer.consents.length });
    },
  });
  await admin.query(`DELETE FROM platform.jobs WHERE type = 'load.message'`);
  const perCompany = Math.ceil(settings.messages / companies.length);
  const queueStarted = performance.now();
  for (const company of companies) {
    // A broadcast queues its messages in batches (one statement per 1,000).
    for (let done = 0; done < perCompany; done += 1000) {
      const size = Math.min(1000, perCompany - done);
      const ids = Array.from({ length: size }, () => pick(company));
      await admin.query(
        `INSERT INTO platform.jobs (tenant_id, type, payload, idempotency_key, max_attempts)
         SELECT $1, 'load.message', jsonb_build_object('contactId', c), 'load:' || gen_random_uuid(), 1 FROM unnest($2::uuid[]) c`,
        [company.id, ids],
      );
    }
  }
  const queueMs = performance.now() - queueStarted;
  const total = perCompany * companies.length;
  const handStarted = performance.now();
  await Promise.all(
    Array.from({ length: settings.workers }, async () => {
      while ((await jobs.runDue(undefined, 100)) > 0);
    }),
  );
  const handMs = performance.now() - handStarted;
  const failed = Number((await admin.query(`SELECT count(*) FROM platform.jobs WHERE type = 'load.message' AND status <> 'done'`)).rows[0].count);
  results.messages = {
    total,
    queuedPerHour: Math.round((total / queueMs) * 3_600_000),
    handedPerHour: Math.round((handed.length / handMs) * 3_600_000),
    endToEndPerHour: Math.round((handed.length / (queueMs + handMs)) * 3_600_000),
    failed,
  };
  log(`messages: ${JSON.stringify(results.messages)}`);
  await admin.query(`DELETE FROM platform.jobs WHERE type = 'load.message'`);
}

// ------------------------------------------------------------------ 2. profile lookup
if (wanted('core')) {
  const cold = [];
  const warm = [];
  const company = companies[0];
  for (let i = 0; i < settings.samples; i++) {
    const id = pick(company);
    await cache.clearContact(company.id, id);
    let started = performance.now();
    await profiles.summary(company.id, id);
    cold.push(performance.now() - started);
    started = performance.now();
    await profiles.summary(company.id, id);
    warm.push(performance.now() - started);
  }
  results.profile = { samples: settings.samples, coldP50: round(percentile(cold, 50)), coldP95: round(percentile(cold, 95)), p50: round(percentile(warm, 50)), p95: round(percentile(warm, 95)), cache: redis };
  log(`profile: ${JSON.stringify(results.profile)}`);
}

// ------------------------------------------------------------------ 3. event to action
if (wanted('core')) {
  const published = new Map();
  const delays = [];
  registerSubscriber({
    name: 'load.action',
    handle: async (event) => {
      const at = published.get(event.properties.marker);
      if (at !== undefined) delays.push(Date.now() - at);
    },
  });
  for (const company of companies) {
    // Start the subscriber at the end of each company's log.
    await admin.query(
      `INSERT INTO eventlog.cursors (tenant_id, subscriber, last_tx, last_seq)
       SELECT $1, 'load.action', coalesce(max(tx), '0'::xid8), coalesce(max(seq), 0) FROM eventlog.events WHERE tenant_id = $1
       ON CONFLICT (tenant_id, subscriber) DO UPDATE SET last_tx = EXCLUDED.last_tx, last_seq = EXCLUDED.last_seq, retry_at = NULL, failures = 0`,
      [company.id],
    );
  }
  // The worker's delivery loop, at its live interval (1 s).
  let delivering = true;
  const loop = (async () => {
    while (delivering) {
      await eventLog.deliver(['load.action']);
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  })();
  const database = app.get((await dist('database/database.js')).Database);
  for (let i = 0; i < settings.events; i++) {
    const company = companies[i % companies.length];
    const marker = randomUUID();
    await database.inTenant(company.id, (client) => eventLog.publish(client, company.id, { name: 'load.page_viewed', contactId: pick(company), properties: { marker }, source: 'load' }));
    published.set(marker, Date.now());
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  const waitUntil = Date.now() + 30_000;
  while (delays.length < settings.events && Date.now() < waitUntil) await new Promise((resolve) => setTimeout(resolve, 200));
  delivering = false;
  await loop;
  results.eventToAction = { events: settings.events, delivered: delays.length, p50: round(percentile(delays, 50)), p95: round(percentile(delays, 95)), max: round(Math.max(...delays, 0)) };
  log(`event to action: ${JSON.stringify(results.eventToAction)}`);
}

// ------------------------------------------------------------------ 4. decision (the Compliance guard's send check)
if (wanted('core')) {
  const times = [];
  const outcomes = {};
  const company = companies[0];
  for (let i = 0; i < settings.samples; i++) {
    const started = performance.now();
    const result = await guard.check(company.id, { channel: 'email', category: 'marketing', stage: 'send' }, { contactId: pick(company) });
    times.push(performance.now() - started);
    outcomes[result.decision] = (outcomes[result.decision] ?? 0) + 1;
  }
  results.decision = { samples: settings.samples, p50: round(percentile(times, 50)), p95: round(percentile(times, 95)), outcomes };
  log(`decision: ${JSON.stringify(results.decision)}`);
}

// ------------------------------------------------------------------ 5–7. CDP (M21-08)
// Lookup by any identifier, real-time segment refresh, and the batch Events API.
if (wanted('cdp')) {
  const { CdpLookupService } = await dist('modules/cdp/lookup.service.js');
  const { CdpIngestService } = await dist('modules/cdp/ingest.service.js');
  const { hashWriteKey } = await dist('modules/cdp/cdp-rules.js');
  const lookups = app.get(CdpLookupService);
  const ingest = app.get(CdpIngestService);
  const company = companies[0];

  // Identifiers for every generated person: the app's user id and a browser's (hashed) anonymous id.
  const missing = (await admin.query(`SELECT c.id, c.seq FROM contacts.contacts c WHERE c.tenant_id = $1 AND NOT EXISTS (SELECT 1 FROM cdp.identifiers i WHERE i.tenant_id = $1 AND i.kind = 'user_id' AND i.contact_id = c.id)`, [company.id])).rows;
  for (let start = 0; start < missing.length; start += 5000) {
    const slice = missing.slice(start, start + 5000);
    await admin.query(
      `INSERT INTO cdp.identifiers (tenant_id, kind, value, contact_id, linked_via)
       SELECT $1, k.kind, k.value, k.contact_id, 'load_test' FROM unnest($2::text[], $3::text[], $4::uuid[]) AS k(kind, value, contact_id) ON CONFLICT DO NOTHING`,
      [
        company.id,
        slice.flatMap(() => ['user_id', 'anonymous_id']),
        slice.flatMap((row) => [`load-user-${row.seq}`, ingest.hashAnonymous(company.id, `load-anon-${row.seq}`)]),
        slice.flatMap((row) => [row.id, row.id]),
      ],
    );
  }
  if (missing.length) log(`${company.name}: identifiers for ${missing.length} people`);

  // 5. Lookup: each sample by email, phone, user id or anonymous id in turn; first read without cache, then with.
  {
    const sample = (await admin.query('SELECT id, email, phone, seq FROM contacts.contacts WHERE tenant_id = $1 ORDER BY random() LIMIT $2', [company.id, settings.samples])).rows;
    const kinds = ['email', 'phone', 'userId', 'anonymousId'];
    const cold = [];
    const warm = [];
    const byKind = Object.fromEntries(kinds.map((kind) => [kind, []]));
    let misses = 0;
    for (const [index, row] of sample.entries()) {
      const kind = kinds[index % kinds.length];
      const value = kind === 'email' ? row.email : kind === 'phone' ? row.phone : kind === 'userId' ? `load-user-${row.seq}` : `load-anon-${row.seq}`;
      await cache.clearContact(company.id, row.id);
      let started = performance.now();
      const found = await lookups.lookup(company.id, kind, value, 'IN');
      const first = performance.now() - started;
      cold.push(first);
      byKind[kind].push(first);
      if (found?.id !== row.id) misses += 1;
      started = performance.now();
      await lookups.lookup(company.id, kind, value, 'IN');
      warm.push(performance.now() - started);
    }
    const profiles = Number((await admin.query('SELECT count(*) FROM contacts.contacts WHERE tenant_id = $1', [company.id])).rows[0].count);
    results.cdpLookup = {
      samples: sample.length,
      profiles,
      misses,
      p50: round(percentile(cold, 50)),
      p95: round(percentile(cold, 95)),
      cachedP95: round(percentile(warm, 95)),
      p95ByKind: Object.fromEntries(kinds.map((kind) => [kind, round(percentile(byKind[kind], 95))])),
    };
    log(`cdp lookup: ${JSON.stringify(results.cdpLookup)}`);
  }

  // 6. Real-time segment: page views at 50 a second; event to membership measured by the segment itself.
  {
    const marker = `/load-rt-${Date.now()}`;
    const rules = { version: 1, root: { op: 'and', rules: [{ type: 'event', event: 'page_view', did: true, lastMinutes: 10, pathStartsWith: marker }] } };
    const segmentId = (
      await admin.query(
        `INSERT INTO segments.segments (tenant_id, kind, name, rules, marketable_for, realtime, refreshed_at) VALUES ($1, 'segment', $2, $3::jsonb, '{email}', true, now()) RETURNING id`,
        [company.id, `Load real-time ${new Date().toISOString().slice(0, 19)}`, JSON.stringify(rules)],
      )
    ).rows[0].id;
    // People with email consent (the segment's filter), one event each.
    const targets = (await admin.query(`SELECT c.id FROM contacts.contacts c WHERE c.tenant_id = $1 AND c.seq % 2 = 0 ORDER BY random() LIMIT $2`, [company.id, settings.rtEvents])).rows.map((row) => row.id);
    await admin.query(
      `INSERT INTO eventlog.cursors (tenant_id, subscriber, last_tx, last_seq)
       SELECT $1, 'segments.realtime', coalesce(max(tx), '0'::xid8), coalesce(max(seq), 0) FROM eventlog.events WHERE tenant_id = $1
       ON CONFLICT (tenant_id, subscriber) DO UPDATE SET last_tx = EXCLUDED.last_tx, last_seq = EXCLUDED.last_seq, retry_at = NULL, failures = 0`,
      [company.id],
    );
    let delivering = true;
    const loop = (async () => {
      while (delivering) {
        await eventLog.deliver(['segments.realtime']);
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
    })();
    const gap = 1000 / settings.rtRate;
    const sendStarted = performance.now();
    for (const [index, contactId] of targets.entries()) {
      await admin.query(`INSERT INTO contacts.events (tenant_id, contact_id, type, channel, summary, source) VALUES ($1, $2, 'page_view', 'web', $3::jsonb, 'site_script')`, [company.id, contactId, JSON.stringify({ page: `${marker}/${index}` })]);
      const due = sendStarted + (index + 1) * gap;
      const wait = due - performance.now();
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    }
    const sendSeconds = (performance.now() - sendStarted) / 1000;
    const waitUntil = Date.now() + 30_000;
    let joined = 0;
    while (Date.now() < waitUntil) {
      joined = Number((await admin.query(`SELECT count(*) FROM segments.realtime_moves WHERE segment_id = $1 AND kind = 'entered'`, [segmentId])).rows[0].count);
      if (joined >= targets.length) break;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    delivering = false;
    await loop;
    const latencies = (await admin.query(`SELECT latency_ms FROM segments.realtime_moves WHERE segment_id = $1 AND kind = 'entered' AND latency_ms IS NOT NULL`, [segmentId])).rows.map((row) => row.latency_ms);
    results.cdpRealtime = { events: targets.length, rate: round(targets.length / sendSeconds), joined, p50: round(percentile(latencies, 50)), p95: round(percentile(latencies, 95)), max: round(Math.max(...latencies, 0)) };
    log(`cdp real-time: ${JSON.stringify(results.cdpRealtime)}`);
    await admin.query(`UPDATE segments.segments SET status = 'archived', realtime = false WHERE id = $1`, [segmentId]);
    await admin.query(`DELETE FROM segments.memberships WHERE segment_id = $1`, [segmentId]);
    await admin.query(`DELETE FROM segments.changes WHERE tenant_id = $1`, [company.id]);
  }

  // 7. Batch: events through the batch Events API (100 a request) by N senders, each with its own write keys.
  {
    const senders = settings.workers;
    const keys = [];
    for (let n = 0; n < senders * 2; n++) {
      const key = `whcdp_${randomBytes(32).toString('base64url')}`;
      await admin.query(`INSERT INTO cdp.sources (tenant_id, name, platform, prefix, key_hash) VALUES ($1, $2, 'server', $3, $4)`, [company.id, `Load batch ${n + 1}`, key.slice(0, 10), hashWriteKey(key)]);
      keys.push(key);
    }
    const sample = (await admin.query('SELECT seq FROM contacts.contacts WHERE tenant_id = $1 ORDER BY random() LIMIT 1000', [company.id])).rows.map((row) => row.seq);
    const total = settings.cdpEvents;
    const batches = Math.ceil(total / 100);
    let next = 0;
    let kept = 0;
    let counted = 0;
    let refused = 0;
    let waits = 0;
    const run = `${Date.now()}`;
    const started = performance.now();
    await Promise.all(
      Array.from({ length: senders }, async (_, worker) => {
        let turn = 0;
        for (let batch = next++; batch < batches; batch = next++) {
          const events = [];
          for (let i = batch * 100; i < Math.min(total, (batch + 1) * 100); i++) {
            // Nine in ten: anonymous page views and events (analytics consent); one in ten: a known app user.
            const known = i % 10 === 0;
            events.push({
              type: i % 3 === 0 ? 'page' : 'track',
              event: i % 3 === 0 ? undefined : 'Load Event',
              messageId: `load-${run}-${i}`,
              ...(known ? { userId: `load-user-${sample[i % sample.length]}` } : { anonymousId: `load-anon-visitor-${i % 50000}` }),
              properties: { n: i, plan: i % 2 ? 'pro' : 'basic' },
              context: { page: { path: `/load/${i % 200}` }, consent: { analytics: true, marketing: known } },
            });
          }
          const key = keys[worker * 2 + (turn++ % 2)];
          for (;;) {
            try {
              const result = await ingest.ingest({ batch: events }, { authorization: `Bearer ${key}`, privacySignal: false });
              kept += result.kept;
              counted += result.counted + result.duplicates;
              refused += result.refused.length;
              break;
            } catch (error) {
              if (error?.status !== 429) throw error;
              waits += 1;
              await new Promise((resolve) => setTimeout(resolve, 1000));
            }
          }
        }
      }),
    );
    const seconds = (performance.now() - started) / 1000;
    const perSecond = total / seconds;
    results.cdpBatch = { events: total, senders, seconds: round(seconds), perSecond: Math.round(perSecond), kept, counted, refused, rateLimitWaits: waits, minutesForMillion: round(1_000_000 / perSecond / 60) };
    log(`cdp batch: ${JSON.stringify(results.cdpBatch)}`);
    await admin.query(`UPDATE cdp.sources SET revoked_at = now(), revoked_by_name = 'load test' WHERE tenant_id = $1 AND name LIKE 'Load batch %' AND revoked_at IS NULL`, [company.id]);
  }
}

// ------------------------------------------------------------------ 8. channels through the Send Governor (M20-13)
// Messages over email, WhatsApp, SMS, push and RCS in batches of 100 (as the dispatchers send them):
// each batch through the Compliance guard at stage "send" (which asks the Send Governor and admits
// the allowed ones), then the allowed ones handed to the practice provider of their channel
// (in memory, nothing leaves this computer). N workers at once, over overlapping people, so the
// Governor's per-person locks are really contended. Afterwards the ledger is read back: nobody may
// be over the cap and no message key may have gone twice to the same person.
if (wanted('channels')) {
  const { GovernorService } = await dist('modules/channels/governor.service.js');
  const { practiceCapable, agentMessageBody } = await dist('modules/channels/rbm.js');
  const { mockSmsAdapter, mockWhatsAppAdapter } = await dist('modules/messaging/providers/mock.js');
  const { MESSAGING_DELIVERY } = await dist('modules/messaging/delivery.js');
  const { PUSH_DELIVERY } = await dist('modules/push/push-delivery.js');
  const { DefaultEmailDelivery } = await dist('modules/email/delivery.js');
  const governor = app.get(GovernorService);
  const messaging = app.get(MESSAGING_DELIVERY);
  const push = app.get(PUSH_DELIVERY);
  // The email practice provider kept in memory (not the local Mailpit: a million emails would fill it).
  const email = new DefaultEmailDelivery('', {}, true);
  const RULES = { enabled: true, perDay: 3, perWeek: 10, channelPerDay: {}, quietHours: { start: '21:00', end: '09:00' }, dedupHours: 24 };
  const CHANNELS = ['email', 'whatsapp', 'sms', 'push', 'rcs'];
  const BATCH = 100;
  // Decided as at noon in India today (the companies' clock), so quiet hours and the promotional
  // window do not depend on when the run is started.
  const today = new Date();
  const at = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate(), 6, 30));
  const run = randomUUID().slice(0, 8);
  const pools = new Map();
  for (const company of companies) {
    await admin.query(`DELETE FROM channels.governor_ledger WHERE tenant_id = $1`, [company.id]);
    await admin.query(
      `INSERT INTO channels.company_settings (tenant_id, send_rules, rules_changed_by_name, rules_changed_at) VALUES ($1, $2, 'load test', now())
       ON CONFLICT (tenant_id) DO UPDATE SET send_rules = EXCLUDED.send_rules, rules_changed_by_name = EXCLUDED.rules_changed_by_name, rules_changed_at = EXCLUDED.rules_changed_at`,
      [company.id, JSON.stringify(RULES)],
    );
    // The people who gave email consent also gave WhatsApp, SMS, push and RCS consent (generated data).
    await admin.query(
      `INSERT INTO contacts.consent_records (tenant_id, contact_id, purpose, status, source, occurred_at)
       SELECT c.tenant_id, c.id, p, 'given', 'import', now() - interval '1 day' FROM contacts.contacts c, unnest(ARRAY['whatsapp', 'sms', 'push', 'rcs']) p
        WHERE c.tenant_id = $1 AND c.seq % 2 = 0 AND NOT EXISTS (SELECT 1 FROM contacts.consent_records r WHERE r.contact_id = c.id AND r.purpose = p)`,
      [company.id],
    );
    // Enough people that most messages are allowed, few enough that the caps and duplicates are met.
    const size = Math.max(1000, Math.min(settings.people / 2, Math.ceil(settings.messages / (companies.length * 2))));
    pools.set(company.id, (await admin.query(`SELECT id FROM contacts.contacts WHERE tenant_id = $1 AND seq % 2 = 0 ORDER BY random() LIMIT $2`, [company.id, size])).rows.map((row) => row.id));
  }
  const contextOf = (channel) => {
    const base = { channel, category: channel === 'whatsapp' ? 'marketing' : 'promotional', stage: 'send', content: { text: 'Load test offer: 20% off this week.', language: 'en' } };
    if (channel === 'email') return { ...base, sender: { emailFrom: 'offers@load-test.example', hasUnsubscribeLink: true } };
    if (channel === 'sms') return { ...base, sender: { smsSenderId: 'LOADCO', dltEntityId: '1101000000000000001', dltHeaderId: '1105000000000000001', dltTemplateId: '1107000000000000001' }, template: { status: 'approved', dltTemplateId: '1107000000000000001', dltText: 'Load test offer: {#var#} off this week.', category: 'promotional' } };
    if (channel === 'whatsapp') return { ...base, sender: { whatsappTemplateId: 'load_offer', whatsappTemplateCategory: 'marketing', whatsappTemplateLanguage: 'en', hasOptOutButton: true }, template: { status: 'approved', whatsappCategory: 'marketing', language: 'en', hasOptOutButton: true, category: 'promotional' } };
    return base;
  };
  const NO_KEYS = { settings: {}, secrets: {} };
  const handTo = async (channel, ref, contactId, address) => {
    if (channel === 'email') return Boolean((await email.mock({ kind: 'smtp', envelope: { from: 'offers@load-test.example', to: [address] }, message: { from: 'offers@load-test.example', to: address, subject: 'Load test offer', text: 'Load test offer: 20% off this week.' } })).messageId);
    if (channel === 'whatsapp' || channel === 'sms') {
      const adapter = channel === 'sms' ? mockSmsAdapter : mockWhatsAppAdapter;
      const answer = await messaging.mock(adapter.buildSend({ channel, to: address, text: 'Load test offer: 20% off this week.', reference: ref }, NO_KEYS));
      return answer.status >= 200 && answer.status < 300;
    }
    if (channel === 'push') return (await push.mock({ platform: 'web', endpoint: `https://push.load.mock.example/${contactId}`, p256dh: null, auth: null }, { title: 'Load test offer', body: '20% off this week.', url: null, icon: null, tag: ref })).ok;
    if (!address || !practiceCapable(address)) return false;
    agentMessageBody({ kind: 'text', text: 'Load test offer: 20% off this week.', buttons: [] });
    return true;
  };

  // The Governor's own time per decision call (one batch), measured where the guard calls it.
  const admitTimes = [];
  const admit = governor.admit.bind(governor);
  governor.admit = async (...input) => {
    const started = performance.now();
    try {
      return await admit(...input);
    } finally {
      admitTimes.push(performance.now() - started);
    }
  };
  const total = settings.messages;
  const batches = Math.ceil(total / BATCH);
  const outcomes = {};
  const byChannel = Object.fromEntries(CHANNELS.map((channel) => [channel, { asked: 0, handed: 0 }]));
  const handedRefs = new Set();
  let handed = 0;
  let handedTwice = 0;
  let providerFailed = 0;
  const batchTimes = [];
  let next = 0;
  const started = performance.now();
  await Promise.all(
    Array.from({ length: settings.workers }, async () => {
      for (let batch = next++; batch < batches; batch = next++) {
        const company = companies[batch % companies.length];
        const channel = CHANNELS[Math.floor(batch / companies.length) % CHANNELS.length];
        const pool = pools.get(company.id);
        const size = Math.min(BATCH, total - batch * BATCH);
        // Each batch is one of seven campaigns: the same campaign to the same person again is a duplicate.
        const dedupKey = `load:${run}:campaign-${batch % 7}`;
        const recipients = [];
        const chosen = new Set();
        while (recipients.length < size) {
          const contactId = pool[Math.floor(Math.random() * pool.length)];
          if (chosen.has(contactId)) continue;
          chosen.add(contactId);
          recipients.push({ contactId, governorRef: `load:${run}:${batch}:${recipients.length}`, dedupKey });
        }
        const batchStarted = performance.now();
        const results = await guard.checkMany(company.id, contextOf(channel), recipients, 'en', at);
        const failed = [];
        for (const [index, result] of results.entries()) {
          const key = result.governor?.code ?? (result.decision === 'block' ? (result.reasons.find((reason) => reason.outcome === 'block')?.code ?? 'block') : result.decision);
          outcomes[`${channel}:${key}`] = (outcomes[`${channel}:${key}`] ?? 0) + 1;
          byChannel[channel].asked += 1;
          if (result.decision === 'block' || result.governor?.decision !== 'allow') continue;
          const ref = result.governor.ref;
          if (await handTo(channel, ref, recipients[index].contactId, result.address)) {
            if (handedRefs.has(ref)) handedTwice += 1;
            handedRefs.add(ref);
            handed += 1;
            byChannel[channel].handed += 1;
          } else failed.push(ref);
        }
        // A message the provider did not take does not count under the cap (as the senders do).
        if (failed.length) {
          providerFailed += failed.length;
          await governor.release(company.id, failed);
        }
        batchTimes.push(performance.now() - batchStarted);
      }
    }),
  );
  const ms = performance.now() - started;
  governor.admit = admit;
  // Correctness, read back from the ledger: per person, allowed marketing messages in the day and
  // the week (all at the same moment here) against the caps; per person and key, allowed at most once.
  let overCap = 0;
  let duplicates = 0;
  for (const company of companies) {
    overCap += Number(
      (await admin.query(`SELECT count(*) FROM (SELECT contact_id FROM channels.governor_ledger WHERE tenant_id = $1 AND decision = 'allow' AND marketing AND ref LIKE $2 GROUP BY contact_id HAVING count(*) > $3) x`, [company.id, `load:${run}:%`, RULES.perDay])).rows[0].count,
    );
    duplicates += Number(
      (await admin.query(`SELECT count(*) FROM (SELECT contact_id, dedup_key FROM channels.governor_ledger WHERE tenant_id = $1 AND decision = 'allow' AND ref LIKE $2 GROUP BY contact_id, dedup_key HAVING count(*) > 1) x`, [company.id, `load:${run}:%`])).rows[0].count,
    );
  }
  const allowedInLedger = Number((await admin.query(`SELECT count(*) FROM channels.governor_ledger WHERE decision = 'allow' AND ref LIKE $1`, [`load:${run}:%`])).rows[0].count);
  results.channels = {
    total,
    batch: BATCH,
    perHour: Math.round((total / ms) * 3_600_000),
    handedPerHour: Math.round((handed / ms) * 3_600_000),
    handed,
    providerFailed,
    governorCalls: admitTimes.length,
    governorP50: round(percentile(admitTimes, 50)),
    governorP95: round(percentile(admitTimes, 95)),
    batchP95: round(percentile(batchTimes, 95)),
    overCap,
    duplicates,
    handedTwice,
    allowedInLedger,
    byChannel,
    outcomes,
    rules: RULES,
  };
  log(`channels: ${JSON.stringify({ ...results.channels, outcomes: undefined })}`);
  log(`channels outcomes: ${JSON.stringify(outcomes)}`);
}

// ------------------------------------------------------------------ 9. personalisation decisions (M26-07)
if (wanted('decisions')) {
  const company = companies[0];
  const brandId = (await admin.query('SELECT id FROM tenant.brands WHERE tenant_id = $1 ORDER BY created_at LIMIT 1', [company.id])).rows[0].id;
  // Generated people with profiling consent (every second one) and named purchases (two patterns).
  await admin.query(
    `INSERT INTO contacts.consent_records (tenant_id, contact_id, purpose, status, source, occurred_at)
     SELECT tenant_id, id, 'profiling', 'given', 'import', now() - interval '1 day' FROM contacts.contacts c
      WHERE tenant_id = $1 AND seq % 2 = 0 AND NOT EXISTS (SELECT 1 FROM contacts.consent_records r WHERE r.contact_id = c.id AND r.purpose = 'profiling')`,
    [company.id],
  );
  await admin.query(
    `INSERT INTO contacts.events (tenant_id, contact_id, type, occurred_at, source, amount, currency, summary)
     SELECT c.tenant_id, c.id, 'purchase', now() - make_interval(days => 10 + n), 'store', 500, 'INR',
            jsonb_build_object('item', (ARRAY['Steel pan','Chef knife','Bread board','Apron','Clay pot','Seeds','Gloves','Hose'])[1 + ((c.seq + n) % 4) + 4 * (c.seq % 2)])
       FROM contacts.contacts c CROSS JOIN generate_series(0, 2) n
      WHERE c.tenant_id = $1 AND c.seq <= 4000 AND NOT EXISTS (SELECT 1 FROM contacts.events e WHERE e.contact_id = c.id AND e.type = 'purchase')`,
    [company.id],
  );
  const text = (title) => JSON.stringify({ en: { title, text: `${title} text`, button: null, url: null, imageUrl: null } });
  await admin.query(
    `INSERT INTO personal.blocks (tenant_id, brand_id, key, name, variants, status) VALUES ($1, $2, 'load_hero', 'Load hero', $3, 'live') ON CONFLICT (tenant_id, brand_id, key) DO NOTHING`,
    [company.id, brandId, JSON.stringify([{ id: 'v1', name: 'Top', rule: { kind: 'clv_band', value: 'top' }, content: JSON.parse(text('Top')) }, { id: 'v2', name: 'Everyone', rule: { kind: 'default', value: null }, content: JSON.parse(text('Everyone')) }])],
  );
  const slot = (await admin.query(`INSERT INTO personal.offer_slots (tenant_id, brand_id, key) VALUES ($1, $2, 'load') ON CONFLICT (tenant_id, brand_id, key) DO UPDATE SET key = EXCLUDED.key RETURNING id`, [company.id, brandId])).rows[0].id;
  if (!(await admin.query('SELECT 1 FROM personal.offers WHERE slot_id = $1', [slot])).rowCount) {
    for (const [name, cost] of [['Ten off', 10], ['Free delivery', 4]]) await admin.query(`INSERT INTO personal.offers (tenant_id, brand_id, slot_id, name, kind, cost_pct, content, status) VALUES ($1, $2, $3, $4, 'discount', $5, $6, 'live')`, [company.id, brandId, slot, name, cost, text(name)]);
  }
  await admin.query(`INSERT INTO personal.discount_ladders (tenant_id, brand_id, slot, name, levels, status) VALUES ($1, $2, 'load', 'Load ladder', '{0,5,10,15}', 'live') ON CONFLICT (tenant_id, brand_id, slot) DO NOTHING`, [company.id, brandId]);
  await admin.query(
    `INSERT INTO personal.products (tenant_id, key, name, source, stock, margin_pct, practice)
     SELECT $1, lower(item), item, 'purchases', 50, 30, true FROM unnest(ARRAY['Steel pan','Chef knife','Bread board','Apron','Clay pot','Seeds','Gloves','Hose']) AS item
     ON CONFLICT (tenant_id, key) DO NOTHING`,
    [company.id],
  );
  await app.get(RecoService).fit(company.id, 'manual', null);
  const send = app.get(PersonalSendService);
  const names = { block: 'block_load_hero', offer: 'offer_load', recommendation: 'reco_top', discount: 'discount_load' };
  const byKind = {};
  for (const [kind, name] of Object.entries(names)) {
    const times = [];
    for (let i = 0; i < settings.samples; i++) {
      const started = performance.now();
      await send.valuesFor(company.id, { brandId, names: [name], recipients: [{ contactId: pick(company), ref: `load-${i}` }], language: 'en' });
      times.push(performance.now() - started);
    }
    byKind[kind] = { p50: round(percentile(times, 50)), p95: round(percentile(times, 95)), p99: round(percentile(times, 99)) };
  }
  results.decisions = { samples: settings.samples, byKind };
  log(`decisions: ${JSON.stringify(results.decisions)}`);
}

await app.close();

// ------------------------------------------------------------------ report
const pass = (ok) => (ok ? 'Pass' : 'Fail');
const rows = [];
const cdpRows = [];
if (results.messages) {
  rows.push(
    ['Messages queued and handed to the provider per hour', `${results.messages.endToEndPerHour.toLocaleString('en-US')} (queued ${results.messages.queuedPerHour.toLocaleString('en-US')}/h, handed ${results.messages.handedPerHour.toLocaleString('en-US')}/h)`, `≥ ${TARGETS.messagesPerHour.toLocaleString('en-US')}`, pass(results.messages.endToEndPerHour >= TARGETS.messagesPerHour && results.messages.failed === 0), { code: 'messages', value: results.messages.endToEndPerHour, unit: 'per_hour', target: TARGETS.messagesPerHour }],
    ['Profile lookup p95', `${results.profile.p95} ms (without cache ${results.profile.coldP95} ms)`, `≤ ${TARGETS.profileP95Ms} ms`, pass(results.profile.p95 !== null && results.profile.p95 <= TARGETS.profileP95Ms), { code: 'profile', value: results.profile.p95, unit: 'ms', target: TARGETS.profileP95Ms }],
    ['Event-to-action p95', `${results.eventToAction.p95} ms (${results.eventToAction.delivered} of ${results.eventToAction.events} delivered)`, `≤ ${TARGETS.eventToActionP95Ms} ms`, pass(results.eventToAction.delivered === results.eventToAction.events && results.eventToAction.p95 <= TARGETS.eventToActionP95Ms), { code: 'event_to_action', value: results.eventToAction.p95, unit: 'ms', target: TARGETS.eventToActionP95Ms }],
    ['Decision p95 (Compliance guard send check)', `${results.decision.p95} ms`, `≤ ${TARGETS.decisionP95Ms} ms`, pass(results.decision.p95 !== null && results.decision.p95 <= TARGETS.decisionP95Ms), { code: 'decision', value: results.decision.p95, unit: 'ms', target: TARGETS.decisionP95Ms }],
  );
}
if (results.cdpLookup) {
  const lookup = results.cdpLookup;
  const realtime = results.cdpRealtime;
  const batch = results.cdpBatch;
  cdpRows.push(
    ['CDP lookup by identifier p95 (first read, no cache)', `${lookup.p95} ms on ${lookup.profiles.toLocaleString('en-US')} profiles (cached ${lookup.cachedP95} ms; ${lookup.misses} not found)`, `≤ ${TARGETS.cdpLookupP95Ms} ms`, pass(lookup.p95 !== null && lookup.p95 <= TARGETS.cdpLookupP95Ms && lookup.misses === 0), { code: 'cdp_lookup', value: lookup.p95, unit: 'ms', target: TARGETS.cdpLookupP95Ms, size: lookup.profiles }],
    ['Real-time segment: event to membership p95', `${realtime.p95} ms at ${realtime.rate} events/s (${realtime.joined} of ${realtime.events} joined)`, `≤ ${TARGETS.cdpRealtimeP95Ms} ms at 50/s`, pass(realtime.joined === realtime.events && realtime.p95 !== null && realtime.p95 <= TARGETS.cdpRealtimeP95Ms && realtime.rate >= 45), { code: 'cdp_realtime', value: realtime.p95, unit: 'ms', target: TARGETS.cdpRealtimeP95Ms, size: realtime.events }],
    ['Batch Events API: 1 million events', `${batch.minutesForMillion} min (measured ${batch.events.toLocaleString('en-US')} events in ${batch.seconds} s, ${batch.perSecond.toLocaleString('en-US')}/s, ${batch.senders} senders)`, `≤ ${TARGETS.cdpMillionMinutes} min`, pass(batch.refused === 0 && batch.minutesForMillion <= TARGETS.cdpMillionMinutes), { code: 'cdp_batch', value: batch.minutesForMillion, unit: 'min', target: TARGETS.cdpMillionMinutes, size: batch.events }],
  );
}
rows.push(...cdpRows);
const channelRows = [];
if (results.channels) {
  const run = results.channels;
  const wrong = run.overCap + run.duplicates + run.handedTwice + Math.abs(run.allowedInLedger - run.handed);
  channelRows.push(
    ['Messages through the Send Governor, the Compliance guard and the practice providers per hour (email, WhatsApp, SMS, push, RCS)', `${run.perHour.toLocaleString('en-US')} (${run.handed.toLocaleString('en-US')} of ${run.total.toLocaleString('en-US')} allowed and handed over: ${run.handedPerHour.toLocaleString('en-US')}/h)`, `≥ ${TARGETS.channelsPerHour.toLocaleString('en-US')}`, pass(run.perHour >= TARGETS.channelsPerHour), { code: 'channels_messages', value: run.perHour, unit: 'per_hour', target: TARGETS.channelsPerHour, size: run.total }],
    ['Send Governor decision p95 (one batch of 100 people)', `${run.governorP95} ms (p50 ${run.governorP50} ms; ${run.governorCalls.toLocaleString('en-US')} decisions; the whole guard batch p95 ${run.batchP95} ms)`, `≤ ${TARGETS.governorP95Ms} ms`, pass(run.governorP95 !== null && run.governorP95 <= TARGETS.governorP95Ms), { code: 'governor_decision', value: run.governorP95, unit: 'ms', target: TARGETS.governorP95Ms, size: run.governorCalls }],
    ['Correctness: people over the cap, duplicates sent, messages handed twice or not matching the ledger', `${wrong} (over the cap ${run.overCap}, duplicates ${run.duplicates}, handed twice ${run.handedTwice}, ledger ${run.allowedInLedger.toLocaleString('en-US')} vs handed ${run.handed.toLocaleString('en-US')})`, '= 0', pass(wrong === 0), { code: 'governor_correct', value: wrong, unit: 'count', target: 0, size: run.total }],
  );
}
rows.push(...channelRows);
const decisionRows = [];
if (results.decisions) {
  for (const [kind, value] of Object.entries(results.decisions.byKind)) {
    decisionRows.push([`Personalisation decision p95: ${kind}`, `${value.p95} ms (p50 ${value.p50} ms, p99 ${value.p99} ms)`, `< ${TARGETS.decisionP95Ms} ms`, pass(value.p95 !== null && value.p95 < TARGETS.decisionP95Ms), { code: `personal_${kind}`, value: value.p95, unit: 'ms', target: TARGETS.decisionP95Ms, size: results.decisions.samples }]);
  }
}
rows.push(...decisionRows);
const now = new Date();
const stamp = now.toISOString().replace(/[:.]/g, '-');
const report = `# Load test ${now.toISOString()}

| | |
| --- | --- |
| Machine | ${os.hostname()} · ${os.cpus()[0]?.model ?? 'CPU'} × ${os.cpus().length} · ${Math.round(os.totalmem() / 2 ** 30)} GB · ${os.platform()} ${os.release()} |
| Database | ${loadDb} on ${host} (generated data only) |
| Data | ${companies.length} companies × ${settings.people.toLocaleString('en-US')} people |
| Run | ${[wanted('core') && `core: ${settings.messages.toLocaleString('en-US')} messages, ${settings.workers} workers, ${settings.samples} lookups / decisions, ${settings.events} events`, wanted('cdp') && `CDP: ${settings.rtEvents} real-time events at ${settings.rtRate}/s, ${settings.cdpEvents.toLocaleString('en-US')} batch events`, wanted('channels') && `channels: ${settings.messages.toLocaleString('en-US')} messages over 5 channels, ${settings.workers} workers`, wanted('decisions') && `decisions: ${settings.samples} per kind`].filter(Boolean).join('; ')} |
| Cache | ${redis} |

| Measure | Result | Target | |
| --- | --- | --- | --- |
${rows.map((row) => `| ${row.slice(0, 4).join(' | ')} |`).join('\n')}

${results.messages ? `Messages: queued in batches of 1,000 into the job queue, then claimed by ${settings.workers} in-process workers (\`JobsService.runDue\`), each reading the person's consent (cached) and handing the message to a mock provider (in memory). ${results.messages.failed} not handed over.
Profile: \`ContactProfileService.summary\` (p50 ${results.profile.p50} ms; first read without cache p50 ${results.profile.coldP50} ms).
Event to action: \`EventLogService.publish\` → the delivery loop at its live 1-second interval → a subscriber (p50 ${results.eventToAction.p50} ms, max ${results.eventToAction.max} ms).
Decision: \`ComplianceGuardService.check\` for an email marketing send (p50 ${results.decision.p50} ms; outcomes ${JSON.stringify(results.decision.outcomes)}).
` : ''}${results.cdpLookup ? `CDP lookup: \`CdpLookupService.lookup\` by email, phone, user id and anonymous id in turn, the first read with the profile cache cleared (p50 ${results.cdpLookup.p50} ms; p95 by kind ${JSON.stringify(results.cdpLookup.p95ByKind)}).
Real-time: page views written to the timeline at ${settings.rtRate} a second for people with email consent; the subscriber \`segments.realtime\` at the live 1-second delivery interval; latency is the segment's own measure (event recorded → membership; p50 ${results.cdpRealtime.p50} ms, max ${results.cdpRealtime.max} ms).
Batch: \`CdpIngestService.ingest\` with 100 events a request, ${settings.workers} senders (two write keys each); nine in ten anonymous, one in ten a known app user (on the timeline). Kept ${results.cdpBatch.kept}, counted ${results.cdpBatch.counted}, refused ${results.cdpBatch.refused}, rate-limit waits ${results.cdpBatch.rateLimitWaits}.
` : ''}${results.channels ? `Channels: batches of ${results.channels.batch} people, one channel and one of seven campaigns (the message key) each, ${settings.workers} workers at once over ${companies.length} companies; every batch through \`ComplianceGuardService.checkMany\` at stage "send" (the Send Governor admits the allowed ones under per-person locks), then each allowed message handed to its channel's practice provider in memory (email JSON transport, mock WhatsApp and SMS, mock push, practice RCS agent); a message the provider did not take is released. Rules: ${JSON.stringify(results.channels.rules)}; decided as at noon in India. By channel: ${JSON.stringify(results.channels.byChannel)}. Outcomes: ${JSON.stringify(results.channels.outcomes)}.
` : ''}${results.decisions ? `Decisions (M26-07): \`PersonalSendService.valuesFor\` for one person at a time (their context read, the choice made and logged), per kind: a content block with a rule, an offer slot with two offers (the bandit), the recommendations (model fitted on generated purchases) and a discount ladder.
` : ''}
\`\`\`json
${JSON.stringify({ settings, results }, null, 2)}
\`\`\`
`;
const dir = join(ROOT, 'qa', 'load', 'reports');
mkdirSync(dir, { recursive: true });
const file = join(dir, `${stamp}.md`);
writeFileSync(file, report);
log(`report: ${file}`);
// M21-08: Platform admin › Background work shows the numbers of the last run (main database, not the load one).
try {
  const main = new pg.Client({ connectionString: adminBase });
  await main.connect();
  const machine = `${os.cpus()[0]?.model ?? 'CPU'} × ${os.cpus().length} · ${Math.round(os.totalmem() / 2 ** 30)} GB · ${os.platform()}`;
  const toRow = (row) => ({ ...row[4], pass: row[3] === 'Pass' });
  for (const [kind, list] of [['cdp', cdpRows], ['channels', channelRows], ['decisions', decisionRows], ['core', rows.filter((row) => !cdpRows.includes(row) && !channelRows.includes(row) && !decisionRows.includes(row))]]) {
    if (list.length) await main.query('INSERT INTO platform.speed_runs (kind, machine, settings, results) VALUES ($1, $2, $3::jsonb, $4::jsonb)', [kind, machine.slice(0, 300), JSON.stringify(settings), JSON.stringify(list.map(toRow))]);
  }
  await main.end();
  log('results saved for Platform admin › Background work › Speed tests');
} catch (error) {
  log(`results not saved for Platform admin (${error.message.split('\n')[0]}); run the migrations on the main database`);
}
for (const row of rows) log(`${row[3].padEnd(4)}  ${row[0]}: ${row[1]} (target ${row[2]})`);
if (!flag('keep')) {
  await admin.query(`DELETE FROM eventlog.cursors WHERE subscriber IN ('load.action', 'segments.realtime')`);
}
await admin.end();
process.exit(0);
