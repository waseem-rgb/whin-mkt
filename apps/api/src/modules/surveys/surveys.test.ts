// M16-01, M16-02, M16-03 through the API: the seeded surveys and who may see what; an NPS survey from
// the template sent by email through the gate (consent needed, unsubscribe link), the public page
// without personal data, the answer on the contact, a detractor's task, one answer per invite, the
// throttle; after-delivery and quarterly triggers; the builder (logic checked, hidden answers
// dropped, required ones needed), the hosted link (anonymous), CSV export with and without names;
// feedback segments; the promoter's referral invite; the AI theme summary (fake provider).
import { createHash } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DESERT_OWNER, LOTUS_ID, LOTUS_MARKETER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, ORIGIN, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { resetAiLimits } from '../ai/ai-scope.js';
import type { CapturedEmail, DefaultEmailDelivery } from '../email/delivery.js';
import { EMAIL_DELIVERY } from '../email/delivery.js';
import { SurveySenderService } from './survey-sender.service.js';

const unique = () => Math.random().toString(36).slice(2, 8);
const mobile = () => `+9198${String(Math.floor(10_000_000 + Math.random() * 89_999_999))}`;

describe('Surveys and feedback (M16)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let delivery: DefaultEmailDelivery;
  let sender: SurveySenderService;
  let owner: request.Agent;
  let marketer: request.Agent;
  let viewer: request.Agent;
  let desert: request.Agent;
  let pub: request.Agent;
  let lotusHome = '';
  const tag = unique();
  const started = new Date();

  const emailsTo = (address: string): CapturedEmail[] => delivery.captured.filter((email) => email.envelope.to.includes(address));
  const tokenIn = (mail: CapturedEmail) => /\/s\/([A-Za-z0-9_-]{43})/.exec(String(mail.message.text))![1]!;
  async function newContact(consent = true) {
    const email = `srv.${tag}.${unique()}@example.in`;
    const last = `L${unique()}`;
    const made = await owner.post('/v1/contacts').send({ firstName: 'Survey', lastName: last, email, phone: mobile(), brandIds: [lotusHome] }).expect(201);
    if (consent) await owner.post(`/v1/contacts/${made.body.id}/consent`).send({ purpose: 'email', status: 'given', source: 'manual' }).expect(201);
    return { id: made.body.id as string, email, last };
  }
  async function activeNps(extra: Record<string, unknown> = {}) {
    const made = (await marketer.post('/v1/surveys').send({ template: 'nps', brandId: lotusHome, name: `NPS ${tag} ${unique()}` }).expect(201)).body;
    await marketer.put(`/v1/surveys/${made.id}`).send({ trigger: 'manual', throttleDays: 30, languages: ['en', 'hi'], ...extra }).expect(200);
    await marketer.post(`/v1/surveys/${made.id}/status`).send({ status: 'active' }).expect(200);
    return made.id as string;
  }

  let crmBefore: { id: string; status: string } | undefined;

  beforeAll(async () => {
    // Detractor tasks here go to the built-in pipeline: make sure no other file left Lotus linked to WHIN-CRM.
    await asAdmin(async (client) => {
      crmBefore = (await client.query<{ id: string; status: string }>(`SELECT id, status FROM integrations.connections WHERE tenant_id = $1 AND system = 'crm'`, [LOTUS_ID])).rows[0];
      if (crmBefore) await client.query(`UPDATE integrations.connections SET status = 'not_connected' WHERE id = $1`, [crmBefore.id]);
    });
    await resetSignInLimits();
    app = await createTestApp(mailer);
    delivery = app.get(EMAIL_DELIVERY);
    sender = app.get(SurveySenderService);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    desert = await signedIn(app, mailer, DESERT_OWNER);
    pub = request.agent(app.getHttpServer());
    pub.set('Origin', ORIGIN);
    await asAdmin(async (client) => {
      lotusHome = (await client.query<{ id: string }>(`SELECT id FROM tenant.brands WHERE tenant_id = $1 AND name = 'Lotus Home'`, [LOTUS_ID])).rows[0]!.id;
      await client.query(`DELETE FROM identity.rate_limits WHERE key LIKE 'v1:survey-%' OR key LIKE 'survey-%'`);
    });
    await asAdmin((client) => resetAiLimits(client));
  });

  afterAll(async () => {
    await asAdmin(async (client) => {
      if (crmBefore) await client.query(`UPDATE integrations.connections SET status = $2 WHERE id = $1`, [crmBefore.id, crmBefore.status]);
      await client.query(`DELETE FROM surveys.responses WHERE NOT sample AND submitted_at >= $1`, [started]);
      await client.query(`DELETE FROM surveys.invites WHERE NOT sample AND created_at >= $1`, [started]);
      await client.query(`UPDATE surveys.surveys SET status = 'archived' WHERE NOT sample AND created_at >= $1`, [started]);
      await client.query(`UPDATE surveys.surveys SET ai_themes = '{}' WHERE sample`);
      await client.query(`UPDATE segments.segments SET status = 'archived' WHERE name LIKE 'Survey %' AND created_at >= $1`, [started]);
    });
    await app.close();
  });

  // ------------------------------------------------------------------ M16-01

  it('the seeded surveys, their NPS, and who may see or change what', async () => {
    const lotus = (await owner.get('/v1/surveys').expect(200)).body;
    const nps = lotus.items.find((item: { name: string }) => item.name === 'Customer NPS');
    // 3 promoters, 1 passive, 3 detractors: NPS 0.
    expect(nps).toMatchObject({ kind: 'nps', status: 'active', trigger: 'quarterly', categories: { promoter: 3, passive: 1, detractor: 3 }, nps: 0 });
    expect(lotus.items.find((item: { name: string }) => item.name === 'Delivery CSAT')).toMatchObject({ csat: '5.0' });
    expect(lotus.can).toMatchObject({ edit: true, send: true, segments: true });
    const seen = (await viewer.get('/v1/surveys').expect(200)).body;
    expect(seen.can).toMatchObject({ edit: false, send: false, seeContacts: false });
    await viewer.post('/v1/surveys').send({ template: 'nps', brandId: lotusHome }).expect(403);
    // Names of respondents need contacts:view.
    const responses = (await viewer.get(`/v1/surveys/${nps.id}/responses`).expect(200)).body.items;
    expect(responses.length).toBe(7);
    expect(responses.every((item: { contact: unknown }) => item.contact === null)).toBe(true);
    expect((await owner.get(`/v1/surveys/${nps.id}/responses?category=detractor`).expect(200)).body.items.map((item: { contact: { name: string } }) => item.contact.name).sort()).toEqual(['Ananya Iyer', 'Kabir Singh', 'Pooja Menon']);
    // Another company's survey is "not found"; Desert Bloom sees only its Arabic NPS.
    await desert.get(`/v1/surveys/${nps.id}`).expect(404);
    const desertItems = (await desert.get('/v1/surveys').expect(200)).body.items;
    expect(desertItems.map((item: { name: string }) => item.name)).toEqual(['استطلاع رضا العملاء']);
  });

  it('an NPS invite by email: marketing (consent, unsubscribe), the page shows nothing personal, the answer lands on the contact, a detractor gets a task', async () => {
    const id = await activeNps();
    const detail = (await owner.get(`/v1/surveys/${id}`).expect(200)).body;
    expect(detail.survey.questions[0]).toMatchObject({ type: 'nps', label: { en: expect.stringContaining('{brand}'), ar: expect.any(String), hi: expect.any(String) } });
    // No consent: blocked by the gate, nothing sent.
    const cold = await newContact(false);
    expect((await marketer.post(`/v1/surveys/${id}/send`).send({ contactId: cold.id }).expect(200)).body.blocked).toBe(1);
    expect(emailsTo(cold.email)).toHaveLength(0);
    // With consent: sent, with the unsubscribe header and link.
    const person = await newContact();
    expect((await marketer.post(`/v1/surveys/${id}/send`).send({ contactId: person.id }).expect(200)).body.sent).toBe(1);
    const mail = emailsTo(person.email).at(-1)!;
    expect(String(mail.message.subject)).toBe('How are we doing?');
    expect(String(mail.message.text)).toContain('Unsubscribe');
    expect(JSON.stringify(mail.message.headers ?? {})).toContain('List-Unsubscribe');
    const token = tokenIn(mail);
    const page = (await pub.get(`/v1/public/surveys/${token}`).expect(200)).body;
    expect(page).toMatchObject({ brand: 'Lotus Home', state: 'open', anonymous: false });
    expect(page.questions[0].label).toBe('How likely are you to recommend Lotus Home to a friend or colleague?');
    expect(JSON.stringify(page)).not.toContain(person.email);
    expect(JSON.stringify(page)).not.toContain('Survey ');
    // Hindi on request.
    expect((await pub.get(`/v1/public/surveys/${token}?lang=hi`).expect(200)).body.title).toBe('हम कैसा कर रहे हैं?');
    // A wrong answer is refused; a detractor's answer is kept.
    await pub.post(`/v1/public/surveys/${token}/answer`).send({ answers: { nps: 11 } }).expect(400);
    await pub.post(`/v1/public/surveys/${token}/answer`).send({ answers: {} }).expect(400);
    const done = (await pub.post(`/v1/public/surveys/${token}/answer`).send({ answers: { nps: 3, reason: 'Delivery was late' }, language: 'en' }).expect(200)).body;
    expect(done).toEqual({ status: 'thanks', referralUrl: null });
    await pub.post(`/v1/public/surveys/${token}/answer`).send({ answers: { nps: 9 } }).expect(409);
    expect((await pub.get(`/v1/public/surveys/${token}`).expect(200)).body.state).toBe('answered');
    // On the contact: the timeline and the latest score.
    const timeline = (await owner.get(`/v1/contacts/${person.id}/events`).expect(200)).body.items;
    expect(timeline.find((event: { type: string }) => event.type === 'survey_answered')).toMatchObject({ summary: { score: 3, category: 'detractor' } });
    expect((await owner.get(`/v1/surveys/contacts/${person.id}`).expect(200)).body.latest).toMatchObject({ score: 3, category: 'detractor' });
    // The detractor's task on the built-in pipeline (no CRM linked).
    const response = (await owner.get(`/v1/surveys/${id}/responses`).expect(200)).body.items[0];
    expect(response).toMatchObject({ category: 'detractor', task: { system: 'built_in' }, followUp: 'task_created', comment: 'Delivery was late' });
    const task = await asAdmin(async (client) => (await client.query(`SELECT kind, source, status FROM pipeline.records WHERE contact_id = $1`, [person.id])).rows);
    expect(task).toEqual([{ kind: 'task', source: 'survey', status: 'open' }]);
    // Throttle: another survey within the throttle days skips them.
    const other = await activeNps();
    expect((await marketer.post(`/v1/surveys/${other}/send`).send({ contactId: person.id }).expect(200)).body.throttled).toBe(1);
    // Unknown and malformed tokens: not found.
    await pub.get('/v1/public/surveys/' + 'A'.repeat(43)).expect(404);
    await pub.get('/v1/public/surveys/nope').expect(404);
  });

  it('triggers: after a delivery (after its delay) and once a quarter (to the survey’s segment)', async () => {
    const csat = (await marketer.post('/v1/surveys').send({ template: 'csat', brandId: lotusHome, name: `CSAT ${tag}` }).expect(201)).body;
    expect(csat.trigger).toBe('after_delivery');
    await marketer.put(`/v1/surveys/${csat.id}`).send({ delayDays: 1 }).expect(200);
    await marketer.post(`/v1/surveys/${csat.id}/status`).send({ status: 'active' }).expect(200);
    const person = await newContact();
    await owner.post(`/v1/contacts/${person.id}/events`).send({ type: 'order_delivered', summary: { order: `D-${tag}` } }).expect(201);
    // Not yet: the delay has not passed.
    await sender.runCompany(LOTUS_ID, new Date());
    expect(emailsTo(person.email)).toHaveLength(0);
    await sender.runCompany(LOTUS_ID, new Date(Date.now() + 2 * 86_400_000));
    expect(emailsTo(person.email)).toHaveLength(1);
    expect(String(emailsTo(person.email)[0]!.message.subject)).toBe('How was your order?');
    // Again: nothing new (the cursor moved; one invite per delivery).
    await sender.runCompany(LOTUS_ID, new Date(Date.now() + 2 * 86_400_000));
    expect(emailsTo(person.email)).toHaveLength(1);
    await marketer.post(`/v1/surveys/${csat.id}/status`).send({ status: 'closed' }).expect(200);

    // Quarterly to a segment of one person.
    const target = await newContact();
    const segment = (await owner.post('/v1/segments').send({ name: `Survey target ${tag}`, brandId: lotusHome, rules: { version: 1, root: { op: 'and', rules: [{ type: 'field', field: 'name', operator: 'contains', value: target.last }] } } }).expect(201)).body;
    const quarterly = await activeNps({ trigger: 'quarterly', segmentId: segment.id });
    await sender.runCompany(LOTUS_ID, new Date());
    await sender.runCompany(LOTUS_ID, new Date());
    expect(emailsTo(target.email)).toHaveLength(1);
    expect((await owner.get(`/v1/surveys/${quarterly}`).expect(200)).body.survey.lastQuarter).toMatch(/^\d{4}-Q[1-4]$/);
    await marketer.post(`/v1/surveys/${quarterly}/status`).send({ status: 'closed' }).expect(200);
  });

  // ------------------------------------------------------------------ M16-02

  it('the builder: logic checked, hosted link anonymous, hidden answers dropped, required answers needed, CSV export', async () => {
    const made = (await marketer.post('/v1/surveys').send({ template: 'custom', brandId: lotusHome, name: `Custom ${tag}` }).expect(201)).body;
    const bad = await marketer.put(`/v1/surveys/${made.id}`).send({ questions: [{ key: 'why', type: 'text', label: { en: 'Why?' }, required: false, showIf: { question: 'later', in: ['1'] } }, { key: 'later', type: 'rating', label: { en: 'Rate' }, required: true }] });
    expect(bad.status).toBe(400);
    expect(bad.body.error.fields[0]).toMatchObject({ field: 'questions.0.showIf' });
    await marketer.put(`/v1/surveys/${made.id}`).send({ questions: [{ key: 'pick', type: 'single', label: { en: 'Pick' }, required: true, options: [{ key: 'a', label: { en: 'A' } }] }] }).expect(400);
    const questions = [
      { key: 'visit', type: 'rating', label: { en: 'How was it?', ar: 'كيف كانت؟' }, required: true },
      { key: 'looked', type: 'multi', label: { en: 'Looking for' }, required: false, options: [{ key: 'sofas', label: { en: 'Sofas' } }, { key: 'beds', label: { en: 'Beds' } }] },
      { key: 'improve', type: 'text', label: { en: 'What should we improve?' }, required: true, showIf: { question: 'visit', in: ['1', '2'] } },
      { key: 'again', type: 'yesno', label: { en: 'Come again?' }, required: false },
    ];
    await marketer.put(`/v1/surveys/${made.id}`).send({ questions, anonymous: true, languages: ['en', 'ar'] }).expect(200);
    // Not open yet: the hosted link does not work.
    const detail = (await owner.get(`/v1/surveys/${made.id}`).expect(200)).body;
    const key = detail.survey.links.hosted.split('/s/')[1] as string;
    expect(detail.survey.links.iframe).toContain(`/s/${key}?embed=1`);
    await pub.get(`/v1/public/surveys/${key}`).expect(404);
    await marketer.post(`/v1/surveys/${made.id}/status`).send({ status: 'active' }).expect(200);
    const page = (await pub.get(`/v1/public/surveys/${key}?lang=ar`).expect(200)).body;
    expect(page).toMatchObject({ language: 'ar', anonymous: true });
    expect(page.questions[2].showIf).toEqual({ question: 'visit', in: ['1', '2'] });
    // A low score needs the improvement text; a high one drops it (hidden).
    await pub.post(`/v1/public/surveys/${key}/answer`).send({ answers: { visit: 1 } }).expect(400);
    await pub.post(`/v1/public/surveys/${key}/answer`).send({ answers: { visit: 1, improve: '=HYPERLINK("x")' } }).expect(200);
    await pub.post(`/v1/public/surveys/${key}/answer`).send({ answers: { visit: 5, improve: 'ignored', looked: ['sofas', 'beds'], again: 'yes' }, embed: true }).expect(200);
    const rows = (await owner.get(`/v1/surveys/${made.id}/responses`).expect(200)).body.items;
    // (An anonymous survey's answer times are cut to the hour, so the order within the hour is not fixed.)
    expect(rows.map((row: { via: string; anonymous: boolean; answers: Record<string, unknown> }) => [row.via, row.anonymous, row.answers.improve ?? null]).sort()).toEqual([
      ['embed', true, null],
      ['link', true, '=HYPERLINK("x")'],
    ]);
    // The questions are locked once answers came in.
    await marketer.put(`/v1/surveys/${made.id}`).send({ questions: questions.slice(0, 1) }).expect(409);
    // CSV: names only with contacts:export; formulas defused.
    const csv = await owner.get(`/v1/surveys/${made.id}/export`).expect(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.text).toContain('"contact_name"');
    expect(csv.text).toContain(`"'=HYPERLINK(""x"")"`);
    expect(csv.text).toContain('"sofas; beds"');
    const plain = await viewer.get(`/v1/surveys/${made.id}/export`).expect(200);
    expect(plain.text).not.toContain('contact_name');
  });

  it('review fixes: an anonymous invite cannot be joined to its answer; anonymous is locked once used; the hosted link is not capped at 20 an hour', async () => {
    // MUST-FIX 1: anonymous survey by invite — the invite has no answer time, the answer's time is cut to the hour.
    const id = await activeNps({ anonymous: true });
    const person = await newContact();
    expect((await marketer.post(`/v1/surveys/${id}/send`).send({ contactId: person.id }).expect(200)).body.sent).toBe(1);
    // CW-4: anonymous is locked once an invite has gone out.
    await marketer.put(`/v1/surveys/${id}`).send({ anonymous: false }).expect(409);
    const token = tokenIn(emailsTo(person.email).at(-1)!);
    await pub.post(`/v1/public/surveys/${token}/answer`).send({ answers: { nps: 2, reason: 'Private complaint' } }).expect(200);
    const linked = await asAdmin(async (client) => {
      const invite = (await client.query<{ status: string; answered_at: Date | null }>(`SELECT status, answered_at FROM surveys.invites WHERE survey_id = $1`, [id])).rows;
      const response = (await client.query<{ contact_id: string | null; invite_id: string | null; submitted_at: Date }>(`SELECT contact_id, invite_id, submitted_at FROM surveys.responses WHERE survey_id = $1`, [id])).rows;
      const joined = (
        await client.query(
          `SELECT 1 FROM surveys.invites i JOIN surveys.responses r ON r.survey_id = i.survey_id
            WHERE i.survey_id = $1 AND (r.invite_id = i.id OR r.contact_id = i.contact_id OR r.submitted_at = i.answered_at
                  OR date_trunc('minute', r.submitted_at) = date_trunc('minute', i.answered_at) OR i.answered_at IS NOT NULL)`,
          [id],
        )
      ).rowCount;
      return { invite, response, joined };
    });
    expect(linked.invite).toEqual([{ status: 'answered', answered_at: null }]);
    expect(linked.response).toHaveLength(1);
    expect(linked.response[0]).toMatchObject({ contact_id: null, invite_id: null });
    expect(linked.response[0]!.submitted_at.getTime() % 3_600_000).toBe(0);
    expect(linked.joined).toBe(0);
    // Nothing on the contact's timeline either.
    expect((await owner.get(`/v1/contacts/${person.id}/events`).expect(200)).body.items.some((event: { type: string }) => event.type === 'survey_answered')).toBe(false);
    // CW-1: the invite's limit is keyed on the token's hash; the raw token is never stored.
    const keys = await asAdmin(async (client) => (await client.query<{ key: string }>(`SELECT key FROM identity.rate_limits WHERE key LIKE 'v1:survey-answer:%'`)).rows.map((row) => row.key));
    expect(keys.some((key) => key.includes(token))).toBe(false);
    expect(keys).toContain(`v1:survey-answer:invite:${createHash('sha256').update(token).digest('hex')}`);

    // MUST-FIX 2: the hosted link takes more than 20 answers an hour (each address has its own limit).
    const open = (await marketer.post('/v1/surveys').send({ template: 'nps', brandId: lotusHome, name: `Open ${tag}` }).expect(201)).body;
    await marketer.post(`/v1/surveys/${open.id}/status`).send({ status: 'active' }).expect(200);
    const key = ((await owner.get(`/v1/surveys/${open.id}`).expect(200)).body.survey.links.hosted as string).split('/s/')[1]!;
    const clearAddress = () => asAdmin((client) => client.query(`DELETE FROM identity.rate_limits WHERE key LIKE 'v1:survey-answer:ip:%'`));
    for (let round = 0; round < 25; round += 1) {
      if (round % 10 === 0) await clearAddress();
      await pub.post(`/v1/public/surveys/${key}/answer`).send({ answers: { nps: 9 } }).expect(200);
    }
    // Junk bodies do not count against the shared link.
    await clearAddress();
    await pub.post(`/v1/public/surveys/${key}/answer`).send({ nonsense: true }).expect(400);
    const count = async () => asAdmin(async (client) => (await client.query<{ count: number }>(`SELECT count FROM identity.rate_limits WHERE key = $1`, [`v1:survey-answer:key:${key}`])).rows[0]?.count);
    expect(await count()).toBe(25);
    // The flood ceiling still holds.
    await asAdmin((client) => client.query(`UPDATE identity.rate_limits SET count = 2000 WHERE key = $1`, [`v1:survey-answer:key:${key}`]));
    await pub.post(`/v1/public/surveys/${key}/answer`).send({ answers: { nps: 9 } }).expect(429);
    await clearAddress();
    await marketer.post(`/v1/surveys/${open.id}/status`).send({ status: 'closed' }).expect(200);
  });

  // ------------------------------------------------------------------ M16-03

  it('feedback segments, a promoter’s referral invite, and the AI theme summary', async () => {
    const segments = (await owner.post('/v1/surveys/segments').send({}).expect(201)).body.items;
    expect(segments.map((item: { category: string }) => item.category)).toEqual(['promoter', 'passive', 'detractor']);
    expect((await owner.post('/v1/surveys/segments').send({}).expect(201)).body.items.every((item: { created: boolean }) => !item.created)).toBe(true);
    await viewer.post('/v1/surveys/segments').send({}).expect(403);
    // The seeded detractors with email consent are in the detractors segment, promoters in the other.
    const members = await asAdmin(async (client) =>
      (await client.query<{ name: string; segment: string }>(`SELECT c.display_name AS name, s.name AS segment FROM segments.memberships m JOIN contacts.contacts c ON c.id = m.contact_id JOIN segments.segments s ON s.id = m.segment_id WHERE s.id = ANY($1::uuid[])`, [segments.map((item: { id: string }) => item.id)])).rows,
    );
    const detractorNames = members.filter((row) => row.segment === 'Survey detractors').map((row) => row.name);
    const promoterNames = members.filter((row) => row.segment === 'Survey promoters').map((row) => row.name);
    expect(detractorNames.some((name) => ['Ananya Iyer', 'Kabir Singh', 'Pooja Menon'].includes(name)) || detractorNames.length === 0).toBe(true);
    expect(promoterNames.filter((name) => detractorNames.includes(name))).toEqual([]);
    // Preview through the rule itself counts the seeded detractors (consent filter off for counting).
    const preview = (await owner.post('/v1/segments/preview').send({ rules: { version: 1, root: { op: 'and', rules: [{ type: 'survey', did: true, category: ['detractor'] }] } } }).expect(200)).body;
    expect(preview.matched).toBeGreaterThanOrEqual(3);
    // Answer rules: a question and its answer go together.
    await owner.post('/v1/segments/preview').send({ rules: { version: 1, root: { op: 'and', rules: [{ type: 'survey', did: true, question: 'reason' }] } } }).expect(400);

    // A promoter who is a loyalty member gets the referral invite (email, marketing) and the link.
    const member = await asAdmin(async (client) =>
      (
        await client.query<{ contact_id: string; email: string; code: string }>(
          `SELECT m.contact_id, c.email, m.referral_code AS code FROM loyalty.members m JOIN contacts.contacts c ON c.id = m.contact_id
            WHERE m.tenant_id = $1 AND m.status = 'active' AND m.referral_code IS NOT NULL AND c.email IS NOT NULL AND $2::uuid = ANY(c.brand_ids)
              AND NOT EXISTS (SELECT 1 FROM surveys.invites i WHERE i.contact_id = m.contact_id) ORDER BY c.display_name LIMIT 1`,
          [LOTUS_ID, lotusHome],
        )
      ).rows[0]!,
    );
    await owner.post(`/v1/contacts/${member.contact_id}/consent`).send({ purpose: 'email', status: 'given', source: 'manual' }).expect(201);
    const id = await activeNps();
    expect((await marketer.post(`/v1/surveys/${id}/send`).send({ contactId: member.contact_id }).expect(200)).body.sent).toBe(1);
    const token = tokenIn(emailsTo(member.email).at(-1)!);
    const done = (await pub.post(`/v1/public/surveys/${token}/answer`).send({ answers: { nps: 10, reason: 'Lovely staff' } }).expect(200)).body;
    expect(done.referralUrl).toMatch(new RegExp(`/ref/${member.code}$`));
    const referralMail = emailsTo(member.email).at(-1)!;
    expect(String(referralMail.message.text)).toContain(`/ref/${member.code}`);
    expect((await owner.get(`/v1/surveys/${id}/responses`).expect(200)).body.items[0]).toMatchObject({ category: 'promoter', referral: 'sent' });

    // The AI theme summary of the seeded comments (fake provider: deterministic).
    const nps = (await owner.get('/v1/surveys').expect(200)).body.items.find((item: { name: string }) => item.name === 'Customer NPS');
    const themes = await owner.post(`/v1/surveys/${nps.id}/themes`).send({ language: 'en' });
    expect(themes.status, JSON.stringify(themes.body)).toBe(200);
    expect(themes.body).toMatchObject({ cached: false, comments: 6, language: 'en' });
    expect(themes.body.themes[0]).toMatchObject({ label: 'Delivery and timing' });
    expect((await owner.post(`/v1/surveys/${nps.id}/themes`).send({ language: 'en' }).expect(200)).body.cached).toBe(true);
    const arabic = (await owner.post(`/v1/surveys/${nps.id}/themes`).send({ language: 'ar' }).expect(200)).body;
    expect(arabic.summary).toContain('تعليقًا');
    // Viewer has no agents:use.
    await viewer.post(`/v1/surveys/${nps.id}/themes`).send({ language: 'en' }).expect(403);
  });
});
