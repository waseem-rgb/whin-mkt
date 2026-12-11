// M21-06: real-time segments — minute windows, page path / event name / property conditions, joining
// through the event log within seconds, leaving when the window passes (15-second expiry check),
// segment.entered / segment.left, the consent filter, and the segment page's figures.
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DESERT_OWNER, LOTUS_ID, LOTUS_MARKETER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { EventLogService } from '../../eventlog/eventlog.service.js';
import { ContactsService } from '../contacts/contacts.service.js';
import { checkRules, isRealtime, joinsByTime, realtimeWindowMinutes, type RuleDocument, type RulesContext } from './segment-rules.js';
import { describeRules } from './segment-rules-describe.js';
import { SegmentsService } from './segments.service.js';

const unique = () => Math.random().toString(36).slice(2, 8);
const doc = (...rules: unknown[]) => ({ version: 1, root: { op: 'and', rules } }) as RuleDocument;
const noContext: RulesContext = { customFields: new Map(), references: new Map() };
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('Real-time segment rules (M21-06)', () => {
  it('takes minute windows, page paths, event names and properties; refuses mixed windows', () => {
    const pricing = { type: 'event', event: 'page_view', did: true, lastMinutes: 10, pathStartsWith: '/pricing' };
    const trial = { type: 'event', event: 'site_event', did: true, lastMinutes: 60, name: 'trial_started', property: { key: 'plan', value: 'pro' } };
    expect(checkRules(doc(pricing, trial), noContext)).toEqual([]);
    expect(isRealtime(doc(pricing))).toBe(true);
    expect(isRealtime(doc({ type: 'event', event: 'purchase', did: true, lastDays: 3 }))).toBe(false);
    expect(joinsByTime(doc(pricing))).toBe(false);
    expect(joinsByTime(doc({ ...pricing, did: false }))).toBe(true);
    expect(realtimeWindowMinutes(doc(pricing, { op: 'or', rules: [trial] }))).toBe(60);
    expect(realtimeWindowMinutes(doc({ type: 'event', event: 'purchase', did: true, lastDays: 3 }))).toBe(0);
    for (const bad of [
      { ...pricing, lastMinutes: 0 },
      { ...pricing, lastMinutes: 1441 },
      { ...pricing, lastDays: 2 },
      { ...pricing, from: '2026-01-01' },
      { ...pricing, pathStartsWith: 'pricing' },
      { type: 'event', event: 'purchase', did: true, pathStartsWith: '/pricing' },
      { type: 'event', event: 'page_view', did: true, name: 'signup' },
      { type: 'event', event: 'purchase', did: true, property: { key: 'plan', value: 'pro' } },
    ]) {
      expect(checkRules(doc(bad), noContext).length, JSON.stringify(bad)).toBeGreaterThan(0);
    }
    expect(describeRules(doc(pricing), 'en')).toContain('in the last 10 minutes');
    expect(describeRules(doc(pricing), 'hi')).toContain('पिछले 10 मिनट में');
    expect(describeRules(doc(trial), 'ar')).toContain('خلال آخر 60 دقيقة');
  });
});

describe('Real-time segments (M21-06)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let marketer: request.Agent;
  let viewer: request.Agent;
  let desertOwner: request.Agent;
  let segments: SegmentsService;
  const city = `Rttown${unique()}`;
  const people: Record<string, string> = {};

  const contact = async (firstName: string) =>
    (await owner.post('/v1/contacts').send({ firstName, lastName: `Rt${unique()}`, email: `rt.${unique()}@example.in`, city }).expect(201)).body.id as string;
  const consent = (id: string) => owner.post(`/v1/contacts/${id}/consent`).send({ purpose: 'email', status: 'given' }).expect(201);
  /** What the website script / Events API put on the timeline (page_view / site_event). */
  const activity = (contactId: string, type: 'page_view' | 'site_event', summary: Record<string, unknown>, agoMs = 0) =>
    asAdmin((admin) =>
      admin.query(`INSERT INTO contacts.events (tenant_id, contact_id, type, occurred_at, channel, summary, source) VALUES ($1, $2, $3, now() - make_interval(secs => $4::float8 / 1000), 'web', $5::jsonb, 'site_script')`, [
        LOTUS_ID,
        contactId,
        type,
        agoMs,
        JSON.stringify(summary),
      ]),
    );
  // M20 builder: other test files deliver the same subscriber at the same time (the cursor is taken
  // with SKIP LOCKED), so an empty round may only mean "busy elsewhere": try a few more times.
  const deliver = async () => {
    let empty = 0;
    for (let round = 0; round < 500 && empty < 10; round += 1) {
      if ((await app.get(EventLogService).deliver(['segments.realtime'])).delivered) empty = 0;
      else {
        empty += 1;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    }
  };
  const timeline = (id: string, segmentId: string) =>
    asAdmin(async (admin) => (await admin.query(`SELECT type FROM contacts.events WHERE contact_id = $1 AND summary->>'segmentId' = $2 ORDER BY seq`, [id, segmentId])).rows.map((row) => row.type));
  const published = (id: string) =>
    asAdmin(async (admin) => (await admin.query(`SELECT name FROM eventlog.events WHERE contact_id = $1 AND name LIKE 'segment.%' ORDER BY seq`, [id])).rows.map((row) => row.name));

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    segments = app.get(SegmentsService);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    desertOwner = await signedIn(app, mailer, DESERT_OWNER);
    people.asha = await contact('Asha');
    people.ravi = await contact('Ravi');
    people.noConsent = await contact('Neha');
    await consent(people.asha);
    await consent(people.ravi);
    await segments.processQueue();
    await deliver();
  });

  afterAll(async () => {
    await segments.processQueue();
    await app.get(ContactsService).idle();
    await app.close();
  });

  it('joins within seconds through the event log, publishes segment.entered, and leaves when the window passes', async () => {
    const rules = doc({ type: 'field', field: 'city', operator: 'equals', value: city }, { type: 'event', event: 'page_view', did: true, lastMinutes: 10, pathStartsWith: '/pricing' });
    const segment = (await marketer.post('/v1/segments').send({ name: `Pricing now ${unique()}`, rules, marketableFor: ['email'] }).expect(201)).body;
    expect(segment.realtime).toBe(true);
    expect(segment.memberCount).toBe(0);
    const listed = (await marketer.get('/v1/segments').expect(200)).body.items.find((item: { id: string }) => item.id === segment.id);
    expect(listed.realtime).toBe(true);

    // Asha views /pricing/plans close to the end of the window; Ravi reads the blog; Neha (no email consent) views pricing.
    await activity(people.asha!, 'page_view', { page: '/Pricing/plans' }, 10 * 60_000 - 6_000);
    await activity(people.ravi!, 'page_view', { page: '/blog' });
    await activity(people.noConsent!, 'page_view', { page: '/pricing' });
    const started = Date.now();
    await deliver();
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(await segments.members(LOTUS_ID, segment.id)).toEqual([people.asha]);
    expect(await timeline(people.asha!, segment.id)).toEqual(['segment_joined']);
    expect(await published(people.asha!)).toContain('segment.entered');
    // The change queue sees the same events afterwards and changes nothing (no second "joined").
    await segments.processQueue();
    expect(await timeline(people.asha!, segment.id)).toEqual(['segment_joined']);

    const stats = (await viewer.get(`/v1/segments/${segment.id}/realtime`).expect(200)).body;
    expect(stats).toMatchObject({ members: 1, joinedLastHour: 1, leftLastHour: 0 });
    expect(stats.latency.joins).toBe(1);
    expect(stats.latency.p50).toBeGreaterThanOrEqual(0);
    expect(stats.latency.p95).toBeLessThan(5_000);

    // The window passes: the 15-second check takes Asha out; segment.left is published.
    await wait(Math.max(0, 6_500 - (Date.now() - started)));
    await segments.expireRealtime();
    expect(await segments.members(LOTUS_ID, segment.id)).toEqual([]);
    expect(await timeline(people.asha!, segment.id)).toEqual(['segment_joined', 'segment_left']);
    expect(await published(people.asha!)).toEqual(expect.arrayContaining(['segment.entered', 'segment.left']));
    expect((await owner.get(`/v1/segments/${segment.id}/realtime`).expect(200)).body).toMatchObject({ members: 0, joinedLastHour: 1, leftLastHour: 1 });

    // Another company's segment is "not found".
    await desertOwner.get(`/v1/segments/${segment.id}/realtime`).expect(404);
    // An edit without a minute window makes it an ordinary segment.
    const plain = (await marketer.patch(`/v1/segments/${segment.id}`).send({ name: segment.name, rules: doc({ type: 'field', field: 'city', operator: 'equals', value: city }), marketableFor: ['email'] }).expect(200)).body;
    expect(plain.realtime).toBe(false);
  }, 30_000);

  it('event name and property conditions; "did not … in the last N minutes" segments are rebuilt by the check', async () => {
    const inCity = { type: 'field', field: 'city', operator: 'equals', value: city };
    await activity(people.ravi!, 'site_event', { event: 'trial_started', props: { plan: 'pro' } });
    await activity(people.asha!, 'site_event', { event: 'trial_started', props: { plan: 'basic' } });
    const preview = (await marketer.post('/v1/segments/preview').send({ rules: doc(inCity, { type: 'event', event: 'site_event', did: true, lastMinutes: 30, name: 'Trial_Started', property: { key: 'plan', value: 'pro' } }) }).expect(200)).body;
    expect(preview.matched).toBe(1);
    expect(preview.sample.map((row: { id: string }) => row.id)).toEqual([people.ravi]);

    const quiet = (await marketer
      .post('/v1/segments')
      .send({ name: `No trial ${unique()}`, rules: doc(inCity, { type: 'event', event: 'site_event', did: false, lastMinutes: 30, name: 'trial_started' }), marketableFor: ['email'] })
      .expect(201)).body;
    expect(quiet.realtime).toBe(true);
    expect(quiet.memberCount).toBe(0);
    await segments.expireRealtime();
    expect(await segments.members(LOTUS_ID, quiet.id)).toEqual([]);
  });

  it('fix round 1: a delivery backlog within the segment\'s own window still joins; join handlers run once, after commit', async () => {
    const seen: { contactIds: string[]; committed: boolean }[] = [];
    let segmentId = '';
    segments.onJoin(async (event) => {
      if (event.segmentId !== segmentId) return;
      // The membership is already visible to everyone else: the delivery has committed.
      const visible = (await asAdmin((admin) => admin.query('SELECT 1 FROM segments.memberships WHERE segment_id = $1 AND contact_id = ANY($2::uuid[])', [segmentId, event.contactIds]))).rowCount;
      seen.push({ contactIds: event.contactIds, committed: visible === event.contactIds.length });
    });
    const rules = doc({ type: 'field', field: 'city', operator: 'equals', value: city }, { type: 'event', event: 'page_view', did: true, lastMinutes: 30, pathStartsWith: '/demo' });
    segmentId = (await marketer.post('/v1/segments').send({ name: `Demo backlog ${unique()}`, rules, marketableFor: ['email'] }).expect(201)).body.id;
    await deliver();
    await activity(people.ravi!, 'page_view', { page: '/demo' });
    // Delivery fell 15 minutes behind (more than the old fixed 10 minutes, less than this segment's 30).
    await asAdmin(async (admin) => {
      // (The event log is append-only: the test steps around its guard trigger to age the event.)
      await admin.query(`SET session_replication_role = replica`);
      await admin.query(`UPDATE eventlog.events SET recorded_at = now() - interval '15 minutes' WHERE contact_id = $1 AND recorded_at > now() - interval '1 minute'`, [people.ravi]);
    });
    await deliver();
    expect(await segments.members(LOTUS_ID, segmentId)).toEqual([people.ravi]);
    expect(seen).toEqual([{ contactIds: [people.ravi], committed: true }]);

    // A delivery that is rolled back queues its join work but never runs it.
    await asAdmin((admin) => admin.query('DELETE FROM segments.memberships WHERE segment_id = $1', [segmentId]));
    const queued: (() => void | Promise<void>)[] = [];
    await asAdmin(async (admin) => {
      await admin.query('BEGIN');
      await admin.query(`SELECT set_config('app.tenant_id', $1, true)`, [LOTUS_ID]);
      await segments.onLoggedEvent({ tenantId: LOTUS_ID, contactId: people.ravi!, name: 'contact.page_view', recordedAt: new Date() }, admin as never, { afterCommit: (work) => void queued.push(work) });
      await admin.query('ROLLBACK');
    });
    await wait(50);
    expect(queued).toHaveLength(1);
    expect(seen).toHaveLength(1);
    // An event older than every real-time window is history: nothing is checked.
    await asAdmin(async (admin) => {
      await admin.query('BEGIN');
      await admin.query(`SELECT set_config('app.tenant_id', $1, true)`, [LOTUS_ID]);
      await segments.onLoggedEvent({ tenantId: LOTUS_ID, contactId: people.ravi!, name: 'contact.page_view', recordedAt: new Date(Date.now() - 25 * 60 * 60_000) }, admin as never, { afterCommit: (work) => void queued.push(work) });
      await admin.query('ROLLBACK');
    });
    expect(queued).toHaveLength(1);
    await segments.recompute(LOTUS_ID, segmentId, { events: false });
  }, 30_000);

  it('checks the window values and needs segments:edit to save', async () => {
    const rules = doc({ type: 'event', event: 'page_view', did: true, lastMinutes: 2000 });
    expect((await marketer.post('/v1/segments/preview').send({ rules }).expect(400)).body.error.code).toBe('validation_failed');
    await viewer.post('/v1/segments').send({ name: `X ${unique()}`, rules: doc({ type: 'event', event: 'page_view', did: true, lastMinutes: 5 }), marketableFor: ['email'] }).expect(403);
  });
});
