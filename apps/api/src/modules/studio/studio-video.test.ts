// M23-04: short videos — from a video script piece or a brief, through the job queue (queued →
// ready, retries, failed settles the budget), the practice animated render with the AI mark on
// every frame and captions, length limits before any cost, the brand checker, budget reserved
// first, the provider gates, who may and isolation.
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { JobsService } from '../../background/jobs.service.js';
import { LOTUS_ID } from '../../../test/sample-data.js';
import { brief, ok, type StudioWorld, studioWorld } from '../../../test/studio-fixture.js';
import { asAdmin } from '../../../test/test-app.js';
import { PracticeImageProvider } from './image-providers.js';
import { StudioMediaService } from './studio-media.service.js';
import { StudioVideoService } from './studio-video.service.js';
import { PracticeVideoProvider, ShotstackVideoProvider } from './video-providers.js';

describe('M23-04 studio video through the API', () => {
  let w: StudioWorld;
  let home: string;
  let video: StudioVideoService;
  let practice: PracticeVideoProvider;
  const make = (extra: Record<string, unknown> = {}, agent = w.marketer) => agent.post('/v1/studio/media/videos').send({ brandId: home, format: 'reel', brief: { lines: ['New season is here', 'Soft linen, warm colours', 'Shop the collection'], secondsPerLine: 3 }, ...extra });
  const drain = async () => {
    const jobs = w.app.get(JobsService);
    for (let i = 0; i < 6; i++) {
      await asAdmin((client) => client.query(`UPDATE platform.jobs SET run_at = now() - interval '1 second' WHERE type = 'studio.render' AND status IN ('waiting', 'retrying')`));
      await jobs.runDue(undefined, undefined, ['studio.render']);
    }
  };
  const call = (id: string) => asAdmin(async (client) => (await client.query(`SELECT c.outcome, c.cost::text AS cost FROM ai.calls c WHERE c.tenant_id = $1 AND c.purpose = 'media.video.render' ORDER BY c.created_at DESC LIMIT 1`, [LOTUS_ID])).rows[0] as { outcome: string; cost: string } | undefined);
  const file = async (agent: StudioWorld['marketer'], url: string) =>
    (await agent.get(url).buffer(true).parse((res, cb) => { const chunks: Buffer[] = []; res.on('data', (c: Buffer) => chunks.push(c)); res.on('end', () => cb(null, Buffer.concat(chunks))); }).expect(200));

  beforeAll(async () => {
    w = await studioWorld();
    home = w.brand('Lotus Home');
    video = w.app.get(StudioVideoService);
  });
  afterAll(async () => {
    video.useVideoProvider(new PracticeVideoProvider());
    await w.app.close();
  });
  beforeEach(async () => {
    await w.reset();
    practice = new PracticeVideoProvider();
    video.useVideoProvider(practice);
    w.app.get(StudioMediaService).useImageProvider(new PracticeImageProvider());
  });

  it('a brief becomes a queued reel, rendered by the job into an animated video with the AI mark; charged when ready; audited', async () => {
    const queued = ok(await make({ name: 'Season reel' }));
    expect(queued).toMatchObject({ kind: 'video', status: 'queued', ai: true, provider: 'practice', durationMs: 9000, name: 'Season reel' });
    expect((await call(queued.id))?.outcome).toBe('reserved');
    await drain();
    const ready = ok(await w.marketer.get(`/v1/studio/media/${queued.id}`));
    expect(ready.status).toBe('ready');
    expect(ready.files.map((f: { variant: string }) => f.variant)).toEqual(['original', 'poster']);
    expect(['pass', 'warn']).toContain(ready.checks.status);
    expect(ready.checks.aiMark).toBe(true);
    const gif = await file(w.marketer, `/v1/studio/media/${queued.id}/file`);
    expect(gif.headers['content-type']).toBe('image/gif');
    expect(gif.headers['content-disposition']).toMatch(/^attachment/);
    const meta = await sharp(gif.body as Buffer, { animated: true }).metadata();
    expect(meta.pages).toBe(3);
    expect(meta.delay).toEqual([3000, 3000, 3000]);
    expect(meta.width! / meta.pageHeight!).toBeCloseTo(9 / 16, 1);
    expect(await call(queued.id)).toMatchObject({ outcome: 'ok' });
    const audit = await asAdmin(async (client) => (await client.query(`SELECT action, after->>'status' AS status FROM audit.entries WHERE record_type = 'studio_media' AND record_id = $1 ORDER BY occurred_at`, [queued.id])).rows);
    expect(audit).toEqual([{ action: 'create', status: null }, { action: 'update', status: 'ready' }]);
  });

  it('from a video script piece: one frame per scene with captions of the voice-over; brand text checks block library', async () => {
    const piece = ok(await w.marketer.post('/v1/studio/pieces/write').send({ brandId: home, kind: 'video_script', language: 'en', brief: brief() }));
    const queued = ok(await make({ pieceId: piece.pieceId, brief: undefined, format: 'square' }));
    expect(queued.pieceId).toBe(piece.pieceId);
    await drain();
    const ready = ok(await w.marketer.get(`/v1/studio/media/${queued.id}`));
    expect(ready.status).toBe('ready');
    const meta = await sharp((await file(w.marketer, `/v1/studio/media/${queued.id}/file`)).body as Buffer, { animated: true }).metadata();
    expect(meta.pages).toBe(3);

    const claim = ok(await make({ brief: { lines: ['The best linen, guaranteed'], secondsPerLine: 3 } }));
    await drain();
    const blocked = ok(await w.marketer.get(`/v1/studio/media/${claim.id}`));
    expect(blocked.checks.status, JSON.stringify(blocked)).toBe('block');
    expect((await w.marketer.post(`/v1/studio/media/${claim.id}/library`).expect(409)).body.error.code).toBe('studio_media_blocked');
  });

  it('UGC-style captions over a generated photo; banners are short and silent', async () => {
    const photo = ok(await w.marketer.post('/v1/studio/media/images').send({ brandId: home, prompt: 'A cushion', aspect: 'story' }));
    await make({ format: 'ugc' }).expect(400);
    const ugc = ok(await make({ format: 'ugc', imageId: photo.id }));
    await drain();
    expect(ok(await w.marketer.get(`/v1/studio/media/${ugc.id}`)).status).toBe('ready');
    expect((await make({ format: 'banner_728x90', brief: { lines: ['One', 'Two', 'Three', 'Four'], secondsPerLine: 5 } }).expect(400)).body.error.code).toBe('studio_video_too_long');
    const banner = ok(await make({ format: 'banner_300x250', brief: { lines: ['Sale now on'], secondsPerLine: 5 } }));
    await drain();
    const done = ok(await w.marketer.get(`/v1/studio/media/${banner.id}`));
    expect([done.width, done.height]).toEqual([300, 250]);
  });

  it('a failing render is retried; after the last try it is Failed and the reservation is released', async () => {
    practice.failNext = 1;
    const retried = ok(await make());
    await drain();
    expect(ok(await w.marketer.get(`/v1/studio/media/${retried.id}`)).status).toBe('ready');
    practice.failNext = 5;
    const failed = ok(await make());
    await drain();
    const row = ok(await w.marketer.get(`/v1/studio/media/${failed.id}`));
    expect(row).toMatchObject({ status: 'failed', error: 'render_failed' });
    expect(await call(failed.id)).toMatchObject({ outcome: 'failed', cost: '0.000000' });
  });

  it('a script with blocking checks is refused before any cost; a failure after the reservation releases it (review fix)', async () => {
    const piece = ok(await w.marketer.post('/v1/studio/pieces/write').send({ brandId: home, kind: 'video_script', language: 'en', brief: brief() }));
    const current = ok(await w.marketer.get(`/v1/studio/pieces/${piece.pieceId}`));
    const blocked = ok(await w.marketer.put(`/v1/studio/pieces/${piece.pieceId}`).send({ version: current.version, body: { ...current.body, scenes: [{ visual: '', voiceover: 'The best linen, guaranteed.', onScreenText: '', seconds: 3 }] } }));
    expect(blocked.checks.blocking).toBeGreaterThan(0);
    const reserved = () => asAdmin(async (client) => (await client.query(`SELECT count(*)::int AS n FROM ai.calls WHERE tenant_id = $1 AND purpose = 'media.video.render' AND outcome = 'reserved'`, [LOTUS_ID])).rows[0].n as number);
    const before = await reserved();
    const callsBefore = await asAdmin(async (client) => (await client.query(`SELECT count(*)::int AS n FROM ai.calls WHERE tenant_id = $1 AND purpose = 'media.video.render'`, [LOTUS_ID])).rows[0].n as number);
    expect((await make({ pieceId: piece.pieceId, brief: undefined }).expect(409)).body.error.code).toBe('studio_video_script_blocked');
    expect(await asAdmin(async (client) => (await client.query(`SELECT count(*)::int AS n FROM ai.calls WHERE tenant_id = $1 AND purpose = 'media.video.render'`, [LOTUS_ID])).rows[0].n as number)).toBe(callsBefore);

    // A failure after the budget was reserved (here: queueing the render) leaves no reserved row.
    const jobs = w.app.get(JobsService);
    const enqueue = jobs.enqueue.bind(jobs);
    jobs.enqueue = async () => { throw new Error('queue down'); };
    try {
      await make().expect(500);
    } finally {
      jobs.enqueue = enqueue;
    }
    expect(await reserved()).toBe(before);
    expect(await call('')).toMatchObject({ outcome: 'failed', cost: '0.000000' });
  });

  it('a render whose process died on its last try is Failed by the sweeper and its reservation released (review fix)', async () => {
    const queued = ok(await make());
    expect((await call(queued.id))?.outcome).toBe('reserved');
    // The process claimed the last try, set the media rendering, then died (its lock ran out).
    await asAdmin(async (client) => {
      await client.query(`UPDATE studio.media SET status = 'rendering' WHERE id = $1`, [queued.id]);
      await client.query(`UPDATE platform.jobs SET status = 'running', attempts = max_attempts, locked_by = 'dead', locked_until = now() - interval '1 minute' WHERE idempotency_key = $1`, [`studio.render:${queued.id}`]);
    });
    await w.app.get(JobsService).runDue(undefined, undefined, ['studio.render']);
    expect(await asAdmin(async (client) => (await client.query(`SELECT status FROM platform.jobs WHERE idempotency_key = $1`, [`studio.render:${queued.id}`])).rows[0].status)).toBe('failed');
    expect(ok(await w.marketer.get(`/v1/studio/media/${queued.id}`)).status).toBe('rendering');
    expect(await video.sweepFailedRenders()).toBeGreaterThanOrEqual(1);
    expect(ok(await w.marketer.get(`/v1/studio/media/${queued.id}`))).toMatchObject({ status: 'failed', error: 'render_failed' });
    expect(await call(queued.id)).toMatchObject({ outcome: 'failed', cost: '0.000000' });
    // Sweeping again changes nothing; a ready render is never touched.
    expect(await asAdmin(async (client) => (await client.query(`SELECT count(*)::int AS n FROM audit.entries WHERE record_type = 'studio_media' AND record_id = $1 AND after->>'status' = 'failed'`, [queued.id])).rows[0].n)).toBe(1);
    await video.sweepFailedRenders();
    expect(await asAdmin(async (client) => (await client.query(`SELECT count(*)::int AS n FROM audit.entries WHERE record_type = 'studio_media' AND record_id = $1 AND after->>'status' = 'failed'`, [queued.id])).rows[0].n)).toBe(1);
  });

  it('refusals before any cost: provider without its key, budget, agent off; input; who may; isolation', async () => {
    video.useVideoProvider(new ShotstackVideoProvider(undefined));
    expect((await make().expect(503)).body.error.code).toBe('studio_media_not_ready');
    video.useVideoProvider(null);
    expect((await make().expect(503)).body.error.code).toBe('studio_media_off');
    video.useVideoProvider(practice);
    await asAdmin((client) => client.query(`INSERT INTO ai.company_settings (tenant_id, monthly_budget) VALUES ($1, 0.01)`, [LOTUS_ID]));
    await asAdmin((client) => client.query(`INSERT INTO ai.calls (tenant_id, agent, purpose, provider, model, cost, outcome) VALUES ($1, 'content', 'x', 'fake', 'fake-model', 0.02, 'ok')`, [LOTUS_ID]));
    expect((await make().expect(409)).body.error.code).toBe('ai_budget_reached');
    await w.reset();
    await make({ format: 'tiktok' }).expect(400);
    await make({ brief: { lines: [] } }).expect(400);
    await make({ brief: { lines: Array.from({ length: 7 }, () => 'x') } }).expect(400);
    const piece = ok(await w.marketer.post('/v1/studio/pieces/write').send({ brandId: home, kind: 'ad_copy', language: 'en', brief: brief() }));
    expect((await make({ pieceId: piece.pieceId }).expect(409)).body.error.code).toBe('studio_video_needs_script');
    await make({}, w.viewer).expect(403);
    const mine = ok(await make());
    await w.desert.get(`/v1/studio/media/${mine.id}`).expect(404);
    await make({ brandId: w.brand('Lotus Kids') }, w.agency).expect(400);
    expect((await w.marketer.post(`/v1/studio/media/${mine.id}/archive`).expect(409)).body.error.code).toBe('studio_media_busy');
    const setup = ok(await w.marketer.get('/v1/studio/media/setup'));
    expect(setup.video).toMatchObject({ provider: 'practice', ready: true });
    expect(setup.videoFormats.map((f: { key: string }) => f.key)).toEqual(['reel', 'square', 'landscape', 'ugc', 'banner_300x250', 'banner_728x90']);
    await drain();
  });
});
