// M06-05: email reports through the API: tracked links in sent emails and the public click address
// (open-redirect safe), provider opens with Apple machine opens flagged, the per-send report (counts,
// rates, per-link table, over-time, revenue from attributed orders per currency), the list with
// filters, CSV exports (formula-safe, audited, per-recipient only with contacts:view and masked
// without contacts:export), the local engagement simulator, roles, Agency scope and company
// isolation. Assertions use only rows these tests create (and the fixed seed ids); the orders made
// here are deleted afterwards.
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SEED_EMAIL, SEED_SENDS } from '../../../scripts/seed-email.ts';
import { AGENCY, DESERT_OWNER, LOTUS_ID, LOTUS_MARKETER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { setUpApp } from '../../app-setup.js';
import { AppModule } from '../../app.module.js';
import { MAILER } from '../identity/mailer.js';
import { type CapturedEmail, type DefaultEmailDelivery, EMAIL_DELIVERY } from './delivery.js';
import { EmailEventsService } from './events.service.js';
import { SendDispatcher } from './send-dispatcher.js';

const unique = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

describe('email reports (M06-05)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let delivery: DefaultEmailDelivery;
  let dispatcher: SendDispatcher;
  let events: EmailEventsService;
  let owner: request.Agent;
  let marketer: request.Agent;
  let viewer: request.Agent;
  let agency: request.Agent;
  let desert: request.Agent;
  let home: string;
  const orderRefs: string[] = [];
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
    events = app.get(EmailEventsService);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    agency = await signedIn(app, mailer, AGENCY);
    await agency.put('/v1/session/company').send({ companyId: LOTUS_ID }).expect(200);
    desert = await signedIn(app, mailer, DESERT_OWNER);
    const brands = (await owner.get('/v1/brands').expect(200)).body.items as { id: string; name: string }[];
    home = brands.find((brand) => brand.name === 'Lotus Home')!.id;
  });
  afterAll(async () => {
    if (orderRefs.length) await asAdmin((client) => client.query(`DELETE FROM sales.orders WHERE external_id = ANY($1::text[])`, [orderRefs]));
    await app.close();
  });

  /** A new list of Lotus Home contacts with email consent, a send to it, sent now. */
  async function sentSend(count: number, name = `Report test ${unique()}`) {
    const list = (await owner.post('/v1/lists').send({ name: `Report list ${unique()}`, brandId: home }).expect(201)).body.id as string;
    const people: { id: string; email: string }[] = [];
    for (let index = 0; index < count; index += 1) {
      const email = `reader${unique()}@example.in`;
      const contact = (await owner.post('/v1/contacts').send({ firstName: 'Reader', email, brandIds: [home] }).expect(201)).body;
      await owner.post(`/v1/contacts/${contact.id}/consent`).send({ purpose: 'email', status: 'given' }).expect(201);
      people.push({ id: contact.id, email });
    }
    await owner.post(`/v1/lists/${list}/members`).send({ contactIds: people.map((person) => person.id) }).expect(200);
    const send = (
      await marketer
        .post('/v1/email/sends')
        .send({
          brandId: home,
          name,
          templateId: SEED_SENDS.template,
          templateVersion: 1,
          domainId: SEED_EMAIL.lotusHomeDomain,
          fromLocal: 'offers',
          fromName: 'Lotus Home',
          segmentId: list,
          offer: { offer_code: 'WINTER15', store_link: 'https://lotusretail.example/winter?ref=mail&lang=en' },
        })
        .expect(201)
    ).body;
    await marketer.post(`/v1/email/sends/${send.id}/schedule`).send({ when: 'now' }).expect(200);
    const before = delivery.captured.length;
    await dispatcher.runEverywhere({ sleep: noSleep });
    const mails = delivery.captured.slice(before);
    const messages = (await asAdmin((client) => client.query<{ id: string; email: string; provider_message_id: string }>(`SELECT id, email, provider_message_id FROM email.send_messages WHERE send_id = $1`, [send.id]))).rows;
    const mailOf = (email: string) => mails.find((mail: CapturedEmail) => mail.envelope.to.includes(email))!;
    return { id: send.id as string, people, messages, mailOf };
  }

  const tokenIn = (html: string) => /\/r\/([A-Za-z0-9_.-]+)"/.exec(html)![1]!;
  const config = () => ({ id: SEED_EMAIL.lotusHomeConfig, tenant_id: LOTUS_ID, provider: 'mock' as const, mode: 'mock' as const, brand_id: home });
  const opened = (email: string, messageId: string, eventId: string, extra: { userAgent?: string; ip?: string; machineOpen?: boolean } = {}) => ({
    eventId,
    type: 'opened' as const,
    email,
    bounce: null,
    messageId,
    occurredAt: null,
    url: null,
    reason: null,
    ...extra,
  });

  it('tracked links: the sent email points at signed click addresses; a click records and redirects only to the recorded address', async () => {
    const send = await sentSend(2);
    const mail = send.mailOf(send.people[0]!.email);
    expect(mail.message.html).not.toContain('https://lotusretail.example/winter');
    expect(mail.message.html).toMatch(/\/r\/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+"/);
    // The unsubscribe link is not rewritten.
    expect(mail.message.html).toMatch(/\/eu\/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/);
    const token = tokenIn(mail.message.html);
    const http = request(app.getHttpServer());
    const first = (await http.get(`/v1/public/email/click/${token}`).expect(200)).body;
    const url = new URL(first.url);
    expect(`${url.origin}${url.pathname}`).toBe('https://lotusretail.example/winter');
    expect(url.searchParams.get('ref')).toBe('mail');
    expect(url.searchParams.get('wmc')).toMatch(/^[0-9a-f-]{36}$/);
    await http.get(`/v1/public/email/click/${token}`).expect(200);
    // A changed or made-up token goes nowhere.
    await http.get(`/v1/public/email/click/${token.slice(0, -2)}xx`).expect(404);
    await http.get(`/v1/public/email/click/not-a-token`).expect(404);
    // Another recipient's message with this link's id: the signature does not match.
    const other = tokenIn(send.mailOf(send.people[1]!.email).message.html).split('.');
    const mine = token.split('.');
    await http.get(`/v1/public/email/click/${[mine[0], other[1], mine[2], mine[3]].join('.')}`).expect(404);

    const report = (await marketer.get(`/v1/email/sends/${send.id}/report`).expect(200)).body;
    expect(report.links).toEqual([expect.objectContaining({ position: 1, url: 'https://lotusretail.example/winter?ref=mail&lang=en', uniqueClicks: 1, totalClicks: 2 })]);
    expect(report.counts).toMatchObject({ sent: 2, clicked: 1, totalClicks: 2, opened: 1 });
    expect(report.timeline.bucket).toBe('hour');
    expect(report.timeline.points).toHaveLength(48);
    expect(report.timeline.points.reduce((sum: number, point: { clicks: number }) => sum + point.clicks, 0)).toBe(2);
  });

  it('opens: machine opens are flagged and left out of the open rate unless asked; rates state their denominators', async () => {
    const send = await sentSend(4);
    const [a, b, c, d] = send.messages.sort((x, y) => x.email.localeCompare(y.email));
    const id = unique();
    await events.ingest(config(), [
      ...send.messages.map((m) => ({ eventId: `rep-del-${id}-${m.id}`, type: 'delivered' as const, email: m.email, bounce: null, messageId: m.provider_message_id, occurredAt: null, url: null, reason: null })),
      opened(a!.email, a!.provider_message_id, `rep-open-a-${id}`, { userAgent: 'Mozilla/5.0', ip: '17.58.0.10' }),
      opened(b!.email, b!.provider_message_id, `rep-open-b1-${id}`, { machineOpen: true }),
      opened(b!.email, b!.provider_message_id, `rep-open-b2-${id}`, { userAgent: 'Mozilla/5.0 (Windows NT 10.0) Thunderbird/128.0', ip: '203.0.113.10' }),
      opened(c!.email, c!.provider_message_id, `rep-open-c-${id}`, { userAgent: 'Mozilla/5.0 (Windows NT 10.0) Outlook', ip: '198.51.100.7' }),
      { eventId: `rep-bounce-${id}`, type: 'bounced' as const, email: d!.email, bounce: 'soft' as const, messageId: d!.provider_message_id, occurredAt: null, url: null, reason: 'mailbox full' },
    ]);
    const stored = await asAdmin((client) => client.query(`SELECT event_id, machine_open, send_message_id FROM email.provider_events WHERE event_id LIKE $1 ORDER BY event_id`, [`rep-open-%${id}`]));
    expect(stored.rows.map((row) => [row.machine_open, row.send_message_id !== null])).toEqual([
      [true, true],
      [true, true],
      [false, true],
      [false, true],
    ]);
    const report = (await viewer.get(`/v1/email/sends/${send.id}/report`).expect(200)).body;
    // d's soft bounce is queued for a retry (WD-39), so it is not counted as delivered.
    expect(report.counts).toMatchObject({ sent: 3, delivered: 3, opened: 2, openedLikelyReal: 2, openedMachineOnly: 1, totalOpens: 4, machineOpens: 2, clicked: 0 });
    expect(report.rates).toMatchObject({ delivery: '100.0', open: '66.7', click: '0.0', clickToOpen: '0.0' });
    const withMpp = (await viewer.get(`/v1/email/sends/${send.id}/report?mpp=include`).expect(200)).body;
    expect(withMpp.counts.opened).toBe(3);
    expect(withMpp.rates.open).toBe('100.0');
    expect(withMpp.timeline.points.reduce((sum: number, point: { opens: number }) => sum + point.opens, 0)).toBe(4);
    expect(report.timeline.points.reduce((sum: number, point: { opens: number }) => sum + point.opens, 0)).toBe(2);
  });

  it('revenue: orders attributed by click id or the last click within 7 days, per currency in decimals', async () => {
    const send = await sentSend(2);
    const [p0, p1] = send.people;
    const http = request(app.getHttpServer());
    const landing = new URL((await http.get(`/v1/public/email/click/${tokenIn(send.mailOf(p0!.email).message.html)}`).expect(200)).body.url);
    await http.get(`/v1/public/email/click/${tokenIn(send.mailOf(p1!.email).message.html)}`).expect(200);
    const refs = { byClickId: `T-${unique()}`, byAddress: `T-${unique()}`, aed: `T-${unique()}`, late: `T-${unique()}`, stranger: `T-${unique()}` };
    orderRefs.push(...Object.values(refs));
    await asAdmin(async (client) => {
      await client.query(`SELECT set_config('app.tenant_id', $1, false)`, [LOTUS_ID]);
      const add = (ref: string, contactId: string | null, email: string | null, clickId: string | null, currency: string, amount: string, at: string) =>
        client.query(
          `INSERT INTO sales.orders (tenant_id, brand_id, source, external_id, contact_id, email, click_id, currency, amount, ordered_at) VALUES ($1, $2, 'mock_shop', $3, $4, $5, $6, $7, $8, $9)`,
          [LOTUS_ID, home, ref, contactId, email, clickId, currency, amount, at],
        );
      const soon = new Date(Date.now() + 60_000).toISOString();
      await add(refs.byClickId, null, null, landing.searchParams.get('wmc'), 'INR', '1500.50', soon);
      await add(refs.byAddress, null, p1!.email, null, 'INR', '99.99', soon);
      await add(refs.aed, p1!.id, null, null, 'AED', '250', soon);
      await add(refs.late, p0!.id, null, null, 'INR', '5000', new Date(Date.now() + 8 * 86_400_000).toISOString());
      await add(refs.stranger, null, 'someone.else@example.in', null, 'INR', '700', soon);
    });
    const report = (await marketer.get(`/v1/email/sends/${send.id}/report`).expect(200)).body;
    expect(report.revenue).toMatchObject({ orders: 3, windowDays: 7, source: 'whin_mkt_orders' });
    expect(report.revenue.currencies).toEqual([
      { currency: 'AED', orders: 1, revenue: '250.00', perRecipient: '125.00' },
      { currency: 'INR', orders: 2, revenue: '1600.49', perRecipient: '800.25' },
    ]);
    const list = (await marketer.get(`/v1/email/reports?brandId=${home}`).expect(200)).body;
    const row = list.items.find((item: { id: string }) => item.id === send.id);
    expect(row.revenue.currencies.map((total: { currency: string; revenue: string }) => `${total.currency} ${total.revenue}`)).toEqual(['AED 250.00', 'INR 1600.49']);
  });

  it('the list: started sends with headline figures, filters, Agency scope, company isolation', async () => {
    const send = await sentSend(1);
    const all = (await viewer.get('/v1/email/reports').expect(200)).body;
    expect(all.items.map((item: { id: string }) => item.id)).toEqual(expect.arrayContaining([send.id, SEED_SENDS.sentSend]));
    // Drafts and scheduled sends have no report.
    expect(all.items.map((item: { id: string }) => item.id)).not.toContain(SEED_SENDS.scheduledSend);
    const diwali = all.items.find((item: { id: string }) => item.id === SEED_SENDS.sentSend);
    expect(diwali).toMatchObject({ brand: { name: 'Lotus Home' }, campaign: { name: expect.any(String) } });
    expect(diwali.counts.sent).toBeGreaterThan(0);
    const byCampaign = (await viewer.get(`/v1/email/reports?campaignId=${diwali.campaign.id}`).expect(200)).body;
    expect(byCampaign.items.every((item: { campaign: { id: string } | null }) => item.campaign?.id === diwali.campaign.id)).toBe(true);
    const early = (await viewer.get('/v1/email/reports?to=2026-11-30').expect(200)).body;
    expect(early.items.map((item: { id: string }) => item.id)).toContain(SEED_SENDS.sentSend);
    expect(early.items.map((item: { id: string }) => item.id)).not.toContain(send.id);
    const agencyList = (await agency.get('/v1/email/reports').expect(200)).body;
    expect(agencyList.items.every((item: { brand: { name: string } }) => item.brand.name === 'Lotus Home')).toBe(true);
    expect(agencyList.brands.map((brand: { name: string }) => brand.name)).toEqual(['Lotus Home']);
    await agency.get(`/v1/email/sends/${send.id}/report`).expect(200);
    // Another company sees nothing of Lotus.
    const theirs = (await desert.get('/v1/email/reports').expect(200)).body;
    expect(theirs.items.map((item: { id: string }) => item.id)).not.toContain(send.id);
    await desert.get(`/v1/email/sends/${send.id}/report`).expect(404);
    await desert.get(`/v1/email/sends/${send.id}/report/export?part=summary`).expect(404);
    // A send that has not started has no report.
    await viewer.get(`/v1/email/sends/${SEED_SENDS.scheduledSend}/report`).expect(409);
    // The seeded Diwali email: three tracked links, Apple machine opens, orders in INR.
    const seeded = (await viewer.get(`/v1/email/sends/${SEED_SENDS.sentSend}/report`).expect(200)).body;
    expect(seeded.links.map((link: { url: string }) => link.url)).toEqual(['https://lotusretail.example/diwali/gifts', 'https://lotusretail.example/diwali/lamps', 'https://lotusretail.example/stores']);
    expect(seeded.counts.openedMachineOnly).toBeGreaterThan(0);
    expect(seeded.revenue.currencies.map((total: { currency: string }) => total.currency)).toContain('INR');
  });

  it('CSV exports: formula-safe, audited; per recipient only with contacts:view, full addresses only with contacts:export', async () => {
    const send = await sentSend(2, `=HYPERLINK("https://evil.example") ${unique()}`);
    const summary = await viewer.get(`/v1/email/sends/${send.id}/report/export?part=summary`).expect(200);
    expect(summary.headers['content-type']).toContain('text/csv');
    expect(summary.headers['content-disposition']).toMatch(/attachment; filename="email-report-hyperlink-https-evil-example-[a-z0-9-]+-summary\.csv"/);
    expect(summary.text).toContain(`"'=HYPERLINK(""https://evil.example"")`);
    expect(summary.text).toContain('"delivered"');
    const links = await viewer.get(`/v1/email/sends/${send.id}/report/export?part=links`).expect(200);
    expect(links.text).toContain('"https://lotusretail.example/winter?ref=mail&lang=en"');
    await viewer.get(`/v1/email/sends/${send.id}/report/export?part=recipients`).expect(403);
    const masked = await marketer.get(`/v1/email/sends/${send.id}/report/export?part=recipients`).expect(200);
    expect(masked.text).not.toContain(send.people[0]!.email);
    expect(masked.text).toContain('***@example.in');
    const full = await owner.get(`/v1/email/sends/${send.id}/report/export?part=recipients`).expect(200);
    expect(full.text).toContain(send.people[0]!.email);
    const audit = await asAdmin((client) => client.query(`SELECT after FROM audit.entries WHERE record_type = 'email_send' AND record_id = $1 AND action = 'export' ORDER BY seq`, [send.id]));
    expect(audit.rows.map((row) => row.after.report)).toEqual(['summary', 'links', 'recipients', 'recipients']);
    expect(JSON.stringify(audit.rows)).not.toContain(send.people[0]!.email);
  });

  it('local engagement simulator: mock provider only, Owners; events through the webhook path, clicks and a sample order', async () => {
    const send = await sentSend(3);
    await viewer.post(`/v1/email/sends/${send.id}/simulate-engagement`).expect(403);
    await marketer.post(`/v1/email/sends/${send.id}/simulate-engagement`).expect(403);
    const result = (await owner.post(`/v1/email/sends/${send.id}/simulate-engagement`).expect(200)).body;
    expect(result).toMatchObject({ recipients: 3, clicks: 1, orders: 1 });
    expect(result.events).toBeGreaterThanOrEqual(3);
    const again = (await owner.post(`/v1/email/sends/${send.id}/simulate-engagement`).expect(200)).body;
    expect(again).toMatchObject({ events: 0, clicks: 0, orders: 0 });
    const report = (await owner.get(`/v1/email/sends/${send.id}/report?mpp=include`).expect(200)).body;
    expect(report.counts).toMatchObject({ delivered: 3, clicked: 1 });
    expect(report.counts.openedMachineOnly + report.counts.openedLikelyReal).toBe(report.counts.opened);
    expect(report.revenue.orders).toBe(1);
    const made = await asAdmin((client) => client.query<{ external_id: string }>(`SELECT o.external_id FROM sales.orders o JOIN email.link_clicks c ON c.id = o.click_id WHERE c.send_id = $1`, [send.id]));
    orderRefs.push(...made.rows.map((row) => row.external_id));
  });
});
