// M10-05: the fake provider's Analyst agent (no real model). Step 1 asks for the week's figures
// (analytics.weeklyFigures); step 2 writes the weekly report from them, in the person's language:
// what changed, the best and worst campaigns and sources, the anomalies the figures flag, three
// suggested actions (drafts only), reasons and a confidence. Deterministic; it only repeats numbers
// and names the tool gave it.
import type { ProviderRequest } from './providers.js';

type Lang = 'en' | 'ar' | 'hi';
type Signal = { code: string; percent?: string; points?: string; campaign?: string; currency?: string; amount?: string };
type Figures = {
  period?: { from: string; to: string };
  now?: { counts?: Record<string, number> };
  before?: { counts?: Record<string, number> };
  best?: { campaigns?: string[]; sources?: string[] };
  worst?: { campaigns?: string[]; sources?: string[] };
  signals?: Signal[];
};

export const ANALYST_FIGURES_TOOL = 'analytics.weeklyFigures';

const languageOf = (request: ProviderRequest): Lang => (/\(Arabic\)/.test(request.system) ? 'ar' : /\(Hindi\)/.test(request.system) ? 'hi' : 'en');

const WORDS = {
  en: {
    summary: (leads: number, before: number, from: string, to: string) => `From ${from} to ${to} you got ${leads} leads (the week before: ${before}).`,
    leads: (now: number, before: number) => `Leads: ${now} this week, ${before} the week before.`,
    sqls: (now: number, before: number) => `Sales-ready leads (SQL): ${now} this week, ${before} the week before.`,
    won: (now: number, before: number) => `Won from this week's leads: ${now} (from the week before's leads: ${before}).`,
    closed: (now: number, before: number) => `Deals closed this week: ${now} (the week before: ${before}).`,
    best: (name: string) => `Best: ${name}`,
    worst: (name: string) => `Needs attention: ${name}`,
    signal: {
      leads_up: (s: Signal) => `Leads rose by ${s.percent}% against the week before.`,
      leads_down: (s: Signal) => `Leads fell by ${s.percent}% against the week before.`,
      cost_per_lead_up: (s: Signal) => `Cost per lead in ${s.currency} rose by ${s.percent}%.`,
      spend_without_leads: (s: Signal) => `The campaign ${s.campaign} spent ${s.currency} ${s.amount} but brought no leads.`,
      budget_nearly_used: (s: Signal) => `${s.percent}% of the ${s.currency} campaign budget is used.`,
      email_open_rate_down: (s: Signal) => `The email open rate fell by ${s.points} points.`,
      no_activity: () => 'There was no marketing activity this week.',
    } as Record<string, (s: Signal) => string>,
    none: 'Nothing unusual this week.',
    actions: [
      { title: 'Move budget to the best campaign', why: 'It brought the most leads for its spend this week.', link: 'campaigns' },
      { title: 'Check the campaign that needs attention', why: 'It spent money with few or no results.', link: 'analytics' },
      { title: 'Follow up the open sales-ready leads', why: 'Leads that are followed up quickly are won more often.', link: 'leads' },
    ],
    reasons: ['Based only on this week\'s totals per campaign and source, compared with the week before.', 'No personal data was used.'],
  },
  ar: {
    summary: (leads: number, before: number, from: string, to: string) => `من ${from} إلى ${to} حصلت على ${leads} من العملاء المحتملين (الأسبوع السابق: ${before}).`,
    leads: (now: number, before: number) => `العملاء المحتملون: ${now} هذا الأسبوع، و${before} في الأسبوع السابق.`,
    sqls: (now: number, before: number) => `العملاء الجاهزون للمبيعات: ${now} هذا الأسبوع، و${before} في الأسبوع السابق.`,
    won: (now: number, before: number) => `صفقات مربوحة من عملاء هذا الأسبوع: ${now} (من عملاء الأسبوع السابق: ${before}).`,
    closed: (now: number, before: number) => `صفقات أُغلقت هذا الأسبوع: ${now} (الأسبوع السابق: ${before}).`,
    best: (name: string) => `الأفضل: ${name}`,
    worst: (name: string) => `يحتاج إلى متابعة: ${name}`,
    signal: {
      leads_up: (s: Signal) => `ارتفع عدد العملاء المحتملين بنسبة ${s.percent}% مقارنة بالأسبوع السابق.`,
      leads_down: (s: Signal) => `انخفض عدد العملاء المحتملين بنسبة ${s.percent}% مقارنة بالأسبوع السابق.`,
      cost_per_lead_up: (s: Signal) => `ارتفعت تكلفة العميل المحتمل بعملة ${s.currency} بنسبة ${s.percent}%.`,
      spend_without_leads: (s: Signal) => `أنفقت الحملة ${s.campaign} مبلغ ${s.currency} ${s.amount} دون أي عملاء محتملين.`,
      budget_nearly_used: (s: Signal) => `استُخدم ${s.percent}% من ميزانية الحملات بعملة ${s.currency}.`,
      email_open_rate_down: (s: Signal) => `انخفض معدل فتح البريد بمقدار ${s.points} نقطة.`,
      no_activity: () => 'لم يكن هناك نشاط تسويقي هذا الأسبوع.',
    } as Record<string, (s: Signal) => string>,
    none: 'لا شيء غير عادي هذا الأسبوع.',
    actions: [
      { title: 'انقل الميزانية إلى أفضل حملة', why: 'جلبت أكبر عدد من العملاء المحتملين مقابل إنفاقها هذا الأسبوع.', link: 'campaigns' },
      { title: 'راجع الحملة التي تحتاج إلى متابعة', why: 'أنفقت المال بنتائج قليلة أو دون نتائج.', link: 'analytics' },
      { title: 'تابع العملاء الجاهزين للمبيعات', why: 'العملاء الذين تتم متابعتهم بسرعة يُكسبون أكثر.', link: 'leads' },
    ],
    reasons: ['مبني فقط على إجماليات هذا الأسبوع لكل حملة ومصدر مقارنة بالأسبوع السابق.', 'لم تُستخدم أي بيانات شخصية.'],
  },
  hi: {
    summary: (leads: number, before: number, from: string, to: string) => `${from} से ${to} तक आपको ${leads} लीड मिलीं (पिछले हफ़्ते: ${before})।`,
    leads: (now: number, before: number) => `लीड: इस हफ़्ते ${now}, पिछले हफ़्ते ${before}।`,
    sqls: (now: number, before: number) => `बिक्री के लिए तैयार लीड: इस हफ़्ते ${now}, पिछले हफ़्ते ${before}।`,
    won: (now: number, before: number) => `इस हफ़्ते की लीड में से जीती गई डील: ${now} (पिछले हफ़्ते की लीड में से: ${before})।`,
    closed: (now: number, before: number) => `इस हफ़्ते बंद हुई डील: ${now} (पिछले हफ़्ते: ${before})।`,
    best: (name: string) => `सबसे अच्छा: ${name}`,
    worst: (name: string) => `ध्यान देना है: ${name}`,
    signal: {
      leads_up: (s: Signal) => `पिछले हफ़्ते की तुलना में लीड ${s.percent}% बढ़ीं।`,
      leads_down: (s: Signal) => `पिछले हफ़्ते की तुलना में लीड ${s.percent}% घटीं।`,
      cost_per_lead_up: (s: Signal) => `${s.currency} में प्रति लीड लागत ${s.percent}% बढ़ी।`,
      spend_without_leads: (s: Signal) => `अभियान ${s.campaign} पर ${s.currency} ${s.amount} ख़र्च हुए पर कोई लीड नहीं आई।`,
      budget_nearly_used: (s: Signal) => `${s.currency} अभियान बजट का ${s.percent}% इस्तेमाल हो चुका है।`,
      email_open_rate_down: (s: Signal) => `ईमेल खुलने की दर ${s.points} अंक घटी।`,
      no_activity: () => 'इस हफ़्ते कोई मार्केटिंग गतिविधि नहीं हुई।',
    } as Record<string, (s: Signal) => string>,
    none: 'इस हफ़्ते कुछ भी असामान्य नहीं।',
    actions: [
      { title: 'सबसे अच्छे अभियान को बजट दें', why: 'इस हफ़्ते इसने अपने ख़र्च पर सबसे ज़्यादा लीड दीं।', link: 'campaigns' },
      { title: 'जिस अभियान पर ध्यान देना है उसे जाँचें', why: 'इसने ख़र्च किया पर नतीजे कम या नहीं मिले।', link: 'analytics' },
      { title: 'बिक्री के लिए तैयार लीड से संपर्क करें', why: 'जल्दी संपर्क की गई लीड ज़्यादा जीती जाती हैं।', link: 'leads' },
    ],
    reasons: ['सिर्फ़ इस हफ़्ते के अभियान और स्रोत के कुल आँकड़ों पर आधारित, पिछले हफ़्ते से तुलना करके।', 'कोई निजी डेटा इस्तेमाल नहीं हुआ।'],
  },
} as const;

function figuresFrom(request: ProviderRequest): Figures | null {
  for (const message of [...request.messages].reverse()) {
    if (!message.content.startsWith(`Result of ${ANALYST_FIGURES_TOOL}`)) continue;
    const body = /<data[^>]*>\n([\s\S]*)\n<\/data>/.exec(message.content)?.[1];
    if (!body) return null;
    try {
      return JSON.parse(body.replace(/&lt;/g, '<')) as Figures;
    } catch {
      return null;
    }
  }
  return null;
}

/** One step of the fake Analyst agent's weekly report run. */
export function fakeAnalystStep(request: ProviderRequest, step: number): Record<string, unknown> {
  const figures = figuresFrom(request);
  if (!figures) {
    if (step >= 3) return { action: 'final', answer: { summary: '' } };
    return { action: 'tool', tool: ANALYST_FIGURES_TOOL, input: {} };
  }
  const words = WORDS[languageOf(request)];
  const now = figures.now?.counts ?? {};
  const before = figures.before?.counts ?? {};
  const n = (value: unknown) => (typeof value === 'number' ? value : 0);
  const anomalies = (figures.signals ?? []).map((signal) => words.signal[signal.code]?.(signal)).filter((text): text is string => Boolean(text));
  const best = [...(figures.best?.campaigns ?? []), ...(figures.best?.sources ?? [])].slice(0, 3).map(words.best);
  const worst = [...(figures.worst?.campaigns ?? []), ...(figures.worst?.sources ?? [])].slice(0, 3).map(words.worst);
  return {
    action: 'final',
    answer: {
      summary: words.summary(n(now.leads), n(before.leads), figures.period?.from ?? '', figures.period?.to ?? ''),
      changes: [words.leads(n(now.leads), n(before.leads)), words.sqls(n(now.sqls), n(before.sqls)), words.won(n(now.won), n(before.won)), words.closed(n(now.closedWon), n(before.closedWon))],
      best,
      worst,
      anomalies: anomalies.length ? anomalies : [words.none],
      actions: words.actions,
      confidence: anomalies.length ? 0.74 : 0.82,
      reasons: words.reasons,
    },
  };
}
