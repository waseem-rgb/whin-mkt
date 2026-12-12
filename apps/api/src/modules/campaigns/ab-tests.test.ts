// M04-05: A/B tests — the split (exact tenths, totals exactly 100), one variable per test, the
// metric per channel (no "open" on WhatsApp or SMS), the maths on known values (two-proportion
// z-test, chi-square for 3–4 variants, sample size), the deterministic mock results, and over the
// API: quiet-hours and content-check refusals, re-approval on an approved campaign (wave-1 rules),
// lock after start, the scheduler at a time-zone boundary (idempotent), winner by the maths and by
// each fallback (ask a person through the Inbox), the recorded send to the rest, audit, Viewer
// read-only, agency brand scope and company isolation.
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Database } from '../../database/database.js';
import { AGENCY, DESERT_BLOOM_ID, DESERT_OWNER, LOTUS_ID, LOTUS_MANAGER, LOTUS_MARKETER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { abDigest } from './ab-digest.js';
import { MockResultsSource, readHandResults, seeded } from './ab-results.js';
import { type AbDefinition, definitionProblems, groupSizes, percentText, readAbInput, splitTotalsHundred, tenthsOf } from './ab-rules.js';
import { chiSquareP, chiSquareTest, ratePercent, sampleSizePerVariant, twoProportionZ, verdict } from './ab-stats.js';
import { AbTestsService } from './ab-tests.service.js';

const VIP_LIST = '5e900000-0000-4000-8000-100000000010';
const DIWALI = 'ca400000-0000-4000-8000-100000000001';
const REPUBLIC = 'ca400000-0000-4000-8000-100000000002';
const RAMADAN = 'ca400000-0000-4000-8000-200000000001';
const GIFT_TEST = 'ab500000-0000-4000-8000-100000000001';
const OFFER_TEST = 'ab500000-0000-4000-8000-100000000002';
const unique = () => Math.random().toString(36).slice(2, 7);
/** A day in India's time zone, `days` from today. */
const istDay = (days: number) => new Date(Date.now() + 5.5 * 3_600_000 + days * 86_400_000).toISOString().slice(0, 10);

const base: AbDefinition = {
  name: 'Subject test',
  delivery: 'practice',
  method: 'fixed',
  plannedPerVariant: null,
  bandit: false,
  variable: 'subject',
  channel: 'email',
  activityId: null,
  metric: 'open',
  testPercent: '20',
  waitHours: 4,
  fallback: 'ask_person',
  startsAt: '2027-01-05T10:00',
  variants: [
    { share: '50', subject: 'Hello', content: 'Same body. Unsubscribe any time.', offer: '', sendAt: null },
    { share: '50', subject: 'Hi there', content: 'Same body. Unsubscribe any time.', offer: '', sendAt: null },
  ],
};
const codes = (problems: { field: string; code: string }[]) => problems.map((p) => `${p.field}:${p.code}`);

describe('A/B test rules (M04-05)', () => {
  it('the split: exact tenths, shares above 0, totalling exactly 100; the test group 1 % to 90 %', () => {
    expect(tenthsOf('12.5')).toBe(125);
    expect(tenthsOf(33)).toBe(330);
    expect(tenthsOf('50.05')).toBeNull();
    expect(tenthsOf('1e2')).toBeNull();
    expect(percentText(125)).toBe('12.5');
    expect(percentText(500)).toBe('50');
    expect(splitTotalsHundred(['33.3', '33.3', '33.4'])).toBe(true);
    expect(splitTotalsHundred(['33.3', '33.3', '33.3'])).toBe(false);
    expect(splitTotalsHundred(['60', '40.1'])).toBe(false);
    expect(splitTotalsHundred(['100', '0'])).toBe(false);
    const problems: { field: string; code: string }[] = [];
    readAbInput({ testPercent: '0.5', waitHours: 169, variants: [{ share: '100', content: 'x' }] }, problems as never);
    expect(codes(problems)).toEqual(['testPercent:ab_test_percent', 'waitHours:ab_wait_hours', 'variants:ab_variant_count']);
    const more: { field: string; code: string }[] = [];
    const read = readAbInput({ testPercent: 12.5, waitHours: 24, variants: [{ share: '50.25', content: 'a' }, { share: '49.75', content: 'b', extra: 1 }] }, more as never);
    expect(read.testPercent).toBe('12.5');
    expect(codes(more)).toEqual(['variants.0.share:ab_share_invalid', 'variants.1:field_invalid']);
    expect(codes(definitionProblems({ ...base, variants: [{ ...base.variants[0]!, share: '60' }, base.variants[1]!] }))).toEqual(['variants:ab_split_total']);
  });

  it('one variable per test; metric and variable must suit the channel', () => {
    expect(definitionProblems(base)).toEqual([]);
    expect(codes(definitionProblems({ ...base, channel: 'whatsapp' }))).toEqual(['metric:ab_metric_open_channel', 'variable:ab_subject_channel']);
    expect(codes(definitionProblems({ ...base, channel: 'sms', metric: 'click', variable: 'content', variants: base.variants.map((v, i) => ({ ...v, subject: '', content: `Text ${i}. Reply STOP` })) }))).toEqual([]);
    // Two things differ (subject and content): refused.
    expect(codes(definitionProblems({ ...base, variants: [base.variants[0]!, { ...base.variants[1]!, content: 'Other body' }] }))).toEqual(['variants:ab_one_variable']);
    // The tested thing is the same: refused.
    expect(codes(definitionProblems({ ...base, variants: [base.variants[0]!, { ...base.variants[1]!, subject: 'HELLO' }] }))).toEqual(['variants:ab_variants_same']);
    // Send-time test: each variant its own time, no start of its own needed.
    const timed: AbDefinition = { ...base, variable: 'send_time', startsAt: null, variants: base.variants.map((v, i) => ({ ...v, subject: 'Same', sendAt: `2027-01-05T1${i}:00` })) };
    expect(definitionProblems(timed)).toEqual([]);
    expect(codes(definitionProblems({ ...timed, variants: timed.variants.map((v) => ({ ...v, sendAt: null })) }))).toEqual(['variants.0.sendAt:field_required', 'variants.1.sendAt:field_required']);
    expect(codes(definitionProblems({ ...base, startsAt: null }))).toEqual(['startsAt:field_required']);
  });

  it('group sizes are whole people; the rest get the winner', () => {
    expect(groupSizes(10_000, '20', ['50', '50'])).toEqual({ test: 2000, perVariant: [1000, 1000], rest: 8000 });
    expect(groupSizes(1001, '12.5', ['33.3', '33.3', '33.4'])).toEqual({ test: 123, perVariant: [41, 41, 41], rest: 878 });
  });

  it('the maths on known values: two-proportion z-test, chi-square (df 1–3), sample size', () => {
    const z = twoProportionZ(200, 1000, 250, 1000)!;
    expect(z.z).toBeCloseTo(2.677397763, 6);
    expect(z.p).toBeCloseTo(0.0074196493, 6);
    expect(twoProportionZ(77, 350, 112, 350)!.p).toBeCloseTo(0.0028851032, 6);
    expect(twoProportionZ(10, 100, 10, 100)).toEqual({ z: 0, p: 1 });
    expect(chiSquareP(3.841459, 1)).toBeCloseTo(0.05, 6);
    expect(chiSquareP(5.991465, 2)).toBeCloseTo(0.05, 6);
    expect(chiSquareP(7.814728, 3)).toBeCloseTo(0.05, 6);
    const three = chiSquareTest([{ successes: 100, trials: 1000 }, { successes: 120, trials: 1000 }, { successes: 150, trials: 1000 }])!;
    expect(three.statistic).toBeCloseTo(11.7151371904, 6);
    expect(three.df).toBe(2);
    expect(three.p).toBeCloseTo(0.0028581846, 6);
    // With two groups chi-square is z squared.
    expect(chiSquareTest([{ successes: 200, trials: 1000 }, { successes: 250, trials: 1000 }])!.statistic).toBeCloseTo(z.z ** 2, 9);
    expect(sampleSizePerVariant(0.1, 0.12)).toBe(3841);
    expect(sampleSizePerVariant(0.1, 0.1)).toBeNull();
    expect(ratePercent(77, 350)).toBe('22.0');
    expect(ratePercent(1, 3)).toBe('33.3');
    expect(ratePercent(0, 0)).toBeNull();
  });

  it('the verdict in plain terms: a likely-real winner, too early (with how many more), level, no data', () => {
    expect(verdict([{ label: 'A', sent: 350, successes: 77 }, { label: 'B', sent: 350, successes: 112 }])).toMatchObject({ kind: 'winner', leader: 'B', test: 'z' });
    expect(verdict([{ label: 'A', sent: 630, successes: 41 }, { label: 'B', sent: 630, successes: 29 }])).toMatchObject({ kind: 'too_early', leader: 'A', needMore: 2270 - 630 });
    expect(verdict([{ label: 'A', sent: 500, successes: 25 }, { label: 'B', sent: 500, successes: 25 }])).toMatchObject({ kind: 'too_early', leader: null, needMore: null });
    // Four variants: the variants differ overall (chi-square p ≈ 0.022) but the leader does not beat the runner-up yet.
    const four = verdict(['A', 'B', 'C', 'D'].map((label, i) => ({ label, sent: 500, successes: [50, 55, 60, 80][i]! })));
    expect(four).toMatchObject({ kind: 'too_early', leader: 'D', test: 'chi_square' });
    expect((four as { overallP: number }).overallP).toBeCloseTo(0.0217708655, 6);
    expect(verdict(['A', 'B', 'C'].map((label, i) => ({ label, sent: 1000, successes: [100, 120, 180][i]! })))).toMatchObject({ kind: 'winner', leader: 'C', test: 'chi_square' });
    expect(verdict([{ label: 'A', sent: 0, successes: 0 }, { label: 'B', sent: 10, successes: 1 }])).toEqual({ kind: 'no_data' });
  });

  it('mock results are deterministic per test, with no "opened" on WhatsApp; hand entry is checked', () => {
    const source = new MockResultsSource();
    const request = { testId: 'ab500000-0000-4000-8000-1', channel: 'email' as const, perVariant: [1000, 1000], labels: ['A', 'B'] };
    expect(source.results(request)).toEqual(source.results(request));
    expect(source.results({ ...request, testId: 'other' })).not.toEqual(source.results(request));
    expect(source.results({ ...request, channel: 'whatsapp' }).every((r) => r.opens === null)).toBe(true);
    expect(seeded('x')()).toBe(seeded('x')());
    const problems: { field: string; code: string }[] = [];
    readHandResults([{ sent: 10, opens: 3, clicks: 11, orders: 1 }, { sent: 10, opens: 2, clicks: 1, orders: 0 }], 'sms', ['A', 'B'], problems as never);
    expect(codes(problems)).toEqual(['variants.0.opens:ab_metric_open_channel', 'variants.0.clicks:ab_result_over_sent', 'variants.1.opens:ab_metric_open_channel']);
  });

  it('the digest names every test and variant (what the approver reads)', () => {
    const text = abDigest([{ ...base, variants: base.variants.map((v, i) => ({ ...v, label: 'AB'[i]! })) }])!;
    expect(text).toContain('Test 1 · subject · email · open · 20% test group · 4 h');
    expect(text).toContain('A 50% · “Hello”');
    expect(abDigest([])).toBeNull();
  });
});

describe('A/B tests over the API (M04-05)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let manager: request.Agent;
  let marketer: request.Agent;
  let viewer: request.Agent;
  let agency: request.Agent;
  let desertOwner: request.Agent;
  let service: AbTestsService;
  const start = istDay(0);
  const tomorrow = istDay(1);
  const end = istDay(20);

  const rules = (body: Record<string, unknown>) => owner.put('/v1/campaigns/approval-rules').send(body).expect(200);
  async function campaign(agent: request.Agent, extra: Record<string, unknown> = {}) {
    const body = { name: `AB ${unique()}`, objective: 'sales', segmentIds: [VIP_LIST], channels: ['email', 'whatsapp', 'sms'], message: 'Brief', startsOn: start, endsOn: end, budget: '5000', ...extra };
    return (await agent.post('/v1/campaigns').send(body).expect(201)).body;
  }
  const test = (overrides: Record<string, unknown> = {}) => ({
    name: 'Subject line',
    // M27-01: these tests check the M04 behaviour (practice: nothing sent, simulated results).
    delivery: 'practice',
    variable: 'subject',
    channel: 'email',
    metric: 'open',
    testPercent: '20',
    waitHours: 4,
    startsAt: `${tomorrow}T10:00`,
    variants: [
      { share: '50', subject: 'Winter offers inside', content: 'Our winter range is here. Unsubscribe any time.' },
      { share: '50', subject: 'Your winter picks', content: 'Our winter range is here. Unsubscribe any time.' },
    ],
    ...overrides,
  });
  /** As the scheduler would after Schedule: Scheduled with a known audience (the sample lists are tiny). */
  const scheduledWith = (id: string, audience: number) => asAdmin((client) => client.query(`UPDATE campaigns.ab_tests SET status = 'scheduled', audience = $2 WHERE id = $1`, [id, audience]));
  const at = (local: string) => new Date(`${local}:00+05:30`);

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    service = app.get(AbTestsService);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    manager = await signedIn(app, mailer, LOTUS_MANAGER);
    marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    agency = await signedIn(app, mailer, AGENCY);
    desertOwner = await signedIn(app, mailer, DESERT_OWNER);
    await agency.put('/v1/session/company').send({ companyId: LOTUS_ID }).expect(200);
    await rules({ always: false, maxAudience: 5000, maxBudget: '100000' });
  });
  afterAll(async () => app?.close());

  it('the seeded Diwali tests: a finished subject test (B won, likely real) and a running WhatsApp offer test (too early)', async () => {
    const page = (await manager.get(`/v1/campaigns/${DIWALI}/ab-tests`).expect(200)).body;
    expect(page.items.map((t: { id: string }) => t.id)).toEqual([GIFT_TEST, OFFER_TEST]);
    const [gift, offer] = page.items;
    expect(gift).toMatchObject({ status: 'completed', metric: 'open', testPercent: '20', winner: { label: 'B', reason: 'significant' }, restStep: { count: 2800, recorded: true }, analysis: { kind: 'winner', leader: 'B' }, results: { source: 'mock' } });
    expect(gift.variants[1].result).toMatchObject({ sent: 350, opens: 112, rate: '32.0' });
    expect(gift.activity).toMatchObject({ name: 'Diwali gift guide email', type: 'email' });
    expect(offer).toMatchObject({ status: 'running', channel: 'whatsapp', metric: 'click', analysis: { kind: 'too_early', leader: 'A', needMore: 1640 }, can: { edit: false, pick: true, results: true } });
    expect(offer.variants[0].result.opens).toBeNull();
    // The running test is locked.
    expect((await manager.patch(`/v1/campaigns/${DIWALI}/ab-tests/${OFFER_TEST}`).send({ name: 'x' }).expect(409)).body.error.code).toBe('ab_test_locked');
  });

  it('creates a test; refuses a bad split, "open" on WhatsApp, a subject on SMS, quiet hours and text that fails the content checks', async () => {
    const c = await campaign(marketer);
    const created = (await marketer.post(`/v1/campaigns/${c.id}/ab-tests`).send(test()).expect(201)).body;
    expect(created).toMatchObject({ status: 'draft', testPercent: '20', fallback: 'ask_person', startsAt: `${tomorrow}T10:00`, decideAt: `${tomorrow}T14:00`, reapproval: false, can: { edit: true, schedule: true, pick: false } });
    expect(created.variants.map((v: { label: string }) => v.label)).toEqual(['A', 'B']);

    const split = await marketer.post(`/v1/campaigns/${c.id}/ab-tests`).send(test({ variants: [{ share: '33.3', subject: 'a', content: 'x' }, { share: '33.3', subject: 'b', content: 'x' }, { share: '33.3', subject: 'c', content: 'x' }] })).expect(400);
    expect(split.body.error.fields).toEqual([expect.objectContaining({ field: 'variants', code: 'ab_split_total' })]);
    const open = await marketer.post(`/v1/campaigns/${c.id}/ab-tests`).send(test({ channel: 'whatsapp', variable: 'content', variants: [{ share: '50', content: 'One' }, { share: '50', content: 'Two' }] })).expect(400);
    expect(open.body.error.fields[0]).toMatchObject({ field: 'metric', code: 'ab_metric_open_channel' });
    expect(open.body.error.fields[0].message).toContain('WhatsApp and SMS do not report opens');
    const subject = await marketer.post(`/v1/campaigns/${c.id}/ab-tests`).send(test({ channel: 'sms', metric: 'click' })).expect(400);
    expect(subject.body.error.fields.map((f: { code: string }) => f.code)).toContain('ab_subject_channel');
    // 22:00 in India is outside the promotional window (10:00–21:00) for WhatsApp.
    const quiet = await marketer.post(`/v1/campaigns/${c.id}/ab-tests`).send(test({ channel: 'whatsapp', variable: 'content', metric: 'click', startsAt: `${tomorrow}T22:00`, variants: [{ share: '50', content: 'Winter offers. Reply STOP to opt out.' }, { share: '50', content: 'New winter picks. Reply STOP to opt out.' }] })).expect(400);
    expect(quiet.body.error.fields).toEqual([expect.objectContaining({ field: 'startsAt', code: 'ab_quiet_hours' })]);
    expect(quiet.body.error.details.quietHours[0].message).toContain('10:00');
    // A send-time test: the variant set for 21:30 is refused, by its own field.
    const timed = await marketer.post(`/v1/campaigns/${c.id}/ab-tests`).send(test({ channel: 'sms', variable: 'send_time', metric: 'click', startsAt: null, variants: [{ share: '50', content: 'Sale today. Reply STOP to opt out.', sendAt: `${tomorrow}T11:00` }, { share: '50', content: 'Sale today. Reply STOP to opt out.', sendAt: `${tomorrow}T21:30` }] })).expect(400);
    expect(timed.body.error.fields).toEqual([expect.objectContaining({ field: 'variants.1.sendAt', code: 'ab_quiet_hours' })]);
    // Promotional SMS without opt-out text, and an absolute claim: the content checks block them.
    const blocked = await marketer.post(`/v1/campaigns/${c.id}/ab-tests`).send(test({ channel: 'sms', variable: 'content', metric: 'click', variants: [{ share: '50', content: 'Big winter sale today' }, { share: '50', content: 'Winter sale. Reply STOP to opt out.' }] })).expect(400);
    expect(blocked.body.error.fields).toEqual([expect.objectContaining({ field: 'variants.0.content', code: 'ab_content_blocked' })]);
    expect(blocked.body.error.details.contentChecks[0]).toMatchObject({ label: 'A', code: 'opt_out_missing' });
    const claim = await marketer.post(`/v1/campaigns/${c.id}/ab-tests`).send(test({ variants: [{ share: '50', subject: 'The best deals, guaranteed', content: 'Body. Unsubscribe any time.' }, { share: '50', subject: 'Winter deals', content: 'Body. Unsubscribe any time.' }] })).expect(400);
    expect(claim.body.error.fields[0]).toMatchObject({ field: 'variants.0.content', code: 'ab_content_blocked' });
    // Outside the campaign's dates, a channel the campaign lacks, an activity on another channel.
    expect((await marketer.post(`/v1/campaigns/${c.id}/ab-tests`).send(test({ startsAt: `${istDay(30)}T10:00` })).expect(409)).body.error.code).toBe('activity_outside_campaign');
    expect((await marketer.post(`/v1/campaigns/${c.id}/ab-tests`).send(test({ channel: 'push' })).expect(409)).body.error.code).toBe('activity_channel_not_on_campaign');
    const wa = (await marketer.post(`/v1/campaigns/${c.id}/activities`).send({ type: 'whatsapp', name: 'WA', startsAt: `${tomorrow}T12:00`, endsAt: `${tomorrow}T12:30` }).expect(201)).body;
    expect((await marketer.post(`/v1/campaigns/${c.id}/ab-tests`).send(test({ activityId: wa.id })).expect(400)).body.error.fields[0].code).toBe('ab_activity_channel');
    // On its activity, the test starts at the activity's time unless another is given.
    const onActivity = (await marketer.post(`/v1/campaigns/${c.id}/ab-tests`).send(test({ channel: 'whatsapp', variable: 'offer', metric: 'order', activityId: wa.id, startsAt: null, variants: [{ share: '60', content: 'Offer inside. Reply STOP to opt out.', offer: '20% off' }, { share: '40', content: 'Offer inside. Reply STOP to opt out.', offer: 'Free delivery' }] })).expect(201)).body;
    expect(onActivity).toMatchObject({ startsAt: `${tomorrow}T12:00`, activity: { id: wa.id, type: 'whatsapp' } });
    expect((await marketer.post(`/v1/campaigns/${c.id}/ab-tests`).send(test({ waitHours: 24 * 7 })).expect(201)).body.decideAt).toBe(`${istDay(8)}T10:00`);
    expect((await marketer.post(`/v1/campaigns/${c.id}/ab-tests`).send({ ...test(), extra: 1 }).expect(400)).body.error.fields[0].field).toBe('extra');
    // Every write is audited and logged on the campaign.
    await marketer.patch(`/v1/campaigns/${c.id}/ab-tests/${created.id}`).send({ testPercent: '12.5' }).expect(200);
    const audit = await asAdmin((client) => client.query(`SELECT action FROM audit.entries WHERE record_type = 'ab_test' AND record_id = $1 ORDER BY seq`, [created.id]));
    expect(audit.rows.map((row) => row.action)).toEqual(['create', 'update']);
    const log = (await marketer.get(`/v1/campaigns/${c.id}/activity`).expect(200)).body.items.map((i: { event: string }) => i.event);
    expect(log).toEqual(expect.arrayContaining(['ab_test_added', 'ab_test_changed']));
  });

  it('a change after approval follows the wave-1 rules: back to the approver with the variants; waiting → Draft; within the rules → a new version', async () => {
    await rules({ always: true, maxAudience: null, maxBudget: null });
    const c = await campaign(manager);
    const waiting = (await manager.post(`/v1/campaigns/${c.id}/submit`).expect(200)).body;
    await owner.post(`/v1/inbox/${waiting.inboxRequestId}/approve`).send({}).expect((res) => expect(res.status).toBeLessThan(300));
    expect((await manager.get(`/v1/campaigns/${c.id}`).expect(200)).body).toMatchObject({ status: 'running', version: 1 });
    const added = (await manager.post(`/v1/campaigns/${c.id}/ab-tests`).send(test()).expect(201)).body;
    expect(added.reapproval).toBe(true);
    const again = (await manager.get(`/v1/campaigns/${c.id}`).expect(200)).body;
    expect(again).toMatchObject({ status: 'awaiting_approval', version: 2 });
    const item = (await owner.get(`/v1/inbox/${again.inboxRequestId}`).expect(200)).body;
    expect(JSON.stringify(item.reasons)).toContain('campaign_change');
    expect(item.after.abTests).toContain('Winter offers inside');
    // A test cannot be scheduled while its campaign waits.
    expect((await manager.post(`/v1/campaigns/${c.id}/ab-tests/${added.id}/status`).send({ action: 'schedule' }).expect(409)).body.error.code).toBe('ab_test_campaign_not_approved');
    // Changing a variant while it waits: the request is withdrawn, the campaign is a Draft again.
    await manager.patch(`/v1/campaigns/${c.id}/ab-tests/${added.id}`).send({ variants: [{ share: '50', subject: 'Winter offers inside', content: 'Our winter range is here. Unsubscribe any time.' }, { share: '50', subject: 'Picked for winter', content: 'Our winter range is here. Unsubscribe any time.' }] }).expect(200);
    expect((await manager.get(`/v1/campaigns/${c.id}`).expect(200)).body.status).toBe('draft');
    expect((await owner.get(`/v1/inbox/${again.inboxRequestId}`).expect(200)).body.status).toBe('withdrawn');
    // A name change is not message content: an approved campaign stays approved.
    await rules({ always: false, maxAudience: 5000, maxBudget: '100000' });
    const free = await campaign(manager);
    expect((await manager.post(`/v1/campaigns/${free.id}/submit`).expect(200)).body.status).toBe('running');
    const t = (await manager.post(`/v1/campaigns/${free.id}/ab-tests`).send(test()).expect(201)).body;
    expect(t.reapproval).toBe(false);
    expect((await manager.get(`/v1/campaigns/${free.id}`).expect(200)).body).toMatchObject({ status: 'running', version: 2 });
    await manager.patch(`/v1/campaigns/${free.id}/ab-tests/${t.id}`).send({ name: 'Renamed' }).expect(200);
    expect((await manager.get(`/v1/campaigns/${free.id}`).expect(200)).body).toMatchObject({ status: 'running', version: 2 });
    const log = (await manager.get(`/v1/campaigns/${free.id}/activity`).expect(200)).body.items.map((i: { event: string }) => i.event);
    expect(log).toContain('changed_within_rules');
  });

  it('schedule, the scheduler at the time-zone boundary (idempotent), lock after start, the winner by the maths and the recorded send to the rest', async () => {
    const c = await campaign(manager);
    expect((await manager.post(`/v1/campaigns/${c.id}/submit`).expect(200)).body.status).toBe('running');
    const t = (await manager.post(`/v1/campaigns/${c.id}/ab-tests`).send(test({ fallback: 'pick_best' })).expect(201)).body;
    // The tiny VIP list gives each variant nobody: refused.
    const audience = (await manager.post('/v1/campaigns/audience-preview').send({ segmentIds: [VIP_LIST], channels: ['email', 'whatsapp', 'sms'] }).expect(200)).body;
    if (Math.floor((audience.reachable * 200 * 500) / 1_000_000) < 1) {
      expect((await manager.post(`/v1/campaigns/${c.id}/ab-tests/${t.id}/status`).send({ action: 'schedule' }).expect(409)).body.error.code).toBe('ab_test_audience_too_small');
    }
    await scheduledWith(t.id, 10_000);
    expect((await manager.post(`/v1/campaigns/${c.id}/ab-tests/${t.id}/status`).send({ action: 'unschedule' }).expect(200)).body.status).toBe('draft');
    await scheduledWith(t.id, 10_000);
    // 09:59 in India (04:29 UTC) is still before the start; 10:00 starts it; a second run does nothing.
    await service.runDue(LOTUS_ID, at(`${tomorrow}T09:59`));
    expect((await manager.get(`/v1/campaigns/${c.id}/ab-tests`).expect(200)).body.items[0].status).toBe('scheduled');
    expect(await service.runDue(LOTUS_ID, at(`${tomorrow}T10:00`))).toBeGreaterThanOrEqual(1);
    // A second run does nothing to this test (other Lotus tests may fall due, so check this one only).
    await service.runDue(LOTUS_ID, at(`${tomorrow}T10:00`));
    const running = (await manager.get(`/v1/campaigns/${c.id}/ab-tests`).expect(200)).body.items[0];
    expect(running).toMatchObject({ status: 'running', results: { source: 'mock' }, groups: { test: 2000, perVariant: [1000, 1000], rest: 8000 }, can: { edit: false, results: true } });
    expect(running.variants[0].result.sent).toBe(1000);
    // Locked once started.
    expect((await manager.patch(`/v1/campaigns/${c.id}/ab-tests/${t.id}`).send({ testPercent: '30' }).expect(409)).body.error.code).toBe('ab_test_locked');
    // Hand-entered (mock) figures with a clear difference; at 14:00 the maths picks B.
    await manager.post(`/v1/campaigns/${c.id}/ab-tests/${t.id}/results`).send({ variants: [{ sent: 1000, opens: 200, clicks: 20, orders: 2 }, { sent: 1000, opens: 250, clicks: 25, orders: 3 }] }).expect(200);
    await service.runDue(LOTUS_ID, at(`${tomorrow}T13:59`));
    expect((await manager.get(`/v1/campaigns/${c.id}/ab-tests`).expect(200)).body.items[0]).toMatchObject({ status: 'running', winner: null });
    expect(await service.runDue(LOTUS_ID, at(`${tomorrow}T14:00`))).toBeGreaterThanOrEqual(1);
    await service.runDue(LOTUS_ID, at(`${tomorrow}T14:05`));
    const done = (await manager.get(`/v1/campaigns/${c.id}/ab-tests`).expect(200)).body.items[0];
    expect(done).toMatchObject({ status: 'completed', winner: { label: 'B', reason: 'significant' }, restStep: { at: `${tomorrow}T14:00`, count: 8000, recorded: true }, results: { source: 'hand' } });
    expect(done.winner.p).toBeCloseTo(0.007420, 5);
    const log = (await manager.get(`/v1/campaigns/${c.id}/activity`).expect(200)).body.items.map((i: { event: string }) => i.event);
    expect(log).toEqual(expect.arrayContaining(['ab_test_started', 'ab_results_entered', 'ab_winner_picked']));
  });

  it('fallbacks when there is no clear winner: ask a person (Inbox), pick the best anyway, keep A; the rest waits for the promotional window', async () => {
    const c = await campaign(manager);
    await manager.post(`/v1/campaigns/${c.id}/submit`).expect(200);
    const level = { variants: [{ sent: 1000, clicks: 50, orders: 5 }, { sent: 1000, clicks: 55, orders: 5 }] };
    const wa = (fallback: string, hour: number) =>
      test({ name: `WA ${fallback}`, channel: 'whatsapp', variable: 'content', metric: 'click', fallback, waitHours: 12, startsAt: `${tomorrow}T${hour}:00`, variants: [{ share: '50', content: `Winter offers ${hour}. Reply STOP to opt out.` }, { share: '50', content: `New winter picks ${hour}. Reply STOP to opt out.` }] });
    const ask = (await manager.post(`/v1/campaigns/${c.id}/ab-tests`).send(wa('ask_person', 10)).expect(201)).body;
    const best = (await manager.post(`/v1/campaigns/${c.id}/ab-tests`).send(wa('pick_best', 10)).expect(201)).body;
    const keep = (await manager.post(`/v1/campaigns/${c.id}/ab-tests`).send(wa('keep_a', 10)).expect(201)).body;
    for (const t of [ask, best, keep]) await scheduledWith(t.id, 10_000);
    await service.runDue(LOTUS_ID, at(`${tomorrow}T10:00`));
    for (const t of [ask, best, keep]) await manager.post(`/v1/campaigns/${c.id}/ab-tests/${t.id}/results`).send(level).expect(200);
    // 10:00 + 12 h = 22:00, outside the WhatsApp window (10:00–21:00): decided then, sent to the rest at 10:00 next day.
    expect(await service.runDue(LOTUS_ID, at(`${tomorrow}T22:00`))).toBeGreaterThanOrEqual(3);
    const items = (await manager.get(`/v1/campaigns/${c.id}/ab-tests`).expect(200)).body.items;
    const byName = (name: string) => items.find((t: { name: string }) => t.name === name);
    expect(byName('WA pick_best')).toMatchObject({ status: 'completed', winner: { label: 'B', reason: 'fallback_best' }, restStep: { at: `${istDay(2)}T10:00` } });
    expect(byName('WA keep_a')).toMatchObject({ status: 'completed', winner: { label: 'A', reason: 'fallback_keep_a' } });
    const waitingTest = byName('WA ask_person');
    expect(waitingTest).toMatchObject({ status: 'needs_decision', winner: null, analysis: { kind: 'too_early', leader: 'B' } });
    const notice = (await owner.get(`/v1/inbox/${waitingTest.inboxRequestId}`).expect(200)).body;
    expect(notice).toMatchObject({ type: 'campaign.ab-decision', notice: true, status: 'awaiting_approval' });
    // A Viewer cannot pick; a marketer can, which closes the notice.
    await viewer.post(`/v1/campaigns/${c.id}/ab-tests/${ask.id}/winner`).send({ label: 'B' }).expect(403);
    await marketer.post(`/v1/campaigns/${c.id}/ab-tests/${ask.id}/winner`).send({ label: 'E' }).expect(400);
    const picked = (await marketer.post(`/v1/campaigns/${c.id}/ab-tests/${ask.id}/winner`).send({ label: 'B' }).expect(200)).body;
    expect(picked).toMatchObject({ status: 'completed', winner: { label: 'B', reason: 'person', by: 'Arjun Mehta' } });
    expect((await owner.get(`/v1/inbox/${waitingTest.inboxRequestId}`).expect(200)).body.status).toBe('withdrawn');
    expect((await marketer.post(`/v1/campaigns/${c.id}/ab-tests/${ask.id}/winner`).send({ label: 'A' }).expect(409)).body.error.code).toBe('ab_test_not_running');
    // Pick now, before the wait ends; cancel.
    const now = (await manager.post(`/v1/campaigns/${c.id}/ab-tests`).send(wa('pick_best', 11)).expect(201)).body;
    await scheduledWith(now.id, 10_000);
    await service.runDue(LOTUS_ID, at(`${tomorrow}T11:00`));
    expect((await manager.post(`/v1/campaigns/${c.id}/ab-tests/${now.id}/winner`).send({ label: 'A' }).expect(200)).body.winner.reason).toBe('person');
    const draft = (await manager.post(`/v1/campaigns/${c.id}/ab-tests`).send(wa('keep_a', 12)).expect(201)).body;
    expect((await manager.post(`/v1/campaigns/${c.id}/ab-tests/${draft.id}/status`).send({ action: 'cancel' }).expect(200)).body.status).toBe('cancelled');
    await manager.post(`/v1/campaigns/${c.id}/ab-tests/${draft.id}/status`).send({ action: 'cancel' }).expect(409);
  });

  it('M05 system test: a test waiting for a decision takes only approved content; the winner must be approved to go to the rest', async () => {
    const c = await campaign(manager);
    await manager.post(`/v1/campaigns/${c.id}/submit`).expect(200);
    const t = (
      await manager
        .post(`/v1/campaigns/${c.id}/ab-tests`)
        .send(test({ name: 'WA gate', channel: 'whatsapp', variable: 'content', metric: 'click', fallback: 'ask_person', waitHours: 12, startsAt: `${tomorrow}T13:00`, variants: [{ share: '50', content: 'Winter offers. Reply STOP to opt out.' }, { share: '50', content: 'New winter picks. Reply STOP to opt out.' }] }))
        .expect(201)
    ).body;
    await asAdmin((client) => client.query(`UPDATE campaigns.ab_tests SET status = 'needs_decision', audience = 1000 WHERE id = $1`, [t.id]));
    const brandId = (await owner.get('/v1/brands').expect(200)).body.items.find((b: { name: string }) => b.name === 'Lotus Home').id;
    const template = (
      await marketer
        .post('/v1/templates')
        .send({ brandId, name: `Gate ${unique()}`, channel: 'whatsapp', language: 'en', category: 'promotional', body: { body: 'Hello {{first_name|there}}, our new collection is here. See you soon!', footer: 'Reply Stop offers to opt out', buttons: [{ type: 'quick_reply', text: 'Stop offers' }] } })
        .expect(201)
    ).body;
    expect((await manager.post(`/v1/templates/${template.id}/usages`).send({ type: 'ab_variant', targetId: t.id, variant: 'B' }).expect(409)).body.error.code).toBe('content_not_approved');
    // Linked earlier (or with the setting off): picking B as the winner is refused; A (no template) goes.
    await asAdmin((client) => client.query(`INSERT INTO content.template_usages (tenant_id, item_id, version, used_by_type, used_by_id, variant, campaign_id) VALUES ($1, $2, 1, 'ab_variant', $3, 'B', $4)`, [LOTUS_ID, template.id, t.id, c.id]));
    const refused = await manager.post(`/v1/campaigns/${c.id}/ab-tests/${t.id}/winner`).send({ label: 'B' }).expect(409);
    expect(refused.body.error).toMatchObject({ code: 'content_not_approved', details: { items: [expect.objectContaining({ itemId: template.id, version: 1 })] } });
    expect((await manager.post(`/v1/campaigns/${c.id}/ab-tests/${t.id}/winner`).send({ label: 'A' }).expect(200)).body.winner.label).toBe('A');
    await asAdmin((client) => client.query(`DELETE FROM content.template_usages WHERE item_id = $1`, [template.id]));
  });

  it('Viewer reads only; agency sees its brand only; another company sees nothing', async () => {
    const page = (await viewer.get(`/v1/campaigns/${DIWALI}/ab-tests`).expect(200)).body;
    expect(page.can.create).toBe(false);
    expect(page.items.every((t: { can: Record<string, boolean> }) => Object.values(t.can).every((v) => v === false))).toBe(true);
    await viewer.post(`/v1/campaigns/${DIWALI}/ab-tests`).send(test()).expect(403);
    await viewer.patch(`/v1/campaigns/${DIWALI}/ab-tests/${GIFT_TEST}`).send({ name: 'x' }).expect(403);
    await viewer.post(`/v1/campaigns/${DIWALI}/ab-tests/${OFFER_TEST}/results`).send({ source: 'mock' }).expect(403);
    await viewer.post(`/v1/campaigns/${DIWALI}/ab-tests/${OFFER_TEST}/status`).send({ action: 'cancel' }).expect(403);
    // Agency (Lotus Home): the Diwali offer's tests, not company-wide campaigns.
    await agency.get(`/v1/campaigns/${DIWALI}/ab-tests`).expect(200);
    await agency.get(`/v1/campaigns/${REPUBLIC}/ab-tests`).expect(404);
    await agency.post(`/v1/campaigns/${REPUBLIC}/ab-tests`).send(test()).expect(404);
    // Desert Bloom never sees Lotus Retail's tests, even by id; its own draft test is there.
    await desertOwner.get(`/v1/campaigns/${DIWALI}/ab-tests`).expect(404);
    await desertOwner.post(`/v1/campaigns/${DIWALI}/ab-tests/${OFFER_TEST}/winner`).send({ label: 'A' }).expect(404);
    await desertOwner.post(`/v1/campaigns/${RAMADAN}/ab-tests/${OFFER_TEST}/winner`).send({ label: 'A' }).expect(404);
    const desert = (await desertOwner.get(`/v1/campaigns/${RAMADAN}/ab-tests`).expect(200)).body;
    expect(desert.items).toEqual([expect.objectContaining({ status: 'draft', channel: 'sms', metric: 'click', name: 'Showroom reminder wording' })]);
    // Row-level security: in Desert Bloom's tenant the app role sees none of Lotus Retail's rows.
    const seen = await app.get(Database).inTenant(DESERT_BLOOM_ID, (client) => client.query<{ n: number }>(`SELECT count(*)::int AS n FROM campaigns.ab_tests WHERE id = ANY($1::uuid[])`, [[GIFT_TEST, OFFER_TEST]]));
    expect(seen.rows[0]!.n).toBe(0);
    const own = await app.get(Database).inTenant(LOTUS_ID, (client) => client.query<{ n: number }>(`SELECT count(*)::int AS n FROM campaigns.ab_tests WHERE id = ANY($1::uuid[])`, [[GIFT_TEST, OFFER_TEST]]));
    expect(own.rows[0]!.n).toBe(2);
  });
});
