// M20-13: the Send Governor under load — many batches at once over overlapping people on all
// channels (as the load test's workers send them) never put a person over the cap, never let the
// same message key go twice, and one reference is admitted once however often it is asked.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asAdmin, createTestApp, RecordingMailer } from '../../../test/test-app.js';
import type { SendRules } from './governor-rules.js';
import { GovernorService } from './governor.service.js';

const RULES: SendRules = { enabled: true, perDay: 3, perWeek: 10, channelPerDay: {}, quietHours: null, dedupHours: 24 };
const CHANNELS = ['email', 'whatsapp', 'sms', 'push', 'rcs'] as const;
const at = new Date('2026-12-11T06:30:00Z'); // noon in India

/** A small fixed-seed generator: the same overlapping batches on every run. */
function seeded(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state / 2_147_483_648;
  };
}

describe('M20-13 the Send Governor under concurrent admissions', () => {
  let app: INestApplication;
  const company = randomUUID();
  let people: string[] = [];
  const governor = () => app.get(GovernorService);
  const allowedPer = async (sql: string) => (await asAdmin((admin) => admin.query(sql, [company]))).rows as Array<{ contact_id: string; n: number }>;

  beforeAll(async () => {
    app = await createTestApp(new RecordingMailer());
    await asAdmin(async (admin) => {
      await admin.query(
        `INSERT INTO tenant.companies (id, tenant_id, legal_name, display_name, country, currency, time_zone, fiscal_year_start_month, number_format) VALUES ($1, $1, $2, $2, 'IN', 'INR', 'Asia/Kolkata', 4, 'lakh')`,
        [company, `Concurrency ${company.slice(0, 8)}`],
      );
      const brand = (await admin.query(`INSERT INTO tenant.brands (tenant_id, name) VALUES ($1, $2) RETURNING id`, [company, `Concurrency ${company.slice(0, 8)} Brand`])).rows[0].id as string;
      people = (
        await admin.query(
          `INSERT INTO contacts.contacts (tenant_id, display_name, email, country, brand_ids, source)
           SELECT $1::uuid, 'Racer ' || g, 'racer' || g || '-' || $2 || '@example.invalid', 'IN', ARRAY[$3::uuid], 'import' FROM generate_series(1, 24) g ORDER BY g RETURNING id`,
          [company, company.slice(0, 8), brand],
        )
      ).rows.map((row) => row.id as string);
      await admin.query(`INSERT INTO channels.company_settings (tenant_id, send_rules) VALUES ($1, $2) ON CONFLICT (tenant_id) DO UPDATE SET send_rules = EXCLUDED.send_rules`, [company, JSON.stringify(RULES)]);
    });
  }, 60_000);

  afterAll(async () => {
    await app?.close();
  });

  it('48 overlapping batches at once on five channels: nobody goes over the cap, and every free place is used', async () => {
    const random = seeded(2026);
    const asked = new Map<string, number>();
    const batches = Array.from({ length: 48 }, (_, batch) => {
      // 8 people a batch, in any order (the Governor locks them in a fixed order: no deadlock).
      const chosen = [...new Set(Array.from({ length: 8 }, () => people[Math.floor(random() * people.length)]!))];
      for (const id of chosen) asked.set(id, (asked.get(id) ?? 0) + 1);
      return { channel: CHANNELS[batch % CHANNELS.length]!, items: chosen.map((contactId, index) => ({ contactId, ref: `cap:${batch}:${index}`, timeZone: 'Asia/Kolkata' })) };
    });
    const answers = await Promise.all(batches.map((batch) => governor().admit(company, batch.channel, batch.channel === 'whatsapp' ? 'marketing' : 'promotional', batch.items, at)));

    const counted = await allowedPer(`SELECT contact_id, count(*)::int AS n FROM channels.governor_ledger WHERE tenant_id = $1 AND decision = 'allow' AND marketing GROUP BY contact_id`);
    expect(Math.max(...counted.map((row) => row.n))).toBeLessThanOrEqual(RULES.perDay!);
    // Everyone asked for got min(asked, cap) places: no place was lost to a race either.
    for (const [id, times] of asked) expect(counted.find((row) => row.contact_id === id)?.n ?? 0).toBe(Math.min(times, RULES.perDay!));
    const allowed = answers.flat().filter((verdict) => verdict.decision === 'allow').length;
    expect(allowed).toBe(counted.reduce((sum, row) => sum + row.n, 0));
    expect(answers.flat().filter((verdict) => verdict.decision === 'block').every((verdict) => verdict.code === 'governor_cap_day')).toBe(true);
  });

  it('the same message key on every channel at once goes once per person; the same reference asked again is one admission', async () => {
    await asAdmin((admin) => admin.query(`UPDATE channels.company_settings SET send_rules = $2 WHERE tenant_id = $1`, [company, JSON.stringify({ ...RULES, enabled: false })]));
    const group = people.slice(0, 12);
    const answers = await Promise.all(
      Array.from({ length: 10 }, (_, batch) =>
        governor().admit(company, CHANNELS[batch % CHANNELS.length]!, 'transactional', group.map((contactId, index) => ({ contactId, ref: `dup:${batch}:${index}`, timeZone: 'Asia/Kolkata', dedupKey: 'load-order-7' })), at),
      ),
    );
    expect(answers.flat().filter((verdict) => verdict.decision === 'allow')).toHaveLength(group.length);
    expect(answers.flat().filter((verdict) => verdict.code === 'governor_duplicate')).toHaveLength(group.length * 9);
    const twice = await allowedPer(`SELECT contact_id, count(*)::int AS n FROM channels.governor_ledger WHERE tenant_id = $1 AND decision = 'allow' AND dedup_key = 'load-order-7' GROUP BY contact_id HAVING count(*) > 1`);
    expect(twice).toEqual([]);

    // One reference asked six times at once (a retried job): allowed each time, counted once.
    const same = await Promise.all(Array.from({ length: 6 }, () => governor().admit(company, 'email', 'transactional', [{ contactId: people[20]!, ref: 'retry:1', timeZone: 'Asia/Kolkata' }], at)));
    expect(same.map((answer) => answer[0]!.decision)).toEqual(Array(6).fill('allow'));
    const rows = await allowedPer(`SELECT contact_id, count(*)::int AS n FROM channels.governor_ledger WHERE tenant_id = $1 AND ref = 'retry:1' GROUP BY contact_id`);
    expect(rows.map((row) => row.n)).toEqual([1]);
  });
});
