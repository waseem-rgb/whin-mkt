// M25-06: the daily briefing. Unit: the code's summary in three languages and the number check.
// Through the API: my briefing now (figures with my rights, alerts, approvals, the Analyst's
// summary with confidence and reasons), the settings (audited), the scheduler once a day on my
// channels, and a model summary with a made-up number replaced by the code's.
import type { INestApplication } from '@nestjs/common';
import type request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Database } from '../../database/database.js';
import { AGENCY, LOTUS_ID, LOTUS_OWNER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { AiProviderHolder } from '../ai/ai-provider-holder.js';
import { resetAiLimits } from '../ai/ai-scope.js';
import { FakeAiProvider } from '../ai/providers.js';
import { codeSummary, numbersAreKnown } from './briefing-text.js';
import { BriefingService } from './briefing.service.js';

const facts = {
  figures: [
    { metric: 'leads' as const, label: 'Leads', valueText: '12', previousText: '8', change: '+50.0%', direction: 'up' as const },
    { metric: 'spend' as const, label: 'Spend (INR)', valueText: 'INR 4,000.00', previousText: 'INR 5,000.00', change: '-20.0%', direction: 'down' as const },
  ],
  anomalies: [{ id: 'a', text: 'Leads on 2026-12-10: 12, usually 2 – 6.' }],
  approvals: [],
};

describe('M25-06 briefing words', () => {
  it('the code writes the summary in each language from the figures only', () => {
    expect(codeSummary({ ...facts, language: 'en' })).toBe('Yesterday: Leads 12 (+50.0%), Spend (INR) INR 4,000.00 (-20.0%). 1 unusual figure to look at. Nothing waits for you.');
    expect(codeSummary({ ...facts, language: 'hi' })).toContain('कल:');
    expect(codeSummary({ ...facts, language: 'ar' })).toContain('أمس:');
  });

  it('a summary may only state numbers the figures hold', () => {
    expect(numbersAreKnown('Leads rose to 12, up 50.0% from 8.', facts)).toBe(true);
    expect(numbersAreKnown('Spend fell to INR 4,000.00.', facts)).toBe(true);
    expect(numbersAreKnown('Leads rose to 15.', facts)).toBe(false);
  });

  it('fix round 1: numbers in Arabic-Indic, Persian and Devanagari digits are checked too', () => {
    // Arabic: the known figures in Arabic-Indic digits (with ٫ and ٬) pass; an invented one does not.
    expect(numbersAreKnown('ارتفع عدد العملاء المحتملين إلى ١٢ بزيادة ٥٠٫٠٪ عن ٨.', facts)).toBe(true);
    expect(numbersAreKnown('انخفض الإنفاق إلى ٤٬٠٠٠٫٠٠ روبية.', facts)).toBe(true);
    expect(numbersAreKnown('ارتفع عدد العملاء المحتملين إلى ٩٨٧.', facts)).toBe(false);
    expect(numbersAreKnown('ارتفع عدد العملاء المحتملين إلى ۹۸۷.', facts)).toBe(false);
    expect(numbersAreKnown('الإنفاق ٤٬٥٠٠ روبية.', facts)).toBe(false);
    // Hindi: Devanagari digits.
    expect(numbersAreKnown('कल लीड १२ रहीं, पहले ८ थीं।', facts)).toBe(true);
    expect(numbersAreKnown('कल लीड ४२ रहीं।', facts)).toBe(false);
    expect(numbersAreKnown('खर्च ४,०००.०० रुपये।', facts)).toBe(true);
  });
});

describe('M25-06 the daily briefing through the API', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let agency: request.Agent;
  let ownerId: string;

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    agency = await signedIn(app, mailer, AGENCY);
    await agency.put('/v1/session/company').send({ companyId: LOTUS_ID }).expect(200);
    ownerId = (await asAdmin((client) => client.query<{ id: string }>('SELECT id FROM identity.users WHERE email = $1', [LOTUS_OWNER]))).rows[0]!.id;
  }, 60_000);

  beforeEach(async () => {
    await resetAiLimits(app.get(Database).pool);
    app.get(AiProviderHolder).use(new FakeAiProvider());
  });

  afterAll(async () => {
    await asAdmin(async (client) => {
      await client.query('DELETE FROM insights.briefings WHERE tenant_id = $1', [LOTUS_ID]);
      await client.query('DELETE FROM insights.briefing_settings WHERE tenant_id = $1', [LOTUS_ID]);
    });
    await app?.close();
  });

  it('my briefing now: figures with my rights, alerts, approvals, and the Analyst\'s summary with confidence and reasons', async () => {
    const first = (await owner.get('/v1/insights/briefing').expect(200)).body;
    expect(first.settings).toEqual({ enabled: false, hour: 8, channels: ['in_app'] });
    const made = (await owner.post('/v1/insights/briefing/now').expect(200)).body;
    expect(made).toMatchObject({ language: 'en', ai: true, confidence: '0.80' });
    expect(made.reasons).toHaveLength(2);
    expect(made.figures.map((figure: { metric: string }) => figure.metric)).toEqual(expect.arrayContaining(['leads', 'spend']));
    expect(made.summary).toBe(codeSummary(made));
    expect(made.approvals.length).toBeLessThanOrEqual(5);
    expect((await owner.get('/v1/insights/briefing').expect(200)).body.briefing).toMatchObject({ id: made.id, summary: made.summary });

    // Agency: no money, no company-wide alerts, no approvals.
    const theirs = (await agency.post('/v1/insights/briefing/now').expect(200)).body;
    expect(theirs.figures.some((figure: { metric: string }) => ['spend', 'cost_per_lead'].includes(figure.metric))).toBe(false);
    expect(theirs.anomalies).toEqual([]);
    expect(theirs.approvals).toEqual([]);
  });

  it('a model summary with a number the figures do not hold is replaced by the code\'s', async () => {
    app.get(AiProviderHolder).use(new FakeAiProvider().script({ summary: 'You got 987654 leads yesterday!', confidence: 0.99, reasons: ['made up'] }));
    const made = (await owner.post('/v1/insights/briefing/now').expect(200)).body;
    expect(made).toMatchObject({ ai: false, confidence: null, reasons: [] });
    expect(made.summary).not.toContain('987654');
  });

  it('settings are audited; the scheduler sends once a day on my channels', async () => {
    await owner.put('/v1/insights/briefing/settings').send({ hour: 25 }).expect(400);
    expect((await owner.put('/v1/insights/briefing/settings').send({ enabled: true, hour: 0, channels: ['in_app', 'email', 'whatsapp'] }).expect(200)).body).toEqual({ enabled: true, hour: 0, channels: ['in_app', 'email', 'whatsapp'] });
    const audit = await asAdmin((client) => client.query(`SELECT action FROM audit.entries WHERE tenant_id = $1 AND record_type = 'briefing_settings' AND record_id = $2`, [LOTUS_ID, ownerId]));
    expect(audit.rows).toEqual([{ action: 'update' }]);
    mailer.sent.length = 0;
    const service = app.get(BriefingService);
    const now = new Date('2026-12-11T12:00:00Z');
    // Fix round 1: two processes ticking at the same moment (here two ticks at once) send it once.
    const [a, b] = await Promise.all([service.tick(now), service.tick(now)]);
    expect([...a.sent, ...b.sent].filter((id) => id === ownerId)).toHaveLength(1);
    expect((await service.tick(now)).sent).not.toContain(ownerId);
    expect(mailer.sent.filter((mail) => mail.to === LOTUS_OWNER)).toHaveLength(1);
    expect(mailer.lastTo(LOTUS_OWNER)?.subject).toContain('Your daily briefing');
    const row = await asAdmin((client) => client.query<{ id: string; deliveries: { channel: string; status: string }[] }>(`SELECT id, deliveries FROM insights.briefings WHERE tenant_id = $1 AND user_id = $2 ORDER BY created_at DESC LIMIT 1`, [LOTUS_ID, ownerId]));
    expect(row.rows[0]!.deliveries).toEqual([{ channel: 'in_app', status: 'sent' }, { channel: 'email', status: 'sent' }, { channel: 'whatsapp', status: 'practice' }]);
    const sent = await asAdmin((client) => client.query(`SELECT action FROM audit.entries WHERE record_type = 'briefing' AND record_id = $1`, [row.rows[0]!.id]));
    expect(sent.rows).toEqual([{ action: 'send' }]);
  });
});
