// M19-07: each company's data region; where AI, email and messaging providers process data; refusal
// outside the region unless the company allowed it; audited; listed in the platform admin portal.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DESERT_BLOOM_ID, DESERT_OWNER, LOTUS_ID, LOTUS_MARKETER, LOTUS_OWNER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import type { ConfigRow } from '../email/channels.service.js';
import { SendsService } from '../email/sends.service.js';
import { SendingGateService } from '../email/sending-gate.service.js';
import { permissionsOf } from '../identity/permissions.js';
import { adsPlatformLocation, emailProviderLocation, locationOfCode, messagingProviderLocation, processingAllowed, pushProviderLocation } from './data-region.js';

describe('data region per company (M19-07)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let marketer: request.Agent;
  let desertOwner: request.Agent;
  // A company of this test only, so switching its setting never touches other tests' sends.
  const ownCompany = randomUUID();

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    desertOwner = await signedIn(app, mailer, DESERT_OWNER);
    await asAdmin((client) =>
      client.query(
        `INSERT INTO tenant.companies (id, tenant_id, legal_name, display_name, country, currency, time_zone, fiscal_year_start_month, number_format)
         VALUES ($1, $1, 'Region Test Co', 'Region Test Co', 'IN', 'INR', 'Asia/Kolkata', 4, 'lakh')`,
        [ownCompany],
      ),
    );
  });
  afterAll(async () => {
    await asAdmin((client) => client.query('DELETE FROM tenant.companies WHERE id = $1', [ownCompany]));
    await asAdmin((client) => client.query('UPDATE tenant.companies SET providers_outside_region = true WHERE id = $1', [DESERT_BLOOM_ID]));
    await app.close();
  });

  it('providers declare where they process data; one rule decides (on our server, in the region, or allowed)', () => {
    expect(emailProviderLocation('mock', 'mock')).toBe('this_server');
    expect(emailProviderLocation('sendgrid', 'mock')).toBe('this_server');
    expect(emailProviderLocation('ses', 'live', { region: 'ap-south-1' })).toBe('india');
    expect(emailProviderLocation('ses', 'live', { region: 'me-central-1' })).toBe('uae');
    expect(emailProviderLocation('ses', 'live', {})).toBe('us');
    expect(emailProviderLocation('mailgun', 'live', { apiRegion: 'eu' })).toBe('eu');
    expect(emailProviderLocation('mailgun', 'live', {})).toBe('us');
    expect(emailProviderLocation('sendgrid', 'live')).toBe('us');
    expect(emailProviderLocation('brevo', 'live')).toBe('eu');
    expect(emailProviderLocation('smtp', 'live')).toBe('unknown');
    expect(messagingProviderLocation('mock', 'mock')).toBe('this_server');
    expect(messagingProviderLocation('meta_cloud', 'live')).toBe('us');
    expect(messagingProviderLocation('twilio', 'live')).toBe('us');
    expect(locationOfCode('local')).toBe('this_server');
    expect(locationOfCode('in')).toBe('india');

    const inOnly = { dataRegion: 'india' as const, outsideRegionAllowed: false };
    expect(processingAllowed('this_server', inOnly)).toBe(true);
    expect(processingAllowed('india', inOnly)).toBe(true);
    expect(processingAllowed('us', inOnly)).toBe(false);
    expect(processingAllowed('unknown', inOnly)).toBe(false);
    expect(processingAllowed('us', { ...inOnly, outsideRegionAllowed: true })).toBe(true);
  });

  it('every company starts in India with outside services allowed; Settings lists each provider and its location', async () => {
    const view = (await marketer.get('/v1/company/data-region').expect(200)).body;
    expect(view).toMatchObject({ dataRegion: 'india', outsideRegionAllowed: true });
    expect(view.regions).toEqual([
      { id: 'india', available: true },
      { id: 'uae', available: false },
      { id: 'eu', available: false },
      { id: 'us', available: false },
    ]);
    expect(view.providers.length).toBeGreaterThan(0);
    for (const row of view.providers) {
      expect(row).toMatchObject({ channel: expect.stringMatching(/^(email|whatsapp|sms)$/), brandName: expect.any(String), location: expect.any(String), allowed: expect.any(Boolean) });
      if (row.mode === 'mock') expect(row).toMatchObject({ location: 'this_server', allowed: true });
    }
    // Desert Bloom is in India too (the only region for now), whatever its country.
    expect((await desertOwner.get('/v1/company/data-region').expect(200)).body.dataRegion).toBe('india');
  });

  it('only people who may edit the company change it; UAE, EU and US are not available yet; bad input is refused', async () => {
    await marketer.patch('/v1/company/data-region').send({ outsideRegionAllowed: false }).expect(403);
    const coming = await owner.patch('/v1/company/data-region').send({ dataRegion: 'uae' }).expect(409);
    expect(coming.body.error.code).toBe('data_region_not_available');
    await owner.patch('/v1/company/data-region').send({ dataRegion: 'mars' }).expect(400);
    await owner.patch('/v1/company/data-region').send({ outsideRegionAllowed: 'no' }).expect(400);
    await owner.patch('/v1/company/data-region').send({ somethingElse: true }).expect(400);
    expect((await owner.get('/v1/company/data-region').expect(200)).body.outsideRegionAllowed).toBe(true);
  });

  it('switching outside services off is audited, shows live providers outside India as refused, and back on', async () => {
    const off = (await desertOwner.patch('/v1/company/data-region').send({ outsideRegionAllowed: false }).expect(200)).body;
    expect(off.outsideRegionAllowed).toBe(false);
    for (const row of off.providers) expect(row.allowed).toBe(row.location === 'this_server' || row.location === 'india');
    const { items } = (await desertOwner.get('/v1/audit').query({ recordType: 'data_region', recordId: DESERT_BLOOM_ID }).expect(200)).body;
    expect(items[0]).toMatchObject({ action: 'update', record: { type: 'data_region', id: DESERT_BLOOM_ID } });
    const [entry] = await asAdmin(async (client) => (await client.query(`SELECT before, after FROM audit.entries WHERE tenant_id = $1 AND record_type = 'data_region' ORDER BY seq DESC LIMIT 1`, [DESERT_BLOOM_ID])).rows);
    expect(entry).toEqual({ before: { outsideRegionAllowed: true }, after: { outsideRegionAllowed: false } });
    // Saving the same values again changes nothing and writes no new entry.
    await desertOwner.patch('/v1/company/data-region').send({ outsideRegionAllowed: false }).expect(200);
    const count = async () => Number((await asAdmin((client) => client.query(`SELECT count(*) FROM audit.entries WHERE tenant_id = $1 AND record_type = 'data_region'`, [DESERT_BLOOM_ID]))).rows[0].count);
    const before = await count();
    await desertOwner.patch('/v1/company/data-region').send({ outsideRegionAllowed: false }).expect(200);
    expect(await count()).toBe(before);
    await desertOwner.patch('/v1/company/data-region').send({ outsideRegionAllowed: true }).expect(200);
  });

  it('an email provider outside the region is refused before any call unless the company allowed it', async () => {
    const sends = app.get(SendsService);
    const config = { id: randomUUID(), tenant_id: ownCompany, brand_id: randomUUID(), provider: 'sendgrid', mode: 'live', settings: {} } as unknown as ConfigRow;
    const email = { from: { email: 'news@example.invalid' }, to: { email: 'person@example.invalid' }, subject: 'Hello', html: '<p>Hello</p>', text: 'Hello' };
    await asAdmin((client) => client.query('UPDATE tenant.companies SET providers_outside_region = false WHERE id = $1', [ownCompany]));
    expect(await sends.deliver(config, email)).toEqual({ messageId: null, failure: 'region_not_allowed' });
    // Allowed: it goes on to the provider (here it has no keys, so it fails at the provider step instead).
    await asAdmin((client) => client.query('UPDATE tenant.companies SET providers_outside_region = true WHERE id = $1', [ownCompany]));
    expect((await sends.deliver(config, email)).failure).not.toBe('region_not_allowed');
    // SES in Mumbai is in the region even when outside services are off.
    await asAdmin((client) => client.query('UPDATE tenant.companies SET providers_outside_region = false WHERE id = $1', [ownCompany]));
    expect((await sends.deliver({ ...config, provider: 'ses', settings: { region: 'ap-south-1' } } as ConfigRow, email)).failure).not.toBe('region_not_allowed');
  });

  it('fix 8: ad platforms and push services declare where they process data', () => {
    expect(adsPlatformLocation('meta', 'mock')).toBe('this_server');
    expect(adsPlatformLocation('google', 'live')).toBe('us');
    expect(adsPlatformLocation('linkedin', 'live')).toBe('us');
    expect(pushProviderLocation('web', 'mock')).toBe('this_server');
    expect(pushProviderLocation('web', 'live')).toBe('unknown');
    expect(pushProviderLocation('android', 'live')).toBe('us');
    expect(processingAllowed(pushProviderLocation('web', 'live'), { dataRegion: 'india', outsideRegionAllowed: false })).toBe(false);
  });

  it('fix 8: the email channel test send is refused, with its reason, when the provider is outside the region and that is not allowed', async () => {
    const gate = app.get(SendingGateService);
    const brandId = randomUUID();
    await asAdmin(async (client) => {
      await client.query(`INSERT INTO tenant.brands (id, tenant_id, name) VALUES ($1, $2, 'Region Brand')`, [brandId, DESERT_BLOOM_ID]);
      await client.query(`INSERT INTO email.sending_domains (tenant_id, brand_id, domain, status) VALUES ($1, $2, $3, 'verified')`, [DESERT_BLOOM_ID, brandId, `region-${brandId.slice(0, 8)}.example`]);
      await client.query(`INSERT INTO email.provider_configs (tenant_id, brand_id, provider, mode, status, sandbox) VALUES ($1, $2, 'sendgrid', 'live', 'connected', false)`, [DESERT_BLOOM_ID, brandId]);
      await client.query('UPDATE tenant.companies SET providers_outside_region = false WHERE id = $1', [DESERT_BLOOM_ID]);
    });
    const company = { tenantId: DESERT_BLOOM_ID, role: 'owner' as const, userId: randomUUID(), userName: 'Region Owner', permissions: permissionsOf('owner'), brandIds: null };
    try {
      const answer = await gate.testSend(company, brandId, {}, { email: 'owner@region.example', name: 'Region Owner' }, 'en');
      expect(answer.sent).toBe(false);
      expect(answer.messageId).toBeNull();
      expect(answer.decision.reasons.map((reason) => reason.code)).toContain('email_region_not_allowed');
    } finally {
      await asAdmin(async (client) => {
        await client.query('DELETE FROM email.provider_configs WHERE brand_id = $1', [brandId]);
        await client.query('DELETE FROM email.sending_domains WHERE brand_id = $1', [brandId]);
        await client.query('DELETE FROM tenant.brands WHERE id = $1', [brandId]);
        await client.query('UPDATE tenant.companies SET providers_outside_region = true WHERE id = $1', [DESERT_BLOOM_ID]);
      });
    }
  });

  it('the platform admin portal lists every company with its region', async () => {
    const { rows } = await asAdmin((client) => client.query('SELECT id, data_region FROM platform.companies() WHERE id = ANY($1)', [[LOTUS_ID, DESERT_BLOOM_ID, ownCompany]]));
    expect(rows).toHaveLength(3);
    for (const row of rows) expect(row.data_region).toBe('india');
  });
});
