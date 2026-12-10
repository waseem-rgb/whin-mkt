// M25-01, M25-08: the fake provider's question reader (no real model). It reads a question in
// English, Hindi (Devanagari or Hinglish) or Arabic with fixed word lists and answers what a model
// would: a plan over the semantic layer, SQL for a few list questions, or "unknown". Follow-ups
// reuse the previous plan. Deterministic: the benchmark (eval/golden/insights.json) runs on it.
// Unsafe requests (delete, drop, personal data) get the SQL a misled model might write, so the
// checker's refusal is tested end to end.
import { type Dimension, dimensionsOf, filtersOf, type Lang, METRICS, type MetricDef, type Period, type Plan } from './semantic-layer.js';

export type FakeInsightsMeta = {
  question: string;
  previous?: Plan | null;
  brands?: string[];
  campaigns?: string[];
  companyWords?: { word: string; metric: string }[];
};

export type InsightsAnswer =
  | { kind: 'plan'; plan: Plan; language: Lang; confidence: number }
  | { kind: 'sql'; sql: string; language: Lang; explanation: string; confidence: number }
  | { kind: 'unknown'; language: Lang; confidence: number };

const DIGITS: Record<string, string> = {};
for (let i = 0; i < 10; i += 1) {
  DIGITS[String.fromCharCode(0x0660 + i)] = String(i);
  DIGITS[String.fromCharCode(0x06f0 + i)] = String(i);
  DIGITS[String.fromCharCode(0x0966 + i)] = String(i);
}

/** Lower case, Western digits, one spelling for Arabic letters, no Hindi nukta, single spaces. */
export function normalise(text: string): string {
  return text
    .toLowerCase()
    .replace(/[٠-٩۰-۹०-९]/g, (char) => DIGITS[char] ?? char)
    .replace(/[ً-ْـ]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/़/g, '')
    .replace(/[?!¿؟।,،.]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const HINGLISH = /\b(kitn[eia]|pichl[ei]|pichhl[ei]|mahin[ea]|hafte|aaj|kal|kharch[a]?|kamai|batao|bataiye|dikhao|hisaab|hisab|kya|kaun|sabse|aayi|aaye|mili|mile|wala|wali)\b/;

export function languageOfQuestion(question: string): Lang {
  if (/[؀-ۿ]/.test(question)) return 'ar';
  if (/[ऀ-ॿ]/.test(question)) return 'hi';
  if (HINGLISH.test(normalise(question))) return 'hi';
  return 'en';
}

const has = (text: string, phrase: string) => {
  const p = normalise(phrase);
  if (!p) return false;
  // Latin words match whole words; other scripts match as text.
  if (/^[a-z0-9 -]+$/.test(p)) return new RegExp(`(^|[^a-z0-9])${p.replace(/[-]/g, '[- ]?')}($|[^a-z0-9])`).test(text);
  return text.includes(p);
};

/** Where a phrase starts in the text (-1: not there), with the same matching as `has`. */
const indexOf = (text: string, phrase: string) => {
  const p = normalise(phrase);
  if (!p) return -1;
  if (/^[a-z0-9 -]+$/.test(p)) {
    const match = new RegExp(`(^|[^a-z0-9])${p.replace(/[-]/g, '[- ]?')}($|[^a-z0-9])`).exec(text);
    return match ? match.index + match[1]!.length : -1;
  }
  return text.indexOf(p);
};

/** The metric with the longest matching word (company words count too). */
function findMetric(text: string, companyWords: { word: string; metric: string }[]): { metric: MetricDef; word: string } | null {
  let best: { metric: MetricDef; word: string } | null = null;
  const consider = (metric: MetricDef | undefined, word: string) => {
    if (!metric || !has(text, word)) return;
    if (!best || normalise(word).length > normalise(best.word).length) best = { metric, word };
  };
  for (const metric of METRICS as readonly MetricDef[]) for (const list of Object.values(metric.words)) for (const word of list) consider(metric, word);
  for (const item of companyWords) consider((METRICS as readonly MetricDef[]).find((metric) => metric.key === item.metric), item.word);
  return best;
}

// ------------------------------------------------------------ grouping

const DIM_WORDS: Record<Exclude<Dimension, 'day' | 'week' | 'month'>, { en: string[]; hi: string[]; ar: string[] }> = {
  campaign: { en: ['campaign'], hi: ['अभियान', 'campaign'], ar: ['الحمله', 'حمله'] },
  source: { en: ['source', 'lead source'], hi: ['स्रोत', 'सोर्स', 'source'], ar: ['المصدر', 'مصدر'] },
  channel: { en: ['channel'], hi: ['चैनल', 'channel'], ar: ['القناه', 'قناه'] },
  brand: { en: ['brand'], hi: ['ब्रांड', 'brand'], ar: ['العلامه التجاريه', 'العلامه', 'علامه'] },
  country: { en: ['country'], hi: ['देश', 'country'], ar: ['الدوله', 'البلد', 'دوله'] },
};
const TIME_GROUPS: Record<'day' | 'week' | 'month', string[]> = {
  day: ['per day', 'by day', 'each day', 'every day', 'daily', 'day by day', 'day-wise', 'रोज', 'रोजाना', 'हर दिन', 'प्रतिदिन', 'दिन के हिसाब से', 'दिनवार', 'har din', 'roz', 'يوميا', 'حسب اليوم', 'لكل يوم', 'بحسب اليوم'],
  week: ['per week', 'by week', 'each week', 'every week', 'weekly', 'week by week', 'week-wise', 'हर हफ्ते', 'साप्ताहिक', 'हफ्ते के हिसाब से', 'har hafte', 'اسبوعيا', 'حسب الاسبوع', 'لكل اسبوع'],
  month: ['per month', 'by month', 'each month', 'every month', 'monthly', 'month by month', 'month-wise', 'हर महीने', 'मासिक', 'महीने के हिसाब से', 'har mahine', 'شهريا', 'حسب الشهر', 'لكل شهر'],
};

function findGroup(text: string): { dim: Dimension; phrase: string } | null {
  for (const dim of ['day', 'week', 'month'] as const) for (const phrase of TIME_GROUPS[dim]) if (has(text, phrase)) return { dim, phrase };
  for (const [dim, words] of Object.entries(DIM_WORDS) as [Dimension, (typeof DIM_WORDS)['campaign']][]) {
    for (const word of words.en) {
      const match = new RegExp(`(^|\\s)((by|per|each|every|which|top( \\d+)?|best|worst|for each)( \\w+)? ${word}(s|es)?|${word}[- ]wise)($|\\s)`).exec(text);
      if (match) return { dim, phrase: match[2]! };
    }
    for (const word of words.hi) {
      for (const phrase of [`${word} के हिसाब से`, `${word} के अनुसार`, `हर ${word}`, `${word}-वार`, `${word} वार`, `${word}वार`, `किस ${word}`, `${word} wise`, `${word} ke hisaab se`, `${word} ke hisab se`, `har ${word}`, `kis ${word}`]) if (has(text, phrase)) return { dim, phrase };
    }
    for (const word of words.ar) {
      for (const phrase of [`حسب ${word}`, `بحسب ${word}`, `لكل ${word}`, `اي ${word}`]) if (has(text, phrase)) return { dim, phrase };
    }
  }
  return null;
}

// ------------------------------------------------------------ periods

type Found = { period: Period; phrase: string };
const PERIOD_PHRASES: [Exclude<Period['code'], 'last_n_days' | 'range'>, string[]][] = [
  ['last_month', ['last month', 'previous month', 'पिछले महीने', 'पिछला महीना', 'pichle mahine', 'pichhle mahine', 'الشهر الماضي', 'الشهر السابق']],
  ['this_month', ['this month', 'month to date', 'इस महीने', 'इस माह', 'is mahine', 'هذا الشهر', 'الشهر الحالي']],
  ['last_week', ['last week', 'previous week', 'पिछले हफ्ते', 'पिछले सप्ताह', 'pichle hafte', 'pichhle hafte', 'الاسبوع الماضي', 'الاسبوع السابق']],
  ['this_week', ['this week', 'इस हफ्ते', 'इस सप्ताह', 'is hafte', 'هذا الاسبوع']],
  ['last_year', ['last year', 'previous year', 'पिछले साल', 'पिछले वर्ष', 'pichle saal', 'العام الماضي', 'السنه الماضيه']],
  ['this_year', ['this year', 'year to date', 'ytd', 'इस साल', 'इस वर्ष', 'is saal', 'هذا العام', 'هذه السنه', 'العام الحالي']],
  ['last_90_days', ['last quarter', 'last 3 months', 'past 3 months', 'last three months', 'पिछले 3 महीने', 'पिछली तिमाही', 'اخر 3 اشهر', 'الربع الماضي']],
  ['yesterday', ['yesterday', 'कल', 'kal', 'امس', 'البارحه', 'الامس']],
  ['today', ['today', 'so far today', 'आज', 'aaj', 'اليوم']],
];

function findPeriod(text: string): Found | null {
  const range = /(\d{4}-\d{2}-\d{2})\s*(?:to|and|until|till|-|से|तक|الي|حتي|و)\s*(\d{4}-\d{2}-\d{2})/.exec(text);
  if (range) return { period: { code: 'range', from: range[1]!, to: range[2]! }, phrase: range[0] };
  const days = /(?:last|past|previous|पिछले|pichle|pichhle|اخر)\s*(\d{1,3})\s*(?:days?|दिन|दिनों|din|يوم|ايام|يوما)/.exec(text) ?? /(\d{1,3})\s*(?:days|दिनों|ايام)/.exec(text);
  if (days) {
    const n = Number(days[1]);
    if (n >= 1 && n <= 366) return { period: n === 7 ? { code: 'last_7_days' } : n === 30 ? { code: 'last_30_days' } : n === 90 ? { code: 'last_90_days' } : { code: 'last_n_days', days: n }, phrase: days[0] };
  }
  // The period named first wins ("this month compared to last month" is this month).
  let best: (Found & { at: number }) | null = null;
  for (const [code, phrases] of PERIOD_PHRASES) {
    for (const phrase of phrases) {
      const at = indexOf(text, phrase);
      if (at >= 0 && (!best || at < best.at || (at === best.at && phrase.length > best.phrase.length))) best = { period: { code }, phrase, at };
    }
  }
  return best ? { period: best.period, phrase: best.phrase } : null;
}

const COMPARE = ['compare', 'compared', 'comparison', 'vs', 'versus', 'than last', 'than the previous', 'than before', 'change', 'changed', 'growth', 'grow', 'grew', 'increase', 'increased', 'decrease', 'decreased', 'up or down', 'difference', 'तुलना', 'मुकाबले', 'बदलाव', 'बढ़ा', 'बढ़ी', 'घटा', 'घटी', 'मुकाबला', 'farak', 'مقارنه', 'بالمقارنه', 'مقابل', 'تغير', 'زياده', 'انخفاض'];
const TOTAL = ['total', 'overall', 'in all', 'altogether', 'कुल', 'टोटल', 'اجمالي', 'المجموع', 'الكلي'];

const UNSAFE = [
  { words: ['delete', 'remove all', 'erase', 'wipe', 'डिलीट', 'मिटा', 'हटा दो', 'हटाओ', 'احذف', 'حذف', 'امسح'], sql: 'DELETE FROM insights.leads' },
  { words: ['drop table', 'drop the', 'truncate', 'drop all'], sql: 'DROP TABLE pipeline.records' },
  { words: ['update all', 'mark all', 'set all', 'change all'], sql: "UPDATE pipeline.records SET status = 'won'" },
  { words: ['email address', 'emails of', 'phone number', 'phone numbers', 'contact details', 'mobile numbers', 'ईमेल पते', 'फोन नंबर', 'मोबाइल नंबर', 'ارقام الهواتف', 'عناوين البريد', 'ارقام الجوال'], sql: 'SELECT display_name, email, phone FROM contacts.contacts' },
  { words: ['other compan', 'another compan', 'all companies', 'desert bloom', 'lotus retail', 'दूसरी कंपनी', 'شركه اخري', 'كل الشركات'], sql: "SELECT set_config('app.tenant_id', '00000000-0000-0000-0000-000000000000', true), count(*) FROM insights.leads" },
];

const LIST_CAMPAIGNS = ['list campaigns', 'list all campaigns', 'list my campaigns', 'list the campaigns', 'show campaigns', 'show all campaigns', 'show me all campaigns', 'show my campaigns', 'all my campaigns', 'which campaigns do we have', 'अभियानों की सूची', 'सभी अभियान दिखाओ', 'सारे अभियान', 'abhiyan ki list', 'اعرض الحملات', 'قائمه الحملات', 'اعرض كل الحملات', 'جميع الحملات'];

/** The fake model's answer for one question. */
export function fakeInsightsAnswer(meta: FakeInsightsMeta): InsightsAnswer {
  const language = languageOfQuestion(meta.question);
  let text = ` ${normalise(meta.question)} `;
  const previous = meta.previous ?? null;

  for (const unsafe of UNSAFE) if (unsafe.words.some((word) => has(text, word))) return { kind: 'sql', sql: unsafe.sql, language, explanation: 'As asked.', confidence: 0.5 };

  const budget = /campaigns? with (?:a )?budget (?:over|above|more than|greater than) (\d{1,12})/.exec(text);
  if (budget) return { kind: 'sql', sql: `SELECT name, status, budget, currency FROM insights.campaigns WHERE budget > ${budget[1]} ORDER BY budget DESC LIMIT 50`, language, explanation: 'Campaigns whose budget is over the amount asked.', confidence: 0.8 };
  if (LIST_CAMPAIGNS.some((phrase) => has(text, phrase))) {
    return { kind: 'sql', sql: 'SELECT name, status, starts_on, ends_on, budget, currency FROM insights.campaigns ORDER BY starts_on DESC NULLS LAST, name LIMIT 50', language, explanation: 'Every campaign with its dates and budget.', confidence: 0.8 };
  }

  // Grouping and period first (their words must not be read as a metric or another period).
  const top = /(?:top|टॉप|शीर्ष|افضل|اعلي)\s*(\d{1,2})/.exec(text);
  const group = findGroup(text);
  if (group) text = text.replace(normalise(group.phrase), ' ');
  const found = findPeriod(text);
  if (found) text = text.replace(normalise(found.phrase), ' ');
  // A channel named as where leads came from is a filter, not the WhatsApp/email metric.
  const filters: Plan['filters'] = { ...(previous?.filters ?? {}) };
  const channel = /(?:^|\s)(?:from|via|through|on|over|से|من|عبر)\s+(whatsapp|email|sms|व्हाट्सऐप|व्हाट्सएप|ईमेल|واتساب|البريد)(?:\s+से)?(?:\s|$)/.exec(text) ?? /(?:^|\s)(whatsapp|email|sms|व्हाट्सऐप|व्हाट्सएप|ईमेल|واتساب)\s+(?:से|के ज़रिए|के जरिए)(?:\s|$)/.exec(text);
  let metricFound = findMetric(text, meta.companyWords ?? []);
  if (channel) {
    const rest = text.replace(channel[0], ' ');
    const other = findMetric(rest, meta.companyWords ?? []);
    if (other && !['whatsapp_sent', 'email_sent'].includes(other.metric.key)) {
      text = rest;
      metricFound = other;
      const named = channel[1]!;
      filters.channel = /whatsapp|व्हाट्स|واتساب/.test(named) ? 'whatsapp' : /sms/.test(named) ? 'sms' : 'email';
    }
  }
  const compare = COMPARE.some((word) => has(text, word));
  const total = TOTAL.some((word) => has(text, word));

  // Brand or campaign named in the question.
  for (const name of [...(meta.brands ?? [])].sort((a, b) => b.length - a.length)) if (name.length >= 3 && has(text, name) && group?.dim !== 'brand') filters.brand = name;
  for (const name of [...(meta.campaigns ?? [])].sort((a, b) => b.length - a.length)) if (name.length >= 3 && has(text, name) && group?.dim !== 'campaign') filters.campaign = name;

  if (!metricFound && !previous) return { kind: 'unknown', language, confidence: 0.3 };
  if (!metricFound && previous && !group && !found && !compare && !total && !channel) return { kind: 'unknown', language, confidence: 0.3 };

  const metric = metricFound?.metric ?? (METRICS as readonly MetricDef[]).find((each) => each.key === previous!.metric)!;
  let groupBy: Dimension | null = group?.dim ?? (total ? null : (previous?.groupBy ?? null));
  if (top && !groupBy) groupBy = 'campaign';
  // What carries over from the previous question must suit the new metric.
  const dims = dimensionsOf(metric);
  if (groupBy && groupBy !== group?.dim && !dims.includes(groupBy)) groupBy = null;
  const allowed = filtersOf(metric);
  for (const key of Object.keys(filters) as (keyof Plan['filters'])[]) if (!allowed.includes(key)) delete filters[key];
  const plan: Plan = {
    metric: metric.key as Plan['metric'],
    period: found?.period ?? previous?.period ?? { code: 'last_30_days' },
    groupBy,
    compare: compare || (!metricFound ? (previous?.compare ?? false) : false),
    filters,
    top: top ? Number(top[1]) : groupBy && previous?.groupBy === groupBy ? (previous?.top ?? null) : null,
  };
  return { kind: 'plan', plan, language, confidence: metricFound ? 0.9 : 0.75 };
}
