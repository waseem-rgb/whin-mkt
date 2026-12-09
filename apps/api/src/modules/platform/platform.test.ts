// Hosted test site: the platform admin portal's API (/v1/platform) and pilot mode's email rule.
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setUpApp } from '../../app-setup.js';
import { AppModule } from '../../app.module.js';
import { APP_CONFIG } from '../../config.module.js';
import { type AppConfig, loadConfig } from '../../config.js';
import { LOTUS_ID, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, enterCode, ORIGIN, RecordingMailer, resetSignInLimits, sendCode, signedIn, startSignIn } from '../../../test/test-app.js';
import { AuditService } from '../audit/audit.service.js';
import { MAILER } from '../identity/mailer.js';

const PASSWORD = 'Platform-Test-Password-2026';
// A platform admin is separate from company roles: here a Viewer of Lotus Retail.
const ADMIN = LOTUS_VIEWER;

describe('platform admin portal (/v1/platform) and pilot mode', () => {
  let app: INestApplication;
  let config: AppConfig;
  const mailer = new RecordingMailer();
  const post = (path: string, body: unknown, agent = request.agent(app.getHttpServer())) => agent.post(path).set('Origin', ORIGIN).send(body as object);

  /** A whole sign-up of a new company; the agent is signed in as its owner. */
  async function signUp(companyName: string) {
    const email = `owner-${randomUUID().slice(0, 8)}@platform.test`;
    const started = await post('/v1/sign-up', { companyName, country: 'IN', ownerName: 'Test Owner', email, password: PASSWORD }).expect(202);
    await app.get(AuditService).idle();
    const agent = request.agent(app.getHttpServer());
    const confirmed = await post('/v1/sign-up/confirm', { signUpId: started.body.signUpId, code: mailer.codeFor(email) }, agent).expect(200);
    agent.set('Origin', ORIGIN);
    return { agent, email, companyId: confirmed.body.companyId as string };
  }

  beforeAll(async () => {
    config = { ...loadConfig(), platformAdminEmails: [ADMIN], pilotMode: true };
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MAILER)
      .useValue(mailer)
      .overrideProvider(APP_CONFIG)
      .useValue(config)
      .compile();
    app = setUpApp(moduleRef.createNestApplication({ logger: false, bodyParser: false }));
    await app.init();
  });
  afterAll(async () => {
    await asAdmin((db) => db.query('UPDATE platform.settings SET signup_open = NULL'));
    await app.close();
  });
  beforeEach(async () => {
    await resetSignInLimits();
    await asAdmin((db) => db.query('UPDATE platform.settings SET signup_open = NULL'));
  });

  it('is not found for anyone but a platform admin (signed out, a company owner)', async () => {
    await request(app.getHttpServer()).get('/v1/platform/overview').expect(404);
    const owner = await signedIn(app, mailer, LOTUS_OWNER);
    await owner.get('/v1/platform/overview').expect(404);
    await owner.get('/v1/platform/companies').expect(404);
    await owner.put('/v1/platform/sign-up').send({ open: false }).expect(404);
    expect((await owner.get('/v1/session').expect(200)).body.platformAdmin).toBe(false);

    const admin = await signedIn(app, mailer, ADMIN);
    expect((await admin.get('/v1/session').expect(200)).body.platformAdmin).toBe(true);
    const overview = (await admin.get('/v1/platform/overview').expect(200)).body;
    expect(overview).toMatchObject({ companies: expect.any(Number), users: expect.any(Number), recentSignUps: expect.any(Number), signUp: { open: true, source: 'env' }, pilotMode: true });
    const companies = (await admin.get('/v1/platform/companies').expect(200)).body.items;
    expect(companies.find((item: { id: string }) => item.id === LOTUS_ID)).toMatchObject({ name: 'Lotus Retail', country: 'IN', ownerEmail: LOTUS_OWNER, status: 'active' });
    const lotus = (await admin.get(`/v1/platform/companies/${LOTUS_ID}`).expect(200)).body;
    expect(lotus.members).toEqual(expect.arrayContaining([expect.objectContaining({ email: LOTUS_OWNER, role: 'owner' })]));
    await admin.get('/v1/platform/companies/not-a-uuid').expect(404);
  });

  it('switching sign-up off closes it at once (stored in the database, over SIGNUP_ENABLED); null follows the setting again', async () => {
    const admin = await signedIn(app, mailer, ADMIN);
    const off = (await admin.put('/v1/platform/sign-up').send({ open: false }).expect(200)).body;
    expect(off.signUp).toMatchObject({ open: false, source: 'site' });
    expect((await request(app.getHttpServer()).get('/v1/sign-up/status').expect(200)).body).toEqual({ open: false, pilotMode: true });
    expect((await request(app.getHttpServer()).get('/v1/sign-up').expect(404)).body.error.code).toBe('sign_up_closed');
    await post('/v1/sign-up', { companyName: 'Closed Co', country: 'IN', ownerName: 'X', email: 'closed@platform.test', password: PASSWORD }).expect(404);

    await admin.put('/v1/platform/sign-up').send({ open: null }).expect(200);
    expect((await request(app.getHttpServer()).get('/v1/sign-up/status').expect(200)).body.open).toBe(true);
    await admin.put('/v1/platform/sign-up').send({ open: 'yes' }).expect(400);
    const audit = (await admin.get('/v1/platform/audit').expect(200)).body.items;
    expect(audit.filter((item: { action: string }) => item.action === 'sign_up.switch').length).toBeGreaterThanOrEqual(2);
    expect(audit[0]).toMatchObject({ actor: ADMIN });
  });

  it('the sign-up honeypot: a filled hidden field creates nothing and sends no email', async () => {
    const email = `bot-${randomUUID().slice(0, 8)}@platform.test`;
    const answer = await post('/v1/sign-up', { companyName: 'Bot Co', country: 'IN', ownerName: 'Bot', email, password: PASSWORD, website: 'https://spam.example' }).expect(202);
    expect(answer.body.signUpId).toEqual(expect.any(String));
    await app.get(AuditService).idle();
    expect(mailer.lastTo(email)).toBeUndefined();
    const pending = await asAdmin((db) => db.query('SELECT 1 FROM identity.pending_sign_ups WHERE email = $1', [email]));
    expect(pending.rowCount).toBe(0);
  });

  it('a disabled company: its people cannot use the API or sign in, with a clear message; enabling it lets them back', async () => {
    const { agent, email, companyId } = await signUp('Disabled Test Co');
    await agent.get('/v1/session').expect(200);
    const admin = await signedIn(app, mailer, ADMIN);
    expect((await admin.put(`/v1/platform/companies/${companyId}/status`).send({ status: 'disabled' }).expect(200)).body.status).toBe('disabled');

    expect((await agent.get('/v1/session').expect(403)).body.error.code).toBe('company_disabled');
    await resetSignInLimits();
    const fresh = request.agent(app.getHttpServer());
    expect((await startSignIn(fresh, email, PASSWORD)).status).toBe(200);
    await sendCode(fresh).expect(200);
    const refused = await enterCode(fresh, mailer.codeFor(email));
    expect(refused.status).toBe(403);
    expect(refused.body.code).toBe('COMPANY_DISABLED');

    await admin.put(`/v1/platform/companies/${companyId}/status`).send({ status: 'active' }).expect(200);
    await agent.get('/v1/session').expect(200);
    const actions = (await admin.get('/v1/platform/audit').expect(200)).body.items.filter((item: { targetId: string }) => item.targetId === companyId).map((item: { action: string }) => item.action);
    expect(actions).toEqual(expect.arrayContaining(['company.disable', 'company.enable']));
  });

  it('deleting a company needs its exact name, then removes it, all its data and its people; the audit log keeps the record', async () => {
    const { agent, email, companyId } = await signUp('Delete Test Co');
    await agent.post('/v1/brands').send({ name: 'Second brand' }).expect(201);
    const admin = await signedIn(app, mailer, ADMIN);
    expect((await admin.delete(`/v1/platform/companies/${companyId}`).send({ confirmName: 'Delete Test' }).expect(400)).body.error.code).toBe('platform_confirm_mismatch');
    const done = (await admin.delete(`/v1/platform/companies/${companyId}`).send({ confirmName: 'Delete Test Co' }).expect(200)).body;
    expect(done).toMatchObject({ deleted: true, purged: true, rows: expect.any(Number) });
    expect(done.rows).toBeGreaterThan(0);

    await agent.get('/v1/session').expect(401);
    await admin.get(`/v1/platform/companies/${companyId}`).expect(404);
    const left = await asAdmin(async (db) => ({
      company: (await db.query('SELECT 1 FROM tenant.companies WHERE id = $1', [companyId])).rowCount,
      brands: (await db.query('SELECT 1 FROM tenant.brands WHERE tenant_id = $1', [companyId])).rowCount,
      audit: (await db.query('SELECT 1 FROM audit.entries WHERE tenant_id = $1', [companyId])).rowCount,
      user: (await db.query('SELECT 1 FROM identity.users WHERE email = $1', [email])).rowCount,
    }));
    expect(left).toEqual({ company: 0, brands: 0, audit: 0, user: 0 });
    const actions = (await admin.get('/v1/platform/audit').expect(200)).body.items.filter((item: { targetId: string }) => item.targetId === companyId).map((item: { action: string }) => item.action);
    expect(actions).toEqual(expect.arrayContaining(['company.delete', 'company.purge']));
    // The seeded companies are untouched.
    expect((await admin.get(`/v1/platform/companies/${LOTUS_ID}`).expect(200)).body.status).toBe('active');
  });

  it('resetting the whole site needs RESET typed and pilot mode', async () => {
    const admin = await signedIn(app, mailer, ADMIN);
    expect((await admin.post('/v1/platform/reset').send({ confirm: 'reset' }).expect(400)).body.error.code).toBe('platform_confirm_mismatch');
    config.pilotMode = false;
    try {
      expect((await admin.post('/v1/platform/reset').send({ confirm: 'RESET' }).expect(409)).body.error.code).toBe('platform_reset_pilot_only');
    } finally {
      config.pilotMode = true;
    }
  });

  it('pilot mode: a real email provider is refused; email stays with the test mailbox', async () => {
    const owner = await signedIn(app, mailer, LOTUS_OWNER);
    const brandId = (await owner.get('/v1/brands').expect(200)).body.items[0].id;
    const { publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const settings = { webhookPublicKey: publicKey.export({ type: 'spki', format: 'der' }).toString('base64') };
    const refused = await owner
      .put(`/v1/email/channels/${brandId}`)
      .send({ provider: 'sendgrid', mode: 'live', perSecond: 5, perDay: 5000, ipMode: 'shared', sandbox: true, settings, secrets: { apiKey: 'SG.not-a-real-key.ABCD' } });
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe('pilot_live_provider_refused');
  });
});
