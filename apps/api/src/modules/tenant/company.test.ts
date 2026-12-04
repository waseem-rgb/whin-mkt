import type { INestApplication } from '@nestjs/common';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DESERT_BLOOM_ID, DESERT_OWNER, LOTUS_ID, LOTUS_MARKETER, LOTUS_OWNER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { CountryPacksService } from '../country-packs/country-packs.service.js';

describe('company and brands (M00-04)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let marketer: request.Agent;
  let desertOwner: request.Agent;

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    desertOwner = await signedIn(app, mailer, DESERT_OWNER);
  });
  afterAll(async () => {
    await app.close();
  });

  it('country defaults (from the country packs, M00-11): India INR, Asia/Kolkata, April, lakh; UAE AED, Asia/Dubai, January, mainland', () => {
    const packs = new CountryPacksService();
    const countryDefaults = (code: string) => packs.companyDefaults(code);
    expect(countryDefaults('IN')).toEqual({
      currency: 'INR',
      timeZone: 'Asia/Kolkata',
      fiscalYearStartMonth: 4,
      jurisdiction: null,
      numberFormat: 'lakh',
    });
    expect(countryDefaults('AE')).toMatchObject({ currency: 'AED', timeZone: 'Asia/Dubai', fiscalYearStartMonth: 1, jurisdiction: 'mainland' });
  });

  it('every member can read the company, with country, currency, time zone and fiscal year', async () => {
    const response = await marketer.get('/v1/company').expect(200);
    expect(response.body).toMatchObject({
      id: LOTUS_ID,
      legalName: 'Lotus Retail Pvt Ltd',
      country: 'IN',
      currency: 'INR',
      timeZone: 'Asia/Kolkata',
      fiscalYearStartMonth: 4,
      jurisdiction: null,
      numberFormat: 'lakh',
    });
    const desert = await desertOwner.get('/v1/company').expect(200);
    expect(desert.body).toMatchObject({ country: 'AE', currency: 'AED', timeZone: 'Asia/Dubai', fiscalYearStartMonth: 1, jurisdiction: 'mainland' });
  });

  it('only an owner may edit the company (403 for a marketer)', async () => {
    const refused = await marketer.patch('/v1/company').send({ displayName: 'Hacked' }).expect(403);
    expect(refused.body.error.code).toBe('forbidden');

    const changed = await owner
      .patch('/v1/company')
      .send({ displayName: 'Lotus Retail India', currency: 'USD', timeZone: 'Asia/Dubai', fiscalYearStartMonth: 1, numberFormat: 'international' });
    expect(changed.body.error).toBeUndefined();
    expect(changed.body).toMatchObject({ displayName: 'Lotus Retail India', currency: 'USD', timeZone: 'Asia/Dubai', fiscalYearStartMonth: 1 });
    await owner
      .patch('/v1/company')
      .send({ displayName: 'Lotus Retail', currency: 'INR', timeZone: 'Asia/Kolkata', fiscalYearStartMonth: 4, numberFormat: 'lakh' })
      .expect(200);
  });

  it('checks every field and names each problem in the caller’s language', async () => {
    const response = await owner
      .patch('/v1/company')
      .set('Accept-Language', 'hi')
      .send({ legalName: '', currency: 'XYZ1', timeZone: 'Mars/Base', fiscalYearStartMonth: 13, country: 'AE', jurisdiction: 'difc' })
      .expect(400);
    const fields = Object.fromEntries(response.body.error.fields.map((field: { field: string; code: string }) => [field.field, field.code]));
    expect(fields).toEqual({
      legalName: 'field_required',
      currency: 'invalid_choice',
      timeZone: 'invalid_choice',
      fiscalYearStartMonth: 'invalid_choice',
      // The country is fixed after creation, and only UAE companies have a jurisdiction.
      country: 'invalid_choice',
      jurisdiction: 'invalid_choice',
    });
    // The signed-in person's saved language (English) wins over the browser's.
    expect(response.body.error.message).toBe('Some fields need attention.');
  });

  it('a UAE owner can set the jurisdiction (mainland, DIFC, ADGM)', async () => {
    await desertOwner.patch('/v1/company').send({ jurisdiction: 'difc' }).expect(200);
    await desertOwner.patch('/v1/company').send({ jurisdiction: 'free-zone' }).expect(400);
    const back = await desertOwner.patch('/v1/company').send({ jurisdiction: 'mainland' }).expect(200);
    expect(back.body.jurisdiction).toBe('mainland');
  });

  it('brands: list, create, rename, archive; names are unique in a company', async () => {
    const list = await marketer.get('/v1/brands').expect(200);
    // Other test files may leave archived brands behind; the seeded active ones are these two.
    const active = list.body.items.filter((brand: { status: string }) => brand.status === 'active');
    expect(active.map((brand: { name: string }) => brand.name)).toEqual(['Lotus Home', 'Lotus Kids']);

    await marketer.post('/v1/brands').send({ name: 'Lotus Garden' }).expect(403);
    const created = await owner.post('/v1/brands').send({ name: 'Lotus Garden', defaultLanguage: 'hi' }).expect(201);
    expect(created.body).toMatchObject({ name: 'Lotus Garden', defaultLanguage: 'hi', status: 'active' });

    const duplicate = await owner.post('/v1/brands').send({ name: 'lotus garden' }).expect(400);
    expect(duplicate.body.error.fields).toEqual([expect.objectContaining({ field: 'name', code: 'brand_name_taken' })]);
    await owner.post('/v1/brands').send({ name: '  ' }).expect(400);

    const renamed = await owner.patch(`/v1/brands/${created.body.id}`).send({ name: 'Lotus Outdoor' }).expect(200);
    expect(renamed.body.name).toBe('Lotus Outdoor');
    await marketer.patch(`/v1/brands/${created.body.id}`).send({ status: 'archived' }).expect(403);
    const archived = await owner.patch(`/v1/brands/${created.body.id}`).send({ status: 'archived' }).expect(200);
    expect(archived.body.status).toBe('archived');
    await marketer.get(`/v1/brands/${created.body.id}`).expect(200);
  });

  it('the last active brand can never be archived', async () => {
    const list = await desertOwner.get('/v1/brands').expect(200);
    const active = list.body.items.filter((brand: { status: string }) => brand.status === 'active');
    expect(active).toHaveLength(1);
    const refused = await desertOwner.patch(`/v1/brands/${active[0].id}`).send({ status: 'archived' }).expect(409);
    expect(refused.body.error.code).toBe('last_active_brand');

    // With a second brand, the first can go; then the second is the last one.
    const second = await desertOwner.post('/v1/brands').send({ name: 'Desert Bloom Home', defaultLanguage: 'ar' }).expect(201);
    await desertOwner.patch(`/v1/brands/${active[0].id}`).send({ status: 'archived' }).expect(200);
    await desertOwner.patch(`/v1/brands/${second.body.id}`).send({ status: 'archived' }).expect(409);
    await desertOwner.patch(`/v1/brands/${active[0].id}`).send({ status: 'active' }).expect(200);
    // Leave Desert Bloom with its one seeded brand: other files list Desert Bloom's brands, kits and channels.
    await asAdmin((client) => client.query(`DELETE FROM tenant.brands WHERE id = $1`, [second.body.id]));
  });

  it('tenant isolation: a Lotus person cannot read Desert Bloom’s company or brands even with their ids (404)', async () => {
    const desertBrands = await desertOwner.get('/v1/brands').expect(200);
    const desertBrandId = desertBrands.body.items[0].id;

    for (const agent of [owner, marketer]) {
      const company = await agent.get(`/v1/companies/${DESERT_BLOOM_ID}`).expect(404);
      expect(company.body.error.code).toBe('not_found');
      await agent.get(`/v1/brands/${desertBrandId}`).expect(404);
    }
    // Even an owner (who may change brands) cannot reach another company's brand.
    await owner.patch(`/v1/brands/${desertBrandId}`).send({ name: 'Taken over' }).expect(404);
    // Switching to a company you don't belong to is "not found" too.
    await owner.put('/v1/session/company').send({ companyId: DESERT_BLOOM_ID }).expect(404);
    // Their own company by id is found.
    await owner.get(`/v1/companies/${LOTUS_ID}`).expect(200);
    await owner.get('/v1/companies/not-an-id').expect(404);
    // Desert Bloom's brand list never shows Lotus brands.
    expect(desertBrands.body.items.map((brand: { name: string }) => brand.name)).not.toContain('Lotus Home');
  });
});
