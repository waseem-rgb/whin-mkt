// M22-06: Google Analytics 4 (conversions out, daily numbers in) and Segment (events into the CDP).
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LOTUS_ID, LOTUS_OWNER, LOTUS_VIEWER } from '../../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../../test/test-app.js';
import { connectOAuth, runOpenSync } from '../../../../test/hub-helpers.js';
import { HubService } from './hub.service.js';
import { signatureHeaders } from './signatures.js';

describe('M22-06 analytics connectors', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let viewer: request.Agent;

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
  }, 60_000);

  afterAll(async () => {
    await asAdmin((db) => db.query(`DELETE FROM platform.jobs WHERE type LIKE 'hub.%'`));
    await app?.close();
  });

  it('GA4: daily numbers in; conversions out only with analytics consent, under a pseudonymous id', async () => {
    expect((await connectOAuth(owner, 'ga4', { measurementId: 'G-LOTUS1234', propertyId: '345678901' })).status).toBe('connected');
    const first = await runOpenSync(app, LOTUS_ID, 'ga4');
    expect(first.error).toBeNull();
    expect(first.counts!.daily).toMatchObject({ received: 14, kept: 14 });
    // History is never sent: the first run only marks where to start.
    expect(first.counts!.conversions).toEqual({ sent: 0 });
    const daily = (await viewer.get('/v1/connectors/ga4/daily').expect(200)).body.items;
    expect(daily).toHaveLength(14);
    expect(daily[0]).toMatchObject({ date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), sessions: expect.any(Number), users: expect.any(Number) });

    // Two new purchases: one person said yes to website analytics, the other did not.
    const [yes, no] = (await asAdmin((db) => db.query(`SELECT id, email FROM contacts.contacts WHERE tenant_id = $1 AND status = 'active' AND email IS NOT NULL ORDER BY seq LIMIT 2 OFFSET 2`, [LOTUS_ID]))).rows;
    await asAdmin(async (db) => {
      await db.query(`INSERT INTO contacts.consent_records (tenant_id, contact_id, purpose, status, source, occurred_at) VALUES ($1, $2, 'site_analytics', 'given', 'cookie_banner', now())`, [LOTUS_ID, yes.id]);
      await db.query(`INSERT INTO contacts.consent_records (tenant_id, contact_id, purpose, status, source, occurred_at) VALUES ($1, $2, 'site_analytics', 'withdrawn', 'cookie_banner', now())`, [LOTUS_ID, no.id]);
      for (const id of [yes.id, no.id]) {
        await db.query(`INSERT INTO contacts.events (tenant_id, contact_id, type, occurred_at, summary, source, amount, currency) VALUES ($1, $2, 'purchase', now(), '{"orderNumber": "GA-1"}', 'api', 1200, 'INR')`, [LOTUS_ID, id]);
      }
    });
    await owner.post('/v1/connectors/ga4/sync').expect(200);
    const second = await runOpenSync(app, LOTUS_ID, 'ga4');
    expect(second.counts!.conversions).toMatchObject({ sent: 1, skipped: 1 });
    const sent = (await asAdmin((db) => db.query(`SELECT data FROM integrations.hub_mock_objects WHERE tenant_id = $1 AND provider = 'ga4' AND object = 'conversions'`, [LOTUS_ID]))).rows;
    expect(sent).toHaveLength(1);
    expect(sent[0].data.client_id).toMatch(/^\d{10}\.\d{10}$/);
    expect(sent[0].data.events).toEqual([{ name: 'purchase', params: { engagement_time_msec: 1, value: 1200, currency: 'INR', transaction_id: 'GA-1' } }]);
    const text = JSON.stringify(sent);
    expect(text).not.toContain(yes.email);
    expect(text).not.toContain(yes.id);
  });

  it('Segment: signed events go through the CDP rules under the connector source', async () => {
    const connected = (await owner.post('/v1/connectors/segment/keys').send({ mode: 'mock', values: {} }).expect(200)).body;
    expect(connected).toMatchObject({ status: 'connected', hasWebhookSecret: true });
    const activity = (await owner.post('/v1/connectors/segment/mock/activity').expect(200)).body;
    expect(activity.webhook.duplicate).toBe(false);
    const event = (await owner.get('/v1/connectors/segment').expect(200)).body.webhookEvents[0];
    expect(event.status).toBe('processed');
    expect(event.counts.segment).toMatchObject({ received: 2 });
    expect((event.counts.segment.kept ?? 0) + (event.counts.segment.counted ?? 0)).toBe(2);
    const source = (await asAdmin((db) => db.query(`SELECT s.name, s.platform FROM cdp.sources s JOIN integrations.hub_connections c ON c.cdp_source_id = s.id WHERE c.tenant_id = $1 AND c.provider = 'segment'`, [LOTUS_ID]))).rows[0];
    expect(source).toEqual({ name: 'Segment connector', platform: 'server' });

    // Through HTTP with Segment's own signature; a wrong one is refused; the same message once.
    const row = (await asAdmin((db) => db.query(`SELECT id, webhook_secret_encrypted FROM integrations.hub_connections WHERE tenant_id = $1 AND provider = 'segment'`, [LOTUS_ID]))).rows[0];
    const secret = app.get(HubService).box.open(row.webhook_secret_encrypted, `${LOTUS_ID}/hub:segment/webhook`);
    const body = JSON.stringify({ type: 'track', event: 'Brochure Downloaded', messageId: 'seg-msg-0001', anonymousId: 'anon-seg-1', timestamp: new Date().toISOString(), context: { consent: { categoryPreferences: { Analytics: false } } } });
    const path = `/v1/public/connector-webhooks/${row.id}`;
    const send = (headers: Record<string, string>) => {
      const call = request(app.getHttpServer()).post(path).set('content-type', 'application/json');
      for (const [name, value] of Object.entries(headers)) call.set(name, value);
      return call.send(body);
    };
    const signed = signatureHeaders('segment', secret, body, { method: 'POST', url: path });
    expect((await send(signed).expect(200)).body).toEqual({ received: true, duplicate: false });
    expect((await send(signed).expect(200)).body).toEqual({ received: true, duplicate: true });
    await send({ 'x-signature': '0'.repeat(40) }).expect(401);
    const last = (await owner.get('/v1/connectors/segment').expect(200)).body.webhookEvents[0];
    // Analytics refused in Segment: only counted, nothing kept about the browser.
    expect(last.counts.segment).toMatchObject({ received: 1, counted: 1 });
  });
});
