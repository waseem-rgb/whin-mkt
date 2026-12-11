// M23-10: auto-accessibility — the checks (unit: readability per language, capitals, emoji, vague
// link text, alt text, contrast, captions, alt text and WebVTT writing) and through the API with
// the practice providers: every piece and generated image or video carries its report; alt text
// is suggested in EN/AR/HI and the content's language and accepted, changed or dismissed with
// Undo for 30 s; one-click fixes (contrast, captions, alt, Shorten) are audited; who may.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { JobsService } from '../../background/jobs.service.js';
import { LOTUS_ID } from '../../../test/sample-data.js';
import { brief, ok, type StudioWorld, studioWorld } from '../../../test/studio-fixture.js';
import { asAdmin } from '../../../test/test-app.js';
import { PracticeImageProvider } from './image-providers.js';
import { altFor, capitals, checkMediaA11y, checkPieceA11y, emoji, fleschEase, linkText, readability, webVtt } from './studio-a11y.js';
import { passingColour } from './studio-a11y.service.js';
import { StudioMediaService } from './studio-media.service.js';

describe('M23-10 accessibility checks (unit)', () => {
  it('readability: Flesch for English against the kind target; sentence length for other languages', () => {
    expect(fleschEase('The cat sat on the mat. It was a sunny day.')!).toBeGreaterThan(90);
    const hard = 'Notwithstanding considerable organisational heterogeneity, comprehensive institutional implementation necessitates multidimensional evaluation methodologies incorporating longitudinal considerations.';
    expect(readability([hard], 'ad_copy', 'en')).toMatchObject({ status: 'fail', code: 'hard_to_read', fix: 'shorten' });
    expect(readability(['Soft linen cushions. Warm colours for your home. Shop the range today.'], 'ad_copy', 'en').status).toBe('pass');
    const longHindi = Array.from({ length: 34 }, () => 'नया').join(' ');
    expect(readability([longHindi], 'ad_copy', 'hi')).toMatchObject({ status: 'fail', code: 'long_sentences', fix: 'shorten' });
    expect(readability(['नया मौसम आ गया है। मुलायम लिनन कुशन देखें।'], 'ad_copy', 'hi').status).toBe('pass');
  });

  it('capitals, emoji, vague link text; a piece report takes the worst', () => {
    expect(capitals(['HUGE SALE TODAY ONLY']).status).toBe('fail');
    expect(capitals(['New SALE today']).status).toBe('pass');
    expect(emoji(['Hi 🎉🎉🎉🎉 there friends of the shop']).status).toBe('warn');
    expect(emoji(['🎉'.repeat(11)]).status).toBe('fail');
    expect(linkText(['For details click here.'], [])).toMatchObject({ status: 'warn', params: { text: 'click here' } });
    expect(linkText([], ['انقر هنا']).status).toBe('warn');
    expect(linkText(['See the new range'], ['Shop linen']).status).toBe('pass');
    expect(checkPieceA11y('ad_copy', 'en', ['HUGE SALE TODAY ONLY', 'Shop now.']).status).toBe('fail');
  });

  it('media: alt text, contrast from the pixels (AA 4.5), captions on video', () => {
    const base = { kind: 'image' as const, alt: { en: 'A cushion' }, altState: 'accepted' as const, contrast: 7, hasOverlay: true, spokenLines: 0, captionsTrack: false, captionsBurned: false };
    expect(checkMediaA11y(base).status).toBe('pass');
    expect(checkMediaA11y({ ...base, alt: null, altState: null }).results[0]).toMatchObject({ status: 'fail', code: 'alt_missing', fix: 'alt' });
    expect(checkMediaA11y({ ...base, altState: 'dismissed' }).results[0]!.code).toBe('alt_missing');
    expect(checkMediaA11y({ ...base, altState: 'suggested' }).results[0]!.status).toBe('warn');
    expect(checkMediaA11y({ ...base, contrast: 2.1 }).results[1]).toMatchObject({ status: 'fail', code: 'low_contrast', fix: 'contrast', params: { ratio: '2.10' } });
    const video = { ...base, kind: 'video' as const, spokenLines: 2, captionsBurned: true };
    expect(checkMediaA11y(video).results[2]).toMatchObject({ status: 'warn', code: 'captions_track_missing', fix: 'captions' });
    expect(checkMediaA11y({ ...video, captionsTrack: true }).results[2]!.status).toBe('pass');
    expect(checkMediaA11y({ ...video, captionsBurned: false }).results[2]!.status).toBe('fail');
    expect(passingColour('#ffffff', ['#fde68a', '#1d4ed8'])).toBe('#1d4ed8');
    expect(passingColour('#ffffff', ['#fde68a'])).toBe('#111111');
  });

  it('alt text in EN/AR/HI and the content language; WebVTT cues from the scenes', () => {
    const alt = altFor('image', 'A linen cushion on a sofa', '20% off', 'ta');
    expect(Object.keys(alt).sort()).toEqual(['ar', 'en', 'hi', 'ta']);
    expect(alt.en).toBe('AI-generated image: A linen cushion on a sofa. Text on it: “20% off”.');
    expect(alt.ar).toContain('صورة مولّدة بالذكاء الاصطناعي');
    expect(alt.hi).toContain('एआई से बनी तस्वीर');
    const vtt = webVtt([{ voiceover: 'Hello', seconds: 3 }, { voiceover: '', seconds: 2 }, { voiceover: 'Shop now', seconds: 2.5 }]);
    expect(vtt).toBe('WEBVTT\n\n1\n00:00:00.000 --> 00:00:03.000\nHello\n\n2\n00:00:05.000 --> 00:00:07.500\nShop now\n');
  });
});

describe('M23-10 accessibility through the API', () => {
  let w: StudioWorld;
  let home: string;
  let media: StudioMediaService;
  const generate = (extra: Record<string, unknown> = {}) => w.marketer.post('/v1/studio/media/images').send({ brandId: home, prompt: 'A linen cushion on a sofa in morning light', style: 'photo', aspect: 'square', ...extra });
  const audits = (id: string) => asAdmin(async (client) => (await client.query(`SELECT after FROM audit.entries WHERE tenant_id = $1 AND record_id = $2 AND action = 'update' ORDER BY seq`, [LOTUS_ID, id])).rows.map((row) => row.after));
  const drain = async () => {
    const jobs = w.app.get(JobsService);
    for (let i = 0; i < 6; i++) {
      await asAdmin((client) => client.query(`UPDATE platform.jobs SET run_at = now() - interval '1 second' WHERE type = 'studio.render' AND status IN ('waiting', 'retrying')`));
      await jobs.runDue(undefined, undefined, ['studio.render']);
    }
  };

  beforeAll(async () => {
    w = await studioWorld();
    home = w.brand('Lotus Home');
    media = w.app.get(StudioMediaService);
  });
  afterAll(async () => {
    await w.app.close();
  });
  beforeEach(async () => {
    await w.reset();
    media.useImageProvider(new PracticeImageProvider());
  });

  it('a generated image gets alt text to accept, change or dismiss, with Undo for 30 s (audited)', async () => {
    const image = ok(await generate({ overlay: { text: 'New season', position: 'bottom' } }));
    expect(image.altState).toBe('suggested');
    expect(image.alt.en).toBe('AI-generated image: A linen cushion on a sofa in morning light. Text on it: “New season”.');
    expect(Object.keys(image.alt).sort()).toEqual(['ar', 'en', 'hi']);
    expect(image.a11y.results.find((r: { check: string }) => r.check === 'alt_text')).toMatchObject({ status: 'warn', code: 'alt_unreviewed' });
    await w.viewer.post(`/v1/studio/media/${image.id}/alt`).send({ action: 'accept' }).expect(403);
    const accepted = ok(await w.marketer.post(`/v1/studio/media/${image.id}/alt`).send({ action: 'accept' }));
    expect(accepted).toMatchObject({ altState: 'accepted' });
    expect(accepted.altUndoUntil).toBeTruthy();
    expect(accepted.a11y.results.find((r: { check: string }) => r.check === 'alt_text').status).toBe('pass');
    const edited = ok(await w.marketer.post(`/v1/studio/media/${image.id}/alt`).send({ action: 'edit', alt: { en: 'A grey linen cushion on a white sofa', xx: 'nope' } }));
    expect(edited).toMatchObject({ altState: 'edited', alt: { en: 'A grey linen cushion on a white sofa' } });
    const dismissed = ok(await w.marketer.post(`/v1/studio/media/${image.id}/alt`).send({ action: 'dismiss' }));
    expect(dismissed.a11y.results.find((r: { check: string }) => r.check === 'alt_text')).toMatchObject({ status: 'fail', fix: 'alt' });
    const undone = ok(await w.marketer.post(`/v1/studio/media/${image.id}/alt`).send({ action: 'undo' }));
    expect(undone).toMatchObject({ altState: 'edited', altUndoUntil: null });
    await w.marketer.post(`/v1/studio/media/${image.id}/alt`).send({ action: 'dismiss' }).expect(200);
    await asAdmin((client) => client.query(`UPDATE studio.media SET alt_changed_at = now() - interval '31 seconds' WHERE id = $1`, [image.id]));
    expect((await w.marketer.post(`/v1/studio/media/${image.id}/alt`).send({ action: 'undo' }).expect(409)).body.error.code).toBe('studio_alt_undo_expired');
    await w.marketer.post(`/v1/studio/media/${image.id}/alt`).send({ action: 'edit', alt: { en: 'x'.repeat(251) } }).expect(400);
    // Suggest again (the one-click fix).
    const again = ok(await w.marketer.post(`/v1/studio/media/${image.id}/fix`).send({ fix: 'alt' }));
    expect(again.altState).toBe('suggested');
    expect((await audits(image.id)).map((after: Record<string, unknown>) => after.altState ?? after.accessibilityFix)).toEqual(['accepted', 'edited', 'dismissed', 'edited', 'dismissed', 'suggested']);
  });

  it('low overlay contrast fails; the fix re-renders the text in a colour that passes AA as a new image', async () => {
    let image: { id: string; a11y: { results: { check: string; status: string; fix?: string }[] } } | null = null;
    for (const colour of ['#f5f5f5', '#111111', '#808080']) {
      const made = (await generate({ overlay: { text: 'New season', position: 'center', colour } })).body;
      if (made.a11y?.results.find((r: { check: string }) => r.check === 'contrast').status === 'fail') {
        image = made;
        break;
      }
    }
    expect(image).not.toBeNull();
    expect(image!.a11y.results.find((r) => r.check === 'contrast')).toMatchObject({ status: 'fail', fix: 'contrast' });
    const fixed = ok(await w.marketer.post(`/v1/studio/media/${image!.id}/fix`).send({ fix: 'contrast' }));
    expect(fixed.id).not.toBe(image!.id);
    expect(fixed.parentId).toBe(image!.id);
    expect(Number(fixed.checks.contrast)).toBeGreaterThanOrEqual(4.5);
    expect(fixed.a11y.results.find((r: { check: string }) => r.check === 'contrast').status).toBe('pass');
    expect((await audits(image!.id)).at(-1)).toMatchObject({ accessibilityFix: 'contrast', newImage: fixed.id });
    await w.marketer.post(`/v1/studio/media/${fixed.id}/fix`).send({ fix: 'captions' }).expect(409);
    await w.viewer.post(`/v1/studio/media/${image!.id}/fix`).send({ fix: 'contrast' }).expect(403);
  });

  it('a video with spoken lines gets a WebVTT captions track by one click', async () => {
    const piece = ok(await w.marketer.post('/v1/studio/pieces/write').send({ brandId: home, kind: 'video_script', language: 'en', brief: brief() }));
    const queued = ok(await w.marketer.post('/v1/studio/media/videos').send({ brandId: home, format: 'square', pieceId: piece.pieceId }));
    expect(queued.altState).toBe('suggested');
    await drain();
    const ready = ok(await w.marketer.get(`/v1/studio/media/${queued.id}`));
    expect(ready.status).toBe('ready');
    expect(ready.a11y.results.find((r: { check: string }) => r.check === 'captions')).toMatchObject({ status: 'warn', code: 'captions_track_missing', fix: 'captions' });
    const fixed = ok(await w.marketer.post(`/v1/studio/media/${queued.id}/fix`).send({ fix: 'captions' }));
    expect(fixed.files.map((f: { variant: string }) => f.variant)).toContain('captions');
    expect(fixed.a11y.results.find((r: { check: string }) => r.check === 'captions').status).toBe('pass');
    const vtt = await w.marketer.get(`/v1/studio/media/${queued.id}/file?variant=captions`).expect(200);
    expect(vtt.headers['content-type']).toContain('text/vtt');
    expect(vtt.text.startsWith('WEBVTT')).toBe(true);
  });

  it('pieces carry their report; Shorten rewrites as a new AI version (audited)', async () => {
    const made = ok(await w.marketer.post('/v1/studio/pieces/write').send({ brandId: home, kind: 'ad_copy', language: 'en', brief: brief() }));
    const piece = ok(await w.marketer.get(`/v1/studio/pieces/${made.pieceId}`));
    expect(piece.a11y.results.map((r: { check: string }) => r.check)).toEqual(['readability', 'capitals', 'emoji', 'link_text']);
    await w.viewer.post(`/v1/studio/pieces/${made.pieceId}/fix`).send({ fix: 'shorten' }).expect(403);
    await w.marketer.post(`/v1/studio/pieces/${made.pieceId}/fix`).send({ fix: 'grow' }).expect(400);
    const result = ok(await w.marketer.post(`/v1/studio/pieces/${made.pieceId}/fix`).send({ fix: 'shorten' }));
    expect(result).toMatchObject({ status: 'created', pieceId: made.pieceId, version: 2 });
    const after = ok(await w.marketer.get(`/v1/studio/pieces/${made.pieceId}`));
    expect(after).toMatchObject({ version: 2, status: 'draft', ai: { review: 'proposed' } });
    expect((await audits(made.pieceId)).at(-1)).toMatchObject({ accessibilityFix: 'shorten', version: 2 });
  });
});
