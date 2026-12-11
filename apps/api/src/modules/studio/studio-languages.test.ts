// M23-07: seven more Indian languages — writing natively with the cultural profile, each checked
// against its own script, absolute claims in these languages, the brand's banned words in any
// language, festivals only where the profile holds them, Adapt as a new linked piece with notes,
// language and direction on every piece, and voice-overs in these languages.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { brief, ok, type StudioWorld, studioWorld } from '../../../test/studio-fixture.js';
import { DEFAULT_CLAIMS } from '../ai/brand-voice.js';
import { bannedFor, checkPiece } from './studio-checks.js';
import { culturePrompt, festivalChecks, festivalsIn } from './studio-culture.js';
import { CONTENT_LANGUAGES, mainScript, scriptMatches } from './studio-languages.js';

const options = { banned: [], claims: DEFAULT_CLAIMS, pricing: null, optOutPhrases: null };
const ad = (text: string) => ({ headlines: [text, 'இரண்டாவது', 'மூன்றாவது'], primaryText: text, description: '', cta: 'shop_now' });

describe('M23-07 languages, scripts, claims and festivals (pure)', () => {
  it('each language is checked against its own script; Marathi is Devanagari', () => {
    expect(scriptMatches('புதிய பருவம் வந்துவிட்டது', 'ta')).toBe(true);
    expect(scriptMatches('नया मौसम आ गया है', 'ta')).toBe(false);
    expect(scriptMatches('नवा हंगाम आला आहे', 'mr')).toBe(true);
    expect(scriptMatches('New season is here', 'mr')).toBe(false);
    expect(scriptMatches('കേരള Lotus Home', 'ml')).toBe(false);
    expect(scriptMatches('നിങ്ങളുടെ വീട് Lotus', 'ml')).toBe(true);
    expect(mainScript('નવી મોસમ')).toBe('gujarati');
    expect(mainScript('নতুন মরসুম')).toBe('bengali');
    expect(mainScript('ಹೊಸ ಋತು')).toBe('kannada');
    expect(mainScript('కొత్త సీజన్')).toBe('telugu');
  });

  it('absolute claims in the new languages block; banned words of any language apply to them', () => {
    const codes = (text: string, language: (typeof CONTENT_LANGUAGES)[number], extra = {}) => checkPiece('ad_copy', ad(text), language, { ...options, ...extra }).checks.violations.map((item) => `${item.code}:${item.term}`);
    expect(codes('இது உத்தரவாதம் உள்ள தள்ளுபடி', 'ta')).toEqual(['unsupported_claim:உத்தரவாதம்']);
    expect(codes('এটা সেরা অফার', 'bn')).toEqual(['unsupported_claim:সেরা']);
    expect(codes('ಇದು ಅತ್ಯುತ್ತಮ ಕೊಡುಗೆ', 'kn')).toEqual(['unsupported_claim:ಅತ್ಯುತ್ತಮ']);
    const terms = [{ text: 'sasta', match: 'exact' as const, language: 'hi' as const }, { text: 'cheap', match: 'exact' as const, language: 'en' as const }];
    expect(bannedFor(terms, 'en').map((item) => item.text)).toEqual(['cheap']);
    expect(bannedFor(terms, 'ta').map((item) => item.text)).toEqual(['sasta', 'cheap']);
    expect(codes('புதிய sasta தள்ளுபடி', 'ta', { banned: bannedFor(terms, 'ta') })).toEqual(['banned_word:sasta']);
  });

  it('a festival outside the profile is a warning; inside it, none', () => {
    expect(festivalsIn('ഓണം ആശംസകൾ, Onam sale')).toEqual(['onam']);
    expect(festivalChecks('ഓണം ആശംസകൾ', 'ml')).toEqual([]);
    expect(festivalChecks('Onam ઓફર', 'gu')).toEqual([{ code: 'festival_out_of_profile', severity: 'warn', term: 'onam' }]);
    expect(festivalChecks('দীপাবলি আর দুর্গাপূজা', 'bn')).toEqual([]);
    expect(festivalChecks('Diwali sale', 'ar')).toEqual([{ code: 'festival_out_of_profile', severity: 'warn', term: 'diwali' }]);
    expect(festivalChecks('Onam and Pongal', 'en')).toEqual([]);
    const { checks } = checkPiece('ad_copy', { headlines: ['ઉત્તરાયણ', 'Pongal ઓફર', 'નવું'], primaryText: 'નવી મોસમ', description: 'નવું જુઓ', cta: 'shop_now' }, 'gu', options);
    expect(checks.violations).toEqual([{ code: 'festival_out_of_profile', severity: 'warn', term: 'pongal' }]);
    expect(checks.blocking, JSON.stringify(checks)).toBe(0);
    expect(culturePrompt('ta')).toContain('வணக்கம்');
    expect(culturePrompt('ta')).toContain('pongal');
  });
});

describe('M23-07 languages through the API', () => {
  let w: StudioWorld;
  let home: string;
  beforeAll(async () => {
    w = await studioWorld();
    home = w.brand('Lotus Home');
  });
  afterAll(async () => {
    await w.app.close();
  });
  beforeEach(async () => {
    await w.reset();
  });

  it('writes natively in every new language with its cultural profile; the language and direction come with the piece', async () => {
    const overview = ok(await w.marketer.get('/v1/studio'));
    expect(overview.languages).toEqual(['en', 'ar', 'hi', 'ta', 'te', 'bn', 'mr', 'gu', 'kn', 'ml']);
    for (const language of ['ta', 'te', 'bn', 'mr', 'gu', 'kn', 'ml']) {
      await w.reset();
      const made = ok(await w.marketer.post('/v1/studio/pieces/write').send({ brandId: home, kind: 'ad_copy', language, brief: brief() }));
      expect(made.status, `${language} ${JSON.stringify(made)}`).toBe('created');
      const piece = ok(await w.marketer.get(`/v1/studio/pieces/${made.pieceId}`));
      expect(piece).toMatchObject({ language, direction: 'ltr' });
      expect(piece.checks.languageOk).toBe(true);
    }
    const system = w.fake().requests.at(-1)!.system;
    expect(system).toContain('Cultural profile for Malayalam');
  });

  it('a save in the wrong script blocks Ready; Adapt makes a new linked piece with notes', async () => {
    const made = ok(await w.marketer.post('/v1/studio/pieces/write').send({ brandId: home, kind: 'ad_copy', language: 'en', brief: brief() }));
    const adapted = ok(await w.marketer.post(`/v1/studio/pieces/${made.pieceId}/adapt`).send({ language: 'ta' }));
    expect(adapted.status).toBe('created');
    const piece = ok(await w.marketer.get(`/v1/studio/pieces/${adapted.pieceId}`));
    expect(piece.language).toBe('ta');
    expect(piece.source.adaptedFrom).toMatchObject({ id: made.pieceId, language: 'en' });
    expect(piece.source.notes).toHaveLength(4);
    expect(w.fake().requests.at(-1)!.system).toContain('Cultural profile for Tamil');
    await w.marketer.post(`/v1/studio/pieces/${made.pieceId}/adapt`).send({ language: 'en' }).expect(400);
    await w.marketer.post(`/v1/studio/pieces/${made.pieceId}/adapt`).send({ language: 'fr' }).expect(400);
    await w.viewer.post(`/v1/studio/pieces/${made.pieceId}/adapt`).send({ language: 'ta' }).expect(403);
    await w.desert.post(`/v1/studio/pieces/${made.pieceId}/adapt`).send({ language: 'ta' }).expect(404);
    // English words saved into the Tamil piece: the script check blocks Ready.
    const saved = ok(await w.marketer.put(`/v1/studio/pieces/${adapted.pieceId}`).send({ name: piece.name, version: piece.version, body: { ...piece.body, headlines: ['New season', 'Fresh picks', 'Comfort'], primaryText: 'Our new season is here.' } }));
    expect(saved.checks.languageOk).toBe(false);
    expect((await w.marketer.post(`/v1/studio/pieces/${adapted.pieceId}/ready`).expect(409)).body.error.code).toBe('studio_piece_blocked');
  });

  it('voice-overs speak the new languages', async () => {
    const setup = ok(await w.marketer.get('/v1/studio/media/setup'));
    expect(setup.voiceOffer.languages).toEqual(['en', 'ar', 'hi', 'ta', 'te', 'bn', 'mr', 'gu', 'kn', 'ml']);
    const voice = ok(await w.marketer.post('/v1/studio/media/voices').send({ brandId: home, text: 'புதிய பருவம் வந்துவிட்டது.', language: 'ta', voice: 'practice-female' }));
    expect(voice.spec.language).toBe('ta');
  });
});
