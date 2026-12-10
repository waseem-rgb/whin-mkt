// M18-03 (WD-232): the source passports through the API: every source with leads (or a
// passport) listed with its counts and status (missing, complete, review due), saving with the
// checks (a consent basis needs channels and words; proof is required), reviewed by and when,
// roles, audit and tenant isolation.
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DESERT_OWNER, LOTUS_ID, LOTUS_MARKETER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';

describe('Source passports (M18-03)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let marketer: request.Agent;
  let viewer: request.Agent;
  let desert: request.Agent;
  let kids: string;
  const emails: string[] = [];
  const clean = () => asAdmin((client) => client.query('DELETE FROM leads.source_passports'));

  beforeAll(async () => {
    await resetSignInLimits();
    await clean();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    desert = await signedIn(app, mailer, DESERT_OWNER);
    const brands = (await owner.get('/v1/brands').expect(200)).body.items as { id: string; name: string }[];
    kids = brands.find((brand) => brand.name === 'Lotus Kids')!.id;
  });
  afterAll(async () => {
    await clean();
    await asAdmin(async (client) => {
      const made = (await client.query<{ id: string }>(`SELECT id FROM contacts.contacts WHERE tenant_id = $1 AND email = ANY($2::text[])`, [LOTUS_ID, emails])).rows.map((row) => row.id);
      await client.query('DELETE FROM pipeline.records WHERE contact_id = ANY($1::uuid[])', [made]);
      await client.query('DELETE FROM scoring.history WHERE contact_id = ANY($1::uuid[])', [made]);
      await client.query('DELETE FROM scoring.scores WHERE contact_id = ANY($1::uuid[])', [made]);
      await client.query(`UPDATE contacts.contacts SET status = 'archived' WHERE id = ANY($1::uuid[])`, [made]);
    });
    await app.close();
  });

  it('lists the sources that brought leads, with no passport yet', async () => {
    const email = `passport-${Math.random().toString(36).slice(2, 8)}@example.test`;
    emails.push(email);
    await marketer.post('/v1/leads/manual').send({ brandId: kids, firstName: 'Zoya', email, basis: 'service_reply_only' }).expect(201);
    const list = await viewer.get('/v1/lead-passports').expect(200);
    const manual = list.body.items.find((item: { source: string }) => item.source === 'manual');
    expect(manual).toMatchObject({ status: 'missing', passport: null });
    expect(manual.leads90).toBeGreaterThan(0);
    expect(list.body.missing).toBeGreaterThan(0);
    expect(list.body.canEdit).toBe(false);
    expect((await owner.get('/v1/lead-passports').expect(200)).body.canEdit).toBe(true);
  });

  it('saves a passport with its checks, marks it reviewed and audits it', async () => {
    const bad = await owner.put('/v1/lead-passports/form').send({ basis: 'consent' }).expect(400);
    expect(bad.body.error.fields.map((field: { field: string }) => field.field).sort()).toEqual(['channels', 'proof', 'wording']);
    await owner.put('/v1/lead-passports/not_a_source').send({ basis: 'none', proof: 'x' }).expect(404);
    await owner.put('/v1/lead-passports/Bad-Code').send({ basis: 'none', proof: 'x' }).expect(404);
    await owner.put('/v1/lead-passports/form').send({ basis: 'consent', channels: ['email', 'fax'], wording: 'Yes', proof: 'x' }).expect(400);
    await marketer.put('/v1/lead-passports/form').send({ basis: 'none', proof: 'x' }).expect(403);

    const members = (await owner.get('/v1/leads/settings').expect(200)).body.members as { id: string }[];
    const saved = await owner
      .put('/v1/lead-passports/form')
      .send({ basis: 'consent', channels: ['email', 'whatsapp'], wording: 'Yes, Lotus may send me offers by email and WhatsApp.', proof: 'Form submissions with the words shown, kept in WHIN-MKT', ownerId: members[0]!.id })
      .expect(200);
    expect(saved.body).toMatchObject({ basis: 'consent', channels: ['email', 'whatsapp'], ownerId: members[0]!.id, reviewedByName: expect.any(String) });
    const list = await viewer.get('/v1/lead-passports').expect(200);
    expect(list.body.items.find((item: { source: string }) => item.source === 'form')).toMatchObject({ status: 'complete', passport: { proof: 'Form submissions with the words shown, kept in WHIN-MKT' } });

    // A reply-only source keeps no channels.
    const reply = await owner.put('/v1/lead-passports/missed_call').send({ basis: 'service_reply_only', channels: ['sms'], proof: 'Call log of the missed-call number' }).expect(200);
    expect(reply.body.channels).toEqual([]);

    // Older than 12 months: review due.
    await asAdmin((client) => client.query(`UPDATE leads.source_passports SET reviewed_at = now() - interval '400 days' WHERE source = 'missed_call'`));
    const due = await viewer.get('/v1/lead-passports').expect(200);
    expect(due.body.items.find((item: { source: string }) => item.source === 'missed_call').status).toBe('review_due');

    const audit = (await asAdmin((client) => client.query(`SELECT action FROM audit.entries WHERE record_type = 'lead_passport' AND record_label = 'form' AND tenant_id = $1`, [LOTUS_ID]))).rows;
    expect(audit.map((row) => row.action)).toContain('create');
    // Another company sees none of these.
    const other = await desert.get('/v1/lead-passports').expect(200);
    expect(other.body.items.find((item: { source: string; passport: unknown }) => item.source === 'form' && item.passport)).toBeUndefined();
  });
});
