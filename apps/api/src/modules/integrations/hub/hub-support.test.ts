// M22-05: support tickets (Zendesk, Freshdesk, Intercom) on their local mocks; open tickets on the contact page.
import type { INestApplication } from '@nestjs/common';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DESERT_OWNER, LOTUS_ID, LOTUS_OWNER, LOTUS_VIEWER } from '../../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../../test/test-app.js';
import { connectOAuth, runOpenSync } from '../../../../test/hub-helpers.js';

describe('M22-05 support tickets', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let viewer: request.Agent;
  let desert: request.Agent;
  let firstContact: string;

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    desert = await signedIn(app, mailer, DESERT_OWNER);
    firstContact = (await asAdmin((db) => db.query(`SELECT id FROM contacts.contacts WHERE tenant_id = $1 AND status = 'active' AND email IS NOT NULL AND erased_at IS NULL ORDER BY seq LIMIT 1`, [LOTUS_ID]))).rows[0].id;
  }, 60_000);

  afterAll(async () => {
    await asAdmin((db) => db.query(`DELETE FROM platform.jobs WHERE type LIKE 'hub.%'`));
    await app?.close();
  });

  it('before a help desk is connected the contact page shows no ticket card', async () => {
    expect((await owner.get(`/v1/contacts/${firstContact}/tickets`).expect(200)).body).toEqual({ connected: false, items: [], solvedLast90Days: 0 });
  });

  it('Zendesk: tickets of known people only; opened once, solved once; open ones on the contact page', async () => {
    expect((await connectOAuth(owner, 'zendesk', { subdomain: 'lotusretail' })).status).toBe('connected');
    const run = await runOpenSync(app, LOTUS_ID, 'zendesk');
    expect(run.error).toBeNull();
    // Six tickets: the first two people are known; two others and a stranger are not (never made).
    expect(run.counts!.tickets).toMatchObject({ received: 6, recorded: 3, unmatched: 3 });
    const before = (await asAdmin((db) => db.query(`SELECT count(*)::int AS n FROM contacts.contacts WHERE tenant_id = $1 AND source = 'zendesk'`, [LOTUS_ID]))).rows[0].n;
    expect(before).toBe(0);
    const types = (await asAdmin((db) => db.query(`SELECT type, count(*)::int AS n FROM contacts.events WHERE tenant_id = $1 AND source = 'zendesk' GROUP BY type ORDER BY type`, [LOTUS_ID]))).rows;
    // The two known people are linked to Zendesk once each.
    expect(types).toEqual([
      { type: 'connector_linked', n: 2 },
      { type: 'ticket_opened', n: 3 },
      { type: 'ticket_solved', n: 1 },
    ]);
    const card = (await owner.get(`/v1/contacts/${firstContact}/tickets`).expect(200)).body;
    expect(card).toMatchObject({ connected: true, solvedLast90Days: 1 });
    expect(card.items).toEqual([expect.objectContaining({ provider: 'zendesk', providerName: 'Zendesk', subject: 'Where is my order?', status: 'open', priority: 'high' })]);
    // The viewer cannot open people's records, so not their tickets either; another company's person is not found.
    await viewer.get(`/v1/contacts/${firstContact}/tickets`).expect(403);
    await desert.get(`/v1/contacts/${firstContact}/tickets`).expect(404);
    await owner.get('/v1/contacts/not-a-uuid/tickets').expect(404);
  });

  it('a ticket solved later is recorded once; its webhook is read', async () => {
    const ticket = (await asAdmin((db) => db.query(`SELECT external_id FROM integrations.hub_mock_objects WHERE tenant_id = $1 AND provider = 'zendesk' AND data->>'subject' = 'Where is my order?'`, [LOTUS_ID]))).rows[0].external_id;
    await asAdmin((db) => db.query(`UPDATE integrations.hub_mock_objects SET data = data || '{"status": "solved"}', seq = nextval('integrations.hub_mock_objects_seq_seq') WHERE tenant_id = $1 AND provider = 'zendesk' AND external_id = $2`, [LOTUS_ID, ticket]));
    await owner.post('/v1/connectors/zendesk/sync').expect(200);
    expect((await runOpenSync(app, LOTUS_ID, 'zendesk')).counts!.tickets).toMatchObject({ received: 1, updated: 1 });
    expect((await owner.get(`/v1/contacts/${firstContact}/tickets`).expect(200)).body).toMatchObject({ items: [], solvedLast90Days: 2 });
    const activity = (await owner.post('/v1/connectors/zendesk/mock/activity').expect(200)).body;
    expect(activity.webhook.duplicate).toBe(false);
    expect((await owner.get('/v1/connectors/zendesk').expect(200)).body.webhookEvents[0]).toMatchObject({ topic: 'zen:event-type:ticket.created', status: 'processed', counts: { tickets: { recorded: 1 } } });
    expect((await owner.get(`/v1/contacts/${firstContact}/tickets`).expect(200)).body.items).toHaveLength(1);
  });

  it('Freshdesk (keys) and Intercom read their own shapes', async () => {
    expect((await owner.post('/v1/connectors/freshdesk/keys').send({ mode: 'mock', values: { domain: 'lotusretail.freshdesk.com', apiKey: 'fd_mock_key_0001' } }).expect(200)).body.status).toBe('connected');
    const fresh = await runOpenSync(app, LOTUS_ID, 'freshdesk');
    expect(fresh.counts!.tickets).toMatchObject({ received: 6, recorded: 3 });
    expect((await owner.post('/v1/connectors/freshdesk/mock/activity').expect(200)).body.webhook.duplicate).toBe(false);
    expect((await connectOAuth(owner, 'intercom')).status).toBe('connected');
    const intercom = await runOpenSync(app, LOTUS_ID, 'intercom');
    expect(intercom.counts!.tickets).toMatchObject({ received: 6, recorded: 3 });
    expect((await owner.post('/v1/connectors/intercom/mock/activity').expect(200)).body.webhook.duplicate).toBe(false);
    expect((await owner.get('/v1/connectors/intercom').expect(200)).body.webhookEvents[0]).toMatchObject({ topic: 'ticket.created', status: 'processed' });
  });
});
