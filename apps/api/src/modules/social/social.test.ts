// M12-01, M12-02 through the API: connecting accounts through each network's mock OAuth (our own
// consent page; state works once, for its person; denied; the same account twice; several accounts
// per brand), sealed tokens never shown or audited, the token check (refresh, warning before expiry,
// "Needs reconnect" and reconnecting), who may post (listed posters, Viewer, Agency brands, another
// company), the post scheduler (one text, versions per network with their rules and the brand rules,
// short links with UTM per network, approval in the Inbox — nobody approves their own — the
// calendar with the campaign, publishing, retries and the failure alert, editing an approved post,
// cancelling), and the best time. Works on a brand this file makes.
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AGENCY, DESERT_OWNER, LOTUS_ID, LOTUS_MANAGER, LOTUS_MARKETER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { SocialAccountsService } from './social-accounts.service.js';
import { RETRY_MINUTES, SocialPublisher } from './social-publisher.js';

const unique = () => Math.random().toString(36).slice(2, 8);
const DIWALI = 'ca400000-0000-4000-8000-100000000001';

describe('Social accounts and the post scheduler (M12-01, M12-02)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let manager: request.Agent;
  let marketer: request.Agent;
  let viewer: request.Agent;
  let agency: request.Agent;
  let desert: request.Agent;
  let brand: string;
  let lotusHome: string;
  const tag = unique();
  const accounts = {} as Record<"instagram" | "instagram2" | "facebook" | "x" | "linkedin" | "youtube", string>;

  /** The whole mock OAuth dance as the browser does it; returns the callback's answer. */
  async function connect(agent: request.Agent, body: Record<string, unknown>, choice = 0, allow = true) {
    const start = (await agent.post('/v1/social/accounts/connect').send(body).expect(200)).body;
    const url = new URL(start.authorizeUrl);
    const network = url.pathname.split('/')[2]!;
    const state = url.searchParams.get('state')!;
    const consent = (await agent.get(`/v1/social/mock/${network}/consent`).query({ state }).expect(200)).body;
    const answer = (await agent.post(`/v1/social/mock/${network}/authorize`).send({ state, account: choice, allow }).expect(200)).body;
    const back = new URL(answer.redirectUrl);
    const callback = await agent.post('/v1/social/accounts/callback').send({ state: back.searchParams.get('state'), ...(back.searchParams.get('code') ? { code: back.searchParams.get('code') } : { error: back.searchParams.get('error') }) });
    return { start, consent, state, back, callback };
  }

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    manager = await signedIn(app, mailer, LOTUS_MANAGER);
    marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    agency = await signedIn(app, mailer, AGENCY);
    await agency.put('/v1/session/company').send({ companyId: LOTUS_ID }).expect(200);
    desert = await signedIn(app, mailer, DESERT_OWNER);
    brand = (await owner.post('/v1/brands').send({ name: `Lotus Social ${tag}`, defaultLanguage: 'en' }).expect(201)).body.id;
    lotusHome = (await owner.get('/v1/brands').expect(200)).body.items.find((item: { name: string }) => item.name === 'Lotus Home').id;
  });

  afterAll(async () => {
    await asAdmin(async (client) => {
      await client.query(`UPDATE inbox.requests SET status = 'withdrawn' WHERE record_type IN ('social_post', 'social_account') AND status = 'awaiting_approval' AND (record_label LIKE $1 OR title LIKE $1)`, [`%${tag}%`]);
      // The brand this file made is archived so other files' brand lists stay as seeded.
      await client.query(`UPDATE tenant.brands SET status = 'archived' WHERE id = $1`, [brand]);
    });
    await app.close();
  });

  // ------------------------------------------------------------------ M12-01

  it('the seeded accounts: several per brand, Expiring soon and Needs reconnect, Instagram for listed people only', async () => {
    const list = (await owner.get('/v1/social/accounts').expect(200)).body;
    const home = list.items.filter((item: { brand: { id: string } }) => item.brand.id === lotusHome);
    expect(home.map((item: { network: string }) => item.network).sort()).toEqual(['facebook', 'instagram', 'linkedin', 'x']);
    const by = (network: string) => home.find((item: { network: string }) => item.network === network);
    expect(by('facebook').state).toBe('expiring');
    expect(by('linkedin')).toMatchObject({ status: 'needs_reconnect', state: 'needs_reconnect', statusReason: 'token_expired' });
    expect(by('x')).toMatchObject({ state: 'connected', refreshes: true });
    expect(by('instagram').postAccess).toBe('listed');
    expect(by('instagram').posters.map((person: { name: string }) => person.name).sort()).toEqual(['Arjun Mehta', 'Kavya Nair']);
    // The owner may connect, but is not listed for Instagram: they may not post there.
    expect(by('instagram').canPost).toBe(false);
    expect(list.canConnect).toBe(true);
    expect(JSON.stringify(list)).not.toMatch(/sealed|IGQV|EAAG|accessToken|refreshToken/);
    // Marketers read, and may post to Instagram (listed).
    const mine = (await marketer.get('/v1/social/accounts').expect(200)).body;
    expect(mine.canConnect).toBe(false);
    expect(mine.items.find((item: { id: string }) => item.id === by('instagram').id).canPost).toBe(true);
    // The seeded accounts are the mock network's own first sample accounts, so Reconnect accepts them.
    const providers = app.get(SocialAccountsService).providers;
    const external = await asAdmin(async (client) => (await client.query<{ network: 'facebook' | 'instagram' | 'linkedin' | 'x'; external_id: string }>('SELECT network, external_id FROM social.accounts WHERE brand_id = $1 AND sample', [lotusHome])).rows);
    for (const row of external) expect(row.external_id).toBe(providers[row.network].sampleAccounts('Lotus Home')[0]!.externalId);
  });

  it('connecting: our own consent page with the scopes; state once and only for its person; denied; the same account twice; a second account', async () => {
    await marketer.post('/v1/social/accounts/connect').send({ brandId: brand, network: 'instagram' }).expect(403);
    await viewer.post('/v1/social/accounts/connect').send({ brandId: brand, network: 'instagram' }).expect(403);
    await owner.post('/v1/social/accounts/connect').send({ brandId: brand, network: 'myspace' }).expect(400);
    // Agency: never a brand they do not work on (and they may not connect at all).
    await agency.post('/v1/social/accounts/connect').send({ brandId: brand, network: 'instagram' }).expect(403);

    const first = await connect(owner, { brandId: brand, network: 'instagram' });
    expect(first.start.authorizeUrl).toMatch(/^http:\/\/localhost:\d+\/social-mock\/instagram\/authorize\?/);
    expect(first.consent.scopes).toEqual(['instagram_basic', 'instagram_content_publish', 'pages_show_list']);
    expect(first.consent.accounts).toHaveLength(2);
    expect(first.callback.status).toBe(200);
    const account = first.callback.body;
    expect(account).toMatchObject({ network: 'instagram', status: 'connected', state: 'connected', brand: { id: brand }, mode: 'mock', postAccess: 'all', refreshes: false });
    expect(JSON.stringify(account)).not.toMatch(/IGQV|sealed|mockrefresh/);
    accounts.instagram = account.id;
    // The state works once.
    await owner.post('/v1/social/accounts/callback').send({ state: first.state, code: first.back.searchParams.get('code') }).expect(400);
    // Tokens are sealed at rest; the audit log never holds them.
    await asAdmin(async (client) => {
      const row = (await client.query('SELECT access_token_sealed, refresh_token_sealed FROM social.accounts WHERE id = $1', [account.id])).rows[0];
      expect(row.access_token_sealed).toMatch(/^v1\./);
      expect(row.access_token_sealed).not.toContain('IGQV');
      const audit = (await client.query(`SELECT action, after::text AS after FROM audit.entries WHERE record_type = 'social_account' AND record_id = $1`, [account.id])).rows;
      expect(audit.map((entry) => entry.action)).toEqual(['create']);
      expect(audit[0].after).not.toMatch(/IGQV|v1\./);
    });

    // The same account again: refused. The other account of the consent page: a second Instagram account of the brand.
    const twice = await connect(owner, { brandId: brand, network: 'instagram' });
    expect(twice.callback.body.error.code).toBe('social_account_exists');
    accounts.instagram2 = (await connect(owner, { brandId: brand, network: 'instagram' }, 1)).callback.body.id;
    // Denied on the network's screen: nothing connected.
    const denied = await connect(owner, { brandId: brand, network: 'facebook' }, 0, false);
    expect(denied.callback.status).toBe(400);
    expect(denied.callback.body.error.code).toBe('social_oauth_denied');
    // Another person cannot finish someone else's connection.
    const start = (await owner.post('/v1/social/accounts/connect').send({ brandId: brand, network: 'x' }).expect(200)).body;
    const state = new URL(start.authorizeUrl).searchParams.get('state');
    expect((await manager.get('/v1/social/mock/x/consent').query({ state }).expect(400)).body.error.code).toBe('social_oauth_state_invalid');

    for (const network of ['facebook', 'x', 'linkedin', 'youtube']) {
      const done = await connect(owner, { brandId: brand, network });
      expect(done.callback.status).toBe(200);
      accounts[network as 'facebook'] = done.callback.body.id;
    }
    const list = (await owner.get('/v1/social/accounts').expect(200)).body.items.filter((item: { brand: { id: string } }) => item.brand.id === brand);
    expect(list).toHaveLength(6);
    // Agency users do not see a brand they do not work on; another company never.
    expect((await agency.get('/v1/social/accounts').expect(200)).body.items.some((item: { brand: { id: string } }) => item.brand.id === brand)).toBe(false);
    await agency.get(`/v1/social/accounts/${accounts.instagram}`).expect(404);
    await desert.get(`/v1/social/accounts/${accounts.instagram}`).expect(404);
  });

  it('who may post: only the listed people; Viewers never; the list only from people who may post on the brand', async () => {
    const viewerId = (await viewer.get('/v1/session').expect(200)).body.user.id;
    const managerId = (await manager.get('/v1/session').expect(200)).body.user.id;
    await marketer.put(`/v1/social/accounts/${accounts.instagram}/access`).send({ postAccess: 'listed', posterIds: [managerId] }).expect(403);
    expect((await owner.put(`/v1/social/accounts/${accounts.instagram}/access`).send({ postAccess: 'listed', posterIds: [viewerId] }).expect(400)).body.error.fields[0].code).toBe('social_posters_invalid');
    const changed = (await owner.put(`/v1/social/accounts/${accounts.instagram}/access`).send({ postAccess: 'listed', posterIds: [managerId] }).expect(200)).body;
    expect(changed.posters.map((person: { name: string }) => person.name)).toEqual(['Kavya Nair']);
    expect(changed.people.map((person: { name: string }) => person.name)).not.toContain('Rohan Gupta');
    const post = { brandId: brand, name: `Access ${tag}`, text: 'Hello', assetIds: [], targets: [{ accountId: accounts.instagram }] };
    expect((await marketer.post('/v1/social/posts').send(post).expect(400)).body.error.fields).toEqual([expect.objectContaining({ field: 'targets.0.accountId', code: 'social_account_no_access' })]);
    await viewer.post('/v1/social/posts').send(post).expect(403);
    const made = (await manager.post('/v1/social/posts').send(post).expect(201)).body;
    expect(made.can.edit).toBe(true);
    expect((await marketer.get(`/v1/social/posts/${made.id}`).expect(200)).body.can.edit).toBe(false);
    await marketer.put(`/v1/social/posts/${made.id}`).send({ ...post, text: 'Changed' }).expect(403);
    await owner.put(`/v1/social/accounts/${accounts.instagram}/access`).send({ postAccess: 'all' }).expect(200);
    await manager.delete(`/v1/social/posts/${made.id}`).expect(200);
  });

  it('the token check: short tokens refresh; 7 days before the end the Inbox is told; at the end "Needs reconnect"; reconnecting closes the alerts', async () => {
    const service = app.get(SocialAccountsService);
    const now = new Date();
    await asAdmin((client) => client.query(`UPDATE social.accounts SET token_expires_at = $2 WHERE id = $1`, [accounts.x, new Date(now.getTime() + 5 * 60_000)]));
    await asAdmin((client) => client.query(`UPDATE social.accounts SET token_expires_at = $2 WHERE id = $1`, [accounts.facebook, new Date(now.getTime() + 3 * 86_400_000)]));
    expect(await service.checkTokens(LOTUS_ID, now, [accounts.x, accounts.facebook])).toEqual({ refreshed: 1, warned: 1, expired: 0 });
    // Again: nothing new (one warning per account).
    expect(await service.checkTokens(LOTUS_ID, now, [accounts.x, accounts.facebook])).toEqual({ refreshed: 0, warned: 0, expired: 0 });
    const x = (await owner.get(`/v1/social/accounts/${accounts.x}`).expect(200)).body;
    expect(new Date(x.tokenExpiresAt).getTime()).toBeGreaterThan(now.getTime() + 60 * 60_000);
    const facebook = (await owner.get(`/v1/social/accounts/${accounts.facebook}`).expect(200)).body;
    expect(facebook.state).toBe('expiring');
    const warning = (await owner.get('/v1/inbox').query({ view: 'all' }).expect(200)).body.items.find((item: { type: string; record: { id: string } }) => item.type === 'social.token' && item.record.id === accounts.facebook);
    expect(warning).toBeTruthy();
    const detail = (await owner.get(`/v1/inbox/${warning.id}`).expect(200)).body;
    expect(JSON.stringify(detail.reasons)).toMatch(/ends on/);

    // The end passes: Needs reconnect, the warning replaced by the reconnect alert.
    expect(await service.checkTokens(LOTUS_ID, new Date(now.getTime() + 4 * 86_400_000), [accounts.facebook])).toEqual({ refreshed: 0, warned: 0, expired: 1 });
    const expired = (await owner.get(`/v1/social/accounts/${accounts.facebook}`).expect(200)).body;
    expect(expired).toMatchObject({ status: 'needs_reconnect', state: 'needs_reconnect', statusReason: 'token_expired' });
    expect((await owner.get(`/v1/inbox/${warning.id}`).expect(200)).body.status).toBe('withdrawn');

    // Reconnecting with another account is refused; with the same one it is Connected again and the alert closes.
    const other = await connect(owner, { accountId: accounts.facebook }, 1);
    expect(other.callback.body.error.code).toBe('social_reconnect_other_account');
    const again = await connect(owner, { accountId: accounts.facebook }, 0);
    expect(again.callback.status).toBe(200);
    expect(again.callback.body).toMatchObject({ status: 'connected', state: 'connected', id: accounts.facebook });
    await asAdmin(async (client) => {
      const open = (await client.query(`SELECT count(*)::int AS n FROM inbox.requests WHERE type = 'social.token' AND record_id = $1 AND status = 'awaiting_approval'`, [accounts.facebook])).rows[0];
      expect(open.n).toBe(0);
    });
  });

  // ------------------------------------------------------------------ M12-02

  it('compose once, adjust per network: network rules, brand rules and media from the library', async () => {
    const long = `Diwali at Lotus: lights, lamps and cushions for every room. ${'Shop the full festive range today. '.repeat(8)}`;
    const body = {
      brandId: brand,
      campaignId: null,
      name: `Rules ${tag}`,
      text: long,
      linkUrl: 'https://www.lotus-social.example/diwali',
      otherDomainOk: true,
      assetIds: [],
      scheduledAt: new Date(Date.now() + 86_400_000).toISOString(),
      targets: [{ accountId: accounts.x }, { accountId: accounts.facebook }, { accountId: accounts.youtube }],
    };
    const post = (await marketer.post('/v1/social/posts').send(body).expect(201)).body;
    const target = (network: string, p = post) => p.targets.find((item: { network: string }) => item.network === network);
    expect(target('x').checks.map((check: { code: string }) => check.code)).toEqual(['social_text_too_long']);
    expect(target('x').maxLength).toBe(280);
    expect(target('x').finalText).toMatch(/\nhttp:\/\/localhost:\d+\/l\/xxxxxxx$/);
    expect(target('facebook').checks).toEqual([]);
    expect(target('youtube').checks.map((check: { code: string }) => check.code)).toEqual(['social_title_required', 'social_video_required']);
    const refused = (await marketer.post(`/v1/social/posts/${post.id}/submit`).send({}).expect(400)).body;
    expect(refused.error.code).toBe('social_post_checks_failed');

    // Adjusted per network; a brand rule (an absolute claim) blocks too.
    const fixed = (
      await marketer
        .put(`/v1/social/posts/${post.id}`)
        .send({ ...body, targets: [{ accountId: accounts.x, text: 'Diwali lights, lamps and cushions. Guaranteed lowest prices! {link}' }, { accountId: accounts.facebook }] })
        .expect(200)
    ).body;
    expect(fixed.targets).toHaveLength(2);
    const claim = target('x', fixed).checks.find((check: { source: string }) => check.source === 'brand');
    expect(claim).toMatchObject({ code: 'social_content_blocked', severity: 'block', params: { check: 'unsupported_claim' } });
    expect((await marketer.post(`/v1/social/posts/${post.id}/submit`).send({}).expect(400)).body.error.fields).toEqual([expect.objectContaining({ field: 'targets.1.brand', code: 'social_content_blocked' })]);
    // Media: a PDF or another brand's asset is refused.
    const pdf = 'a55e0000-0000-4000-8000-100000000008';
    expect((await marketer.put(`/v1/social/posts/${post.id}`).send({ ...body, assetIds: [pdf] }).expect(400)).body.error.fields).toEqual([{ field: 'assetIds', code: 'invalid_choice', message: expect.any(String) }]);
    await marketer.delete(`/v1/social/posts/${post.id}`).expect(200);
    await marketer.get(`/v1/social/posts/${post.id}`).expect(404);
  });

  it('approval before publish: short links per network, the Inbox (not one’s own), the calendar with the campaign, publishing', async () => {
    // A campaign of this brand (Draft is enough to link a post).
    const campaign = (await owner.post('/v1/campaigns').send({ name: `Social camp ${tag}`, objective: 'sales', brandId: brand, segmentIds: [], channels: ['social'], message: 'Brief', startsOn: '2027-01-04', endsOn: '2027-01-24', budget: '5000' })).body;
    const when = new Date(Date.now() + 2 * 86_400_000);
    when.setUTCSeconds(0, 0);
    const body = {
      brandId: brand,
      campaignId: campaign.id ?? null,
      name: `Launch ${tag}`,
      text: 'New cushions for the new year {link}',
      linkUrl: 'https://www.lotus-social.example/new',
      otherDomainOk: true,
      assetIds: [],
      scheduledAt: when.toISOString(),
      targets: [{ accountId: accounts.x }, { accountId: accounts.facebook }, { accountId: accounts.linkedin }],
    };
    const post = (await manager.post('/v1/social/posts').send(body).expect(201)).body;
    // Nobody approves their own: the manager submits, the manager cannot approve.
    const submitted = (await manager.post(`/v1/social/posts/${post.id}/submit`).send({}).expect(200)).body;
    expect(submitted.status).toBe('awaiting_approval');
    expect(submitted.approval.inboxRequestId).toBeTruthy();
    const links = submitted.targets.map((target: { shortUrl: string }) => target.shortUrl);
    expect(new Set(links).size).toBe(3);
    expect(submitted.targets.find((target: { network: string }) => target.network === 'x').finalText).toMatch(/^New cushions for the new year http:\/\/localhost:\d+\/l\/[A-Za-z0-9]{7}$/);
    await asAdmin(async (client) => {
      const rows = (await client.query(`SELECT l.utm->>'utm_source' AS source, l.utm->>'utm_medium' AS medium FROM social.post_targets t JOIN tracking.links l ON l.id = t.link_id WHERE t.post_id = $1 ORDER BY t.network`, [post.id])).rows;
      // X is not in the default UTM sources: "social".
      expect(rows).toEqual([{ source: 'facebook', medium: 'social' }, { source: 'linkedin', medium: 'social' }, { source: 'social', medium: 'social' }]);
    });
    await manager.put(`/v1/social/posts/${post.id}`).send(body).expect(409);
    expect((await manager.post(`/v1/inbox/${submitted.approval.inboxRequestId}/approve`).send({}).expect(403)).body.error.code).toMatch(/own/);
    await marketer.post(`/v1/inbox/${submitted.approval.inboxRequestId}/approve`).send({}).expect(403);
    await owner.post(`/v1/inbox/${submitted.approval.inboxRequestId}/approve`).send({}).expect(200);
    const approved = (await manager.get(`/v1/social/posts/${post.id}`).expect(200)).body;
    expect(approved).toMatchObject({ status: 'scheduled', approval: { decidedBy: 'Priya Sharma' } });

    // The marketing calendar shows it with its campaign; the channel filter keeps it for social only.
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(when);
    const calendar = (await viewer.get('/v1/calendar').query({ from: day, to: day }).expect(200)).body;
    const entry = calendar.posts.find((item: { id: string }) => item.id === post.id);
    expect(entry).toMatchObject({ name: `Launch ${tag}`, status: 'scheduled', brandId: brand, networks: ['facebook', 'linkedin', 'x'] });
    if (campaign.id) expect(entry.campaign).toEqual({ id: campaign.id, name: `Social camp ${tag}` });
    expect((await viewer.get('/v1/calendar').query({ from: day, to: day, channel: 'email' }).expect(200)).body.posts).toEqual([]);

    // Publishing at its time: two networks publish; LinkedIn's access has ended → Failed at once, account Needs reconnect, Inbox alert.
    await asAdmin((client) => client.query(`UPDATE social.accounts SET token_expires_at = now() - interval '1 minute' WHERE id = $1`, [accounts.linkedin]));
    const publisher = app.get(SocialPublisher);
    expect(await publisher.runCompany(LOTUS_ID, { now: new Date(when.getTime() - 60_000), only: [post.id] })).toBe(0);
    expect(await publisher.runCompany(LOTUS_ID, { now: new Date(when.getTime() + 1000), only: [post.id] })).toBe(2);
    const done = (await manager.get(`/v1/social/posts/${post.id}`).expect(200)).body;
    expect(done.status).toBe('failed');
    expect(done.targets.map((target: { network: string; status: string; lastError: string | null }) => `${target.network}:${target.status}:${target.lastError ?? ''}`)).toEqual(['facebook:published:', 'linkedin:failed:token_expired', 'x:published:']);
    expect(done.targets.find((target: { network: string }) => target.network === 'x').externalUrl).toMatch(/^https:\/\/x\.mock\.example\//);
    expect((await owner.get(`/v1/social/accounts/${accounts.linkedin}`).expect(200)).body.status).toBe('needs_reconnect');
    await asAdmin(async (client) => {
      const alerts = (await client.query(`SELECT type FROM inbox.requests WHERE record_id IN ($1, $2) AND status = 'awaiting_approval' ORDER BY type`, [post.id, accounts.linkedin])).rows;
      expect(alerts.map((row) => row.type)).toEqual(['social.publish-failed', 'social.token']);
      const actions = (await client.query(`SELECT action FROM audit.entries WHERE record_type = 'social_post' AND record_id = $1 ORDER BY occurred_at`, [post.id])).rows.map((row) => row.action);
      expect(actions).toEqual(expect.arrayContaining(['create', 'submit', 'approve', 'publish']));
    });
    // Reconnect, then Try again: published, the post is Published.
    await connect(owner, { accountId: accounts.linkedin });
    const retried = (await manager.post(`/v1/social/posts/${post.id}/retry`).send({}).expect(200)).body;
    expect(retried.status).toBe('scheduled');
    expect(await publisher.runCompany(LOTUS_ID, { now: new Date(when.getTime() + 5000), only: [post.id] })).toBe(1);
    expect((await manager.get(`/v1/social/posts/${post.id}`).expect(200)).body.status).toBe('published');
  });

  it('a temporary failure is tried again after 1, 5 and 15 minutes, then Failed with an Inbox alert; Agency and other companies never see it', async () => {
    const when = new Date(Date.now() + 3 * 86_400_000);
    const post = (await marketer.post('/v1/social/posts').send({ brandId: brand, name: `Flaky ${tag}`, text: 'Weekend sale #mockfail', assetIds: [], scheduledAt: when.toISOString(), targets: [{ accountId: accounts.facebook }] }).expect(201)).body;
    const submitted = (await marketer.post(`/v1/social/posts/${post.id}/submit`).send({}).expect(200)).body;
    await manager.post(`/v1/inbox/${submitted.approval.inboxRequestId}/approve`).send({}).expect(200);
    const publisher = app.get(SocialPublisher);
    let at = when.getTime() + 1000;
    expect(await publisher.runCompany(LOTUS_ID, { now: new Date(at), only: [post.id] })).toBe(0);
    for (const minutes of RETRY_MINUTES) {
      const waiting = (await marketer.get(`/v1/social/posts/${post.id}`).expect(200)).body;
      expect(waiting.status).toBe('publishing');
      expect(waiting.targets[0]).toMatchObject({ status: 'pending', lastError: 'temporary' });
      // Not before its time.
      expect(await publisher.runCompany(LOTUS_ID, { now: new Date(at + minutes * 60_000 - 5000), only: [post.id] })).toBe(0);
      at += minutes * 60_000;
      await publisher.runCompany(LOTUS_ID, { now: new Date(at), only: [post.id] });
    }
    const failed = (await marketer.get(`/v1/social/posts/${post.id}`).expect(200)).body;
    expect(failed.status).toBe('failed');
    expect(failed.targets[0]).toMatchObject({ status: 'failed', attempts: 4, lastError: 'temporary' });
    expect(failed.can.retry).toBe(true);
    const alert = (await owner.get('/v1/inbox').query({ view: 'all' }).expect(200)).body.items.find((item: { type: string; record: { id: string } }) => item.type === 'social.publish-failed' && item.record.id === post.id);
    expect(alert).toBeTruthy();
    await owner.post(`/v1/inbox/${alert.id}/approve`).send({}).expect(200);
    await agency.get(`/v1/social/posts/${post.id}`).expect(404);
    await desert.get(`/v1/social/posts/${post.id}`).expect(404);
    expect((await desert.get('/v1/social/posts').expect(200)).body.items.every((item: { brand: { name: string } }) => item.brand.name === 'Desert Bloom')).toBe(true);
    await marketer.delete(`/v1/social/posts/${post.id}`).expect(200);
  });

  it('changing an approved post sends it back to Draft; cancelling; rejecting needs a reason', async () => {
    const body = { brandId: brand, name: `Change ${tag}`, text: 'Original text', assetIds: [], scheduledAt: new Date(Date.now() + 5 * 86_400_000).toISOString(), targets: [{ accountId: accounts.x }] };
    const post = (await marketer.post('/v1/social/posts').send(body).expect(201)).body;
    let request = (await marketer.post(`/v1/social/posts/${post.id}/submit`).send({}).expect(200)).body.approval.inboxRequestId;
    expect((await manager.post(`/v1/inbox/${request}/reject`).send({}).expect(400)).body.error.code).toBe('validation_failed');
    await manager.post(`/v1/inbox/${request}/reject`).send({ comment: 'Add the store name' }).expect(200);
    const rejected = (await marketer.get(`/v1/social/posts/${post.id}`).expect(200)).body;
    expect(rejected).toMatchObject({ status: 'rejected', approval: { reason: 'Add the store name' } });
    request = (await marketer.post(`/v1/social/posts/${post.id}/submit`).send({}).expect(200)).body.approval.inboxRequestId;
    await manager.post(`/v1/inbox/${request}/approve`).send({}).expect(200);
    const edited = (await marketer.put(`/v1/social/posts/${post.id}`).send({ ...body, text: 'Changed text' }).expect(200)).body;
    expect(edited).toMatchObject({ status: 'draft', version: 2 });
    request = (await marketer.post(`/v1/social/posts/${post.id}/submit`).send({}).expect(200)).body.approval.inboxRequestId;
    const detail = (await manager.get(`/v1/inbox/${request}`).expect(200)).body;
    expect(JSON.stringify(detail.reasons)).toMatch(/version 2/);
    const cancelled = (await marketer.post(`/v1/social/posts/${post.id}/cancel`).send({}).expect(200)).body;
    expect(cancelled.status).toBe('cancelled');
    expect((await manager.get(`/v1/inbox/${request}`).expect(200)).body.status).toBe('withdrawn');
    // A time in the past is refused.
    const past = (await marketer.post('/v1/social/posts').send({ ...body, name: `Past ${tag}`, scheduledAt: new Date(Date.now() - 60_000).toISOString() }).expect(201)).body;
    expect((await marketer.post(`/v1/social/posts/${past.id}/submit`).send({}).expect(400)).body.error.fields).toEqual([expect.objectContaining({ field: 'scheduledAt', code: 'social_time_past' })]);
  });

  it('fix round (M12 system test MF1, CW4): a version that is live is never posted again; the post cannot be changed or deleted', async () => {
    const when = new Date(Date.now() + 6 * 86_400_000);
    const body = { brandId: brand, name: `Partly ${tag}`, text: 'Store hours this week', assetIds: [], scheduledAt: when.toISOString(), targets: [{ accountId: accounts.facebook }, { accountId: accounts.x }] };
    const post = (await marketer.post('/v1/social/posts').send(body).expect(201)).body;
    const request = (await marketer.post(`/v1/social/posts/${post.id}/submit`).send({}).expect(200)).body.approval.inboxRequestId;
    await manager.post(`/v1/inbox/${request}/approve`).send({}).expect(200);
    // X is refused by the network; Facebook goes out.
    await asAdmin((client) => client.query(`UPDATE social.post_targets SET status = 'failed', last_error = 'rejected' WHERE post_id = $1 AND network = 'x'`, [post.id]));
    const publisher = app.get(SocialPublisher);
    expect(await publisher.runCompany(LOTUS_ID, { now: new Date(when.getTime() + 1000), only: [post.id] })).toBe(1);
    const failed = (await marketer.get(`/v1/social/posts/${post.id}`).expect(200)).body;
    expect(failed.status).toBe('failed');
    const live = failed.targets.find((target: { network: string }) => target.network === 'facebook');
    expect(live.status).toBe('published');
    // CW4: deleting would hide a post that is live: refused.
    expect(failed.can.remove).toBe(false);
    expect((await marketer.delete(`/v1/social/posts/${post.id}`).expect(409)).body.error.code).toBe('social_post_partly_published');
    // Try again: only X waits; changing the post is refused (MF1).
    const retried = (await marketer.post(`/v1/social/posts/${post.id}/retry`).send({}).expect(200)).body;
    expect(retried.status).toBe('scheduled');
    expect(retried.can.edit).toBe(false);
    expect((await marketer.put(`/v1/social/posts/${post.id}`).send({ ...body, scheduledAt: new Date(when.getTime() + 3_600_000).toISOString() }).expect(409)).body.error.code).toBe('social_post_partly_published');
    expect(retried.targets.find((target: { network: string }) => target.network === 'facebook').status).toBe('published');
    expect(await publisher.runCompany(LOTUS_ID, { now: new Date(when.getTime() + 5000), only: [post.id] })).toBe(1);
    const done = (await marketer.get(`/v1/social/posts/${post.id}`).expect(200)).body;
    expect(done.status).toBe('published');
    expect(done.targets.find((target: { network: string }) => target.network === 'facebook').externalUrl).toBe(live.externalUrl);
    const publishes = await asAdmin(async (client) => (await client.query(`SELECT count(*)::int AS n FROM audit.entries WHERE record_type = 'social_post' AND record_id = $1 AND action = 'publish' AND after->>'network' = 'facebook'`, [post.id])).rows[0].n);
    expect(publishes).toBe(1);
  });

  it('fix round (M12 system test MF2): the sender’s right to post is checked again when the post goes out', async () => {
    const managerId = (await manager.get('/v1/session').expect(200)).body.user.id;
    const when = new Date(Date.now() + 7 * 86_400_000);
    const post = (await marketer.post('/v1/social/posts').send({ brandId: brand, name: `Rights ${tag}`, text: 'New lamps', assetIds: [], scheduledAt: when.toISOString(), targets: [{ accountId: accounts.x }] }).expect(201)).body;
    const request = (await marketer.post(`/v1/social/posts/${post.id}/submit`).send({}).expect(200)).body.approval.inboxRequestId;
    await manager.post(`/v1/inbox/${request}/approve`).send({}).expect(200);
    // After the approval, X is limited to Kavya: Arjun, who sent it, may no longer post there.
    await owner.put(`/v1/social/accounts/${accounts.x}/access`).send({ postAccess: 'listed', posterIds: [managerId] }).expect(200);
    try {
      const publisher = app.get(SocialPublisher);
      expect(await publisher.runCompany(LOTUS_ID, { now: new Date(when.getTime() + 1000), only: [post.id] })).toBe(0);
      const failed = (await manager.get(`/v1/social/posts/${post.id}`).expect(200)).body;
      expect(failed.status).toBe('failed');
      expect(failed.targets[0]).toMatchObject({ status: 'failed', lastError: 'no_access' });
      const alert = (await owner.get('/v1/inbox').query({ view: 'all' }).expect(200)).body.items.find((item: { type: string; record: { id: string } }) => item.type === 'social.publish-failed' && item.record.id === post.id);
      expect(alert).toBeTruthy();
      expect(JSON.stringify((await owner.get(`/v1/inbox/${alert.id}`).expect(200)).body.reasons)).toMatch(/may no longer post/);
      // Kavya, who may post there, tries again: it goes out for her.
      await manager.post(`/v1/social/posts/${post.id}/retry`).send({}).expect(200);
      expect(await publisher.runCompany(LOTUS_ID, { now: new Date(when.getTime() + 5000), only: [post.id] })).toBe(1);
    } finally {
      await owner.put(`/v1/social/accounts/${accounts.x}/access`).send({ postAccess: 'all' }).expect(200);
    }
  });

  it('fix round (M12 system test MF3, CW1): whoever changed the post cannot approve it; a refused connection uses up its state', async () => {
    const body = { brandId: brand, name: `Eyes ${tag}`, text: 'Arjun wrote this', assetIds: [], scheduledAt: new Date(Date.now() + 8 * 86_400_000).toISOString(), targets: [{ accountId: accounts.x }] };
    const post = (await marketer.post('/v1/social/posts').send(body).expect(201)).body;
    await manager.put(`/v1/social/posts/${post.id}`).send({ ...body, text: 'Kavya changed this' }).expect(200);
    let request = (await marketer.post(`/v1/social/posts/${post.id}/submit`).send({}).expect(200)).body.approval.inboxRequestId;
    expect((await manager.post(`/v1/inbox/${request}/approve`).send({}).expect(403)).body.error.code).toBe('own_request');
    expect((await manager.get(`/v1/social/posts/${post.id}`).expect(200)).body.status).toBe('awaiting_approval');
    await owner.post(`/v1/inbox/${request}/approve`).send({}).expect(200);
    // After an approval the list starts again: Arjun changes it, so Kavya may approve this time.
    await marketer.put(`/v1/social/posts/${post.id}`).send({ ...body, text: 'Arjun again' }).expect(200);
    request = (await marketer.post(`/v1/social/posts/${post.id}/submit`).send({}).expect(200)).body.approval.inboxRequestId;
    await manager.post(`/v1/inbox/${request}/approve`).send({}).expect(200);
    await marketer.post(`/v1/social/posts/${post.id}/cancel`).send({}).expect(200);

    // CW1: denied on the network's screen (or a bad code): the state cannot be used again.
    const denied = await connect(owner, { brandId: brand, network: 'facebook' }, 0, false);
    expect(denied.callback.status).toBe(400);
    expect((await owner.get('/v1/social/mock/facebook/consent').query({ state: denied.state }).expect(400)).body.error.code).toBe('social_oauth_state_invalid');
    const start = (await owner.post('/v1/social/accounts/connect').send({ brandId: brand, network: 'youtube' }).expect(200)).body;
    const state = new URL(start.authorizeUrl).searchParams.get('state');
    expect((await owner.post('/v1/social/accounts/callback').send({ state, code: 'tampered' }).expect(400)).body.error.code).toBe('social_oauth_code_invalid');
    await owner.get('/v1/social/mock/youtube/consent').query({ state }).expect(400);
  });

  it('best time: the brand’s own published posts where there are enough, else the country pack’s defaults in the company time zone', async () => {
    const answer = (await viewer.get('/v1/social/best-time').query({ brandId: lotusHome, networks: 'instagram,linkedin' }).expect(200)).body;
    expect(answer.timeZone).toBe('Asia/Kolkata');
    const instagram = answer.items.find((item: { network: string }) => item.network === 'instagram');
    expect(instagram.source).toBe('brand_history');
    expect(instagram.basedOn).toBeGreaterThanOrEqual(5);
    expect(instagram.slots[0].score).toBeGreaterThan(0);
    expect(instagram.next).toHaveLength(3);
    const linkedin = answer.items.find((item: { network: string }) => item.network === 'linkedin');
    expect(linkedin).toMatchObject({ source: 'country_default', slots: [{ weekday: 2, time: '10:00' }, { weekday: 3, time: '10:00' }, { weekday: 4, time: '10:00' }] });
    for (const next of linkedin.next) expect(new Date(next).getUTCHours() * 60 + new Date(next).getUTCMinutes()).toBe(4 * 60 + 30);
    await agency.get('/v1/social/best-time').query({ brandId: brand }).expect(400);
    const desertAnswer = (await desert.get('/v1/social/options').expect(200)).body;
    expect(desertAnswer.accounts).toEqual([expect.objectContaining({ network: 'instagram', language: 'ar', canPost: true })]);
  });

  it('the seeded Lotus Home posts are on the Diwali campaign; Instagram is in the seed account list', async () => {
    const list = (await owner.get('/v1/social/posts').query({ campaignId: DIWALI }).expect(200)).body;
    const names = list.items.map((item: { name: string }) => item.name);
    expect(names).toEqual(expect.arrayContaining(['Diwali lights reel', 'Year-end sale carousel', 'Designer spotlight', 'Diwali gift guide', 'Diwali store hours']));
    expect(list.items.find((item: { name: string }) => item.name === 'Designer spotlight').status).toBe('awaiting_approval');
  });
});
