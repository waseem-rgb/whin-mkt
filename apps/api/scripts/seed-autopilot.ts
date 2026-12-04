// M17-01, M17-02, M17-03 (`pnpm db:seed`): autopilot sample data.
// - Lotus Retail (India, English): the company stays in Guided mode; the Owner's own mode is
//   Autopilot, so Home shows the agents' proposals to them. This week's agent plan (Strategist
//   agent, on behalf of the Owner) with four proposals waiting in the Inbox — a "customers at risk
//   of leaving" segment, a year-end campaign draft, calling back unhappy survey customers and
//   using send-time optimisation — and last week's plan with its outcome report (two approved, one
//   skipped). Send-time control group 10%.
// - Desert Bloom (UAE, Arabic first): the company default is Autopilot (a one-person team); this
//   week's plan in Arabic with three proposals; its customers who bought get profiling consent so
//   they are scored.
// Scores themselves are worked out by the API's worker soon after it starts (first model per
// company: the starter model until there are enough outcomes). Seeding again adds nothing.
import type pg from 'pg';
import { catalogue, type PlanFacts, shiftDate, weekOfDate } from '../src/modules/autopilot/autopilot-rules.ts';

const fixed = (c: 'a' | 'b', n: number) => `17a10000-0000-4000-8000-${c === 'a' ? '1' : '2'}${String(n).padStart(11, '0')}`;
export const SEED_AUTOPILOT = { lotusPlan: fixed('a', 1), lotusLastPlan: fixed('a', 2), desertPlan: fixed('b', 1) };

type Lang = 'en' | 'ar';
const TITLES: Record<string, Record<Lang, string>> = {
  churn_segment: { en: 'Group the customers at risk of leaving', ar: 'تجميع العملاء المعرّضين للمغادرة' },
  season_campaign: { en: 'Prepare the year-end sale campaign', ar: 'تحضير حملة نهاية العام' },
  detractor_calls: { en: 'Call back unhappy customers this week', ar: 'الاتصال بالعملاء غير الراضين هذا الأسبوع' },
  use_send_time: { en: 'Send emails at each person’s best time', ar: 'إرسال الرسائل في أفضل وقت لكل شخص' },
  newsletter: { en: 'Keep in touch with this week’s newsletter', ar: 'البقاء على تواصل عبر نشرة هذا الأسبوع' },
  inactive_segment: { en: 'Group customers who stopped buying', ar: 'تجميع العملاء الذين توقفوا عن الشراء' },
};
const SUMMARY: Record<Lang, string> = {
  en: 'This week I prepared 4 proposals from your scores, the coming year-end season and survey answers. Nothing is sent or spent until you approve, and campaigns stay drafts.',
  ar: 'أعددت هذا الأسبوع 3 مقترحات من الدرجات وموسم نهاية العام. لا يُرسل أو يُنفق شيء قبل موافقتك، وتبقى الحملات مسودات.',
};

export async function seedAutopilotSamples(client: pg.Client, country: 'IN' | 'AE', owner: { id: string; name: string }): Promise<void> {
  const { rows: tables } = await client.query(`SELECT to_regclass('autopilot.plans') AS found`);
  if (!tables[0].found) return;
  const tenantId = (await client.query<{ id: string }>(`SELECT current_setting('app.tenant_id') AS id`)).rows[0]!.id;
  // Any plan already there (sample or real): add nothing.
  if ((await client.query('SELECT 1 FROM autopilot.plans WHERE tenant_id = $1', [tenantId])).rowCount) return;
  const india = country === 'IN';
  const language: Lang = india ? 'en' : 'ar';
  const company = (await client.query<{ time_zone: string }>(`SELECT time_zone FROM tenant.companies WHERE id = $1`, [tenantId])).rows[0]!;
  const now = (await client.query<{ now: Date }>('SELECT now() AS now')).rows[0]!.now;
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: company.time_zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  const week = weekOfDate(today);

  await client.query(
    `INSERT INTO autopilot.settings (tenant_id, default_mode, sto_control_percent, updated_by) VALUES ($1, $2, 10, $3) ON CONFLICT (tenant_id) DO NOTHING`,
    [tenantId, india ? 'guided' : 'autopilot', owner.id],
  );
  if (india) await client.query(`INSERT INTO autopilot.user_modes (tenant_id, user_id, mode) VALUES ($1, $2, 'autopilot') ON CONFLICT DO NOTHING`, [tenantId, owner.id]);
  // Desert Bloom: its customers who bought give profiling consent (so they are scored).
  if (!india) {
    await client.query(
      `INSERT INTO contacts.consent_records (contact_id, purpose, status, source, occurred_at, sample)
       SELECT DISTINCT e.contact_id, 'profiling', 'given', 'manual', now() - interval '60 days', true FROM contacts.events e JOIN contacts.contacts c ON c.id = e.contact_id
        WHERE c.tenant_id = $1 AND c.sample AND e.type = 'purchase'
          AND NOT EXISTS (SELECT 1 FROM contacts.consent_records r WHERE r.contact_id = e.contact_id AND r.purpose = 'profiling')`,
      [tenantId],
    );
  }

  const facts: PlanFacts = {
    contacts: 0,
    emailMarketable: 0,
    churnHigh: india ? 6 : 3,
    conversionHigh: 0,
    churnSegment: null,
    conversionSegment: null,
    inactiveCustomers: 0,
    detractors30: india ? 3 : 0,
    sendsWithoutSto30: india ? 2 : 0,
    upcoming: [{ id: 'year-end', name: india ? 'Year-end sale' : 'تخفيضات نهاية العام', start: shiftDate(today, 18), days: 18 }],
    today,
  };
  const candidates = catalogue(facts);
  const pickOrder = india ? ['churn_segment', 'season_campaign', 'detractor_calls', 'use_send_time'] : ['churn_segment', 'season_campaign', 'newsletter'];
  const confidence: Record<string, string> = { churn_segment: '0.86', season_campaign: '0.78', detractor_calls: '0.90', use_send_time: '0.70', newsletter: '0.60' };

  const plan = async (id: string, start: string, end: string, outcome: Record<string, unknown> | null) => {
    await client.query(
      `INSERT INTO autopilot.plans (id, tenant_id, week_start, week_end, trigger, status, summary, facts, confidence, on_behalf_of, on_behalf_of_name, outcome, outcome_at, sample, created_at)
       VALUES ($1, $2, $3, $4, 'schedule', 'ready', $5, $6, 0.75, $7, $8, $9, $10, true, $11)`,
      [id, tenantId, start, end, JSON.stringify({ [language]: SUMMARY[language] }), JSON.stringify(facts), owner.id, owner.name, outcome ? JSON.stringify(outcome) : null, outcome ? now : null, new Date(`${start}T03:00:00Z`)],
    );
  };
  const proposal = async (planId: string, seq: number, action: string, status: 'proposed' | 'approved' | 'skipped', raise: boolean) => {
    const candidate = candidates.find((one) => one.action === action) ?? candidates[0]!;
    const id = `${planId.slice(0, 24)}3${planId[24]}${planId.slice(-2)}${String(seq).padStart(8, '0')}`;
    const title = TITLES[action]?.[language] ?? candidate.title;
    const reasons = [...candidate.reasons, ...(candidate.kind === 'campaign' ? [{ code: 'autopilot_drafts_only', params: {} }] : [])];
    const detail: Record<string, unknown> = { ...candidate.detail, why: '' };
    let requestId: string | null = null;
    if (raise) {
      requestId = `${planId.slice(0, 24)}4${planId[24]}${planId.slice(-2)}${String(seq).padStart(8, '0')}`;
      const after: Record<string, unknown> = { kind: candidate.kind };
      for (const key of ['name', 'objective', 'channels', 'startsOn', 'endsOn', 'message'] as const) if (detail[key]) after[key] = Array.isArray(detail[key]) ? (detail[key] as string[]).join(', ') : detail[key];
      if (detail.segmentName) after.segment = detail.segmentName;
      await client.query(
        `INSERT INTO inbox.requests (id, type, title, record_type, record_id, record_label, requester_type, requester_id, requester_name, agent_name, confidence, after, reasons, risk, sample)
         VALUES ($1, 'autopilot.proposal', $2, 'autopilot_proposal', $3, $2, 'agent', $4, $5, 'Strategist agent', $6, $7, $8, $9, true) ON CONFLICT (id) DO NOTHING`,
        [requestId, title, id, owner.id, owner.name, confidence[action] ?? '0.60', JSON.stringify(after), JSON.stringify(reasons), candidate.kind === 'campaign' ? 'normal' : 'low'],
      );
      await client.query(`INSERT INTO inbox.request_history (request_id, event, actor_type, actor_id, actor_name, agent_name) VALUES ($1, 'raised', 'agent', $2, $3, 'Strategist agent')`, [requestId, owner.id, owner.name]);
    }
    await client.query(
      `INSERT INTO autopilot.proposals (id, tenant_id, plan_id, seq, kind, action, title, detail, original, reasons, confidence, status, inbox_request_id, decided_by, decided_by_name, decided_at, sample)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8, $9, $10, $11, $12, $13, $14, $15, true)`,
      [id, tenantId, planId, seq, candidate.kind, action, title, JSON.stringify(detail), JSON.stringify(reasons), confidence[action] ?? '0.60', status, requestId, status === 'proposed' ? null : owner.id, status === 'proposed' ? null : owner.name, status === 'proposed' ? null : new Date(now.getTime() - 6 * 86_400_000)],
    );
  };

  if (india) {
    const last = { start: shiftDate(week.start, -7), end: shiftDate(week.end, -7) };
    await plan(SEED_AUTOPILOT.lotusLastPlan, last.start, last.end, {
      counts: { proposed: 3, approved: 2, edited: 0, skipped: 1, undone: 0, open: 0, made: 1 },
      results: [],
      summary: { en: 'Last week you approved 2 proposals and skipped 1; 0 were left open. 1 segment or draft campaign was made from them.' },
      at: now.toISOString(),
    });
    await proposal(SEED_AUTOPILOT.lotusLastPlan, 1, 'newsletter', 'approved', false);
    await proposal(SEED_AUTOPILOT.lotusLastPlan, 2, 'detractor_calls', 'approved', false);
    await proposal(SEED_AUTOPILOT.lotusLastPlan, 3, 'use_send_time', 'skipped', false);
    await plan(SEED_AUTOPILOT.lotusPlan, week.start, week.end, null);
    let seq = 0;
    for (const action of pickOrder) await proposal(SEED_AUTOPILOT.lotusPlan, ++seq, action, 'proposed', true);
  } else {
    await plan(SEED_AUTOPILOT.desertPlan, week.start, week.end, null);
    let seq = 0;
    for (const action of pickOrder) await proposal(SEED_AUTOPILOT.desertPlan, ++seq, action, 'proposed', true);
  }
}
