// M06-03, M06-04: email sends and the suppression list through the API: set-up and audience
// breakdown, refusals (unapproved version, footer without a postal address, past times), test sends
// to the team, send now and scheduled sends through the dispatcher (gate per recipient, merge tags,
// List-Unsubscribe one-click headers, throttling, idempotency after a restart, send-time
// optimisation), cancel, provider events on recipient rows (soft-bounce retries then suppression,
// hard bounce), one-click unsubscribe, the suppression list (masking, Agency scope, add, lift with
// reason, complaint confirmation, CSV), roles and company isolation. Assertions use only rows these
// tests create (by id) or the fixed seed ids.
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { SEED_EMAIL, SEED_SENDS } from '../../../scripts/seed-email.ts';
import { AGENCY, DESERT_BLOOM_ID, DESERT_OWNER, LOTUS_ID, LOTUS_MARKETER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { setUpApp } from '../../app-setup.js';
import { AppModule } from '../../app.module.js';
import { MAILER } from '../identity/mailer.js';
import { type CapturedEmail, type DefaultEmailDelivery, EMAIL_DELIVERY } from './delivery.js';
import { EmailEventsService, SOFT_BOUNCE_RETRY_WINDOW_HOURS } from './events.service.js';
import { SendDispatcher, THROTTLE_BACKOFF_SECONDS } from './send-dispatcher.js';
import { localOf, SendsService, zonedInstant } from './sends.service.js';

const unique = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
const REPUBLIC_DAY_EMAIL = '7e3a0000-0000-4000-8000-100000000002'; // seeded, awaiting approval
const DIWALI_CAMPAIGN = 'ca400000-0000-4000-8000-100000000001'; // seeded, Running
const DIWALI_EMAIL_ACTIVITY = 'ac700000-0000-4000-8000-100000000002';
const REPUBLIC_DAY_CAMPAIGN = 'ca400000-0000-4000-8000-100000000002'; // seeded, Draft

describe('email sends and suppression (M06-03, M06-04)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let delivery: DefaultEmailDelivery;
  let dispatcher: SendDispatcher;
  let owner: request.Agent;
  let marketer: request.Agent;
  let viewer: request.Agent;
  let agency: request.Agent;
  let desert: request.Agent;
  let home: string;
  let kids: string;
  let ownerId: string;
  const noSleep = async () => {};

  beforeAll(async () => {
    await resetSignInLimits();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MAILER)
      .useValue(mailer)
      .compile();
    app = setUpApp(moduleRef.createNestApplication({ logger: false, bodyParser: false }));
    await app.init();
    delivery = app.get(EMAIL_DELIVERY);
    dispatcher = app.get(SendDispatcher);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    agency = await signedIn(app, mailer, AGENCY);
    await agency.put('/v1/session/company').send({ companyId: LOTUS_ID }).expect(200);
    desert = await signedIn(app, mailer, DESERT_OWNER);
    const brands = (await owner.get('/v1/brands').expect(200)).body.items as {
      id: string;
      name: string;
    }[];
    home = brands.find((brand) => brand.name === 'Lotus Home')!.id;
    kids = brands.find((brand) => brand.name === 'Lotus Kids')!.id;
    ownerId = (await asAdmin((client) => client.query(`SELECT id FROM identity.users WHERE email = $1`, [LOTUS_OWNER]))).rows[0].id;
  });
  afterAll(async () => {
    await app.close();
  });

  /** Contacts of Lotus Home with email consent given (or not), in a new list. */
  async function audienceOf(count: number, options: { withoutConsent?: number } = {}) {
    const list = (
      await owner
        .post('/v1/lists')
        .send({ name: `Send test ${unique()}`, brandId: home })
        .expect(201)
    ).body.id as string;
    const people: { id: string; email: string; firstName: string }[] = [];
    for (let index = 0; index < count + (options.withoutConsent ?? 0); index += 1) {
      const firstName = `Reader${unique()}`;
      const email = `${firstName.toLowerCase()}@example.in`;
      const contact = (
        await owner
          .post('/v1/contacts')
          .send({ firstName, email, brandIds: [home] })
          .expect(201)
      ).body;
      if (index < count) await owner.post(`/v1/contacts/${contact.id}/consent`).send({ purpose: 'email', status: 'given' }).expect(201);
      people.push({ id: contact.id, email, firstName });
    }
    await owner
      .post(`/v1/lists/${list}/members`)
      .send({ contactIds: people.map((person) => person.id) })
      .expect(200);
    return { list, people };
  }

  const setup = (list: string, extra: Record<string, unknown> = {}) => ({
    brandId: home,
    name: `Winter preview ${unique()}`,
    templateId: SEED_SENDS.template,
    templateVersion: 1,
    domainId: SEED_EMAIL.lotusHomeDomain,
    fromLocal: 'offers',
    fromName: 'Lotus Home',
    segmentId: list,
    offer: {
      offer_code: 'WINTER15',
      store_link: 'https://lotusretail.example/winter',
    },
    ...extra,
  });
  /** Removes a brand this file made, with its domain, template, list and sends (test clean-up only). */
  async function removeBrand(brand: string) {
    await asAdmin(async (client) => {
      await client.query('BEGIN');
      try {
        await client.query(`SET LOCAL session_replication_role = replica`);
        const sends = `SELECT id FROM email.sends WHERE brand_id = $1`;
        await client.query(`DELETE FROM email.link_clicks WHERE send_id IN (${sends})`, [brand]);
        await client.query(`DELETE FROM email.send_links WHERE send_id IN (${sends})`, [brand]);
        await client.query(`DELETE FROM email.send_messages WHERE brand_id = $1`, [brand]);
        await client.query(`DELETE FROM email.suppressions WHERE brand_id = $1`, [brand]);
        await client.query(`DELETE FROM email.sends WHERE brand_id = $1`, [brand]);
        await client.query(`DELETE FROM content.item_versions WHERE item_id IN (SELECT id FROM content.items WHERE brand_id = $1)`, [brand]);
        await client.query(`DELETE FROM content.template_usages WHERE item_id IN (SELECT id FROM content.items WHERE brand_id = $1)`, [brand]);
        await client.query(`DELETE FROM content.items WHERE brand_id = $1`, [brand]);
        await client.query(`DELETE FROM segments.list_members WHERE list_id IN (SELECT id FROM segments.segments WHERE brand_id = $1)`, [brand]);
        await client.query(`DELETE FROM segments.memberships WHERE segment_id IN (SELECT id FROM segments.segments WHERE brand_id = $1)`, [brand]);
        await client.query(`DELETE FROM segments.segments WHERE brand_id = $1`, [brand]);
        await client.query(`DELETE FROM email.sending_domains WHERE brand_id = $1`, [brand]);
        await client.query(`DELETE FROM email.provider_configs WHERE brand_id = $1`, [brand]);
        await client.query(`DELETE FROM content.brand_kit_versions WHERE brand_id = $1`, [brand]);
        await client.query(`DELETE FROM ai.brand_voices WHERE brand_id = $1`, [brand]);
        await client.query(`DELETE FROM identity.membership_brands WHERE brand_id = $1`, [brand]);
        await client.query(`DELETE FROM tenant.brands WHERE id = $1`, [brand]);
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
    });
  }
  const sentTo = (email: string, since: number) => delivery.captured.slice(since).filter((mail: CapturedEmail) => mail.envelope.to.includes(email));
  const messagesOf = async (sendId: string) =>
    (await asAdmin((client) => client.query(`SELECT id, email, status, reason, attempts, due_at, outcome, provider_message_id FROM email.send_messages WHERE send_id = $1 ORDER BY email`, [sendId]))).rows;

  it('zoned times: a wall-clock time in a time zone and back', () => {
    const at = zonedInstant('2026-12-10T10:00', 'Asia/Kolkata')!;
    expect(at.toISOString()).toBe('2026-12-10T04:30:00.000Z');
    expect(localOf(at, 'Asia/Dubai')).toBe('2026-12-10T08:30');
    expect(zonedInstant('2026-13-10T10:00', 'Asia/Kolkata')).toBeNull();
  });

  it('set-up options, the audience breakdown and the refusals', async () => {
    const options = (await marketer.get('/v1/email/send-options').expect(200)).body;
    expect(options.templates.map((t: { id: string }) => t.id)).toContain(SEED_SENDS.template);
    // Only approved versions are offered: the Republic Day email waits for approval.
    expect(options.templates.map((t: { id: string }) => t.id)).not.toContain(REPUBLIC_DAY_EMAIL);
    expect(options.brands.find((b: { id: string }) => b.id === home).domains[0]).toMatchObject({ domain: 'mail.lotus-home.example', status: 'verified' });
    const agencyOptions = (await agency.get('/v1/email/send-options').expect(200)).body;
    expect(agencyOptions.brands.map((b: { name: string }) => b.name)).toEqual(['Lotus Home']);

    const { list, people } = await audienceOf(3, { withoutConsent: 1 });
    await owner
      .post('/v1/email/suppressions')
      .send({
        email: people[2]!.email,
        brandId: home,
        note: 'Asked us to stop',
      })
      .expect(201);
    const created = (await marketer.post('/v1/email/sends').send(setup(list)).expect(201)).body;
    expect(created).toMatchObject({
      status: 'draft',
      template: { approved: true, version: 1 },
      from: { address: 'offers@mail.lotus-home.example' },
    });
    expect(created.breakdown).toEqual({
      members: 4,
      noConsent: 1,
      suppressed: 1,
      sandbox: 0,
      unreachable: 0,
      willSend: 2,
    });

    // Refusals: an unapproved version, a domain or list of another brand, unknown fields.
    const refused = await marketer
      .post('/v1/email/sends')
      .send(setup(list, { templateId: REPUBLIC_DAY_EMAIL }))
      .expect(409);
    expect(refused.body.error.code).toBe('email_send_template_not_approved');
    await marketer
      .post('/v1/email/sends')
      .send(setup(list, { domainId: SEED_EMAIL.lotusKidsDomain }))
      .expect(400);
    await marketer
      .post('/v1/email/sends')
      .send(setup(list, { brandId: kids }))
      .expect(400);
    await marketer
      .post('/v1/email/sends')
      .send(setup(list, { html: '<script>' }))
      .expect(400);
    await marketer
      .post('/v1/email/sends')
      .send(setup(list, { offer: { store_link: 'javascript:alert(1)' } }))
      .expect(400);
    // Schedule: a time in the past or a bad time zone.
    const past = await marketer.post(`/v1/email/sends/${created.id}/schedule`).send({ when: 'later', at: '2020-01-01T10:00', timeZone: 'Asia/Kolkata' }).expect(400);
    expect(past.body.error.code).toBe('email_send_time_past');
    await marketer.post(`/v1/email/sends/${created.id}/schedule`).send({ when: 'later', at: '2030-01-01T10:00', timeZone: 'Mars/Base' }).expect(400);

    // Roles: Viewer reads (no actions), cannot create or schedule; Agency sees its brand; another company: 404.
    const seen = (await viewer.get(`/v1/email/sends/${created.id}`).expect(200)).body;
    expect(seen.can).toMatchObject({
      edit: false,
      schedule: false,
      cancel: false,
      test: false,
    });
    await viewer.post('/v1/email/sends').send(setup(list)).expect(403);
    await viewer.post(`/v1/email/sends/${created.id}/schedule`).send({ when: 'now' }).expect(403);
    await agency.get(`/v1/email/sends/${created.id}`).expect(200);
    await desert.get(`/v1/email/sends/${created.id}`).expect(404);
    await desert.post(`/v1/email/sends/${created.id}/cancel`).expect(404);
    const audit = await asAdmin((client) => client.query(`SELECT action FROM audit.entries WHERE record_type = 'email_send' AND record_id = $1`, [created.id]));
    expect(audit.rows.map((row) => row.action)).toContain('create');
  });

  it('a send without a postal address in the brand kit footer is refused (WD-38)', async () => {
    const brand = (
      await owner
        .post('/v1/brands')
        .send({ name: `No Kit ${unique()}` })
        .expect(201)
    ).body.id as string;
    try {
      const domain = `mail.nokit${unique()}.example`;
      await owner.post(`/v1/email/channels/${brand}/domains`).send({ domain }).expect(201);
      const domainId = (await asAdmin((client) => client.query('SELECT id FROM email.sending_domains WHERE domain = $1', [domain]))).rows[0].id;
      const item = (
        await asAdmin((client) =>
          client.query(
            `WITH i AS (INSERT INTO content.items (tenant_id, kind, brand_id, name, channel, language, category) VALUES ($1, 'template', $2, 'Plain', 'email', 'en', 'promotional') RETURNING id)
           INSERT INTO content.item_versions (tenant_id, item_id, version, body, status) SELECT $1, id, 1, $3, 'approved' FROM i RETURNING item_id`,
            [
              LOTUS_ID,
              brand,
              JSON.stringify({
                subject: 'Hi',
                body: 'Hello {{first_name}}. Unsubscribe: {{unsubscribe_link}}',
              }),
            ],
          ),
        )
      ).rows[0].item_id;
      const list = (
        await owner
          .post('/v1/lists')
          .send({ name: `No kit ${unique()}`, brandId: brand })
          .expect(201)
      ).body.id;
      const send = (
        await owner
          .post('/v1/email/sends')
          .send(setup(list, { brandId: brand, templateId: item, domainId }))
          .expect(201)
      ).body;
      const refused = await owner.post(`/v1/email/sends/${send.id}/schedule`).send({ when: 'now' }).expect(409);
      expect(refused.body.error.code).toBe('email_footer_address_missing');
      // The test send is refused the same way.
      expect((await owner.post(`/v1/email/sends/${send.id}/test`).send({}).expect(409)).body.error.code).toBe('email_footer_address_missing');
    } finally {
      // Brands cannot be deleted in the app, and other test files list every brand of the company
      // (roles-permissions): remove the temporary one and what was made for it (append-only
      // triggers paused for this transaction only).
      await removeBrand(brand);
    }
  });

  it('test send to the team: the real email marked [TEST], through the gate; the builder’s "Send a test to me"', async () => {
    const { list } = await audienceOf(1);
    const send = (await marketer.post('/v1/email/sends').send(setup(list)).expect(201)).body;
    const before = delivery.captured.length;
    const result = (
      await marketer
        .post(`/v1/email/sends/${send.id}/test`)
        .send({ userIds: [ownerId] })
        .expect(200)
    ).body;
    expect(result.results).toEqual([expect.objectContaining({ sent: true })]);
    const mail = sentTo(LOTUS_OWNER, before);
    expect(mail).toHaveLength(1);
    expect(mail[0]!.message.subject).toMatch(/^\[TEST\] Winter sale preview for you, /);
    expect(mail[0]!.message.html).toContain('WINTER15');
    expect(mail[0]!.message.html).toContain('Palm Court');
    await marketer
      .post(`/v1/email/sends/${send.id}/test`)
      .send({ userIds: ['00000000-0000-4000-8000-000000000000'] })
      .expect(400);
    await viewer.post(`/v1/email/sends/${send.id}/test`).send({}).expect(403);
    const builder = (await marketer.post('/v1/email/template-test').send({ templateId: SEED_SENDS.template }).expect(200)).body;
    expect(builder.results[0]).toMatchObject({
      email: LOTUS_MARKETER,
      sent: true,
    });
    expect(sentTo(LOTUS_MARKETER, before)[0]!.message.subject).toMatch(/^\[TEST\]/);
    // Nothing was recorded as a message of the send.
    expect(await messagesOf(send.id)).toEqual([]);
  });

  it('send now: the dispatcher re-checks each person, personalises, adds one-click headers; idempotent; one-click unsubscribe', async () => {
    const { list, people } = await audienceOf(3);
    const send = (await marketer.post('/v1/email/sends').send(setup(list)).expect(201)).body;
    const scheduled = (await marketer.post(`/v1/email/sends/${send.id}/schedule`).send({ when: 'now' }).expect(200)).body;
    expect(scheduled.status).toBe('scheduled');
    // M07-08: the Compliance guard's summary over the audience is kept with the send.
    expect(scheduled.compliance).toMatchObject({ stage: 'schedule', total: 3, allow: 3, block: 0 });
    await marketer.patch(`/v1/email/sends/${send.id}`).send({ name: 'Changed' }).expect(409);
    // Between scheduling and sending, one person is suppressed: the send-time check skips them.
    await owner.post('/v1/email/suppressions').send({ email: people[1]!.email, brandId: home }).expect(201);
    const before = delivery.captured.length;
    await dispatcher.runEverywhere({ sleep: noSleep });
    const rows = await messagesOf(send.id);
    expect(rows.map((row) => row.status).sort()).toEqual(['sent', 'sent', 'skipped']);
    expect(rows.find((row) => row.email === people[1]!.email)).toMatchObject({
      status: 'skipped',
      reason: 'email_suppressed',
    });
    const mail = sentTo(people[0]!.email, before)[0]!;
    expect(mail.message.subject).toBe(`Winter sale preview for you, ${people[0]!.firstName}`);
    expect(mail.message.html).toContain(`Winter comfort, ${people[0]!.firstName}`);
    expect(mail.message.headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
    const link = /<([^>]+)>/.exec(mail.message.headers['List-Unsubscribe']!)![1]!;
    expect(link).toMatch(/\/eu\/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    expect(mail.message.html).toContain(link);
    const done = (await marketer.get(`/v1/email/sends/${send.id}`).expect(200)).body;
    expect(done.status).toBe('sent');
    expect(done.progress).toMatchObject({ total: 3, sent: 2, skipped: 1 });
    // M07-08: and each person's answer at send time is kept with their message.
    const guarded = (await asAdmin((client) => client.query(`SELECT status, compliance FROM email.send_messages WHERE send_id = $1`, [send.id]))).rows;
    for (const row of guarded.filter((item) => item.status === 'sent')) expect(row.compliance).toMatchObject({ decision: 'allow', stage: 'send', pack: 'IN' });
    // A second run sends nothing again.
    const count = delivery.captured.length;
    await dispatcher.runEverywhere({ sleep: noSleep });
    expect(delivery.captured.length).toBe(count);
    // Recipient addresses are masked for readers without contacts:view.
    const masked = (await viewer.get(`/v1/email/sends/${send.id}/messages`).expect(200)).body.items;
    expect(masked.every((item: { email: string }) => item.email.includes('***'))).toBe(true);

    // One-click unsubscribe (RFC 8058): POST from the provider, no origin, a form body.
    const token = link.split('/eu/')[1]!;
    const page = (await request(app.getHttpServer()).get(`/v1/public/email/unsubscribe/${token}`).expect(200)).body;
    expect(page).toMatchObject({ brand: 'Lotus Home', unsubscribed: false });
    expect(page.maskedEmail).toMatch(/\*\*\*@example\.in$/);
    await request(app.getHttpServer()).post(`/v1/public/email/unsubscribe/${token}`).type('form').send('List-Unsubscribe=One-Click').expect(200);
    await request(app.getHttpServer()).post(`/v1/public/email/unsubscribe/${token}`).type('form').send('List-Unsubscribe=One-Click').expect(200);
    await request(app.getHttpServer())
      .post(`/v1/public/email/unsubscribe/${token.slice(0, -2)}xx`)
      .expect(404);
    const state = await asAdmin((client) =>
      client.query(
        `SELECT (SELECT count(*)::int FROM email.suppressions WHERE email = $1 AND lifted_at IS NULL AND reason = 'unsubscribe' AND source = 'one_click') AS suppressions,
                (SELECT status FROM contacts.consent_current WHERE contact_id = $2 AND purpose = 'email') AS consent,
                (SELECT source FROM contacts.consent_records WHERE contact_id = $2 AND purpose = 'email' ORDER BY seq DESC LIMIT 1) AS source,
                (SELECT count(*)::int FROM contacts.events WHERE contact_id = $2 AND type = 'email_suppressed') AS timeline`,
        [people[0]!.email, people[0]!.id],
      ),
    );
    expect(state.rows[0]).toEqual({
      suppressions: 1,
      consent: 'withdrawn',
      source: 'list_unsubscribe',
      timeline: 1,
    });
    expect((await messagesOf(send.id)).find((row) => row.email === people[0]!.email)!.outcome).toBe('unsubscribed');
  });

  it('throttling within the provider limit, and a restart never sends twice', async () => {
    await owner
      .put(`/v1/email/channels/${home}`)
      .send({
        provider: 'mock',
        mode: 'mock',
        perSecond: 1,
        perDay: 10000,
        sandbox: false,
      })
      .expect(200);
    try {
      const { list } = await audienceOf(7);
      const send = (await marketer.post('/v1/email/sends').send(setup(list)).expect(201)).body;
      await marketer.post(`/v1/email/sends/${send.id}/schedule`).send({ when: 'now' }).expect(200);
      let sleeps = 0;
      const first = await dispatcher.runEverywhere({
        sleep: async () => void (sleeps += 1),
      });
      // 1 per second, 5 seconds per run: 5 emails, waiting a second between them.
      expect(first).toBe(5);
      expect(sleeps).toBe(4);
      let rows = await messagesOf(send.id);
      expect(rows.filter((row) => row.status === 'sent')).toHaveLength(5);
      // A process stopped while sending one: that message is never sent again.
      const stuck = rows.find((row) => row.status === 'queued')!;
      await asAdmin((client) => client.query(`UPDATE email.send_messages SET status = 'sending', claimed_at = now() - interval '20 minutes' WHERE id = $1`, [stuck.id]));
      const before = delivery.captured.length;
      await dispatcher.runEverywhere({ sleep: noSleep });
      rows = await messagesOf(send.id);
      expect(rows.find((row) => row.id === stuck.id)).toMatchObject({
        status: 'failed',
        reason: 'interrupted',
      });
      expect(sentTo(stuck.email, before)).toHaveLength(0);
      expect(rows.filter((row) => row.status === 'sent')).toHaveLength(6);
      expect((await marketer.get(`/v1/email/sends/${send.id}`).expect(200)).body.status).toBe('sent');
    } finally {
      await owner
        .put(`/v1/email/channels/${home}`)
        .send({
          provider: 'mock',
          mode: 'mock',
          perSecond: 10,
          perDay: 10000,
          sandbox: false,
        })
        .expect(200);
      await owner.post(`/v1/email/channels/${home}/test`).expect(200);
    }
  });

  it('schedule later with send-time optimisation, cancel back to draft', async () => {
    const { list, people } = await audienceOf(2);
    // M17-02: no control group here (WD-220), so the optimised person's time is predictable.
    await asAdmin((client) => client.query(`INSERT INTO autopilot.settings (tenant_id, sto_control_percent) VALUES ($1, 0) ON CONFLICT (tenant_id) DO UPDATE SET sto_control_percent = 0`, [LOTUS_ID]));
    // The first person opened emails around 18:00 India time before.
    await asAdmin((client) =>
      client.query(
        `INSERT INTO email.provider_events (tenant_id, config_id, provider, event_id, type, email, occurred_at, received_at)
         VALUES ($1, $2, 'mock', $3, 'opened', $4, '2026-11-01T12:40:00Z', now() - interval '10 days'), ($1, $2, 'mock', $5, 'opened', $4, '2026-11-02T12:50:00Z', now() - interval '9 days')`,
        [LOTUS_ID, SEED_EMAIL.lotusHomeConfig, `sto-${unique()}`, people[0]!.email, `sto-${unique()}`],
      ),
    );
    const send = (await marketer.post('/v1/email/sends').send(setup(list)).expect(201)).body;
    const tomorrow = new Date(Date.now() + 86_400_000);
    const day = localOf(tomorrow, 'Asia/Kolkata').slice(0, 10);
    const scheduled = (
      await marketer
        .post(`/v1/email/sends/${send.id}/schedule`)
        .send({
          when: 'later',
          at: `${day}T10:00`,
          timeZone: 'Asia/Kolkata',
          sto: true,
        })
        .expect(200)
    ).body;
    expect(scheduled).toMatchObject({
      status: 'scheduled',
      sto: true,
      timeZone: 'Asia/Kolkata',
      scheduledLocal: `${day}T10:00`,
    });
    // Cancel: back to Draft; schedule again.
    expect((await marketer.post(`/v1/email/sends/${send.id}/cancel`).expect(200)).body.status).toBe('draft');
    await marketer.post(`/v1/email/sends/${send.id}/cancel`).expect(409);
    await marketer
      .post(`/v1/email/sends/${send.id}/schedule`)
      .send({
        when: 'later',
        at: `${day}T10:00`,
        timeZone: 'Asia/Kolkata',
        sto: true,
      })
      .expect(200);
    // Nothing goes before the time.
    await dispatcher.runEverywhere({ sleep: noSleep });
    expect(await messagesOf(send.id)).toEqual([]);
    const at = zonedInstant(`${day}T10:00`, 'Asia/Kolkata')!;
    await dispatcher.runEverywhere({
      now: new Date(at.getTime() + 1000),
      sleep: noSleep,
    });
    const rows = await messagesOf(send.id);
    const optimised = rows.find((row) => row.email === people[0]!.email)!;
    expect(localOf(new Date(optimised.due_at), 'Asia/Kolkata')).toBe(`${day}T18:00`);
    expect(optimised.status).toBe('queued');
    expect(rows.find((row) => row.email === people[1]!.email)!.status).toBe('sent');
    await dispatcher.runEverywhere({
      now: new Date(at.getTime() + 8 * 3_600_000 + 1000),
      sleep: noSleep,
    });
    expect((await messagesOf(send.id)).every((row) => row.status === 'sent')).toBe(true);
    const audit = await asAdmin((client) => client.query(`SELECT action, actor_type FROM audit.entries WHERE record_type = 'email_send' AND record_id = $1 ORDER BY seq`, [send.id]));
    expect(audit.rows.map((row) => row.action)).toEqual(expect.arrayContaining(['schedule', 'cancel', 'send']));
    expect((await asAdmin((client) => client.query(`SELECT email, sto_group FROM email.send_messages WHERE send_id = $1`, [send.id]))).rows.find((row) => row.email === people[0]!.email)!.sto_group).toBe('contact');
    await asAdmin((client) => client.query(`UPDATE autopilot.settings SET sto_control_percent = 10 WHERE tenant_id = $1`, [LOTUS_ID]));
  });

  it('QA-13: two "Schedule" presses at the same moment schedule the send once; the other is refused', async () => {
    const { list } = await audienceOf(1);
    const send = (await marketer.post('/v1/email/sends').send(setup(list)).expect(201)).body;
    const day = localOf(new Date(Date.now() + 86_400_000), 'Asia/Kolkata').slice(0, 10);
    const press = () => marketer.post(`/v1/email/sends/${send.id}/schedule`).send({ when: 'later', at: `${day}T10:00`, timeZone: 'Asia/Kolkata' });
    const answers = await Promise.all([press(), press()]);
    expect(answers.map((answer) => answer.status).sort()).toEqual([200, 409]);
    expect(answers.find((answer) => answer.status === 409)!.body.error.code).toBe('email_send_not_draft');
    const audit = await asAdmin((client) => client.query(`SELECT 1 FROM audit.entries WHERE record_id = $1 AND action = 'schedule'`, [send.id]));
    expect(audit.rowCount).toBe(1);
    await marketer.post(`/v1/email/sends/${send.id}/cancel`).expect(200);
  });

  it('QA-14 (WD-227): a send outside a campaign over the sender\u2019s audience limit waits for approval in the Inbox', async () => {
    const { list } = await audienceOf(2);
    const [before] = (await asAdmin((client) => client.query<{ max_audience: number | null; max_spend: string | null }>(`SELECT max_audience, max_spend::text FROM identity.approval_limits WHERE tenant_id = $1 AND role = 'marketer'`, [LOTUS_ID]))).rows;
    await owner.put('/v1/roles/marketer/limits').send({ maxAudience: 1, maxSpend: before ? before.max_spend : '1000000' }).expect(200);
    const requestOf = async (sendId: string) =>
      (await asAdmin((client) => client.query<{ id: string; status: string; audience_size: number }>(`SELECT r.id, r.status, r.audience_size FROM inbox.requests r JOIN email.sends s ON s.inbox_request_id = r.id WHERE s.id = $1`, [sendId]))).rows[0]!;
    try {
      const day = localOf(new Date(Date.now() + 86_400_000), 'Asia/Kolkata').slice(0, 10);
      const later = { when: 'later', at: `${day}T10:00`, timeZone: 'Asia/Kolkata' };
      const send = (await marketer.post('/v1/email/sends').send(setup(list)).expect(201)).body;
      const waiting = (await marketer.post(`/v1/email/sends/${send.id}/schedule`).send(later).expect(200)).body;
      expect(waiting).toMatchObject({ status: 'awaiting_approval', can: { cancel: true, edit: false } });
      const first = await requestOf(send.id);
      expect(first).toMatchObject({ status: 'awaiting_approval', audience_size: 2 });
      // Nothing goes out while it waits.
      await dispatcher.runEverywhere({ now: new Date(Date.now() + 2 * 86_400_000), sleep: noSleep });
      expect(await messagesOf(send.id)).toHaveLength(0);
      // Nobody approves their own request; the Owner's rejection makes it a Draft again.
      await marketer.post(`/v1/inbox/${first.id}/approve`).send({}).expect((res) => expect(res.status).toBeGreaterThanOrEqual(400));
      await owner.post(`/v1/inbox/${first.id}/reject`).send({ comment: 'Too many people' }).expect(200);
      expect((await marketer.get(`/v1/email/sends/${send.id}`).expect(200)).body).toMatchObject({ status: 'draft', scheduledAt: null });
      // Asked again and approved: scheduled as asked, and it goes out.
      await marketer.post(`/v1/email/sends/${send.id}/schedule`).send({ when: 'now' }).expect(200);
      const second = await requestOf(send.id);
      expect(second.id).not.toBe(first.id);
      await owner.post(`/v1/inbox/${second.id}/approve`).send({}).expect(200);
      expect((await marketer.get(`/v1/email/sends/${send.id}`).expect(200)).body.status).toBe('scheduled');
      await dispatcher.runEverywhere({ sleep: noSleep });
      expect((await messagesOf(send.id)).map((item) => item.status)).toEqual(['sent', 'sent']);
      // Cancel while waiting withdraws the request; an old request can no longer be approved.
      const other = (await marketer.post('/v1/email/sends').send(setup(list)).expect(201)).body;
      await marketer.post(`/v1/email/sends/${other.id}/schedule`).send(later).expect(200);
      const third = await requestOf(other.id);
      expect((await marketer.post(`/v1/email/sends/${other.id}/cancel`).expect(200)).body.status).toBe('draft');
      expect((await requestOf(other.id)).status).toBe('withdrawn');
      await owner.post(`/v1/inbox/${third.id}/approve`).send({}).expect(409);
      // The Owner has no limit: the same send is scheduled straight away.
      expect((await owner.post(`/v1/email/sends/${other.id}/schedule`).send(later).expect(200)).body.status).toBe('scheduled');
      await owner.post(`/v1/email/sends/${other.id}/cancel`).expect(200);
    } finally {
      // Back as it was: the saved limit, or the role's default (no saved row).
      if (before) await owner.put('/v1/roles/marketer/limits').send({ maxAudience: before.max_audience, maxSpend: before.max_spend }).expect(200);
      else await asAdmin((client) => client.query(`DELETE FROM identity.approval_limits WHERE tenant_id = $1 AND role = 'marketer'`, [LOTUS_ID]));
    }
  });

  it('QA-16: a finished send keeps its final totals; the list uses them, and a reopened send is counted live again', async () => {
    const { list } = await audienceOf(2);
    const send = (await marketer.post('/v1/email/sends').send(setup(list)).expect(201)).body;
    await marketer.post(`/v1/email/sends/${send.id}/schedule`).send({ when: 'now' }).expect(200);
    await dispatcher.runEverywhere({ sleep: noSleep });
    const stored = async () => (await asAdmin((client) => client.query<{ status: string; final_sent: number | null; final_total: number | null }>(`SELECT status, final_sent, final_total FROM email.sends WHERE id = $1`, [send.id]))).rows[0]!;
    const listed = async () => (await marketer.get('/v1/email/sends').expect(200)).body.items.find((item: { id: string }) => item.id === send.id);
    expect(await stored()).toEqual({ status: 'sent', final_sent: 2, final_total: 2 });
    expect(await listed()).toMatchObject({ sent: 2, total: 2 });
    // The list reads the stored totals, not the messages: one message taken away does not change them.
    const gone = (await messagesOf(send.id))[0]!;
    await asAdmin((client) => client.query(`DELETE FROM email.send_messages WHERE send_id = $1 AND email = $2`, [send.id, gone.email]));
    expect(await listed()).toMatchObject({ sent: 2, total: 2 });
    // Reopened (as a soft-bounce retry does): the totals are cleared and the list counts live.
    await asAdmin((client) => client.query(`UPDATE email.sends SET status = 'sending', finished_at = NULL WHERE id = $1`, [send.id]));
    expect(await stored()).toMatchObject({ final_sent: null, final_total: null });
    expect(await listed()).toMatchObject({ sent: 1, total: 1 });
    await asAdmin((client) => client.query(`UPDATE email.sends SET status = 'sent', finished_at = now() WHERE id = $1`, [send.id]));
    expect(await stored()).toMatchObject({ final_sent: 1, final_total: 1 });
  });

  it('bounces: soft bounces are retried, then suppressed (3 in 30 days); a hard bounce suppresses and shows on the timeline', async () => {
    const { list, people } = await audienceOf(2);
    const send = (await marketer.post('/v1/email/sends').send(setup(list)).expect(201)).body;
    await marketer.post(`/v1/email/sends/${send.id}/schedule`).send({ when: 'now' }).expect(200);
    await dispatcher.runEverywhere({ sleep: noSleep });
    const simulate = (type: string, email: string) => owner.post(`/v1/email/channels/${home}/simulate`).send({ type, email }).expect(200);
    const soft = people[0]!.email;
    await simulate('bounce_soft', soft);
    let row = (await messagesOf(send.id)).find((item) => item.email === soft)!;
    expect(row).toMatchObject({
      status: 'queued',
      attempts: 1,
      outcome: 'soft_bounced',
      reason: 'soft_bounce_retry',
    });
    expect((await marketer.get(`/v1/email/sends/${send.id}`).expect(200)).body.status).toBe('sending');
    const before = delivery.captured.length;
    await dispatcher.runEverywhere({
      now: new Date(Date.now() + 16 * 60_000),
      sleep: noSleep,
    });
    expect(sentTo(soft, before)).toHaveLength(1);
    await simulate('bounce_soft', soft);
    row = (await messagesOf(send.id)).find((item) => item.email === soft)!;
    expect(row).toMatchObject({ status: 'queued', attempts: 2 });
    await dispatcher.runEverywhere({
      now: new Date(Date.now() + 61 * 60_000),
      sleep: noSleep,
    });
    // The third soft bounce in 30 days: suppressed, no more retries.
    expect((await simulate('bounce_soft', soft)).body.suppressed).toBe(1);
    row = (await messagesOf(send.id)).find((item) => item.email === soft)!;
    expect(row).toMatchObject({
      status: 'sent',
      attempts: 3,
      outcome: 'bounced',
    });
    const hard = people[1]!.email;
    expect((await simulate('bounce_hard', hard)).body.suppressed).toBe(1);
    expect((await messagesOf(send.id)).find((item) => item.email === hard)!.outcome).toBe('bounced');
    const timeline = await asAdmin((client) => client.query(`SELECT summary FROM contacts.events WHERE contact_id = $1 AND type = 'email_suppressed'`, [people[1]!.id]));
    expect(timeline.rows[0].summary).toMatchObject({
      reason: 'hard_bounce',
      source: 'provider_webhook',
    });
    expect((await marketer.get(`/v1/email/sends/${send.id}`).expect(200)).body.status).toBe('sent');
  });

  it('MF-1: a send whose campaign stops is held (not failed) and goes on when the campaign runs again; a soft bounce of an old email is only recorded', async () => {
    const { list, people } = await audienceOf(2);
    const send = (await marketer.post('/v1/email/sends').send(setup(list)).expect(201)).body;
    // The send is tied to a campaign by its own row only: the seeded campaigns are not changed.
    const linkTo = (campaign: string | null) =>
      asAdmin((client) => client.query('UPDATE email.sends SET campaign_id = $2, activity_id = $3 WHERE id = $1', [send.id, campaign, campaign ? DIWALI_EMAIL_ACTIVITY : null]));
    const simulate = (type: string, email: string) => owner.post(`/v1/email/channels/${home}/simulate`).send({ type, email }).expect(200);
    const soft = people[0]!.email;
    try {
      await linkTo(DIWALI_CAMPAIGN);
      await marketer.post(`/v1/email/sends/${send.id}/schedule`).send({ when: 'now' }).expect(200);
      await dispatcher.runEverywhere({ sleep: noSleep });
      expect((await messagesOf(send.id)).map((row) => row.status)).toEqual(['sent', 'sent']);
      // The campaign is no longer Scheduled/Running (here: the send now belongs to a Draft one).
      await linkTo(REPUBLIC_DAY_CAMPAIGN);
      await simulate('bounce_soft', soft);
      expect((await messagesOf(send.id)).find((row) => row.email === soft)).toMatchObject({ status: 'queued', attempts: 1 });
      const before = delivery.captured.length;
      await dispatcher.runEverywhere({ now: new Date(Date.now() + 16 * 60_000), sleep: noSleep });
      expect(sentTo(soft, before)).toHaveLength(0);
      expect((await messagesOf(send.id)).find((row) => row.email === soft)).toMatchObject({ status: 'queued', attempts: 1 });
      const waiting = (await marketer.get(`/v1/email/sends/${send.id}`).expect(200)).body;
      expect(waiting).toMatchObject({ status: 'sending', waitingForCampaign: true, failure: null });
      // The campaign runs again: the held retry goes.
      await linkTo(DIWALI_CAMPAIGN);
      expect((await marketer.get(`/v1/email/sends/${send.id}`).expect(200)).body.waitingForCampaign).toBe(false);
      await dispatcher.runEverywhere({ now: new Date(Date.now() + 16 * 60_000), sleep: noSleep });
      expect(sentTo(soft, before)).toHaveLength(1);
      expect((await messagesOf(send.id)).find((row) => row.email === soft)).toMatchObject({ status: 'sent', attempts: 2 });
      expect((await marketer.get(`/v1/email/sends/${send.id}`).expect(200)).body.status).toBe('sent');
    } finally {
      await linkTo(null);
    }

    // An email first sent longer ago than the retry window: a soft bounce report is recorded, never sent again.
    const old = (await messagesOf(send.id)).find((row) => row.email === people[1]!.email)!;
    await asAdmin((client) =>
      client.query(`UPDATE email.send_messages SET sent_at = now() - interval '25 days', first_sent_at = now() - interval '25 days' WHERE id = $1`, [old.id]),
    );
    expect(SOFT_BOUNCE_RETRY_WINDOW_HOURS).toBe(24);
    const events = app.get(EmailEventsService);
    const config = { id: SEED_EMAIL.lotusHomeConfig, tenant_id: LOTUS_ID, provider: 'mock' as const, mode: 'mock' as const, brand_id: home };
    await events.ingest(config, [{ eventId: `late-${unique()}`, type: 'bounced', bounce: 'soft', email: old.email, messageId: old.provider_message_id, occurredAt: null, url: null, reason: 'mailbox full' }]);
    expect((await messagesOf(send.id)).find((row) => row.id === old.id)).toMatchObject({ status: 'sent', attempts: 1, outcome: 'soft_bounced' });
    expect((await marketer.get(`/v1/email/sends/${send.id}`).expect(200)).body.status).toBe('sent');
    // Within the window (first sent 23 hours ago) the same report is still retried.
    await asAdmin((client) =>
      client.query(`UPDATE email.send_messages SET sent_at = now() - interval '23 hours', first_sent_at = now() - interval '23 hours', outcome = NULL WHERE id = $1`, [old.id]),
    );
    await events.ingest(config, [{ eventId: `recent-${unique()}`, type: 'bounced', bounce: 'soft', email: old.email, messageId: old.provider_message_id, occurredAt: null, url: null, reason: 'mailbox full' }]);
    expect((await messagesOf(send.id)).find((row) => row.id === old.id)).toMatchObject({ status: 'queued', reason: 'soft_bounce_retry' });
    // Leave nothing waiting for later runs.
    await marketer.post(`/v1/email/sends/${send.id}/cancel`).expect(200);
  });

  it('a provider 429 puts the message back with a back-off (attempt not counted) and stops the brand for this run', async () => {
    const { list, people } = await audienceOf(3);
    const send = (await marketer.post('/v1/email/sends').send(setup(list)).expect(201)).body;
    await marketer.post(`/v1/email/sends/${send.id}/schedule`).send({ when: 'now' }).expect(200);
    const sends = app.get(SendsService);
    const original = sends.deliver.bind(sends);
    let calls = 0;
    const spy = vi.spyOn(sends, 'deliver').mockImplementation(async (...args: Parameters<SendsService['deliver']>) => {
      calls += 1;
      if (calls === 2) return { messageId: null, failure: 'provider_throttled' };
      return original(...args);
    });
    const now = new Date();
    try {
      expect(await dispatcher.runEverywhere({ now, sleep: noSleep })).toBe(1);
      // Two calls: one sent, the second throttled; the third person was not tried in this run.
      expect(calls).toBe(2);
      const rows = await messagesOf(send.id);
      expect(rows.filter((row) => row.status === 'sent')).toHaveLength(1);
      const waiting = rows.filter((row) => row.status === 'queued');
      expect(waiting).toHaveLength(2);
      for (const row of waiting) {
        expect(row).toMatchObject({ attempts: 0, reason: 'provider_throttled' });
        expect(new Date(row.due_at).getTime()).toBe(now.getTime() + THROTTLE_BACKOFF_SECONDS * 1000);
      }
      // Not before the back-off.
      expect(await dispatcher.runEverywhere({ now: new Date(now.getTime() + 1000), sleep: noSleep })).toBe(0);
      // After it, everyone gets the email once.
      await dispatcher.runEverywhere({ now: new Date(now.getTime() + (THROTTLE_BACKOFF_SECONDS + 1) * 1000), sleep: noSleep });
      const done = await messagesOf(send.id);
      expect(done.map((row) => row.status)).toEqual(['sent', 'sent', 'sent']);
      expect(done.every((row) => row.attempts === 1)).toBe(true);
      expect(people.length).toBe(3);
    } finally {
      spy.mockRestore();
    }
  });

  it('a retry cancelled by a suppression keeps the email "sent" (only the retry is cancelled); the report counts it', async () => {
    const { list, people } = await audienceOf(1);
    const send = (await marketer.post('/v1/email/sends').send(setup(list)).expect(201)).body;
    await marketer.post(`/v1/email/sends/${send.id}/schedule`).send({ when: 'now' }).expect(200);
    await dispatcher.runEverywhere({ sleep: noSleep });
    const email = people[0]!.email;
    await owner.post(`/v1/email/channels/${home}/simulate`).send({ type: 'bounce_soft', email }).expect(200);
    expect((await messagesOf(send.id))[0]).toMatchObject({ status: 'queued' });
    // Suppressed before the retry time.
    await owner.post('/v1/email/suppressions').send({ email, brandId: home }).expect(201);
    const before = delivery.captured.length;
    await dispatcher.runEverywhere({ now: new Date(Date.now() + 16 * 60_000), sleep: noSleep });
    expect(sentTo(email, before)).toHaveLength(0);
    expect((await messagesOf(send.id))[0]).toMatchObject({ status: 'sent', reason: 'retry_cancelled, email_suppressed', outcome: 'soft_bounced' });
    const done = (await marketer.get(`/v1/email/sends/${send.id}`).expect(200)).body;
    expect(done).toMatchObject({ status: 'sent', progress: expect.objectContaining({ sent: 1, skipped: 0 }) });
    const report = (await owner.get(`/v1/email/sends/${send.id}/report`).expect(200)).body;
    expect(report.counts).toMatchObject({ sent: 1, softBounced: 1 });
  });

  it('suppression list: masked for readers without contacts:view, Agency scope, add, lift with a reason, complaint confirmation, CSV', async () => {
    const list = (await owner.get('/v1/email/suppressions').expect(200)).body;
    expect(list.items.map((item: { email: string }) => item.email)).toEqual(expect.arrayContaining(['old.mailbox@example.in', 'not.interested@example.in', 'competitor.watch@example.in']));
    expect(list.can).toEqual({
      add: true,
      lift: true,
      export: true,
      search: true,
    });
    const byReason = (await owner.get('/v1/email/suppressions?reason=complaint').expect(200)).body.items;
    expect(byReason.every((item: { reason: string }) => item.reason === 'complaint')).toBe(true);
    expect((await owner.get('/v1/email/suppressions?q=old.mailbox').expect(200)).body.items.map((item: { email: string }) => item.email)).toEqual(['old.mailbox@example.in']);
    const masked = (await viewer.get('/v1/email/suppressions?q=old.mailbox').expect(200)).body;
    expect(masked.items.length).toBeGreaterThan(1); // the search is ignored without contacts:view
    expect(masked.items.every((item: { email: string }) => item.email.includes('***'))).toBe(true);
    expect(masked.can).toMatchObject({
      add: false,
      lift: false,
      export: false,
    });

    // Add by hand: marketer yes (twice: refused), viewer no; Agency only for its brand.
    const email = `manual${unique()}@example.in`;
    const added = (await marketer.post('/v1/email/suppressions').send({ email, note: '=HYPERLINK("http://x")' }).expect(201)).body;
    expect(added).toMatchObject({ email, reason: 'manual', source: 'manual' });
    expect((await marketer.post('/v1/email/suppressions').send({ email: email.toUpperCase() }).expect(409)).body.error.code).toBe('suppression_exists');
    await viewer
      .post('/v1/email/suppressions')
      .send({ email: `v${unique()}@example.in` })
      .expect(403);
    await agency
      .post('/v1/email/suppressions')
      .send({ email: `a${unique()}@example.in` })
      .expect(400);
    const kidsRow = (
      await owner
        .post('/v1/email/suppressions')
        .send({ email: `kids${unique()}@example.in`, brandId: kids })
        .expect(201)
    ).body;
    const agencySees = (await agency.get('/v1/email/suppressions?state=all').expect(200)).body.items;
    expect(agencySees.some((item: { id: string }) => item.id === kidsRow.id)).toBe(false);
    expect(agencySees.every((item: { brand: { name: string } | null }) => item.brand?.name === 'Lotus Home')).toBe(true);
    await agency.post(`/v1/email/suppressions/${kidsRow.id}/lift`).send({ reason: 'Wrong address' }).expect(403);
    // Agency adding an address suppressed for a brand it cannot see (or company-wide): a neutral
    // "added", nothing that tells it the address was already there (system test CAN-WAIT 5).
    const kidsEmail = kidsRow.email as string;
    const neutral = (await agency.post('/v1/email/suppressions').send({ email: kidsEmail, brandId: home }).expect(201)).body;
    expect(neutral).toMatchObject({ email: kidsEmail, reason: 'manual', source: 'manual', brand: { id: home, name: 'Lotus Home' }, liftedAt: null });
    const companyWide = (await owner.post('/v1/email/suppressions').send({ email: `wide${unique()}@example.in` }).expect(201)).body;
    expect((await agency.post('/v1/email/suppressions').send({ email: companyWide.email, brandId: home }).expect(201)).body.brand.id).toBe(home);
    // Nothing was added or changed for those addresses.
    const still = await asAdmin((client) => client.query(`SELECT count(*)::int AS count FROM email.suppressions WHERE email = ANY($1::text[])`, [[kidsEmail, companyWide.email]]));
    expect(still.rows[0].count).toBe(2);
    // Its own brand's row is visible to it: the usual answer.
    const homeRow = (await agency.post('/v1/email/suppressions').send({ email: `home${unique()}@example.in`, brandId: home }).expect(201)).body;
    expect((await agency.post('/v1/email/suppressions').send({ email: homeRow.email, brandId: home }).expect(409)).body.error.code).toBe('suppression_exists');

    // Lift: Owners and Marketing managers only, with a reason; the address can be sent to again.
    await marketer.post(`/v1/email/suppressions/${added.id}/lift`).send({ reason: 'Typed by mistake' }).expect(403);
    await owner.post(`/v1/email/suppressions/${added.id}/lift`).send({ reason: 'no' }).expect(400);
    const lifted = (await owner.post(`/v1/email/suppressions/${added.id}/lift`).send({ reason: 'Typed by mistake' }).expect(200)).body;
    expect(lifted).toMatchObject({
      liftReason: 'Typed by mistake',
      liftedBy: expect.any(String),
    });
    await owner.post(`/v1/email/suppressions/${added.id}/lift`).send({ reason: 'Typed by mistake' }).expect(409);
    // A new suppression of the same address is a new row; the lifted one stays as history.
    await marketer.post('/v1/email/suppressions').send({ email }).expect(201);
    const history = await asAdmin((client) => client.query(`SELECT count(*)::int AS count FROM email.suppressions WHERE email = $1`, [email]));
    expect(history.rows[0].count).toBe(2);
    // A complaint needs the extra confirmation.
    const complaint = list.items.find((item: { email: string }) => item.email === 'not.interested@example.in');
    const refused = await owner.post(`/v1/email/suppressions/${complaint.id}/lift`).send({ reason: 'They wrote to us asking to receive offers again' }).expect(409);
    expect(refused.body.error.code).toBe('suppression_complaint_confirm');
    await owner
      .post(`/v1/email/suppressions/${complaint.id}/lift`)
      .send({
        reason: 'They wrote to us asking to receive offers again',
        confirmComplaint: true,
      })
      .expect(200);
    const audit = await asAdmin((client) => client.query(`SELECT action, after FROM audit.entries WHERE record_type = 'email_suppression' AND record_id = $1`, [complaint.id]));
    expect(audit.rows.find((row) => row.action === 'lift').after).toMatchObject({ complaintConfirmed: true });

    // CSV: contacts:export only, formula-safe.
    await marketer.get('/v1/email/suppressions/export').expect(403);
    const csv = await owner.get('/v1/email/suppressions/export?state=all').expect(200);
    expect(csv.headers['content-type']).toMatch(/text\/csv/);
    expect(csv.text).toContain(`"'=HYPERLINK(""http://x"")"`);
    // The export audit keeps whether a search was used, never the search text (CAN-WAIT 6).
    await owner.get(`/v1/email/suppressions/export?q=${encodeURIComponent(email)}&reason=manual`).expect(200);
    const exportAudit = await asAdmin((client) =>
      client.query(`SELECT after FROM audit.entries WHERE record_type = 'email_suppression' AND action = 'export' AND tenant_id = $1 ORDER BY seq DESC LIMIT 1`, [LOTUS_ID]),
    );
    expect(exportAudit.rows[0].after.filters).toEqual({ reason: 'manual', search: true });
    expect(JSON.stringify(exportAudit.rows[0].after)).not.toContain(email.split('@')[0]);
    // Another company sees none of it.
    const other = (await desert.get('/v1/email/suppressions?state=all').expect(200)).body.items;
    expect(other.some((item: { email: string }) => item.email === email)).toBe(false);
    await desert.post(`/v1/email/suppressions/${kidsRow.id}/lift`).send({ reason: 'Not ours at all' }).expect(404);
  });

  it('row-level security on the new tables', async () => {
    const rows = await asAdmin(async (client) => {
      await client.query('BEGIN');
      await client.query('SET LOCAL ROLE whinmkt_app');
      await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [DESERT_BLOOM_ID]);
      const found = await client.query(`SELECT (SELECT count(*)::int FROM email.sends WHERE id = $1) AS sends, (SELECT count(*)::int FROM email.send_messages WHERE send_id = $1) AS messages`, [
        SEED_SENDS.sentSend,
      ]);
      await client.query('ROLLBACK');
      return found.rows[0];
    });
    expect(rows).toEqual({ sends: 0, messages: 0 });
  });
});
