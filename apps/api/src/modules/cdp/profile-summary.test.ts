// M21-07: the AI profile summary — masked facts, service facts only without profiling consent, the
// check of every sentence (invented numbers and contact details fall back to the code's summary),
// sources and time, the cache per person and language (cleared on change), the per-person rate
// limit, languages and permissions.
import type { INestApplication } from '@nestjs/common';
import type request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DESERT_OWNER, LOTUS_ID, LOTUS_MARKETER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { AiProviderHolder } from '../ai/ai-provider-holder.js';
import { resetAiLimits } from '../ai/ai-scope.js';
import { FakeAiProvider } from '../ai/providers.js';
import { ContactsService } from '../contacts/contacts.service.js';
import { Database } from '../../database/database.js';
import { checkSentences, codeSummary, type ProfileFacts } from './profile-summary-text.js';

const unique = () => Math.random().toString(36).slice(2, 8);

const facts: ProfileFacts = {
  profiling: true,
  who: { company: 'Acme Retail', city: 'Pune', country: 'IN', language: 'en', customerSince: '2026-03' },
  account: { name: 'Acme Retail', role: 'champion', score: 64 },
  service: { purchases: 2, lastPurchase: '2026-11-20', formsSent: 1, eventRegistrations: 0 },
  consent: { email: 'given', whatsapp: 'none', sms: 'withdrawn', calls: 'none', profiling: 'given' },
  interests: { pages: ['/pricing', '/features/crm'], events: ['trial_started'] },
  engagement: { last30Days: 12, previous30Days: 4, trend: 'up' },
  scores: { lead: 72, conversion: { score: 81, band: 'high' }, churn: null },
  nextStep: 'sales_call',
};

describe('Profile summary text (M21-07)', () => {
  it('the code writes 3–5 sentences in each language; the check refuses invented numbers, contact details and unknown sources', () => {
    for (const language of ['en', 'ar', 'hi'] as const) {
      const sentences = codeSummary(facts, language);
      expect(sentences.length).toBeGreaterThanOrEqual(3);
      expect(sentences.length).toBeLessThanOrEqual(5);
      expect(checkSentences({ sentences }, facts)).toEqual(sentences);
    }
    expect(codeSummary(facts, 'en').map((sentence) => sentence.text).join(' ')).toContain('Lead score 72, conversion chance high');
    expect(codeSummary(facts, 'hi').at(-1)!.text).toBe('अगला क़दम: कॉल के लिए सेल्स को सौंपें।');
    const good = [
      { text: 'Works at Acme Retail in Pune.', sources: ['who'] },
      { text: 'Viewed pricing; 12 actions in 30 days, lead score 72.', sources: ['interests', 'engagement', 'scores'] },
      { text: 'Hand to sales.', sources: ['next_step'] },
    ];
    expect(checkSentences({ sentences: good }, facts)).not.toBeNull();
    // Arabic-Indic digits count as the same numbers.
    expect(checkSentences({ sentences: [...good.slice(0, 2), { text: 'نقاط ٧٢.', sources: ['scores'] }] }, facts)).not.toBeNull();
    // Fix round 1: Persian digits and the Arabic separators are read too (the briefing's westernDigits).
    expect(checkSentences({ sentences: [...good.slice(0, 2), { text: 'امتیاز ۷۲.', sources: ['scores'] }] }, facts)).not.toBeNull();
    expect(checkSentences({ sentences: [...good.slice(0, 2), { text: 'नक़द ٧٢٫٠ अंक।', sources: ['scores'] }] }, facts)).not.toBeNull();
    expect(checkSentences({ sentences: [...good.slice(0, 2), { text: 'أنفق ۹۸۰۰۰ هذا العام.', sources: ['service'] }] }, facts)).toBeNull();
    expect(checkSentences({ sentences: [...good.slice(0, 2), { text: 'أنفق ٩٨٬٠٠٠ هذا العام.', sources: ['service'] }] }, facts)).toBeNull();
    expect(checkSentences({ sentences: [...good.slice(0, 2), { text: 'نقاط ٧٢٫٥.', sources: ['scores'] }] }, facts)).toBeNull();
    expect(checkSentences({ sentences: [...good.slice(0, 2), { text: 'اتصل ب +۹۱ ۹۸۷۶۵ ۴۳۲۱۰.', sources: ['who'] }] }, facts)).toBeNull();
    expect(checkSentences({ sentences: [...good.slice(0, 2), { text: 'कॉल करें +९१ ९८७६५ ४३२१०।', sources: ['who'] }] }, facts)).toBeNull();
    expect(checkSentences({ sentences: [...good.slice(0, 2), { text: 'Spent 98000 last year.', sources: ['service'] }] }, facts)).toBeNull();
    expect(checkSentences({ sentences: [...good.slice(0, 2), { text: 'Write to a@b.in.', sources: ['who'] }] }, facts)).toBeNull();
    expect(checkSentences({ sentences: [...good.slice(0, 2), { text: 'Call +91 98765 43210.', sources: ['who'] }] }, facts)).toBeNull();
    expect(checkSentences({ sentences: good.slice(0, 2) }, facts)).toBeNull();
    const serviceOnly: ProfileFacts = { ...facts, profiling: false, interests: undefined, engagement: undefined, scores: undefined };
    expect(checkSentences({ sentences: good }, serviceOnly)).toBeNull();
  });
});

describe('AI profile summary (M21-07)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let marketer: request.Agent;
  let viewer: request.Agent;
  let desertOwner: request.Agent;
  let fake: FakeAiProvider;
  const tag = unique();
  const people: Record<string, string> = {};

  const contact = async (firstName: string, extra: Record<string, unknown> = {}) =>
    (await owner.post('/v1/contacts').send({ firstName, lastName: `Sumz${tag}`, email: `${firstName.toLowerCase()}.${tag}@gmail.com`, phone: `98${String(Math.floor(10_000_000 + Math.random() * 89_999_999))}`, city: 'Pune', companyName: 'Kirana Hub', ...extra }).expect(201)).body.id as string;
  const consent = (id: string, purpose: string, status = 'given') => owner.post(`/v1/contacts/${id}/consent`).send({ purpose, status }).expect(201);
  const activity = (contactId: string, type: string, summary: Record<string, unknown>, daysAgo = 1) =>
    asAdmin((admin) =>
      admin.query(`INSERT INTO contacts.events (tenant_id, contact_id, type, occurred_at, channel, summary, source) VALUES ($1, $2, $3, now() - make_interval(days => $4), 'web', $5::jsonb, 'site_script')`, [LOTUS_ID, contactId, type, daysAgo, JSON.stringify(summary)]),
    );

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    desertOwner = await signedIn(app, mailer, DESERT_OWNER);
    people.asha = await contact('Ashaz');
    people.ravi = await contact('Raviz');
    await consent(people.asha!, 'email');
    await consent(people.asha!, 'profiling');
    await consent(people.ravi!, 'email');
    await activity(people.asha!, 'page_view', { page: `/pricing?ref=ashaz.${tag}@gmail.com` });
    await activity(people.asha!, 'page_view', { page: '/pricing' }, 2);
    await activity(people.asha!, 'site_event', { event: 'trial_started', props: { plan: 'pro' } });
    await activity(people.ravi!, 'page_view', { page: '/pricing' });
  });

  beforeEach(async () => {
    await resetAiLimits(app.get(Database).pool);
    fake = new FakeAiProvider();
    app.get(AiProviderHolder).use(fake);
  });

  afterAll(async () => {
    await app.get(ContactsService).idle();
    await app.close();
  });

  it('summarises from masked facts with sources and time, cached per language until the profile changes', async () => {
    expect((await marketer.get(`/v1/contacts/${people.asha}/ai-summary`).expect(200)).body).toEqual({ summary: null });
    const made = (await marketer.post(`/v1/contacts/${people.asha}/ai-summary`).send({ language: 'en' }).expect(200)).body;
    expect(made).toMatchObject({ madeBy: 'ai', serviceOnly: false, language: 'en', cached: false });
    expect(made.sentences.length).toBeGreaterThanOrEqual(3);
    expect(made.sentences.length).toBeLessThanOrEqual(5);
    const text = made.sentences.map((sentence: { text: string }) => sentence.text).join(' ');
    expect(text).toContain('Kirana Hub');
    expect(text).toContain('/pricing');
    expect(text).toContain('trial_started');
    expect(made.sentences.flatMap((sentence: { sources: string[] }) => sentence.sources)).toEqual(expect.arrayContaining(['who', 'interests', 'engagement', 'consent', 'next_step']));
    expect(Date.parse(made.at)).toBeGreaterThan(Date.now() - 60_000);
    // What the model saw: no name, email or phone; the query string was dropped.
    const sent = JSON.stringify(fake.requests.at(-1));
    expect(sent).not.toMatch(/Ashaz|Sumz|gmail\.com|@/);
    expect(fake.requests.at(-1)!.purpose).toBe('summarise.contact');

    // Cached: no second model call; the GET gives it too.
    const again = (await marketer.post(`/v1/contacts/${people.asha}/ai-summary`).send({ language: 'en' }).expect(200)).body;
    expect(again).toMatchObject({ cached: true, at: made.at });
    expect(fake.requests).toHaveLength(1);
    expect((await marketer.get(`/v1/contacts/${people.asha}/ai-summary?language=en`).expect(200)).body.summary.cached).toBe(true);

    // Hindi is its own entry; Arabic as well.
    const hindi = (await marketer.post(`/v1/contacts/${people.asha}/ai-summary`).send({ language: 'hi' }).expect(200)).body;
    expect(hindi.sentences.at(-1).text).toMatch(/^अगला क़दम/);
    const arabic = (await marketer.post(`/v1/contacts/${people.asha}/ai-summary`).send({ language: 'ar' }).expect(200)).body;
    expect(arabic.sentences.at(-1).text).toMatch(/^الخطوة التالية/);

    // Any change to the profile clears every language.
    await owner.patch(`/v1/contacts/${people.asha}`).send({ city: 'Mumbai' }).expect(200);
    expect((await marketer.get(`/v1/contacts/${people.asha}/ai-summary?language=en`).expect(200)).body).toEqual({ summary: null });
    expect((await marketer.get(`/v1/contacts/${people.asha}/ai-summary?language=hi`).expect(200)).body).toEqual({ summary: null });
    // So does new activity.
    await marketer.post(`/v1/contacts/${people.asha}/ai-summary`).send({ language: 'en' }).expect(200);
    await activity(people.asha!, 'page_view', { page: '/blog' });
    expect((await marketer.get(`/v1/contacts/${people.asha}/ai-summary?language=en`).expect(200)).body).toEqual({ summary: null });
  });

  it('without profiling consent: service facts only', async () => {
    const made = (await marketer.post(`/v1/contacts/${people.ravi}/ai-summary`).send({ language: 'en' }).expect(200)).body;
    expect(made.serviceOnly).toBe(true);
    const seen = JSON.parse((fake.requests.at(-1)!.meta as { facts: unknown } & Record<string, unknown>) ? JSON.stringify((fake.requests.at(-1)!.meta as { facts: unknown }).facts) : '{}');
    expect(seen).not.toHaveProperty('interests');
    expect(seen).not.toHaveProperty('scores');
    const text = made.sentences.map((sentence: { text: string }) => sentence.text).join(' ');
    expect(text).not.toContain('/pricing');
    expect(text).toContain('No profiling consent');
  });

  it('a model answer with an invented number or a contact detail is replaced by the code\'s summary', async () => {
    fake.script({ sentences: [{ text: 'Works at Kirana Hub.', sources: ['who'] }, { text: 'Spent ₹98,000 this year.', sources: ['service'] }, { text: 'Call now.', sources: ['next_step'] }] });
    const made = (await marketer.post(`/v1/contacts/${people.ravi}/ai-summary`).send({ language: 'en', refresh: true }).expect(200)).body;
    expect(made.madeBy).toBe('code');
    expect(made.sentences.map((sentence: { text: string }) => sentence.text).join(' ')).not.toContain('98');
    fake.script({ sentences: [{ text: 'Works at Kirana Hub.', sources: ['who'] }, { text: 'Email raviz@example.in.', sources: ['who'] }, { text: 'Call now.', sources: ['next_step'] }] });
    expect((await marketer.post(`/v1/contacts/${people.ravi}/ai-summary`).send({ language: 'en', refresh: true }).expect(200)).body.madeBy).toBe('code');
    fake.script('not json at all', 'still not json', 'nope');
    expect((await marketer.post(`/v1/contacts/${people.ravi}/ai-summary`).send({ language: 'en', refresh: true }).expect(200)).body.madeBy).toBe('code');
  });

  it('fix round 1: a summary is never stored or shown when the facts changed while it was made, or since', async () => {
    const id = await contact('Meenaz');
    await consent(id, 'profiling');
    // New activity arrives while the model is answering.
    const complete = fake.complete.bind(fake);
    fake.complete = async (request) => {
      await activity(id, 'page_view', { page: '/checkout' }, 0);
      return complete(request);
    };
    const made = (await marketer.post(`/v1/contacts/${id}/ai-summary`).send({ language: 'en' }).expect(200)).body;
    expect(made).toMatchObject({ madeBy: 'code', cached: false });
    expect(made.sentences.map((sentence: { text: string }) => sentence.text).join(' ')).toContain('/checkout');
    expect((await asAdmin((db) => db.query('SELECT 1 FROM cdp.profile_summaries WHERE contact_id = $1', [id]))).rowCount).toBe(0);
    fake.complete = complete;
    // Made and stored from the facts as they are.
    const stored = (await marketer.post(`/v1/contacts/${id}/ai-summary`).send({ language: 'en' }).expect(200)).body;
    expect(stored).toMatchObject({ madeBy: 'ai', cached: false });
    expect((await marketer.get(`/v1/contacts/${id}/ai-summary?language=en`).expect(200)).body.summary).toMatchObject({ cached: true });
    // A change the cache-clearing trigger missed (here: written with triggers off): the old summary is not served.
    await asAdmin(async (db) => {
      await db.query('SET session_replication_role = replica');
      await db.query(`INSERT INTO contacts.events (tenant_id, contact_id, type, occurred_at, channel, summary, source) VALUES ($1, $2, 'page_view', now(), 'web', '{"page":"/careers"}', 'site_script')`, [LOTUS_ID, id]);
    });
    expect((await asAdmin((db) => db.query('SELECT 1 FROM cdp.profile_summaries WHERE contact_id = $1', [id]))).rowCount).toBe(1);
    expect((await marketer.get(`/v1/contacts/${id}/ai-summary?language=en`).expect(200)).body).toEqual({ summary: null });
    const remade = (await marketer.post(`/v1/contacts/${id}/ai-summary`).send({ language: 'en' }).expect(200)).body;
    expect(remade.cached).toBe(false);
    expect(remade.sentences.map((sentence: { text: string }) => sentence.text).join(' ')).toContain('/careers');
  });

  it('per-person rate limit; contacts:view and agents:use; another company is "not found"', async () => {
    for (let call = 0; call < 20; call += 1) await marketer.post(`/v1/contacts/${people.ravi}/ai-summary`).send({ refresh: true }).expect(200);
    expect((await marketer.post(`/v1/contacts/${people.ravi}/ai-summary`).send({ refresh: true }).expect(429)).body.error.code).toBe('ai_rate_limited');
    await viewer.post(`/v1/contacts/${people.ravi}/ai-summary`).send({}).expect(403);
    await viewer.get(`/v1/contacts/${people.ravi}/ai-summary`).expect(403);
    await desertOwner.post(`/v1/contacts/${people.ravi}/ai-summary`).send({}).expect(404);
    await owner.post(`/v1/contacts/${people.ravi}/ai-summary`).send({ refresh: 'yes' }).expect(400);
  });
});
