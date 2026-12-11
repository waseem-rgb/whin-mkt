// M20-11: the Send Governor — one frequency cap across ALL channels, quiet hours on the person's own
// clock, duplicates; atomic per person; asked by the Compliance guard for every message at send time.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LOTUS_ID, LOTUS_MANAGER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { ComplianceGuardService } from '../compliance/compliance-guard.service.js';
import { windowMove } from '../messaging/broadcast-rules.js';
import { decide, inQuietHours, parseRules, quietEnds, RECOMMENDED_RULES, type SendRules } from './governor-rules.js';
import { GovernorService } from './governor.service.js';

const ON: SendRules = { enabled: true, perDay: 2, perWeek: 3, channelPerDay: {}, quietHours: { start: '21:00', end: '09:00' }, dedupHours: 24 };
const NONE = { day: 0, week: 0, channelDay: {}, duplicate: false };

describe('M20-11 the Send Governor rules (pure)', () => {
  it('quiet hours run overnight on the person’s own clock and end at the local end time', () => {
    const at = new Date('2026-12-11T06:00:00Z'); // 11:30 in Kolkata, 01:00 in New York
    expect(inQuietHours(at, 'Asia/Kolkata', ON.quietHours!)).toBe(false);
    expect(inQuietHours(at, 'America/New_York', ON.quietHours!)).toBe(true);
    expect(quietEnds(at, 'America/New_York', ON.quietHours!).toISOString()).toBe('2026-12-11T14:00:00.000Z');
  });

  it('marketing counts under the caps (day, week, channel); service messages only meet the duplicate rule', () => {
    const input = { category: 'promotional' as const, channel: 'sms', timeZone: 'Asia/Kolkata', at: new Date('2026-12-11T06:00:00Z') };
    expect(decide(input, ON, NONE).decision).toBe('allow');
    expect(decide(input, ON, { ...NONE, day: 2, week: 2 })).toMatchObject({ decision: 'block', code: 'governor_cap_day' });
    expect(decide(input, ON, { ...NONE, day: 1, week: 3 })).toMatchObject({ decision: 'block', code: 'governor_cap_week' });
    expect(decide(input, { ...ON, channelPerDay: { sms: 1 } }, { ...NONE, day: 1, week: 1, channelDay: { sms: 1 } })).toMatchObject({ decision: 'block', code: 'governor_cap_channel' });
    expect(decide({ ...input, category: 'transactional' }, ON, { ...NONE, day: 9, week: 9 }).decision).toBe('allow');
    expect(decide({ ...input, category: 'transactional' }, ON, { ...NONE, duplicate: true }).code).toBe('governor_duplicate');
    // Off: nothing but duplicates.
    expect(decide(input, RECOMMENDED_RULES, { ...NONE, day: 9, week: 9 }).decision).toBe('allow');
    const night = decide({ ...input, timeZone: 'America/New_York' }, ON, NONE);
    expect(night).toMatchObject({ decision: 'defer', code: 'governor_quiet_hours', params: { nextAllowedAt: '2026-12-11T14:00:00.000Z', nextAllowedLocal: '2026-12-11 09:00' } });
    // Senders that wait for the promotional window wait for the quiet hours the same way.
    expect(windowMove({ reasons: [{ code: 'governor_quiet_hours', outcome: 'block', params: night.params } as never] }).next?.toISOString()).toBe('2026-12-11T14:00:00.000Z');
  });

  it('checks the rules a company saves', () => {
    expect(parseRules({ enabled: true, perDay: 3, perWeek: 10, quietHours: { start: '21:00', end: '09:00' }, dedupHours: 24 }).rules).toMatchObject({ perDay: 3, perWeek: 10 });
    expect(parseRules({ enabled: true, perDay: 5, perWeek: 2 }).problems).toEqual([{ field: 'perWeek', code: 'field_invalid' }]);
    expect(parseRules({ enabled: 'yes', perDay: 0, quietHours: { start: '25:00', end: '09:00' }, channelPerDay: { fax: 1 } }).problems.map((problem) => problem.field)).toEqual(['enabled', 'perDay', 'channelPerDay.fax', 'quietHours.start']);
  });
});

describe('M20-11 the Send Governor at send time', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let manager: request.Agent;
  let viewer: request.Agent;
  const company = randomUUID();
  let people: { id: string }[] = [];
  const at = new Date('2026-12-11T06:00:00Z'); // daytime in India
  const governor = () => app.get(GovernorService);
  const useRules = (rules: SendRules | null) =>
    asAdmin((admin) =>
      admin.query(`INSERT INTO channels.company_settings (tenant_id, send_rules) VALUES ($1, $2) ON CONFLICT (tenant_id) DO UPDATE SET send_rules = EXCLUDED.send_rules`, [company, rules ? JSON.stringify(rules) : null]),
    );

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    manager = await signedIn(app, mailer, LOTUS_MANAGER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    // A company of its own (its rules do not touch the other suites' sends).
    await asAdmin(async (admin) => {
      await admin.query(
        `INSERT INTO tenant.companies (id, tenant_id, legal_name, display_name, country, currency, time_zone, fiscal_year_start_month, number_format) VALUES ($1, $1, $2, $2, 'IN', 'INR', 'Asia/Kolkata', 4, 'lakh')`,
        [company, `Governor ${company.slice(0, 8)}`],
      );
      const brand = (await admin.query(`INSERT INTO tenant.brands (tenant_id, name) VALUES ($1, $2) RETURNING id`, [company, `Governor ${company.slice(0, 8)} Brand`])).rows[0].id as string;
      people = (
        await admin.query(
          `INSERT INTO contacts.contacts (tenant_id, display_name, email, phone, country, time_zone, brand_ids, source)
           SELECT $1::uuid, 'Governed ' || g, 'governed' || g || '-' || $2 || '@example.invalid', '+9199' || lpad((g + 61000000)::text, 8, '0'), 'IN', CASE WHEN g = 3 THEN 'America/New_York' END, ARRAY[$3::uuid], 'import'
             FROM generate_series(1, 3) g ORDER BY g RETURNING id`,
          [company, company.slice(0, 8), brand],
        )
      ).rows;
      await admin.query(
        `INSERT INTO contacts.consent_records (tenant_id, contact_id, purpose, status, source, occurred_at)
         SELECT $1, c.id, p, 'given', 'import', now() - interval '2 days' FROM contacts.contacts c, unnest(ARRAY['email', 'sms', 'whatsapp', 'push']) p WHERE c.tenant_id = $1`,
        [company],
      );
    });
  }, 60_000);

  afterAll(async () => {
    await asAdmin(async (admin) => {
      await admin.query(`UPDATE channels.company_settings SET send_rules = NULL, rules_changed_by_name = NULL, rules_changed_at = NULL WHERE tenant_id = $1`, [LOTUS_ID]);
      await admin.query(`UPDATE contacts.contacts SET time_zone = NULL WHERE tenant_id = $1`, [LOTUS_ID]);
    });
    await app?.close();
  });

  it('one cap across ALL channels: the third marketing message of the day is refused whatever its channel', async () => {
    await useRules({ ...ON, quietHours: null });
    const person = people[0]!.id;
    const ask = (channel: string, category: 'promotional' | 'marketing' | 'transactional', ref: string) => governor().admit(company, channel, category, [{ contactId: person, ref, timeZone: 'Asia/Kolkata' }], at);
    expect((await ask('email', 'promotional', 'e1'))[0]!.decision).toBe('allow');
    expect((await ask('sms', 'promotional', 's1'))[0]!.decision).toBe('allow');
    expect((await ask('whatsapp', 'marketing', 'w1'))[0]).toMatchObject({ decision: 'block', code: 'governor_cap_day', params: { cap: 2, count: 2 } });
    // Service messages still go; the same reference again is the same admission (not counted twice).
    expect((await ask('sms', 'transactional', 't1'))[0]!.decision).toBe('allow');
    expect((await ask('email', 'promotional', 'e1'))[0]!.decision).toBe('allow');
    // A message whose provider failed is released: the place under the cap is free again.
    await governor().release(company, ['s1']);
    expect((await ask('push', 'promotional', 'p1'))[0]!.decision).toBe('allow');
    const ledger = (await asAdmin((admin) => admin.query(`SELECT ref, channel, decision, code FROM channels.governor_ledger WHERE tenant_id = $1 AND contact_id = $2 ORDER BY id`, [company, person]))).rows;
    expect(ledger.map((row) => `${row.ref}:${row.decision}`)).toEqual(['e1:allow', 'w1:block', 't1:allow', 'p1:allow']);
  });

  it('is atomic per person: ten messages at once on different channels, only the cap goes', async () => {
    await useRules({ ...ON, quietHours: null, perDay: 2, perWeek: 10 });
    const person = people[1]!.id;
    const channels = ['email', 'sms', 'whatsapp', 'push', 'rcs'];
    const answers = await Promise.all(
      Array.from({ length: 10 }, (_, index) => governor().admit(company, channels[index % 5]!, 'promotional', [{ contactId: person, ref: `race-${index}`, timeZone: 'Asia/Kolkata' }], at)),
    );
    expect(answers.filter((answer) => answer[0]!.decision === 'allow')).toHaveLength(2);
  });

  it('duplicates: the same key to the same person goes once in the window', async () => {
    await useRules({ ...RECOMMENDED_RULES });
    const person = people[1]!.id;
    const first = await governor().admit(company, 'email', 'transactional', [{ contactId: person, ref: 'dup-1', timeZone: 'Asia/Kolkata', dedupKey: 'order-42' }], at);
    const again = await governor().admit(company, 'sms', 'transactional', [{ contactId: person, ref: 'dup-2', timeZone: 'Asia/Kolkata', dedupKey: 'order-42' }], at);
    expect([first[0]!.decision, again[0]!.code]).toEqual(['allow', 'governor_duplicate']);
  });

  it('the Compliance guard asks it for every message at send time: quiet hours on the person’s own clock wait, with the time it ends', async () => {
    await useRules({ ...ON, perDay: 5, perWeek: 10 });
    const guard = app.get(ComplianceGuardService);
    const context = { channel: 'email' as const, category: 'promotional' as const, stage: 'send' as const, sender: { emailFrom: 'hello@example.invalid', hasUnsubscribeLink: true } };
    const [kolkata, newYork] = await guard.checkMany(company, context, [{ contactId: people[2 - 2]!.id, governorRef: 'g-k' }, { contactId: people[2]!.id, governorRef: 'g-ny' }], 'en', at);
    expect(kolkata!.governor).toMatchObject({ decision: 'allow', ref: 'g-k' });
    expect(newYork!.governor).toMatchObject({ decision: 'defer', code: 'governor_quiet_hours', ref: null });
    const reason = newYork!.reasons.find((item) => item.code === 'governor_quiet_hours')!;
    expect(reason).toMatchObject({ outcome: 'block', rule: 'governor', params: { timeZone: 'America/New_York', nextAllowedAt: '2026-12-11T14:00:00.000Z' } });
    expect(reason.text.ar.length).toBeGreaterThan(10);
    expect(newYork!.decision).toBe('block');
    // A check (preview) is only a look: nothing is counted.
    const before = (await asAdmin((admin) => admin.query(`SELECT count(*)::int AS n FROM channels.governor_ledger WHERE tenant_id = $1`, [company]))).rows[0].n;
    await guard.check(company, { ...context, stage: 'check' }, { contactId: people[0]!.id }, 'en', at);
    expect((await asAdmin((admin) => admin.query(`SELECT count(*)::int AS n FROM channels.governor_ledger WHERE tenant_id = $1`, [company]))).rows[0].n).toBe(before);
  });

  it('Settings › Sending › Send rules: everyone reads; company:edit saves (audited); the profile shows the week against the cap and the person’s time zone', async () => {
    const view = (await viewer.get('/v1/sending/rules').expect(200)).body;
    expect(view).toMatchObject({ saved: false, canChange: false, rules: { enabled: false, perDay: 3, perWeek: 10 }, stats: { days: 7 } });
    await viewer.put('/v1/sending/rules').send({ enabled: false, perDay: 4, perWeek: 12 }).expect(403);
    await owner.put('/v1/sending/rules').send({ enabled: false, perDay: 9, perWeek: 2 }).expect(400);
    // Lotus keeps the rules off (other suites send to Lotus people).
    const saved = (await owner.put('/v1/sending/rules').send({ enabled: false, perDay: 4, perWeek: 12, quietHours: { start: '22:00', end: '08:00' }, dedupHours: 12 }).expect(200)).body;
    expect(saved).toMatchObject({ saved: true, canChange: true, rules: { perDay: 4, perWeek: 12, quietHours: { start: '22:00', end: '08:00' }, dedupHours: 12 } });
    const audit = (await asAdmin((admin) => admin.query(`SELECT after FROM audit.entries WHERE tenant_id = $1 AND record_type = 'send_rules' ORDER BY occurred_at DESC LIMIT 1`, [LOTUS_ID]))).rows[0];
    expect(audit.after).toMatchObject({ perDay: 4, quietHours: '22:00–08:00' });

    const contact = (await asAdmin((admin) => admin.query(`SELECT id FROM contacts.contacts WHERE tenant_id = $1 AND status = 'active' ORDER BY seq LIMIT 1`, [LOTUS_ID]))).rows[0].id as string;
    expect((await manager.get(`/v1/sending/people/${contact}`).expect(200)).body).toMatchObject({ enabled: false, perWeek: 12, week: expect.any(Number) });
    await viewer.put(`/v1/sending/people/${contact}/time-zone`).send({ timeZone: 'Asia/Dubai' }).expect(403);
    await owner.put(`/v1/sending/people/${contact}/time-zone`).send({ timeZone: 'Mars/Olympus' }).expect(400);
    expect((await owner.put(`/v1/sending/people/${contact}/time-zone`).send({ timeZone: 'Asia/Dubai' }).expect(200)).body.timeZone).toBe('Asia/Dubai');
    await owner.get('/v1/sending/people/not-a-uuid').expect(404);
    const change = (await asAdmin((admin) => admin.query(`SELECT before, after FROM audit.entries WHERE tenant_id = $1 AND record_type = 'contact' AND record_id = $2 ORDER BY occurred_at DESC LIMIT 1`, [LOTUS_ID, contact]))).rows[0];
    expect(change).toMatchObject({ before: { timeZone: null }, after: { timeZone: 'Asia/Dubai' } });
  });
});
