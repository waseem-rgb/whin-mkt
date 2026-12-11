// M23-03: studio images — the compositor and brand checker (unit), and through the API with the
// practice provider: generate with the AI mark (burned in, labelled), the brand checker (contrast,
// banned words block; Save to library refused), edits (crop, rotate, AI edit), the 12 ad formats
// exact in pixels with the mark, Save to library tagged ai-generated, downloads as attachments
// with nosniff, budget, per-person limit, agent off, provider off / not ready / region, who may,
// isolation, audit.
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { LOTUS_ID } from '../../../test/sample-data.js';
import { ok, type StudioWorld, studioWorld } from '../../../test/studio-fixture.js';
import { asAdmin } from '../../../test/test-app.js';
import { AI_LIMITS } from '../ai/ai-scope.js';
import { AD_FORMAT_KEYS, AD_FORMATS, brandColourShare, compose, judge } from './image-compose.js';
import { OpenAiImageProvider, PracticeImageProvider, StabilityImageProvider } from './image-providers.js';
import { checkMediaEnv, readMediaConfig } from './media-config.js';
import { StudioMediaService } from './studio-media.service.js';

const png = (width: number, height: number, colour: string) => sharp({ create: { width, height, channels: 3, background: colour } }).png().toBuffer();

/** Share of dark pixels in the bottom-right corner (where the AI mark sits). */
async function cornerDarkness(data: Buffer): Promise<number> {
  const meta = await sharp(data).metadata();
  const w = Math.max(1, Math.round(meta.width! * 0.3));
  const h = Math.max(1, Math.round(meta.height! * 0.15));
  const { data: raw } = await sharp(data).extract({ left: meta.width! - w, top: meta.height! - h, width: w, height: h }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  let dark = 0;
  for (let i = 0; i < raw.length; i += 3) if (raw[i]! + raw[i + 1]! + raw[i + 2]! < 200) dark += 1;
  return dark / (raw.length / 3);
}

describe('M23-03 media config, compositor and checker (unit)', () => {
  it('providers: practice outside production, off in production; bad names refused; live ones need keys', () => {
    expect(readMediaConfig({ NODE_ENV: 'development' }).image).toBe('practice');
    expect(readMediaConfig({ NODE_ENV: 'production' }).image).toBe('off');
    expect(readMediaConfig({ NODE_ENV: 'production', MEDIA_IMAGE_PROVIDER: 'openai', MEDIA_OPENAI_API_KEY: 'sk-x' })).toMatchObject({ image: 'openai', keys: { openai: 'sk-x' } });
    const problems: string[] = [];
    checkMediaEnv({ MEDIA_IMAGE_PROVIDER: 'midjourney', MEDIA_VOICE_PROVIDER: 'cloned' }, problems);
    expect(problems).toHaveLength(2);
    expect(new OpenAiImageProvider(undefined).ready()).toBe(false);
    expect(new StabilityImageProvider('k').ready()).toBe(true);
    expect(new OpenAiImageProvider('k').location).toBe('us');
    expect(new PracticeImageProvider().location).toBe('this_server');
  });

  it('the AI mark is burned in; overlay contrast is measured on the pixels behind the text', async () => {
    const white = await png(600, 600, '#ffffff');
    const marked = await compose(white, { overlay: null, logo: null, aiMark: true, direction: 'ltr' });
    expect(await cornerDarkness(marked.data)).toBeGreaterThan(0.05);
    const plain = await compose(white, { overlay: null, logo: null, aiMark: false, direction: 'ltr' });
    expect(await cornerDarkness(plain.data)).toBe(0);
    const pale = await compose(white, { overlay: { text: 'New season', position: 'center', colour: '#eeeeee' }, logo: null, aiMark: true, direction: 'ltr' });
    expect(pale.overlayContrast!).toBeLessThan(1.5);
    const auto = await compose(white, { overlay: { text: 'New season', position: 'center', colour: null }, logo: null, aiMark: true, direction: 'ltr' });
    expect(auto.overlayContrast!).toBeGreaterThan(7);
    expect(await brandColourShare(await png(50, 50, '#1d4ed8'), ['#1d4ed8'])).toBe(1);
    expect(await brandColourShare(white, ['#1d4ed8'])).toBe(0);
    expect(judge({ colourShare: 0.5, kitHasLogo: false, logoPlaced: false, overlayContrast: 1.2, largeText: false, textReasons: [], aiMark: true, sourceSmall: false }).status).toBe('block');
    expect(judge({ colourShare: 0.02, kitHasLogo: true, logoPlaced: false, overlayContrast: null, largeText: false, textReasons: [], aiMark: true, sourceSmall: false }).reasons.map((r) => r.code)).toEqual(['brand_colours_low', 'logo_missing']);
  });
});

describe('M23-03 studio images through the API', () => {
  let w: StudioWorld;
  let home: string;
  let media: StudioMediaService;
  const generate = (extra: Record<string, unknown> = {}, agent = w.marketer) => agent.post('/v1/studio/media/images').send({ brandId: home, prompt: 'A linen cushion on a sofa in morning light', style: 'photo', aspect: 'square', ...extra });
  const spent = () => asAdmin(async (client) => (await client.query(`SELECT coalesce(sum(cost), 0)::text AS c, count(*)::int AS n FROM ai.calls WHERE tenant_id = $1 AND purpose LIKE 'media.image.%' AND outcome = 'ok'`, [LOTUS_ID])).rows[0] as { c: string; n: number });

  beforeAll(async () => {
    w = await studioWorld();
    home = w.brand('Lotus Home');
    media = w.app.get(StudioMediaService);
  });
  afterAll(async () => {
    media.useImageProvider(new PracticeImageProvider());
    await w.app.close();
  });
  beforeEach(async () => {
    await w.reset();
    media.useImageProvider(new PracticeImageProvider());
  });

  it('generates a marked, labelled, checked image; downloads are attachments with nosniff; charged and audited', async () => {
    const before = await spent();
    const image = ok(await generate({ overlay: { text: 'New season', position: 'bottom' }, name: 'Season cushion' }));
    expect(image).toMatchObject({ kind: 'image', status: 'ready', ai: true, provider: 'practice', name: 'Season cushion', width: 1080, height: 1080 });
    expect(['pass', 'warn']).toContain(image.checks.status);
    expect(image.checks.aiMark).toBe(true);
    expect(image.files.map((f: { variant: string }) => f.variant)).toEqual(['original']);
    const file = await w.marketer.get(`/v1/studio/media/${image.id}/file`).buffer(true).parse((res, cb) => { const chunks: Buffer[] = []; res.on('data', (c: Buffer) => chunks.push(c)); res.on('end', () => cb(null, Buffer.concat(chunks))); }).expect(200);
    expect(file.headers['content-type']).toBe('image/png');
    expect(file.headers['content-disposition']).toMatch(/^attachment/);
    expect(file.headers['x-content-type-options']).toBe('nosniff');
    expect(await cornerDarkness(file.body as Buffer)).toBeGreaterThan(0.02);
    expect((await w.marketer.get(`/v1/studio/media/${image.id}/file?variant=original&inline=1`).expect(200)).headers['content-disposition']).toMatch(/^inline/);
    // The unmarked base is never downloadable.
    await w.marketer.get(`/v1/studio/media/${image.id}/file?variant=base`).expect(404);
    const after = await spent();
    expect(after.n - before.n).toBe(1);
    expect(Number(after.c) - Number(before.c)).toBeCloseTo(0.01, 4);
    const audit = await asAdmin(async (client) => (await client.query(`SELECT action, after FROM audit.entries WHERE record_type = 'studio_media' AND record_id = $1`, [image.id])).rows);
    expect(audit).toEqual([expect.objectContaining({ action: 'create', after: expect.objectContaining({ aiMark: true, provider: 'practice' }) })]);
  });

  it('the brand checker blocks unreadable or unproven overlay text, and a blocked image is never saved to the library', async () => {
    const pale = ok(await generate({ overlay: { text: 'Soft linen', position: 'center', colour: '#fefefe' }, prompt: 'white' }));
    const claim = ok(await generate({ overlay: { text: 'The best cushion, guaranteed', position: 'bottom' } }));
    expect(claim.checks.status).toBe('block');
    expect(claim.checks.reasons.map((r: { code: string }) => r.code)).toContain('unsupported_claim');
    expect((await w.marketer.post(`/v1/studio/media/${claim.id}/library`).expect(409)).body.error.code).toBe('studio_media_blocked');
    expect(claim.can.library).toBe(false);
    if (pale.checks.status === 'block') expect(pale.checks.reasons.map((r: { code: string }) => r.code)).toContain('overlay_contrast_low');
  });

  it('edits make a new image (crop, rotate, AI edit charged); resize to all 12 formats exact with the mark; save to library tagged ai-generated', async () => {
    const image = ok(await generate());
    const cropped = ok(await w.marketer.post(`/v1/studio/media/${image.id}/edit`).send({ aspect: 'story', rotate: 0, brightness: 1.1 }));
    expect(cropped).toMatchObject({ parentId: image.id, width: 1080, height: 1920, ai: true });
    const before = await spent();
    const aiEdit = ok(await w.marketer.post(`/v1/studio/media/${image.id}/edit`).send({ instruction: 'make the sofa green' }));
    expect(aiEdit.spec.instruction).toBe('make the sofa green');
    expect((await spent()).n - before.n).toBe(1);
    await w.marketer.post(`/v1/studio/media/${image.id}/edit`).send({ rotate: 45 }).expect(400);
    await w.marketer.post(`/v1/studio/media/${image.id}/edit`).send({ brightness: 3 }).expect(400);

    const resized = ok(await w.marketer.post(`/v1/studio/media/${image.id}/formats`));
    expect(resized.files.map((f: { variant: string }) => f.variant)).toEqual(['original', ...AD_FORMAT_KEYS]);
    for (const format of AD_FORMAT_KEYS) {
      const file = resized.files.find((f: { variant: string }) => f.variant === format);
      expect([file.width, file.height]).toEqual([...AD_FORMATS[format]]);
    }
    const story = await w.marketer.get(`/v1/studio/media/${image.id}/file?variant=story`).buffer(true).parse((res, cb) => { const chunks: Buffer[] = []; res.on('data', (c: Buffer) => chunks.push(c)); res.on('end', () => cb(null, Buffer.concat(chunks))); }).expect(200);
    const meta = await sharp(story.body as Buffer).metadata();
    expect([meta.width, meta.height]).toEqual([1080, 1920]);
    expect(await cornerDarkness(story.body as Buffer)).toBeGreaterThan(0.02);

    const saved = ok(await w.marketer.post(`/v1/studio/media/${image.id}/library`));
    expect(saved.assetId).toBeTruthy();
    const asset = ok(await w.marketer.get(`/v1/assets/${saved.assetId}`));
    expect(asset.tags).toContain('ai-generated');
    expect((await w.marketer.post(`/v1/studio/media/${image.id}/library`).expect(409)).body.error.code).toBe('studio_media_in_library');
  });

  it('a library image can be edited without AI (no mark); an AI edit on it adds the mark', async () => {
    const upload = (await w.marketer.post('/v1/assets').send({ fileName: 'sofa.png', content: (await png(800, 600, '#1d4ed8')).toString('base64'), name: 'Sofa photo', brandId: home }).expect(201)).body;
    const own = ok(await w.marketer.post('/v1/studio/media/from-asset').send({ assetId: upload.id }));
    expect(own).toMatchObject({ ai: false, provider: 'library' });
    const plain = ok(await w.marketer.post(`/v1/studio/media/${own.id}/edit`).send({ aspect: 'square' }));
    expect(plain.ai).toBe(false);
    const ai = ok(await w.marketer.post(`/v1/studio/media/${own.id}/edit`).send({ instruction: 'warmer light' }));
    expect(ai.ai).toBe(true);
  });

  it('the AI mark cannot be removed: generate → library → from-asset → crop → formats → library stays AI-made, marked and tagged (review fix)', async () => {
    const download = async (url: string) => (await w.marketer.get(url).buffer(true).parse((res, cb) => { const chunks: Buffer[] = []; res.on('data', (c: Buffer) => chunks.push(c)); res.on('end', () => cb(null, Buffer.concat(chunks))); }).expect(200)).body as Buffer;
    const image = ok(await generate({ name: 'Marked cushion' }));
    const first = ok(await w.marketer.post(`/v1/studio/media/${image.id}/library`));
    // A person cannot take the tag off the library copy.
    const patched = ok(await w.marketer.patch(`/v1/assets/${first.assetId}`).send({ tags: ['studio', 'sofa'] }));
    expect(patched.tags).toEqual(expect.arrayContaining(['ai-generated', 'sofa']));
    const reopened = ok(await w.marketer.post('/v1/studio/media/from-asset').send({ assetId: first.assetId }));
    expect(reopened).toMatchObject({ ai: true, provider: 'library' });
    expect(reopened.checks.aiMark).toBe(true);
    // Crop away the corner that had the mark: the mark is burned in again.
    const cropped = ok(await w.marketer.post(`/v1/studio/media/${reopened.id}/edit`).send({ aspect: 'landscape', brightness: 1.2 }));
    expect(cropped).toMatchObject({ ai: true, width: 1200, height: 628 });
    expect(await cornerDarkness(await download(`/v1/studio/media/${cropped.id}/file`))).toBeGreaterThan(0.02);
    const formats = ok(await w.marketer.post(`/v1/studio/media/${cropped.id}/formats`));
    expect(formats.ai).toBe(true);
    expect(await cornerDarkness(await download(`/v1/studio/media/${cropped.id}/file?variant=meta_square`))).toBeGreaterThan(0.02);
    const second = ok(await w.marketer.post(`/v1/studio/media/${cropped.id}/library`));
    expect(ok(await w.marketer.get(`/v1/assets/${second.assetId}`)).tags).toContain('ai-generated');

    // A picture a person uploaded and tagged ai-generated is AI-made too.
    const upload = (await w.marketer.post('/v1/assets').send({ fileName: 'ai.png', content: (await png(800, 600, '#1d4ed8')).toString('base64'), name: 'AI picture', brandId: home, tags: ['ai-generated'] }).expect(201)).body;
    expect(ok(await w.marketer.post('/v1/studio/media/from-asset').send({ assetId: upload.id })).ai).toBe(true);
  });

  it('refusals: provider off or without its key, region, agent off, per-person limit, budget; nothing charged', async () => {
    const before = await spent();
    media.useImageProvider(null);
    expect((await generate().expect(503)).body.error.code).toBe('studio_media_off');
    media.useImageProvider(new OpenAiImageProvider(undefined));
    expect((await generate().expect(503)).body.error.code).toBe('studio_media_not_ready');
    media.useImageProvider(new OpenAiImageProvider('test-key-never-called'));
    await asAdmin((client) => client.query(`UPDATE tenant.companies SET providers_outside_region = false WHERE id = $1`, [LOTUS_ID]));
    try {
      expect((await generate().expect(403)).body.error.code).toBe('ai_region_not_allowed');
    } finally {
      await asAdmin((client) => client.query(`UPDATE tenant.companies SET providers_outside_region = true WHERE id = $1`, [LOTUS_ID]));
    }
    media.useImageProvider(new PracticeImageProvider());
    expect((await spent()).n).toBe(before.n);

    await w.owner.patch('/v1/ai/agents/content').send({ enabled: false }).expect(200);
    expect((await generate().expect(409)).body.error.code).toBe('agent_off');
    await asAdmin((client) => client.query(`DELETE FROM ai.agent_settings`));

    const limit = AI_LIMITS['studio.image'];
    AI_LIMITS['studio.image'] = 1;
    try {
      ok(await generate());
      expect((await generate().expect(429)).body.error.code).toBe('ai_rate_limited');
    } finally {
      AI_LIMITS['studio.image'] = limit;
    }
    await w.reset();

    // The price would take the month over the budget: refused, nothing made.
    await asAdmin((client) => client.query(`INSERT INTO ai.company_settings (tenant_id, monthly_budget) VALUES ($1, 0.01)`, [LOTUS_ID]));
    await asAdmin((client) => client.query(`INSERT INTO ai.calls (tenant_id, agent, purpose, provider, model, cost, outcome) VALUES ($1, 'content', 'x', 'fake', 'fake-model', 0.02, 'ok')`, [LOTUS_ID]));
    expect((await generate().expect(409)).body.error.code).toBe('ai_budget_reached');
  });

  it('input, who may, agency and company isolation', async () => {
    expect((await generate({ prompt: '' }).expect(400)).body.error.fields).toEqual(expect.arrayContaining([expect.objectContaining({ field: 'prompt' })]));
    await generate({ aspect: 'round' }).expect(400);
    await generate({ style: 'oil' }).expect(400);
    await generate({ overlay: { text: 'x'.repeat(130) } }).expect(400);
    await generate({}, w.viewer).expect(403);
    const image = ok(await generate());
    await w.viewer.get(`/v1/studio/media/${image.id}`).expect(200);
    await w.viewer.post(`/v1/studio/media/${image.id}/formats`).expect(403);
    await generate({ brandId: w.brand('Lotus Kids') }, w.agency).expect(400);
    const kids = ok(await generate({ brandId: w.brand('Lotus Kids') }));
    await w.agency.get(`/v1/studio/media/${kids.id}`).expect(404);
    expect(ok(await w.agency.get('/v1/studio/media?kind=image')).items.every((item: { brandId: string }) => item.brandId === home)).toBe(true);
    await w.desert.get(`/v1/studio/media/${image.id}`).expect(404);
    await w.desert.get(`/v1/studio/media/${image.id}/file`).expect(404);
    expect(ok(await w.desert.get('/v1/studio/media')).items.some((item: { id: string }) => item.id === image.id)).toBe(false);
    const archived = ok(await w.marketer.post(`/v1/studio/media/${image.id}/archive`));
    expect(archived.status).toBe('archived');
    await w.marketer.post(`/v1/studio/media/${image.id}/formats`).expect(409);
    const setup = ok(await w.marketer.get('/v1/studio/media/setup'));
    expect(setup.image).toMatchObject({ provider: 'practice', ready: true, practice: true });
    expect(setup.formats).toHaveLength(12);
  });
});
