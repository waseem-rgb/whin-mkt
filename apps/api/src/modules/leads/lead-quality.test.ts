// M18-06 (WD-234): the lead quality check through the API (no network: the mail-server lookup is
// the fake one, where a domain with "nomail" has none). A good hand-added lead is graded A with its
// checks; a webhook lead with a junk name and a dead email domain is D and waits for a person (its
// automatic reply held); Check again; the grade filter; roles and companies.
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { signWebhookBody } from '../integrations/webhook-signature.js';
import { DESERT_OWNER, LOTUS_ID, LOTUS_MARKETER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { LeadAutoReplyService } from './lead-auto-reply.service.js';

const unique = () => Math.random().toString(36).slice(2, 8);

describe('Lead quality check (M18-06)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let marketer: request.Agent;
  let viewer: request.Agent;
  let desert: request.Agent;
  let kids: string;
  let source: { id: string; secret: string };
  const emails: string[] = [];
  const email = (name: string, domain = 'example.test') => {
    const value = `${name}-${unique()}@${domain}`;
    emails.push(value);
    return value;
  };
  function deliver(payload: object) {
    const body = JSON.stringify(payload);
    return request(app.getHttpServer())
      .post(`/v1/public/lead-sources/${source.id}`)
      .set('Content-Type', 'application/json')
      .set('Whinora-Signature', signWebhookBody([source.secret], body))
      .set('Idempotency-Key', `k-${unique()}`)
      .send(body);
  }

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    desert = await signedIn(app, mailer, DESERT_OWNER);
    const brands = (await owner.get('/v1/brands').expect(200)).body.items as { id: string; name: string }[];
    kids = brands.find((brand) => brand.name === 'Lotus Kids')!.id;
    const made = (await owner.post('/v1/lead-sources').send({ brandId: kids, kind: 'webhook', name: `Quality test ${unique()}` }).expect(201)).body;
    source = { id: made.id, secret: made.secret };
  });
  afterAll(async () => {
    await asAdmin(async (client) => {
      const made = (await client.query<{ id: string }>(`SELECT id FROM contacts.contacts WHERE tenant_id = $1 AND email = ANY($2::text[])`, [LOTUS_ID, emails])).rows.map((row) => row.id);
      await client.query('DELETE FROM leads.source_deliveries WHERE source_id = $1', [source.id]);
      await client.query('DELETE FROM leads.sources WHERE id = $1', [source.id]);
      await client.query('DELETE FROM pipeline.records WHERE contact_id = ANY($1::uuid[])', [made]);
      await client.query('DELETE FROM scoring.history WHERE contact_id = ANY($1::uuid[])', [made]);
      await client.query('DELETE FROM scoring.scores WHERE contact_id = ANY($1::uuid[])', [made]);
      await client.query(`UPDATE contacts.contacts SET status = 'archived' WHERE id = ANY($1::uuid[])`, [made]);
    });
    await app.close();
  });

  it('grades a complete hand-added lead A, with every check and its reason', async () => {
    const made = await marketer.post('/v1/leads/manual').send({ brandId: kids, firstName: 'Meera', lastName: 'Iyer', email: email('meera'), phone: '98765 12345', need: 'Uniforms', basis: 'service_reply_only' }).expect(201);
    const lead = (await viewer.get(`/v1/leads/${made.body.leadId}`).expect(200)).body;
    expect(lead.quality).toMatchObject({ grade: 'A', review: null });
    expect(lead.quality.checks.map((check: { id: string; result: string }) => `${check.id}:${check.result}`)).toEqual(expect.arrayContaining(['email:pass', 'phone:pass', 'name:pass', 'history:pass', 'need:pass']));
  });

  it('a junk webhook lead is D and waits for a person; its automatic reply is held', async () => {
    const made = (await deliver({ name: 'test', email: email('junk', 'nomail-domain.test') }).expect(200)).body;
    const lead = (await marketer.get(`/v1/leads/${made.leadId}`).expect(200)).body;
    expect(lead.quality).toMatchObject({ grade: 'D', review: 'pending' });
    expect(lead.quality.checks).toEqual(expect.arrayContaining([
      { id: 'email', result: 'fail', reason: 'email_no_mail_server' },
      { id: 'reachable', result: 'fail', reason: 'unreachable' },
      { id: 'name', result: 'fail', reason: 'name_junk' },
    ]));
    // Due now, but held: the job answers nothing for it.
    await asAdmin((client) => client.query(`UPDATE pipeline.records SET auto_reply_due_at = now() - interval '1 minute' WHERE id = $1`, [made.leadId]));
    await app.get(LeadAutoReplyService).runDue(LOTUS_ID, new Date(), made.leadId);
    const reply = (await asAdmin((client) => client.query('SELECT auto_reply FROM pipeline.records WHERE id = $1', [made.leadId]))).rows[0];
    expect(reply.auto_reply).toBeNull();

    // The grade filter.
    const ds = (await marketer.get('/v1/leads?grade=D').expect(200)).body.items as { id: string; quality: { grade: string } }[];
    expect(ds.some((item) => item.id === made.leadId)).toBe(true);
    expect(ds.every((item) => item.quality.grade === 'D')).toBe(true);
  });

  it('Check again works the grade out anew; roles and companies', async () => {
    const address = email('again');
    const made = (await deliver({ name: 'Ravi Kumar', email: address }).expect(200)).body;
    await asAdmin((client) => client.query(`UPDATE pipeline.records SET quality_grade = 'C', quality_score = 50 WHERE id = $1`, [made.leadId]));
    await viewer.post(`/v1/leads/${made.leadId}/quality`).expect(403);
    await desert.post(`/v1/leads/${made.leadId}/quality`).expect(404);
    const again = await marketer.post(`/v1/leads/${made.leadId}/quality`).expect(201);
    expect(again.body.quality.grade).not.toBe('C');
    expect(again.body.quality.review).toBeNull();
  });

  it('the review queue: D leads wait; Looks fine lets the reply go; Junk closes the lead (M18-07)', async () => {
    const fine = (await deliver({ name: 'asdf', email: email('fine', 'nomail-a.test') }).expect(200)).body;
    const junk = (await deliver({ name: 'qwerty', email: email('junk2', 'nomail-b.test') }).expect(200)).body;
    const overview = (await viewer.get('/v1/lead-quality').expect(200)).body;
    expect(overview).toMatchObject({ masked: true, canEdit: false });
    const queued = overview.queue.find((item: { id: string }) => item.id === fine.leadId);
    expect(queued).toMatchObject({ grade: 'D', source: 'webhook' });
    expect(queued.email).not.toContain('fine-');
    expect(queued.problems.map((problem: { reason: string }) => problem.reason)).toContain('name_junk');
    expect(overview.sources.find((row: { source: string }) => row.source === 'webhook').grades.D).toBeGreaterThan(0);

    await viewer.post(`/v1/lead-quality/${fine.leadId}/review`).send({ decision: 'fine' }).expect(403);
    await desert.post(`/v1/lead-quality/${fine.leadId}/review`).send({ decision: 'fine' }).expect(404);
    await marketer.post(`/v1/lead-quality/${fine.leadId}/review`).send({ decision: 'maybe' }).expect(400);
    expect((await marketer.post(`/v1/lead-quality/${fine.leadId}/review`).send({ decision: 'fine' }).expect(201)).body).toEqual({ review: 'approved' });
    expect((await marketer.post(`/v1/lead-quality/${fine.leadId}/review`).send({ decision: 'junk' }).expect(409)).body.error.code).toBe('lead_quality_decided');
    // Marked fine: the held reply is no longer held.
    await asAdmin((client) => client.query(`UPDATE pipeline.records SET auto_reply_due_at = now() - interval '1 minute' WHERE id = $1`, [fine.leadId]));
    await app.get(LeadAutoReplyService).runDue(LOTUS_ID, new Date(), fine.leadId);
    expect((await asAdmin((client) => client.query('SELECT auto_reply FROM pipeline.records WHERE id = $1', [fine.leadId]))).rows[0].auto_reply).not.toBeNull();

    await marketer.post(`/v1/lead-quality/${junk.leadId}/review`).send({ decision: 'junk' }).expect(201);
    const closed = (await marketer.get(`/v1/leads/${junk.leadId}`).expect(200)).body;
    expect(closed).toMatchObject({ status: 'lost', reason: 'Junk lead (quality check)', autoReply: null });
    expect(closed.quality).toMatchObject({ review: 'junk', reviewedByName: expect.any(String) });
    const after = (await marketer.get('/v1/lead-quality').expect(200)).body;
    expect(after.queue.find((item: { id: string }) => item.id === junk.leadId)).toBeUndefined();
    expect(after.sources.find((row: { source: string }) => row.source === 'webhook').junk).toBeGreaterThan(0);
    const audit = (await asAdmin((client) => client.query(`SELECT action FROM audit.entries WHERE record_type = 'pipeline_record' AND record_id = $1`, [junk.leadId]))).rows.map((row) => row.action);
    expect(audit).toContain('reject');
  });

  it('a hand-added D lead is graded but never held', async () => {
    const made = await marketer.post('/v1/leads/manual').send({ brandId: kids, firstName: 'test', email: email('hand', 'nomail-c.test'), basis: 'none' }).expect(201);
    const lead = (await marketer.get(`/v1/leads/${made.body.leadId}`).expect(200)).body;
    expect(lead.quality).toMatchObject({ grade: 'D', review: null });
  });
});

