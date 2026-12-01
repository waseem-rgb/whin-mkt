import type { INestApplication } from '@nestjs/common';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DESERT_BLOOM_ID, LOTUS_ID, LOTUS_OWNER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, signedIn } from '../../../test/test-app.js';

// M00 system test R1 CW-1 (one company per tab) and CW-2 (no caching of API answers).
describe('company per tab (R1 CW-1)', () => {
  const mailer = new RecordingMailer();
  let app: INestApplication;
  let owner: request.Agent;

  beforeAll(async () => {
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
  });
  afterAll(async () => {
    await asAdmin((client) =>
      client.query(`UPDATE identity.sessions SET active_tenant_id = $1 WHERE user_id = (SELECT id FROM identity.users WHERE email = $2)`, [LOTUS_ID, LOTUS_OWNER]),
    );
    await app.close();
  });

  it('a change from a page loaded for the open company goes through', async () => {
    const company = await owner.get('/v1/company').expect(200);
    await owner.patch('/v1/company').set('X-Company-Id', LOTUS_ID).send({ displayName: company.body.displayName }).expect(200);
  });

  it('a change from a page loaded for another company is refused: 409 company_changed, in the person\'s language', async () => {
    const refused = await owner.patch('/v1/company').set('X-Company-Id', DESERT_BLOOM_ID).set('Accept-Language', 'ar').send({ displayName: 'Changed' }).expect(409);
    expect(refused.body.error.code).toBe('company_changed');
    expect(refused.body.error.message).toMatch(/another company/);
    // Reading is never refused.
    await owner.get('/v1/company').set('X-Company-Id', DESERT_BLOOM_ID).expect(200);
    expect((await owner.get('/v1/company').expect(200)).body.displayName).not.toBe('Changed');
  });

  it('after leaving the open company no other one is taken silently: 409 company_left until the person switches', async () => {
    // As if the person was removed from the company the session had open.
    await asAdmin((client) =>
      client.query(`UPDATE identity.sessions SET active_tenant_id = $1 WHERE user_id = (SELECT id FROM identity.users WHERE email = $2)`, [DESERT_BLOOM_ID, LOTUS_OWNER]),
    );
    const refused = await owner.get('/v1/brands').expect(409);
    expect(refused.body.error.code).toBe('company_left');
    const session = await owner.get('/v1/session').expect(200);
    expect(session.body.company).toBeNull();
    expect(session.body.companies.map((item: { id: string }) => item.id)).toEqual([LOTUS_ID]);
    await owner.put('/v1/session/company').send({ companyId: LOTUS_ID }).expect(200);
    await owner.get('/v1/brands').expect(200);
  });

  it('R1 CW-2: every /v1 answer says no-store', async () => {
    const answers = [await owner.get('/v1/session').expect(200), await owner.get('/v1/members').expect(200), await owner.get('/v1/nothing-here')];
    for (const answer of answers) expect(answer.headers['cache-control']).toBe('no-store');
  });
});
