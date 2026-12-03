// M10-01, M10-05 (`pnpm db:seed`): a saved dashboard shared with Lotus Retail ("Weekly overview",
// by Priya), and one earlier Analyst weekly report per company in the Inbox and under Analytics →
// Weekly report: Lotus Retail's in English, Desert Bloom's in Arabic (its report language is set to
// Arabic). Only aggregated, made-up figures; the report's period is counted back from today.
// Fixed ids; seeding again adds nothing.
import type pg from 'pg';

type Person = { id: string; name: string };
export const SEED_REPORTS = {
  lotusDashboard: 'da5b0000-0000-4000-8000-000000000001',
  lotusReport: 'da5b0000-0000-4000-8000-000000000011',
  lotusRequest: 'da5b0000-0000-4000-8000-000000000021',
  desertReport: 'da5b0000-0000-4000-8000-000000000012',
  desertRequest: 'da5b0000-0000-4000-8000-000000000022',
};

const LOTUS_TEXTS = {
  summary: 'Leads rose this week, mostly from the Diwali Meta ads. Cost per lead fell, and two deals were won.',
  changes: ['Leads: 9 this week, 6 the week before.', 'Sales-ready leads (SQL): 3 this week, 2 the week before.', 'Won deals: 2 this week, 1 the week before.'],
  best: ['Best: Diwali offer (most leads and revenue)', 'Best: meta_ad (the source with the most sales-ready leads)'],
  worst: ['Needs attention: Republic Day sale (spend with no new leads)'],
  anomalies: ['The campaign Republic Day sale spent INR 8,000.00 but brought no leads.'],
  actions: [
    { title: 'Move budget to the Diwali offer', why: 'It brought the most leads for its spend this week.', link: 'campaigns' },
    { title: 'Check the Republic Day sale campaign', why: 'It spent money with no new leads.', link: 'analytics' },
    { title: 'Follow up the open sales-ready leads', why: 'Leads that are followed up quickly are won more often.', link: 'leads' },
  ],
  reasons: ["Based only on this week's totals per campaign and source, compared with the week before.", 'No personal data was used.'],
};
const DESERT_TEXTS = {
  summary: 'ارتفع عدد العملاء المحتملين هذا الأسبوع بفضل إعلانات رمضان على إنستغرام، وتم كسب صفقة واحدة.',
  changes: ['العملاء المحتملون: 4 هذا الأسبوع، و2 في الأسبوع السابق.', 'الصفقات المربوحة: 1 هذا الأسبوع، و0 في الأسبوع السابق.'],
  best: ['الأفضل: حملة رمضان في المعرض'],
  worst: ['يحتاج إلى متابعة: نماذج بحث جوجل (عملاء أقل من المتوقع)'],
  anomalies: ['لا شيء غير عادي هذا الأسبوع.'],
  actions: [
    { title: 'انقل الميزانية إلى أفضل حملة', why: 'جلبت أكبر عدد من العملاء المحتملين مقابل إنفاقها هذا الأسبوع.', link: 'campaigns' },
    { title: 'راجع نموذج البحث', why: 'جلب عملاء أقل من الأسبوع السابق.', link: 'analytics' },
    { title: 'تابع العملاء الجاهزين للمبيعات', why: 'العملاء الذين تتم متابعتهم بسرعة يُكسبون أكثر.', link: 'leads' },
  ],
  reasons: ['مبني فقط على إجماليات هذا الأسبوع لكل حملة ومصدر مقارنة بالأسبوع السابق.', 'لم تُستخدم أي بيانات شخصية.'],
};

export async function seedReportSamples(client: pg.Client, country: 'IN' | 'AE', owner: Person): Promise<void> {
  if (!(await client.query(`SELECT to_regclass('analytics.weekly_reports') AS found`)).rows[0].found) return;
  const lotus = country === 'IN';
  if (lotus) {
    await client.query(
      `INSERT INTO analytics.dashboards (id, owner_id, owner_name, name, widgets, shared, sample, updated_by_name)
       VALUES ($1, $2, $3, 'Weekly overview', $4, true, true, $3) ON CONFLICT (id) DO NOTHING`,
      [
        SEED_REPORTS.lotusDashboard,
        owner.id,
        owner.name,
        JSON.stringify([
          { id: 'w1', type: 'figures', size: 'wide' },
          { id: 'w2', type: 'money', size: 'wide' },
          { id: 'w3', type: 'top_campaigns', size: 'small' },
          { id: 'w4', type: 'funnel', size: 'small' },
          { id: 'w5', type: 'spend_revenue', size: 'wide' },
          { id: 'w6', type: 'attribution', size: 'small' },
          { id: 'w7', type: 'reach', size: 'small' },
        ]),
      ],
    );
  } else {
    await client.query(`INSERT INTO analytics.report_settings (enabled, weekday, hour, language, updated_by_name) VALUES (true, 1, 8, 'ar', $1) ON CONFLICT (tenant_id) DO NOTHING`, [owner.name]);
  }
  const reportId = lotus ? SEED_REPORTS.lotusReport : SEED_REPORTS.desertReport;
  const requestId = lotus ? SEED_REPORTS.lotusRequest : SEED_REPORTS.desertRequest;
  const language = lotus ? 'en' : 'ar';
  const texts = lotus ? LOTUS_TEXTS : DESERT_TEXTS;
  // Last week: the 7 days before the latest Monday, counted in the company's time zone.
  const period = (
    await client.query<{ from: string; to: string }>(
      `SELECT (d - 7)::text AS from, (d - 1)::text AS to FROM (SELECT (date_trunc('week', (now() AT TIME ZONE time_zone)::date))::date AS d FROM tenant.companies WHERE id = app.current_tenant_id()) w`,
    )
  ).rows[0]!;
  const inserted = await client.query(
    `INSERT INTO analytics.weekly_reports (id, period_from, period_to, trigger, status, language, on_behalf_of, on_behalf_of_name, figures, texts, confidence, inbox_request_id, emailed, sample)
     VALUES ($1, $2, $3, 'schedule', 'ready', $4, $5, $6, $7, $8, 0.78, $9, 0, true) ON CONFLICT DO NOTHING`,
    [reportId, period.from, period.to, language, owner.id, owner.name, JSON.stringify({ period: { from: period.from, to: period.to }, sample: true }), JSON.stringify({ [language]: texts }), requestId],
  );
  if (!inserted.rowCount) return;
  const clip = (text: string) => (text.length > 200 ? `${text.slice(0, 197)}…` : text);
  const all = (text: string) => ({ en: clip(text), ar: clip(text), hi: clip(text) });
  const reasons = [{ code: 'analyst_summary', params: all(texts.summary) }, ...texts.actions.map((action) => ({ code: 'analyst_action', params: all(action.title) })), { code: 'analyst_open_report' }];
  const title = lotus ? `Weekly report ${period.from} – ${period.to}` : `التقرير الأسبوعي ${period.from} – ${period.to}`;
  await client.query(
    `INSERT INTO inbox.requests (id, type, title, record_type, record_id, record_label, requester_type, requester_id, requester_name, agent_name, confidence, after, reasons, risk, sample)
     VALUES ($1, 'analytics.weekly-report', $2, 'analyst_report', $3, $4, 'agent', $5, $6, 'Analyst agent', '0.78', $7, $8, 'low', true) ON CONFLICT (id) DO NOTHING`,
    [requestId, title, reportId, `${period.from} – ${period.to}`, owner.id, owner.name, JSON.stringify({ from: period.from, to: period.to }), JSON.stringify(reasons)],
  );
  await client.query(`INSERT INTO inbox.request_history (request_id, event, actor_type, actor_id, actor_name, agent_name) VALUES ($1, 'raised', 'agent', $2, $3, 'Analyst agent')`, [requestId, owner.id, owner.name]);
}
