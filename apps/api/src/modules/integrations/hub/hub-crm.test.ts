// M22-02: CRM connectors (Salesforce, HubSpot, Zoho CRM) on their local mocks, and WHIN-CRM live
// against a stand-in on this machine.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Database } from '../../../database/database.js';
import { addTombstones } from '../../contacts/tombstones.js';
import { DESERT_BLOOM_ID, DESERT_OWNER, LOTUS_ID, LOTUS_OWNER } from '../../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../../test/test-app.js';
import { connectOAuth, runOpenSync } from '../../../../test/hub-helpers.js';

describe('M22-02 CRM connectors', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let desert: request.Agent;
  let fake: Server;
  let fakeUrl: string;
  const served: string[] = [];
  /** What the WHIN-CRM stand-in holds. */
  const crm = {
    contacts: [
      { id: 'crm_c_1', marketingContactId: '', firstName: 'Rumi', lastName: 'Lobo', email: 'rumi.lobo@example.test', phone: '+971501112233', companyId: null, country: 'AE', ownerName: 'Hassan Ali', updatedAt: '2026-12-01T08:00:00.000Z' },
    ],
    companies: [{ id: 'crm_co_1', marketingCompanyId: '', name: 'Gulf Interiors', domain: 'gulfinteriors.example.test', country: 'AE', industry: null, updatedAt: '2026-12-01T08:00:00.000Z' }],
  };

  beforeAll(async () => {
    // A stand-in for WHIN-CRM on this machine only (never the real app).
    fake = createServer((req, res) => {
      served.push(String(req.url));
      if (req.url === '/health') return void res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ status: 'ok', version: '2.0.0' }));
      if (req.headers.authorization !== 'Bearer crm-live-key-1234') return void res.writeHead(401).end('{}');
      const url = new URL(String(req.url), 'http://x');
      const cursor = url.searchParams.get('cursor');
      const list = url.pathname === '/v1/contacts' ? crm.contacts : url.pathname === '/v1/companies' ? crm.companies : url.pathname === '/v1/deal-stage-changes' ? [] : null;
      if (!list) return void res.writeHead(404).end('{}');
      // Page by cursor: "done" after the first page.
      const data = cursor === 'done' ? [] : list;
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ data, page: { nextCursor: data.length ? 'done' : null, limit: 100 } }));
    });
    await new Promise<void>((resolve) => fake.listen(0, '127.0.0.1', resolve));
    const port = (fake.address() as AddressInfo).port;
    fakeUrl = `http://127.0.0.1:${port}`;
    process.env.INTEGRATIONS_ALLOW_PRIVATE_HOSTS = `127.0.0.1:${port},localhost:${port}`;
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    desert = await signedIn(app, mailer, DESERT_OWNER);
  }, 60_000);

  afterAll(async () => {
    await asAdmin((db) => db.query(`DELETE FROM platform.jobs WHERE type LIKE 'hub.%'`));
    // The WHIN-CRM link made here goes, so the M00-10 tests start with no link whatever the order.
    await asAdmin(async (db) => {
      await db.query(`DELETE FROM integrations.inbox_events WHERE connection_id IN (SELECT id FROM integrations.connections WHERE tenant_id = $1 AND system = 'crm')`, [LOTUS_ID]);
      await db.query(`DELETE FROM integrations.connections WHERE tenant_id = $1 AND system = 'crm'`, [LOTUS_ID]);
    });
    await app?.close();
    await new Promise((resolve) => fake.close(resolve));
  });

  it('Salesforce: people, accounts with a work domain, deal stages on the timeline, contacts sent back', async () => {
    expect((await connectOAuth(owner, 'salesforce')).status).toBe('connected');
    const first = await runOpenSync(app, LOTUS_ID, 'salesforce');
    expect(first.error).toBeNull();
    expect(first.counts!.contacts).toMatchObject({ received: 6 });
    expect(first.counts!.accounts!.received).toBeGreaterThan(0);
    expect((first.counts!.accounts!.created ?? 0) + (first.counts!.accounts!.matched ?? 0)).toBe(first.counts!.accounts!.received);
    expect(first.counts!.opportunity_stages).toMatchObject({ received: 3, recorded: 3 });
    expect(first.counts!.contacts_out!.sent).toBeGreaterThan(0);

    const accounts = (await asAdmin((db) => db.query(`SELECT count(*)::int AS n FROM cdp.accounts WHERE tenant_id = $1 AND domain LIKE '%.example.test' AND created_by_name = 'Salesforce'`, [LOTUS_ID]))).rows[0].n;
    expect(accounts).toBe(first.counts!.accounts!.created ?? 0);
    const stages = (await asAdmin((db) => db.query(`SELECT summary, amount FROM contacts.events WHERE tenant_id = $1 AND type = 'deal_stage_changed' AND source = 'salesforce' ORDER BY occurred_at`, [LOTUS_ID]))).rows;
    expect(stages).toHaveLength(3);
    expect(stages[0].summary).toMatchObject({ via: 'Salesforce', stage: 'qualification', from: null });
    expect(Number(stages[0].amount)).toBe(25000);

    // What went to the CRM: the mapped fields read the other way, and never consent.
    const held = (await asAdmin((db) => db.query(`SELECT external_id, data FROM integrations.hub_mock_objects WHERE tenant_id = $1 AND provider = 'salesforce' AND object = 'contacts' ORDER BY seq`, [LOTUS_ID]))).rows;
    const own = held.filter((row) => row.external_id.startsWith('whin_'));
    expect(own.length).toBeGreaterThan(0);
    expect(own.length).toBeLessThanOrEqual(first.counts!.contacts_out!.sent!);
    expect(own[0].data).toHaveProperty('whinMktId');
    expect(Object.keys(own[0].data)).toEqual(expect.arrayContaining(['LastName']));
    expect(JSON.stringify(held)).not.toMatch(/consent|opt_?in/i);
    // A person the CRM already knows keeps its CRM id (no second record for them).
    const fromCrm = (await asAdmin((db) => db.query(`SELECT id FROM contacts.contacts WHERE tenant_id = $1 AND source = 'salesforce'`, [LOTUS_ID]))).rows.map((row) => row.id);
    expect(fromCrm.length).toBeGreaterThan(0);
    expect(own.filter((row) => fromCrm.includes(row.data.whinMktId))).toHaveLength(0);

    // Runs send at most 200 people each: later runs send the rest, then nothing that did not
    // change, and record no stage twice.
    let second = first;
    for (let round = 0; round < 30; round++) {
      await owner.post('/v1/connectors/salesforce/sync').expect(200);
      second = await runOpenSync(app, LOTUS_ID, 'salesforce');
      expect(second.error).toBeNull();
      if (second.counts!.contacts_out!.sent === 0) break;
    }
    expect(second.counts!.contacts_out).toEqual({ sent: 0 });
    expect(second.counts!.opportunity_stages).toEqual({ received: 0 });
  });

  it('a stage change is recorded once; an unchanged one is not', async () => {
    const deal = (await asAdmin((db) => db.query(`SELECT external_id, data FROM integrations.hub_mock_objects WHERE tenant_id = $1 AND provider = 'salesforce' AND object = 'opportunity_stages' ORDER BY seq LIMIT 1`, [LOTUS_ID]))).rows[0];
    await asAdmin((db) => db.query(`UPDATE integrations.hub_mock_objects SET data = data || '{"stage": "closed_won"}', seq = nextval('integrations.hub_mock_objects_seq_seq') WHERE tenant_id = $1 AND provider = 'salesforce' AND object = 'opportunity_stages' AND external_id = $2`, [LOTUS_ID, deal.external_id]));
    await owner.post('/v1/connectors/salesforce/sync').expect(200);
    const run = await runOpenSync(app, LOTUS_ID, 'salesforce');
    expect(run.counts!.opportunity_stages).toMatchObject({ received: 1, recorded: 1 });
    const last = (await asAdmin((db) => db.query(`SELECT summary FROM contacts.events WHERE tenant_id = $1 AND type = 'deal_stage_changed' AND source = 'salesforce' ORDER BY seq DESC LIMIT 1`, [LOTUS_ID]))).rows[0];
    expect(last.summary).toMatchObject({ stage: 'closed_won', from: 'qualification' });
    // The same stage again: nothing new on the timeline.
    await asAdmin((db) => db.query(`UPDATE integrations.hub_mock_objects SET seq = nextval('integrations.hub_mock_objects_seq_seq') WHERE tenant_id = $1 AND provider = 'salesforce' AND object = 'opportunity_stages' AND external_id = $2`, [LOTUS_ID, deal.external_id]));
    await owner.post('/v1/connectors/salesforce/sync').expect(200);
    expect((await runOpenSync(app, LOTUS_ID, 'salesforce')).counts!.opportunity_stages).toMatchObject({ received: 1, recorded: 0 });
  });

  it('Zoho CRM: an erased person is never brought back; its signed webhook is read', async () => {
    // Desert Bloom erased someone whose email Zoho still holds.
    const seeded = await connectOAuth(desert, 'zoho_crm');
    expect(seeded.status).toBe('connected');
    const email = (await asAdmin((db) => db.query(`SELECT data->>'Email' AS email FROM integrations.hub_mock_objects WHERE tenant_id = $1 AND provider = 'zoho_crm' AND object = 'contacts' AND data->>'Email' LIKE '%@example.test' ORDER BY seq LIMIT 1`, [DESERT_BLOOM_ID]))).rows[0].email;
    await app.get(Database).inTenant(DESERT_BLOOM_ID, async (client) => {
      const contact = (await client.query<{ id: string }>(`SELECT id FROM contacts.contacts ORDER BY created_at LIMIT 1`)).rows[0]!;
      await addTombstones(client, contact.id, [{ kind: 'email', value: email }]);
    });
    const run = await runOpenSync(app, DESERT_BLOOM_ID, 'zoho_crm');
    expect(run.error).toBeNull();
    expect(run.counts!.contacts!.erased).toBe(1);
    const back = (await asAdmin((db) => db.query(`SELECT count(*)::int AS n FROM contacts.contacts WHERE tenant_id = $1 AND email = $2`, [DESERT_BLOOM_ID, email]))).rows[0].n;
    expect(back).toBe(0);

    const activity = (await desert.post('/v1/connectors/zoho_crm/mock/activity').expect(200)).body;
    expect(activity).toMatchObject({ records: 1, webhook: { duplicate: false } });
    const event = (await desert.get('/v1/connectors/zoho_crm').expect(200)).body.webhookEvents[0];
    expect(event).toMatchObject({ topic: 'contact.created', status: 'processed', counts: { contacts: { created: 1 } } });
  });

  it('WHIN-CRM live: "Sync now" reads contacts and companies from the CRM (a stand-in here)', async () => {
    await owner.put('/v1/integrations/crm').send({ mode: 'live', baseUrl: fakeUrl, apiKey: 'crm-live-key-1234' }).expect(200);
    const sync = (await owner.post('/v1/integrations/crm/sync').expect(200)).body;
    expect(sync).toMatchObject({ ok: true, reason: 'connected' });
    expect(sync.counts).toMatchObject({ contacts: 1, companies: 1 });
    expect(served.some((url) => url.startsWith('/v1/contacts?limit=100'))).toBe(true);
    const made = (await asAdmin((db) => db.query(`SELECT crm_id FROM contacts.contacts WHERE tenant_id = $1 AND email = 'rumi.lobo@example.test'`, [LOTUS_ID]))).rows[0];
    expect(made.crm_id).toBe('crm_c_1');
    // A refused key fails the sync with the coarse reason.
    await owner.put('/v1/integrations/crm').send({ mode: 'live', baseUrl: fakeUrl, apiKey: 'crm-wrong-key-0000' }).expect(200);
    expect((await owner.post('/v1/integrations/crm/sync').expect(200)).body).toMatchObject({ ok: false, reason: 'credential_rejected' });
    await owner.put('/v1/integrations/crm').send({ mode: 'mock', apiKey: 'crm-live-key-1234' }).expect(200);
  });
});
