// M21-08: small guards of the CDP speed targets (the full measurements are `pnpm load:test`, qa/load):
// lookup by any identifier, real-time refresh at 50 events a second, and the batch Events API; and
// GET /v1/identity/lookup (permissions, one identifier, brand scope).
import { randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DESERT_OWNER, LOTUS_MARKETER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { EventLogService } from '../../eventlog/eventlog.service.js';
import { ContactsService } from '../contacts/contacts.service.js';
import { SegmentsService } from '../segments/segments.service.js';
import { hashWriteKey } from './cdp-rules.js';
import { CdpIngestService } from './ingest.service.js';
import { CdpLookupService } from './lookup.service.js';

const PEOPLE = 2_000;
const percentile = (values: number[], p: number) => [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.ceil((p / 100) * values.length) - 1)]!;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('CDP speed guards (M21-08)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  const company = randomUUID();
  const tag = company.slice(0, 8);
  let people: { id: string; email: string; phone: string; seq: string }[] = [];

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    // A company of its own with generated people only (example.invalid, fake +91 99 numbers); half gave email consent.
    await asAdmin(async (admin) => {
      await admin.query(
        `INSERT INTO tenant.companies (id, tenant_id, legal_name, display_name, country, currency, time_zone, fiscal_year_start_month, number_format) VALUES ($1, $1, $2, $2, 'IN', 'INR', 'Asia/Kolkata', 4, 'lakh')`,
        [company, `Speed Guard ${tag}`],
      );
      const brand = (await admin.query(`INSERT INTO tenant.brands (tenant_id, name) VALUES ($1, $2) RETURNING id`, [company, `Speed Guard ${tag} Brand`])).rows[0].id as string;
      await admin.query(
        `INSERT INTO contacts.contacts (tenant_id, display_name, email, phone, country, language, brand_ids, source)
         SELECT $1::uuid, 'Guard ' || g, 'guard' || g || '-' || $2 || '@example.invalid', '+9199' || lpad((g + 50000000)::text, 8, '0'), 'IN', 'en', ARRAY[$4::uuid], 'import' FROM generate_series(1, $3::int) g`,
        [company, tag, PEOPLE, brand],
      );
      await admin.query(
        `INSERT INTO contacts.consent_records (tenant_id, contact_id, purpose, status, source, occurred_at)
         SELECT tenant_id, id, 'email', 'given', 'import', now() - interval '1 day' FROM contacts.contacts WHERE tenant_id = $1 AND seq % 2 = 0`,
        [company],
      );
      people = (await admin.query('SELECT id, email, phone, seq::text FROM contacts.contacts WHERE tenant_id = $1 ORDER BY seq', [company])).rows;
      const ingest = app.get(CdpIngestService);
      await admin.query(
        `INSERT INTO cdp.identifiers (tenant_id, kind, value, contact_id, linked_via) SELECT $1, k.kind, k.value, k.contact_id, 'load_test' FROM unnest($2::text[], $3::text[], $4::uuid[]) AS k(kind, value, contact_id)`,
        [company, people.flatMap(() => ['user_id', 'anonymous_id']), people.flatMap((row) => [`guard-user-${row.seq}`, ingest.hashAnonymous(company, `guard-anon-${row.seq}`)]), people.flatMap((row) => [row.id, row.id])],
      );
    });
  });

  afterAll(async () => {
    await app.get(ContactsService).idle();
    // Leave no queued segment work behind: a later test file's queue run would otherwise refresh these
    // 2,000 people in one long transaction and hold back that file's event-log delivery.
    await app.get(SegmentsService).processQueue();
    await app.close();
  });

  it('a lookup by email, phone, user id or anonymous id answers in well under 50 ms (p95, first read)', async () => {
    const lookups = app.get(CdpLookupService);
    const kinds = ['email', 'phone', 'userId', 'anonymousId'] as const;
    const times: number[] = [];
    for (let index = 0; index < 200; index += 1) {
      const row = people[(index * 37) % people.length]!;
      const kind = kinds[index % kinds.length]!;
      const value = kind === 'email' ? row.email : kind === 'phone' ? row.phone : kind === 'userId' ? `guard-user-${row.seq}` : `guard-anon-${row.seq}`;
      const started = performance.now();
      const found = await lookups.lookup(company, kind, value, 'IN');
      times.push(performance.now() - started);
      expect(found?.id, `${kind} ${value}`).toBe(row.id);
    }
    expect(percentile(times, 95)).toBeLessThan(50);
    expect(await lookups.lookup(company, 'email', 'nobody@example.invalid')).toBeNull();
  });

  it('real-time segment: 50 page views at 50 a second, each person a member within 5 s (p95)', async () => {
    const marker = `/guard-rt-${tag}`;
    const segmentId = await asAdmin(async (admin) => {
      const rules = { version: 1, root: { op: 'and', rules: [{ type: 'event', event: 'page_view', did: true, lastMinutes: 10, pathStartsWith: marker }] } };
      const id = (await admin.query(`INSERT INTO segments.segments (tenant_id, kind, name, rules, marketable_for, realtime, refreshed_at) VALUES ($1, 'segment', 'Guard real-time', $2::jsonb, '{email}', true, now()) RETURNING id`, [company, JSON.stringify(rules)])).rows[0].id as string;
      // The subscriber starts at the end of this company's log (the generated people are history).
      await admin.query(
        `INSERT INTO eventlog.cursors (tenant_id, subscriber, last_tx, last_seq) SELECT $1, 'segments.realtime', coalesce(max(tx), '0'::xid8), coalesce(max(seq), 0) FROM eventlog.events WHERE tenant_id = $1
         ON CONFLICT (tenant_id, subscriber) DO UPDATE SET last_tx = EXCLUDED.last_tx, last_seq = EXCLUDED.last_seq`,
        [company],
      );
      return id;
    });
    const consented = people.filter((row) => Number(row.seq) % 2 === 0).slice(0, 50);
    const eventLog = app.get(EventLogService);
    let delivering = true;
    const loop = (async () => {
      while (delivering) {
        await eventLog.deliver(['segments.realtime']);
        await wait(1000);
      }
    })();
    const started = performance.now();
    for (const [index, row] of consented.entries()) {
      await asAdmin((admin) => admin.query(`INSERT INTO contacts.events (tenant_id, contact_id, type, channel, summary, source) VALUES ($1, $2, 'page_view', 'web', $3::jsonb, 'site_script')`, [company, row.id, JSON.stringify({ page: `${marker}/${index}` })]));
      const due = started + (index + 1) * 20 - performance.now();
      if (due > 0) await wait(due);
    }
    const until = Date.now() + 15_000;
    let latencies: number[] = [];
    while (Date.now() < until) {
      latencies = await asAdmin(async (admin) => (await admin.query(`SELECT latency_ms FROM segments.realtime_moves WHERE segment_id = $1 AND kind = 'entered'`, [segmentId])).rows.map((row) => row.latency_ms as number));
      if (latencies.length >= consented.length) break;
      await wait(200);
    }
    delivering = false;
    await loop;
    expect(latencies).toHaveLength(consented.length);
    expect(percentile(latencies, 95)).toBeLessThan(5_000);
    expect(await app.get(SegmentsService).count(company, segmentId)).toBe(consented.length);
  }, 30_000);

  it('batch Events API: 2,000 events by 4 senders, every one kept or counted, fast enough for a million in 15 minutes on the target server', async () => {
    const keys = await asAdmin(async (admin) => {
      const out: string[] = [];
      for (let n = 0; n < 4; n += 1) {
        const key = `whcdp_${randomBytes(32).toString('base64url')}`;
        await admin.query(`INSERT INTO cdp.sources (tenant_id, name, platform, prefix, key_hash) VALUES ($1, $2, 'server', $3, $4)`, [company, `Guard batch ${n}`, key.slice(0, 10), hashWriteKey(key)]);
        out.push(key);
      }
      return out;
    });
    const ingest = app.get(CdpIngestService);
    let next = 0;
    let kept = 0;
    let counted = 0;
    let refused = 0;
    const started = performance.now();
    await Promise.all(
      keys.map(async (key) => {
        for (let batch = next++; batch < 20; batch = next++) {
          const events = Array.from({ length: 100 }, (_, offset) => {
            const i = batch * 100 + offset;
            const known = i % 10 === 0;
            return {
              type: i % 3 === 0 ? 'page' : 'track',
              ...(i % 3 === 0 ? {} : { event: 'Guard Event' }),
              messageId: `guard-${tag}-${i}`,
              ...(known ? { userId: `guard-user-${people[i % people.length]!.seq}` } : { anonymousId: `guard-visitor-${i % 500}` }),
              properties: { n: i },
              context: { page: { path: `/guard/${i % 20}` }, consent: { analytics: true, marketing: known } },
            };
          });
          const result = await ingest.ingest({ batch: events }, { authorization: `Bearer ${key}`, privacySignal: false });
          kept += result.kept;
          counted += result.counted + result.duplicates;
          refused += result.refused.length;
        }
      }),
    );
    const perSecond = 2_000 / ((performance.now() - started) / 1000);
    expect(refused).toBe(0);
    expect(kept + counted).toBe(2_000);
    // A guard against big slow-downs only: the 1,111 a second a million in 15 minutes needs is
    // measured on the target server size by `pnpm load:test` (qa/load/README.md).
    expect(perSecond).toBeGreaterThan(250);
  }, 60_000);
});

describe('GET /v1/identity/lookup (M21-08)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let marketer: request.Agent;
  let viewer: request.Agent;
  let desertOwner: request.Agent;

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    desertOwner = await signedIn(app, mailer, DESERT_OWNER);
  });

  afterAll(async () => {
    await app.get(ContactsService).idle();
    await app.close();
  });

  it('finds a person by exactly one identifier; viewers and other companies cannot', async () => {
    const tag = randomUUID().slice(0, 8);
    const email = `lookz.${tag}@example.in`;
    const created = (await owner.post('/v1/contacts').send({ firstName: 'Lookz', lastName: tag, email, phone: `98${String(Math.floor(10_000_000 + Math.random() * 89_999_999))}` }).expect(201)).body;
    const found = (await marketer.get(`/v1/identity/lookup?email=${encodeURIComponent(email.toUpperCase())}`).expect(200)).body;
    expect(found).toMatchObject({ contactId: created.id, profile: { id: created.id } });
    expect((await marketer.get(`/v1/identity/lookup?phone=${encodeURIComponent(created.phone)}`).expect(200)).body.contactId).toBe(created.id);
    await marketer.get('/v1/identity/lookup').expect(400);
    await marketer.get(`/v1/identity/lookup?email=${encodeURIComponent(email)}&phone=123`).expect(400);
    await marketer.get('/v1/identity/lookup?userId=nobody-here').expect(404);
    await viewer.get(`/v1/identity/lookup?email=${encodeURIComponent(email)}`).expect(403);
    await desertOwner.get(`/v1/identity/lookup?email=${encodeURIComponent(email)}`).expect(404);
  });
});
