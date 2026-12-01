import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setUpApp } from '../../app-setup.js';
import { AppModule } from '../../app.module.js';
import { APP_CONFIG } from '../../config.module.js';
import { loadConfig } from '../../config.js';
import { LOTUS_OWNER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, ORIGIN, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { AuditService } from '../audit/audit.service.js';
import { MAILER } from './mailer.js';

const PASSWORD = 'Sign-Up-Password-2026';

describe('company sign-up, forgot / reset / change password (M00-11)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  const idle = () => app.get(AuditService).idle();
  const newEmail = () => `owner-${randomUUID().slice(0, 8)}@signup.test`;
  const post = (path: string, body: unknown, agent = request.agent(app.getHttpServer())) =>
    agent.post(path).set('Origin', ORIGIN).send(body as object);

  /** Step 1 and the emailed code. */
  async function startSignUp(email: string, country = 'IN', companyName = 'Saffron Studio') {
    const started = await post('/v1/sign-up', { companyName, country, ownerName: 'Meera Iyer', email, password: PASSWORD }).expect(202);
    await idle();
    return { signUpId: started.body.signUpId as string, code: mailer.codeFor(email) };
  }

  /** A whole sign-up; the agent is signed in as the new owner. */
  async function signUp(country = 'IN', companyName = 'Saffron Studio') {
    const email = newEmail();
    const { signUpId, code } = await startSignUp(email, country, companyName);
    const agent = request.agent(app.getHttpServer());
    const confirmed = await post('/v1/sign-up/confirm', { signUpId, code }, agent).expect(200);
    agent.set('Origin', ORIGIN);
    return { agent, email, companyId: confirmed.body.companyId as string };
  }

  beforeAll(async () => {
    app = await createTestApp(mailer);
  });
  afterAll(async () => {
    await app.close();
  });
  beforeEach(resetSignInLimits);

  describe('sign-up', () => {
    it('creates the company, first brand, owner and approval limits after the code, and signs in (India defaults)', async () => {
      const email = newEmail();
      const { signUpId, code } = await startSignUp(email);
      const message = mailer.lastTo(email)!;
      expect(message.subject).toMatch(/sign-up code: \d{6}$/);
      expect(message.text).toContain('Saffron Studio');
      // Nothing exists before the code.
      const before = await asAdmin((db) => db.query('SELECT 1 FROM identity.users WHERE email = $1', [email]));
      expect(before.rowCount).toBe(0);

      const agent = request.agent(app.getHttpServer());
      const confirmed = await post('/v1/sign-up/confirm', { signUpId, code }, agent).expect(200);
      expect(confirmed.headers['set-cookie']?.join(';')).toMatch(/session_token=/);
      const session = await agent.get('/v1/session').expect(200);
      expect(session.body.role).toBe('owner');
      expect(session.body.company).toMatchObject({
        id: confirmed.body.companyId,
        legalName: 'Saffron Studio',
        displayName: 'Saffron Studio',
        country: 'IN',
        currency: 'INR',
        timeZone: 'Asia/Kolkata',
        fiscalYearStartMonth: 4,
        numberFormat: 'lakh',
        jurisdiction: null,
      });
      const brands = await agent.get('/v1/brands').expect(200);
      expect((brands.body.items ?? brands.body).map((brand: { name: string }) => brand.name)).toEqual(['Saffron Studio']);
      const limits = await asAdmin((db) =>
        db.query<{ role: string; max_spend: string }>('SELECT role, max_spend::text FROM identity.approval_limits WHERE tenant_id = $1 ORDER BY role', [
          confirmed.body.companyId,
        ]),
      );
      expect(limits.rows.find((row) => row.role === 'marketer')?.max_spend).toMatch(/^10000/);

      // Audit: the company was created by the new owner. No password or code anywhere.
      const entries = await asAdmin((db) =>
        db.query('SELECT actor_type, actor_name, action, record_type, after::text FROM audit.entries WHERE tenant_id = $1', [confirmed.body.companyId]),
      );
      expect(entries.rows).toEqual(
        expect.arrayContaining([expect.objectContaining({ actor_type: 'user', actor_name: 'Meera Iyer', action: 'create', record_type: 'company' })]),
      );
      expect(JSON.stringify(entries.rows)).not.toContain(PASSWORD);
      expect(JSON.stringify(entries.rows)).not.toContain(code);
    });

    it('a UAE company starts with AED, Asia/Dubai, January, international grouping and mainland', async () => {
      const { agent } = await signUp('AE', 'Oasis Events');
      const session = await agent.get('/v1/session').expect(200);
      expect(session.body.company).toMatchObject({
        country: 'AE',
        currency: 'AED',
        timeZone: 'Asia/Dubai',
        fiscalYearStartMonth: 1,
        numberFormat: 'international',
        jurisdiction: 'mainland',
      });
    });

    it('refuses a wrong code, an expired code and a used code; 5 wrong tries use the code up', async () => {
      const email = newEmail();
      const { signUpId, code } = await startSignUp(email);
      const wrong = code === '000000' ? '111111' : '000000';
      const refused = await post('/v1/sign-up/confirm', { signUpId, code: wrong }).expect(400);
      expect(refused.body.error.code).toBe('sign_up_code_wrong');
      await post('/v1/sign-up/confirm', { signUpId, code }).expect(200);
      const reused = await post('/v1/sign-up/confirm', { signUpId, code }).expect(400);
      expect(reused.body.error.code).toBe('sign_up_code_wrong');

      const late = await startSignUp(newEmail());
      await asAdmin((db) => db.query(`UPDATE identity.pending_sign_ups SET code_expires_at = now() - interval '1 second' WHERE id = $1`, [late.signUpId]));
      expect((await post('/v1/sign-up/confirm', late).expect(400)).body.error.code).toBe('sign_up_code_expired');

      const guessed = await startSignUp(newEmail());
      const bad = guessed.code === '000000' ? '111111' : '000000';
      for (let i = 0; i < 4; i += 1) await post('/v1/sign-up/confirm', { signUpId: guessed.signUpId, code: bad }).expect(400);
      expect((await post('/v1/sign-up/confirm', { signUpId: guessed.signUpId, code: bad }).expect(400)).body.error.code).toBe('sign_up_code_used_up');
      // Even the right code no longer works.
      expect((await post('/v1/sign-up/confirm', guessed).expect(400)).body.error.code).toBe('sign_up_code_used_up');
    });

    it('an email that already has an account gets the same answer; the owner is emailed, nothing is created', async () => {
      const sentBefore = mailer.sent.length;
      const answer = await post('/v1/sign-up', {
        companyName: 'Copycat Ltd',
        country: 'IN',
        ownerName: 'Someone',
        email: LOTUS_OWNER,
        password: PASSWORD,
      }).expect(202);
      expect(Object.keys(answer.body)).toEqual(['signUpId']);
      await idle();
      const sent = mailer.sent.slice(sentBefore).filter((message) => message.to === LOTUS_OWNER);
      expect(sent).toHaveLength(1);
      expect(sent[0]!.subject).toMatch(/tried to sign up/);
      expect(sent[0]!.text).toContain('/forgot-password');
      expect(sent[0]!.text).not.toMatch(/\b\d{6}\b/);
      const companies = await asAdmin((db) => db.query(`SELECT 1 FROM tenant.companies WHERE display_name = 'Copycat Ltd'`));
      expect(companies.rowCount).toBe(0);
      await post('/v1/sign-up/confirm', { signUpId: answer.body.signUpId, code: '123456' }).expect(400);
    });

    it('checks the form fields', async () => {
      const refused = await post('/v1/sign-up', { companyName: '', country: 'US', ownerName: '', email: 'nope', password: 'short' }).expect(400);
      expect(refused.body.error.fields.map((field: { field: string }) => field.field).sort()).toEqual([
        'companyName',
        'country',
        'email',
        'ownerName',
        'password',
      ]);
    });

    it('limits sign-up attempts per email', async () => {
      const email = newEmail();
      for (let i = 0; i < 5; i += 1) await startSignUp(email);
      const body = { companyName: 'X', country: 'IN', ownerName: 'Y', email, password: PASSWORD };
      expect((await post('/v1/sign-up', body).expect(429)).body.error.code).toBe('too_many_requests');
    });

    it('refuses a sign-up from another origin (CSRF)', async () => {
      await request(app.getHttpServer())
        .post('/v1/sign-up')
        .set('Origin', 'https://evil.example')
        .send({ companyName: 'X', country: 'IN', ownerName: 'Y', email: newEmail(), password: PASSWORD })
        .expect(403);
      await request(app.getHttpServer()).post('/v1/password/forgot').set('Origin', 'https://evil.example').send({ email: LOTUS_OWNER }).expect(403);
      await request(app.getHttpServer()).post('/v1/password/reset').set('Origin', 'https://evil.example').send({ token: 'x', password: PASSWORD }).expect(403);
    });
  });

  describe('forgot and reset password', () => {
    it('emails a single-use link; the reset signs out every session, emails a confirmation and is audited', async () => {
      const { agent, email, companyId } = await signUp();
      const other = await signedIn(app, mailer, email, PASSWORD);
      await post('/v1/password/forgot', { email }).expect(202);
      await idle();
      const link = /reset-password\?token=([^\s"&]+)/.exec(mailer.lastTo(email)!.text)?.[1];
      expect(link).toBeTruthy();
      const token = decodeURIComponent(link!);
      const stored = await asAdmin((db) => db.query('SELECT token_hash FROM identity.password_resets WHERE token_hash = $1', [token]));
      expect(stored.rowCount).toBe(0); // only the hash is kept

      const fresh = 'Brand-New-Password-77';
      await post('/v1/password/reset', { token, password: 'short' }).expect(400);
      await post('/v1/password/reset', { token, password: fresh }).expect(200);
      await agent.get('/v1/session').expect(401);
      await other.get('/v1/session').expect(401);
      expect((await post('/v1/password/reset', { token, password: fresh }).expect(400)).body.error.code).toBe('reset_link_invalid');
      await idle();
      expect(mailer.lastTo(email)!.subject).toMatch(/password was changed/);
      // The new password works (with the usual code); the old one does not.
      await signedIn(app, mailer, email, fresh);
      await expect(signedIn(app, mailer, email, PASSWORD)).rejects.toThrow();

      const log = await asAdmin((db) =>
        db.query<{ action: string; actor_type: string; after: unknown }>(
          `SELECT action, actor_type, after FROM audit.entries WHERE tenant_id = $1 AND action LIKE 'password%' ORDER BY occurred_at`,
          [companyId],
        ),
      );
      expect(log.rows.map((row) => [row.action, row.actor_type])).toEqual([
        ['password_reset_requested', 'system'],
        ['password_reset', 'user'],
      ]);
      expect(JSON.stringify(log.rows)).not.toContain(token);
    });

    it('an expired link is refused', async () => {
      const { email } = await signUp();
      await post('/v1/password/forgot', { email }).expect(202);
      await idle();
      const token = decodeURIComponent(/reset-password\?token=([^\s"&]+)/.exec(mailer.lastTo(email)!.text)![1]!);
      await asAdmin((db) => db.query(`UPDATE identity.password_resets SET expires_at = now() - interval '1 second' WHERE user_id = (SELECT id FROM identity.users WHERE email = $1)`, [email]));
      expect((await post('/v1/password/reset', { token, password: 'Another-Password-1' }).expect(400)).body.error.code).toBe('reset_link_expired');
    });

    it('an unknown email gets the same answer and no email', async () => {
      const unknown = newEmail();
      const known = await post('/v1/password/forgot', { email: LOTUS_OWNER }).expect(202);
      const answer = await post('/v1/password/forgot', { email: unknown }).expect(202);
      expect(answer.body).toEqual(known.body);
      await idle();
      expect(mailer.lastTo(unknown)).toBeUndefined();
    });

    it('limits reset requests per email', async () => {
      const email = newEmail();
      for (let i = 0; i < 3; i += 1) await post('/v1/password/forgot', { email }).expect(202);
      await post('/v1/password/forgot', { email }).expect(429);
    });
  });

  describe('change password', () => {
    it('needs the current password, keeps this session, signs out the others and is audited', async () => {
      const { agent, email, companyId } = await signUp();
      const other = await signedIn(app, mailer, email, PASSWORD);
      const wrong = await agent.put('/v1/me/password').send({ currentPassword: 'not-it-at-all', newPassword: 'Changed-Password-1' }).expect(400);
      expect(wrong.body.error.fields).toEqual([expect.objectContaining({ field: 'currentPassword', code: 'wrong_password' })]);
      await agent.put('/v1/me/password').send({ currentPassword: PASSWORD, newPassword: 'Changed-Password-1' }).expect(200);
      await agent.get('/v1/session').expect(200);
      await other.get('/v1/session').expect(401);
      await idle();
      const log = await asAdmin((db) =>
        db.query(`SELECT actor_type FROM audit.entries WHERE tenant_id = $1 AND action = 'password_changed'`, [companyId]),
      );
      expect(log.rows).toEqual([{ actor_type: 'user' }]);
    });

    it('needs a session and the same origin', async () => {
      await request(app.getHttpServer()).put('/v1/me/password').set('Origin', ORIGIN).send({}).expect(401);
      const { agent } = await signUp();
      agent.set('Origin', 'https://evil.example');
      await agent.put('/v1/me/password').send({ currentPassword: PASSWORD, newPassword: 'Changed-Password-1' }).expect(403);
    });
  });
});

describe('sign-up switched off (SIGNUP_ENABLED=false, M00-11)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MAILER)
      .useValue(new RecordingMailer())
      .overrideProvider(APP_CONFIG)
      .useValue({ ...loadConfig(), signUpEnabled: false })
      .compile();
    app = setUpApp(moduleRef.createNestApplication({ logger: false, bodyParser: false }));
    await app.init();
  });
  afterAll(async () => {
    await app.close();
  });

  it('the sign-up API answers not found', async () => {
    await request(app.getHttpServer()).get('/v1/sign-up').expect(404);
    await request(app.getHttpServer())
      .post('/v1/sign-up')
      .set('Origin', ORIGIN)
      .send({ companyName: 'X', country: 'IN', ownerName: 'Y', email: 'off@signup.test', password: PASSWORD })
      .expect(404);
    await request(app.getHttpServer()).post('/v1/sign-up/confirm').set('Origin', ORIGIN).send({}).expect(404);
  });
});
