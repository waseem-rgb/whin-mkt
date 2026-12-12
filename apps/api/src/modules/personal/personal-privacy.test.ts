// M26 review fix (issue 3): erasure and the personalisation tables. A person's decisions stay counted
// but lose the link to them and their context (WD-351); when each pop-up was last given to them goes;
// another person's rows are not touched.
import type { INestApplication } from '@nestjs/common';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LOTUS_ID, LOTUS_OWNER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';

const unique = () => Math.random().toString(36).slice(2, 8);

describe('M26 personalisation data and erasure', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let home: string;

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    home = ((await owner.get('/v1/brands').expect(200)).body.items as { id: string; name: string }[]).find((brand) => brand.name === 'Lotus Home')!.id;
  }, 60_000);

  afterAll(async () => {
    await app?.close();
  });

  it('an erasure unlinks the person from their decisions (kept as counts, no context) and deletes their pop-up records', async () => {
    const person = async () => {
      const id = (await owner.post('/v1/contacts').send({ firstName: 'Erase', email: `erase.${unique()}@example.in`, brandIds: [home] }).expect(201)).body.id as string;
      await owner.post(`/v1/contacts/${id}/consent`).send({ purpose: 'profiling', status: 'given' }).expect(201);
      return id;
    };
    const [gone, stays] = [await person(), await person()];
    const placementId = await asAdmin(async (admin) => {
      const placement = (await admin.query<{ id: string }>(`INSERT INTO personal.placements (tenant_id, brand_id, name, kind, page) VALUES ($1, $2, $3, 'product_sort', '/shop') RETURNING id`, [LOTUS_ID, home, `Erase ${unique()}`])).rows[0]!.id;
      for (const contactId of [gone, stays]) {
        await admin.query(
          `INSERT INTO personal.decisions (tenant_id, brand_id, kind, subject_id, contact_id, arm, choice, channel, context, latency_ms, decided_at, evaluated_at, converted_at, revenue)
           VALUES ($1, $2, 'page', $3, $4, 'personal', 'sorted', 'sdk', '{"band":"high","city":"Pune"}', 2, now() - interval '9 days', now(), now() - interval '8 days', 900)`,
          [LOTUS_ID, home, placement, contactId],
        );
        await admin.query(`INSERT INTO personal.popup_given (tenant_id, placement_id, contact_id) VALUES ($1, $2, $3)`, [LOTUS_ID, placement, contactId]);
      }
      return placement;
    });
    const request = (await owner.post('/v1/privacy/requests').send({ contactId: gone, type: 'erasure', receivedVia: 'email' }).expect(201)).body;
    await owner.post(`/v1/privacy/requests/${request.id}/erase`).send({ confirm: 'ERASE' }).expect(200);
    const after = await asAdmin(async (admin) => ({
      decisions: (await admin.query(`SELECT contact_id, context, converted_at IS NOT NULL AS bought, revenue::text FROM personal.decisions WHERE subject_id = $1 ORDER BY contact_id NULLS FIRST`, [placementId])).rows,
      popups: (await admin.query(`SELECT contact_id FROM personal.popup_given WHERE placement_id = $1`, [placementId])).rows.map((row) => row.contact_id),
      anyLeft: (await admin.query(`SELECT (SELECT count(*) FROM personal.decisions WHERE contact_id = $1) + (SELECT count(*) FROM personal.popup_given WHERE contact_id = $1) AS n`, [gone])).rows[0].n,
    }));
    // The erased person's decision stays as a count, without them or their context.
    expect(after.decisions).toEqual([
      { contact_id: null, context: {}, bought: true, revenue: '900.00' },
      { contact_id: stays, context: { band: 'high', city: 'Pune' }, bought: true, revenue: '900.00' },
    ]);
    expect(after.popups).toEqual([stays]);
    expect(Number(after.anyLeft)).toBe(0);
  });
});
