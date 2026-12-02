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
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SEED_EMAIL, SEED_SENDS } from '../../../scripts/seed-email.ts';
import { AGENCY, DESERT_BLOOM_ID, DESERT_OWNER, LOTUS_ID, LOTUS_MARKETER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { setUpApp } from '../../app-setup.js';
import { AppModule } from '../../app.module.js';
import { MAILER } from '../identity/mailer.js';
import { type CapturedEmail, type DefaultEmailDelivery, EMAIL_DELIVERY } from './delivery.js';
import { SendDispatcher } from './send-dispatcher.js';
import { localOf, zonedInstant } from './sends.service.js';

const unique = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
const REPUBLIC_DAY_EMAIL = '7e3a0000-0000-4000-8000-100000000002'; // seeded, awaiting approval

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
  const sentTo = (email: string, since: number) => delivery.captured.slice(since).filter((mail: CapturedEmail) => mail.envelope.to.includes(email));
  const messagesOf = async (sendId: string) =>
    (await asAdmin((client) => client.query(`SELECT id, email, status, reason, attempts, due_at, outcome FROM email.send_messages WHERE send_id = $1 ORDER BY email`, [sendId]))).rows;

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
      // Other tests list the company's active brands.
      await owner.patch(`/v1/brands/${brand}`).send({ status: 'archived' }).expect(200);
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
