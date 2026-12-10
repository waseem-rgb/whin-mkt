// Hosted test site: the platform admin portal's API (/v1/platform) and pilot mode's email rule.
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { setUpApp } from '../../app-setup.js';
import { AppModule } from '../../app.module.js';
import { APP_CONFIG } from '../../config.module.js';
import { type AppConfig, loadConfig } from '../../config.js';
import { AdminCliError, createPlatformAdmin } from '../../../scripts/platform-admin-core.ts';
import { LOTUS_ID, LOTUS_OWNER, LOTUS_VIEWER, TEST_PASSWORD } from '../../../test/sample-data.js';
import { asAdmin, enterCode, ORIGIN, RecordingMailer, resetSignInLimits, sendCode, signedIn, startSignIn } from '../../../test/test-app.js';
import { AuditService } from '../audit/audit.service.js';
import { MAILER } from '../identity/mailer.js';
import { signWebhookBody } from '../integrations/webhook-signature.js';
import { LoyaltyEngine } from '../loyalty/loyalty-engine.service.js';
import { LoyaltyWorker } from '../loyalty/loyalty-worker.js';
import { PlatformService } from './platform.service.js';
import { JobsService } from '../../background/jobs.service.js';
import { registerJobHandler } from '../../background/jobs.js';
import { isPlatformAdmin } from './site-settings.js';
import { totpCode, totpStep } from './totp.js';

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

  /** Authenticator secrets set up in this run, per admin email. */
  const secrets = new Map<string, string>();
  const userIdOf = async (email: string) => (await asAdmin((db) => db.query<{ id: string }>('SELECT id FROM identity.users WHERE email = $1', [email]))).rows[0]?.id;

  /** The admin's authenticator code step: set up on first use, then a fresh code per session. */
  async function passAuthenticator(agent: request.Agent, email: string) {
    const status = (await agent.get('/v1/platform/authenticator').expect(200)).body;
    let secret = secrets.get(email);
    if (!status.enrolled || !secret) {
      const setUp = (await agent.post('/v1/platform/authenticator/setup').expect(200)).body;
      secret = setUp.secret as string;
      secrets.set(email, secret);
    }
    // A code works once: let this session use the current step again (tests sign in many times).
    await asAdmin((db) => db.query('UPDATE platform.admin_totp SET last_step = 0 WHERE user_id = $1', [secretOwner.get(email) ?? null]));
    await agent.post('/v1/platform/authenticator/verify').send({ code: totpCode(secret, totpStep()) }).expect(200);
  }
  const secretOwner = new Map<string, string>();

  /** A platform admin signed in with the emailed code AND the authenticator app. */
  async function adminIn(email = ADMIN, password = TEST_PASSWORD) {
    const agent = await signedIn(app, mailer, email, password);
    if (!secretOwner.has(email)) secretOwner.set(email, (await userIdOf(email))!);
    await passAuthenticator(agent, email);
    return agent;
  }

  beforeAll(async () => {
    // Each run sets up the admin's authenticator from scratch.
    await asAdmin((db) => db.query('DELETE FROM platform.admin_totp WHERE user_id = (SELECT id FROM identity.users WHERE email = $1)', [ADMIN]));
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
    await owner.get('/v1/platform/background').expect(404);
    expect((await owner.get('/v1/session').expect(200)).body.platformAdmin).toBe(false);

    const admin = await adminIn();
    expect((await admin.get('/v1/session').expect(200)).body.platformAdmin).toBe(true);
    const overview = (await admin.get('/v1/platform/overview').expect(200)).body;
    // M19-01: the background loops' health, for platform admins only.
    expect(Array.isArray((await admin.get('/v1/platform/background').expect(200)).body.items)).toBe(true);
    expect(overview).toMatchObject({ companies: expect.any(Number), users: expect.any(Number), recentSignUps: expect.any(Number), signUp: { open: true, source: 'env' }, pilotMode: true });
    const companies = (await admin.get('/v1/platform/companies').expect(200)).body.items;
    expect(companies.find((item: { id: string }) => item.id === LOTUS_ID)).toMatchObject({ name: 'Lotus Retail', country: 'IN', dataRegion: 'india', ownerEmail: LOTUS_OWNER, status: 'active' });
    const lotus = (await admin.get(`/v1/platform/companies/${LOTUS_ID}`).expect(200)).body;
    expect(lotus.members).toEqual(expect.arrayContaining([expect.objectContaining({ email: LOTUS_OWNER, role: 'owner' })]));
    await admin.get('/v1/platform/companies/not-a-uuid').expect(404);
  });

  it('switching sign-up off closes it at once (stored in the database, over SIGNUP_ENABLED); null follows the setting again', async () => {
    const admin = await adminIn();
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
    const admin = await adminIn();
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
    const admin = await adminIn();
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
    const admin = await adminIn();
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
  it('platform routes need the authenticator app on top of the emailed code (set up on first visit, then once per session)', async () => {
    await asAdmin((db) => db.query('DELETE FROM platform.admin_totp WHERE user_id = (SELECT id FROM identity.users WHERE email = $1)', [ADMIN]));
    secrets.delete(ADMIN);
    const agent = await signedIn(app, mailer, ADMIN);
    expect((await agent.get('/v1/platform/overview').expect(403)).body.error.code).toBe('platform_totp_required');
    expect((await agent.get('/v1/platform/companies').expect(403)).body.error.code).toBe('platform_totp_required');
    expect((await agent.get('/v1/platform/authenticator').expect(200)).body).toEqual({ enrolled: false, verified: false });
    await agent.post('/v1/platform/authenticator/verify').send({ code: '123456' }).expect(400);

    const setUp = (await agent.post('/v1/platform/authenticator/setup').expect(200)).body;
    expect(setUp.secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(setUp.otpauthUrl).toMatch(/^otpauth:\/\/totp\/WHIN-MKT:/);
    expect(setUp.qr).toMatch(/^data:image\/svg\+xml;base64,/);
    // Stored sealed, never as typed.
    const stored = (await asAdmin((db) => db.query<{ secret_sealed: string }>('SELECT secret_sealed FROM platform.admin_totp WHERE user_id = (SELECT id FROM identity.users WHERE email = $1)', [ADMIN]))).rows[0]!;
    expect(stored.secret_sealed).not.toContain(setUp.secret);
    const wrongCode = totpCode(setUp.secret, totpStep() + 5);
    expect((await agent.post('/v1/platform/authenticator/verify').send({ code: wrongCode }).expect(400)).body.error.fields[0].code).toBe('platform_totp_wrong');
    const code = totpCode(setUp.secret, totpStep());
    expect((await agent.post('/v1/platform/authenticator/verify').send({ code }).expect(200)).body).toEqual({ enrolled: true, verified: true });
    secrets.set(ADMIN, setUp.secret);
    await agent.get('/v1/platform/overview').expect(200);
    // Set up once: a second set-up is refused.
    expect((await agent.post('/v1/platform/authenticator/setup').expect(409)).body.error.code).toBe('platform_totp_enrolled');

    // A new session needs a new code; the same code never works twice.
    const second = await signedIn(app, mailer, ADMIN);
    expect((await second.get('/v1/platform/authenticator').expect(200)).body).toEqual({ enrolled: true, verified: false });
    await second.get('/v1/platform/overview').expect(403);
    await second.post('/v1/platform/authenticator/verify').send({ code }).expect(400);
    // Normal sign-in of everyone else is unchanged (no authenticator step).
    const owner = await signedIn(app, mailer, LOTUS_OWNER);
    await owner.get('/v1/session').expect(200);
    const audit = (await (await adminIn()).get('/v1/platform/audit').expect(200)).body.items;
    expect(audit.some((item: { action: string; actor: string }) => item.action === 'authenticator.enrolled' && item.actor === ADMIN)).toBe(true);
  });

  it('QA-19: five wrong authenticator codes in a row lock the step, even for the right code', async () => {
    const secret = secrets.get(ADMIN)!;
    expect(secret).toBeTruthy();
    const session = await signedIn(app, mailer, ADMIN);
    try {
      for (let attempt = 0; attempt < 5; attempt += 1) await session.post('/v1/platform/authenticator/verify').send({ code: totpCode(secret, totpStep() + 7 + attempt) }).expect(400);
      expect((await session.post('/v1/platform/authenticator/verify').send({ code: totpCode(secret, totpStep()) }).expect(429)).body.error.code).toBe('too_many_requests');
      await session.get('/v1/platform/overview').expect(403);
    } finally {
      await asAdmin((db) => db.query('UPDATE platform.admin_totp SET failed = 0, locked_until = NULL WHERE user_id = (SELECT id FROM identity.users WHERE email = $1)', [ADMIN]));
    }
  });

  it('admin emails match whatever their case and spaces in the setting', () => {
    const parsed = loadConfig({ ...process.env, PLATFORM_ADMIN_EMAILS: '  Ops.Admin@Example.COM ,second@example.com' });
    expect(parsed.platformAdminEmails).toEqual(['ops.admin@example.com', 'second@example.com']);
    expect(isPlatformAdmin(parsed, 'ops.admin@example.com')).toBe(true);
    expect(isPlatformAdmin(parsed, ' OPS.ADMIN@example.com ')).toBe(true);
    expect(isPlatformAdmin(parsed, 'ops.admin@example.co')).toBe(false);
    expect(isPlatformAdmin(parsed, null)).toBe(false);
  });

  it("a platform admin's email cannot sign up; the admin CLI creates the account (no company), which then uses the portal", async () => {
    const email = `fresh-admin-${randomUUID().slice(0, 8)}@platform.test`;
    config.platformAdminEmails.push(email);
    try {
      const started = await post('/v1/sign-up', { companyName: 'Admin Co', country: 'IN', ownerName: 'Admin', email: `  ${email.toUpperCase()} `, password: PASSWORD }).expect(202);
      expect(started.body.signUpId).toEqual(expect.any(String));
      await app.get(AuditService).idle();
      expect(mailer.lastTo(email)).toBeUndefined();
      expect((await asAdmin((db) => db.query('SELECT 1 FROM identity.pending_sign_ups WHERE email = $1', [email]))).rowCount).toBe(0);

      const created = await asAdmin(async (db) => {
        // Not in PLATFORM_ADMIN_EMAILS: refused.
        await expect(createPlatformAdmin(db, { email: 'someone@platform.test', adminEmails: config.platformAdminEmails, password: PASSWORD })).rejects.toBeInstanceOf(AdminCliError);
        await expect(createPlatformAdmin(db, { email, adminEmails: config.platformAdminEmails, password: 'short' })).rejects.toThrow(/at least/);
        const result = await createPlatformAdmin(db, { email: email.toUpperCase(), adminEmails: config.platformAdminEmails, password: PASSWORD, name: 'Site Admin' });
        // Again: it exists (only the reset options work then).
        await expect(createPlatformAdmin(db, { email, adminEmails: config.platformAdminEmails, password: PASSWORD })).rejects.toThrow(/already exists/);
        return result;
      });
      expect(created).toMatchObject({ created: true, passwordReset: false });
      const memberships = await asAdmin((db) => db.query('SELECT 1 FROM identity.memberships WHERE user_id = $1', [created.userId]));
      expect(memberships.rowCount).toBe(0);
      // Signing up again with the account in place: the usual "you already have an account" email.
      await post('/v1/sign-up', { companyName: 'Admin Co', country: 'IN', ownerName: 'Admin', email, password: PASSWORD }).expect(202);
      await app.get(AuditService).idle();
      expect(mailer.lastTo(email)?.subject).toMatch(/tried to sign up/);

      const admin = await adminIn(email, PASSWORD);
      await admin.get('/v1/platform/overview').expect(200);
      // --reset-authenticator: set up again at the next visit.
      const reset = await asAdmin((db) => createPlatformAdmin(db, { email, adminEmails: config.platformAdminEmails, resetAuthenticator: true }));
      expect(reset.authenticatorReset).toBe(true);
      expect((await admin.get('/v1/platform/overview').expect(403)).body.error.code).toBe('platform_totp_required');
    } finally {
      config.platformAdminEmails.splice(config.platformAdminEmails.indexOf(email), 1);
      await asAdmin((db) => db.query('DELETE FROM identity.users WHERE email = $1', [email]));
    }
  });

  it("a platform admin's password reset also needs the authenticator code", async () => {
    await adminIn();
    const askReset = async () => {
      await post('/v1/password/forgot', { email: ADMIN }).expect(202);
      await app.get(AuditService).idle();
      const token = /reset-password\?token=([^\s"&]+)/.exec(mailer.lastTo(ADMIN)?.text ?? '')?.[1];
      expect(token).toBeTruthy();
      return decodeURIComponent(token!);
    };
    const token = await askReset();
    expect((await post('/v1/password/reset', { token, password: TEST_PASSWORD }).expect(400)).body.error.code).toBe('reset_totp_required');
    const wrong = await post('/v1/password/reset', { token, password: TEST_PASSWORD, totpCode: totpCode(secrets.get(ADMIN)!, totpStep() + 5) }).expect(400);
    expect(wrong.body.error.fields[0]).toMatchObject({ field: 'totpCode', code: 'platform_totp_wrong' });
    // The link still works with the right code (a wrong code does not use it up).
    await asAdmin((db) => db.query('UPDATE platform.admin_totp SET last_step = 0, failed = 0 WHERE user_id = (SELECT id FROM identity.users WHERE email = $1)', [ADMIN]));
    await post('/v1/password/reset', { token, password: TEST_PASSWORD, totpCode: totpCode(secrets.get(ADMIN)!, totpStep()) }).expect(200);
    // Everyone else resets with the link alone.
    await post('/v1/password/forgot', { email: LOTUS_OWNER }).expect(202);
    await app.get(AuditService).idle();
    const ownerToken = decodeURIComponent(/reset-password\?token=([^\s"&]+)/.exec(mailer.lastTo(LOTUS_OWNER)?.text ?? '')![1]!);
    await post('/v1/password/reset', { token: ownerToken, password: TEST_PASSWORD }).expect(200);
  });

  it('a platform admin whose own company is disabled still signs in and uses the portal', async () => {
    const { email, companyId } = await signUp('Admin Own Co');
    config.platformAdminEmails.push(email);
    try {
      const admin = await adminIn();
      await admin.put(`/v1/platform/companies/${companyId}/status`).send({ status: 'disabled' }).expect(200);
      await resetSignInLimits();
      const own = await adminIn(email, PASSWORD);
      expect((await own.get('/v1/platform/overview').expect(200)).body.disabledCompanies).toBeGreaterThanOrEqual(1);
      expect((await own.get(`/v1/platform/companies/${companyId}`).expect(200)).body.status).toBe('disabled');
      await admin.delete(`/v1/platform/companies/${companyId}`).send({ confirmName: 'Admin Own Co' }).expect(200);
      // Purged with the company, the admin is kept.
      expect(await userIdOf(email)).toBeTruthy();
    } finally {
      config.platformAdminEmails.splice(config.platformAdminEmails.indexOf(email), 1);
      await asAdmin((db) => db.query('DELETE FROM identity.users WHERE email = $1', [email]));
    }
  });

  it('a disabled company: MCP tokens, the lead webhook and the background workers stop; enabling brings them back', async () => {
    const { agent, companyId } = await signUp('Machines Test Co');
    const admin = await adminIn();
    const token = (await agent.post('/v1/assistant-tokens').send({ name: 'Claude desktop', scope: 'read', days: 30 }).expect(201)).body.token as string;
    const ping = () => request(app.getHttpServer()).post('/v1/mcp').set('Authorization', `Bearer ${token}`).send({ jsonrpc: '2.0', id: 1, method: 'ping' });
    await ping().expect(200);
    const brandId = (await agent.get('/v1/brands').expect(200)).body.items[0].id;
    const source = (await agent.post('/v1/lead-sources').send({ brandId, kind: 'webhook', name: 'Site form' }).expect(201)).body as { id: string; secret: string };
    let key = 0;
    const deliver = () => {
      const body = JSON.stringify({ name: 'Asha Test', email: `asha-${randomUUID().slice(0, 6)}@example.test` });
      return request(app.getHttpServer())
        .post(`/v1/public/lead-sources/${source.id}`)
        .set('Content-Type', 'application/json')
        .set('Whinora-Signature', signWebhookBody([source.secret], body))
        .set('Idempotency-Key', `machines-${companyId}-${++key}`)
        .send(body);
    };
    expect((await deliver()).status).toBeLessThan(300);
    const form = (await agent.post('/v1/forms').send({ brandId, name: 'Contact us' }).expect(201)).body;
    const published = (await agent.post(`/v1/forms/${form.id}/publish`).expect(200)).body as { publicKey: string };
    const publicForm = () => request(app.getHttpServer()).get(`/v1/public/forms/${published.publicKey}`);
    await publicForm().expect(200);

    await admin.put(`/v1/platform/companies/${companyId}/status`).send({ status: 'disabled' }).expect(200);
    await ping().expect(401);
    await deliver().expect(404);
    // Its public pages and forms are "not found" too.
    await publicForm().expect(404);

    await admin.put(`/v1/platform/companies/${companyId}/status`).send({ status: 'active' }).expect(200);
    await ping().expect(200);
    expect((await deliver()).status).toBeLessThan(300);
    await publicForm().expect(200);
    await admin.delete(`/v1/platform/companies/${companyId}`).send({ confirmName: 'Machines Test Co' }).expect(200);
  });

  it('background workers skip a disabled company (loyalty worker)', async () => {
    const engine = app.get(LoyaltyEngine);
    const worker = app.get(LoyaltyWorker);
    const ran = vi.spyOn(engine, 'runCompany').mockResolvedValue(undefined as never);
    try {
      await worker.tick();
      const before = ran.mock.calls.map((call) => call[0]);
      expect(before.length).toBeGreaterThan(0);
      const target = before[0]!;
      ran.mockClear();
      await asAdmin((db) => db.query(`INSERT INTO platform.company_status (company_id, status, changed_by) VALUES ($1, 'disabled', 'test')`, [target]));
      try {
        await worker.tick();
        expect(ran.mock.calls.map((call) => call[0])).not.toContain(target);
        expect(ran.mock.calls.length).toBe(before.length - 1);
      } finally {
        await asAdmin((db) => db.query('DELETE FROM platform.company_status WHERE company_id = $1', [target]));
      }
    } finally {
      ran.mockRestore();
    }
  });

  it('M19-02: the job queue for platform admins: failed jobs listed per type, retry and cancel audited; nobody else gets in', async () => {
    registerJobHandler({ type: 'test.platform-fails', run: async () => { throw new Error('provider said no'); } });
    await asAdmin((db) => db.query(`DELETE FROM platform.jobs WHERE type LIKE 'test.%'`));
    const queue = app.get(JobsService);
    const failing = await queue.enqueue({ type: 'test.platform-fails', tenantId: LOTUS_ID, maxAttempts: 1 });
    const other = await queue.enqueue({ type: 'test.platform-fails', maxAttempts: 1 });
    await queue.runDue();

    const owner = await signedIn(app, mailer, LOTUS_OWNER);
    await owner.get('/v1/platform/jobs').expect(404);
    await owner.post(`/v1/platform/jobs/${failing.id}/retry`).expect(404);

    const admin = await adminIn();
    const list = (await admin.get('/v1/platform/jobs').expect(200)).body;
    expect(list.types.find((row: { type: string }) => row.type === 'test.platform-fails')).toMatchObject({ failed: 2, waiting: 0 });
    expect(list.items.find((row: { id: string }) => row.id === failing.id)).toMatchObject({ status: 'failed', companyName: 'Lotus Retail', lastError: 'provider said no', attempts: 1 });

    expect((await admin.post(`/v1/platform/jobs/${failing.id}/retry`).expect(200)).body).toMatchObject({ status: 'waiting', attempts: 0 });
    expect((await admin.post(`/v1/platform/jobs/${failing.id}/retry`).expect(409)).body.error.code).toBe('job_not_failed');
    expect((await admin.post(`/v1/platform/jobs/${other.id}/cancel`).expect(200)).body).toMatchObject({ status: 'cancelled' });
    await admin.post('/v1/platform/jobs/not-a-uuid/cancel').expect(404);
    const audit = (await admin.get('/v1/platform/audit').expect(200)).body.items;
    expect(audit.filter((row: { targetId: string }) => row.targetId === failing.id || row.targetId === other.id).map((row: { action: string }) => row.action).sort()).toEqual(['job.cancel', 'job.retry']);
    await asAdmin((db) => db.query(`DELETE FROM platform.jobs WHERE type LIKE 'test.%'`));
  });

  it('pilot mode refuses a live WHIN-Finance / WHIN-CRM link', async () => {
    const owner = await signedIn(app, mailer, LOTUS_OWNER);
    for (const system of ['finance', 'crm']) {
      const refused = await owner.put(`/v1/integrations/${system}`).send({ mode: 'live', baseUrl: 'https://finance.example.com', apiKey: 'live-key-0000-1111' });
      expect(refused.status).toBe(409);
      expect(refused.body.error.code).toBe('pilot_live_provider_refused');
    }
  });

  it('purge_company refuses a company that is not marked deleted', async () => {
    await expect(asAdmin((db) => db.query(`SELECT platform.purge_company($1, '{}'::text[])`, [LOTUS_ID]))).rejects.toThrow(/not marked deleted/);
    const lotus = await asAdmin((db) => db.query('SELECT 1 FROM tenant.companies WHERE id = $1', [LOTUS_ID]));
    expect(lotus.rowCount).toBe(1);
  });

  it('the site reset runs (limited here to throwaway companies): sign-up closed meanwhile, resumable, admins kept', async () => {
    const regular = await signUp('Reset Regular Co');
    const adminCo = await signUp('Reset Admin Co');
    config.platformAdminEmails.push(adminCo.email);
    const regularId = (await userIdOf(regular.email))!;
    const adminId = (await userIdOf(adminCo.email))!;
    try {
      // A reset that stopped half-way: sign-up stays closed until it is resumed.
      await asAdmin((db) => db.query(`UPDATE platform.settings SET reset_started_at = now(), reset_by = 'earlier', reset_progress = '{"total": 2, "done": 0, "rows": 0}'`));
      expect((await request(app.getHttpServer()).get('/v1/sign-up/status').expect(200)).body.open).toBe(false);
      await post('/v1/sign-up', { companyName: 'During Reset Co', country: 'IN', ownerName: 'X', email: 'during-reset@platform.test', password: PASSWORD }).expect(404);
      const overview = (await (await adminIn()).get('/v1/platform/overview').expect(200)).body;
      expect(overview.reset).toMatchObject({ running: true, by: 'earlier', total: 2, done: 0 });

      const actor = { id: (await userIdOf(ADMIN))!, name: 'Admin', email: ADMIN, ip: null };
      const result = await app.get(PlatformService).runReset(actor, { companyIds: [regular.companyId, adminCo.companyId], userIds: [regularId, adminId] });
      expect(result.companies).toBe(2);
      expect(result.rows).toBeGreaterThan(0);
      const left = await asAdmin(async (db) => ({
        companies: (await db.query('SELECT 1 FROM tenant.companies WHERE id = ANY ($1::uuid[])', [[regular.companyId, adminCo.companyId]])).rowCount,
        regular: (await db.query('SELECT 1 FROM identity.users WHERE id = $1', [regularId])).rowCount,
        admin: (await db.query('SELECT 1 FROM identity.users WHERE id = $1', [adminId])).rowCount,
        lotus: (await db.query('SELECT 1 FROM tenant.companies WHERE id = $1', [LOTUS_ID])).rowCount,
        settings: (await db.query('SELECT reset_started_at, reset_progress FROM platform.settings')).rows[0],
      }));
      expect(left).toEqual({ companies: 0, regular: 0, admin: 1, lotus: 1, settings: { reset_started_at: null, reset_progress: null } });
      expect((await request(app.getHttpServer()).get('/v1/sign-up/status').expect(200)).body.open).toBe(true);
      const actions = (await (await adminIn()).get('/v1/platform/audit').expect(200)).body.items.map((item: { action: string }) => item.action);
      expect(actions).toEqual(expect.arrayContaining(['site.reset_resumed', 'site.reset_done']));
    } finally {
      await asAdmin((db) => db.query('UPDATE platform.settings SET reset_started_at = NULL, reset_by = NULL, reset_progress = NULL'));
      config.platformAdminEmails.splice(config.platformAdminEmails.indexOf(adminCo.email), 1);
      await asAdmin((db) => db.query('DELETE FROM identity.users WHERE email = $1', [adminCo.email]));
    }
  });
});
