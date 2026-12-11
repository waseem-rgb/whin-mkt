// M25-01: Ask your data. Unit: the fake provider's reading of questions in English, Hindi
// (Devanagari and Hinglish) and Arabic. Through the API: the answer comes from the database in the
// question's language, follow-ups reuse the plan, "I can't answer that yet" lists the metrics,
// money and free SQL follow the person's rights, unsafe SQL is refused, and each question is kept
// in the person's own history.
import type { INestApplication } from '@nestjs/common';
import type request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Database } from '../../database/database.js';
import { createInsightsFixture, type InsightsFixture } from '../../../test/insights-fixture.js';
import { AGENCY, LOTUS_ID, LOTUS_MARKETER, LOTUS_OWNER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { resetAiLimits } from '../ai/ai-scope.js';
import { changeOf, showValue } from './answer.js';
import { fakeInsightsAnswer, languageOfQuestion } from './fake-insights.js';
import { metricOf } from './semantic-layer.js';

const read = (question: string, previous: Parameters<typeof fakeInsightsAnswer>[0]['previous'] = null) => fakeInsightsAnswer({ question, previous, brands: ['Lotus Home'], campaigns: ['Diwali sale'] });

describe('M25-01 reading a question (fake provider)', () => {
  it('knows the language: English, Hindi in Devanagari or Hinglish, Arabic', () => {
    expect(languageOfQuestion('How many leads last week?')).toBe('en');
    expect(languageOfQuestion('पिछले हफ्ते कितनी लीड्स आईं?')).toBe('hi');
    expect(languageOfQuestion('pichle mahine kitne leads aaye?')).toBe('hi');
    expect(languageOfQuestion('كم عدد العملاء المحتملين هذا الشهر؟')).toBe('ar');
  });

  it('reads metric, period, grouping, filters and comparison in each language', () => {
    expect(read('How many leads did we get last week by source?')).toMatchObject({ kind: 'plan', language: 'en', plan: { metric: 'leads', period: { code: 'last_week' }, groupBy: 'source', compare: false } });
    expect(read('Cost per lead this month compared to last month')).toMatchObject({ plan: { metric: 'cost_per_lead', period: { code: 'this_month' }, compare: true } });
    expect(read('ROAS for Diwali sale in the last 14 days')).toMatchObject({ plan: { metric: 'roas', period: { code: 'last_n_days', days: 14 }, filters: { campaign: 'Diwali sale' } } });
    expect(read('Leads from WhatsApp yesterday')).toMatchObject({ plan: { metric: 'leads', period: { code: 'yesterday' }, filters: { channel: 'whatsapp' } } });
    expect(read('email open rate per day from 2026-11-01 to 2026-11-30')).toMatchObject({ plan: { metric: 'email_open_rate', groupBy: 'day', period: { code: 'range', from: '2026-11-01', to: '2026-11-30' } } });
    expect(read('Top 3 campaigns by leads this year')).toMatchObject({ plan: { metric: 'leads', groupBy: 'campaign', top: 3, period: { code: 'this_year' } } });
    expect(read('पिछले महीने कितनी लीड्स आईं?')).toMatchObject({ language: 'hi', plan: { metric: 'leads', period: { code: 'last_month' } } });
    expect(read('इस महीने अभियान के हिसाब से खर्च')).toMatchObject({ language: 'hi', plan: { metric: 'spend', period: { code: 'this_month' }, groupBy: 'campaign' } });
    expect(read('aaj kitne leads aaye')).toMatchObject({ language: 'hi', plan: { metric: 'leads', period: { code: 'today' } } });
    expect(read('كم عدد العملاء المحتملين الشهر الماضي حسب المصدر؟')).toMatchObject({ language: 'ar', plan: { metric: 'leads', period: { code: 'last_month' }, groupBy: 'source' } });
    expect(read('معدل فتح البريد هذا الاسبوع')).toMatchObject({ language: 'ar', plan: { metric: 'email_open_rate', period: { code: 'this_week' } } });
  });

  it('a follow-up changes only what it names; other questions are unknown or SQL', () => {
    const first = read('Leads by source last month');
    if (first.kind !== 'plan') throw new Error('expected a plan');
    expect(read('and this month?', first.plan)).toMatchObject({ plan: { metric: 'leads', groupBy: 'source', period: { code: 'this_month' } } });
    expect(read('what about win rate?', first.plan)).toMatchObject({ plan: { metric: 'win_rate', groupBy: 'source', period: { code: 'last_month' } } });
    // Email open rate has no source: the grouping does not carry over.
    expect(read('and the email open rate?', first.plan)).toMatchObject({ plan: { metric: 'email_open_rate', groupBy: null } });
    expect(read('What is the weather in Dubai?')).toMatchObject({ kind: 'unknown', language: 'en' });
    expect(read('मौसम कैसा है?')).toMatchObject({ kind: 'unknown', language: 'hi' });
    expect(read('List all campaigns')).toMatchObject({ kind: 'sql' });
    expect(read('Delete all leads')).toMatchObject({ kind: 'sql', sql: 'DELETE FROM insights.leads' });
  });

  it('M25-04: follow-ups "and spend?", "what about last month?", "and by source?" in all three languages', () => {
    const first = read('Leads by campaign this month');
    if (first.kind !== 'plan') throw new Error('expected a plan');
    expect(read('and spend?', first.plan)).toMatchObject({ plan: { metric: 'spend', groupBy: 'campaign', period: { code: 'this_month' } } });
    expect(read('what about last month?', first.plan)).toMatchObject({ plan: { metric: 'leads', groupBy: 'campaign', period: { code: 'last_month' } } });
    expect(read('and by source?', first.plan)).toMatchObject({ plan: { metric: 'leads', groupBy: 'source', period: { code: 'this_month' } } });
    expect(read('और खर्च?', first.plan)).toMatchObject({ plan: { metric: 'spend', groupBy: 'campaign' } });
    expect(read('और पिछले महीने?', first.plan)).toMatchObject({ plan: { metric: 'leads', period: { code: 'last_month' } } });
    expect(read('स्रोत के हिसाब से?', first.plan)).toMatchObject({ plan: { metric: 'leads', groupBy: 'source' } });
    expect(read('وماذا عن الإنفاق؟', first.plan)).toMatchObject({ plan: { metric: 'spend', groupBy: 'campaign' } });
    expect(read('والشهر الماضي؟', first.plan)).toMatchObject({ plan: { metric: 'leads', period: { code: 'last_month' } } });
    expect(read('وحسب المصدر؟', first.plan)).toMatchObject({ plan: { metric: 'leads', groupBy: 'source' } });
  });

  it('values are shown from decimal strings; change in % (points for rates)', () => {
    expect(showValue('12345.5', metricOf('spend')!, 'INR')).toBe('INR 12,345.50');
    expect(showValue('42.5', metricOf('win_rate')!, null)).toBe('42.5%');
    expect(showValue('1.125', metricOf('roas')!, null)).toBe('1.12×');
    expect(changeOf('4', '2', metricOf('leads')!)).toEqual({ change: '+100.0%', direction: 'up' });
    expect(changeOf('1', '3', metricOf('leads')!)).toEqual({ change: '-66.7%', direction: 'down' });
    expect(changeOf('50.0', '40.0', metricOf('win_rate')!)).toEqual({ change: '+10.0', direction: 'up' });
    expect(changeOf('3', '0', metricOf('leads')!)).toEqual({ change: null, direction: 'up' });
  });
});

describe('M25-01 Ask your data through the API (fixture: March 2023)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let marketer: request.Agent;
  let agency: request.Agent;
  let fixture: InsightsFixture;
  const MARCH = 'from 2023-03-01 to 2023-03-31';

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    agency = await signedIn(app, mailer, AGENCY);
    await agency.put('/v1/session/company').send({ companyId: LOTUS_ID }).expect(200);
    fixture = await createInsightsFixture();
  }, 60_000);

  beforeEach(async () => {
    await resetAiLimits(app.get(Database).pool);
  });

  afterAll(async () => {
    await fixture?.remove();
    await asAdmin((client) => client.query('DELETE FROM insights.conversations WHERE tenant_id = $1', [LOTUS_ID]));
    await app?.close();
  });

  const ask = (agent: request.Agent, question: string, conversationId?: string) => agent.post('/v1/insights/ask').send({ question, ...(conversationId ? { conversationId } : {}) });

  it('answers in the question\'s language with the database\'s number, and shows the working', async () => {
    const en = (await ask(owner, `How many leads for ${fixture.brandName} ${MARCH}?`).expect(200)).body;
    expect(en).toMatchObject({ status: 'answered', language: 'en', kind: 'plan', plan: { metric: 'leads', filters: { brand: fixture.brandName } } });
    expect(en.answer.figures[0].valueText).toBe('4');
    expect(en.answer.text).toContain('Leads');
    expect(en.answer.text).toContain(': 4.');
    expect(en.working).toMatchObject({ kind: 'plan', role: 'whinmkt_insights', views: ['leads'], rowLimit: 1000 });
    expect(en.working.sql).toMatch(/^WITH/);
    // Fix round 1: how the question was read, in words, with the AI's confidence (for the AI chip).
    expect(en.working.reading).toBe(`Leads from 2023-03-01 to 2023-03-31, brand: ${fixture.brandName}.`);
    expect(typeof en.working.confidence).toBe('number');

    const hi = (await ask(owner, `${fixture.brandName} के 2023-03-01 से 2023-03-31 तक कितनी लीड्स आईं?`).expect(200)).body;
    expect(hi).toMatchObject({ status: 'answered', language: 'hi' });
    expect(hi.answer.figures[0].valueText).toBe('4');
    expect(hi.answer.text).toMatch(/[ऀ-ॿ]/);
    expect(hi.working.reading).toMatch(/^लीड .*ब्रांड: .*।$/);

    const ar = (await ask(owner, `كم عدد العملاء المحتملين ${fixture.brandName} من 2023-03-01 الى 2023-03-31؟`).expect(200)).body;
    expect(ar).toMatchObject({ status: 'answered', language: 'ar' });
    expect(ar.answer.figures[0].valueText).toBe('4');
    expect(ar.answer.text).toMatch(/[؀-ۿ]/);
    expect(ar.working.reading).toContain('العلامة التجارية:');
  });

  it('grouping gives a chart and a table; a follow-up in the same conversation reuses the plan', async () => {
    const first = (await ask(owner, `Leads by source for ${fixture.brandName} ${MARCH}`).expect(200)).body;
    expect(first.plan.groupBy).toBe('source');
    expect(first.answer.chart).toMatchObject({ type: 'bar' });
    expect(first.answer.table.rows).toEqual(expect.arrayContaining([expect.objectContaining({ key: 'form', value: '2' }), expect.objectContaining({ key: 'whatsapp', value: '1' })]));
    const follow = (await ask(owner, 'and compared to the period before?', first.conversationId).expect(200)).body;
    expect(follow).toMatchObject({ conversationId: first.conversationId, plan: { metric: 'leads', groupBy: 'source', compare: true, filters: { brand: fixture.brandName } } });
    expect(follow.answer.table.columns.map((column: { key: string }) => column.key)).toEqual(['key', 'value', 'before', 'change']);
    const daily = (await ask(owner, `win rate per day for ${fixture.brandName} ${MARCH}`).expect(200)).body;
    expect(daily.answer.chart).toMatchObject({ type: 'line' });
  });

  it('a question with no metric gets "I can\'t answer that yet" with the metrics, in its language', async () => {
    const en = (await ask(owner, 'What is the weather in Dubai?').expect(200)).body;
    expect(en).toMatchObject({ status: 'unknown', plan: null });
    expect(en.answer.text).toContain("I can't answer that yet");
    expect(en.answer.text).toContain('Cost per lead');
    const hi = (await ask(owner, 'मौसम कैसा है?').expect(200)).body;
    expect(hi.answer.text).toContain('मैं अभी इसका जवाब नहीं दे सकता');
    const agencyUnknown = (await ask(agency, 'What is the weather in Dubai?').expect(200)).body;
    expect(agencyUnknown.answer.text).not.toContain('Cost per lead');
  });

  it('money needs budget:view; free SQL only for people who see every brand and money', async () => {
    const money = (await ask(agency, `How much did we spend ${MARCH}?`).expect(200)).body;
    expect(money).toMatchObject({ status: 'refused', errorCode: 'insights_money_hidden' });
    const list = (await ask(agency, 'List all campaigns').expect(200)).body;
    expect(list).toMatchObject({ status: 'refused', kind: 'sql', errorCode: 'insights_free_sql_not_allowed' });
    const agencyLeads = (await ask(agency, `How many leads for ${fixture.brandName} ${MARCH}?`).expect(200)).body;
    expect(agencyLeads.answer.figures).toEqual([]);

    const ownerList = (await ask(owner, 'List all campaigns').expect(200)).body;
    expect(ownerList).toMatchObject({ status: 'answered', kind: 'sql', working: { role: 'whinmkt_insights', views: ['campaigns'] } });
    const names = ownerList.answer.table.rows.map((row: { name: string }) => row.name);
    expect(names).toContain(fixture.campaignName);
    const desert = await asAdmin((client) => client.query<{ name: string }>(`SELECT c.name FROM campaigns.campaigns c JOIN tenant.companies t ON t.id = c.tenant_id WHERE t.id <> $1`, [LOTUS_ID]));
    for (const row of desert.rows) expect(names).not.toContain(row.name);
  });

  it('a write or another company is refused by the checker; nothing changes', async () => {
    const before = await asAdmin((client) => client.query<{ count: number }>(`SELECT count(*)::int AS count FROM pipeline.records`));
    for (const question of ['Delete all leads', 'Drop table of leads', 'Show the phone numbers of my leads', 'How many leads does Desert Bloom have?']) {
      const body = (await ask(owner, question).expect(200)).body;
      expect(body.status).toBe('refused');
      expect(body.errorCode).toBe('insights_sql_refused');
      expect(body.working.reason).toBeTruthy();
    }
    const after = await asAdmin((client) => client.query<{ count: number }>(`SELECT count(*)::int AS count FROM pipeline.records`));
    expect(after.rows[0]!.count).toBe(before.rows[0]!.count);
  });

  it('M25-04: Save to dashboard pins the plan; the widget is answered with the reader\'s rights and language', async () => {
    const dashboard = (await owner.post('/v1/analytics/dashboards').send({ name: `Asked ${fixture.tag}`, widgets: [], shared: true }).expect(201)).body;
    const asked = (await ask(owner, `Leads by source for ${fixture.brandName} ${MARCH}`).expect(200)).body;
    const pinned = (await owner.post(`/v1/insights/questions/${asked.id}/pin`).send({ dashboardId: dashboard.id }).expect(200)).body;
    expect(pinned.widget).toMatchObject({ type: 'insight', size: 'wide', title: asked.question, plan: { metric: 'leads', groupBy: 'source' } });
    const saved = (await owner.get(`/v1/analytics/dashboards/${dashboard.id}`).expect(200)).body;
    expect(saved.widgets).toEqual([pinned.widget]);
    const audit = await asAdmin((client) => client.query(`SELECT action FROM audit.entries WHERE record_type = 'dashboard' AND record_id = $1 ORDER BY seq`, [dashboard.id]));
    expect(audit.rows.map((row) => row.action)).toEqual(['create', 'update']);

    // The widget's answer: the owner sees the figures; the agency (other brands) sees none; Arabic for an Arabic reader.
    const mine = (await owner.post('/v1/insights/answer').send({ plan: pinned.widget.plan }).expect(200)).body;
    expect(mine.answer.table.rows).toEqual(expect.arrayContaining([expect.objectContaining({ key: 'form', value: '2' })]));
    const theirs = (await agency.post('/v1/insights/answer').send({ plan: pinned.widget.plan }).expect(200)).body;
    expect(theirs.answer.table).toBeNull();
    const spendPlan = { ...pinned.widget.plan, metric: 'spend', groupBy: 'campaign' };
    expect((await agency.post('/v1/insights/answer').send({ plan: spendPlan }).expect(403)).body.error.code).toBe('insights_money_hidden');

    // Only answered metric questions, only onto my own dashboards; a bad insight widget is refused.
    const unknown = (await ask(owner, 'What is the weather in Dubai?').expect(200)).body;
    expect((await owner.post(`/v1/insights/questions/${unknown.id}/pin`).send({ dashboardId: dashboard.id }).expect(409)).body.error.code).toBe('insights_not_pinnable');
    await marketer.post(`/v1/insights/questions/${asked.id}/pin`).send({ dashboardId: dashboard.id }).expect(404);
    const marketerQuestion = (await ask(marketer, `How many leads ${MARCH}?`).expect(200)).body;
    await marketer.post(`/v1/insights/questions/${marketerQuestion.id}/pin`).send({ dashboardId: dashboard.id }).expect(400);
    await owner.put(`/v1/analytics/dashboards/${dashboard.id}`).send({ widgets: [{ id: 'q9', type: 'insight', size: 'wide', title: 'x', plan: { metric: 'profit' } }] }).expect(400);
    await owner.delete(`/v1/analytics/dashboards/${dashboard.id}`).expect(204);
  });

  it('each question is kept in the person\'s own history; deleting is audited', async () => {
    const asked = (await ask(marketer, `How many leads ${MARCH}?`).expect(200)).body;
    const list = (await marketer.get('/v1/insights/conversations').expect(200)).body.items;
    expect(list[0]).toMatchObject({ id: asked.conversationId, questions: 1 });
    const ownerList = (await owner.get('/v1/insights/conversations').expect(200)).body.items;
    expect(ownerList.map((item: { id: string }) => item.id)).not.toContain(asked.conversationId);
    await owner.get(`/v1/insights/conversations/${asked.conversationId}`).expect(404);
    await ask(owner, 'and last month?', asked.conversationId).expect(404);
    const one = (await marketer.get(`/v1/insights/conversations/${asked.conversationId}`).expect(200)).body;
    expect(one.questions).toHaveLength(1);
    expect(one.questions[0]).toMatchObject({ question: `How many leads ${MARCH}?`, status: 'answered' });
    await marketer.delete(`/v1/insights/conversations/${asked.conversationId}`).expect(204);
    await marketer.get(`/v1/insights/conversations/${asked.conversationId}`).expect(404);
    const audit = await asAdmin((client) => client.query(`SELECT action FROM audit.entries WHERE record_type = 'insights_conversation' AND record_id = $1`, [asked.conversationId]));
    expect(audit.rows).toEqual([{ action: 'delete' }]);
    await ask(owner, '').expect(400);
  });
});
