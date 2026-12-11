// M20-08 through the API: TikTok Ads as a practice platform (connect, pick, sync with campaigns and
// spend), YouTube campaigns through a Google Ads account shown as YouTube, and the live-connect gate
// (no developer credentials, Live sending off, a pilot site) refused with a reason and audited; with
// everything in place the platform's real consent address is built, but finishing needs live calls,
// which are never on under tests. Works on a brand this file makes.
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { Database } from '../../database/database.js';
import { LOTUS_ID, LOTUS_OWNER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { AuditService } from '../audit/audit.service.js';
import type { LiveSendingService } from '../channels/live-sending.service.js';
import { InboxService } from '../inbox/inbox.service.js';
import { AdsAccountsService } from './ads-accounts.service.js';

const tag = Math.random().toString(36).slice(2, 8);
const KEY_NAMES = ['TIKTOK_ADS_APP_ID', 'TIKTOK_ADS_SECRET'] as const;

describe('TikTok Ads, YouTube campaigns and live ad connections (M20-08)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let brand: string;
  let ownerId: string;

  async function connect(body: Record<string, unknown>) {
    const start = (await owner.post('/v1/ads/accounts/connect').send(body).expect(200)).body;
    const url = new URL(start.authorizeUrl);
    const platform = url.pathname.split('/')[2]!;
    const state = url.searchParams.get('state')!;
    const consent = (await owner.get(`/v1/ads/mock/${platform}/consent`).query({ state }).expect(200)).body;
    const answer = (await owner.post(`/v1/ads/mock/${platform}/authorize`).send({ state, allow: true }).expect(200)).body;
    const back = new URL(answer.redirectUrl);
    const callback = (await owner.post('/v1/ads/accounts/callback').send({ state: back.searchParams.get('state'), code: back.searchParams.get('code') }).expect(200)).body;
    return { consent, picker: callback.picker };
  }
  function service(options: { pilot?: boolean; liveSending: boolean }) {
    const config = app.get<AppConfig>(APP_CONFIG);
    const live = { allowed: async () => options.liveSending } as unknown as LiveSendingService;
    return new AdsAccountsService(app.get(Database), app.get(AuditService), app.get(InboxService), { ...config, pilotMode: options.pilot ?? false }, live);
  }
  const company = () => ({ tenantId: LOTUS_ID, role: 'owner' as const, userId: ownerId, userName: 'Priya Sharma', permissions: ['integrations:manage' as const], brandIds: null });

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    brand = (await owner.post('/v1/brands').send({ name: `Lotus TikTok Ads ${tag}`, defaultLanguage: 'en' }).expect(201)).body.id;
    ownerId = (await asAdmin((client) => client.query<{ id: string }>('SELECT id FROM identity.users WHERE email = $1', [LOTUS_OWNER]))).rows[0]!.id;
  });

  afterAll(async () => {
    await asAdmin(async (client) => {
      await client.query(`UPDATE inbox.requests SET status = 'withdrawn' WHERE record_type = 'ad_account' AND status = 'awaiting_approval' AND record_label LIKE $1`, [`%${tag}%`]);
      await client.query(`UPDATE ads.accounts SET status = 'disconnected' WHERE brand_id = $1`, [brand]);
      await client.query(`UPDATE tenant.brands SET status = 'archived' WHERE id = $1`, [brand]);
    });
    await app.close();
  });

  it('TikTok Ads is a practice platform: connect, pick the advertiser account, campaigns and spend synced', async () => {
    const list = (await owner.get('/v1/ads/accounts').expect(200)).body;
    expect(list.platforms.map((item: { platform: string }) => item.platform)).toEqual(['meta', 'google', 'linkedin', 'tiktok']);
    expect(list.live).toEqual({ pilot: false, liveSending: false, platforms: expect.arrayContaining([{ platform: 'tiktok', keysPresent: false }]) });
    const { consent, picker } = await connect({ brandId: brand, platform: 'tiktok' });
    expect(consent.platform).toBe('tiktok');
    expect(picker.choices).toHaveLength(1);
    const picked = (await owner.post(`/v1/ads/grants/${picker.id}/accounts`).send({ externalIds: [picker.choices[0].externalId] }).expect(200)).body.items;
    expect(picked[0]).toMatchObject({ platform: 'tiktok', mode: 'mock', sync: { status: 'ok' }, campaigns: 2 });
    const campaigns = (await owner.get('/v1/ads/campaigns').query({ brandId: brand }).expect(200)).body.items;
    expect(campaigns.map((item: { name: string; channel: string | null }) => `${item.name}|${item.channel}`).sort()).toEqual(['Lead generation · Instant form|null', 'Spark ads · Festive reels|null']);
    const audit = (await asAdmin((client) => client.query(`SELECT action FROM audit.entries WHERE record_type = 'ad_account' AND record_id = $1`, [picked[0].id]))).rows.map((row) => row.action);
    expect(audit).toContain('create');
  });

  it('YouTube campaigns come through a Google Ads account and show as YouTube', async () => {
    const { picker } = await connect({ brandId: brand, platform: 'google' });
    const youtube = picker.choices.find((choice: { name: string }) => choice.name.endsWith('· YouTube'));
    const picked = (await owner.post(`/v1/ads/grants/${picker.id}/accounts`).send({ externalIds: [youtube.externalId] }).expect(200)).body.items;
    const campaigns = (await owner.get('/v1/ads/campaigns').query({ brandId: brand, accountId: picked[0].id }).expect(200)).body.items;
    expect(campaigns).toEqual([expect.objectContaining({ name: 'Video · Festive on YouTube', objective: 'Video', channel: 'youtube', account: expect.objectContaining({ platform: 'google' }) })]);
  });

  it('a live connection is refused with a reason (no credentials, Live sending off, pilot site), each audited', async () => {
    const saved = KEY_NAMES.map((name) => process.env[name]);
    try {
      for (const name of KEY_NAMES) delete process.env[name];
      const noKeys = (await owner.post('/v1/ads/accounts/connect').send({ brandId: brand, platform: 'tiktok', live: true }).expect(409)).body.error;
      expect(noKeys).toMatchObject({ code: 'ads_live_keys_missing', details: { keys: ['TIKTOK_ADS_APP_ID', 'TIKTOK_ADS_SECRET'] } });
      process.env.TIKTOK_ADS_APP_ID = 'fixture-app';
      process.env.TIKTOK_ADS_SECRET = 'fixture-secret';
      expect((await owner.post('/v1/ads/accounts/connect').send({ brandId: brand, platform: 'tiktok', live: true }).expect(409)).body.error.code).toBe('live_sending_off');
      await expect(service({ pilot: true, liveSending: true }).start(company(), { brandId: brand, platform: 'tiktok', live: true })).rejects.toMatchObject({ code: 'ads_live_pilot' });
      const ready = service({ liveSending: true });
      const started = await ready.start(company(), { brandId: brand, platform: 'tiktok', live: true });
      const url = new URL(started.authorizeUrl);
      expect(url.origin + url.pathname).toBe('https://business-api.tiktok.com/portal/auth');
      expect(url.searchParams.get('app_id')).toBe('fixture-app');
      expect(started.authorizeUrl).not.toContain('fixture-secret');
      await expect(ready.callback(company(), { state: url.searchParams.get('state'), code: 'auth-code' })).rejects.toMatchObject({ code: 'ads_live_calls_off' });
    } finally {
      KEY_NAMES.forEach((name, index) => (saved[index] === undefined ? delete process.env[name] : (process.env[name] = saved[index])));
    }
    const reasons = (await asAdmin((client) => client.query(`SELECT action, after->>'reason' AS reason FROM audit.entries WHERE tenant_id = $1 AND record_type = 'ad_account' AND record_label = $2 ORDER BY occurred_at`, [LOTUS_ID, `Lotus TikTok Ads ${tag} (tiktok)`]))).rows;
    expect(reasons).toEqual([
      { action: 'refuse', reason: 'ads_live_keys_missing' },
      { action: 'refuse', reason: 'live_sending_off' },
      { action: 'refuse', reason: 'ads_live_pilot' },
      { action: 'test', reason: null },
    ]);
  });
});
