// M17-01, M17-02, M17-03 through the API (fake AI provider): the mode (own, company default, no data
// change); predicted churn and conversion scores (trained on people with profiling consent only,
// reasons, starter model, segments by score, consent withdrawal, monthly retrain, drift, erasure);
// send-time optimisation (own hour, audience fallback, quiet hours, control group, lift); the
// weekly agent plan in the Inbox (one-tap approve, edit, skip, undo, kill switch, outcome report,
// the weekly run) and who may do what.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type pg from 'pg';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SEED_SENDS } from '../../../scripts/seed-email.ts';
import { AGENCY, DESERT_OWNER, LOTUS_ID, LOTUS_MANAGER, LOTUS_MARKETER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { Database } from '../../database/database.js';
import { resetAiLimits } from '../ai/ai-scope.js';
import { permissionsOf } from '../identity/permissions.js';
import { SegmentsService } from '../segments/segments.service.js';
import { AutopilotService } from './autopilot.service.js';
import { ScoresService } from './scores.service.js';
import { SendTimesService } from './send-times.service.js';

const unique = () => Math.random().toString(36).slice(2, 8);
const DAY = 86_400_000;

describe('Autopilot and advanced AI (M17)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let manager: request.Agent;
  let marketer: request.Agent;
  let viewer: request.Agent;
  let agency: request.Agent;
  let desert: request.Agent;
  let scores: ScoresService;
  let sendTimes: SendTimesService;
  let autopilot: AutopilotService;
  let segments: SegmentsService;
  let lotusHome = '';
  const tag = unique();
  const now = new Date();
  const churners: string[] = [];
  const stayers: string[] = [];
  let noConsent = '';

  async function inLotus<T>(work: (client: pg.Client) => Promise<T>): Promise<T> {
    return asAdmin(async (client) => {
      await client.query('BEGIN');
      await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [LOTUS_ID]);
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    });
  }
  const ago = (days: number) => new Date(now.getTime() - days * DAY);

  /** A customer with purchases (days ago), email opens, email consent and (optionally) profiling consent. */
  async function customer(client: pg.Client, name: string, purchases: number[], opens: number[], profiling: boolean): Promise<string> {
    const id = randomUUID();
    await client.query(
      `INSERT INTO contacts.contacts (id, first_name, last_name, display_name, email, country, source, brand_ids, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, 'IN', 'manual', $6, $7, $7)`,
      [id, name, tag, `${name} ${tag}`, `${name.toLowerCase()}.${tag}@example.in`, [lotusHome], ago(900)],
    );
    await client.query(`INSERT INTO contacts.consent_records (contact_id, purpose, status, source, occurred_at) VALUES ($1, 'email', 'given', 'manual', $2)`, [id, ago(800)]);
    if (profiling) await client.query(`INSERT INTO contacts.consent_records (contact_id, purpose, status, source, occurred_at) VALUES ($1, 'profiling', 'given', 'manual', $2)`, [id, ago(800)]);
    for (const days of purchases) await client.query(`INSERT INTO contacts.events (contact_id, type, occurred_at, source, amount, currency) VALUES ($1, 'purchase', $2, 'store', 2500, 'INR')`, [id, ago(days)]);
    for (const days of opens) await client.query(`INSERT INTO contacts.events (contact_id, type, channel, occurred_at, source) VALUES ($1, 'message_opened', 'email', $2, 'email')`, [id, ago(days)]);
    return id;
  }

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    scores = app.get(ScoresService);
    sendTimes = app.get(SendTimesService);
    autopilot = app.get(AutopilotService);
    segments = app.get(SegmentsService);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    manager = await signedIn(app, mailer, LOTUS_MANAGER);
    marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    agency = await signedIn(app, mailer, AGENCY);
    // The agency works in Lotus (Lotus Home only) for this file.
    await agency.put('/v1/session/company').send({ companyId: LOTUS_ID }).expect(200);
    desert = await signedIn(app, mailer, DESERT_OWNER);
    await asAdmin((client) => resetAiLimits(client));
    // The sample data puts the Lotus Owner in Autopilot mode: start from the defaults.
    await asAdmin((client) => client.query(`DELETE FROM autopilot.user_modes WHERE tenant_id = $1`, [LOTUS_ID]));
    lotusHome = await asAdmin(async (client) => (await client.query<{ id: string }>(`SELECT id FROM tenant.brands WHERE tenant_id = $1 AND name = 'Lotus Home'`, [LOTUS_ID])).rows[0]!.id);
    // Churners bought long ago and stopped; stayers kept buying and opening emails.
    await inLotus(async (client) => {
      for (let i = 0; i < 22; i += 1) churners.push(await customer(client, `Churn${i}`, [300 + i, 250 + i], [], true));
      for (let i = 0; i < 22; i += 1) stayers.push(await customer(client, `Stay${i}`, [200, 150 + i, 120, 100, 20 + i], [100, 96, 93, 30], true));
      noConsent = await customer(client, 'Private', [300, 250], [], false);
    });
  });

  afterAll(async () => {
    await asAdmin(async (client) => {
      await client.query(`DELETE FROM autopilot.user_modes WHERE tenant_id = $1`, [LOTUS_ID]);
      await client.query(`UPDATE autopilot.settings SET default_mode = 'guided', paused = false, sto_control_percent = 10 WHERE tenant_id = $1`, [LOTUS_ID]);
    });
    await app.close();
  });

  // ------------------------------------------------------------------ M17-01 the mode
  it('the mode: a person’s own setting with a company default; switching changes no data', async () => {
    expect((await owner.get('/v1/autopilot/mode').expect(200)).body).toMatchObject({ mode: 'guided', own: null, companyDefault: 'guided', modes: ['autopilot', 'guided', 'expert'] });
    const contactsBefore = await asAdmin(async (client) => (await client.query<{ n: number }>(`SELECT count(*)::int AS n FROM contacts.contacts WHERE tenant_id = $1`, [LOTUS_ID])).rows[0]!.n);
    expect((await marketer.put('/v1/autopilot/mode').send({ mode: 'autopilot' }).expect(200)).body).toMatchObject({ mode: 'autopilot', own: 'autopilot' });
    expect((await owner.get('/v1/autopilot/mode').expect(200)).body.mode).toBe('guided');
    await marketer.put('/v1/autopilot/mode').send({ mode: 'turbo' }).expect(400);
    // The company default: Owners and Marketing managers.
    await marketer.patch('/v1/autopilot/settings').send({ defaultMode: 'expert' }).expect(403);
    await owner.patch('/v1/autopilot/settings').send({ defaultMode: 'expert' }).expect(200);
    expect((await viewer.get('/v1/autopilot/mode').expect(200)).body).toMatchObject({ mode: 'expert', own: null });
    expect((await marketer.get('/v1/autopilot/mode').expect(200)).body.mode).toBe('autopilot');
    expect((await marketer.put('/v1/autopilot/mode').send({ mode: null }).expect(200)).body).toMatchObject({ mode: 'expert', own: null });
    await owner.patch('/v1/autopilot/settings').send({ defaultMode: 'guided' }).expect(200);
    // R-MODE-2: the data is the same in every mode.
    expect(await asAdmin(async (client) => (await client.query<{ n: number }>(`SELECT count(*)::int AS n FROM contacts.contacts WHERE tenant_id = $1`, [LOTUS_ID])).rows[0]!.n)).toBe(contactsBefore);
    const audit = await asAdmin((client) => client.query(`SELECT record_type FROM audit.entries WHERE tenant_id = $1 AND record_type IN ('user_mode', 'autopilot_settings') AND occurred_at >= $2`, [LOTUS_ID, now]));
    expect(audit.rows.map((row) => row.record_type)).toEqual(expect.arrayContaining(['user_mode', 'autopilot_settings']));
  });

  // ------------------------------------------------------------------ M17-03 scores
  it('churn scores: trained on purchases of people with profiling consent, with top reasons; the starter model with few leads', async () => {
    const trained = (await owner.post('/v1/scores/train').send({ kind: 'churn' }).expect(200)).body;
    const churn = trained.items.find((item: { kind: string }) => item.kind === 'churn');
    expect(churn.model).toMatchObject({ method: 'trained', trigger: 'manual', metrics: { aucOn: expect.any(String) } });
    expect(churn.model.metrics.positives).toBeGreaterThanOrEqual(22);
    expect(churn.model.metrics.negatives).toBeGreaterThanOrEqual(22);
    // Well above chance (0.5). Lotus also holds buyers made by other modules' test files (M20, M22, M24),
    // whose patterns this test does not control, so a 0.8 bar flaked at 0.77-0.78.
    expect(Number(churn.model.metrics.auc)).toBeGreaterThan(0.7);
    expect(churn.model.importance.map((item: { feature: string }) => item.feature)).not.toContain('country');
    const risky = (await marketer.get(`/v1/scores/contacts/${churners[0]}`).expect(200)).body;
    expect(risky.profilingConsent).toBe(true);
    expect(risky.items[0]).toMatchObject({ kind: 'churn', band: 'high', model: { method: 'trained' } });
    expect(risky.items[0].reasons.length).toBeGreaterThan(0);
    expect(risky.items[0].reasons[0]).toMatchObject({ feature: expect.any(String), direction: expect.stringMatching(/^(up|down)$/) });
    expect((await marketer.get(`/v1/scores/contacts/${stayers[0]}`).expect(200)).body.items[0].band).toBe('low');
    // No profiling consent: no score, ever.
    expect((await marketer.get(`/v1/scores/contacts/${noConsent}`).expect(200)).body).toEqual({ profilingConsent: false, items: [] });
    expect(await asAdmin(async (client) => (await client.query(`SELECT 1 FROM predict.scores WHERE contact_id = $1`, [noConsent])).rowCount)).toBe(0);
    // Conversion: too few closed leads with consent → the starter model, shown as such.
    await scores.retrain(LOTUS_ID, 'conversion', 'first', null);
    const overview = (await marketer.get('/v1/scores').expect(200)).body;
    expect(overview.items.find((item: { kind: string }) => item.kind === 'conversion').model.method).toBe('starter');
    expect(overview.items.find((item: { kind: string }) => item.kind === 'churn').top.length).toBeGreaterThan(0);
    expect(overview.can).toMatchObject({ train: false, seeContacts: true });
    // Who may: no scores for Viewers or Agency; training for Owners and Marketing managers.
    await viewer.get('/v1/scores').expect(403);
    await agency.get('/v1/scores').expect(403);
    await marketer.post('/v1/scores/train').send({}).expect(403);
    await owner.post('/v1/scores/train').send({ kind: 'magic' }).expect(400);
    await desert.get(`/v1/scores/contacts/${churners[0]}`).expect(404);
  });

  it('segments by score include only people with profiling consent; withdrawing it removes the score', async () => {
    // Start without score segments (another file may have made them).
    await asAdmin((client) => client.query(`UPDATE segments.segments SET status = 'archived' WHERE tenant_id = $1 AND (name IN ('At risk of churn (high score)', 'Likely to buy (high score)') OR rules::text LIKE '%"type": "score"%')`, [LOTUS_ID]));
    const made = (await marketer.post('/v1/scores/segments').expect(201)).body.items;
    expect(made.map((item: { kind: string; created: boolean }) => [item.kind, item.created])).toEqual([
      ['conversion', true],
      ['churn', true],
    ]);
    const churnSegment = made.find((item: { kind: string }) => item.kind === 'churn').id as string;
    const members = async () => asAdmin(async (client) => (await client.query<{ contact_id: string }>(`SELECT contact_id FROM segments.memberships WHERE segment_id = $1`, [churnSegment])).rows.map((row) => row.contact_id));
    expect(await members()).toEqual(expect.arrayContaining(churners.slice(0, 5)));
    expect(await members()).not.toContain(noConsent);
    expect(await members()).not.toContain(stayers[0]);
    // A band or a range is needed.
    await marketer.post('/v1/segments').send({ name: `Score ${tag}`, rules: { version: 1, root: { op: 'and', rules: [{ type: 'score', model: 'churn' }] } } }).expect(400);
    // Withdrawn profiling consent: no score shown at once, the score goes at the next scoring, the segment follows.
    await owner.post(`/v1/contacts/${churners[1]}/consent`).send({ purpose: 'profiling', status: 'withdrawn', source: 'manual' }).expect(201);
    expect((await marketer.get(`/v1/scores/contacts/${churners[1]}`).expect(200)).body.profilingConsent).toBe(false);
    await scores.rescore(LOTUS_ID, 'churn');
    expect(await asAdmin(async (client) => (await client.query(`SELECT 1 FROM predict.scores WHERE contact_id = $1`, [churners[1]])).rowCount)).toBe(0);
    await segments.recompute(LOTUS_ID, churnSegment, { events: false });
    expect(await members()).not.toContain(churners[1]);
  });

  it('a score rule needs scores:view: Agency and Viewers are refused, also through a segment built on scores (WD-222)', async () => {
    const scoreRule = { version: 1, root: { op: 'and', rules: [{ type: 'score', model: 'churn', band: ['high'] }] } };
    const agencyBrand = await asAdmin(async (client) => (await client.query<{ brand_id: string }>(`SELECT mb.brand_id FROM identity.membership_brands mb JOIN identity.users u ON u.id = mb.user_id WHERE u.email = $1 AND mb.tenant_id = $2 LIMIT 1`, [AGENCY, LOTUS_ID])).rows[0]!.brand_id);
    // Someone with scores:view previews and saves it.
    expect((await marketer.post('/v1/segments/preview').send({ rules: scoreRule }).expect(200)).body.matched).toBeGreaterThan(0);
    const allowed = (await marketer.post('/v1/segments').send({ name: `Score ok ${tag}`, rules: scoreRule }).expect(201)).body;
    // Agency: no preview, no save, no edit to a score rule; not through "member of" a score segment either.
    const refusedPreview = (await agency.post('/v1/segments/preview').send({ rules: scoreRule, brandId: agencyBrand }).expect(403)).body;
    expect(refusedPreview.error.code).toBe('segment_score_forbidden');
    expect(JSON.stringify(refusedPreview)).not.toContain('sample');
    expect((await agency.post('/v1/segments').send({ name: `Score agency ${tag}`, brandId: agencyBrand, rules: scoreRule }).expect(403)).body.error.code).toBe('segment_score_forbidden');
    const nested = { version: 1, root: { op: 'and', rules: [{ op: 'or', rules: [{ type: 'field', field: 'country', operator: 'in', value: ['IN'] }, { type: 'score', model: 'conversion', atLeast: 50 }] }] } };
    expect((await agency.post('/v1/segments/preview').send({ rules: nested, brandId: agencyBrand }).expect(403)).body.error.code).toBe('segment_score_forbidden');
    const viaMember = { version: 1, root: { op: 'and', rules: [{ type: 'member', of: allowed.id, member: true }] } };
    // (Agency cannot even refer to a company-wide segment; a Viewer can, and is refused.)
    await agency.post('/v1/segments/preview').send({ rules: viaMember, brandId: agencyBrand }).expect(400);
    expect((await viewer.post('/v1/segments/preview').send({ rules: viaMember }).expect(403)).body.error.code).toBe('segment_score_forbidden');
    const own = (await agency.post('/v1/segments').send({ name: `Agency own ${tag}`, brandId: agencyBrand, rules: { version: 1, root: { op: 'and', rules: [{ type: 'field', field: 'country', operator: 'in', value: ['IN'] }] } } }).expect(201)).body;
    expect((await agency.patch(`/v1/segments/${own.id}`).send({ rules: scoreRule }).expect(403)).body.error.code).toBe('segment_score_forbidden');
    // Viewers cannot preview one either (counts and masked names).
    expect((await viewer.post('/v1/segments/preview').send({ rules: scoreRule }).expect(403)).body.error.code).toBe('segment_score_forbidden');
    // A marketer may still use "member of" the score segment.
    await marketer.post('/v1/segments/preview').send({ rules: viaMember }).expect(200);
    await asAdmin((client) => client.query(`UPDATE segments.segments SET status = 'archived' WHERE id = ANY($1::uuid[])`, [[allowed.id, own.id]]));
  });

  it('CW-2: the scores overview lists only people whose profiling consent is given now', async () => {
    const top = async () => ((await marketer.get('/v1/scores').expect(200)).body.items.find((item: { kind: string }) => item.kind === 'churn').top as { id: string }[]).map((item) => item.id);
    const first = (await top())[0]!;
    await owner.post(`/v1/contacts/${first}/consent`).send({ purpose: 'profiling', status: 'withdrawn', source: 'manual' }).expect(201);
    // Before the next scoring: no longer shown.
    expect(await top()).not.toContain(first);
    await owner.post(`/v1/contacts/${first}/consent`).send({ purpose: 'profiling', status: 'given', source: 'manual' }).expect(201);
    expect(await top()).toContain(first);
  });

  it('monthly retrain and the drift check (a large shift retrains at once and tells the Owners)', async () => {
    const active = async () => asAdmin(async (client) => (await client.query<{ version: number; trigger: string }>(`SELECT version, trigger FROM predict.models WHERE tenant_id = $1 AND kind = 'churn' AND status = 'active'`, [LOTUS_ID])).rows[0]!);
    const before = await active();
    // Within the month: only new scores and a drift check.
    expect(await scores.due(LOTUS_ID, new Date(now.getTime() + 2 * DAY))).toBe(true);
    await scores.runCompany(LOTUS_ID, new Date(now.getTime() + 2 * DAY));
    expect((await active()).version).toBe(before.version);
    // 30 days on: retrained.
    await scores.runCompany(LOTUS_ID, new Date(now.getTime() + 31 * DAY));
    expect(await active()).toMatchObject({ version: before.version + 1, trigger: 'schedule' });
    // Half a year without new purchases: everyone looks very different → drift → retrained, Inbox notice.
    expect(await scores.rescore(LOTUS_ID, 'churn', new Date(now.getTime() + 250 * DAY))).toBe('high');
    expect(await active()).toMatchObject({ version: before.version + 2, trigger: 'drift' });
    const notice = await asAdmin((client) => client.query(`SELECT status, requester_type, agent_name FROM inbox.requests WHERE tenant_id = $1 AND type = 'predict.model-drift'`, [LOTUS_ID]));
    expect(notice.rows[0]).toMatchObject({ status: 'awaiting_approval', requester_type: 'agent', agent_name: 'Lead agent' });
    // Back to today's model and scores for the rest of this file.
    await scores.retrain(LOTUS_ID, 'churn', 'manual', null);
  });

  it('erasure removes the person’s scores and send-time profiles', async () => {
    const person = churners[2]!;
    await marketer.get(`/v1/send-times/contacts/${person}`).expect(200);
    expect(await asAdmin(async (client) => (await client.query(`SELECT 1 FROM predict.send_times WHERE contact_id = $1`, [person])).rowCount)).toBeGreaterThan(0);
    const created = (await owner.post('/v1/privacy/requests').send({ contactId: person, type: 'erasure', receivedVia: 'email' }).expect(201)).body;
    await owner.post(`/v1/privacy/requests/${created.id}/erase`).send({ confirm: 'ERASE' }).expect(200);
    const left = await asAdmin(async (client) => ({
      scores: (await client.query(`SELECT 1 FROM predict.scores WHERE contact_id = $1`, [person])).rowCount,
      times: (await client.query(`SELECT 1 FROM predict.send_times WHERE contact_id = $1`, [person])).rowCount,
    }));
    expect(left).toEqual({ scores: 0, times: 0 });
    // CW-4: reading an erased person's send times is 404 and never rebuilds a profile.
    await marketer.get(`/v1/send-times/contacts/${person}`).expect(404);
    expect(await asAdmin(async (client) => (await client.query(`SELECT 1 FROM predict.send_times WHERE contact_id = $1`, [person])).rowCount)).toBe(0);
  });

  // ------------------------------------------------------------------ M17-02 send times
  it('send-time optimisation: own hour per channel, audience fallback, quiet hours, control group, lift', async () => {
    await marketer.patch('/v1/send-times/settings').send({ controlPercent: 0 }).expect(403);
    await owner.patch('/v1/send-times/settings').send({ controlPercent: 60 }).expect(400);
    await owner.patch('/v1/send-times/settings').send({ controlPercent: 0 }).expect(200);
    // WhatsApp clicks: A late at night (23:10 India time), C at 19:10 (12 times), B never.
    const ids = await inLotus(async (client) => {
      const make = async (name: string, hours: number, count: number) => {
        const id = await customer(client, name, [], [], true);
        for (let i = 0; i < count; i += 1) {
          const day = new Date(now.getTime() - (i + 2) * DAY).toISOString().slice(0, 10);
          await client.query(`INSERT INTO contacts.events (contact_id, type, channel, occurred_at, source) VALUES ($1, 'message_clicked', 'whatsapp', ($2::date + make_interval(hours => $3, mins => 10)) AT TIME ZONE 'Asia/Kolkata', 'whatsapp')`, [id, day, hours]);
        }
        return id;
      };
      return { a: await make('Night', 23, 3), b: await make('Fresh', 0, 0), c: await make('Evening', 19, 12) };
    });
    const tomorrow = new Date(now.getTime() + DAY).toISOString().slice(0, 10);
    const at = new Date(`${tomorrow}T04:30:00Z`); // 10:00 India time
    const plan = await sendTimes.plan(LOTUS_ID, { sendId: randomUUID(), channel: 'whatsapp', category: 'promotional', contactIds: [ids.a, ids.b, ids.c], at });
    // A's own hour (23:00) is inside India's promotional quiet hours: moved to the next opening (10:00).
    expect(plan.get(ids.a)).toMatchObject({ group: 'contact', moved: true });
    expect(plan.get(ids.a)!.due.toISOString()).toBe(new Date(at.getTime() + DAY).toISOString());
    expect(plan.get(ids.c)).toMatchObject({ group: 'contact', moved: false });
    expect(plan.get(ids.c)!.due.toISOString()).toBe(`${tomorrow}T13:30:00.000Z`);
    // B has no history: the audience's best hour.
    expect(plan.get(ids.b)).toMatchObject({ group: 'segment' });
    expect(plan.get(ids.b)!.due.toISOString()).toBe(`${tomorrow}T13:30:00.000Z`);
    // The model is per channel: by email, A has no history.
    const own = (await marketer.get(`/v1/send-times/contacts/${ids.a}`).expect(200)).body.items;
    expect(own.find((item: { channel: string }) => item.channel === 'whatsapp')).toMatchObject({ source: 'contact', localHour: 23 });
    expect(own.find((item: { channel: string }) => item.channel === 'email')).toMatchObject({ source: 'audience', localHour: null });
    // The control group keeps the chosen time.
    await owner.patch('/v1/send-times/settings').send({ controlPercent: 50 }).expect(200);
    const many = Array.from({ length: 40 }, () => randomUUID());
    const withControl = await sendTimes.plan(LOTUS_ID, { sendId: randomUUID(), channel: 'email', category: 'promotional', contactIds: many, at });
    const control = [...withControl.values()].filter((item) => item.group === 'control');
    expect(control.length).toBeGreaterThan(8);
    expect(control.length).toBeLessThan(32);
    expect(control.every((item) => item.due.getTime() === at.getTime())).toBe(true);
    await owner.patch('/v1/send-times/settings').send({ controlPercent: 10 }).expect(200);
    // Lift: optimised 15 of 30 opened (50.0%), control 5 of 25 (20.0%) → +30.0 points.
    // Other files may have left optimised emails: start from none counted.
    await asAdmin((client) => client.query(`UPDATE email.send_messages SET sto_group = NULL WHERE tenant_id = $1 AND sto_group IS NOT NULL`, [LOTUS_ID]));
    const send = await asAdmin(async (client) => (await client.query<{ brand_id: string }>(`SELECT brand_id FROM email.sends WHERE id = $1`, [SEED_SENDS.sentSend])).rows[0]!);
    await inLotus(async (client) => {
      for (let i = 0; i < 55; i += 1) {
        const group = i < 30 ? 'contact' : 'control';
        const opened = i < 15 || (i >= 30 && i < 35);
        await client.query(
          `INSERT INTO email.send_messages (send_id, brand_id, email, due_at, status, sent_at, human_opened_at, opened_at, sto_group) VALUES ($1, $2, $3, now(), 'sent', now() - interval '1 day', $4, $4, $5)`,
          [SEED_SENDS.sentSend, send.brand_id, `lift${i}.${tag}@example.in`, opened ? ago(0.5) : null, group],
        );
      }
    });
    const overview = (await viewer.get('/v1/send-times').expect(200)).body;
    expect(overview.lift).toMatchObject({ optimised: { sent: 30, opened: 15, rate: '50.0' }, control: { sent: 25, opened: 5, rate: '20.0' }, points: '30.0' });
    expect(overview.channels.find((item: { channel: string }) => item.channel === 'whatsapp').ready).toBeGreaterThanOrEqual(2);
    // CW-6: Agency sees the lift of its own brands only (filtered in the query).
    const agencyBrands = await asAdmin(async (client) => (await client.query<{ brand_id: string }>(`SELECT mb.brand_id FROM identity.membership_brands mb JOIN identity.users u ON u.id = mb.user_id WHERE u.email = $1 AND mb.tenant_id = $2`, [AGENCY, LOTUS_ID])).rows.map((row) => row.brand_id));
    const agencyView = (await agency.get('/v1/send-times').expect(200)).body;
    if (agencyBrands.includes(send.brand_id)) expect(agencyView.lift).toEqual(overview.lift);
    else expect(agencyView.lift).toMatchObject({ optimised: { sent: 0 }, control: { sent: 0 }, points: null });
    if (!agencyBrands.includes(send.brand_id)) expect((agencyView.sends as { id: string }[]).map((item) => item.id)).not.toContain(SEED_SENDS.sentSend);
    await asAdmin((client) => client.query(`DELETE FROM email.send_messages WHERE email LIKE $1`, [`lift%.${tag}@example.in`]));
    await desert.get(`/v1/send-times/contacts/${ids.a}`).expect(404);
  });

  // ------------------------------------------------------------------ M17-01 the weekly plan
  it('the weekly agent plan in the Inbox: one-tap approve, edit, skip, undo, kill switch, outcome report', async () => {
    // Start without this week's (sample) plan.
    await asAdmin(async (client) => {
      await client.query(`UPDATE inbox.requests SET status = 'withdrawn' WHERE tenant_id = $1 AND type = 'autopilot.proposal' AND status = 'awaiting_approval'`, [LOTUS_ID]);
      await client.query(`DELETE FROM autopilot.proposals WHERE tenant_id = $1`, [LOTUS_ID]);
      await client.query(`DELETE FROM autopilot.plans WHERE tenant_id = $1`, [LOTUS_ID]);
      await client.query(`UPDATE segments.segments SET status = 'archived' WHERE tenant_id = $1 AND (name = 'At risk of churn (high score)' OR rules::text LIKE '%"model": "churn"%')`, [LOTUS_ID]);
    });
    await marketer.post('/v1/autopilot/plan').expect(403);
    const view = (await owner.post('/v1/autopilot/plan').expect(200)).body;
    expect(view.plan).toMatchObject({ status: 'ready', trigger: 'manual', onBehalfOf: expect.any(String) });
    expect(view.plan.summary.en).toMatch(/proposals/);
    const proposals = view.plan.proposals as { id: string; kind: string; action: string; inboxRequestId: string; status: string }[];
    const actions = proposals.map((p) => p.action);
    expect(actions).toEqual(expect.arrayContaining(['churn_segment', 'churn_winback']));
    expect(proposals.length).toBeLessThanOrEqual(5);
    // Each proposal is an Inbox request raised by the Strategist agent for the Owner.
    const requests = await asAdmin((client) => client.query(`SELECT id, status, requester_type, agent_name, requester_name FROM inbox.requests WHERE id = ANY($1::uuid[])`, [proposals.map((p) => p.inboxRequestId)]));
    expect(requests.rows).toHaveLength(proposals.length);
    for (const row of requests.rows) expect(row).toMatchObject({ status: 'awaiting_approval', requester_type: 'agent', agent_name: 'Strategist agent' });
    expect((await owner.get('/v1/inbox').expect(200)).body.items.some((item: { type: string }) => item.type === 'autopilot.proposal')).toBe(true);
    expect((await owner.post('/v1/autopilot/plan').expect(409)).body.error.code).toBe('autopilot_plan_exists');

    const segmentProposal = proposals.find((p) => p.action === 'churn_segment')!;
    const campaignProposal = proposals.find((p) => p.action === 'churn_winback')!;
    // Marketers and Viewers do not decide.
    await marketer.post(`/v1/autopilot/proposals/${segmentProposal.id}/approve`).expect(403);
    await viewer.post(`/v1/autopilot/proposals/${segmentProposal.id}/approve`).expect(403);
    expect((await viewer.get('/v1/autopilot').expect(200)).body.can).toEqual({ configure: false, decide: false });
    // An approver without scores:view never makes a segment built on scores.
    const database = app.get(Database);
    const noScores = { tenantId: LOTUS_ID, userId: randomUUID(), name: 'No scores', role: 'marketing_manager' as const, permissions: permissionsOf('marketing_manager').filter((permission) => permission !== 'scores:view') };
    await expect(database.inTenant(LOTUS_ID, (client) => (autopilot as unknown as { applyApproved: (...args: unknown[]) => Promise<void> }).applyApproved(client, { id: segmentProposal.inboxRequestId }, noScores))).rejects.toMatchObject({ code: 'segment_score_forbidden' });
    // CW-3: a segment someone made with the catalogue's name but other rules is never linked.
    const decoy = (await marketer.post('/v1/segments').send({ name: 'At risk of churn (high score)', rules: { version: 1, root: { op: 'and', rules: [{ type: 'field', field: 'country', operator: 'in', value: ['IN'] }] } } }).expect(201)).body;
    expect((await manager.post(`/v1/autopilot/proposals/${segmentProposal.id}/approve`).expect(409)).body.error.code).toBe('autopilot_segment_name_taken');
    await marketer.post(`/v1/segments/${decoy.id}/status`).send({ status: 'archived' }).expect(200);
    // One tap: the segment is made, audited as the agent for the person who approved.
    const approved = (await manager.post(`/v1/autopilot/proposals/${segmentProposal.id}/approve`).expect(200)).body;
    expect(approved).toMatchObject({ status: 'approved', result: { type: 'segment', created: true } });
    const segment = await asAdmin(async (client) => (await client.query<{ name: string; status: string; rules: unknown }>(`SELECT name, status, rules FROM segments.segments WHERE id = $1`, [approved.result.id])).rows[0]!);
    expect(segment).toMatchObject({ name: 'At risk of churn (high score)', status: 'active' });
    const audit = await asAdmin((client) => client.query(`SELECT actor_type, agent_name FROM audit.entries WHERE record_type = 'segment' AND record_id = $1`, [approved.result.id]));
    expect(audit.rows[0]).toMatchObject({ actor_type: 'agent', agent_name: 'Strategist agent' });
    expect((await asAdmin((client) => client.query(`SELECT status, applied_at FROM inbox.requests WHERE id = $1`, [segmentProposal.inboxRequestId]))).rows[0]).toMatchObject({ status: 'approved', applied_at: expect.any(Date) });

    // Edit before approving: a new Inbox request with the new values; the old one is withdrawn.
    await owner.put(`/v1/autopilot/proposals/${campaignProposal.id}`).send({ channels: ['fax'] }).expect(400);
    const edited = (await owner.put(`/v1/autopilot/proposals/${campaignProposal.id}`).send({ name: `Win-back ${tag}`, channels: ['email', 'whatsapp'] }).expect(200)).body;
    expect(edited).toMatchObject({ edited: true, status: 'proposed' });
    expect(edited.inboxRequestId).not.toBe(campaignProposal.inboxRequestId);
    expect((await asAdmin((client) => client.query(`SELECT status FROM inbox.requests WHERE id = $1`, [campaignProposal.inboxRequestId]))).rows[0]!.status).toBe('withdrawn');
    // Approving a campaign proposal makes a DRAFT with no budget, on the approved segment: nothing is sent or spent.
    const campaign = (await owner.post(`/v1/autopilot/proposals/${campaignProposal.id}/approve`).expect(200)).body;
    expect(campaign.result).toMatchObject({ type: 'campaign', created: true });
    const draft = await asAdmin(async (client) => (await client.query<{ name: string; status: string; budget: string | null; channels: string[]; segment_ids: string[] }>(`SELECT name, status, budget, channels, segment_ids FROM campaigns.campaigns WHERE id = $1`, [campaign.result.id])).rows[0]!);
    expect(draft).toMatchObject({ name: `Win-back ${tag}`, status: 'draft', budget: null, channels: ['email', 'whatsapp'], segment_ids: [approved.result.id] });
    const sent = await asAdmin(async (client) => ({
      email: (await client.query(`SELECT 1 FROM email.sends s JOIN campaigns.activities a ON a.id = s.activity_id WHERE a.campaign_id = $1`, [campaign.result.id]).catch(() => ({ rowCount: 0 }))).rowCount,
      messages: (await client.query(`SELECT 1 FROM messaging.messages WHERE campaign_id = $1`, [campaign.result.id])).rowCount,
    }));
    expect(sent).toEqual({ email: 0, messages: 0 });
    // Undo within 24 hours: the draft is archived; not twice.
    expect((await owner.post(`/v1/autopilot/proposals/${campaignProposal.id}/undo`).expect(200)).body.status).toBe('undone');
    expect((await asAdmin((client) => client.query(`SELECT status FROM campaigns.campaigns WHERE id = $1`, [campaign.result.id]))).rows[0]!.status).toBe('archived');
    expect((await owner.post(`/v1/autopilot/proposals/${campaignProposal.id}/undo`).expect(409)).body.error.code).toBe('autopilot_undo_not_possible');
    // Skip: the Inbox request is rejected.
    const rest = proposals.filter((p) => p.id !== segmentProposal.id && p.id !== campaignProposal.id);
    if (rest[0]) {
      expect((await owner.post(`/v1/autopilot/proposals/${rest[0].id}/skip`).send({}).expect(200)).body.status).toBe('skipped');
      expect((await asAdmin((client) => client.query(`SELECT status FROM inbox.requests WHERE id = $1`, [rest[0]!.inboxRequestId]))).rows[0]!.status).toBe('rejected');
      await owner.post(`/v1/autopilot/proposals/${rest[0].id}/approve`).expect(409);
    }
    // Another company never sees them.
    await desert.put(`/v1/autopilot/proposals/${segmentProposal.id}`).send({ title: 'x' }).expect(404);
    expect((await desert.get('/v1/autopilot').expect(200)).body.plan?.id).not.toBe(view.plan.id);

    // The kill switch: approvals are refused (here and in the Inbox), and no plan is prepared.
    await marketer.post('/v1/autopilot/pause').send({ paused: true }).expect(403);
    expect((await owner.post('/v1/autopilot/pause').send({ paused: true }).expect(200)).body.settings).toMatchObject({ paused: true, pausedBy: expect.any(String) });
    if (rest[1]) {
      expect((await owner.post(`/v1/autopilot/proposals/${rest[1].id}/approve`).expect(409)).body.error.code).toBe('autopilot_paused');
      expect((await owner.post(`/v1/inbox/${rest[1].inboxRequestId}/approve`).send({}).expect(409)).body.error.code).toBe('autopilot_paused');
    }
    expect((await owner.post('/v1/autopilot/plan').expect(409)).body.error.code).toBe('autopilot_paused');
    await owner.post('/v1/autopilot/pause').send({ paused: false }).expect(200);

    // The weekly outcome report: what was approved, skipped, undone and made; an Inbox notice.
    const outcome = (await autopilot.writeOutcome(LOTUS_ID, view.plan.id, new Date(now.getTime() + 8 * DAY)))!;
    expect(outcome.counts).toMatchObject({ proposed: proposals.length, approved: 1, undone: 1, skipped: rest[0] ? 1 : 0, edited: 1, made: 1 });
    expect((outcome.summary as Record<string, string>).en).toMatch(/approved 1/);
    const report = (await viewer.get('/v1/autopilot').expect(200)).body.plan;
    expect(report.outcome.counts.approved).toBe(1);
    expect((await asAdmin((client) => client.query(`SELECT agent_name FROM inbox.requests WHERE tenant_id = $1 AND type = 'autopilot.outcome' AND record_id = $2`, [LOTUS_ID, view.plan.id]))).rows[0]).toMatchObject({ agent_name: 'Analyst agent' });
  });

  it('the weekly run prepares the plan on the company’s day and hour when autopilot is in use', async () => {
    await asAdmin((client) => client.query(`DELETE FROM autopilot.plans WHERE tenant_id = $1 AND week_start > current_date`, [LOTUS_ID]));
    // Not in use: nothing.
    const nextWeek = new Date(now.getTime() + 7 * DAY);
    const local = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Kolkata', weekday: 'short' }).format(nextWeek);
    const weekday = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(local) + 1;
    await owner.patch('/v1/autopilot/settings').send({ planWeekday: weekday, planHour: 0 }).expect(200);
    const lotusNext = async () => asAdmin(async (client) => (await client.query<{ id: string; trigger: string; status: string }>(`SELECT id, trigger, status FROM autopilot.plans WHERE tenant_id = $1 AND week_start > current_date`, [LOTUS_ID])).rows);
    await autopilot.tick(nextWeek);
    expect(await lotusNext()).toEqual([]);
    // A person in Autopilot mode puts the company in use.
    await marketer.put('/v1/autopilot/mode').send({ mode: 'autopilot' }).expect(200);
    await autopilot.tick(nextWeek);
    await autopilot.tick(nextWeek);
    const plans = await lotusNext();
    expect(plans).toHaveLength(1);
    expect(plans[0]).toMatchObject({ trigger: 'schedule', status: 'ready' });
    const run = { prepared: [plans[0]!.id] };
    // The week before's open proposals were withdrawn.
    expect(await asAdmin(async (client) => (await client.query(`SELECT 1 FROM autopilot.proposals WHERE tenant_id = $1 AND status = 'proposed' AND plan_id <> $2`, [LOTUS_ID, run.prepared[0]])).rowCount)).toBe(0);
    await marketer.put('/v1/autopilot/mode').send({ mode: null }).expect(200);
  });
});
