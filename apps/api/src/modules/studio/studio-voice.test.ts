// M23-05: voice-overs — from a video script's voice-over lines or from text, in a chosen language,
// stock voice and speed; the practice WAV follows the text's length; unsupported languages,
// voices and scripts are refused before any cost; banned words and claims block first; the price
// per character is charged; stored per company, downloaded as an attachment and audited.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { LOTUS_ID } from '../../../test/sample-data.js';
import { brief, ok, type StudioWorld, studioWorld } from '../../../test/studio-fixture.js';
import { asAdmin } from '../../../test/test-app.js';
import { StudioVoiceService } from './studio-voice.service.js';
import { ElevenLabsVoiceProvider, PracticeVoiceProvider, SarvamVoiceProvider } from './voice-providers.js';

describe('M23-05 studio voice-overs through the API', () => {
  let w: StudioWorld;
  let home: string;
  let voice: StudioVoiceService;
  const speak = (extra: Record<string, unknown> = {}, agent = w.marketer) => agent.post('/v1/studio/media/voices').send({ brandId: home, text: 'New season is here. Soft linen in warm colours.', language: 'en', voice: 'practice-female', ...extra });
  let since = new Date();
  // Only this test's calls (other files make voice-overs for the same company).
  const calls = () => asAdmin(async (client) => (await client.query(`SELECT outcome, cost::text AS cost FROM ai.calls WHERE tenant_id = $1 AND purpose = 'media.voice.speak' AND created_at >= $2 ORDER BY created_at`, [LOTUS_ID, since])).rows as { outcome: string; cost: string }[]);
  const file = async (url: string) =>
    await w.marketer.get(url).buffer(true).parse((res, cb) => { const chunks: Buffer[] = []; res.on('data', (c: Buffer) => chunks.push(c)); res.on('end', () => cb(null, Buffer.concat(chunks))); }).expect(200);

  beforeAll(async () => {
    w = await studioWorld();
    home = w.brand('Lotus Home');
    voice = w.app.get(StudioVoiceService);
  });
  afterAll(async () => {
    voice.useVoiceProvider(new PracticeVoiceProvider());
    await w.app.close();
  });
  beforeEach(async () => {
    await w.reset();
    since = new Date();
    voice.useVoiceProvider(new PracticeVoiceProvider());
  });

  it('text becomes a practice WAV whose length follows the text; charged per character; downloads as an attachment; audited', async () => {
    const short = ok(await speak({ name: 'Season voice' }));
    expect(short).toMatchObject({ kind: 'voice', status: 'ready', ai: true, provider: 'practice', name: 'Season voice' });
    expect(short.spec).toMatchObject({ language: 'en', speed: 'normal', voice: { id: 'practice-female', gender: 'female' }, characters: 47 });
    const long = ok(await speak({ text: 'New season is here. Soft linen in warm colours. '.repeat(4).trim(), voice: 'practice-male', speed: 'slow' }));
    expect(long.durationMs).toBeGreaterThan(short.durationMs * 4);
    const wav = await file(`/v1/studio/media/${short.id}/file`);
    expect(wav.headers['content-type']).toBe('audio/wav');
    expect(wav.headers['content-disposition']).toMatch(/^attachment/);
    expect((wav.body as Buffer).toString('ascii', 0, 4)).toBe('RIFF');
    const inline = await file(`/v1/studio/media/${short.id}/file?inline=1`);
    expect(inline.headers['content-disposition']).toMatch(/^inline/);
    expect(await calls()).toEqual([{ outcome: 'ok', cost: '0.000500' }, expect.objectContaining({ outcome: 'ok' })]);
    const audit = await asAdmin(async (client) => (await client.query(`SELECT action, after->>'kind' AS kind, after->>'characters' AS characters FROM audit.entries WHERE record_type = 'studio_media' AND record_id = $1`, [short.id])).rows);
    expect(audit).toEqual([{ action: 'create', kind: 'voice', characters: '47' }]);
    expect(short.can.library).toBe(false);
    expect((await w.marketer.post(`/v1/studio/media/${short.id}/library`).expect(409)).body.error.code).toBe('studio_voice_not_in_library');
    const list = ok(await w.marketer.get('/v1/studio/media?kind=voice'));
    expect(list.items.map((m: { id: string }) => m.id)).toEqual(expect.arrayContaining([short.id, long.id]));
  });

  it("from a video script: the voice-over lines in the script's language", async () => {
    const piece = ok(await w.marketer.post('/v1/studio/pieces/write').send({ brandId: home, kind: 'video_script', language: 'en', brief: brief() }));
    const made = ok(await speak({ pieceId: piece.pieceId, text: undefined, language: undefined }));
    expect(made.pieceId).toBe(piece.pieceId);
    expect(made.spec.language).toBe('en');
    expect(made.spec.transcript.length).toBeGreaterThan(0);
    const ad = ok(await w.marketer.post('/v1/studio/pieces/write').send({ brandId: home, kind: 'ad_copy', language: 'en', brief: brief() }));
    expect((await speak({ pieceId: ad.pieceId, text: undefined }).expect(409)).body.error.code).toBe('studio_video_needs_script');
    // An archived script is refused (review fix), before any cost.
    ok(await w.marketer.post(`/v1/studio/pieces/${piece.pieceId}/archive`));
    const before = (await calls()).length;
    expect((await speak({ pieceId: piece.pieceId, text: undefined }).expect(409)).body.error.code).toBe('studio_piece_archived');
    expect((await calls()).length).toBe(before);
  });

  it('Hindi and Arabic in their own script; refusals before any cost: language, voice, script, claims, too long', async () => {
    expect(ok(await speak({ text: 'नया मौसम आ गया है।', language: 'hi' })).spec.language).toBe('hi');
    expect(ok(await speak({ text: 'وصل الموسم الجديد.', language: 'ar' })).spec.language).toBe('ar');
    const before = (await calls()).length;
    voice.useVoiceProvider(new SarvamVoiceProvider('k'));
    expect((await speak({ text: 'وصل الموسم الجديد.', language: 'ar', voice: 'anushka' }).expect(400)).body.error.code).toBe('studio_voice_language');
    voice.useVoiceProvider(new PracticeVoiceProvider());
    expect((await speak({ language: 'fr' }).expect(400)).body.error.code).toBe('studio_voice_language');
    expect((await speak({ voice: 'my-own-cloned-voice' }).expect(400)).body.error.fields).toEqual([expect.objectContaining({ field: 'voice', code: 'invalid_choice' })]);
    expect((await speak({ language: 'hi' }).expect(400)).body.error.code).toBe('studio_voice_script');
    expect((await speak({ text: 'The best linen, guaranteed.' }).expect(422)).body.error.code).toBe('studio_voice_blocked');
    await speak({ text: 'x'.repeat(3001) }).expect(400);
    await speak({ text: '' }).expect(400);
    await speak({ speed: 'very fast' }).expect(400);
    expect((await calls()).length).toBe(before);
  });

  it('provider gates, budget, who may, isolation and the setup offer', async () => {
    voice.useVoiceProvider(new ElevenLabsVoiceProvider(undefined));
    expect((await speak({ voice: '21m00Tcm4TlvDq8ikWAM' }).expect(503)).body.error.code).toBe('studio_media_not_ready');
    voice.useVoiceProvider(null);
    expect((await speak().expect(503)).body.error.code).toBe('studio_media_off');
    voice.useVoiceProvider(new PracticeVoiceProvider());
    await asAdmin((client) => client.query(`INSERT INTO ai.company_settings (tenant_id, monthly_budget) VALUES ($1, 0.01)`, [LOTUS_ID]));
    await asAdmin((client) => client.query(`INSERT INTO ai.calls (tenant_id, agent, purpose, provider, model, cost, outcome) VALUES ($1, 'content', 'x', 'fake', 'fake-model', 0.02, 'ok')`, [LOTUS_ID]));
    expect((await speak().expect(409)).body.error.code).toBe('ai_budget_reached');
    await w.reset();
    await speak({}, w.viewer).expect(403);
    const mine = ok(await speak());
    await w.desert.get(`/v1/studio/media/${mine.id}`).expect(404);
    await w.desert.get(`/v1/studio/media/${mine.id}/file`).expect(404);
    const setup = ok(await w.marketer.get('/v1/studio/media/setup'));
    expect(setup.voice).toMatchObject({ provider: 'practice', ready: true, practice: true });
    expect(setup.voiceOffer).toMatchObject({ languages: ['en', 'ar', 'hi', 'ta', 'te', 'bn', 'mr', 'gu', 'kn', 'ml'], speeds: ['slow', 'normal', 'fast'], maxCharacters: 3000 });
    expect(setup.voiceOffer.voices.map((v: { gender: string }) => v.gender)).toEqual(['female', 'male']);
  });
});
