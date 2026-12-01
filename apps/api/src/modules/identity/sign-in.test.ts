import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { LOTUS_MARKETER, LOTUS_OWNER, TEST_PASSWORD } from '../../../test/sample-data.js';
import {
  asAdmin,
  createTestApp,
  enterCode,
  ORIGIN,
  RecordingMailer,
  resetSignInLimits,
  sendCode,
  signedIn,
  startSignIn,
} from '../../../test/test-app.js';
import { clientIpMiddleware, CLIENT_IP_HEADER } from './client-ip.js';

describe('sign-in: email + password + emailed code (M00-04)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();

  beforeAll(async () => {
    app = await createTestApp(mailer);
  });
  afterAll(async () => {
    await app.close();
  });
  beforeEach(resetSignInLimits);

  it('signs in with the right password and the 6-digit code from the email', async () => {
    const agent = request.agent(app.getHttpServer());
    const first = await startSignIn(agent, LOTUS_OWNER).expect(200);
    // The password alone never opens a session: the code step comes next.
    expect(first.body).toMatchObject({ twoFactorRedirect: true, twoFactorMethods: ['otp'] });
    await agent.get('/v1/session').expect(401);

    await sendCode(agent).expect(200);
    const email = mailer.lastTo(LOTUS_OWNER)!;
    expect(email.subject).toMatch(/^Your WHIN-MKT sign-in code: \d{6}$/);
    expect(email.text).toContain('10 minutes');

    const done = await enterCode(agent, mailer.codeFor(LOTUS_OWNER)).expect(200);
    // The session token is only in the httpOnly cookie, never in the answer.
    expect(done.body.token).toBeNull();
    const cookie = done.headers['set-cookie'] as unknown as string[];
    expect(cookie.find((line) => line.includes('session_token'))).toMatch(/HttpOnly/i);

    const session = await agent.get('/v1/session').expect(200);
    expect(session.body.user).toMatchObject({ email: LOTUS_OWNER, name: 'Priya Sharma', language: 'en' });
    expect(session.body.role).toBe('owner');
    expect(session.body.company).toMatchObject({ displayName: 'Lotus Retail', country: 'IN', currency: 'INR' });
  });

  it('a wrong password is refused and sends no code', async () => {
    const before = mailer.sent.length;
    const agent = request.agent(app.getHttpServer());
    const response = await startSignIn(agent, LOTUS_OWNER, 'not-the-password').expect(401);
    expect(response.body.code).toBe('INVALID_EMAIL_OR_PASSWORD');
    await sendCode(agent).expect(401);
    expect(mailer.sent.length).toBe(before);
  });

  it('an unknown email gets the same answer as a wrong password', async () => {
    const response = await startSignIn(request.agent(app.getHttpServer()), 'nobody@example.test').expect(401);
    expect(response.body.code).toBe('INVALID_EMAIL_OR_PASSWORD');
  });

  it('a wrong code is refused; the right one still works afterwards', async () => {
    const agent = request.agent(app.getHttpServer());
    await startSignIn(agent, LOTUS_MARKETER).expect(200);
    await sendCode(agent).expect(200);
    const code = mailer.codeFor(LOTUS_MARKETER);
    const wrong = code === '000000' ? '111111' : '000000';
    const refused = await enterCode(agent, wrong).expect(401);
    expect(refused.body.code).toBe('INVALID_CODE');
    await agent.get('/v1/session').expect(401);
    await enterCode(agent, code).expect(200);
    await agent.get('/v1/session').expect(200);
  });

  it('a code works once: using it again is refused', async () => {
    const server = app.getHttpServer();
    const first = await request(server)
      .post('/auth/sign-in/email')
      .set('Origin', ORIGIN)
      .send({ email: LOTUS_MARKETER, password: TEST_PASSWORD })
      .expect(200);
    // The cookie of the waiting sign-in, kept to replay it exactly as a browser would.
    const waiting = (first.headers['set-cookie'] as unknown as string[]).map((line) => line.split(';')[0]).join('; ');
    const verify = () =>
      request(server).post('/auth/two-factor/verify-otp').set('Origin', ORIGIN).set('Cookie', waiting);
    await request(server).post('/auth/two-factor/send-otp').set('Origin', ORIGIN).set('Cookie', waiting).send({}).expect(200);
    const code = mailer.codeFor(LOTUS_MARKETER);
    await verify().send({ code }).expect(200);
    const again = await verify().send({ code });
    expect(again.status).toBe(401);
    expect(again.headers['set-cookie'] ?? []).not.toEqual(
      expect.arrayContaining([expect.stringMatching(/session_token=[^;]+/)]),
    );
  });

  it('an expired code is refused', async () => {
    const agent = request.agent(app.getHttpServer());
    await startSignIn(agent, LOTUS_MARKETER).expect(200);
    await sendCode(agent).expect(200);
    await asAdmin((admin) =>
      admin.query(`UPDATE identity.verifications SET expires_at = now() - interval '1 minute' WHERE identifier LIKE '2fa-otp-%'`),
    );
    const response = await enterCode(agent, mailer.codeFor(LOTUS_MARKETER));
    expect(response.status).toBe(400);
    expect(response.body.code).toBe('OTP_HAS_EXPIRED');
  });

  it('after 5 wrong codes even the right code is refused; a new code is needed', async () => {
    const agent = request.agent(app.getHttpServer());
    await startSignIn(agent, LOTUS_MARKETER).expect(200);
    await sendCode(agent).expect(200);
    const code = mailer.codeFor(LOTUS_MARKETER);
    const wrong = code === '000000' ? '111111' : '000000';
    for (let attempt = 0; attempt < 5; attempt += 1) await enterCode(agent, wrong).expect(401);
    const locked = await enterCode(agent, code);
    expect(locked.status).not.toBe(200);
    await agent.get('/v1/session').expect(401);
  });

  it('10 wrong passwords lock that email for a while, even with the right password', async () => {
    const agent = request.agent(app.getHttpServer());
    for (let attempt = 0; attempt < 10; attempt += 1) await startSignIn(agent, LOTUS_MARKETER, 'wrong-password-1').expect(401);
    const response = await startSignIn(agent, LOTUS_MARKETER).expect(429);
    expect(response.body.code).toBe('TOO_MANY_ATTEMPTS');
  });

  it('the code email is in the person’s saved language', async () => {
    await asAdmin((admin) => admin.query(`UPDATE identity.users SET preferred_language = 'ar' WHERE email = $1`, [LOTUS_MARKETER]));
    try {
      const agent = request.agent(app.getHttpServer());
      await startSignIn(agent, LOTUS_MARKETER).expect(200);
      await sendCode(agent).expect(200);
      expect(mailer.lastTo(LOTUS_MARKETER)!.subject).toContain('رمز تسجيل الدخول');
      expect(mailer.lastTo(LOTUS_MARKETER)!.html).toContain('dir="rtl"');
    } finally {
      await asAdmin((admin) => admin.query(`UPDATE identity.users SET preferred_language = 'en' WHERE email = $1`, [LOTUS_MARKETER]));
    }
  });

  it('there is no public sign-up', async () => {
    const response = await request(app.getHttpServer())
      .post('/auth/sign-up/email')
      .set('Origin', ORIGIN)
      .send({ email: 'new@example.test', password: 'Long-enough-1', name: 'New' });
    expect(response.status).toBe(404);
  });

  it('every /v1 company endpoint needs a session (401)', async () => {
    const server = app.getHttpServer();
    for (const path of ['/v1/session', '/v1/company', '/v1/brands', '/v1/members', '/v1/invitations', '/v1/me/preferences']) {
      const response = await request(server).get(path).expect(401);
      expect(response.body.error.code).toBe('unauthorized');
    }
    await request(server).patch('/v1/company').send({ displayName: 'x' }).expect(401);
    await request(server).get('/health').expect(200);
  });

  it('signing out ends the session at once', async () => {
    const agent = await signedIn(app, mailer, LOTUS_OWNER);
    await agent.get('/v1/session').expect(200);
    await agent.post('/auth/sign-out').set('Origin', ORIGIN).send({}).expect(200);
    await agent.get('/v1/session').expect(401);
  });
});

describe('visitor address for attempt limits (M00-04, KNOWN_GAPS)', () => {
  it('comes from the connection, never from a header the caller sent', () => {
    const headers: Record<string, string> = { 'x-forwarded-for': '6.6.6.6', [CLIENT_IP_HEADER]: '7.7.7.7' };
    const req = { headers, socket: { remoteAddress: '::ffff:10.1.2.3' } };
    clientIpMiddleware(req as never, {} as never, () => {});
    expect(headers[CLIENT_IP_HEADER]).toBe('10.1.2.3');

    const noSocket: Record<string, string> = { [CLIENT_IP_HEADER]: '7.7.7.7' };
    clientIpMiddleware({ headers: noSocket, socket: {} } as never, {} as never, () => {});
    expect(noSocket[CLIENT_IP_HEADER]).toBeUndefined();
  });
});
