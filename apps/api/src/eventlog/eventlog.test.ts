// M19-03: the event log: published by existing actions, delivered at least once and in order per
// company, a failing subscriber retries without holding up the others, erasure and retention.
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Database } from '../database/database.js';
import { asAdmin, createTestApp } from '../../test/test-app.js';
import { DESERT_BLOOM_ID, LOTUS_ID } from '../../test/sample-data.js';
import { ContactEventsService } from '../modules/contacts/contact-events.service.js';
import { EventLogService, type LoggedEvent, registerSubscriber } from './eventlog.service.js';

const received: { sub: string; event: LoggedEvent }[] = [];
let failing = 0;

registerSubscriber({ name: 'test.good', handle: async (event) => void received.push({ sub: 'test.good', event }) });
registerSubscriber({
  name: 'test.flaky',
  handle: async (event) => {
    if (failing > 0) {
      failing -= 1;
      throw new Error('subscriber down\nstack');
    }
    received.push({ sub: 'test.flaky', event });
  },
});

describe('event log and subscribers (M19-03)', () => {
  let app: INestApplication;
  let log: EventLogService;
  let database: Database;

  /** Puts a subscriber's place at the end of a company's log (later events only). */
  const startNow = (tenant: string, subscriber: string) =>
    asAdmin((db) =>
      db.query(
        `INSERT INTO eventlog.cursors (tenant_id, subscriber, last_tx, last_seq)
         SELECT $1, $2, coalesce(max(tx), '0'::xid8), coalesce(max(seq), 0) FROM eventlog.events WHERE tenant_id = $1
         ON CONFLICT (tenant_id, subscriber) DO UPDATE SET last_tx = EXCLUDED.last_tx, last_seq = EXCLUDED.last_seq, failures = 0, retry_at = NULL, last_error = NULL`,
        [tenant, subscriber],
      ),
    );

  const newContact = (tenant: string) =>
    asAdmin(async (db) => (await db.query<{ id: string }>(`INSERT INTO contacts.contacts (tenant_id, display_name, email, brand_ids) VALUES ($1, 'Log Test', $2, (SELECT coalesce(array_agg(id), '{}') FROM tenant.brands WHERE tenant_id = $1)) RETURNING id`, [tenant, `log-${randomUUID().slice(0, 8)}@example.test`])).rows[0]!.id);

  beforeAll(async () => {
    app = await createTestApp();
    log = app.get(EventLogService);
    database = app.get(Database);
  });
  afterAll(async () => {
    await asAdmin((db) => db.query(`DELETE FROM eventlog.cursors WHERE subscriber LIKE 'test.%'`));
    await app.close();
  });
  beforeEach(async () => {
    received.length = 0;
    failing = 0;
    // Every company in the log, not only the sample ones: other test files leave companies of their
    // own with events, and the test subscribers must not start from their history.
    const others = (await asAdmin((db) => db.query<{ tenant_id: string }>('SELECT DISTINCT tenant_id FROM eventlog.events'))).rows.map((row) => row.tenant_id);
    for (const tenant of new Set([LOTUS_ID, DESERT_BLOOM_ID, ...others])) for (const sub of ['test.good', 'test.flaky']) await startNow(tenant, sub);
  });

  it('existing actions publish: a timeline event, a contact change (field names only), with the consent context', async () => {
    const contact = await newContact(LOTUS_ID);
    await asAdmin((db) => db.query(`INSERT INTO contacts.consent_records (tenant_id, contact_id, purpose, status, source, occurred_at) VALUES ($1, $2, 'email', 'given', 'form', now())`, [LOTUS_ID, contact]));
    await app.get(ContactEventsService).recordIn(LOTUS_ID, { contactId: contact, type: 'form_submitted', summary: { form: 'Newsletter' }, source: 'form' });
    await database.inTenant(LOTUS_ID, (client) => client.query(`UPDATE contacts.contacts SET city = 'Pune' WHERE id = $1`, [contact]));
    // Other test files write events at the same time: deliver until this contact's two have arrived.
    let mine: (typeof received)[number]['event'][] = [];
    for (let round = 0; round < 40 && mine.length < 2; round += 1) {
      await log.deliver(['test.good']);
      mine = received.filter((item) => item.event.contactId === contact).map((item) => item.event);
      if (mine.length < 2) await new Promise((resolve) => setTimeout(resolve, 50));
    }
    expect(mine.map((event) => event.name)).toEqual(['form.submitted', 'contact.changed']);
    expect(mine[0]).toMatchObject({ tenantId: LOTUS_ID, source: 'form', consent: { email: 'given' }, properties: { type: 'form_submitted', summary: { form: 'Newsletter' } } });
    expect(mine[1]!.properties).toEqual({ fields: ['city'] });
    expect(JSON.stringify(mine[1])).not.toContain('Pune');
  });

  it('publish() from the API; delivered in order per company and only to that company', async () => {
    await database.inTenant(LOTUS_ID, async (client) => {
      for (let n = 1; n <= 5; n++) await log.publish(client, LOTUS_ID, { name: 'test.step', properties: { n }, source: 'test' });
    });
    await database.inTenant(DESERT_BLOOM_ID, (client) => log.publish(client, DESERT_BLOOM_ID, { name: 'test.step', properties: { n: 99 }, source: 'test' }));
    await log.deliver(['test.good']);
    const lotus = received.filter((item) => item.event.tenantId === LOTUS_ID && item.event.name === 'test.step').map((item) => item.event.properties.n);
    const desert = received.filter((item) => item.event.tenantId === DESERT_BLOOM_ID && item.event.name === 'test.step').map((item) => item.event.properties.n);
    expect(lotus).toEqual([1, 2, 3, 4, 5]);
    expect(desert).toEqual([99]);
    // Delivered once: a second round has nothing new.
    received.length = 0;
    await log.deliver(['test.good']);
    expect(received.filter((item) => item.event.name === 'test.step')).toEqual([]);
  });

  it('an event written by a transaction still open is not skipped when it commits after later ones', async () => {
    const slow = await database.pool.connect();
    try {
      await slow.query('BEGIN');
      await slow.query(`SELECT set_config('app.tenant_id', $1, true)`, [LOTUS_ID]);
      await log.publish(slow, LOTUS_ID, { name: 'test.late', properties: { n: 1 }, source: 'test' });
      await database.inTenant(LOTUS_ID, (client) => log.publish(client, LOTUS_ID, { name: 'test.late', properties: { n: 2 }, source: 'test' }));
      await log.deliver(['test.good']);
      expect(received.filter((item) => item.event.name === 'test.late')).toEqual([]);
      await slow.query('COMMIT');
    } finally {
      slow.release();
    }
    await log.deliver(['test.good']);
    expect(received.filter((item) => item.event.name === 'test.late').map((item) => item.event.properties.n)).toEqual([1, 2]);
  });

  it('a failing subscriber waits and gets the same event again; the others carry on', async () => {
    await database.inTenant(LOTUS_ID, async (client) => {
      for (let n = 1; n <= 3; n++) await log.publish(client, LOTUS_ID, { name: 'test.flaky', properties: { n }, source: 'test' });
    });
    failing = 1;
    // Parallel test files keep transactions open: wait until the three events are deliverable (M20 fix: no flake).
    for (let round = 0; round < 100 && received.filter((item) => item.sub === 'test.good' && item.event.name === 'test.flaky').length < 3; round += 1) {
      await log.deliver(['test.good']);
      if (received.filter((item) => item.sub === 'test.good' && item.event.name === 'test.flaky').length < 3) await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const now = new Date();
    await log.deliver(['test.good', 'test.flaky'], now);
    expect(received.filter((item) => item.sub === 'test.good' && item.event.name === 'test.flaky')).toHaveLength(3);
    expect(received.filter((item) => item.sub === 'test.flaky')).toHaveLength(0);
    const [cursor] = (await asAdmin((db) => db.query(`SELECT failures, last_error, retry_at FROM eventlog.cursors WHERE tenant_id = $1 AND subscriber = 'test.flaky'`, [LOTUS_ID]))).rows;
    expect(cursor).toMatchObject({ failures: 1, last_error: 'subscriber down' });
    // Not before its retry time; then the same events, in order.
    await log.deliver(['test.flaky'], new Date(now.getTime() + 5_000));
    expect(received.filter((item) => item.sub === 'test.flaky')).toHaveLength(0);
    await log.deliver(['test.flaky'], new Date(now.getTime() + 31_000));
    expect(received.filter((item) => item.sub === 'test.flaky').map((item) => item.event.properties.n)).toEqual([1, 2, 3]);
  });

  it('erasure blanks the personal fields of the person’s events; the log refuses other changes', async () => {
    const contact = await newContact(LOTUS_ID);
    await database.inTenant(LOTUS_ID, (client) => log.publish(client, LOTUS_ID, { name: 'test.erase', contactId: contact, properties: { email: 'x@example.test' }, source: 'test' }));
    await database.inTenant(LOTUS_ID, (client) => log.erase(client, contact));
    const rows = (await asAdmin((db) => db.query(`SELECT name, properties, consent FROM eventlog.events WHERE contact_id = $1`, [contact]))).rows;
    expect(rows).toEqual([{ name: 'test.erase', properties: { erased: true }, consent: {} }]);
    await expect(asAdmin((db) => db.query(`UPDATE eventlog.events SET name = 'test.other' WHERE contact_id = $1`, [contact]))).rejects.toThrow(/append-only/);
  });

  it('retention removes events older than the country pack allows', async () => {
    const old = await database.inTenant(LOTUS_ID, (client) => log.publish(client, LOTUS_ID, { name: 'test.old', source: 'test' }));
    await asAdmin((db) => db.query(`ALTER TABLE eventlog.events DISABLE TRIGGER events_only_erase`));
    try {
      await asAdmin((db) => db.query(`UPDATE eventlog.events SET recorded_at = now() - interval '5000 days' WHERE seq = $1`, [old]));
    } finally {
      await asAdmin((db) => db.query(`ALTER TABLE eventlog.events ENABLE TRIGGER events_only_erase`));
    }
    expect(await log.purgeOld()).toBeGreaterThanOrEqual(1);
    expect((await asAdmin((db) => db.query('SELECT 1 FROM eventlog.events WHERE seq = $1', [old]))).rowCount).toBe(0);
  });

  it('the app role cannot read another company’s events', async () => {
    await database.inTenant(DESERT_BLOOM_ID, (client) => log.publish(client, DESERT_BLOOM_ID, { name: 'test.private', source: 'test' }));
    const seen = await database.inTenant(LOTUS_ID, (client) => client.query(`SELECT 1 FROM eventlog.events WHERE name = 'test.private'`));
    expect(seen.rowCount).toBe(0);
  });
  it('journeys read timeline events through their subscription ("journeys")', async () => {
    await startNow(LOTUS_ID, 'journeys');
    const contact = await newContact(LOTUS_ID);
    const eventId = await app.get(ContactEventsService).recordIn(LOTUS_ID, { contactId: contact, type: 'form_submitted', summary: {}, source: 'form' });
    // Without the trigger's copy, the subscription alone brings the event to the journeys.
    await asAdmin((db) => db.query(`DELETE FROM journeys.events WHERE source = 'contact_event' AND source_id = $1`, [eventId]));
    await log.deliverCompany(LOTUS_ID, 'journeys');
    const rows = (await asAdmin((db) => db.query(`SELECT type, contact_id FROM journeys.events WHERE source = 'contact_event' AND source_id = $1`, [eventId]))).rows;
    expect(rows).toEqual([{ type: 'form_submitted', contact_id: contact }]);
    await asAdmin((db) => db.query(`DELETE FROM journeys.events WHERE contact_id = $1`, [contact]));
  });

  it('lead scoring scores a person from their events ("leads.scoring")', async () => {
    await startNow(LOTUS_ID, 'leads.scoring');
    const contact = await newContact(LOTUS_ID);
    // Written straight to the timeline (no lead intake): only the subscription can score it.
    await asAdmin((db) => db.query(`INSERT INTO contacts.events (tenant_id, contact_id, type, summary, source) VALUES ($1, $2, 'form_submitted', '{}', 'form')`, [LOTUS_ID, contact]));
    expect((await asAdmin((db) => db.query('SELECT 1 FROM scoring.scores WHERE contact_id = $1', [contact]))).rowCount).toBe(0);
    await log.deliverCompany(LOTUS_ID, 'leads.scoring');
    expect((await asAdmin((db) => db.query('SELECT 1 FROM scoring.scores WHERE contact_id = $1', [contact]))).rowCount).toBeGreaterThan(0);
    await asAdmin((db) => db.query(`DELETE FROM journeys.events WHERE contact_id = $1`, [contact]));
  });

  it('fix 10: platform admins see how long the oldest open write transaction has been running (delivery waits for it)', async () => {
    const pg = (await import('pg')).default;
    const holder = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await holder.connect();
    try {
      await holder.query('BEGIN');
      await holder.query('SELECT pg_current_xact_id()');
      await new Promise((resolve) => setTimeout(resolve, 1_200));
      expect(await log.oldestOpenTransactionSeconds()).toBeGreaterThanOrEqual(1);
    } finally {
      await holder.query('ROLLBACK').catch(() => undefined);
      await holder.end();
    }
  });
});

