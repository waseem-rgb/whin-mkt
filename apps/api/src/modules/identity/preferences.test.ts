import type { INestApplication } from '@nestjs/common';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AGENCY, DESERT_BLOOM_ID, LOTUS_ID, LOTUS_MARKETER } from '../../../test/sample-data.js';
import { createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';

describe('the person’s preferences and company switch (M00-04)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let marketer: request.Agent;

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    marketer = await signedIn(app, mailer, LOTUS_MARKETER);
  });
  afterAll(async () => {
    await app.close();
  });

  it('language, theme and Favourites are saved on the person and come back', async () => {
    const start = await marketer.get('/v1/me/preferences').expect(200);
    expect(start.body).toEqual({ language: 'en', theme: 'system', favourites: null });

    const saved = await marketer
      .put('/v1/me/preferences')
      .send({ language: 'ar', theme: 'dark', favourites: ['inbox', 'campaigns', 'inbox'] })
      .expect(200);
    expect(saved.body).toEqual({ language: 'ar', theme: 'dark', favourites: ['inbox', 'campaigns'] });

    // Saving one leaves the others alone.
    await marketer.put('/v1/me/preferences').send({ theme: 'light' }).expect(200);
    const session = await marketer.get('/v1/session').expect(200);
    expect(session.body.user).toMatchObject({ language: 'ar', theme: 'light', favourites: ['inbox', 'campaigns'] });

    // An empty list is a choice too; null goes back to the default list.
    await marketer.put('/v1/me/preferences').send({ favourites: [] }).expect(200);
    expect((await marketer.get('/v1/me/preferences')).body.favourites).toEqual([]);
    await marketer.put('/v1/me/preferences').send({ favourites: null }).expect(200);
    expect((await marketer.get('/v1/me/preferences')).body.favourites).toBeNull();
  });

  it('the API answers in the person’s saved language, whatever the browser says', async () => {
    const response = await marketer
      .put('/v1/me/preferences')
      .set('Accept-Language', 'en-GB')
      .send({ language: 'fr', theme: 'purple', favourites: ['<script>'] })
      .expect(400);
    expect(response.body.error.message).toBe('بعض الحقول تحتاج إلى مراجعة.');
    expect(response.headers['content-language']).toBe('ar');
    expect(response.body.error.fields.map((field: { field: string }) => field.field)).toEqual(['language', 'theme', 'favourites']);
    await marketer.put('/v1/me/preferences').send({ language: 'en' }).expect(200);
  });

  it('someone in two companies works in one at a time and can switch', async () => {
    const agency = await signedIn(app, mailer, AGENCY);
    const first = await agency.get('/v1/session').expect(200);
    expect(first.body.companies.map((company: { displayName: string; role: string }) => [company.displayName, company.role])).toEqual([
      ['Desert Bloom', 'agency'],
      ['Lotus Retail', 'agency'],
    ]);
    expect(first.body.company.id).toBe(DESERT_BLOOM_ID);
    const desertBrands = await agency.get('/v1/brands').expect(200);

    const switched = await agency.put('/v1/session/company').send({ companyId: LOTUS_ID }).expect(200);
    expect(switched.body.company.id).toBe(LOTUS_ID);
    const lotus = await agency.get('/v1/company').expect(200);
    expect(lotus.body.displayName).toBe('Lotus Retail');
    const lotusBrands = await agency.get('/v1/brands').expect(200);
    expect(lotusBrands.body.items).not.toEqual(desertBrands.body.items);
    // The other company is now out of reach by id.
    await agency.get(`/v1/companies/${DESERT_BLOOM_ID}`).expect(404);
    // An agency person is not an owner.
    await agency.patch('/v1/company').send({ displayName: 'x' }).expect(403);
  });
});
