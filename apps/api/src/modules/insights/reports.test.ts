// M25-05: scheduled AI reports. Each question is read into a plan once (when saved); each run
// answers it for every recipient with their own rights, in the report's language, on the
// channels chosen (Inbox copy, email to the test mailbox, Slack/WhatsApp practice mocks), records
// each delivery and audits the run. Only company:edit manages reports.
import type { INestApplication } from '@nestjs/common';
import type request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Database } from '../../database/database.js';
import { createInsightsFixture, type InsightsFixture } from '../../../test/insights-fixture.js';
import { AGENCY, DESERT_OWNER, LOTUS_ID, LOTUS_MARKETER, LOTUS_OWNER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { resetAiLimits } from '../ai/ai-scope.js';
import { registeredLoops } from '../../background/loops.js';
import { isDue, ReportsService } from './reports.service.js';

describe('M25-05 when a report is due', () => {
  const base = { status: 'active' as const, hour: 8, weekday: null, month_day: null, last_run_on: null };
  it('daily, weekly and monthly, once a day, at or after the hour, never when paused', () => {
    const at = { date: '2026-12-11', weekday: 5, hour: 9 };
    expect(isDue({ ...base, frequency: 'daily' }, at)).toBe(true);
    expect(isDue({ ...base, frequency: 'daily' }, { ...at, hour: 7 })).toBe(false);
    expect(isDue({ ...base, frequency: 'daily', last_run_on: '2026-12-11' }, at)).toBe(false);
    expect(isDue({ ...base, frequency: 'daily', status: 'paused' }, at)).toBe(false);
    expect(isDue({ ...base, frequency: 'weekly', weekday: 5 }, at)).toBe(true);
    expect(isDue({ ...base, frequency: 'weekly', weekday: 1 }, at)).toBe(false);
    expect(isDue({ ...base, frequency: 'monthly', month_day: 11 }, at)).toBe(true);
    expect(isDue({ ...base, frequency: 'monthly', month_day: 1 }, at)).toBe(false);
  });
});

describe('M25-05 scheduled reports through the API (fixture: March 2023)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let marketer: request.Agent;
  let agency: request.Agent;
  let desert: request.Agent;
  let fixture: InsightsFixture;
  let ids: Record<string, string>;
  const MARCH = 'from 2023-03-01 to 2023-03-31';

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    agency = await signedIn(app, mailer, AGENCY);
    await agency.put('/v1/session/company').send({ companyId: LOTUS_ID }).expect(200);
    desert = await signedIn(app, mailer, DESERT_OWNER);
    fixture = await createInsightsFixture();
    const users = await asAdmin((client) => client.query<{ id: string; email: string }>('SELECT id, email FROM identity.users WHERE email = ANY($1)', [[LOTUS_OWNER, AGENCY, LOTUS_MARKETER]]));
    ids = Object.fromEntries(users.rows.map((row) => [row.email, row.id]));
  }, 60_000);

  beforeEach(async () => {
    await resetAiLimits(app.get(Database).pool);
  });

  afterAll(async () => {
    await asAdmin((client) => client.query('DELETE FROM insights.reports WHERE tenant_id = $1', [LOTUS_ID]));
    await fixture?.remove();
    await app?.close();
  });

  const report = () => ({
    name: `Monthly figures ${fixture.tag}`,
    questions: [`How many leads for ${fixture.brandName} ${MARCH}?`, `How much did we spend for ${fixture.brandName} ${MARCH}?`],
    frequency: 'daily',
    hour: 0,
    language: 'en',
    channels: ['in_app', 'email', 'slack', 'whatsapp'],
    recipients: [ids[LOTUS_OWNER], ids[AGENCY]],
  });

  it('only company:edit manages reports; each question must read into a metric', async () => {
    await marketer.post('/v1/insights/reports').send(report()).expect(403);
    const list = (await marketer.get('/v1/insights/reports').expect(200)).body;
    expect(list).toMatchObject({ canManage: false, items: [], members: [] });
    const bad = (await owner.post('/v1/insights/reports').send({ ...report(), questions: ['How many leads this year?', 'What is the weather in Dubai?'] }).expect(400)).body;
    expect(bad.error.fields).toEqual([expect.objectContaining({ field: 'questions.1', code: 'insights_report_question' })]);
    await owner.post('/v1/insights/reports').send({ ...report(), channels: ['fax'] }).expect(400);
    await owner.post('/v1/insights/reports').send({ ...report(), recipients: ['00000000-0000-4000-8000-000000000000'] }).expect(400);
  });

  it('Run now answers each recipient with their own rights, on every channel, and records each delivery', async () => {
    const made = (await owner.post('/v1/insights/reports').send(report()).expect(201)).body;
    expect(made).toMatchObject({ status: 'active', frequency: 'daily', questions: [{ metric: 'leads' }, { metric: 'spend' }] });
    mailer.sent.length = 0;
    const run = (await owner.post(`/v1/insights/reports/${made.id}/run`).expect(200)).body;
    expect(run.deliveries).toHaveLength(8);
    expect(run.deliveries.filter((item: { status: string }) => item.status === 'practice')).toHaveLength(4);
    expect(run.deliveries.filter((item: { channel: string; status: string }) => item.channel === 'email' && item.status === 'sent')).toHaveLength(2);

    // The owner's own copy: leads and spend; the agency's: no money, and none of the fixture brand's leads.
    const mine = (await owner.get('/v1/insights/reports').expect(200)).body;
    const ownerCopy = mine.mine.find((item: { reportId: string }) => item.reportId === made.id);
    expect(ownerCopy.sections[0].answer.figures[0].valueText).toBe('4');
    expect(ownerCopy.sections[1]).toMatchObject({ status: 'answered' });
    expect(ownerCopy.sections[1].answer.text).toContain('INR');
    const theirs = (await agency.get('/v1/insights/reports').expect(200)).body;
    const agencyCopy = theirs.mine.find((item: { reportId: string }) => item.reportId === made.id);
    expect(agencyCopy.sections[1]).toMatchObject({ status: 'hidden' });
    expect(agencyCopy.sections[0].answer.figures).toEqual([]);
    expect(JSON.stringify(theirs)).not.toContain('8,000');

    // Emails: one each; the agency's has no money figure.
    expect(mailer.lastTo(LOTUS_OWNER)?.text).toContain('INR 8,000.00');
    expect(mailer.lastTo(AGENCY)?.text).not.toContain('INR');

    // Delivery log, Inbox notice, audit.
    expect(mine.items.find((item: { id: string }) => item.id === made.id).deliveries).toHaveLength(8);
    const notice = await asAdmin((client) => client.query<{ id: string; title: string; recipient_id: string }>(`SELECT id, title, recipient_id FROM inbox.requests WHERE tenant_id = $1 AND type = 'insights.report' AND record_id = $2`, [LOTUS_ID, made.id]));
    // Fix round 1: one notice per recipient, addressed to them (not to the approvers).
    expect(notice.rows.map((row) => row.recipient_id).sort()).toEqual([ids[LOTUS_OWNER], ids[AGENCY]].sort());
    for (const row of notice.rows) expect(row.title).not.toContain('INR');
    const ownerNotice = notice.rows.find((row) => row.recipient_id === ids[LOTUS_OWNER])!.id;
    const agencyNotice = notice.rows.find((row) => row.recipient_id === ids[AGENCY])!.id;
    const waiting = async (agent: request.Agent) => ((await agent.get('/v1/inbox').expect(200)).body.items as { id: string }[]).map((item) => item.id);
    expect(await waiting(agency)).toContain(agencyNotice);
    expect(await waiting(owner)).toContain(ownerNotice);
    expect(await waiting(owner)).not.toContain(agencyNotice);
    expect(await waiting(marketer)).not.toContain(ownerNotice);
    await owner.get(`/v1/inbox/${agencyNotice}`).expect(404);
    await marketer.get(`/v1/inbox/${ownerNotice}`).expect(404);
    await owner.post(`/v1/inbox/${agencyNotice}/approve`).send({}).expect(404);
    // The recipient acknowledges their own notice (no approvals:decide needed).
    expect((await agency.post(`/v1/inbox/${agencyNotice}/approve`).send({}).expect(200)).body).toMatchObject({ status: 'approved' });
    const audit = await asAdmin((client) => client.query(`SELECT action FROM audit.entries WHERE record_type = 'insights_report' AND record_id = $1 ORDER BY seq`, [made.id]));
    expect(audit.rows.map((row) => row.action)).toEqual(['create', 'send']);

    // Another company cannot see or run it.
    await desert.post(`/v1/insights/reports/${made.id}/run`).expect(404);
    expect((await desert.get('/v1/insights/reports').expect(200)).body.items.map((item: { id: string }) => item.id)).not.toContain(made.id);
  });

  it('the scheduler runs a due report once a day; pause, resume, change and delete are audited', async () => {
    const made = (await owner.post('/v1/insights/reports').send({ ...report(), name: `Daily ${fixture.tag}`, channels: ['in_app'], recipients: [ids[LOTUS_OWNER]] }).expect(201)).body;
    const service = app.get(ReportsService);
    const now = new Date('2026-12-11T12:00:00Z');
    expect((await service.tick(now)).ran).toContain(made.id);
    expect((await service.tick(now)).ran).not.toContain(made.id);
    await owner.put(`/v1/insights/reports/${made.id}/status`).send({ status: 'paused' }).expect(200);
    expect((await service.tick(new Date('2026-12-12T12:00:00Z'))).ran).not.toContain(made.id);
    await owner.put(`/v1/insights/reports/${made.id}/status`).send({ status: 'active' }).expect(200);
    const changed = (await owner.put(`/v1/insights/reports/${made.id}`).send({ frequency: 'weekly', weekday: 1, hour: 9, language: 'hi' }).expect(200)).body;
    expect(changed).toMatchObject({ frequency: 'weekly', weekday: 1, hour: 9, language: 'hi' });
    await owner.delete(`/v1/insights/reports/${made.id}`).expect(204);
    const audit = await asAdmin((client) => client.query(`SELECT action FROM audit.entries WHERE record_type = 'insights_report' AND record_id = $1 ORDER BY seq`, [made.id]));
    expect(audit.rows.map((row) => row.action)).toEqual(['create', 'send', 'pause', 'resume', 'update', 'delete']);
  });
  it('fix round 1: a background loop, not a timer; two processes ticking at once send a report once', async () => {
    const names = registeredLoops().map((loop) => loop.name);
    expect(names).toEqual(expect.arrayContaining(['insights.reports', 'insights.briefings', 'insights.anomalies']));
    const made = (await owner.post('/v1/insights/reports').send({ ...report(), name: `Twice ${fixture.tag}`, channels: ['in_app', 'email'], recipients: [ids[LOTUS_OWNER]] }).expect(201)).body;
    // Two ticks at the same moment stand for two worker processes on the same database: only the claim decides.
    const service = app.get(ReportsService);
    mailer.sent.length = 0;
    const now = new Date('2026-12-20T12:00:00Z');
    const [a, b] = await Promise.all([service.tick(now), service.tick(now)]);
    expect([...a.ran, ...b.ran].filter((id) => id === made.id)).toHaveLength(1);
    expect((await service.tick(now)).ran).not.toContain(made.id);
    const deliveries = await asAdmin((client) => client.query(`SELECT channel FROM insights.report_deliveries WHERE report_id = $1 ORDER BY channel`, [made.id]));
    expect(deliveries.rows).toEqual([{ channel: 'email' }, { channel: 'in_app' }]);
    expect(mailer.sent.filter((mail) => mail.to === LOTUS_OWNER && mail.subject.includes(`Twice ${fixture.tag}`))).toHaveLength(1);
    await owner.delete(`/v1/insights/reports/${made.id}`).expect(204);
  });
});
