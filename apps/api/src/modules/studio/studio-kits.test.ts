// M23-11: the one-click campaign kit — with the practice providers the whole kit (five Draft
// templates, a hero image in 10 sizes, a 4-card carousel, a reel through the job queue) is ready in
// under 60 seconds (measured); each item carries its brand check, accessibility check and score;
// the up-front checks refuse saying what is short and make nothing; a failed item gets Retry;
// nothing is sent or approved; audited; who may; per company.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { JobsService } from '../../background/jobs.service.js';
import { LOTUS_ID } from '../../../test/sample-data.js';
import { ok, type StudioWorld, studioWorld } from '../../../test/studio-fixture.js';
import { asAdmin } from '../../../test/test-app.js';
import { type ImageRequest, PracticeImageProvider } from './image-providers.js';
import { captionsOf, KIT_DEADLINE_MS, KIT_SIZES, StudioKitsService } from './studio-kits.service.js';
import { StudioMediaService } from './studio-media.service.js';
import { StudioVideoService } from './studio-video.service.js';
import { PracticeVideoProvider } from './video-providers.js';

const brief = { goal: 'Launch the winter linen range', audience: 'Home lovers in Dubai', offer: '20% off this week', keyPoints: 'Soft washed linen\nWarm winter colours\nFree delivery over AED 200' };

describe('M23-11 captions (unit)', () => {
  it('the carousel captions come from the key points, then the offer, goal and audience', () => {
    expect(captionsOf(brief, 'Lotus Home')).toEqual(['Soft washed linen', 'Warm winter colours', 'Free delivery over AED 200', '20% off this week']);
    expect(captionsOf({ goal: 'Spring', audience: '', offer: '', keyPoints: '' }, 'Lotus Home')).toEqual(['Spring', 'Lotus Home', 'Lotus Home', 'Lotus Home']);
    expect(KIT_SIZES).toHaveLength(10);
  });
});

describe('M23-11 campaign kit through the API', () => {
  let w: StudioWorld;
  let home: string;
  let kits: StudioKitsService;
  const make = (extra: Record<string, unknown> = {}, agent = w.marketer) => agent.post('/v1/studio/kits').send({ brandId: home, language: 'en', brief, name: 'Winter linen', ...extra });
  /** Runs the render jobs and follows the kit until it is finished (what the job worker and the page do). */
  async function until(id: string, done: (kit: { finishedAt: string | null; items: { key: string; status: string }[] }) => boolean = (kit) => Boolean(kit.finishedAt)) {
    const jobs = w.app.get(JobsService);
    for (let i = 0; i < 200; i++) {
      await asAdmin((client) => client.query(`UPDATE platform.jobs SET run_at = now() - interval '1 second' WHERE type = 'studio.render' AND status IN ('waiting', 'retrying')`));
      await jobs.runDue(undefined, undefined, ['studio.render']);
      const kit = ok(await w.marketer.get(`/v1/studio/kits/${id}`));
      if (done(kit)) return kit;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    throw new Error('the kit did not finish');
  }

  beforeAll(async () => {
    w = await studioWorld();
    home = w.brand('Lotus Home');
    kits = w.app.get(StudioKitsService);
  });
  afterAll(async () => {
    w.app.get(StudioMediaService).useImageProvider(new PracticeImageProvider());
    w.app.get(StudioVideoService).useVideoProvider(new PracticeVideoProvider());
    await w.app.close();
  });
  beforeEach(async () => {
    await w.reset();
    w.app.get(StudioMediaService).useImageProvider(new PracticeImageProvider());
    w.app.get(StudioVideoService).useVideoProvider(new PracticeVideoProvider());
  });

  it('makes the whole kit in under 60 seconds: Draft templates, hero in 10 sizes, carousel, reel', { timeout: 120_000 }, async () => {
    const started = Date.now();
    const kit = (await make().expect(201)).body;
    expect(kit.status).toBe('running');
    expect(kit.items.map((item: { key: string }) => item.key)).toEqual(['email', 'landing_page', 'whatsapp', 'sms', 'push', 'hero', 'carousel', 'reel']);
    const done = await until(kit.id);
    await kits.settled(kit.id);
    const elapsed = Date.now() - started;
    expect(elapsed).toBeLessThan(KIT_DEADLINE_MS);
    expect(done.status).toBe('ready');
    expect(done.elapsedMs).toBeLessThan(KIT_DEADLINE_MS);
    const by = (key: string) => done.items.find((item: { key: string }) => item.key === key);
    for (const key of ['email', 'landing_page', 'whatsapp', 'sms', 'push']) expect(by(key)).toMatchObject({ status: 'ready', result: { templateId: expect.any(String), brand: expect.any(String), a11y: expect.any(String) } });
    expect(by('email').result.score).toBeTruthy();
    expect(by('push').result.score).toBeNull();
    // Nothing is sent or approved: every template is a Draft.
    const ids = ['email', 'landing_page', 'whatsapp', 'sms', 'push'].map((key) => by(key).result.templateId);
    const statuses = await asAdmin(async (client) => (await client.query(`SELECT DISTINCT v.status FROM content.item_versions v WHERE v.item_id = ANY($1)`, [ids])).rows.map((row) => row.status));
    expect(statuses).toEqual(['draft']);
    const hero = ok(await w.marketer.get(`/v1/studio/media/${by('hero').result.mediaId}`));
    expect(hero.files.map((file: { variant: string }) => file.variant).filter((v: string) => KIT_SIZES.includes(v as never))).toHaveLength(10);
    expect(by('carousel').result.mediaIds).toHaveLength(4);
    expect(by('carousel').result.captions).toEqual(captionsOf(brief, 'Lotus Home'));
    const reel = ok(await w.marketer.get(`/v1/studio/media/${by('reel').result.mediaId}`));
    expect(reel).toMatchObject({ kind: 'video', status: 'ready' });
    const audit = await asAdmin(async (client) => (await client.query(`SELECT action, after FROM audit.entries WHERE tenant_id = $1 AND record_type = 'studio_kit' AND record_id = $2 ORDER BY seq`, [LOTUS_ID, kit.id])).rows);
    expect(audit.map((row) => row.action)).toEqual(['create', 'update']);
    expect(audit[1].after).toMatchObject({ status: 'ready', ready: 8, items: 8 });
    expect(ok(await w.viewer.get('/v1/studio/kits')).items.find((item: { id: string }) => item.id === kit.id)).toMatchObject({ ready: 8, total: 8 });
    await w.desert.get(`/v1/studio/kits/${kit.id}`).expect(404);
  });

  it('refuses up front saying what is short, and makes nothing', async () => {
    await w.viewer.post('/v1/studio/kits').send({ brandId: home, language: 'en', brief }).expect(403);
    await make({ brief: { goal: '' } }).expect(400);
    await make({ language: 'ta' }).expect(400);
    const before = await asAdmin(async (client) => (await client.query(`SELECT count(*)::int AS n FROM studio.kits WHERE tenant_id = $1`, [LOTUS_ID])).rows[0].n);
    // No video provider and a 2-action daily cap.
    w.app.get(StudioVideoService).useVideoProvider(null);
    await w.owner.patch('/v1/ai/agents/content').send({ dailyActions: 2 }).expect(200);
    const refused = (await make().expect(409)).body.error;
    expect(refused.code).toBe('studio_kit_short');
    expect(refused.details.short).toEqual(expect.arrayContaining([{ check: 'daily_actions', need: 5 }, { check: 'video_provider' }]));
    await asAdmin((client) => client.query(`DELETE FROM ai.agent_settings WHERE tenant_id = $1`, [LOTUS_ID]));
    const after = await asAdmin(async (client) => (await client.query(`SELECT count(*)::int AS n FROM studio.kits WHERE tenant_id = $1`, [LOTUS_ID])).rows[0].n);
    expect(after).toBe(before);
  });

  it('an item that fails shows why and can be retried', { timeout: 120_000 }, async () => {
    // The image provider breaks after the kit has started: the hero and carousel fail, the rest is made.
    const kit = (await make().expect(201)).body;
    w.app.get(StudioMediaService).useImageProvider({ ...new PracticeImageProvider(), id: 'practice', model: 'practice', location: 'this_server', price: '0.01', ready: () => true, generate: async () => { throw new Error('down'); }, edit: async () => { throw new Error('down'); } } as never);
    const done = await until(kit.id);
    await kits.settled(kit.id);
    const hero = done.items.find((item: { key: string }) => item.key === 'hero');
    if (hero.status === 'failed') {
      expect(done.status).toBe('partial');
      expect(hero.error).toBeTruthy();
      w.app.get(StudioMediaService).useImageProvider(new PracticeImageProvider());
      await w.viewer.post(`/v1/studio/kits/${kit.id}/items/hero/retry`).expect(403);
      await w.marketer.post(`/v1/studio/kits/${kit.id}/items/email/retry`).expect(409);
      ok(await w.marketer.post(`/v1/studio/kits/${kit.id}/items/hero/retry`));
      const again = await until(kit.id, (k: { finishedAt: string | null; items: { key: string; status: string }[] }) => Boolean(k.finishedAt) && k.items.find((item) => item.key === 'hero')!.status !== 'queued');
      await kits.settled(kit.id);
      expect(again.items.find((item: { key: string }) => item.key === 'hero')).toMatchObject({ status: 'ready', attempts: 2 });
    } else {
      // The hero was made before the provider broke; the carousel failed instead.
      expect(done.items.find((item: { key: string }) => item.key === 'carousel').status).toBe('failed');
    }
  });
  it('Retry of a timed-out item while its lane still runs never makes or charges it twice (review fix)', { timeout: 120_000 }, async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    class SlowImages extends PracticeImageProvider {
      override async generate(request: ImageRequest): Promise<Buffer> {
        await gate;
        return super.generate(request);
      }
    }
    w.app.get(StudioMediaService).useImageProvider(new SlowImages());
    const name = `Slow kit ${Date.now().toString(36)}`;
    const kit = (await make({ name }).expect(201)).body;
    const heroStatus = () => asAdmin(async (client) => (await client.query(`SELECT status FROM studio.kit_items WHERE kit_id = $1 AND key = 'hero'`, [kit.id])).rows[0].status as string);
    for (let i = 0; i < 100 && (await heroStatus()) !== 'running'; i++) await new Promise((resolve) => setTimeout(resolve, 50));
    // The minute is up while the hero is still being made: it shows as timed out with Retry.
    await asAdmin((client) => client.query(`UPDATE studio.kits SET started_at = now() - interval '61 seconds' WHERE id = $1`, [kit.id]));
    expect(ok(await w.marketer.get(`/v1/studio/kits/${kit.id}`)).items.find((item: { key: string }) => item.key === 'hero').status).toBe('timed_out');
    const spentBefore = await asAdmin(async (client) => (await client.query(`SELECT count(*)::int AS n FROM ai.calls WHERE tenant_id = $1 AND purpose = 'media.image.generate'`, [LOTUS_ID])).rows[0].n as number);
    ok(await w.marketer.post(`/v1/studio/kits/${kit.id}/items/hero/retry`));
    release();
    await until(kit.id, (k) => Boolean(k.finishedAt) && k.items.find((item) => item.key === 'hero')!.status === 'ready');
    await kits.settled(kit.id);
    // Media names are stored masked: the hero is found by its name's ending, made since this kit started.
    const heroes = await asAdmin(async (client) => (await client.query(`SELECT count(*)::int AS n FROM studio.media WHERE tenant_id = $1 AND name LIKE '% · hero' AND created_at >= $2`, [LOTUS_ID, kit.startedAt])).rows[0].n);
    expect(heroes).toBe(1);
    // One hero and four cards were charged, never a second hero.
    const spentAfter = await asAdmin(async (client) => (await client.query(`SELECT count(*)::int AS n FROM ai.calls WHERE tenant_id = $1 AND purpose = 'media.image.generate'`, [LOTUS_ID])).rows[0].n as number);
    expect(spentAfter - spentBefore).toBeLessThanOrEqual(5);
  });

  it('the kit brief and name are stored masked (review fix)', { timeout: 120_000 }, async () => {
    const email = `buyer.${Date.now().toString(36)}@example.in`;
    const kit = (await make({ name: `Kit for ${email}`, brief: { ...brief, goal: `Win back ${email} and +971501234567` } }).expect(201)).body;
    const stored = await asAdmin(async (client) => (await client.query(`SELECT name, brief::text AS brief FROM studio.kits WHERE id = $1`, [kit.id])).rows[0]);
    expect(`${stored.name} ${stored.brief} ${JSON.stringify(kit.brief)}`).not.toContain(email);
    expect(stored.brief).not.toContain('501234567');
    expect(stored.brief).toContain('Win back');
    await until(kit.id);
    await kits.settled(kit.id);
  });
});
