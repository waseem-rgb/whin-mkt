// M06-06, M06-01: Settings › Channels through the API: provider set-ups per brand (secrets sealed,
// never returned), credential tests, sending domains and DNS checks (fake resolver and the mock
// zone), the sending gate, test sends to the local mock, provider events → suppression list and
// consent ledger (idempotent, signature-checked), periodic re-check, roles, isolation and audit.
import { generateKeyPairSync, sign as cryptoSign } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SEED_EMAIL } from '../../../scripts/seed-email.ts';
import { AGENCY, DESERT_BLOOM_ID, DESERT_OWNER, LOTUS_ID, LOTUS_MARKETER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { setUpApp } from '../../app-setup.js';
import { AppModule } from '../../app.module.js';
import { MAILER } from '../identity/mailer.js';
import { ChannelsService } from './channels.service.js';
import { type DefaultEmailDelivery, EMAIL_DELIVERY } from './delivery.js';
import { DNS_RESOLVER, FakeResolver } from './dns.js';
import { signedGenericEvent } from './providers/generic.js';
import { mockAdapter } from './providers/smtp.js';
import { sendgridAdapter, SENDGRID_SIGNATURE_HEADER, SENDGRID_TIMESTAMP_HEADER } from './providers/sendgrid.js';

const SENDGRID_KEY = 'SG.live-test-key-NeverShown-ABCD';

describe('email providers and sending domains (M06-06, M06-01)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  const resolver = new FakeResolver();
  let delivery: DefaultEmailDelivery;
  let owner: request.Agent;
  let marketer: request.Agent;
  let viewer: request.Agent;
  let agency: request.Agent;
  let desert: request.Agent;
  let brands: Record<string, string>;

  beforeAll(async () => {
    await resetSignInLimits();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(MAILER).useValue(mailer).overrideProvider(DNS_RESOLVER).useValue(resolver).compile();
    app = setUpApp(moduleRef.createNestApplication({ logger: false, bodyParser: false }));
    await app.init();
    delivery = app.get(EMAIL_DELIVERY);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    agency = await signedIn(app, mailer, AGENCY);
    await agency.put('/v1/session/company').send({ companyId: LOTUS_ID }).expect(200);
    desert = await signedIn(app, mailer, DESERT_OWNER);
    const list = (await owner.get('/v1/brands').expect(200)).body.items as { id: string; name: string }[];
    const desertList = (await desert.get('/v1/brands').expect(200)).body.items as { id: string; name: string }[];
    brands = Object.fromEntries([...list, ...desertList].map((brand) => [brand.name, brand.id]));
    // The seed stores the warm-up start as a UTC calendar date when the test database is made; a run
    // that crosses UTC midnight would then see day 7. Pin it to "5 days before today" by this test's clock.
    const startedOn = new Date(Date.now() - 5 * 86_400_000).toISOString().slice(0, 10);
    await asAdmin((client) => client.query(`UPDATE email.sending_domains SET warmup_started_on = $1 WHERE domain = 'mail.lotus-home.example'`, [startedOn]));
  });
  afterAll(async () => {
    await app.close();
  });

  const audits = (type: string, id: string) =>
    asAdmin(async (client) => (await client.query('SELECT action, actor_type, before, after FROM audit.entries WHERE record_type = $1 AND record_id = $2 ORDER BY occurred_at, seq', [type, id])).rows);

  it('Settings › Channels lists each brand with its provider, domains, DNS status and limits (seeded samples)', async () => {
    const { body } = await owner.get('/v1/email/channels').expect(200);
    expect(body.items.map((item: { brand: { name: string } }) => item.brand.name)).toEqual(['Lotus Home', 'Lotus Kids']);
    const [home, kids] = body.items;
    expect(home.config).toMatchObject({ provider: 'mock', mode: 'mock', status: 'connected', sandbox: false, ipMode: 'shared', supportsDedicatedIp: true, secretLast4: null });
    expect(home.config.webhookUrl).toMatch(new RegExp(`/v1/email/webhooks/${SEED_EMAIL.lotusHomeConfig}$`));
    expect(home.domains).toHaveLength(1);
    expect(home.domains[0]).toMatchObject({ domain: 'mail.lotus-home.example', status: 'verified', mockDnsAvailable: true, warmup: true });
    expect(home.domains[0].records.map((record: { kind: string; status: string }) => [record.kind, record.status])).toEqual([
      ['spf', 'verified'],
      ['dkim', 'verified'],
      ['return_path', 'verified'],
      ['dmarc', 'verified'],
    ]);
    // Verified 5 days ago: warm-up day 6 (1,500 a day) caps the configured 10,000.
    expect(home.domains[0].warmupPlan).toMatchObject({ active: true, day: 6, suggestedToday: 1500 });
    expect(home.limits).toEqual({ perSecond: 10, perDay: 1500, warmupCeiling: 1500 });
    expect(kids.config.sandbox).toBe(true);
    expect(kids.domains[0]).toMatchObject({ domain: 'mail.lotus-kids.example', status: 'pending' });
    // Not verified: no warm-up ceiling yet.
    expect(kids.limits.warmupCeiling).toBeNull();

    const bloom = (await desert.get('/v1/email/channels').expect(200)).body.items;
    expect(bloom).toHaveLength(1);
    expect(bloom[0].config).toMatchObject({ provider: 'smtp', mode: 'mock', supportsDedicatedIp: false, settings: { host: 'smtp.desert-bloom.example', dkimSelector: 'db1' } });
    expect(bloom[0].domains[0].status).toBe('pending');
    expect(bloom[0].domains[0].records.find((record: { kind: string }) => record.kind === 'dmarc').status).toBe('missing');
  });

  it('company isolation: another company’s brands and domains are not found', async () => {
    await desert.get(`/v1/email/channels/${brands['Lotus Home']}`).expect(404);
    await desert.post(`/v1/email/domains/${SEED_EMAIL.lotusHomeDomain}/check`).expect(404);
    await owner.get(`/v1/email/channels/${brands['Desert Bloom']}`).expect(404);
    await desert.put(`/v1/email/channels/${brands['Lotus Home']}`).send({ provider: 'mock', perSecond: 1, perDay: 1 }).expect(404);
  });

  it('roles: Viewer and Agency read (Agency: own brand only); only managers change; Viewer cannot send', async () => {
    await viewer.get('/v1/email/channels').expect(200);
    await viewer.put(`/v1/email/channels/${brands['Lotus Home']}`).send({ provider: 'mock', perSecond: 1, perDay: 1 }).expect(403);
    await viewer.post(`/v1/email/domains/${SEED_EMAIL.lotusHomeDomain}/check`).expect(403);
    await viewer.post(`/v1/email/channels/${brands['Lotus Home']}/test-send`).send({}).expect(403);
    const seen = (await agency.get('/v1/email/channels').expect(200)).body.items;
    expect(seen.map((item: { brand: { name: string } }) => item.brand.name)).toEqual(['Lotus Home']);
    await agency.get(`/v1/email/channels/${brands['Lotus Kids']}`).expect(404);
    await agency.put(`/v1/email/channels/${brands['Lotus Home']}`).send({ provider: 'mock', perSecond: 1, perDay: 1 }).expect(403);
    await agency.post(`/v1/email/channels/${brands['Lotus Home']}/webhook-secret`).expect(403);
    await marketer.put(`/v1/email/channels/${brands['Lotus Home']}`).send({ provider: 'mock', perSecond: 1, perDay: 1 }).expect(403);
    await request(app.getHttpServer()).get('/v1/email/channels').expect(401);
  });

  it('a live provider: secrets sealed, only the last 4 shown, never in answers or the audit log; missing ones refused', async () => {
    const kids = brands['Lotus Kids']!;
    const base = { provider: 'sendgrid', mode: 'live', perSecond: 5, perDay: 5000, ipMode: 'dedicated', sandbox: true };
    const missing = await owner.put(`/v1/email/channels/${kids}`).send({ ...base, settings: {} }).expect(400);
    expect(missing.body.error.fields).toEqual([{ field: 'settings.webhookPublicKey', code: 'field_required', message: expect.any(String) }]);
    const { publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const settings = { webhookPublicKey: publicKey.export({ type: 'spki', format: 'der' }).toString('base64') };
    const noKey = await owner.put(`/v1/email/channels/${kids}`).send({ ...base, settings }).expect(422);
    expect(noKey.body.error.code).toBe('credential_required');
    const saved = await owner.put(`/v1/email/channels/${kids}`).send({ ...base, settings, secrets: { apiKey: SENDGRID_KEY } }).expect(200);
    expect(saved.body.config).toMatchObject({ provider: 'sendgrid', mode: 'live', secretLast4: 'ABCD', status: 'not_connected', ipMode: 'dedicated', perDay: 5000 });
    expect(JSON.stringify(saved.body)).not.toContain('NeverShown');
    // Another provider needs other records: the domain is checked again.
    expect(saved.body.domains[0].records.map((record: { status: string }) => record.status)).toEqual(['not_checked', 'not_checked', 'not_checked', 'not_checked']);
    const stored = await asAdmin((client) => client.query('SELECT secrets_encrypted, secret_last4 FROM email.provider_configs WHERE id = $1', [SEED_EMAIL.lotusKidsConfig]));
    expect(stored.rows[0].secrets_encrypted).toMatch(/^v1\./);
    expect(stored.rows[0].secrets_encrypted).not.toContain('NeverShown');
    const entries = await audits('email_provider', SEED_EMAIL.lotusKidsConfig);
    expect(entries.at(-1)).toMatchObject({ action: 'update', after: expect.objectContaining({ provider: 'sendgrid', keyEnding: 'ABCD' }) });
    expect(JSON.stringify(entries)).not.toContain('NeverShown');
    // Changing the mode does not carry the saved key: it must be typed again.
    await owner.put(`/v1/email/channels/${kids}`).send({ ...base, provider: 'sendgrid', mode: 'live', settings, secrets: undefined }).expect(200);
    // The live credential test makes no call here (M20-01: the company's Live sending switch is off; and live tests are off locally and in tests).
    const tested = await owner.post(`/v1/email/channels/${kids}/test`).expect(200);
    expect(tested.body).toMatchObject({ ok: false, reason: 'live_sending_off' });
    expect(tested.body.channel.config.status).toBe('not_connected');
    // A generic SMTP server has no dedicated IP to offer.
    const smtp = await owner.put(`/v1/email/channels/${kids}`).send({ provider: 'smtp', mode: 'mock', perSecond: 1, perDay: 100, ipMode: 'dedicated', settings: { host: 'smtp.example.com', port: 587 } }).expect(422);
    expect(smtp.body.error.code).toBe('email_dedicated_ip_unsupported');
    await owner.put(`/v1/email/channels/${kids}`).send({ provider: 'nope', perSecond: 0, perDay: 'x' }).expect(400);
  });

  it('provider webhooks (live SendGrid): signature checked, normalised, stored once; a replay changes nothing', async () => {
    const kids = brands['Lotus Kids']!;
    const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const settings = { webhookPublicKey: publicKey.export({ type: 'spki', format: 'der' }).toString('base64') };
    await owner.put(`/v1/email/channels/${kids}`).send({ provider: 'sendgrid', mode: 'live', perSecond: 5, perDay: 5000, sandbox: true, settings, secrets: { apiKey: SENDGRID_KEY } }).expect(200);
    const body = JSON.stringify([
      { email: 'Hard.Bounce@example.com', timestamp: 1764583200, event: 'bounce', type: 'bounce', sg_event_id: 'sg-live-1', sg_message_id: 'm.filter' },
      { email: 'reader@example.com', timestamp: 1764583201, event: 'open', sg_event_id: 'sg-live-2', sg_message_id: 'm.filter' },
    ]);
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = cryptoSign('sha256', Buffer.from(timestamp + body), privateKey).toString('base64');
    const post = (sig: string, raw = body) =>
      request(app.getHttpServer())
        .post(`/v1/email/webhooks/${SEED_EMAIL.lotusKidsConfig}`)
        .set('Content-Type', 'application/json')
        .set(SENDGRID_SIGNATURE_HEADER, sig)
        .set(SENDGRID_TIMESTAMP_HEADER, timestamp)
        .send(raw);
    await post('bm90IGEgc2lnbmF0dXJl').expect(401);
    await post(signature, body.replace('Hard.Bounce', 'Other')).expect(401);
    const first = await post(signature).expect(200);
    expect(first.body).toEqual({ received: 2, stored: 2, duplicates: 0, suppressed: 1 });
    const replay = await post(signature).expect(200);
    expect(replay.body).toEqual({ received: 2, stored: 0, duplicates: 2, suppressed: 0 });
    const rows = await asAdmin((client) => client.query(`SELECT email, reason, provider FROM email.suppressions WHERE tenant_id = $1 AND email = 'hard.bounce@example.com'`, [LOTUS_ID]));
    expect(rows.rows).toEqual([{ email: 'hard.bounce@example.com', reason: 'hard_bounce', provider: 'sendgrid' }]);
    // Unknown config, bad id: the same 401.
    await request(app.getHttpServer()).post('/v1/email/webhooks/00000000-0000-4000-8000-000000000000').set('Content-Type', 'application/json').send('{}').expect(401);
    expect(sendgridAdapter.kind).toBe('sendgrid');
    // Back to the mock for the next tests.
    await owner.put(`/v1/email/channels/${kids}`).send({ provider: 'mock', mode: 'mock', perSecond: 10, perDay: 10000, sandbox: true }).expect(200);
  });

  it('mock provider events (simulate): hard bounce, complaint and unsubscribe feed the suppression list and the consent ledger; soft bounces after 3', async () => {
    const home = brands['Lotus Home']!;
    const simulate = (type: string, email: string) => owner.post(`/v1/email/channels/${home}/simulate`).send({ type, email }).expect(200);
    expect((await simulate('bounce_hard', 'nobody@example.in')).body).toMatchObject({ type: 'bounced', stored: 1, suppressed: 1 });
    // A complaint from a contact who gave email consent: suppressed and consent "objected".
    expect((await simulate('complaint', 'aarav.sharma@example.in')).body).toMatchObject({ type: 'complained', suppressed: 1 });
    const consent = await asAdmin((client) =>
      client.query(
        `SELECT r.status, r.source, r.proof FROM contacts.consent_records r JOIN contacts.contacts c ON c.id = r.contact_id
          WHERE c.tenant_id = $1 AND c.email = 'aarav.sharma@example.in' AND r.purpose = 'email' ORDER BY r.seq DESC LIMIT 1`,
        [LOTUS_ID],
      ),
    );
    expect(consent.rows[0]).toMatchObject({ status: 'objected', source: 'email_provider' });
    expect(consent.rows[0].proof).toMatch(/^mock complained event sim_/);
    expect((await simulate('unsubscribe', 'ananya.iyer@example.in')).body).toMatchObject({ suppressed: 1 });
    const withdrawn = await asAdmin((client) =>
      client.query(`SELECT cc.status FROM contacts.consent_current cc JOIN contacts.contacts c ON c.id = cc.contact_id WHERE c.tenant_id = $1 AND c.email = 'ananya.iyer@example.in' AND cc.purpose = 'email'`, [LOTUS_ID]),
    );
    expect(withdrawn.rows[0].status).toBe('withdrawn');
    // Soft bounces: suppressed at the third within 30 days.
    expect((await simulate('bounce_soft', 'full@example.in')).body.suppressed).toBe(0);
    expect((await simulate('bounce_soft', 'full@example.in')).body.suppressed).toBe(0);
    expect((await simulate('bounce_soft', 'full@example.in')).body.suppressed).toBe(1);
    // Opens and clicks are stored only.
    expect((await simulate('open', 'reader@example.in')).body).toMatchObject({ stored: 1, suppressed: 0 });
    expect((await simulate('click', 'reader@example.in')).body).toMatchObject({ stored: 1, suppressed: 0 });
    const reasons = await asAdmin((client) => client.query(`SELECT email, reason FROM email.suppressions WHERE tenant_id = $1 ORDER BY created_at`, [LOTUS_ID]));
    expect(reasons.rows).toEqual(
      expect.arrayContaining([
        { email: 'nobody@example.in', reason: 'hard_bounce' },
        { email: 'aarav.sharma@example.in', reason: 'complaint' },
        { email: 'ananya.iyer@example.in', reason: 'unsubscribe' },
        { email: 'full@example.in', reason: 'soft_bounce_repeated' },
      ]),
    );
    // The events list: managers see addresses; a Viewer (no contacts:view) sees them masked.
    const events = (await owner.get(`/v1/email/channels/${home}/events`).expect(200)).body.items;
    expect(events[0]).toMatchObject({ type: 'clicked', email: 'reader@example.in' });
    const masked = (await viewer.get(`/v1/email/channels/${home}/events`).expect(200)).body.items;
    expect(masked[0].email).toBe('r***@example.in');
    // Audited: the person's simulation, the system's receipt and suppression (address masked).
    const entries = await audits('email_provider', SEED_EMAIL.lotusHomeConfig);
    expect(entries.some((entry) => entry.action === 'send' && entry.after.simulatedEvent === 'complaint')).toBe(true);
    expect(entries.some((entry) => entry.action === 'receive' && entry.actor_type === 'system')).toBe(true);
    const suppressionAudit = await asAdmin((client) => client.query(`SELECT record_label FROM audit.entries WHERE record_type = 'email_suppression' AND tenant_id = $1`, [LOTUS_ID]));
    expect(suppressionAudit.rows.map((row) => row.record_label)).toContain('n***@example.in');
    // Viewers and Agency cannot simulate; another company cannot either.
    await viewer.post(`/v1/email/channels/${home}/simulate`).send({ type: 'open', email: 'x@example.in' }).expect(403);
    await desert.post(`/v1/email/channels/${home}/simulate`).send({ type: 'open', email: 'x@example.in' }).expect(404);
    await owner.post(`/v1/email/channels/${home}/simulate`).send({ type: 'explode', email: 'nope' }).expect(400);
  });

  it('the webhook endpoint takes signed events without a session or same-origin header; replays and bad signatures are refused', async () => {
    const secret = 'whsec_seed_' + SEED_EMAIL.lotusHomeConfig.slice(-6) + '_local_only';
    const event = signedGenericEvent(secret, { id: 'ext-evt-1', type: 'delivered', email: 'someone@example.in' });
    const post = (headers: Record<string, string | undefined>, body: string) => {
      let call = request(app.getHttpServer()).post(`/v1/email/webhooks/${SEED_EMAIL.lotusHomeConfig}`).set('Content-Type', 'text/plain');
      for (const [name, value] of Object.entries(headers)) if (value !== undefined) call = call.set(name, value);
      return call.send(body);
    };
    expect((await post(event.headers, event.rawBody).expect(200)).body).toMatchObject({ stored: 1 });
    expect((await post(event.headers, event.rawBody).expect(200)).body).toMatchObject({ stored: 0, duplicates: 1 });
    await post({ 'whinora-signature': 't=1,v1=00' }, event.rawBody).expect(401);
    const old = signedGenericEvent(secret, { id: 'ext-evt-2', type: 'delivered', email: 'someone@example.in' }, new Date(Date.now() - 10 * 60_000));
    const expired = await post(old.headers, old.rawBody).expect(401);
    expect(expired.body.error.code).toBe('webhook_signature_expired');
    expect(mockAdapter.kind).toBe('mock');
  });

  it('DNS check (fake resolver): partial records, then verified, then lost → failed; warm-up starts on verification', async () => {
    const kids = brands['Lotus Kids']!;
    await owner.post(`/v1/email/channels/${kids}/domains`).send({ domain: 'https://bad' }).expect(400);
    const added = await owner.post(`/v1/email/channels/${kids}/domains`).send({ domain: ' News.LotusKids.COM ' }).expect(201);
    const domain = added.body.domains.find((item: { domain: string }) => item.domain === 'news.lotuskids.com');
    expect(domain).toMatchObject({ status: 'pending', mockDnsAvailable: false });
    await owner.post(`/v1/email/channels/${kids}/domains`).send({ domain: 'news.lotuskids.com' }).expect(409);
    const specs = mockAdapter.dnsRecords('news.lotuskids.com', {});
    resolver.records = [
      { type: 'TXT', name: 'news.lotuskids.com', value: 'v=spf1 include:_spf.google.com ~all' },
      { type: 'CNAME', name: specs[1]!.name, value: specs[1]!.value },
    ];
    const partial = (await owner.post(`/v1/email/domains/${domain.id}/check`).expect(200)).body.domains.find((item: { id: string }) => item.id === domain.id);
    expect(partial.status).toBe('pending');
    expect(partial.records.map((record: { kind: string; status: string }) => [record.kind, record.status])).toEqual([
      ['spf', 'mismatch'],
      ['dkim', 'verified'],
      ['return_path', 'missing'],
      ['dmarc', 'missing'],
    ]);
    expect(partial.lastCheckedAt).not.toBeNull();
    resolver.records = specs.map((spec) => ({ type: spec.type, name: spec.name, value: spec.value }));
    const verified = (await owner.post(`/v1/email/domains/${domain.id}/check`).expect(200)).body.domains.find((item: { id: string }) => item.id === domain.id);
    expect(verified).toMatchObject({ status: 'verified', warmupPlan: { day: 1, suggestedToday: 50 } });
    // The periodic re-check (run by hand here; off under tests) finds DKIM gone: failed, by the system.
    resolver.records = resolver.records.filter((record) => record.type !== 'CNAME' || !record.name.startsWith('whin1.'));
    await asAdmin((client) => client.query(`UPDATE email.sending_domains SET last_checked_at = now() - interval '7 hours' WHERE id = $1`, [domain.id]));
    expect(await app.get(ChannelsService).recheckEverywhere()).toBeGreaterThan(0);
    const after = (await owner.get(`/v1/email/channels/${kids}`).expect(200)).body.domains.find((item: { id: string }) => item.id === domain.id);
    expect(after.status).toBe('failed');
    const entries = await audits('email_domain', domain.id);
    expect(entries.map((entry) => [entry.action, entry.actor_type, entry.after.status ?? null])).toEqual([
      ['create', 'user', 'pending'],
      // Unchanged values are left out of an entry (the per-record results are kept).
      ['check', 'user', null],
      ['check', 'user', 'verified'],
      ['check', 'system', 'failed'],
    ]);
    // Warm-up switch.
    const off = (await owner.patch(`/v1/email/domains/${domain.id}`).send({ warmup: false }).expect(200)).body.domains.find((item: { id: string }) => item.id === domain.id);
    expect(off.warmupPlan.active).toBe(false);
    await viewer.patch(`/v1/email/domains/${domain.id}`).send({ warmup: true }).expect(403);
    resolver.records = [];
  });

  it('mock DNS (local only): publishing the records of a reserved .example domain makes "Check now" verify it', async () => {
    const before = (await owner.post(`/v1/email/domains/${SEED_EMAIL.lotusKidsDomain}/check`).expect(200)).body.domains.find((item: { id: string }) => item.id === SEED_EMAIL.lotusKidsDomain);
    expect(before.status).toBe('pending');
    expect(before.records.every((record: { status: string }) => record.status === 'missing')).toBe(true);
    await owner.post(`/v1/email/domains/${SEED_EMAIL.lotusKidsDomain}/mock-dns`).expect(200);
    const after = (await owner.post(`/v1/email/domains/${SEED_EMAIL.lotusKidsDomain}/check`).expect(200)).body.domains.find((item: { id: string }) => item.id === SEED_EMAIL.lotusKidsDomain);
    expect(after.status).toBe('verified');
    // A real domain is never put in the mock zone.
    const real = (await owner.get(`/v1/email/channels/${brands['Lotus Kids']}`).expect(200)).body.domains.find((item: { domain: string }) => item.domain === 'news.lotuskids.com');
    const refused = await owner.post(`/v1/email/domains/${real.id}/mock-dns`).expect(409);
    expect(refused.body.error.code).toBe('email_mock_only');
    // Desert Bloom: DMARC still missing in its zone, so its domain stays unverified.
    const bloom = (await desert.post(`/v1/email/domains/${SEED_EMAIL.desertDomain}/check`).expect(200)).body.domains[0];
    expect(bloom.status).toBe('pending');
    expect(bloom.records.map((record: { kind: string; status: string }) => [record.kind, record.status])).toEqual([
      ['spf', 'verified'],
      ['dkim', 'verified'],
      ['dmarc', 'missing'],
    ]);
  });

  it('sending gate: sandbox only to the team; unverified refused without sandbox; suppressed and non-consented refused; consented contacts pass', async () => {
    const home = brands['Lotus Home']!;
    const kids = brands['Lotus Kids']!;
    const bloom = brands['Desert Bloom']!;
    const check = (agent: request.Agent, brandId: string, email: string) => agent.post(`/v1/email/channels/${brandId}/check-send`).send({ email, category: 'promotional' }).expect(200);
    // Lotus Kids: sandbox on → team yes, contacts no.
    expect((await check(owner, kids, 'marketer@lotusretail.test')).body).toMatchObject({ allowed: true, sandbox: true, recipients: [{ allowed: true, team: true }] });
    expect((await check(owner, kids, 'aarav.s.25@example.in')).body.recipients[0].reasons.map((reason: { code: string }) => reason.code)).toContain('email_sandbox_team_only');
    // Lotus Home: verified, sandbox off → a consented contact passes; others refused with reasons.
    const ok = (await check(owner, home, 'aarav.sharma@example.in')).body;
    // (aarav complained in an earlier test: now suppressed and objected.)
    expect(ok.recipients[0].reasons.map((reason: { code: string }) => reason.code)).toEqual(expect.arrayContaining(['email_suppressed', 'compliance:consent_withdrawn']));
    const good = (await check(marketer, home, 'ananya.iyer24@example.in')).body;
    expect(good).toMatchObject({ allowed: true, sandbox: false, domain: { domain: 'mail.lotus-home.example', status: 'verified' }, limits: { perDay: 1500 } });
    expect(good.recipients[0]).toMatchObject({ allowed: true, reasons: [] });
    const withdrawn = (await check(owner, home, 'aditya.verma@example.in')).body.recipients[0];
    expect(withdrawn.allowed).toBe(false);
    expect(withdrawn.reasons[0]).toMatchObject({ code: 'compliance:consent_withdrawn', message: expect.any(String) });
    expect((await check(owner, home, 'stranger@example.in')).body.recipients[0].reasons).toEqual([{ code: 'email_not_a_contact' }]);
    expect((await check(owner, home, 'nobody@example.in')).body.recipients[0].reasons.map((reason: { code: string }) => reason.code)).toContain('email_suppressed');
    // Desert Bloom: sandbox off while DMARC is missing → the whole send is refused.
    // QA-08: only mail ports (6379 is Redis, 5432 Postgres).
    for (const port of [6379, 5432, 80]) {
      const refused = (await desert.put(`/v1/email/channels/${bloom}`).send({ provider: 'smtp', mode: 'mock', perSecond: 10, perDay: 10000, sandbox: false, settings: { host: 'smtp.desert-bloom.example', port, dkimSelector: 'db1' } }).expect(400)).body;
      expect(refused.error.fields).toContainEqual(expect.objectContaining({ field: 'settings.port', code: 'field_invalid' }));
    }
    await desert.put(`/v1/email/channels/${bloom}`).send({ provider: 'smtp', mode: 'mock', perSecond: 10, perDay: 10000, sandbox: false, settings: { host: 'smtp.desert-bloom.example', port: 587, dkimSelector: 'db1' } }).expect(200);
    const refused = (await check(desert, bloom, 'ahmed.farouk@example.ae')).body;
    expect(refused).toMatchObject({ allowed: false, reasons: [{ code: 'email_domain_unverified' }] });
    expect(refused.recipients[0].allowed).toBe(false);
    await viewer.post(`/v1/email/channels/${home}/check-send`).send({ email: 'a@example.in' }).expect(403);
    await agency.post(`/v1/email/channels/${kids}/check-send`).send({ email: 'a@example.in' }).expect(404);
  });

  it('test email: goes through the gate to the local mock (Mailpit), audited; refused when the gate says no', async () => {
    const kids = brands['Lotus Kids']!;
    const sent = await marketer.post(`/v1/email/channels/${kids}/test-send`).send({}).expect(200);
    expect(sent.body).toMatchObject({ sent: true, to: 'marketer@lotusretail.test', mailpitUrl: expect.stringMatching(/^http:\/\/localhost:\d+$/) });
    const captured = delivery.captured.at(-1)!;
    expect(captured.envelope).toEqual({ from: 'hello@mail.lotus-kids.example', to: ['marketer@lotusretail.test'] });
    expect(captured.message.subject).toBe('Test email from Lotus Kids');
    expect(captured.message.headers['X-Whin-Message-Id']).toMatch(/^[0-9a-f-]{36}$/);
    const entries = await audits('email_provider', SEED_EMAIL.lotusKidsConfig);
    expect(entries.at(-1)).toMatchObject({ action: 'send', after: expect.objectContaining({ kind: 'test_email', to: 'm***@lotusretail.test', result: 'sent' }) });
    const bloom = brands['Desert Bloom']!;
    const count = delivery.captured.length;
    const refused = await desert.post(`/v1/email/channels/${bloom}/test-send`).send({}).expect(200);
    expect(refused.body).toMatchObject({ sent: false, decision: { allowed: false, reasons: [{ code: 'email_domain_unverified' }] } });
    expect(delivery.captured.length).toBe(count);
    const bloomAudit = await audits('email_provider', SEED_EMAIL.desertConfig);
    expect(bloomAudit.at(-1)).toMatchObject({ action: 'send', after: expect.objectContaining({ result: 'refused', reasons: 'email_domain_unverified' }) });
    expect(DESERT_BLOOM_ID).not.toBe(LOTUS_ID);
  });
});
