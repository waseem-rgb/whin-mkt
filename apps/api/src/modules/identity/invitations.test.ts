import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AGENCY, LOTUS_MARKETER, LOTUS_OWNER, TEST_PASSWORD } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, ORIGIN, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';

describe('inviting people by email (M00-04)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
  });
  afterAll(async () => {
    await app.close();
  });
  beforeEach(resetSignInLimits);

  const server = () => request(app.getHttpServer());

  it('invite → email → accept with name and password → member with that role, who can sign in', async () => {
    const email = 'new.marketer@lotusretail.test';
    const created = await owner.post('/v1/invitations').send({ email: ' New.Marketer@LotusRetail.test ', role: 'marketer' }).expect(201);
    expect(created.body).toMatchObject({ email, role: 'marketer', expired: false, invitedBy: 'Priya Sharma' });
    const days = (Date.parse(created.body.expiresAt) - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(6.9);
    expect(days).toBeLessThanOrEqual(7.001); // DB clock may run slightly ahead of the test clock

    const message = mailer.lastTo(email)!;
    expect(message.subject).toBe('Priya Sharma invited you to Lotus Retail on WHIN-MKT');
    const token = mailer.tokenFor(email);
    // Only a hash of the token is stored.
    const stored = await asAdmin((admin) => admin.query('SELECT token_hash FROM identity.invitations WHERE email = $1', [email]));
    expect(stored.rows[0].token_hash).not.toContain(token.split('.')[1]);

    const pending = await owner.get('/v1/invitations').expect(200);
    expect(pending.body.items.map((item: { email: string }) => item.email)).toContain(email);

    const preview = await server().get('/v1/invitation').query({ token }).expect(200);
    expect(preview.body).toEqual({ email, companyName: 'Lotus Retail', role: 'marketer', hasAccount: false });

    const tooShort = await server().post('/v1/invitation/accept').set('Origin', ORIGIN).send({ token, name: '', password: 'short' }).expect(400);
    expect(tooShort.body.error.fields.map((field: { code: string }) => field.code)).toEqual(['field_required', 'password_too_short']);

    await server()
      .post('/v1/invitation/accept').set('Origin', ORIGIN)
      .set('Accept-Language', 'hi-IN')
      .send({ token, name: 'Neha Rao', password: 'A-good-password-1' })
      .expect(200);

    const members = await owner.get('/v1/members').expect(200);
    expect(members.body.items).toContainEqual(expect.objectContaining({ email, name: 'Neha Rao', role: 'marketer' }));
    const afterwards = await owner.get('/v1/invitations').expect(200);
    expect(afterwards.body.items.map((item: { email: string }) => item.email)).not.toContain(email);

    const neha = await signedIn(app, mailer, email, 'A-good-password-1');
    const session = await neha.get('/v1/session').expect(200);
    expect(session.body).toMatchObject({ role: 'marketer', company: { displayName: 'Lotus Retail' } });
    // The language of the accept page becomes the person's language (the code email was in Hindi).
    expect(session.body.user.language).toBe('hi');
    expect(mailer.lastTo(email)!.subject).toContain('साइन-इन कोड');
  });

  it('an invitation works once: using it again is refused', async () => {
    const email = 'once@lotusretail.test';
    await owner.post('/v1/invitations').send({ email, role: 'viewer' }).expect(201);
    const token = mailer.tokenFor(email);
    await server().post('/v1/invitation/accept').set('Origin', ORIGIN).send({ token, name: 'Once', password: 'A-good-password-1' }).expect(200);
    const again = await server().post('/v1/invitation/accept').set('Origin', ORIGIN).send({ token, name: 'Twice', password: 'Another-password-2' }).expect(409);
    expect(again.body.error.code).toBe('invitation_used');
    await server().get('/v1/invitation').query({ token }).expect(409);
  });

  it('an expired invitation is refused; resending gives a new link and 7 more days', async () => {
    const email = 'late@lotusretail.test';
    const created = await owner.post('/v1/invitations').send({ email, role: 'viewer' }).expect(201);
    const oldToken = mailer.tokenFor(email);
    await asAdmin((admin) => admin.query(`UPDATE identity.invitations SET expires_at = now() - interval '1 hour' WHERE email = $1`, [email]));
    const expired = await server().post('/v1/invitation/accept').set('Origin', ORIGIN).send({ token: oldToken, name: 'Late', password: 'A-good-password-1' }).expect(410);
    expect(expired.body.error.code).toBe('invitation_expired');
    const listed = await owner.get('/v1/invitations').expect(200);
    expect(listed.body.items.find((item: { email: string }) => item.email === email).expired).toBe(true);

    await owner.post(`/v1/invitations/${created.body.id}/resend`).expect(201);
    const newToken = mailer.tokenFor(email);
    expect(newToken).not.toBe(oldToken);
    await server().get('/v1/invitation').query({ token: oldToken }).expect(404);
    await server().post('/v1/invitation/accept').set('Origin', ORIGIN).send({ token: newToken, name: 'Late', password: 'A-good-password-1' }).expect(200);
  });

  it('a cancelled invitation no longer works', async () => {
    const email = 'cancelled@lotusretail.test';
    const created = await owner.post('/v1/invitations').send({ email, role: 'viewer' }).expect(201);
    const token = mailer.tokenFor(email);
    await owner.delete(`/v1/invitations/${created.body.id}`).expect(204);
    const refused = await server().get('/v1/invitation').query({ token }).expect(404);
    expect(refused.body.error.code).toBe('invitation_invalid');
    await owner.delete(`/v1/invitations/${created.body.id}`).expect(404);
  });

  it('made-up tokens are refused', async () => {
    for (const token of ['', 'abc', 'a1e00000-0000-4000-8000-000000000002.nope', `${'x'.repeat(300)}`]) {
      await server().get('/v1/invitation').query({ token }).expect(404);
    }
  });

  it('someone who already has an account confirms with their own password', async () => {
    // The agency person belongs to Lotus already: invite a person with an account elsewhere.
    const desertOwner = 'owner@desertbloom.test';
    await owner.post('/v1/invitations').send({ email: desertOwner, role: 'viewer' }).expect(201);
    const token = mailer.tokenFor(desertOwner);
    const preview = await server().get('/v1/invitation').query({ token }).expect(200);
    expect(preview.body.hasAccount).toBe(true);
    const wrong = await server().post('/v1/invitation/accept').set('Origin', ORIGIN).send({ token, password: 'not-my-password' }).expect(400);
    expect(wrong.body.error.fields).toEqual([expect.objectContaining({ field: 'password', code: 'wrong_password' })]);
    await server().post('/v1/invitation/accept').set('Origin', ORIGIN).send({ token, password: TEST_PASSWORD }).expect(200);
    const layla = await signedIn(app, mailer, desertOwner);
    const session = await layla.get('/v1/session').expect(200);
    expect(session.body.companies.map((company: { displayName: string }) => company.displayName).sort()).toEqual([
      'Desert Bloom',
      'Lotus Retail',
    ]);
    // Clean up (M10 wave 2): Layla must not stay a member of Lotus Retail, or later files (the roles
    // tests: "a member of another company is not found") see her as Lotus's member.
    const userId = (await owner.get('/v1/members').expect(200)).body.items.find((item: { email: string }) => item.email === desertOwner).userId;
    await owner.delete(`/v1/members/${userId}`).expect(204);
    const after = await layla.get('/v1/session').expect(200);
    expect(after.body.companies.map((company: { displayName: string }) => company.displayName)).toEqual(['Desert Bloom']);
  });

  it('checks the email and role; refuses members and second open invitations', async () => {
    const bad = await owner.post('/v1/invitations').send({ email: 'not-an-email', role: 'boss' }).expect(400);
    expect(bad.body.error.fields.map((field: { code: string }) => field.code)).toEqual(['invalid_email', 'invalid_choice']);
    const member = await owner.post('/v1/invitations').send({ email: AGENCY, role: 'viewer' }).expect(400);
    expect(member.body.error.fields[0].code).toBe('already_member');
    await owner.post('/v1/invitations').send({ email: 'twice@lotusretail.test', role: 'viewer' }).expect(201);
    const twice = await owner.post('/v1/invitations').send({ email: 'twice@lotusretail.test', role: 'viewer' }).expect(400);
    expect(twice.body.error.fields[0].code).toBe('already_invited');
  });

  it('only an owner may invite or see invitations; every member sees the members', async () => {
    const marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    await marketer.post('/v1/invitations').send({ email: 'x@lotusretail.test', role: 'viewer' }).expect(403);
    await marketer.get('/v1/invitations').expect(403);
    const members = await marketer.get('/v1/members').expect(200);
    expect(members.body.items.map((item: { email: string }) => item.email)).toContain(LOTUS_OWNER);
  });

  it('wrong passwords when confirming an invitation count towards the sign-in lock', async () => {
    const email = 'owner@desertbloom.test';
    // Desert Bloom invites Lotus's marketer, who already has an account and confirms with a password.
    const marketer = 'marketer@lotusretail.test';
    const desertOwner = await signedIn(app, mailer, email);
    await desertOwner.post('/v1/invitations').send({ email: marketer, role: 'viewer' }).expect(201);
    const token = mailer.tokenFor(marketer);
    for (let attempt = 0; attempt < 10; attempt += 1) {
      await server().post('/v1/invitation/accept').set('Origin', ORIGIN).send({ token, password: `wrong-password-${attempt}` }).expect(400);
    }
    // Now locked: even the right password is refused, here and at sign-in.
    await server().post('/v1/invitation/accept').set('Origin', ORIGIN).send({ token, password: TEST_PASSWORD }).expect(429);
    const signIn = await request(app.getHttpServer())
      .post('/auth/sign-in/email')
      .set('Origin', ORIGIN)
      .send({ email: marketer, password: TEST_PASSWORD })
      .expect(429);
    expect(signIn.body.code).toBe('TOO_MANY_ATTEMPTS');
  });

  it('two invitations for one new email accepted at the same moment never fail with a 500', async () => {
    const email = 'twin@example.test';
    const desertOwner = await signedIn(app, mailer, 'owner@desertbloom.test');
    await owner.post('/v1/invitations').send({ email, role: 'viewer' }).expect(201);
    const lotusToken = mailer.tokenFor(email);
    await desertOwner.post('/v1/invitations').send({ email, role: 'viewer' }).expect(201);
    const desertToken = mailer.tokenFor(email);
    const accept = (token: string) =>
      server().post('/v1/invitation/accept').set('Origin', ORIGIN).send({ token, name: 'Twin', password: 'A-good-password-1' });
    const answers = await Promise.all([accept(lotusToken), accept(desertToken)]);
    for (const answer of answers) expect([200, 409]).toContain(answer.status);
    expect(answers.some((answer) => answer.status === 200)).toBe(true);
    const { rows } = await asAdmin((admin) => admin.query('SELECT count(*)::int AS n FROM identity.users WHERE email = $1', [email]));
    expect(rows[0].n).toBe(1);
  });
});
