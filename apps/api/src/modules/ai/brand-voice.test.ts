// M02-06: brand voice and knowledge: the deterministic checks (EN/AR/HI), the catalogue import,
// the settings API (permissions, audit, brand scope, company isolation) and the preview with the
// fake provider.
import type { INestApplication } from '@nestjs/common';
import type request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AGENCY, DESERT_OWNER, LOTUS_ID, LOTUS_MANAGER, LOTUS_MARKETER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { CountryPacksService } from '../country-packs/country-packs.service.js';
import { AiGateway } from './ai-gateway.js';
import { AiProviderHolder } from './ai-provider-holder.js';
import { DEFAULT_CLAIMS, DEFAULT_TONES, effectiveVoice, voicePrompt } from './brand-voice.js';
import { BrandVoiceService, parseCatalogue } from './brand-voice.service.js';
import { type BannedTerm, type CheckOptions, inLanguage, normaliseText, runContentChecks } from './content-checks.js';
import { FakeAiProvider } from './providers.js';

const options = (extra: Partial<CheckOptions> = {}): CheckOptions => ({ banned: [], claims: DEFAULT_CLAIMS, pricing: null, optOutPhrases: null, ...extra });
const banned = (...terms: (string | Partial<BannedTerm>)[]): BannedTerm[] => terms.map((term) => (typeof term === 'string' ? { text: term, match: 'exact', language: 'all' } : { match: 'exact', language: 'all', text: '', ...term }));
const codes = (text: string, extra: Partial<CheckOptions> = {}) => runContentChecks(text, options(extra)).map((item) => `${item.code}:${item.term}`);

describe('M02-06 content checks (unit)', () => {
  it('normalises case, Arabic marks and letter forms, Hindi nukta, zero-width characters and digits', () => {
    expect(normaliseText('  CHEAP   Deal ')).toBe('cheap deal');
    expect(normaliseText('أَرْخَص إِلى')).toBe('ارخص الي');
    expect(normaliseText('مدرسة')).toBe('مدرسه');
    expect(normaliseText('फ़्री')).toBe(normaliseText('फ्री'));
    expect(normaliseText('fr​ee‍')).toBe('free');
    expect(normaliseText('٩٩٪ और ९९')).toBe('99% और 99');
  });

  it('banned words: English case, exact words only, and * patterns', () => {
    const list = banned('free', { text: 'cheap*', match: 'pattern' });
    expect(codes('Totally FREE today', { banned: list })).toEqual(['banned_word:free']);
    expect(codes('Freedom sale', { banned: list })).toEqual([]);
    expect(codes('The cheapest sofa', { banned: list, claims: { ...DEFAULT_CLAIMS, noAbsoluteClaims: false } })).toEqual(['banned_word:cheap*']);
    expect(codes('fr​ee delivery', { banned: list })).toEqual(['banned_word:free']);
  });

  it('banned words: Arabic with diacritics, hamza forms and attached prefixes', () => {
    const list = banned('رخيص', 'مجاني');
    expect(codes('أثاث رَخِيص جدًا', { banned: list })).toEqual(['banned_word:رخيص']);
    expect(codes('والمجاني للجميع', { banned: list })).toEqual(['banned_word:مجاني']);
    expect(codes('توصيل سريع', { banned: list })).toEqual([]);
  });

  it('banned words: Hindi with and without nukta, Hinglish in Latin letters', () => {
    const list = banned('फ्री', 'sasta');
    expect(codes('आज फ़्री डिलीवरी', { banned: list })).toEqual(['banned_word:फ्री']);
    expect(codes('Bilkul SASTA maal', { banned: list })).toEqual(['banned_word:sasta']);
  });

  it('claims: absolute claims in EN, AR, HI are flagged unless proven or switched off', () => {
    expect(codes('The best sofas, guaranteed!')).toEqual(['unsupported_claim:best', 'unsupported_claim:guaranteed']);
    expect(codes('100% cotton, #1 in Pune')).toEqual(['unsupported_claim:#1', 'unsupported_claim:100%']);
    expect(codes('الأفضل في دبي')).toEqual(['unsupported_claim:افضل']);
    expect(codes('सबसे सस्ता सोफ़ा')).toEqual(['unsupported_claim:सबसे सस्ता']);
    expect(codes('Delivery guaranteed in 2 days', { claims: { ...DEFAULT_CLAIMS, proven: ['delivery guaranteed'] } })).toEqual([]);
    expect(codes('The best sofas', { claims: { ...DEFAULT_CLAIMS, noAbsoluteClaims: false } })).toEqual([]);
    expect(codes('New sofas for your living room')).toEqual([]);
  });

  it('prices per country: currency from the UAE pack, the India fallback, and total prices', () => {
    const packs = new CountryPacksService();
    const service = new BrandVoiceService(null as never, null as never, packs, null as never, null as never);
    const voice = effectiveVoice(null, null);
    const ae = service.checkOptions(voice, { language: 'en', country: 'AE', channel: 'email', category: 'promotional' });
    const india = service.checkOptions(voice, { language: 'en', country: 'IN', channel: 'email', category: 'promotional' });
    expect(codes('Sofas now only 999!', ae)).toEqual(['price_without_currency:AED']);
    expect(codes('Sofas now only AED 999!', ae)).toEqual([]);
    expect(codes('أريكة بسعر 999 درهم', ae)).toEqual([]);
    expect(codes('أريكة بسعر ٩٩٩', ae)).toEqual(['price_without_currency:AED']);
    expect(codes('Sofas only 4999', india)).toEqual(['price_without_currency:INR']);
    expect(codes('Sofas only ₹4,999', india)).toEqual([]);
    expect(codes('सोफ़ा सिर्फ 4999 रुपये', india)).toEqual([]);
    expect(codes('20% off now', india)).toEqual([]);
    expect(codes('Sofas AED 999 + VAT', ae)).toEqual(['price_not_total:+ vat']);
    expect(codes('Sofas ₹4999, GST extra', india)).toEqual(['price_not_total:gst extra']);
    expect(codes('أريكة 999 درهم غير شامل الضريبة', ae)).toEqual(['price_not_total:غير شامل']);
  });

  it('compliance phrases: promotional SMS needs opt-out text (pack phrases; India: the STOP words)', () => {
    const service = new BrandVoiceService(null as never, null as never, new CountryPacksService(), null as never, null as never);
    const voice = effectiveVoice(null, null);
    const ae = service.checkOptions(voice, { language: 'en', country: 'AE', channel: 'sms', category: 'promotional' });
    expect(codes('New sofas in store', ae)).toEqual(['opt_out_missing:']);
    expect(codes('New sofas in store. Reply STOP to opt out', ae)).toEqual([]);
    // "send B" without where to send it is not usable: the number 7726 (or STOP) must be there.
    expect(codes('أرائك جديدة. لإلغاء الاشتراك أرسل B', ae)).toEqual(['opt_out_missing:']);
    expect(codes('أرائك جديدة. لإلغاء الاشتراك أرسل B إلى 7726', ae)).toEqual([]);
    const india = service.checkOptions(voice, { language: 'hi', country: 'IN', channel: 'sms', category: 'promotional' });
    expect(codes('नए सोफ़े आ गए', india)).toEqual(['opt_out_missing:']);
    expect(codes('नए सोफ़े आ गए। बंद करने के लिए STOP भेजें', india)).toEqual([]);
    expect(service.checkOptions(voice, { language: 'en', country: 'AE', channel: 'whatsapp', category: 'promotional' }).optOutPhrases).toBeNull();
    expect(service.checkOptions(voice, { language: 'en', country: 'AE', channel: 'sms', category: 'transactional' }).optOutPhrases).toBeNull();
  });

  it('language of an answer by script (Hinglish allowed when the tone says so)', () => {
    expect(inLanguage('مرحبا بكم', 'ar')).toBe(true);
    expect(inLanguage('नमस्ते दोस्तों', 'hi')).toBe(true);
    expect(inLanguage('Namaste dosto', 'hi')).toBe(false);
    expect(inLanguage('Namaste dosto', 'hi', true)).toBe(true);
    expect(inLanguage('Hello', 'en')).toBe(true);
  });

  it('company default + brand override: sections replace, banned words add up; the prompt block', () => {
    const company = { guide: { description: 'Warm and plain.', do: ['Say "you"'], dont: ['Shout'], examples: ['Your home, your way.'] }, tone: DEFAULT_TONES, banned: banned('cheap'), claims: DEFAULT_CLAIMS };
    const brand = { guide: null, tone: { ...DEFAULT_TONES, ar: { ...DEFAULT_TONES.ar, dialect: 'gulf' as const, emoji: true } }, banned: banned('free', 'CHEAP'), claims: null };
    const voice = effectiveVoice(company, brand);
    expect(voice.banned.map((item) => item.text)).toEqual(['cheap', 'free']);
    expect(voice.guide.description).toBe('Warm and plain.');
    expect(voice.tone.ar.dialect).toBe('gulf');
    const block = voicePrompt('Lotus Home', voice, 'ar', [{ name: 'Sofa', description: '', price: '999.00', currency: 'AED', category: 'Living', url: '', languages: ['en'] }, { name: 'Lamp', description: '', price: null, currency: null, category: '', url: '', languages: [] }]);
    expect(block).toContain('Tone for Arabic: formal tone, emoji allowed');
    expect(block).toContain('Gulf Arabic');
    expect(block).toContain('Never use these words or phrases: cheap, free.');
    expect(block).toContain('Lamp');
    expect(block).not.toContain('Sofa');
    expect(voicePrompt('Lotus Home', voice, 'hi', [])).toContain('Hindi in Devanagari script');
  });

  it('catalogue rows: headings in any of the three languages; every problem listed', () => {
    const ok = parseCatalogue(['Product', 'السعر', 'Currency', 'Link', 'भाषा'], [{ row: 2, cells: ['Sofa', '1,299.50', 'aed', 'https://x.test/sofa', 'en, ar'] }]);
    expect(ok).toEqual({ items: [{ name: 'Sofa', description: '', price: '1299.50', currency: 'AED', category: '', url: 'https://x.test/sofa', languages: ['en', 'ar'] }], problems: [] });
    const bad = parseCatalogue(['name', 'price', 'currency', 'url', 'languages'], [
      { row: 2, cells: ['', '10', 'AED', '', ''] },
      { row: 3, cells: ['Lamp', '12.345', '', 'javascript:alert(1)', 'fr'] },
    ]);
    expect(bad.problems).toEqual([
      { row: 2, field: 'name', code: 'required' },
      { row: 3, field: 'price', code: 'invalid' },
      { row: 3, field: 'currency', code: 'required' },
      { row: 3, field: 'url', code: 'invalid' },
      { row: 3, field: 'languages', code: 'invalid' },
    ]);
    expect(parseCatalogue(['price'], [{ row: 2, cells: ['1'] }]).problems).toEqual([{ row: 1, field: 'name', code: 'required' }]);
  });
});

const csv = (text: string) => ({ fileName: 'products.csv', content: Buffer.from(text).toString('base64') });
const VOICE = {
  guide: { description: 'Warm, plain and honest.', do: ['Speak to one person'], dont: ['Use capitals for emphasis'], examples: ['Your home, made easy.'] },
  tone: { en: { formality: 'friendly', emoji: false, sentenceLength: 'short' }, ar: { formality: 'formal', emoji: false, sentenceLength: 'short', dialect: 'gulf' }, hi: { formality: 'neutral', emoji: true, sentenceLength: 'medium', script: 'hinglish' } },
  banned: [{ text: 'cheap', match: 'exact', language: 'all' }, { text: 'رخيص', match: 'exact', language: 'ar' }],
  claims: { noAbsoluteClaims: true, totalPrices: true, proven: [] },
};

describe('M02-06 /v1/brand-voice', () => {
  let app: INestApplication;
  let holder: AiProviderHolder;
  let fake: FakeAiProvider;
  let owner: request.Agent;
  let manager: request.Agent;
  let marketer: request.Agent;
  let viewer: request.Agent;
  let agency: request.Agent;
  let desert: request.Agent;
  let home: string;
  let kids: string;

  beforeAll(async () => {
    const mailer = new RecordingMailer();
    app = await createTestApp(mailer);
    holder = app.get(AiProviderHolder);
    await resetSignInLimits();
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    manager = await signedIn(app, mailer, LOTUS_MANAGER);
    marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    desert = await signedIn(app, mailer, DESERT_OWNER);
    agency = await signedIn(app, mailer, AGENCY);
    const brands = (await owner.get('/v1/brands').expect(200)).body.items as { id: string; name: string }[];
    home = brands.find((brand) => brand.name === 'Lotus Home')!.id;
    kids = brands.find((brand) => brand.name === 'Lotus Kids')!.id;
    await agency.put('/v1/session/company').send({ companyId: LOTUS_ID }).expect(200);
  });

  afterAll(async () => {
    await asAdmin((client) => client.query('DELETE FROM ai.catalogue_items; DELETE FROM ai.brand_voices'));
    await app.close();
  });

  beforeEach(async () => {
    fake = new FakeAiProvider();
    holder.use(fake);
    app.get(AiGateway).resetBreakers();
  });

  it('Owner saves the company default and a brand override; both are audited; the overview merges them', async () => {
    // Other test files (brand kits, content drafts) may already have audited brand voices: count only ours.
    const since = await asAdmin(async (client) => (await client.query(`SELECT coalesce(max(seq), 0) AS seq FROM audit.entries`)).rows[0].seq);
    const saved = await owner.put('/v1/brand-voice/company').send(VOICE).expect(200);
    expect(saved.body.voice.tone.ar.dialect).toBe('gulf');
    await owner.put(`/v1/brand-voice/${home}`).send({ banned: [{ text: 'free', match: 'exact', language: 'en' }], claims: { noAbsoluteClaims: true, totalPrices: true, proven: ['delivery guaranteed'] } }).expect(200);
    const overview = (await owner.get('/v1/brand-voice').expect(200)).body;
    expect(overview).toMatchObject({ country: 'IN', canEdit: true, canPreview: true });
    expect(overview.company.voice.guide.description).toBe('Warm, plain and honest.');
    const brand = overview.brands.find((item: { id: string }) => item.id === home);
    expect(brand.voice.guide).toBeNull();
    expect(brand.effective.guide.description).toBe('Warm, plain and honest.');
    expect(brand.effective.banned.map((item: { text: string }) => item.text)).toEqual(['cheap', 'رخيص', 'free']);
    expect(brand.effective.claims.proven).toEqual(['delivery guaranteed']);
    const audit = await asAdmin(async (client) => (await client.query(`SELECT action, record_label, after FROM audit.entries WHERE record_type = 'brand_voice' AND seq > $1 ORDER BY seq`, [since])).rows);
    expect(audit.map((entry) => `${entry.action}:${entry.record_label}`)).toEqual(['create:Company default', 'create:Lotus Home']);
    await owner.put('/v1/brand-voice/company').send({ ...VOICE, banned: [] }).expect(200);
    const update = await asAdmin(async (client) => (await client.query(`SELECT before, after FROM audit.entries WHERE record_type = 'brand_voice' AND action = 'update' AND seq > $1 ORDER BY seq`, [since])).rows);
    expect(update[0].before.banned).toHaveLength(2);
    expect(update[0].after.banned).toEqual([]);
    await owner.put('/v1/brand-voice/company').send(VOICE).expect(200);
  });

  it('rejects wrong shapes with field problems', async () => {
    const bad = await owner.put('/v1/brand-voice/company').send({ ...VOICE, tone: { ...VOICE.tone, ar: { ...VOICE.tone.ar, dialect: 'egyptian' } }, banned: [{ text: 'x' }], extra: 1 }).expect(400);
    expect(bad.body.error.fields.map((field: { field: string }) => field.field)).toEqual(expect.arrayContaining(['body', 'tone.ar', 'banned[0]']));
    await owner.put('/v1/brand-voice/not-a-brand').send(VOICE).expect(404);
  });

  it('permissions: Owner and Manager change; Marketer and Viewer read only; Agency only their brands', async () => {
    await manager.put(`/v1/brand-voice/${kids}`).send({ tone: VOICE.tone }).expect(200);
    await marketer.put(`/v1/brand-voice/${kids}`).send({ tone: VOICE.tone }).expect(403);
    await viewer.put('/v1/brand-voice/company').send(VOICE).expect(403);
    expect((await marketer.get('/v1/brand-voice').expect(200)).body.canEdit).toBe(false);
    await marketer.post(`/v1/brand-voice/${home}/catalogue`).send(csv('name\nSofa')).expect(403);

    const scoped = (await agency.get('/v1/brand-voice').expect(200)).body;
    expect(scoped.company).toBeNull();
    expect(scoped.brands.map((brand: { name: string }) => brand.name)).toEqual(['Lotus Home']);
    expect(scoped.brands[0].effective.guide.description).toBe('Warm, plain and honest.');
    await agency.get(`/v1/brand-voice/${kids}/catalogue`).expect(404);
    await agency.put(`/v1/brand-voice/${home}`).send({}).expect(403);
  });

  it('company isolation: another company never sees or changes these voices', async () => {
    const other = (await desert.get('/v1/brand-voice').expect(200)).body;
    expect(other.company.voice).toBeNull();
    expect(other.brands.map((brand: { id: string }) => brand.id)).not.toContain(home);
    await desert.put(`/v1/brand-voice/${home}`).send({}).expect(404);
    await desert.get(`/v1/brand-voice/${home}/catalogue`).expect(404);
  });

  it('catalogue: CSV import replaces the scope’s products; a file with any bad row imports nothing', async () => {
    const good = 'Name,Description,Price,Currency,Category,URL,Languages\nOak sofa,Three seats,"45,999.00",INR,Living,https://lotus.test/sofa,"en,hi"\nDesk lamp,,1299,INR,Lighting,,\n';
    expect((await owner.post(`/v1/brand-voice/${home}/catalogue`).send(csv(good)).expect(200)).body).toEqual({ imported: 2, replaced: 0 });
    const items = (await marketer.get(`/v1/brand-voice/${home}/catalogue`).expect(200)).body.items;
    expect(items[0]).toEqual({ name: 'Oak sofa', description: 'Three seats', price: '45999.00', currency: 'INR', category: 'Living', url: 'https://lotus.test/sofa', languages: ['en', 'hi'] });

    const bad = 'Name,Price,Currency\nBed,12000,INR\n,500,INR\nRug,12.999,\n';
    const refused = await owner.post(`/v1/brand-voice/${home}/catalogue`).send(csv(bad)).expect(422);
    expect(refused.body.error.code).toBe('catalogue_has_errors');
    expect(refused.body.error.details.problems).toEqual([
      { row: 3, field: 'name', code: 'required' },
      { row: 4, field: 'price', code: 'invalid' },
      { row: 4, field: 'currency', code: 'required' },
    ]);
    // Nothing half-imported: the earlier catalogue is still there, untouched.
    expect((await owner.get(`/v1/brand-voice/${home}/catalogue`).expect(200)).body.items.map((item: { name: string }) => item.name)).toEqual(['Oak sofa', 'Desk lamp']);
    await owner.post(`/v1/brand-voice/${home}/catalogue`).send({ fileName: 'x.exe', content: Buffer.from('a').toString('base64') }).expect(400);
    const audit = await asAdmin(async (client) => (await client.query(`SELECT action, after FROM audit.entries WHERE record_type = 'brand_catalogue'`)).rows);
    expect(audit).toEqual([{ action: 'import', after: { fileName: 'products.csv', items: 2, replaced: 0 } }]);
    // The products reach the Content agent's prompt block.
    const service = app.get(BrandVoiceService);
    const context = { tenantId: LOTUS_ID, role: 'owner' as const, userId: '00000000-0000-4000-8000-000000000000', userName: 'Test', permissions: [], brandIds: null };
    const block = await service.promptFor(context, home, 'hi');
    expect(block).toContain('Oak sofa | INR 45999.00 | Living | https://lotus.test/sofa');
    expect(block).not.toContain('Desk lamp | INR 1299.00 | Lighting | ');
    expect(block).toContain('Hinglish');
  });

  it('check: deterministic, no AI call; brand banned words and pack rules together', async () => {
    const result = await marketer.post(`/v1/brand-voice/${home}/check`).send({ text: 'The best FREE sofa, only 999', language: 'en', country: 'AE', channel: 'sms', category: 'promotional' }).expect(200);
    expect(result.body.violations.map((item: { code: string }) => item.code)).toEqual(['banned_word', 'unsupported_claim', 'opt_out_missing', 'price_without_currency']);
    expect(fake.requests).toHaveLength(0);
    await marketer.post(`/v1/brand-voice/${home}/check`).send({ text: 'x', channel: 'fax' }).expect(400);
  });

  it('preview: the Content agent rewrites with the voice in its prompt and content.check; the checks run again on the rewrite', async () => {
    const answer = (await marketer.post(`/v1/brand-voice/${home}/preview`).send({ text: 'The best cheap sofa in Dubai, guaranteed! Only AED 999. Reply STOP to opt out', language: 'ar', country: 'AE' }).expect(200)).body;
    expect(answer.original.violations.map((item: { code: string }) => item.code)).toEqual(['banned_word', 'unsupported_claim', 'unsupported_claim']);
    expect(answer.rewrite.text).toContain('إعادة صياغة تجريبية');
    expect(answer.rewrite.text).not.toMatch(/cheap|best|guaranteed/i);
    expect(answer.rewrite.violations).toEqual([]);
    // The rewrite kept only "Reply STOP": UAE AI rewrites must carry 7726, so the standard line is added (third live eval).
    expect(answer.rewrite.text).toContain('7726');
    expect(answer.rewrite.fixes).toEqual(['opt_out_added']);
    expect(answer.rewrite.confidence).toBe('0.60');
    // CW-5: the voice is data in the first message (framed), never in the instructions.
    const system = fake.requests[0]!.system;
    expect(system).not.toContain('Brand voice of Lotus Home');
    const voiceBlock = /<data label="brand_voice">[\s\S]*?<\/data>/.exec(fake.requests[0]!.messages[0]!.content)?.[0] ?? '';
    expect(voiceBlock).toContain('Brand voice of Lotus Home');
    expect(voiceBlock).toContain('Gulf Arabic');
    expect(voiceBlock).toContain('Never use these words or phrases: cheap, رخيص.');
    expect(fake.requests[0]!.meta?.tools).toEqual(['content.check', 'content.rewrite']);
    const run = (await owner.get(`/v1/ai/runs/${answer.runId}`).expect(200)).body;
    expect(run.steps.find((step: { kind: string }) => step.kind === 'tool')).toMatchObject({ tool: 'content.check', outcome: 'executed' });

    // A rewrite that still breaks a rule: the checks win and the confidence drops.
    // Twice: the corrective second turn (live eval) gets the same bad answer.
    fake.script({ action: 'final', answer: { text: 'Cheap sofas!', confidence: 0.95 } }, { action: 'final', answer: { text: 'Cheap sofas!', confidence: 0.95 } });
    const flagged = (await marketer.post(`/v1/brand-voice/${home}/preview`).send({ text: 'Sofas', language: 'en', channel: 'email' }).expect(200)).body;
    expect(flagged.rewrite.violations[0].code).toBe('banned_word');
    expect(flagged.rewrite.confidence).toBe('0.30');
    fake.script({ action: 'final', answer: {} });
    expect((await marketer.post(`/v1/brand-voice/${home}/preview`).send({ text: 'Sofas', language: 'en' }).expect(422)).body.error.code).toBe('voice_preview_failed');
    await viewer.post(`/v1/brand-voice/${home}/preview`).send({ text: 'Sofas', language: 'en' }).expect(403);
    await agency.post(`/v1/brand-voice/${kids}/preview`).send({ text: 'Sofas', language: 'en' }).expect(404);
    await marketer.post(`/v1/brand-voice/${home}/preview`).send({ text: 'x'.repeat(1001), language: 'en' }).expect(400);
  });
});
