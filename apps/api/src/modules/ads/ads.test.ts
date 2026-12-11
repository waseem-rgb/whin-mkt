// M13-01, M13-02 through the API: the seeded ad accounts (synced Google and Meta, LinkedIn failing),
// connecting through each platform's mock OAuth and the account picker (state once and only for
// its person, denied, the same account twice, another currency), sealed tokens never shown or
// audited, the first sync, mapping an ad campaign to a WHIN campaign (spend moves with it, ROI
// sees it), hand-entered spend not counted twice, synced spend read-only, sync errors (account and
// campaign) with the Inbox alert, the token check and reconnecting, the daily job; ad audiences
// (consent-checked hashes only, refresh, removal on withdrawal and erasure, look-alikes, removal
// with the account) and who may do what (Viewer, Agency, budget:view, another company).
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AGENCY, DESERT_OWNER, LOTUS_ID, LOTUS_MARKETER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { AdsAccountsService } from './ads-accounts.service.js';
import { AdsJob } from './ads-job.js';
import { addDays, sha256 } from './ads-rules.js';

const unique = () => Math.random().toString(36).slice(2, 8);
const DIWALI = 'ca400000-0000-4000-8000-100000000001';
const SEEDED = { google: 'ad510000-0000-4000-8000-110000000001', meta: 'ad510000-0000-4000-8000-110000000002', linkedin: 'ad510000-0000-4000-8000-110000000003', audience: 'ad510000-0000-4000-8000-120000000001' };
const DIWALI_ADS_LINE = '91a00000-0000-4000-8000-410000000002';
const DIWALI_WHATSAPP_LINE = '91a00000-0000-4000-8000-410000000001';
/** The month of the seeded "Meta Platforms (sample)" bill on the Diwali campaign (seed-analytics). */
const sampleMonth = async () =>
  asAdmin(async (client) => (await client.query<{ m: string }>(`SELECT to_char(entry_date, 'YYYY-MM') AS m FROM spend.entries WHERE tenant_id = $1 AND vendor = 'Meta Platforms (sample)'`, [LOTUS_ID])).rows[0]!.m);
const mobile = () => `+9198${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;

describe('Ad accounts, synced spend and ad audiences (M13-01, M13-02)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let marketer: request.Agent;
  let viewer: request.Agent;
  let agency: request.Agent;
  let desert: request.Agent;
  let brand: string;
  let lotusHome: string;
  const tag = unique();

  /** The mock OAuth dance as the browser does it; returns the callback's answer. */
  async function connect(agent: request.Agent, body: Record<string, unknown>, allow = true) {
    const start = (await agent.post('/v1/ads/accounts/connect').send(body).expect(200)).body;
    const url = new URL(start.authorizeUrl);
    const platform = url.pathname.split('/')[2]!;
    const state = url.searchParams.get('state')!;
    const consent = (await agent.get(`/v1/ads/mock/${platform}/consent`).query({ state }).expect(200)).body;
    const answer = (await agent.post(`/v1/ads/mock/${platform}/authorize`).send({ state, allow }).expect(200)).body;
    const back = new URL(answer.redirectUrl);
    const callback = await agent.post('/v1/ads/accounts/callback').send({ state: back.searchParams.get('state'), ...(back.searchParams.get('code') ? { code: back.searchParams.get('code') } : { error: back.searchParams.get('error') }) });
    return { start, consent, state, back, callback };
  }

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    agency = await signedIn(app, mailer, AGENCY);
    await agency.put('/v1/session/company').send({ companyId: LOTUS_ID }).expect(200);
    desert = await signedIn(app, mailer, DESERT_OWNER);
    brand = (await owner.post('/v1/brands').send({ name: `Lotus Ads ${tag}`, defaultLanguage: 'en' }).expect(201)).body.id;
    lotusHome = (await owner.get('/v1/brands').expect(200)).body.items.find((item: { name: string }) => item.name === 'Lotus Home').id;
  });

  afterAll(async () => {
    await asAdmin(async (client) => {
      await client.query(`UPDATE inbox.requests SET status = 'withdrawn' WHERE record_type = 'ad_account' AND status = 'awaiting_approval' AND record_label LIKE $1`, [`%${tag}%`]);
      await client.query(`UPDATE tenant.brands SET status = 'archived' WHERE id = $1`, [brand]);
    });
    await app.close();
  });

  // ------------------------------------------------------------------ M13-01

  it('the seeded accounts: Google and Meta synced, LinkedIn failing with its Inbox alert; no token anywhere', async () => {
    const list = (await owner.get('/v1/ads/accounts').expect(200)).body;
    const home = list.items.filter((item: { brand: { id: string } }) => item.brand.id === lotusHome);
    const by = (id: string) => home.find((item: { id: string }) => item.id === id);
    expect(by(SEEDED.google)).toMatchObject({ platform: 'google', state: 'connected', refreshes: true, sync: { status: 'ok', warnings: ['campaign_errors'] } });
    expect(by(SEEDED.meta)).toMatchObject({ platform: 'meta', refreshes: false, sync: { status: 'ok' } });
    expect(Number(by(SEEDED.meta).spend30)).toBeGreaterThan(0);
    expect(by(SEEDED.linkedin)).toMatchObject({ platform: 'linkedin', sync: { status: 'failed', error: 'billing_issue' }, campaigns: 0 });
    expect(list.canConnect).toBe(true);
    expect(JSON.stringify(list)).not.toMatch(/sealed|ya29|EAAB|AQX|accessToken|refreshToken/);
    const alert = await asAdmin(async (client) => (await client.query(`SELECT type, status FROM inbox.requests WHERE record_id = $1`, [SEEDED.linkedin])).rows);
    expect(alert).toEqual([{ type: 'ads.account', status: 'awaiting_approval' }]);
    // Viewer: reads, sees money (budget:view), cannot connect. Agency: Lotus Home only, no money.
    const seen = (await viewer.get('/v1/ads/accounts').expect(200)).body;
    expect(seen.canConnect).toBe(false);
    expect(seen.items.find((item: { id: string }) => item.id === SEEDED.meta).spend30).not.toBeNull();
    const theirs = (await agency.get('/v1/ads/accounts').expect(200)).body;
    expect(theirs.canSeeSpend).toBe(false);
    expect(theirs.items.every((item: { spend30: string | null; brand: { id: string } }) => item.spend30 === null && item.brand.id === lotusHome)).toBe(true);
    // Another company: 404.
    await desert.get(`/v1/ads/accounts/${SEEDED.meta}`).expect(404);
    await desert.post(`/v1/ads/campaigns/${SEEDED.meta}/mapping`).send({ campaignId: null }).expect(404);
  });

  it('the seeded spend is in the Diwali campaign’s spend entries, so ROI and budgets count it', async () => {
    const rows = await asAdmin(
      async (client) =>
        (
          await client.query<{ mapped: number; diwali: number; untagged: number; adsLine: number }>(
            `SELECT count(*) FILTER (WHERE e.campaign_id IS NOT NULL AND NOT e.removed)::int AS mapped, count(*) FILTER (WHERE e.campaign_id = $1 AND e.plan_id IS NOT NULL AND NOT e.removed)::int AS diwali,
                    count(*) FILTER (WHERE e.campaign_id IS NULL AND NOT e.removed)::int AS untagged, count(*) FILTER (WHERE e.slot_id = $3 AND NOT e.removed)::int AS "adsLine"
               FROM spend.entries e JOIN ads.campaigns c ON c.id = e.ads_campaign_id WHERE c.account_id = ANY($2::uuid[])`,
            [DIWALI, [SEEDED.google, SEEDED.meta], DIWALI_ADS_LINE],
          )
        ).rows[0]!,
    );
    // MF1 (WD-183): every Diwali day is on the campaign's ads budget line, not its WhatsApp line.
    // The sample "Meta Platforms" bill on the Diwali campaign holds back that month's Meta days only.
    const held = await asAdmin(
      async (client) =>
        (
          await client.query<{ n: number; other: number }>(
            `SELECT count(*)::int AS n, count(*) FILTER (WHERE c.account_id <> $2 OR to_char(d.day, 'YYYY-MM') <> $3)::int AS other
               FROM ads.campaign_days d JOIN ads.campaigns c ON c.id = d.ad_campaign_id
              WHERE c.account_id = ANY($1::uuid[]) AND c.campaign_id IS NOT NULL AND d.spend > 0
                AND NOT EXISTS (SELECT 1 FROM spend.entries e WHERE e.ads_campaign_id = d.ad_campaign_id AND e.ads_day = d.day AND NOT e.removed)`,
            [[SEEDED.google, SEEDED.meta], SEEDED.meta, await sampleMonth()],
          )
        ).rows[0]!,
    );
    expect(rows.mapped + held.n).toBe(42);
    expect(rows.adsLine).toBe(rows.mapped);
    expect(held.other).toBe(0);
    expect(rows.untagged).toBe(14);
    const campaigns = (await owner.get('/v1/ads/campaigns').query({ brandId: lotusHome }).expect(200)).body;
    const display = campaigns.items.find((item: { name: string; account: { id: string } }) => item.name === 'Display · Remarketing' && item.account.id === SEEDED.google);
    expect(display).toMatchObject({ error: 'report_not_ready', campaign: null });
    const reels = campaigns.items.find((item: { name: string }) => item.name === 'Reels · Lights and decor');
    expect(reels.campaign).toBeNull();
    expect(Number(reels.spend)).toBeGreaterThan(0);
    expect(reels.options.some((option: { id: string }) => option.id === DIWALI)).toBe(true);
    // Money hidden without budget:view; results stay.
    const agencyView = (await agency.get('/v1/ads/campaigns').expect(200)).body;
    expect(agencyView.items.every((item: { spend: string | null; costPerResult: string | null }) => item.spend === null && item.costPerResult === null)).toBe(true);
    expect(agencyView.items.some((item: { results: number }) => item.results > 0)).toBe(true);
    // CW6: Agency is not offered campaigns of every brand (it may not pick them); its own brand's are.
    const everyBrand = await asAdmin(async (client) => (await client.query<{ id: string }>(`SELECT id FROM campaigns.campaigns WHERE tenant_id = $1 AND brand_id IS NULL AND status <> 'archived'`, [LOTUS_ID])).rows.map((row) => row.id));
    expect(everyBrand.length).toBeGreaterThan(0);
    const offered = agencyView.items.flatMap((item: { options: { id: string }[] }) => item.options.map((option) => option.id));
    expect(offered).toContain(DIWALI);
    expect(offered.filter((id: string) => everyBrand.includes(id))).toEqual([]);
    const ownerOffered = (await owner.get('/v1/ads/campaigns').query({ brandId: lotusHome }).expect(200)).body.items.flatMap((item: { options: { id: string }[] }) => item.options.map((option) => option.id));
    expect(ownerOffered.some((id: string) => everyBrand.includes(id))).toBe(true);
    // Synced spend cannot be changed by hand.
    const entry = await asAdmin(async (client) => (await client.query<{ id: string }>(`SELECT id FROM spend.entries WHERE ads_campaign_id IS NOT NULL AND NOT removed AND tenant_id = $1 LIMIT 1`, [LOTUS_ID])).rows[0]!.id);
    expect((await owner.patch(`/v1/spend/entries/${entry}`).send({ amount: '1' }).expect(409)).body.error.code).toBe('spend_entry_synced');
    expect((await owner.post(`/v1/spend/entries/${entry}/remove`).send({}).expect(409)).body.error.code).toBe('spend_entry_synced');
  });

  it('mapping an ad campaign moves its spend; Viewer cannot map; a campaign of another brand is refused', async () => {
    const campaigns = (await marketer.get('/v1/ads/campaigns').query({ brandId: lotusHome }).expect(200)).body;
    const reels = campaigns.items.find((item: { name: string }) => item.name === 'Reels · Lights and decor');
    await viewer.put(`/v1/ads/campaigns/${reels.id}/mapping`).send({ campaignId: DIWALI }).expect(403);
    const mapped = (await marketer.put(`/v1/ads/campaigns/${reels.id}/mapping`).send({ campaignId: DIWALI }).expect(200)).body;
    expect(mapped.campaign).toMatchObject({ id: DIWALI });
    const moved = await asAdmin(
      async (client) =>
        (await client.query<{ n: number; held: number }>(`SELECT count(*) FILTER (WHERE NOT removed)::int AS n, count(*) FILTER (WHERE removed)::int AS held FROM spend.entries WHERE ads_campaign_id = $1 AND campaign_id = $2 AND slot_id = $3`, [reels.id, DIWALI, DIWALI_ADS_LINE]))
          .rows[0]!,
    );
    // On the Diwali ads line; the month of the sample Meta bill on the Diwali campaign is held back.
    expect(moved.n + moved.held).toBe(14);
    // Unmapped again: back to untagged spend (not on a campaign or budget line; months with
    // untagged Meta spend typed by hand stay left out).
    await marketer.put(`/v1/ads/campaigns/${reels.id}/mapping`).send({ campaignId: null }).expect(200);
    const back = await asAdmin(async (client) => (await client.query<{ n: number }>(`SELECT count(*)::int AS n FROM spend.entries WHERE ads_campaign_id = $1 AND campaign_id IS NULL AND plan_id IS NULL`, [reels.id])).rows[0]!.n);
    expect(back).toBe(14);
    const ramadan = 'ca400000-0000-4000-8000-200000000001';
    expect((await marketer.put(`/v1/ads/campaigns/${reels.id}/mapping`).send({ campaignId: ramadan }).expect(400)).body.error.fields[0].code).toBe('ads_campaign_other_brand');
    const audit = await asAdmin(async (client) => (await client.query(`SELECT action FROM audit.entries WHERE record_type = 'ad_campaign' AND record_id = $1`, [reels.id])).rows);
    expect(audit.length).toBeGreaterThanOrEqual(2);
  });

  it('spend typed by hand on the campaign\'s ads budget line is not counted twice (MF1); the account shows which entry left days out', async () => {
    const plan = await asAdmin(async (client) => (await client.query<{ plan_id: string }>('SELECT plan_id FROM campaigns.campaigns WHERE id = $1', [DIWALI])).rows[0]!.plan_id);
    // The seeded sample bill on the Diwali campaign is set aside here, so only this test's entry counts.
    await asAdmin((client) => client.query(`UPDATE spend.entries SET removed = true WHERE tenant_id = $1 AND vendor = 'Meta Platforms (sample)'`, [LOTUS_ID]));
    await owner.post(`/v1/ads/accounts/${SEEDED.meta}/sync`).expect(200);
    const day = await asAdmin(async (client) => (await client.query<{ day: string }>(`SELECT max(d.day)::text AS day FROM ads.campaign_days d JOIN ads.campaigns c ON c.id = d.ad_campaign_id WHERE c.account_id = $1`, [SEEDED.meta])).rows[0]!.day);
    const month = day.slice(0, 7);
    const count = async (removed: boolean) =>
      asAdmin(async (client) =>
        (await client.query<{ n: number }>(`SELECT count(*)::int AS n FROM spend.entries e JOIN ads.campaigns c ON c.id = e.ads_campaign_id WHERE c.account_id = $1 AND c.campaign_id = $2 AND to_char(e.ads_day, 'YYYY-MM') = $3 AND e.removed = $4`, [SEEDED.meta, DIWALI, month, removed])).rows[0]!.n,
      );
    const postedBefore = await count(false);
    expect(postedBefore).toBeGreaterThan(0);
    // The report's case: the bill on the Diwali **ads** line (the campaign itself is tied to its WhatsApp line).
    const manual = (
      await owner.post('/v1/spend/entries').send({ date: day, amount: '25000', vendor: 'Meta Platforms Ireland', channel: 'ads', status: 'actual', planId: plan, slotId: DIWALI_ADS_LINE, description: `Meta invoice ${tag}` }).expect(201)
    ).body;
    const synced = (await owner.post(`/v1/ads/accounts/${SEEDED.meta}/sync`).expect(200)).body;
    expect(synced.runs[0]).toMatchObject({ status: 'ok', trigger: 'manual' });
    expect(synced.runs[0].notPosted).toBe(postedBefore);
    expect(synced.sync.warnings).toContain('entered_by_hand');
    expect(await count(false)).toBe(0);
    expect(await count(true)).toBe(postedBefore);
    // CW5: the account says which hand entry left the days out.
    expect(synced.leftOutBy).toEqual([expect.objectContaining({ id: manual.id, vendor: 'Meta Platforms Ireland', amount: '25000', why: 'line', months: [month] })]);
    // Nothing synced sits on the WhatsApp line any more.
    const onWhatsApp = await asAdmin(async (client) => (await client.query<{ n: number }>(`SELECT count(*)::int AS n FROM spend.entries WHERE slot_id = $1 AND ads_campaign_id IS NOT NULL`, [DIWALI_WHATSAPP_LINE])).rows[0]!.n);
    expect(onWhatsApp).toBe(0);
    // The hand entry goes: the synced days come back at the next sync.
    await owner.post(`/v1/spend/entries/${manual.id}/remove`).send({}).expect(200);
    const again = (await owner.post(`/v1/ads/accounts/${SEEDED.meta}/sync`).expect(200)).body;
    expect(again.runs[0].notPosted).toBe(0);
    expect(again.leftOutBy).toEqual([]);
    expect(await count(false)).toBe(postedBefore);
    // An untagged "Meta" bill that names no account hides nothing (CW5); one naming the account does.
    const loose = (await owner.post('/v1/spend/entries').send({ date: day, amount: '900', vendor: 'Meta ads', channel: 'ads', status: 'actual', description: `Boosted post ${tag}` }).expect(201)).body;
    expect((await owner.post(`/v1/ads/accounts/${SEEDED.meta}/sync`).expect(200)).body.runs[0].notPosted).toBe(0);
    const account = (await owner.get(`/v1/ads/accounts/${SEEDED.meta}`).expect(200)).body;
    const named = (await owner.post('/v1/spend/entries').send({ date: day, amount: '900', vendor: 'Meta ads', channel: 'ads', status: 'actual', description: `Invoice for ${account.externalId} ${tag}` }).expect(201)).body;
    const byAccount = (await owner.post(`/v1/ads/accounts/${SEEDED.meta}/sync`).expect(200)).body;
    expect(byAccount.runs[0].notPosted).toBeGreaterThan(0);
    expect(byAccount.leftOutBy.map((entry: { id: string; why: string }) => [entry.id, entry.why])).toEqual([[named.id, 'account']]);
    for (const entry of [loose, named]) await owner.post(`/v1/spend/entries/${entry.id}/remove`).send({}).expect(200);
    await asAdmin((client) => client.query(`UPDATE spend.entries SET removed = false WHERE tenant_id = $1 AND vendor = 'Meta Platforms (sample)'`, [LOTUS_ID]));
    await owner.post(`/v1/ads/accounts/${SEEDED.meta}/sync`).expect(200);
  });

  it('connecting: consent page with the scopes, the account picker, state once and only for its person, denied, twice', async () => {
    await marketer.post('/v1/ads/accounts/connect').send({ brandId: brand, platform: 'google' }).expect(403);
    await viewer.post('/v1/ads/accounts/connect').send({ brandId: brand, platform: 'google' }).expect(403);
    await agency.post('/v1/ads/accounts/connect').send({ brandId: brand, platform: 'google' }).expect(403);
    await owner.post('/v1/ads/accounts/connect').send({ brandId: brand, platform: 'snapchat' }).expect(400);

    const first = await connect(owner, { brandId: brand, platform: 'google' });
    expect(first.start.authorizeUrl).toMatch(/^http:\/\/localhost:\d+\/ads-mock\/google\/authorize\?/);
    expect(first.consent.scopes).toEqual(['https://www.googleapis.com/auth/adwords']);
    expect(first.callback.status).toBe(200);
    const picker = first.callback.body.picker;
    // M20-08: the fourth is the YouTube (video campaigns) account.
    expect(picker.choices).toHaveLength(4);
    expect(picker.choices.map((choice: { otherCurrency: boolean }) => choice.otherCurrency)).toEqual([false, false, true, false]);
    expect(JSON.stringify(first.callback.body)).not.toMatch(/ya29|sealed|mockrefresh/);
    // The state works once.
    await owner.post('/v1/ads/accounts/callback').send({ state: first.state, code: first.back.searchParams.get('code') }).expect(400);
    // Someone else cannot use the picker.
    const manager = await signedIn(app, mailer, 'manager@lotusretail.test');
    await manager.get(`/v1/ads/grants/${picker.id}`).expect(404);
    await owner.post(`/v1/ads/grants/${picker.id}/accounts`).send({ externalIds: ['nope'] }).expect(400);
    const picked = (await owner.post(`/v1/ads/grants/${picker.id}/accounts`).send({ externalIds: [picker.choices[0].externalId, picker.choices[2].externalId] }).expect(200)).body.items;
    expect(picked).toHaveLength(2);
    const search = picked.find((item: { currency: string }) => item.currency === 'INR');
    const usd = picked.find((item: { currency: string }) => item.currency === 'USD');
    // The first sync ran at once: campaigns and spend in INR; the USD account posts no spend.
    expect(search).toMatchObject({ sync: { status: 'ok' }, campaigns: 3 });
    expect(usd.sync.warnings).toContain('currency_differs');
    const usdSpend = await asAdmin(async (client) => (await client.query<{ n: number }>(`SELECT count(*)::int AS n FROM spend.entries e JOIN ads.campaigns c ON c.id = e.ads_campaign_id WHERE c.account_id = $1`, [usd.id])).rows[0]!.n);
    expect(usdSpend).toBe(0);
    // The picker is used once.
    await owner.post(`/v1/ads/grants/${picker.id}/accounts`).send({ externalIds: [picker.choices[1].externalId] }).expect(404);
    // Tokens sealed; never in the audit log.
    await asAdmin(async (client) => {
      const row = (await client.query('SELECT access_token_sealed, refresh_token_sealed FROM ads.accounts WHERE id = $1', [search.id])).rows[0];
      expect(row.access_token_sealed).toMatch(/^v1\./);
      expect(row.refresh_token_sealed).toMatch(/^v1\./);
      const audit = (await client.query(`SELECT after::text AS after FROM audit.entries WHERE record_type = 'ad_account' AND record_id = $1`, [search.id])).rows;
      expect(audit.length).toBeGreaterThanOrEqual(2);
      for (const entry of audit) expect(entry.after).not.toMatch(/ya29|v1\.|mockrefresh/);
      expect((await client.query('SELECT count(*)::int AS n FROM ads.grants WHERE id = $1', [picker.id])).rows[0].n).toBe(0);
    });
    // The same account again: shown as connected, refused.
    const twice = await connect(owner, { brandId: brand, platform: 'google' });
    const again = twice.callback.body.picker;
    expect(again.choices[0].connected).toBe(true);
    expect((await owner.post(`/v1/ads/grants/${again.id}/accounts`).send({ externalIds: [again.choices[0].externalId] }).expect(409)).body.error.code).toBe('ads_account_exists');
    // Denied on the platform's screen.
    const denied = await connect(owner, { brandId: brand, platform: 'meta' }, false);
    expect(denied.callback.status).toBe(400);
    expect(denied.callback.body.error.code).toBe('ads_oauth_denied');
    // Another person cannot finish someone else's connection.
    const start = (await owner.post('/v1/ads/accounts/connect').send({ brandId: brand, platform: 'meta' }).expect(200)).body;
    const state = new URL(start.authorizeUrl).searchParams.get('state');
    expect((await manager.get('/v1/ads/mock/meta/consent').query({ state }).expect(400)).body.error.code).toBe('ads_oauth_state_invalid');
  });

  it('sync errors: a failing account tells the Inbox once and shows its error; a later good sync closes it', async () => {
    const linkedin = await connect(owner, { brandId: brand, platform: 'linkedin' });
    const picker = linkedin.callback.body.picker;
    const billing = picker.choices.find((choice: { name: string }) => choice.name.includes('old billing'));
    const [account] = (await owner.post(`/v1/ads/grants/${picker.id}/accounts`).send({ externalIds: [billing.externalId] }).expect(200)).body.items;
    expect(account.sync).toMatchObject({ status: 'failed', error: 'billing_issue' });
    await owner.post(`/v1/ads/accounts/${account.id}/sync`).expect(200);
    const alerts = await asAdmin(async (client) => (await client.query(`SELECT status, reasons::text FROM inbox.requests WHERE record_id = $1 AND type = 'ads.account'`, [account.id])).rows);
    expect(alerts).toHaveLength(1);
    expect(alerts[0].reasons).toContain('ads_sync_failed');
    const detail = (await viewer.get(`/v1/ads/accounts/${account.id}`).expect(200)).body;
    expect(detail.runs.slice(0, 2).map((run: { status: string; error: string }) => [run.status, run.error])).toEqual([['failed', 'billing_issue'], ['failed', 'billing_issue']]);
    await viewer.post(`/v1/ads/accounts/${account.id}/sync`).expect(403);
    // Pretend the billing problem was fixed (the account id no longer fails): the next sync closes the alert.
    await asAdmin((client) => client.query(`UPDATE ads.accounts SET external_id = replace(external_id, 'sponsoredAccount:9', 'sponsoredAccount:5') WHERE id = $1`, [account.id]));
    const fixed = (await owner.post(`/v1/ads/accounts/${account.id}/sync`).expect(200)).body;
    expect(fixed.sync).toMatchObject({ status: 'ok', error: null });
    expect((await asAdmin((client) => client.query(`SELECT status FROM inbox.requests WHERE record_id = $1 AND type = 'ads.account'`, [account.id]))).rows[0].status).toBe('withdrawn');
    // MF5 (WD-185): it never synced well before, so its first good sync reads the first-sync 30 days.
    expect(fixed.runs[0]).toMatchObject({ status: 'ok', from: addDays(fixed.runs[0].to, -29) });
    // An outage of 12 days: failed syncs do not move the last good day, and the next good one reads every missed day.
    const lastGood = addDays(fixed.runs[0].to, -12);
    const flip = (from: string, to: string) => asAdmin((client) => client.query(`UPDATE ads.accounts SET external_id = replace(external_id, $2, $3) WHERE id = $1`, [account.id, from, to]));
    await asAdmin((client) => client.query(`UPDATE ads.accounts SET last_good_day = $2::date WHERE id = $1`, [account.id, lastGood]));
    await flip('sponsoredAccount:5', 'sponsoredAccount:9');
    expect((await owner.post(`/v1/ads/accounts/${account.id}/sync`).expect(200)).body.sync.status).toBe('failed');
    expect((await asAdmin((client) => client.query(`SELECT last_good_day::text AS day FROM ads.accounts WHERE id = $1`, [account.id]))).rows[0].day).toBe(lastGood);
    await flip('sponsoredAccount:9', 'sponsoredAccount:5');
    const caughtUp = (await owner.post(`/v1/ads/accounts/${account.id}/sync`).expect(200)).body;
    expect(caughtUp.runs[0]).toMatchObject({ status: 'ok', from: addDays(lastGood, 1), to: fixed.runs[0].to });
  });

  it('token check: warns before a long token ends, marks it Needs reconnect when it ended; reconnecting brings it back', async () => {
    const meta = await connect(owner, { brandId: brand, platform: 'meta' });
    const picker = meta.callback.body.picker;
    const [account] = (await owner.post(`/v1/ads/grants/${picker.id}/accounts`).send({ externalIds: [picker.choices[0].externalId] }).expect(200)).body.items;
    expect(account.refreshes).toBe(false);
    const service = app.get(AdsAccountsService);
    const soon = await service.checkTokens(LOTUS_ID, new Date(Date.parse(account.tokenExpiresAt) - 3 * 86_400_000));
    expect(soon.warned).toBeGreaterThanOrEqual(1);
    expect((await owner.get(`/v1/ads/accounts/${account.id}`).expect(200)).body.state).toBe('connected');
    await service.checkTokens(LOTUS_ID, new Date(Date.parse(account.tokenExpiresAt) + 60_000));
    const ended = (await owner.get(`/v1/ads/accounts/${account.id}`).expect(200)).body;
    expect(ended).toMatchObject({ status: 'needs_reconnect', statusReason: 'token_expired' });
    await owner.post(`/v1/ads/accounts/${account.id}/sync`).expect(409);
    const reconnected = await connect(owner, { accountId: account.id });
    expect(reconnected.callback.status).toBe(200);
    expect(reconnected.callback.body.reconnected).toMatchObject({ id: account.id, status: 'connected' });
    const open = await asAdmin(async (client) => (await client.query(`SELECT count(*)::int AS n FROM inbox.requests WHERE record_id = $1 AND status = 'awaiting_approval'`, [account.id])).rows[0].n);
    expect(open).toBe(0);
    // The check above ran "in the future" for every Lotus account: put the seeded ones back.
    await asAdmin((client) => client.query(`UPDATE ads.accounts SET status = 'connected', status_reason = NULL WHERE id = ANY($1::uuid[])`, [[SEEDED.google, SEEDED.meta]]));
  });

  it('the daily job syncs each connected account once a day from 06:00 company time', async () => {
    await asAdmin((client) => client.query(`UPDATE ads.accounts SET last_sync_day = last_sync_day - 1 WHERE id = $1`, [SEEDED.google]));
    const job = app.get(AdsJob);
    // 05:00 in India: too early. 07:00: the sync runs; again the same day: nothing.
    const today = await asAdmin(async (client) => (await client.query<{ day: string }>(`SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date::text AS day`)).rows[0]!.day);
    const early = await job.runCompany(LOTUS_ID, new Date(`${today}T05:00:00+05:30`), { tokens: false });
    expect(early.synced).toBe(0);
    const later = await job.runCompany(LOTUS_ID, new Date(`${today}T07:00:00+05:30`), { tokens: false });
    expect(later.synced).toBeGreaterThanOrEqual(1);
    const again = await job.runCompany(LOTUS_ID, new Date(`${today}T08:00:00+05:30`), { tokens: false });
    expect(again.synced).toBe(0);
    // (Runs are listed by their time; the job's clock here may be earlier than the seed's run.)
    const runs = (await owner.get(`/v1/ads/accounts/${SEEDED.google}`).expect(200)).body.runs;
    expect(runs.filter((run: { trigger: string }) => run.trigger === 'daily')).toEqual([expect.objectContaining({ trigger: 'daily', status: 'ok' })]);
  });

  // ------------------------------------------------------------------ M13-02

  it('ad audiences: hashed, consent-checked upload; refresh; removal on withdrawal and erasure; look-alike; who may', async () => {
    // Three people: A (profiling + email + WhatsApp), B (email only, no profiling), C (profiling + email).
    const person = async (name: string, consents: Record<string, string>) => {
      const contact = (await owner.post('/v1/contacts').send({ firstName: name, lastName: tag, email: `${name.toLowerCase()}.${tag}@example.test`, phone: mobile() }).expect(201)).body;
      for (const [purpose, status] of Object.entries(consents)) await owner.post(`/v1/contacts/${contact.id}/consent`).send({ purpose, status }).expect(201);
      return contact as { id: string; email: string; phone: string };
    };
    const a = await person('Asha', { profiling: 'given', email: 'given', whatsapp: 'given' });
    const b = await person('Bina', { email: 'given' });
    const c = await person('Chetan', { profiling: 'given', email: 'given' });
    const list = (await marketer.post('/v1/lists').send({ name: `Ads list ${tag}` }).expect(201)).body;
    await marketer.post(`/v1/lists/${list.id}/members`).send({ contactIds: [a.id, b.id, c.id] }).expect(200);

    // Agency may not send people to an ad platform; Viewer reads only.
    expect((await agency.post('/v1/ads/audiences').send({ accountId: SEEDED.meta, segmentId: list.id, name: 'x' }).expect(403)).body.error.code).toBe('ads_audience_agency');
    await viewer.post('/v1/ads/audiences').send({ accountId: SEEDED.meta, segmentId: list.id, name: 'x' }).expect(403);
    const provider = app.get(AdsAccountsService).providers.meta;
    const callsBefore = provider.calls.length;
    const audience = (await marketer.post('/v1/ads/audiences').send({ accountId: SEEDED.meta, segmentId: list.id, name: `Ads list ${tag}` }).expect(201)).body;
    expect(audience).toMatchObject({ kind: 'customer_list', status: 'ready', members: 2, excludedNoConsent: 1, autoRefresh: true, account: { platform: 'meta' } });
    // Only hashes went to the platform: A's email and phone (Meta format), C's email.
    const sent = provider.calls.slice(callsBefore).filter((call) => call.call === 'add').flatMap((call) => call.hashes);
    const phoneDigits = a.phone.replace(/^\+/, '');
    expect(sent.sort()).toEqual([sha256(a.email), sha256(phoneDigits), sha256(c.email)].sort());
    expect(JSON.stringify(provider.calls)).not.toMatch(/example\.test|\+91/);
    // Hashes only here too, and never in the audit log.
    await asAdmin(async (client) => {
      const rows = (await client.query('SELECT email_hash, phone_hash FROM ads.audience_members WHERE audience_id = $1', [audience.id])).rows;
      expect(rows).toHaveLength(2);
      const audit = (await client.query(`SELECT after::text AS after FROM audit.entries WHERE record_type = 'ad_audience' AND record_id = $1`, [audience.id])).rows;
      for (const entry of audit) expect(entry.after).not.toMatch(/example\.test|[0-9a-f]{64}/);
    });
    const viewerSees = (await viewer.get(`/v1/ads/audiences/${audience.id}`).expect(200)).body;
    expect(viewerSees.canEdit).toBe(false);
    await desert.get(`/v1/ads/audiences/${audience.id}`).expect(404);

    // B gives profiling consent: the next refresh adds B.
    await owner.post(`/v1/contacts/${b.id}/consent`).send({ purpose: 'profiling', status: 'given' }).expect(201);
    const refreshed = (await marketer.post(`/v1/ads/audiences/${audience.id}/refresh`).expect(200)).body;
    expect(refreshed.result).toEqual({ added: 1, removed: 0, error: null });
    expect(refreshed.members).toBe(3);

    // A withdraws WhatsApp: only A's phone hash goes; C withdraws profiling: C goes. Within the minute job.
    await owner.post(`/v1/contacts/${a.id}/consent`).send({ purpose: 'whatsapp', status: 'withdrawn' }).expect(201);
    await owner.post(`/v1/contacts/${c.id}/consent`).send({ purpose: 'profiling', status: 'withdrawn' }).expect(201);
    const pending = (await marketer.get(`/v1/ads/audiences/${audience.id}`).expect(200)).body;
    expect(pending.members).toBe(3);
    const mark = provider.calls.length;
    const run = await app.get(AdsJob).runCompany(LOTUS_ID, new Date(), { tokens: false });
    expect(run.removed).toBeGreaterThanOrEqual(1);
    const removedHashes = provider.calls.slice(mark).filter((call) => call.call === 'remove').flatMap((call) => call.hashes);
    expect(removedHashes.sort()).toEqual([sha256(phoneDigits), sha256(c.email)].sort());
    await asAdmin(async (client) => {
      const rows = (await client.query('SELECT contact_id, email_hash, phone_hash, recheck FROM ads.audience_members WHERE audience_id = $1 ORDER BY contact_id', [audience.id])).rows;
      expect(rows.map((row) => row.contact_id).sort()).toEqual([a.id, b.id].sort());
      expect(rows.find((row) => row.contact_id === a.id)).toMatchObject({ email_hash: sha256(a.email), phone_hash: null, recheck: false });
    });

    // Erasure: B is erased → removed from the platform; the hashes go.
    await asAdmin((client) => client.query(`UPDATE contacts.contacts SET erased_at = now(), email = NULL, phone = NULL WHERE id = $1`, [b.id]));
    const mark2 = provider.calls.length;
    await app.get(AdsJob).runCompany(LOTUS_ID, new Date(), { tokens: false });
    expect(provider.calls.slice(mark2).filter((call) => call.call === 'remove').flatMap((call) => call.hashes)).toEqual([sha256(b.email)]);
    const after = (await marketer.get(`/v1/ads/audiences/${audience.id}`).expect(200)).body;
    expect(after.members).toBe(1);
    expect(after.log.map((entry: { kind: string; trigger: string }) => `${entry.kind}:${entry.trigger}`)).toEqual(expect.arrayContaining(['removal:erasure', 'removal:consent', 'refresh:person', 'create:person']));

    // Look-alike: too small here (mock minimum 5); the seeded one exists on Meta.
    expect((await marketer.post(`/v1/ads/audiences/${audience.id}/lookalike`).send({ country: 'IN', percent: 1 }).expect(409)).body.error.code).toBe('ads_lookalike_too_small');
    await marketer.post(`/v1/ads/audiences/${audience.id}/lookalike`).send({ country: 'IN', percent: 20 }).expect(400);
    const seeded = (await marketer.get('/v1/ads/audiences').expect(200)).body;
    const lookalike = seeded.items.find((item: { kind: string; source: { id: string } | null }) => item.kind === 'lookalike' && item.source?.id === SEEDED.audience);
    expect(lookalike).toMatchObject({ lookalike: { country: 'IN', percent: 1, kind: 'lookalike' }, platformSize: 4500000 });

    // Auto refresh off, then removed (on the platform too).
    expect((await marketer.put(`/v1/ads/audiences/${audience.id}`).send({ autoRefresh: false }).expect(200)).body.autoRefresh).toBe(false);
    const mark3 = provider.calls.length;
    await marketer.delete(`/v1/ads/audiences/${audience.id}`).expect(200);
    expect(provider.calls.slice(mark3).map((call) => call.call)).toEqual(['delete']);
    expect(await asAdmin(async (client) => (await client.query('SELECT count(*)::int AS n FROM ads.audience_members WHERE audience_id = $1', [audience.id])).rows[0].n)).toBe(0);
    await marketer.post(`/v1/ads/audiences/${audience.id}/refresh`).expect(409);
  });

  it('a look-alike from a big enough audience, and disconnecting an account removes its audiences on the platform', async () => {
    const meta = await connect(owner, { brandId: brand, platform: 'meta' });
    const picker = meta.callback.body.picker;
    const choice = picker.choices.find((one: { connected: boolean }) => !one.connected);
    const [account] = (await owner.post(`/v1/ads/grants/${picker.id}/accounts`).send({ externalIds: [choice.externalId] }).expect(200)).body.items;
    const people = [];
    for (let n = 0; n < 6; n += 1) {
      const contact = (await owner.post('/v1/contacts').send({ firstName: `Lal${n}`, lastName: tag, email: `lal${n}.${tag}@example.test`, brandIds: [brand] }).expect(201)).body;
      await owner.post(`/v1/contacts/${contact.id}/consent`).send({ purpose: 'profiling', status: 'given' }).expect(201);
      await owner.post(`/v1/contacts/${contact.id}/consent`).send({ purpose: 'email', status: 'given' }).expect(201);
      people.push(contact.id);
    }
    const list = (await owner.post('/v1/lists').send({ name: `Ads lal ${tag}`, brandId: brand }).expect(201)).body;
    await owner.post(`/v1/lists/${list.id}/members`).send({ contactIds: people }).expect(200);
    const audience = (await owner.post('/v1/ads/audiences').send({ accountId: account.id, segmentId: list.id, name: `Lal ${tag}` }).expect(201)).body;
    expect(audience.members).toBe(6);
    // A list of another brand is refused.
    const other = (await owner.post('/v1/lists').send({ name: `Other ${tag}`, brandId: lotusHome }).expect(201)).body;
    expect((await owner.post('/v1/ads/audiences').send({ accountId: account.id, segmentId: other.id, name: 'x' }).expect(400)).body.error.fields[0].code).toBe('ads_segment_other_brand');
    const lookalike = (await owner.post(`/v1/ads/audiences/${audience.id}/lookalike`).send({ country: 'IN', percent: 2 }).expect(201)).body;
    expect(lookalike).toMatchObject({ kind: 'lookalike', status: 'ready', lookalike: { country: 'IN', percent: 2 }, platformSize: 9_000_000 });
    const provider = app.get(AdsAccountsService).providers.meta;
    const mark = provider.calls.length;
    const gone = (await owner.post(`/v1/ads/accounts/${account.id}/disconnect`).expect(200)).body;
    expect(gone.status).toBe('disconnected');
    expect(provider.calls.slice(mark).map((call) => call.call)).toEqual(['delete', 'delete']);
    const statuses = await asAdmin(async (client) => (await client.query(`SELECT status FROM ads.audiences WHERE account_id = $1`, [account.id])).rows.map((row) => row.status));
    expect(statuses).toEqual(['removed', 'removed']);
    expect(await asAdmin(async (client) => (await client.query(`SELECT access_token_sealed FROM ads.accounts WHERE id = $1`, [account.id])).rows[0].access_token_sealed)).toBeNull();
  });
});
