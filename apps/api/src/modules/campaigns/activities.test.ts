// M04-02, M04-03: campaign activities and the marketing calendar — UTM tags (generated, stable,
// URL-safe, override validated), the tracked link, costs as exact decimals (extra digits refused),
// the roll-up to the campaign (exact), schedules refused outside the campaign's dates or a
// messaging channel the campaign lacks or over its budget, audit of every write, moving a campaign
// on the calendar (re-approval by the wave-1 rules; refused when waiting, Completed or Archived),
// the calendar with holidays, filters, clashes and empty weeks, the ICS file (CRLF, folding,
// escaping, stable UIDs, UTC), permissions, agency brand scope and company isolation.
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AGENCY, DESERT_OWNER, LOTUS_ID, LOTUS_MANAGER, LOTUS_MARKETER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { clashesIn, emptyWeeksIn, generateUtm, isCost, readActivityInput, shiftLocal, slug, trackedUrl } from './activity-rules.js';
import { buildIcs, escapeText, foldLine } from './ics.js';

const VIP_LIST = '5e900000-0000-4000-8000-100000000010';
const DIWALI = 'ca400000-0000-4000-8000-100000000001';
const REPUBLIC = 'ca400000-0000-4000-8000-100000000002';
const MONSOON = 'ca400000-0000-4000-8000-100000000003';
const RAMADAN = 'ca400000-0000-4000-8000-200000000001';
const unique = () => Math.random().toString(36).slice(2, 7);

describe('Activity rules (M04-02)', () => {
  it('generates stable, lower-case, URL-safe UTM tags from the channel, the campaign and the activity', () => {
    const input = { type: 'ad' as const, campaignName: 'Diwali Offer 2026!', campaignId: 'CA400000-0000', activityName: 'Meta Ads: Décor & Lights', activityId: 'abcdef12-0000' };
    expect(generateUtm(input)).toEqual({ source: 'ads', medium: 'cpc', campaign: 'diwali-offer-2026', content: 'meta-ads-decor-and-lights' });
    expect(generateUtm(input)).toEqual(generateUtm(input));
    // Another script gives no Latin slug: a stable fallback from the id.
    expect(generateUtm({ ...input, type: 'whatsapp', campaignName: 'عرض رمضان', activityName: 'تذكير' })).toEqual({ source: 'whatsapp', medium: 'messaging', campaign: 'campaign-ca400000', content: 'activity-abcdef12' });
    expect(slug('  --Hello   World--  ')).toBe('hello-world');
    expect(slug('x'.repeat(80))).toHaveLength(60);
  });

  it('builds the tracked link (existing tags replaced, other query and #part kept)', () => {
    const utm = { source: 'email', medium: 'email', campaign: 'diwali', content: 'guide' };
    expect(trackedUrl('https://shop.example/a?ref=1&utm_source=old#top', utm)).toBe('https://shop.example/a?ref=1&utm_source=email&utm_medium=email&utm_campaign=diwali&utm_content=guide#top');
    expect(trackedUrl(null, utm)).toBeNull();
  });

  it('reads costs as exact decimals and refuses extra digits, bad links and bad UTM overrides', () => {
    expect(isCost('1500.25', 'INR')).toBe(true);
    expect(isCost('1500.255', 'INR')).toBe(false);
    expect(isCost('1500.255', 'KWD')).toBe(true);
    expect(isCost(1500, 'INR')).toBe(false);
    expect(isCost('1e3', 'INR')).toBe(false);
    const problems: { field: string; code: string }[] = [];
    const read = readActivityInput({ cost: '0.10', utm: { source: 'Email', medium: 'email', campaign: 'a b', content: 'ok' }, destinationUrl: 'javascript:alert(1)', reach: 1.5 }, 'INR', problems as never);
    expect(read.cost).toBe('0.1');
    expect(problems.map((p) => p.field).sort()).toEqual(['destinationUrl', 'reach', 'utm.campaign', 'utm.source']);
    const more: { field: string }[] = [];
    readActivityInput({ destinationUrl: 'https://user:pw@shop.example/', startsAt: '2026-02-30T10:00', type: 'fax' }, 'INR', more as never);
    expect(more.map((p) => p.field).sort()).toEqual(['destinationUrl', 'startsAt', 'type']);
    expect(shiftLocal('2026-12-31T22:15', 1)).toBe('2027-01-01T22:15');
  });

  it('finds clashes (more than 2 on one channel and brand on a day) and empty Monday–Sunday weeks', () => {
    const a = (id: string, type: string, brandId: string | null, startsOn: string, endsOn = startsOn, status = 'scheduled') => ({ id, type, brandId, status, startsOn, endsOn });
    const rows = [a('1', 'email', 'b1', '2026-12-07'), a('2', 'email', 'b1', '2026-12-07'), a('3', 'email', 'b1', '2026-12-06', '2026-12-08'), a('4', 'email', 'b2', '2026-12-07'), a('5', 'email', 'b1', '2026-12-07', '2026-12-07', 'cancelled'), a('6', 'sms', 'b1', '2026-12-07')];
    expect(clashesIn(rows, '2026-12-01', '2026-12-31')).toEqual([{ date: '2026-12-07', type: 'email', brandId: 'b1', count: 3, activityIds: ['1', '2', '3'] }]);
    // Dec 2026: weeks starting 7, 14, 21 are whole weeks inside; only the 7th has activities.
    expect(emptyWeeksIn(rows, '2026-12-01', '2026-12-31')).toEqual(['2026-12-14', '2026-12-21']);
  });
});

describe('ICS (M04-03)', () => {
  it('escapes text, folds at 75 octets without breaking a character, ends lines with CRLF', () => {
    expect(escapeText('a,b;c\\d\ne')).toBe('a\\,b\\;c\\\\d\\ne');
    const long = `SUMMARY:${'عرض ديوالي، '.repeat(12)}`;
    const folded = foldLine(long);
    const lines = folded.split('\r\n');
    expect(lines.length).toBeGreaterThan(1);
    for (const line of lines) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
    expect(lines.slice(1).every((line) => line.startsWith(' '))).toBe(true);
    expect(lines.map((line, i) => (i ? line.slice(1) : line)).join('')).toBe(long);
    const ics = buildIcs({
      calendarName: 'Test',
      now: new Date('2026-12-02T08:09:10.123Z'),
      events: [
        { uid: 'activity-1@whin-mkt', kind: 'timed', start: new Date('2026-12-05T04:30:00Z'), end: new Date('2026-12-05T05:00:00Z'), summary: 'Email: Sale, 50%; now', description: 'line1\nline2' },
        { uid: 'campaign-1@whin-mkt', kind: 'allDay', startsOn: '2026-12-01', endsOn: '2026-12-15', summary: 'Campaign' },
      ],
    });
    expect(ics.endsWith('\r\n')).toBe(true);
    expect(ics.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/);
    expect(ics).toContain('DTSTAMP:20261202T080910Z');
    expect(ics).toContain('DTSTART:20261205T043000Z\r\nDTEND:20261205T050000Z');
    expect(ics).toContain('SUMMARY:Email: Sale\\, 50%\\; now');
    expect(ics).toContain('DESCRIPTION:line1\\nline2');
    expect(ics).toContain('DTSTART;VALUE=DATE:20261201\r\nDTEND;VALUE=DATE:20261216');
  });
});

describe('Activities and the calendar over the API (M04-02, M04-03)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let manager: request.Agent;
  let marketer: request.Agent;
  let viewer: request.Agent;
  let agency: request.Agent;
  let desertOwner: request.Agent;

  async function campaign(agent: request.Agent, extra: Record<string, unknown> = {}) {
    const body = { name: `Activities ${unique()}`, objective: 'sales', segmentIds: [VIP_LIST], channels: ['email', 'social'], message: 'Brief', startsOn: '2027-01-04', endsOn: '2027-01-24', budget: '5000', ...extra };
    return (await agent.post('/v1/campaigns').send(body).expect(201)).body;
  }
  const activity = (overrides: Record<string, unknown> = {}) => ({ type: 'email', name: 'New year email', startsAt: '2027-01-05T10:00', endsAt: '2027-01-05T10:30', cost: '1000', ...overrides });

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    manager = await signedIn(app, mailer, LOTUS_MANAGER);
    marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    agency = await signedIn(app, mailer, AGENCY);
    desertOwner = await signedIn(app, mailer, DESERT_OWNER);
    await agency.put('/v1/session/company').send({ companyId: LOTUS_ID }).expect(200);
  });
  afterAll(async () => app?.close());

  it('the seeded Diwali offer rolls its activities up to the campaign, exactly, saying where each figure comes from', async () => {
    const list = (await manager.get(`/v1/campaigns/${DIWALI}/activities`).expect(200)).body;
    expect(list.items.map((item: { type: string }) => item.type)).toEqual(['whatsapp', 'email', 'social', 'ad']);
    expect(list.totals).toEqual({ count: 4, cost: '68500.5', reach: 74000, clicks: 3950, leads: 247 });
    expect(list.items[1]).toMatchObject({ cost: '3500.5', utm: { source: 'email', medium: 'email', campaign: 'diwali-offer', content: 'diwali-gift-guide-email' }, trackedUrl: 'https://lotusretail.example/diwali/gifts?utm_source=email&utm_medium=email&utm_campaign=diwali-offer&utm_content=diwali-gift-guide-email' });
    expect(list.items[0].startsAt).toBe('2026-11-05T10:00');
    const record = (await manager.get(`/v1/campaigns/${DIWALI}`).expect(200)).body;
    expect(record).toMatchObject({ spent: '68500.5', spentSource: 'activities', leads: 247, leadsSource: 'activities', reach: 74000, clicks: 3950, activityCount: 4 });
    // Without activities the wave-1 figures stay: the budget line's spend, the lead source code.
    const republic = (await manager.get(`/v1/campaigns/${REPUBLIC}`).expect(200)).body;
    expect(republic).toMatchObject({ spentSource: 'budget_line', leadsSource: null, activityCount: 0 });
  });

  it('creates an activity with generated UTM tags; refuses outside the dates, a channel the campaign lacks, over budget and extra digits', async () => {
    const c = await campaign(marketer, { name: 'New Year Sale' });
    const created = (await marketer.post(`/v1/campaigns/${c.id}/activities`).send(activity({ destinationUrl: 'https://lotusretail.example/sale?x=1' })).expect(201)).body;
    expect(created).toMatchObject({ type: 'email', status: 'draft', cost: '1000', utm: { source: 'email', medium: 'email', campaign: 'new-year-sale', content: 'new-year-email' }, utmCustom: false, owner: { name: 'Arjun Mehta' } });
    expect(created.trackedUrl).toBe('https://lotusretail.example/sale?x=1&utm_source=email&utm_medium=email&utm_campaign=new-year-sale&utm_content=new-year-email');
    // Renaming keeps the tags (stable links).
    expect((await marketer.patch(`/v1/campaigns/${c.id}/activities/${created.id}`).send({ name: 'Renamed' }).expect(200)).body.utm.content).toBe('new-year-email');

    const outside = await marketer.post(`/v1/campaigns/${c.id}/activities`).send(activity({ startsAt: '2027-01-24T22:00', endsAt: '2027-01-25T01:00' })).expect(409);
    expect(outside.body.error.code).toBe('activity_outside_campaign');
    expect(outside.body.error.message).toBeTruthy();
    expect((await marketer.post(`/v1/campaigns/${c.id}/activities`).send(activity({ type: 'whatsapp' })).expect(409)).body.error.code).toBe('activity_channel_not_on_campaign');
    // Social posts, ads, landing pages and events are not messages: no channel needed on the campaign.
    await marketer.post(`/v1/campaigns/${c.id}/activities`).send(activity({ type: 'event', name: 'Store event', cost: '0' })).expect(201);
    expect((await marketer.post(`/v1/campaigns/${c.id}/activities`).send(activity({ cost: '4000.01' })).expect(409)).body.error.code).toBe('activity_over_budget');
    await marketer.post(`/v1/campaigns/${c.id}/activities`).send(activity({ cost: '4000' })).expect(201);
    const digits = await marketer.post(`/v1/campaigns/${c.id}/activities`).send(activity({ cost: '1.005' })).expect(400);
    expect(digits.body.error.fields.map((f: { field: string }) => f.field)).toEqual(['cost']);
    expect((await marketer.post(`/v1/campaigns/${c.id}/activities`).send(activity({ endsAt: '2027-01-05T09:00' })).expect(400)).body.error.fields[0].field).toBe('endsAt');
    await marketer.post(`/v1/campaigns/${c.id}/activities`).send({ ...activity(), extra: 1 }).expect(400);
    await marketer.post(`/v1/campaigns/${c.id}/activities`).send(activity({ ownerId: '00000000-0000-4000-8000-000000000000' })).expect(400);
    // A campaign with no dates takes no activities yet.
    const undated = await campaign(marketer, { startsOn: null, endsOn: null });
    expect((await marketer.post(`/v1/campaigns/${undated.id}/activities`).send(activity()).expect(409)).body.error.code).toBe('activity_campaign_no_dates');
  });

  it('UTM override: validated, kept as typed, back to the generated tags on request; preview needs no save', async () => {
    const c = await campaign(manager, { name: 'Utm test' });
    const preview = (await manager.post(`/v1/campaigns/${c.id}/activities/utm-preview`).send({ type: 'social', name: 'Reel one', destinationUrl: 'https://lotusretail.example/' }).expect(200)).body;
    expect(preview).toMatchObject({ utm: { source: 'social', medium: 'social', campaign: 'utm-test', content: 'reel-one' }, trackedUrl: 'https://lotusretail.example/?utm_source=social&utm_medium=social&utm_campaign=utm-test&utm_content=reel-one' });
    const a = (await manager.post(`/v1/campaigns/${c.id}/activities`).send(activity({ type: 'social', name: 'Reel one' })).expect(201)).body;
    const bad = await manager.patch(`/v1/campaigns/${c.id}/activities/${a.id}`).send({ utm: { source: 'Instagram', medium: 'social', campaign: 'x', content: 'y z' } }).expect(400);
    expect(bad.body.error.fields.map((f: { field: string }) => f.field).sort()).toEqual(['utm.content', 'utm.source']);
    const custom = (await manager.patch(`/v1/campaigns/${c.id}/activities/${a.id}`).send({ utm: { source: 'instagram', medium: 'social', campaign: 'utm-test', content: 'reel_1' } }).expect(200)).body;
    expect(custom).toMatchObject({ utmCustom: true, utm: { source: 'instagram', content: 'reel_1' } });
    // A type change keeps typed tags; "back to generated" regenerates them.
    expect((await manager.patch(`/v1/campaigns/${c.id}/activities/${a.id}`).send({ type: 'ad' }).expect(200)).body.utm.source).toBe('instagram');
    expect((await manager.patch(`/v1/campaigns/${c.id}/activities/${a.id}`).send({ utm: null }).expect(200)).body).toMatchObject({ utmCustom: false, utm: { source: 'ads', medium: 'cpc', content: 'reel-one' } });
  });

  it('results roll up exactly; every create, change and removal is audited and logged', async () => {
    const c = await campaign(manager, { budget: '1' });
    const one = (await manager.post(`/v1/campaigns/${c.id}/activities`).send(activity({ cost: '0.10', type: 'social' })).expect(201)).body;
    const two = (await manager.post(`/v1/campaigns/${c.id}/activities`).send(activity({ cost: '0.20', type: 'social' })).expect(201)).body;
    await manager.patch(`/v1/campaigns/${c.id}/activities/${one.id}`).send({ reach: 1000, clicks: 10, leads: 3, status: 'completed', resultNote: 'From the platform report' }).expect(200);
    await manager.patch(`/v1/campaigns/${c.id}/activities/${two.id}`).send({ leads: 2 }).expect(200);
    const detail = (await manager.get(`/v1/campaigns/${c.id}`).expect(200)).body;
    expect(detail).toMatchObject({ spent: '0.3', spentSource: 'activities', leads: 5, leadsSource: 'activities', reach: 1000, clicks: 10 });
    expect((await manager.get(`/v1/campaigns?q=${encodeURIComponent(c.name)}`).expect(200)).body.items[0]).toMatchObject({ spent: '0.3', leads: 5 });
    await manager.delete(`/v1/campaigns/${c.id}/activities/${two.id}`).expect(200);
    await manager.delete(`/v1/campaigns/${c.id}/activities/${two.id}`).expect(404);
    expect((await manager.get(`/v1/campaigns/${c.id}`).expect(200)).body).toMatchObject({ spent: '0.1', leads: 3 });
    const audit = await asAdmin((client) => client.query(`SELECT action, record_id FROM audit.entries WHERE record_type = 'campaign_activity' AND record_id IN ($1, $2) ORDER BY seq`, [one.id, two.id]));
    expect(audit.rows.filter((row) => row.record_id === two.id).map((row) => row.action)).toEqual(['create', 'update', 'delete']);
    expect(audit.rows.filter((row) => row.record_id === one.id).map((row) => row.action)).toEqual(['create', 'update']);
    const log = (await manager.get(`/v1/campaigns/${c.id}/activity`).expect(200)).body.items.map((item: { event: string }) => item.event);
    expect(log).toEqual(expect.arrayContaining(['activity_added', 'activity_changed', 'activity_removed']));
  });

  it('campaign dates must keep every activity and the budget their costs; Completed takes results only', async () => {
    const c = await campaign(manager);
    await manager.post(`/v1/campaigns/${c.id}/activities`).send(activity({ startsAt: '2027-01-20T10:00', endsAt: '2027-01-20T11:00', cost: '3000' })).expect(201);
    expect((await manager.patch(`/v1/campaigns/${c.id}`).send({ endsOn: '2027-01-19' }).expect(409)).body.error.code).toBe('campaign_activities_outside');
    expect((await manager.patch(`/v1/campaigns/${c.id}`).send({ budget: '2999.99' }).expect(409)).body.error.code).toBe('campaign_budget_below_activities');
    await manager.patch(`/v1/campaigns/${c.id}`).send({ endsOn: '2027-01-21', budget: '3000' }).expect(200);
    // The seeded Monsoon email is Completed: no new activity, results still welcome.
    expect((await manager.post(`/v1/campaigns/${MONSOON}/activities`).send(activity()).expect(409)).body.error.code).toBe('campaign_not_editable');
  });

  it('moving a campaign on the calendar: its activities move too, an approved one goes back for approval (dry run says so); refused when waiting, Completed or without permission', async () => {
    await owner.put('/v1/campaigns/approval-rules').send({ always: true, maxAudience: null, maxBudget: null }).expect(200);
    const c = await campaign(manager, { startsOn: '2027-02-01', endsOn: '2027-02-10' });
    const a = (await manager.post(`/v1/campaigns/${c.id}/activities`).send(activity({ type: 'social', startsAt: '2027-02-03T18:30', endsAt: '2027-02-03T19:00' })).expect(201)).body;
    const waiting = (await manager.post(`/v1/campaigns/${c.id}/submit`).expect(200)).body;
    expect(waiting.status).toBe('awaiting_approval');
    expect((await manager.post(`/v1/campaigns/${c.id}/reschedule`).send({ shiftDays: 2 }).expect(409)).body.error.code).toBe('campaign_waiting_locked');
    await owner.post(`/v1/inbox/${waiting.inboxRequestId}/approve`).send({}).expect((res) => expect(res.status).toBeLessThan(300));
    expect((await manager.get(`/v1/campaigns/${c.id}`).expect(200)).body.status).toBe('scheduled');
    // Moving an activity inside the dates needs nothing; outside is refused.
    await manager.patch(`/v1/campaigns/${c.id}/activities/${a.id}`).send({ startsAt: '2027-02-04T18:30', endsAt: '2027-02-04T19:00' }).expect(200);
    expect((await manager.patch(`/v1/campaigns/${c.id}/activities/${a.id}`).send({ startsAt: '2027-02-11T18:30', endsAt: '2027-02-11T19:00' }).expect(409)).body.error.code).toBe('activity_outside_campaign');
    expect((await manager.get(`/v1/campaigns/${c.id}`).expect(200)).body.status).toBe('scheduled');

    const dry = (await manager.post(`/v1/campaigns/${c.id}/reschedule`).send({ shiftDays: 7, dryRun: true }).expect(200)).body;
    expect(dry).toEqual({ startsOn: '2027-02-08', endsOn: '2027-02-17', reapproval: true });
    expect((await manager.get(`/v1/campaigns/${c.id}`).expect(200)).body.startsOn).toBe('2027-02-01');
    await viewer.post(`/v1/campaigns/${c.id}/reschedule`).send({ shiftDays: 7 }).expect(403);
    await manager.post(`/v1/campaigns/${c.id}/reschedule`).send({ shiftDays: 0 }).expect(400);
    const moved = (await manager.post(`/v1/campaigns/${c.id}/reschedule`).send({ shiftDays: 7 }).expect(200)).body;
    expect(moved).toMatchObject({ startsOn: '2027-02-08', endsOn: '2027-02-17', status: 'awaiting_approval', version: 2 });
    const item = (await owner.get(`/v1/inbox/${moved.inboxRequestId}`).expect(200)).body;
    expect(JSON.stringify(item)).toContain('campaign_change');
    expect(item.after.dates).toContain('2027-02-08');
    const after = (await manager.get(`/v1/campaigns/${c.id}/activities`).expect(200)).body.items[0];
    expect(after).toMatchObject({ startsAt: '2027-02-11T18:30', endsAt: '2027-02-11T19:00' });
    expect((await manager.post(`/v1/campaigns/${MONSOON}/reschedule`).send({ shiftDays: 1 }).expect(409)).body.error.code).toBe('campaign_not_editable');
    await owner.put('/v1/campaigns/approval-rules').send({ always: false, maxAudience: 5000, maxBudget: '100000' }).expect(200);
    // Within the rules (approved without an approver), a move stays cleared.
    const free = await campaign(manager, { startsOn: '2027-03-01', endsOn: '2027-03-05' });
    expect((await manager.post(`/v1/campaigns/${free.id}/submit`).expect(200)).body.status).toBe('scheduled');
    expect((await manager.post(`/v1/campaigns/${free.id}/reschedule`).send({ shiftDays: 1, dryRun: true }).expect(200)).body.reapproval).toBe(false);
    expect((await manager.post(`/v1/campaigns/${free.id}/reschedule`).send({ shiftDays: 1 }).expect(200)).body).toMatchObject({ status: 'scheduled', startsOn: '2027-03-02' });
  });

  it('the calendar: activities and campaign spans, India holidays (approximate marked), filters, clashes and empty weeks', async () => {
    const month = (await manager.get('/v1/calendar?from=2026-11-01&to=2026-11-30').expect(200)).body;
    expect(month).toMatchObject({ country: 'IN', timeZone: 'Asia/Kolkata', rules: { clashOver: 2 }, can: { edit: true } });
    expect(month.activities.filter((a: { campaignId: string }) => a.campaignId === DIWALI)).toHaveLength(4);
    expect(month.activities.find((a: { type: string }) => a.type === 'ad')).toMatchObject({ startsOn: '2026-11-15', endsOn: '2026-12-15', campaignName: 'Diwali offer', brandName: 'Lotus Home', can: { move: true } });
    expect(month.campaigns.find((c: { id: string }) => c.id === DIWALI)).toMatchObject({ startsOn: '2026-11-01', endsOn: '2026-12-15', can: { move: true } });
    expect(month.holidays.find((h: { id: string }) => h.id === 'diwali-2026')).toMatchObject({ startsOn: '2026-11-08', approximate: true, name: { en: 'Diwali' } });
    const email = (await manager.get('/v1/calendar?from=2026-11-01&to=2026-11-30&channel=email').expect(200)).body;
    expect(email.activities.every((a: { type: string }) => a.type === 'email')).toBe(true);
    expect(email.activities.length).toBeGreaterThan(0);
    const byCampaign = (await manager.get(`/v1/calendar?from=2026-11-01&to=2026-11-30&campaign=${MONSOON}`).expect(200)).body;
    expect(byCampaign.activities).toEqual([]);
    await manager.get('/v1/calendar?from=2026-01-01&to=2026-12-31').expect(400);
    await manager.get('/v1/calendar?from=2026-12-31&to=2026-12-01').expect(400);

    const c = await campaign(manager, { channels: ['email'], startsOn: '2027-04-05', endsOn: '2027-04-30', budget: '9000' });
    for (let i = 0; i < 3; i += 1) await manager.post(`/v1/campaigns/${c.id}/activities`).send(activity({ name: `Email ${i}`, startsAt: '2027-04-07T09:00', endsAt: '2027-04-07T10:00' })).expect(201);
    const april = (await manager.get(`/v1/calendar?from=2027-04-01&to=2027-04-30&campaign=${c.id}`).expect(200)).body;
    expect(april.clashes).toEqual([expect.objectContaining({ date: '2027-04-07', type: 'email', count: 3 })]);
    expect(april.emptyWeeks).toEqual(['2027-04-12', '2027-04-19']);
    // UAE: Ramadan and Eid, dates approximate.
    const desert = (await desertOwner.get('/v1/calendar?from=2027-02-01&to=2027-03-15').expect(200)).body;
    expect(desert.country).toBe('AE');
    expect(desert.holidays.find((h: { id: string }) => h.id === 'ramadan-2027')).toMatchObject({ startsOn: '2027-02-08', endsOn: '2027-03-09', approximate: true });
    expect(desert.activities.map((a: { type: string }) => a.type).sort()).toEqual(['event', 'sms']);
  });

  it('ICS download for the current filter: stable UIDs, UTC times, no personal data of contacts', async () => {
    const first = await manager.get('/v1/calendar/export?from=2026-11-01&to=2026-11-30&channel=whatsapp').expect(200);
    expect(first.headers['content-type']).toContain('text/calendar');
    expect(first.headers['content-disposition']).toContain('marketing-calendar-2026-11-01-2026-11-30.ics');
    const text = first.text;
    expect(text.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\n')).toBe(true);
    expect(text).toContain('UID:activity-ac700000-0000-4000-8000-100000000001@whin-mkt');
    expect(text).toContain('UID:campaign-ca400000-0000-4000-8000-100000000001@whin-mkt');
    // 10:00 in India is 04:30 UTC.
    expect(text).toContain('DTSTART:20261105T043000Z');
    expect(text).not.toContain('SUMMARY:Email');
    expect(text.split('\r\n').every((line: string) => new TextEncoder().encode(line).length <= 75)).toBe(true);
    expect(text).not.toMatch(/@lotusretail\.test|Arjun|\+91/);
    const second = await manager.get('/v1/calendar/export?from=2026-11-01&to=2026-11-30&channel=whatsapp').expect(200);
    const uids = (body: string) => body.split('\r\n').filter((line) => line.startsWith('UID:'));
    expect(uids(second.text)).toEqual(uids(text));
  });

  it('permissions, agency brand scope and company isolation', async () => {
    await viewer.get(`/v1/campaigns/${DIWALI}/activities`).expect(200);
    await viewer.get('/v1/calendar?from=2026-11-01&to=2026-11-30').expect(200);
    expect((await viewer.get('/v1/calendar?from=2026-11-01&to=2026-11-30').expect(200)).body.activities[0].can.move).toBe(false);
    await viewer.post(`/v1/campaigns/${DIWALI}/activities`).send(activity()).expect(403);
    const anyId = (await viewer.get(`/v1/campaigns/${DIWALI}/activities`).expect(200)).body.items[0].id;
    await viewer.patch(`/v1/campaigns/${DIWALI}/activities/${anyId}`).send({ name: 'x' }).expect(403);
    await viewer.delete(`/v1/campaigns/${DIWALI}/activities/${anyId}`).expect(403);
    // Agency (Lotus Home only, signed in to Lotus): the Diwali offer's activities, not company-wide campaigns.
    await agency.get(`/v1/campaigns/${DIWALI}/activities`).expect(200);
    await agency.get(`/v1/campaigns/${REPUBLIC}/activities`).expect(404);
    await agency.post(`/v1/campaigns/${REPUBLIC}/activities`).send(activity()).expect(404);
    const seen = (await agency.get('/v1/calendar?from=2026-11-01&to=2026-11-30').expect(200)).body;
    expect(seen.campaigns.every((c: { brandName: string | null }) => c.brandName === 'Lotus Home')).toBe(true);
    // Desert Bloom never sees Lotus Retail's activities.
    await desertOwner.get(`/v1/campaigns/${DIWALI}/activities`).expect(404);
    await desertOwner.patch(`/v1/campaigns/${DIWALI}/activities/${anyId}`).send({ name: 'x' }).expect(404);
    await desertOwner.patch(`/v1/campaigns/${RAMADAN}/activities/${anyId}`).send({ name: 'x' }).expect(404);
    const desert = (await desertOwner.get('/v1/calendar?from=2026-11-01&to=2026-11-30').expect(200)).body;
    expect(desert.activities.some((a: { campaignId: string }) => a.campaignId === DIWALI)).toBe(false);
    const ics = await desertOwner.get('/v1/calendar/export?from=2026-11-01&to=2026-11-30').expect(200);
    expect(ics.text).not.toContain('Diwali');
  });
});
