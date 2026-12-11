// M20-07 through the API: TikTok as a practice network (connect through its stand-in consent page,
// its rules: a video is required, captions up to 2,200 characters; a scheduled post published), and
// the live-connect gate — a pilot site, X (no live adapter), missing developer app keys and the
// company's Live sending switch each refuse with a reason that is audited; with everything in place
// the network's real consent address is built but no network is ever called under tests, and a live
// account's post stops before any call. Works on a brand this file makes.
import { createHash, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { Database } from '../../database/database.js';
import { LOTUS_ID, LOTUS_MANAGER, LOTUS_MARKETER, LOTUS_OWNER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { AuditService } from '../audit/audit.service.js';
import type { LiveSendingService } from '../channels/live-sending.service.js';
import { InboxService } from '../inbox/inbox.service.js';
import { SocialAccountsService } from './social-accounts.service.js';
import { SocialPublisher } from './social-publisher.js';

const tag = Math.random().toString(36).slice(2, 8);
const KEY_NAMES = ['TIKTOK_CLIENT_KEY', 'TIKTOK_CLIENT_SECRET'] as const;

describe('TikTok and the live social connections (M20-07)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let manager: request.Agent;
  let marketer: request.Agent;
  let brand: string;
  let tiktok: string;
  let video: string;
  let ownerId: string;

  async function connect(agent: request.Agent, body: Record<string, unknown>) {
    const start = (await agent.post('/v1/social/accounts/connect').send(body).expect(200)).body;
    const url = new URL(start.authorizeUrl);
    const network = url.pathname.split('/')[2]!;
    const state = url.searchParams.get('state')!;
    const consent = (await agent.get(`/v1/social/mock/${network}/consent`).query({ state }).expect(200)).body;
    const answer = (await agent.post(`/v1/social/mock/${network}/authorize`).send({ state, account: 0, allow: true }).expect(200)).body;
    const back = new URL(answer.redirectUrl);
    const callback = await agent.post('/v1/social/accounts/callback').send({ state: back.searchParams.get('state'), code: back.searchParams.get('code') });
    return { start, consent, callback };
  }

  /** The service with a stand-in Live sending switch and site setting (no shared company setting is changed). */
  function service(options: { pilot?: boolean; liveSending: boolean }) {
    const config = app.get<AppConfig>(APP_CONFIG);
    const live = { allowed: async () => options.liveSending } as unknown as LiveSendingService;
    return new SocialAccountsService(app.get(Database), app.get(AuditService), app.get(InboxService), { ...config, pilotMode: options.pilot ?? false }, live);
  }
  const company = () => ({ tenantId: LOTUS_ID, role: 'owner' as const, userId: ownerId, userName: 'Priya Sharma', permissions: ['integrations:manage' as const], brandIds: null });

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    manager = await signedIn(app, mailer, LOTUS_MANAGER);
    marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    brand = (await owner.post('/v1/brands').send({ name: `Lotus TikTok ${tag}`, defaultLanguage: 'en' }).expect(201)).body.id;
    ownerId = (await asAdmin((client) => client.query<{ id: string }>('SELECT id FROM identity.users WHERE email = $1', [LOTUS_OWNER]))).rows[0]!.id;
    video = randomUUID();
    await asAdmin((client) =>
      client.query(
        `INSERT INTO content.assets (id, tenant_id, brand_id, name, file_name, kind, content_type, size_bytes, sha256) VALUES ($1, $2, $3, 'Diwali reel', 'diwali.mp4', 'video', 'video/mp4', 2048, $4)`,
        [video, LOTUS_ID, brand, createHash('sha256').update(tag).digest('hex')],
      ),
    );
  });

  afterAll(async () => {
    await asAdmin(async (client) => {
      await client.query(`UPDATE inbox.requests SET status = 'withdrawn' WHERE record_type IN ('social_post', 'social_account') AND status = 'awaiting_approval' AND (record_label LIKE $1 OR title LIKE $1)`, [`%${tag}%`]);
      await client.query(`UPDATE tenant.brands SET status = 'archived' WHERE id = $1`, [brand]);
    });
    await app.close();
  });

  it('TikTok is a practice network: its consent page, one account, a refresh token; the accounts list says what live needs', async () => {
    const list = (await owner.get('/v1/social/accounts').expect(200)).body;
    expect(list.networks.map((item: { network: string }) => item.network)).toEqual(['facebook', 'instagram', 'linkedin', 'x', 'youtube', 'tiktok']);
    expect(list.networks.find((item: { network: string }) => item.network === 'tiktok')).toMatchObject({ scopes: ['user.info.basic', 'video.publish', 'video.upload'], refreshes: true, live: true });
    expect(list.networks.find((item: { network: string }) => item.network === 'x').live).toBe(false);
    expect(list.live).toEqual({ pilot: false, liveSending: false, networks: expect.arrayContaining([{ network: 'tiktok', keysPresent: false }]) });

    const { consent, callback } = await connect(owner, { brandId: brand, network: 'tiktok' });
    expect(consent.accounts).toHaveLength(1);
    expect(callback.status).toBe(200);
    expect(callback.body).toMatchObject({ network: 'tiktok', mode: 'mock', handle: expect.stringMatching(/^@/), refreshes: true, state: 'connected' });
    tiktok = callback.body.id;
    const audit = (await asAdmin((client) => client.query(`SELECT action, after FROM audit.entries WHERE record_type = 'social_account' AND record_id = $1`, [tiktok]))).rows;
    expect(audit).toEqual([{ action: 'create', after: expect.objectContaining({ network: 'tiktok', mode: 'mock' }) }]);
    expect(JSON.stringify(audit)).not.toMatch(/act\.mock|mockrefresh/);
  });

  it('TikTok’s rules in the composer; a scheduled post is approved and published', async () => {
    const when = new Date(Date.now() + 86_400_000);
    const body = { brandId: brand, name: `Reel ${tag}`, text: 'Diwali lights for every room #diwali', assetIds: [], scheduledAt: when.toISOString(), targets: [{ accountId: tiktok }] };
    const post = (await marketer.post('/v1/social/posts').send(body).expect(201)).body;
    expect(post.targets[0].checks.map((check: { code: string }) => check.code)).toEqual(['social_video_required']);
    expect(post.targets[0].maxLength).toBe(2200);
    const long = (await marketer.put(`/v1/social/posts/${post.id}`).send({ ...body, text: 'a'.repeat(2201), assetIds: [video] }).expect(200)).body;
    expect(long.targets[0].checks.map((check: { code: string }) => check.code)).toEqual(['social_text_too_long']);
    const ready = (await marketer.put(`/v1/social/posts/${post.id}`).send({ ...body, assetIds: [video] }).expect(200)).body;
    expect(ready.targets[0].checks).toEqual([]);
    const submitted = (await marketer.post(`/v1/social/posts/${post.id}/submit`).send({}).expect(200)).body;
    await manager.post(`/v1/inbox/${submitted.approval.inboxRequestId}/approve`).send({}).expect(200);
    expect(await app.get(SocialPublisher).runCompany(LOTUS_ID, { now: new Date(when.getTime() + 1000), only: [post.id] })).toBe(1);
    const done = (await marketer.get(`/v1/social/posts/${post.id}`).expect(200)).body;
    expect(done.status).toBe('published');
    expect(done.targets[0].externalUrl).toMatch(/^https:\/\/tiktok\.mock\.example\/@/);
    const actions = (await asAdmin((client) => client.query(`SELECT action FROM audit.entries WHERE record_type = 'social_post' AND record_id = $1 ORDER BY occurred_at`, [post.id]))).rows.map((row) => row.action);
    expect(actions).toEqual(expect.arrayContaining(['create', 'submit', 'approve', 'publish']));
  });

  it('a live connection is refused with a reason (pilot site, X, no app keys, Live sending off), each audited', async () => {
    const saved = KEY_NAMES.map((name) => process.env[name]);
    try {
      for (const name of KEY_NAMES) delete process.env[name];
      // Through the API: no keys on this server.
      const noKeys = (await owner.post('/v1/social/accounts/connect').send({ brandId: brand, network: 'tiktok', live: true }).expect(409)).body.error;
      expect(noKeys).toMatchObject({ code: 'social_live_keys_missing', details: { keys: ['TIKTOK_CLIENT_KEY', 'TIKTOK_CLIENT_SECRET'] } });
      expect(noKeys.message).toMatch(/developer app keys/);
      expect((await owner.post('/v1/social/accounts/connect').send({ brandId: brand, network: 'x', live: true }).expect(409)).body.error.code).toBe('social_live_network_not_built');
      await owner.post('/v1/social/accounts/connect').send({ brandId: brand, network: 'tiktok', live: 'yes' }).expect(400);

      process.env.TIKTOK_CLIENT_KEY = 'fixture-client-key';
      process.env.TIKTOK_CLIENT_SECRET = 'fixture-client-secret';
      // Keys present, the company's switch off (as every company is by default).
      expect((await owner.post('/v1/social/accounts/connect').send({ brandId: brand, network: 'tiktok', live: true }).expect(409)).body.error.code).toBe('live_sending_off');
      // A pilot site refuses whatever else is set.
      await expect(service({ pilot: true, liveSending: true }).start(company(), { brandId: brand, network: 'tiktok', live: true })).rejects.toMatchObject({ code: 'social_live_pilot' });

      // Everything in place: TikTok's real consent address with the server's client key (never the secret).
      const ready = service({ liveSending: true });
      const started = await ready.start(company(), { brandId: brand, network: 'tiktok', live: true });
      const url = new URL(started.authorizeUrl);
      expect(url.origin + url.pathname).toBe('https://www.tiktok.com/v2/auth/authorize/');
      expect(url.searchParams.get('client_key')).toBe('fixture-client-key');
      expect(started.authorizeUrl).not.toContain('fixture-client-secret');
      // Coming back: no network is called under tests (SOCIAL_PROVIDER_LIVE is never on here).
      await expect(ready.callback(company(), { state: url.searchParams.get('state'), code: 'code-from-tiktok' })).rejects.toMatchObject({ code: 'social_live_calls_off' });
      // The state was used up all the same.
      await expect(ready.callback(company(), { state: url.searchParams.get('state'), code: 'code-from-tiktok' })).rejects.toMatchObject({ code: 'social_oauth_state_invalid' });
    } finally {
      KEY_NAMES.forEach((name, index) => (saved[index] === undefined ? delete process.env[name] : (process.env[name] = saved[index])));
    }
    const reasons = (await asAdmin((client) => client.query(`SELECT action, after->>'reason' AS reason FROM audit.entries WHERE tenant_id = $1 AND record_type = 'social_account' AND record_label = $2 AND action IN ('refuse', 'test') ORDER BY occurred_at`, [LOTUS_ID, `Lotus TikTok ${tag} (tiktok)`]))).rows;
    expect(reasons).toEqual([
      { action: 'refuse', reason: 'social_live_keys_missing' },
      { action: 'refuse', reason: 'live_sending_off' },
      { action: 'refuse', reason: 'social_live_pilot' },
      { action: 'test', reason: null },
    ]);
  });

  it('a live account’s post stops before any network call while live calls are off, with the reason on the post', async () => {
    await asAdmin((client) => client.query(`UPDATE social.accounts SET mode = 'live' WHERE id = $1`, [tiktok]));
    try {
      // Within the access token's day (a live token cannot be renewed while live calls are off).
      const when = new Date(Date.now() + 2 * 3_600_000);
      const post = (await marketer.post('/v1/social/posts').send({ brandId: brand, name: `Live reel ${tag}`, text: 'New cushions', assetIds: [video], scheduledAt: when.toISOString(), targets: [{ accountId: tiktok }] }).expect(201)).body;
      const submitted = (await marketer.post(`/v1/social/posts/${post.id}/submit`).send({}).expect(200)).body;
      await manager.post(`/v1/inbox/${submitted.approval.inboxRequestId}/approve`).send({}).expect(200);
      expect(await app.get(SocialPublisher).runCompany(LOTUS_ID, { now: new Date(when.getTime() + 1000), only: [post.id] })).toBe(0);
      const done = (await marketer.get(`/v1/social/posts/${post.id}`).expect(200)).body;
      expect(done.status).toBe('failed');
      expect(done.targets[0]).toMatchObject({ status: 'failed', lastError: 'live_off' });
      const failed = (await asAdmin((client) => client.query(`SELECT after FROM audit.entries WHERE record_type = 'social_post' AND record_id = $1 AND action = 'publish'`, [post.id]))).rows;
      expect(failed).toEqual([{ after: expect.objectContaining({ outcome: 'failed', reason: 'live_off' }) }]);
    } finally {
      await asAdmin((client) => client.query(`UPDATE social.accounts SET mode = 'mock' WHERE id = $1`, [tiktok]));
    }
  });
});
