// M15-01, M15-02, M15-03 through the API: the seeded programmes and who may see what; points from
// WHIN-MKT purchases (rules, tier multiplier, the same order twice, refunds in proportion, another
// currency); the balance on the contact; tiers and member messages; rewards redeemed into a single-
// use code (not enough points, two at once, used once, cancelled); fixed expiry with its warning;
// WHIN-Finance as the source (never both: MKT purchases stop, paid invoices earn, credit notes take
// back, rewards become credit notes); referrals through the public page (no consent from the link,
// both rewarded on the first purchase, self-referral refused, same device flagged and approved, a
// refund in time reverses) and the report.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AGENCY, DESERT_BLOOM_ID, DESERT_OWNER, LOTUS_ID, LOTUS_MARKETER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, ORIGIN, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { loadConfig } from '../../config.js';
import type { CapturedEmail, DefaultEmailDelivery } from '../email/delivery.js';
import { EMAIL_DELIVERY } from '../email/delivery.js';
import { startToken } from '../leads/form-spam.js';
import { IntegrationsService } from '../integrations/integrations.service.js';
import { LoyaltyEngine } from './loyalty-engine.service.js';

const SECRET = loadConfig().authSecret;
const FINANCE_KEY = 'whk_test_ab12cd34_SecretPartNeverShown_WXYZ';
const unique = () => Math.random().toString(36).slice(2, 8);
const mobile = () => `+9198${String(Math.floor(10_000_000 + Math.random() * 89_999_999))}`;
const uaeMobile = () => `+97150${String(Math.floor(1_000_000 + Math.random() * 8_999_999))}`;

describe('Loyalty, rewards and referrals (M15)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let delivery: DefaultEmailDelivery;
  let engine: LoyaltyEngine;
  let owner: request.Agent;
  let marketer: request.Agent;
  let viewer: request.Agent;
  let agency: request.Agent;
  let desert: request.Agent;
  let pub: request.Agent;
  const started = new Date();
  const tag = unique();
  let lotusSnapshot: { id: string; tier_id: string | null; status: string }[] = [];
  let programmeSnapshot: Record<string, unknown>[] = [];
  let desertFinance: string | null = null;
  let lotusFinance: string | null = null;

  const emailsTo = (address: string): CapturedEmail[] => delivery.captured.filter((email) => email.envelope.to.includes(address));
  const run = (tenant = LOTUS_ID, at = new Date()) => engine.runCompany(tenant, at);

  async function newContact(agent: request.Agent, values: Record<string, unknown> = {}) {
    const ae = agent === desert;
    const email = `loy.${tag}.${unique()}@example.${ae ? 'ae' : 'in'}`;
    const made = await agent.post('/v1/contacts').send({ firstName: 'Loyal', lastName: unique(), email, phone: ae ? uaeMobile() : mobile(), ...values }).expect(201);
    return { id: made.body.id as string, email };
  }
  const buy = (agent: request.Agent, contactId: string, order: string, amount: string, extra: Record<string, unknown> = {}, currency = 'INR') =>
    agent.post(`/v1/contacts/${contactId}/events`).send({ type: 'purchase', summary: { order, ...extra }, amount: { amount, currency } }).expect(201);
  const refund = (agent: request.Agent, contactId: string, order: string, amount: string, currency = 'INR') =>
    agent.post(`/v1/contacts/${contactId}/events`).send({ type: 'purchase_refunded', summary: { order }, amount: { amount, currency } }).expect(201);
  const memberOf = async (agent: request.Agent, contactId: string) => (await agent.get(`/v1/loyalty/contacts/${contactId}`).expect(200)).body.member as { id: string; balance: number; tier: { name: Record<string, string> } | null } | null;

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    delivery = app.get(EMAIL_DELIVERY);
    engine = app.get(LoyaltyEngine);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    agency = await signedIn(app, mailer, AGENCY);
    await agency.put('/v1/session/company').send({ companyId: LOTUS_ID }).expect(200);
    desert = await signedIn(app, mailer, DESERT_OWNER);
    pub = request.agent(app.getHttpServer());
    pub.set('Origin', ORIGIN);
    await asAdmin(async (client) => {
      lotusSnapshot = (await client.query(`SELECT id, tier_id, status FROM loyalty.members WHERE tenant_id = $1`, [LOTUS_ID])).rows;
      programmeSnapshot = (await client.query(`SELECT * FROM loyalty.programmes`)).rows;
      desertFinance = (await client.query<{ status: string }>(`SELECT status FROM integrations.connections WHERE tenant_id = $1 AND system = 'finance'`, [DESERT_BLOOM_ID])).rows[0]?.status ?? null;
      lotusFinance = (await client.query<{ status: string }>(`SELECT status FROM integrations.connections WHERE tenant_id = $1 AND system = 'finance'`, [LOTUS_ID])).rows[0]?.status ?? null;
      // Lotus works standalone here (WHIN-MKT purchases, codes), whatever earlier test files left.
      await client.query(`UPDATE integrations.connections SET status = 'not_connected' WHERE tenant_id = $1 AND system = 'finance'`, [LOTUS_ID]);
      await client.query(`DELETE FROM identity.rate_limits WHERE key LIKE 'v1:referral-%'`);
      // Every purchase recorded before these tests (by other test files) is counted from here on only.
      await client.query(`UPDATE loyalty.programmes SET mkt_cursor = (SELECT coalesce(max(seq), 0) FROM contacts.events)`);
    });
  });

  afterAll(async () => {
    await asAdmin(async (client) => {
      // What these tests added (the ledger is append-only for the API, not for the test's admin).
      await client.query(`DELETE FROM loyalty.messages WHERE NOT sample AND (created_at >= $1 OR member_id IN (SELECT id FROM loyalty.members WHERE NOT sample))`, [started]);
      await client.query(`DELETE FROM loyalty.ledger WHERE NOT sample AND (created_at >= $1 OR member_id IN (SELECT id FROM loyalty.members WHERE NOT sample))`, [started]);
      await client.query(`DELETE FROM loyalty.redemptions WHERE NOT sample`);
      await client.query(`DELETE FROM loyalty.referrals WHERE NOT sample`);
      await client.query(`UPDATE tracking.links SET status = 'archived' WHERE id IN (SELECT referral_link_id FROM loyalty.members WHERE referral_link_id IS NOT NULL)`);
      await client.query(`UPDATE loyalty.members SET referral_link_id = NULL, referral_short_url = NULL`);
      await client.query(`DELETE FROM loyalty.members WHERE NOT sample`);
      await client.query(`DELETE FROM loyalty.rewards WHERE NOT sample`);
      await client.query(`DELETE FROM loyalty.earn_rules WHERE NOT sample`);
      for (const member of lotusSnapshot) await client.query(`UPDATE loyalty.members SET tier_id = $2, status = $3 WHERE id = $1`, [member.id, member.tier_id, member.status]);
      for (const programme of programmeSnapshot) {
        await client.query(`UPDATE loyalty.programmes SET source = $2, source_since = $3, expiry_kind = $4, daily_run_on = $5, finance_cursors = $6, referral_daily_limit = $7 WHERE id = $1`, [programme.id, programme.source, programme.source_since, programme.expiry_kind, programme.daily_run_on, programme.finance_cursors, programme.referral_daily_limit]);
      }
      if (lotusFinance) await client.query(`UPDATE integrations.connections SET status = $2 WHERE tenant_id = $1 AND system = 'finance'`, [LOTUS_ID, lotusFinance]);
      if (!desertFinance) {
        await client.query(`DELETE FROM integrations.inbox_events WHERE connection_id IN (SELECT id FROM integrations.connections WHERE tenant_id = $1 AND system = 'finance')`, [DESERT_BLOOM_ID]);
        await client.query(`DELETE FROM integrations.connections WHERE tenant_id = $1 AND system = 'finance'`, [DESERT_BLOOM_ID]);
      } else {
        await client.query(`UPDATE integrations.connections SET status = $2 WHERE tenant_id = $1 AND system = 'finance'`, [DESERT_BLOOM_ID, desertFinance]);
      }
      await client.query(`DELETE FROM integrations.mock_records WHERE tenant_id = $1 AND external_id LIKE $2`, [DESERT_BLOOM_ID, `loy-${tag}%`]);
    });
    await app.close();
  });

  // ------------------------------------------------------------------ M15-01

  it('the seeded programmes; who may see what', async () => {
    const lotus = (await owner.get('/v1/loyalty').expect(200)).body;
    expect(lotus.programme).toMatchObject({ name: { en: 'Lotus Rewards' }, source: 'mkt', expiryKind: 'fixed', expiryMonths: 12, brand: { name: 'Lotus Home' }, currency: 'INR' });
    expect(lotus.tiers.map((tier: { name: { en: string }; minPoints: number }) => `${tier.name.en}:${tier.minPoints}`)).toEqual(['Silver:0', 'Gold:2000']);
    expect(lotus.rewards.map((reward: { pointsCost: number }) => reward.pointsCost)).toEqual([1000, 2000, 3500]);
    expect(lotus.kpis.members).toBeGreaterThan(15);
    expect(lotus.kpis.flagged).toBe(1);
    const members = (await owner.get('/v1/loyalty/members').expect(200)).body.items;
    const aarav = members.find((m: { name: string }) => m.name === 'Aarav Sharma');
    expect(aarav).toMatchObject({ tierId: lotus.tiers[1].id });
    expect(aarav.balance).toBeGreaterThan(1500);
    expect(members.filter((m: { expiringSoon: number | null }) => (m.expiringSoon ?? 0) > 0).length).toBeGreaterThanOrEqual(3);
    const detail = (await owner.get(`/v1/loyalty/members/${aarav.id}`).expect(200)).body;
    expect(detail.redemptions[0]).toMatchObject({ code: 'LOY-7HQ2KD9M', status: 'issued' });
    expect(detail.referral.pageUrl).toContain(`/ref/${detail.referral.code}`);
    // Desert Bloom: Arabic first; its own rows only.
    const db = (await desert.get('/v1/loyalty').expect(200)).body;
    expect(db.programme).toMatchObject({ name: { ar: 'مكافآت ديزرت بلوم' }, expiryKind: 'rolling', currency: 'AED' });
    await desert.get(`/v1/loyalty/members/${aarav.id}`).expect(404);
    // Viewer: reads the programme, no members (personal data), changes nothing; Agency: nothing (WD-205).
    expect((await viewer.get('/v1/loyalty').expect(200)).body.can).toMatchObject({ edit: false, manage: false, seeMembers: false });
    await viewer.get('/v1/loyalty/members').expect(403);
    await viewer.put('/v1/loyalty/programme').send({ warnDays: 10 }).expect(403);
    await agency.get('/v1/loyalty').expect(403);
    await agency.get(`/v1/loyalty/members/${aarav.id}`).expect(404);
    await marketer.put('/v1/loyalty/programme').send({ warnDays: 10 }).expect(403);
    await marketer.post(`/v1/loyalty/members/${aarav.id}/adjust`).send({ points: 10, note: 'x' }).expect(403);
  });

  it('points from WHIN-MKT purchases: rules, the same order once, refunds in proportion, another currency, the balance on the contact', async () => {
    const rule = (await marketer.post('/v1/loyalty/rules').send({ name: `Lamps ${tag}`, kind: 'product', matchField: 'item', matchText: `lamp-${tag}`, points: 0, multiplier: '2' }).expect(201)).body;
    const bad = (await marketer.post('/v1/loyalty/rules').send({ name: 'Bad', kind: 'amount', points: 0 }).expect(400)).body.error.fields.map((f: { field: string }) => f.field);
    expect(bad).toEqual(expect.arrayContaining(['perAmount', 'points']));
    const person = await newContact(marketer);
    expect(await memberOf(marketer, person.id)).toBeNull();
    await buy(marketer, person.id, `O-${tag}-1`, '2550.75');
    await buy(marketer, person.id, `O-${tag}-1`, '2550.75'); // the same order sent twice
    await buy(marketer, person.id, `O-${tag}-2`, '1000.00', { item: `Brass lamp-${tag}` });
    await buy(marketer, person.id, `O-${tag}-3`, '900.00', {}, 'USD'); // not the company's currency
    await run();
    let member = (await memberOf(marketer, person.id))!;
    expect(member.balance).toBe(25 + 20);
    expect(member.tier?.name.en).toBe('Silver');
    // A refund of half the lamp order takes half its points back; then the rest.
    await refund(marketer, person.id, `O-${tag}-2`, '500.00');
    await run();
    expect((await memberOf(marketer, person.id))!.balance).toBe(35);
    await refund(marketer, person.id, `O-${tag}-2`, '500.00');
    await run();
    member = (await memberOf(marketer, person.id))!;
    expect(member.balance).toBe(25);
    const ledger = (await marketer.get(`/v1/loyalty/members/${member.id}`).expect(200)).body.ledger;
    // Newest first: the two refunds, then the two earnings (one run may process the two orders in either order).
    const lines = ledger.map((entry: { kind: string; points: number }) => `${entry.kind}:${entry.points}`);
    expect(lines.slice(0, 2)).toEqual(['reverse:-10', 'reverse:-10']);
    expect([...lines.slice(2)].sort()).toEqual(['earn:20', 'earn:25']);
    expect(ledger[2].expiresAt).not.toBeNull();
    expect(ledger[3].expiresAt).not.toBeNull();
    // The API role cannot change or delete ledger rows.
    await expect(asAdmin(async (client) => {
      await client.query(`SET ROLE whinmkt_app`);
      try {
        await client.query(`SELECT set_config('app.tenant_id', $1, false)`, [LOTUS_ID]);
        await client.query(`UPDATE loyalty.ledger SET points = 1 WHERE member_id = $1`, [member.id]);
      } finally {
        await client.query(`RESET ROLE`);
      }
    })).rejects.toThrow(/permission denied/);
    await marketer.put(`/v1/loyalty/rules/${rule.id}`).send({ name: `Lamps ${tag}`, kind: 'product', matchField: 'item', matchText: `lamp-${tag}`, points: 0, multiplier: '2', active: false }).expect(200);
    const audit = await asAdmin(async (client) => (await client.query<{ action: string }>(`SELECT action FROM audit.entries WHERE record_type = 'loyalty_rule' AND record_id = $1 ORDER BY occurred_at`, [rule.id])).rows.map((row) => row.action));
    expect(audit).toEqual(['create', 'update']);
  });

  it("an order number is the contact's own: the same number for two contacts earns twice; another contact's refund takes nothing", async () => {
    const first = await newContact(owner);
    const second = await newContact(owner);
    const stranger = await newContact(owner);
    const order = `SAME-${tag}`;
    await buy(owner, first.id, order, '3000.00');
    await buy(owner, second.id, order, '2000.00');
    await run();
    expect((await memberOf(owner, first.id))!.balance).toBe(30);
    expect((await memberOf(owner, second.id))!.balance).toBe(20);
    // A refund recorded on another contact with that order number touches nobody else's points.
    await refund(owner, stranger.id, order, '3000.00');
    await run();
    expect((await memberOf(owner, first.id))!.balance).toBe(30);
    expect((await memberOf(owner, second.id))!.balance).toBe(20);
    expect(await memberOf(owner, stranger.id)).toBeNull();
    // The second contact's own refund takes back only their points.
    await refund(owner, second.id, order, '2000.00');
    await run();
    expect((await memberOf(owner, second.id))!.balance).toBe(0);
    expect((await memberOf(owner, first.id))!.balance).toBe(30);
    const keys = await asAdmin(async (client) => (await client.query<{ idem_key: string }>(`SELECT idem_key FROM loyalty.ledger WHERE kind = 'earn' AND source_ref LIKE $1 ORDER BY idem_key`, [`%:order:${order}`])).rows.map((row) => row.idem_key));
    expect(keys.sort()).toEqual([`mkt:${first.id}:order:${order}:earn`, `mkt:${second.id}:order:${order}:earn`].sort());
  });

  it('tiers: points in the period move a member up with the multiplier; the tier message is marketing (consent)', async () => {
    const person = await newContact(owner);
    await owner.post(`/v1/contacts/${person.id}/consent`).send({ purpose: 'email', status: 'given', source: 'manual' }).expect(201);
    await buy(owner, person.id, `T-${tag}-1`, '210000.00');
    await run();
    const member = (await memberOf(owner, person.id))!;
    expect(member.tier?.name.en).toBe('Gold');
    expect(member.balance).toBe(2100);
    // Gold earns × 1.5.
    await buy(owner, person.id, `T-${tag}-2`, '1000.00');
    await run();
    expect((await memberOf(owner, person.id))!.balance).toBe(2115);
    const messages = (await owner.get(`/v1/loyalty/members/${member.id}`).expect(200)).body.messages;
    expect(messages).toEqual([expect.objectContaining({ kind: 'tier_changed' })]);
    const timeline = (await owner.get(`/v1/contacts/${person.id}/events`).expect(200)).body.items.map((event: { type: string }) => event.type);
    expect(timeline).toContain('loyalty_tier_changed');
  });

  it('fixed expiry at the company-local day: a warning first, then the points go (first in, first out)', async () => {
    const person = await newContact(owner);
    await buy(owner, person.id, `X-${tag}-1`, '50000.00');
    await run();
    const member = (await memberOf(owner, person.id))!;
    expect(member.balance).toBe(500);
    const detail = (await owner.get(`/v1/loyalty/members/${member.id}`).expect(200)).body;
    const expires = new Date(detail.ledger[0].expiresAt);
    // 20 days before: a warning (once).
    await asAdmin((client) => client.query(`UPDATE loyalty.programmes SET daily_run_on = NULL WHERE tenant_id = $1`, [LOTUS_ID]));
    await run(LOTUS_ID, new Date(expires.getTime() - 20 * 86_400_000));
    const warned = (await owner.get(`/v1/loyalty/members/${member.id}`).expect(200)).body.messages;
    expect(warned.filter((m: { kind: string }) => m.kind === 'points_expiring')).toHaveLength(1);
    // The day after: expired.
    await asAdmin((client) => client.query(`UPDATE loyalty.programmes SET daily_run_on = NULL WHERE tenant_id = $1`, [LOTUS_ID]));
    await run(LOTUS_ID, new Date(expires.getTime() + 60_000));
    expect((await memberOf(owner, person.id))!.balance).toBe(0);
    await asAdmin((client) => client.query(`UPDATE loyalty.programmes SET daily_run_on = NULL WHERE tenant_id = $1`, [LOTUS_ID]));
    await run(LOTUS_ID, new Date(expires.getTime() + 2 * 86_400_000));
    const ledger = (await owner.get(`/v1/loyalty/members/${member.id}`).expect(200)).body.ledger;
    expect(ledger.filter((entry: { kind: string }) => entry.kind === 'expire')).toEqual([expect.objectContaining({ points: -500 })]);
    // Seeded members' points went too in that run: put the tiers back as they were for the later tests.
    await asAdmin(async (client) => {
      for (const one of lotusSnapshot) await client.query(`UPDATE loyalty.members SET tier_id = $2 WHERE id = $1`, [one.id, one.tier_id]);
      await client.query(`DELETE FROM loyalty.ledger WHERE kind = 'expire' AND member_id IN (SELECT id FROM loyalty.members WHERE sample)`);
      await client.query(`UPDATE loyalty.programmes SET daily_run_on = $2 WHERE tenant_id = $1`, [LOTUS_ID, new Date().toISOString().slice(0, 10)]);
    });
  });

  // ------------------------------------------------------------------ M15-02

  it('rewards: a single-use code by email, not enough points, two at once, used once, cancelled gives points back', async () => {
    const reward = (await marketer.post('/v1/loyalty/rewards').send({ name: { en: `Mug ${tag}` }, pointsCost: 30, kind: 'fixed', value: '250', stock: 5, codeValidDays: 30 }).expect(201)).body;
    const person = await newContact(marketer);
    await buy(marketer, person.id, `R-${tag}-1`, '4500.00');
    await run();
    const member = (await memberOf(marketer, person.id))!;
    expect(member.balance).toBe(45);
    // Two at once with points for one: exactly one succeeds.
    const both = await Promise.all([marketer.post(`/v1/loyalty/members/${member.id}/redeem`).send({ rewardId: reward.id }), marketer.post(`/v1/loyalty/members/${member.id}/redeem`).send({ rewardId: reward.id })]);
    expect(both.map((answer) => answer.status).sort()).toEqual([201, 409]);
    const made = both.find((answer) => answer.status === 201)!.body;
    expect(made).toMatchObject({ delivery: 'code', status: 'issued', balance: 15 });
    expect(made.code).toMatch(/^LOY-[A-Z2-9]{8}$/);
    expect(both.find((answer) => answer.status === 409)!.body.error.code).toBe('loyalty_not_enough_points');
    const mail = emailsTo(person.email).at(-1)!;
    expect(String(mail.message.text)).toContain(made.code);
    await viewer.post(`/v1/loyalty/members/${member.id}/redeem`).send({ rewardId: reward.id }).expect(403);
    // The code: checked, used once.
    expect((await marketer.get(`/v1/loyalty/codes/${made.code}`).expect(200)).body).toMatchObject({ status: 'issued', value: '250.00' });
    await marketer.post('/v1/loyalty/codes/use').send({ code: made.code, orderRef: 'POS-1' }).expect(200);
    expect((await marketer.post('/v1/loyalty/codes/use').send({ code: made.code }).expect(400)).body.error.fields[0].code).toBe('loyalty_code_unknown');
    await marketer.post(`/v1/loyalty/redemptions/${made.id}/cancel`).expect(409);
    // Another, cancelled: points back.
    await buy(marketer, person.id, `R-${tag}-2`, '3000.00');
    await run();
    const second = (await marketer.post(`/v1/loyalty/members/${member.id}/redeem`).send({ rewardId: reward.id }).expect(201)).body;
    await marketer.post(`/v1/loyalty/redemptions/${second.id}/cancel`).expect(200);
    expect((await memberOf(marketer, person.id))!.balance).toBe(45);
    // A code past its date (not yet marked expired by the daily run) cannot be cancelled (WD-210).
    const third = (await marketer.post(`/v1/loyalty/members/${member.id}/redeem`).send({ rewardId: reward.id }).expect(201)).body;
    await asAdmin((client) => client.query(`UPDATE loyalty.redemptions SET expires_at = now() - interval '1 minute' WHERE id = $1`, [third.id]));
    expect((await marketer.post(`/v1/loyalty/redemptions/${third.id}/cancel`).expect(409)).body.error.code).toBe('loyalty_redemption_not_cancellable');
    expect((await memberOf(marketer, person.id))!.balance).toBe(15);
    // A reward above the member's tier is not available.
    const tiers = (await owner.get('/v1/loyalty').expect(200)).body.tiers;
    const goldOnly = (await marketer.post('/v1/loyalty/rewards').send({ name: { en: `Gold gift ${tag}` }, pointsCost: 1, kind: 'fixed', value: '10', minTierId: tiers[1].id }).expect(201)).body;
    expect((await marketer.post(`/v1/loyalty/members/${member.id}/redeem`).send({ rewardId: goldOnly.id }).expect(409)).body.error.code).toBe('loyalty_reward_unavailable');
    const timeline = (await marketer.get(`/v1/contacts/${person.id}/events`).expect(200)).body.items.map((event: { type: string }) => event.type);
    expect(timeline).toContain('loyalty_reward_redeemed');
  });

  it('WHIN-Finance as the source: MKT purchases stop earning, paid invoices earn, credit notes take back, rewards become credit notes', async () => {
    const person = await newContact(desert);
    // Not connected: the switch is refused.
    await asAdmin((client) => client.query(`UPDATE integrations.connections SET status = 'not_connected' WHERE tenant_id = $1 AND system = 'finance'`, [DESERT_BLOOM_ID]));
    expect((await desert.post('/v1/loyalty/programme/source').send({ source: 'finance' }).expect(409)).body.error.code).toBe('loyalty_finance_not_connected');
    // An MKT purchase before the switch still counts.
    await buy(desert, person.id, `F-${tag}-1`, '200.00', {}, 'AED');
    await desert.put('/v1/integrations/finance').send({ mode: 'mock', apiKey: FINANCE_KEY }).expect(200);
    await asAdmin((client) => client.query(`UPDATE integrations.connections SET status = 'connected' WHERE tenant_id = $1 AND system = 'finance'`, [DESERT_BLOOM_ID]));
    await marketer.post('/v1/loyalty/programme/source').send({ source: 'finance' }).expect(403);
    const switched = (await desert.post('/v1/loyalty/programme/source').send({ source: 'finance' }).expect(200)).body;
    expect(switched.source).toBe('finance');
    expect((await memberOf(desert, person.id))!.balance).toBe(20);
    // After the cut-over: an MKT purchase earns nothing (never both)…
    await buy(desert, person.id, `F-${tag}-2`, '500.00', {}, 'AED');
    // …a paid Finance invoice for the same person does.
    // The company's own day (Desert Bloom is in Dubai): an invoice dated by the UTC day is "before the cut-over" just after local midnight.
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date());
    const invoice = { id: `loy-${tag}-inv`, number: `INV-${tag}`, status: 'paid', date: today, total: { amount: '1500.00', currency: 'AED' }, subtotal: { amount: '1428.57', currency: 'AED' }, tax: { label: 'VAT', rate: '5', amount: { amount: '71.43', currency: 'AED' } }, costCentreCode: null, marketingReference: null, updatedAt: new Date().toISOString(), customerId: 'cust-1', contactEmail: person.email.toUpperCase(), amountDue: { amount: '0', currency: 'AED' } };
    const old = { ...invoice, id: `loy-${tag}-old`, number: `INV-${tag}-OLD`, date: '2026-01-05' };
    // The mock fills in its sample records on first use: let it, before adding ours (other tests read them).
    await (await app.get(IntegrationsService).finance(DESERT_BLOOM_ID)).listInvoices(null, 1);
    await asAdmin(async (client) => {
      for (const record of [invoice, old]) await client.query(`INSERT INTO integrations.mock_records (tenant_id, system, kind, external_id, data) VALUES ($1, 'finance', 'invoice', $2, $3)`, [DESERT_BLOOM_ID, record.id, JSON.stringify(record)]);
    });
    await run(DESERT_BLOOM_ID);
    await run(DESERT_BLOOM_ID); // again: nothing twice
    expect((await memberOf(desert, person.id))!.balance).toBe(20 + 150);
    // A credit note for a third of the invoice takes a third back.
    await asAdmin((client) => client.query(`INSERT INTO integrations.mock_records (tenant_id, system, kind, external_id, data) VALUES ($1, 'finance', 'credit_note', $2, $3)`, [DESERT_BLOOM_ID, `loy-${tag}-cn`, JSON.stringify({ id: `loy-${tag}-cn`, number: 'CN-1', status: 'posted', reference: 'x', customerId: 'cust-1', invoiceId: invoice.id, reason: 'Returned', amount: { amount: '500.00', currency: 'AED' }, createdAt: new Date().toISOString() })]));
    await run(DESERT_BLOOM_ID);
    const member = (await memberOf(desert, person.id))!;
    expect(member.balance).toBe(20 + 100);
    // Rewards: a fixed one becomes a credit note in Finance; a percentage one is refused while linked.
    const rewards = (await desert.get('/v1/loyalty').expect(200)).body.rewards;
    const percent = rewards.find((reward: { kind: string }) => reward.kind === 'percent');
    expect((await desert.post(`/v1/loyalty/members/${member.id}/redeem`).send({ rewardId: percent.id }).expect(409)).body.error.code).toBe('loyalty_reward_needs_fixed_value');
    const voucher = (await desert.post('/v1/loyalty/rewards').send({ name: { ar: 'قسيمة', en: 'Voucher' }, pointsCost: 100, kind: 'fixed', value: '25' }).expect(201)).body;
    const made = (await desert.post(`/v1/loyalty/members/${member.id}/redeem`).send({ rewardId: voucher.id }).expect(201)).body;
    expect(made).toMatchObject({ delivery: 'credit_note', status: 'issued', code: null, balance: 20 });
    expect(made.creditNote).toMatch(/^CN-MOCK-/);
    // A reward whose credit note was made cannot be cancelled; one still waiting for it can (points back).
    await desert.post(`/v1/loyalty/redemptions/${made.id}/cancel`).expect(409);
    await asAdmin((client) => client.query(`UPDATE loyalty.redemptions SET status = 'pending_credit_note', credit_note_number = NULL WHERE id = $1`, [made.id]));
    await desert.post(`/v1/loyalty/redemptions/${made.id}/cancel`).expect(200);
    expect((await memberOf(desert, person.id))!.balance).toBe(120);
    // Back to WHIN-MKT purchases (a new cut-over).
    await desert.post('/v1/loyalty/programme/source').send({ source: 'mkt' }).expect(200);
    // A credit note still takes points back while WHIN-MKT is the source (WD-206): 150 AED of the invoice.
    await asAdmin((client) => client.query(`INSERT INTO integrations.mock_records (tenant_id, system, kind, external_id, data) VALUES ($1, 'finance', 'credit_note', $2, $3)`, [DESERT_BLOOM_ID, `loy-${tag}-cn2`, JSON.stringify({ id: `loy-${tag}-cn2`, number: 'CN-2', status: 'posted', reference: 'y', customerId: 'cust-1', invoiceId: invoice.id, reason: 'Returned', amount: { amount: '150.00', currency: 'AED' }, createdAt: new Date().toISOString() })]));
    await run(DESERT_BLOOM_ID);
    await run(DESERT_BLOOM_ID);
    expect((await memberOf(desert, person.id))!.balance).toBe(105);
  });

  // ------------------------------------------------------------------ M15-03

  async function join(code: string, values: Record<string, unknown>) {
    const page = (await pub.get(`/v1/public/referrals/${code}?lang=en`).expect(200)).body;
    expect(page).toMatchObject({ brand: 'Lotus Home', programme: 'Lotus Rewards', friendPoints: 250 });
    expect(JSON.stringify(page)).not.toMatch(/Sharma|Singh|@/); // the referrer is never named
    const answer = await pub.post(`/v1/public/referrals/${code}/join`).send({ token: startToken(SECRET, `ref:${code}`, new Date(Date.now() - 10_000)), language: 'en', ...values });
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
    return answer;
  }

  it('referrals: the page, no consent from the link, both rewarded on the first purchase, self-referral refused, the report', async () => {
    // The database's own clock (the audit time is set there; the test machine's clock may differ).
    const since = (await asAdmin((client) => client.query<{ now: Date }>('SELECT now()'))).rows[0]!.now;
    const referrer = await newContact(owner);
    await buy(owner, referrer.id, `RF-${tag}-0`, '100.00');
    await run();
    const referrerMember = (await memberOf(owner, referrer.id))!;
    const detail = (await owner.get(`/v1/loyalty/members/${referrerMember.id}`).expect(200)).body;
    const code = detail.referral.code as string;
    // The member's short link (M11) leads to the referral page.
    const linked = await marketer.post(`/v1/loyalty/members/${referrerMember.id}/referral-link`);
    expect(linked.status, JSON.stringify(linked.body)).toBe(200);
    const link = linked.body;
    expect(link.shortUrl).toMatch(/\/l\/[A-Za-z0-9]{7}$/);
    expect((await marketer.post(`/v1/loyalty/members/${referrerMember.id}/referral-link`).expect(200)).body.shortUrl).toBe(link.shortUrl);
    await pub.get('/v1/public/referrals/AAAAAAAAAA').expect(404);
    // A friend joins without ticking the box: a contact, no consent.
    const friendEmail = `friend.${tag}@example.in`;
    expect((await join(code, { firstName: 'Kiran', lastName: 'Rao', email: friendEmail, device: `dev-${tag}-1` })).body).toEqual({ status: 'thanks' });
    const friend = await asAdmin(async (client) => (await client.query<{ id: string }>(`SELECT id FROM contacts.contacts WHERE tenant_id = $1 AND email = $2`, [LOTUS_ID, friendEmail])).rows[0]!);
    expect(await asAdmin(async (client) => (await client.query(`SELECT 1 FROM contacts.consent_records WHERE contact_id = $1`, [friend.id])).rowCount)).toBe(0);
    // The referrer's own email: refused quietly (no new contact, nothing to reward).
    expect((await join(code, { firstName: 'Self', email: referrer.email })).body).toEqual({ status: 'thanks' });
    // The friend's first purchase rewards both; a second one does not again.
    await buy(owner, friend.id, `RF-${tag}-1`, '2000.00');
    await run();
    await buy(owner, friend.id, `RF-${tag}-2`, '2000.00');
    await run();
    expect((await memberOf(owner, referrer.id))!.balance).toBe(1 + 500);
    expect((await memberOf(owner, friend.id))!.balance).toBe(20 + 20 + 250);
    const report = (await owner.get('/v1/loyalty/referrals').expect(200)).body;
    const row = report.items.find((item: { friend: { contactId: string } }) => item.friend.contactId === friend.id);
    expect(row).toMatchObject({ status: 'rewarded', via: 'link', referrer: { memberId: referrerMember.id }, friend: { name: 'Kiran Rao' }, purchase: { amount: '2000.00', currency: 'INR' } });
    expect(report.totals.rewarded).toBeGreaterThanOrEqual(2);
    // Viewer: the report without names.
    const seen = (await viewer.get('/v1/loyalty/referrals').expect(200)).body;
    expect(seen.items.every((item: { friend: { name: string | null } }) => item.friend.name === null)).toBe(true);
    // Someone who already bought cannot be referred by staff.
    expect((await marketer.post('/v1/loyalty/referrals').send({ code, contactId: referrer.id }).expect(400)).body.error.fields[0].code).toBe('loyalty_referral_not_allowed');
    const refused = await asAdmin(async (client) => (await client.query<{ after: { reason: string } }>(`SELECT after FROM audit.entries WHERE record_type = 'loyalty_referral' AND action = 'refuse' AND occurred_at >= $1`, [since])).rows.map((r) => r.after.reason));
    expect(refused).toEqual(expect.arrayContaining(['existing_contact', 'self_referral']));
  });

  it('referral fraud checks: the same device is flagged and waits for review; a refund in time takes both rewards back', async () => {
    const referrer = await newContact(owner);
    await buy(owner, referrer.id, `FR-${tag}-0`, '100.00');
    await run();
    const referrerMember = (await memberOf(owner, referrer.id))!;
    const code = (await owner.get(`/v1/loyalty/members/${referrerMember.id}`).expect(200)).body.referral.code as string;
    const device = `dev-${tag}-same`;
    const emails = [`a.${tag}@example.in`, `b.${tag}@example.in`];
    await join(code, { firstName: 'Asha', lastName: 'One', email: emails[0], device });
    await join(code, { firstName: 'Bela', lastName: 'Two', email: emails[1], device });
    const [first, second] = await asAdmin(async (client) => (await client.query<{ id: string }>(`SELECT id FROM contacts.contacts WHERE tenant_id = $1 AND email = ANY($2::text[]) ORDER BY email`, [LOTUS_ID, emails])).rows);
    await buy(owner, first!.id, `FR-${tag}-1`, '1000.00');
    await buy(owner, second!.id, `FR-${tag}-2`, '1000.00');
    await run();
    const report = (await owner.get('/v1/loyalty/referrals?status=flagged').expect(200)).body;
    const flagged = report.items.find((item: { friend: { contactId: string } }) => item.friend.contactId === second!.id);
    expect(flagged).toMatchObject({ status: 'flagged', flags: expect.arrayContaining(['same_device']) });
    expect((await memberOf(owner, second!.id))!.balance).toBe(10);
    // Review: Owner approves (Marketer cannot).
    await marketer.post(`/v1/loyalty/referrals/${flagged.id}/approve`).expect(403);
    await owner.post(`/v1/loyalty/referrals/${flagged.id}/approve`).expect(200);
    await owner.post(`/v1/loyalty/referrals/${flagged.id}/approve`).expect(409);
    expect((await memberOf(owner, second!.id))!.balance).toBe(10 + 250);
    expect((await memberOf(owner, referrer.id))!.balance).toBe(1 + 500 + 500);
    // The first friend returns the purchase within 14 days: both rewards (and the purchase points) go.
    await refund(owner, first!.id, `FR-${tag}-1`, '1000.00');
    await run();
    expect((await memberOf(owner, first!.id))!.balance).toBe(0);
    expect((await memberOf(owner, referrer.id))!.balance).toBe(1 + 500);
    const after = (await owner.get('/v1/loyalty/referrals?status=reversed').expect(200)).body.items;
    expect(after.some((item: { friend: { contactId: string } }) => item.friend.contactId === first!.id)).toBe(true);
    // Another company's referral cannot be reviewed.
    await desert.post(`/v1/loyalty/referrals/${flagged.id}/reject`).expect(404);
    void randomUUID;
  });
});
