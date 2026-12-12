// M27-01: real A/B sends — the signed open and click addresses, the email's escaping and footer, a
// stable split of the audience; and over the API: a real test (the default) lists the campaign's
// consented audience once, sends each variant through the sending gate (Compliance guard and Send
// Governor per person: a person who withdrew consent is skipped with the reason), measures opens,
// clicks, orders and unsubscribes from its own messages, decides after the wait and really sends the
// winner to the rest; typed-in results are refused; push and brand-less campaigns cannot send for real;
// a cancelled test stops what has not gone; audit entries for the sends.
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LOTUS_ID, LOTUS_MANAGER, LOTUS_OWNER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { AbTestsService } from '../campaigns/ab-tests.service.js';
import { type CapturedEmail, type DefaultEmailDelivery, EMAIL_DELIVERY } from '../email/delivery.js';
import { AbDeliveryService } from './ab-delivery.service.js';
import { backdateCampaigns, parkOtherTests, unparkTests } from '../../../test/park-ab-tests.js';
import { abEmail, fillLinks, linksIn, personalBody, readAbToken, signAbToken, splitAudience, wrapLinks } from './ab-links.js';

const unique = () => Math.random().toString(36).slice(2, 8);
const SECRET = 'x'.repeat(40);
const TENANT = '11111111-1111-4111-8111-111111111111';
const MESSAGE = '22222222-2222-4222-8222-222222222222';
/** A day in India's time zone, `days` from today. */
const istDay = (days: number) => new Date(Date.now() + 5.5 * 3_600_000 + days * 86_400_000).toISOString().slice(0, 10);
const at = (local: string) => new Date(`${local}:00+05:30`);

describe('M27-01 real A/B messages: the pure parts', () => {
  it('signed open and click tokens: read back, refused when changed or signed with another secret', () => {
    const open = signAbToken(SECRET, TENANT, MESSAGE, null);
    const click = signAbToken(SECRET, TENANT, MESSAGE, 3);
    expect(readAbToken(SECRET, open)).toEqual({ tenantId: TENANT, messageId: MESSAGE, link: null });
    expect(readAbToken(SECRET, click)).toEqual({ tenantId: TENANT, messageId: MESSAGE, link: 3 });
    expect(readAbToken('y'.repeat(40), click)).toBeNull();
    expect(readAbToken(SECRET, click.replace(/3\./, '4.'))).toBeNull();
    expect(readAbToken(SECRET, 'nonsense')).toBeNull();
  });

  it('links: the distinct https addresses in order, each replaced by its number; the email escapes text and carries the footer and pixel', () => {
    const text = 'See https://lotus.example/a, and https://lotus.example/b. Again https://lotus.example/a\nhttp://not-tracked.example';
    expect(linksIn(text)).toEqual(['https://lotus.example/a', 'https://lotus.example/b']);
    expect(wrapLinks(text, (n) => `[${n}]`)).toBe('See [0], and [1]. Again [0]\nhttp://not-tracked.example');
    const email = abEmail({ body: 'Hi <b>you</b> & co\n\nShop https://lotus.example/a', brand: 'Lotus', unsubscribe: 'https://u.example/x', preferences: 'https://p.example/y', pixel: 'https://api.example/o/t', click: (n) => `https://api.example/c/${n}` });
    expect(email.html).toContain('Hi &lt;b&gt;you&lt;/b&gt; &amp; co');
    expect(email.html).toContain('<a href="https://api.example/c/0">https://lotus.example/a</a>');
    expect(email.html).toContain('<img src="https://api.example/o/t"');
    expect(email.html).toContain('href="https://u.example/x"');
    expect(email.text).toContain('Shop https://api.example/c/0');
    const arabic = abEmail({ body: 'مرحبا', brand: 'لوتس', unsubscribe: 'u', preferences: 'p', pixel: 'o', click: () => 'c' });
    expect(arabic).toMatchObject({ language: 'ar' });
    expect(arabic.html).toContain('dir="rtl"');
    expect(arabic.html).toContain('إلغاء الاشتراك');
  });

  it('fix round 1: links are numbered as written, before merge fields are filled; a merge field in a link gives this person’s address', () => {
    const values: Record<string, string> = { first_name: 'Asha', city: 'https://other.example/x', company: 'A&B / Co' };
    const fill = (text: string) => text.replace(/\{\{(\w+)\}\}/g, (_, name: string) => values[name] ?? '');
    const fillUrl = (url: string) => url.replace(/\{\{(\w+)\}\}/g, (_, name: string) => encodeURIComponent(values[name] ?? ''));
    // A filled https value (the city) neither becomes a tracked link nor shifts the numbers.
    const raw = 'Hi {{first_name}} from {{city}}: https://lotus.example/a and https://lotus.example/shop?c={{company}}';
    const made = personalBody(raw, fill, fillUrl);
    expect(made.targets).toEqual(['https://lotus.example/a', 'https://lotus.example/shop?c=A%26B%20%2F%20Co']);
    expect(fillLinks(made.body, (n) => `[${n}]`)).toBe('Hi Asha from https://other.example/x: [0] and [1]');
    const email = abEmail({ body: made.body, targets: made.targets, brand: 'Lotus', unsubscribe: 'u', preferences: 'p', pixel: 'o', click: (n) => `https://api.example/c/${n}` });
    expect(email.html).toContain('<a href="https://api.example/c/1">https://lotus.example/shop?c=A%26B%20%2F%20Co</a>');
    expect(email.html).not.toContain('href="https://other.example');
    expect(email.text).toContain('from https://other.example/x: https://api.example/c/0 and https://api.example/c/1');
  });

  it('the split: exact group sizes in hash order, the same people every time, whatever order they come in', () => {
    const people = Array.from({ length: 50 }, (_, index) => `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`);
    const first = splitAudience('test-1', people, [10, 10], ['A', 'B']);
    expect([...first.values()].filter((label) => label === 'A')).toHaveLength(10);
    expect([...first.values()].filter((label) => label === 'B')).toHaveLength(10);
    const again = splitAudience('test-1', [...people].reverse(), [10, 10], ['A', 'B']);
    expect([...again.entries()].sort()).toEqual([...first.entries()].sort());
    expect([...splitAudience('test-2', people, [10, 10], ['A', 'B']).keys()].sort()).not.toEqual([...first.keys()].sort());
  });
});

describe('M27-01 real A/B sends over the API', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let manager: request.Agent;
  let home: string;
  let list: string;
  const people: { id: string; email: string }[] = [];
  let seededRunning: string[] = [];
  const made: string[] = [];
  const tomorrow = istDay(1);

  async function person(consent = true) {
    const firstName = `Ab${unique()}`;
    const email = `${firstName.toLowerCase()}@example.in`;
    const id = (await owner.post('/v1/contacts').send({ firstName, email, brandIds: [home] }).expect(201)).body.id as string;
    if (consent) await owner.post(`/v1/contacts/${id}/consent`).send({ purpose: 'email', status: 'given' }).expect(201);
    return { id, email };
  }
  async function runningCampaign(extra: Record<string, unknown> = {}) {
    const body = { name: `Real AB ${unique()}`, objective: 'sales', brandId: home, segmentIds: [list], channels: ['email'], message: 'Brief', startsOn: istDay(0), endsOn: istDay(20), budget: '5000', ...extra };
    const campaign = (await manager.post('/v1/campaigns').send(body).expect(201)).body;
    await asAdmin((admin) => admin.query(`UPDATE campaigns.campaigns SET status = 'running' WHERE id = $1`, [campaign.id]));
    made.push(campaign.id);
    return campaign as { id: string };
  }
  const realTest = (overrides: Record<string, unknown> = {}) => ({
    name: `Real subject ${unique()}`,
    variable: 'subject',
    channel: 'email',
    metric: 'click',
    testPercent: '60',
    waitHours: 2,
    fallback: 'pick_best',
    startsAt: `${tomorrow}T10:00`,
    variants: [
      { share: '50', subject: 'Winter offers inside', content: 'Hello {{first_name}}, our winter range is here: https://lotus.example/winter' },
      { share: '50', subject: 'Your winter picks', content: 'Hello {{first_name}}, our winter range is here: https://lotus.example/winter' },
    ],
    ...overrides,
  });

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    manager = await signedIn(app, mailer, LOTUS_MANAGER);
    home = ((await owner.get('/v1/brands').expect(200)).body.items as { id: string; name: string }[]).find((brand) => brand.name === 'Lotus Home')!.id;
    list = (await owner.post('/v1/lists').send({ name: `Real AB ${unique()}`, brandId: home }).expect(201)).body.id;
    for (let index = 0; index < 10; index += 1) people.push(await person());
    const unconsented = await person(false);
    await owner.post(`/v1/lists/${list}/members`).send({ contactIds: [...people.map((p) => p.id), unconsented.id] }).expect(200);
    // runDue starts and decides every due Lotus test: the ones already there (seeded, or left by other
    // test files) stay out of reach, so no Inbox notice is raised for them (restored after).
    seededRunning = await parkOtherTests(LOTUS_ID);
  }, 90_000);
  afterAll(async () => {
    await unparkTests(seededRunning);
    await backdateCampaigns(made);
    await app?.close();
  });

  it('push and a brand-less campaign cannot send for real', async () => {
    const campaign = await runningCampaign({ channels: ['email', 'push'] });
    const push = await manager
      .post(`/v1/campaigns/${campaign.id}/ab-tests`)
      .send(realTest({ channel: 'push', metric: 'click' }))
      .expect(400);
    expect(push.body.error.fields).toEqual(expect.arrayContaining([expect.objectContaining({ field: 'delivery', code: 'ab_real_channel' })]));
    const brandless = await runningCampaign({ brandId: null });
    const t = (await manager.post(`/v1/campaigns/${brandless.id}/ab-tests`).send(realTest()).expect(201)).body;
    expect(t.delivery).toBe('real');
    const refused = await manager.post(`/v1/campaigns/${brandless.id}/ab-tests/${t.id}/status`).send({ action: 'schedule' }).expect(409);
    expect(refused.body.error.code).toBe('ab_real_needs_brand');
  });

  it('sends each variant for real through the guard, measures, picks the winner and sends it to the rest', async () => {
    const campaign = await runningCampaign();
    const created = (await manager.post(`/v1/campaigns/${campaign.id}/ab-tests`).send(realTest()).expect(201)).body;
    expect(created).toMatchObject({ delivery: 'real', status: 'draft' });
    await manager.post(`/v1/campaigns/${campaign.id}/ab-tests/${created.id}/status`).send({ action: 'schedule' }).expect(200);
    const service = app.get(AbTestsService);
    const sender = app.get(AbDeliveryService);
    expect(await service.runDue(LOTUS_ID, at(`${tomorrow}T10:00`))).toBeGreaterThanOrEqual(1);
    const queued = (await asAdmin((admin) => admin.query(`SELECT contact_id, variant, status FROM experiments.ab_messages WHERE test_id = $1`, [created.id]))).rows as { contact_id: string; variant: string; status: string }[];
    // 10 consented people (the unconsented one is not listed): 60 % test group, 3 + 3.
    expect(queued).toHaveLength(6);
    expect(queued.filter((row) => row.variant === 'A')).toHaveLength(3);
    // One test-group person withdraws email consent before the send: the guard skips them.
    const withdrawn = queued[0]!.contact_id;
    await owner.post(`/v1/contacts/${withdrawn}/consent`).send({ purpose: 'email', status: 'withdrawn' }).expect(201);

    const delivery = app.get<DefaultEmailDelivery>(EMAIL_DELIVERY);
    const before = delivery.captured.length;
    expect(await sender.runCompany(LOTUS_ID, at(`${tomorrow}T10:00`))).toBe(5);
    const mails = delivery.captured.slice(before) as CapturedEmail[];
    expect(mails).toHaveLength(5);
    const byEmail = (email: string) => mails.find((mail) => mail.envelope.to.includes(email));
    const bVariant = queued.find((row) => row.variant === 'B' && row.contact_id !== withdrawn)!;
    const bPerson = people.find((p) => p.id === bVariant.contact_id)!;
    const bMail = byEmail(bPerson.email)!;
    expect(bMail.message.subject).toBe('Your winter picks');
    const html = bMail.message.html as string;
    expect(html).toContain('Hello Ab');
    const skipped = (await asAdmin((admin) => admin.query(`SELECT status, reason FROM experiments.ab_messages WHERE test_id = $1 AND contact_id = $2`, [created.id, withdrawn]))).rows[0];
    expect(skipped.status).toBe('skipped');
    expect(skipped.reason).toMatch(/consent/);
    // A second run sends nothing again.
    expect(await sender.runCompany(LOTUS_ID, at(`${tomorrow}T10:01`))).toBe(0);

    // The B person opens and clicks; a purchase within the wait counts as an order.
    const pixel = /\/v1\/public\/ab\/o\/([^"]+)"/.exec(html)![1]!;
    const click = /\/v1\/public\/ab\/c\/([^"]+)"/.exec(html)![1]!;
    const server = request(app.getHttpServer());
    const gif = await server.get(`/v1/public/ab/o/${pixel}`).expect(200);
    expect(gif.headers['content-type']).toBe('image/gif');
    const jump = await server.get(`/v1/public/ab/c/${click}`).expect(302);
    expect(jump.headers.location).toBe('https://lotus.example/winter');
    await server.get(`/v1/public/ab/c/${click.slice(0, -2)}xx`).expect(404);
    await asAdmin((admin) => admin.query(`INSERT INTO contacts.events (tenant_id, contact_id, type, occurred_at, amount, currency, source, summary) VALUES ($1, $2, 'purchase', now() + interval '1 minute', 900, 'INR', 'manual', '{}')`, [LOTUS_ID, bPerson.id]));

    const running = ((await manager.get(`/v1/campaigns/${campaign.id}/ab-tests`).expect(200)).body.items as { id: string }[]).find((item) => item.id === created.id) as Record<string, any>;
    expect(running).toMatchObject({ status: 'running', delivery: 'real', results: { source: 'measured' }, can: { results: false } });
    const b = running.variants[1].result;
    expect(b).toMatchObject({ measured: true, clicks: 1, opens: 1 });
    expect(b.sent).toBeGreaterThanOrEqual(2);
    expect(b.orders).toBe(1);
    expect(running.variants[0].result.skipped + running.variants[1].result.skipped).toBe(1);
    // Typed-in results are refused for a real test.
    const typed = await manager.post(`/v1/campaigns/${campaign.id}/ab-tests/${created.id}/results`).send({ source: 'mock' }).expect(409);
    expect(typed.body.error.code).toBe('ab_real_results_measured');

    // After the wait: no significant winner on 3 people, so the fallback picks the best (B), and the rest really get it.
    await service.runDue(LOTUS_ID, at(`${tomorrow}T12:00`));
    const done = (await manager.get(`/v1/campaigns/${campaign.id}/ab-tests`).expect(200)).body.items.find((item: { id: string }) => item.id === created.id);
    expect(done).toMatchObject({ status: 'completed', winner: { label: 'B', reason: 'fallback_best' }, restStep: { count: 4, recorded: false, progress: { queued: 4, sent: 0 } } });
    const restBefore = delivery.captured.length;
    expect(await sender.runCompany(LOTUS_ID, at(`${tomorrow}T12:00`))).toBe(4);
    const rest = delivery.captured.slice(restBefore) as CapturedEmail[];
    expect(rest.every((mail) => mail.message.subject === 'Your winter picks')).toBe(true);
    const finished = (await manager.get(`/v1/campaigns/${campaign.id}/ab-tests`).expect(200)).body.items.find((item: { id: string }) => item.id === created.id);
    expect(finished.restStep.progress).toMatchObject({ queued: 0, sent: 4 });

    const audit = (await asAdmin((admin) => admin.query(`SELECT action, after FROM audit.entries WHERE record_type = 'ab_test' AND record_id = $1 ORDER BY seq`, [created.id]))).rows as { action: string; after: Record<string, unknown> }[];
    expect(audit.filter((entry) => entry.action === 'send').map((entry) => entry.after.status)).toEqual(['running', 'completed']);
  });

  it('fix round 1: a click on a link with a merge field leads to the address made for that person; other links as written', async () => {
    const day = istDay(4);
    const campaign = await runningCampaign();
    const content = 'Hello {{first_name}}, your page https://lotus.example/p/{{first_name}} and https://lotus.example/winter';
    const created = (await manager.post(`/v1/campaigns/${campaign.id}/ab-tests`).send(realTest({ startsAt: `${day}T10:00`, variants: [{ share: '50', subject: 'One', content }, { share: '50', subject: 'Two', content }] })).expect(201)).body;
    await manager.post(`/v1/campaigns/${campaign.id}/ab-tests/${created.id}/status`).send({ action: 'schedule' }).expect(200);
    const sender = app.get(AbDeliveryService);
    while ((await sender.runCompany(LOTUS_ID, at(`${day}T09:00`))) > 0);
    await app.get(AbTestsService).runDue(LOTUS_ID, at(`${day}T10:00`));
    const delivery = app.get<DefaultEmailDelivery>(EMAIL_DELIVERY);
    const before = delivery.captured.length;
    expect(await sender.runCompany(LOTUS_ID, at(`${day}T10:00`))).toBeGreaterThan(0);
    const mail = (delivery.captured.slice(before) as CapturedEmail[])[0]!;
    const email = people.find((p) => mail.envelope.to.includes(p.email))!.email;
    const firstName = `Ab${email.slice(2, email.indexOf('@'))}`;
    const html = mail.message.html as string;
    expect(html).toContain(`>https://lotus.example/p/${firstName}</a>`);
    const clicks = [...html.matchAll(/\/v1\/public\/ab\/c\/([^"]+)"/g)].map((match) => match[1]!);
    expect(clicks).toHaveLength(2);
    const server = request(app.getHttpServer());
    expect((await server.get(`/v1/public/ab/c/${clicks[0]}`).expect(302)).headers.location).toBe(`https://lotus.example/p/${firstName}`);
    expect((await server.get(`/v1/public/ab/c/${clicks[1]}`).expect(302)).headers.location).toBe('https://lotus.example/winter');
    await manager.post(`/v1/campaigns/${campaign.id}/ab-tests/${created.id}/status`).send({ action: 'cancel' }).expect(200);
  });

  it('a cancelled real test stops what has not gone yet', async () => {
    const campaign = await runningCampaign();
    const created = (await manager.post(`/v1/campaigns/${campaign.id}/ab-tests`).send(realTest({ startsAt: `${istDay(2)}T10:00` })).expect(201)).body;
    await manager.post(`/v1/campaigns/${campaign.id}/ab-tests/${created.id}/status`).send({ action: 'schedule' }).expect(200);
    await app.get(AbTestsService).runDue(LOTUS_ID, at(`${istDay(2)}T10:00`));
    await manager.post(`/v1/campaigns/${campaign.id}/ab-tests/${created.id}/status`).send({ action: 'cancel' }).expect(200);
    const rows = (await asAdmin((admin) => admin.query(`SELECT status, reason FROM experiments.ab_messages WHERE test_id = $1`, [created.id]))).rows as { status: string; reason: string }[];
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((row) => row.status === 'cancelled' && row.reason === 'test_cancelled')).toBe(true);
    const sent = await app.get(AbDeliveryService).runCompany(LOTUS_ID, at(`${istDay(2)}T10:05`));
    expect(sent).toBe(0);
  });
});
