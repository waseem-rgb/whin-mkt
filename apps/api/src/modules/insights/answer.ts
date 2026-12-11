// M25-01, M25-04: an answer from the database's rows, in the question's language: a short text,
// a chart (bar for groups, line over time, a single figure) and a table with every value. Written
// by code from the numbers, never by the model (WD-240), so the words always match the figures.
import type { Row } from './insights-query.js';
import type { PlanResult } from './insights.service.js';
import { DIMENSION_WORDS, FILTER_KEYS, type Lang, type MetricDef, metricOf, type Period, type Plan, TIME_DIMENSIONS } from './semantic-layer.js';

export type ChartPoint = { level: string; valueText: string };
export type AnswerChart = {
  type: 'bar' | 'line';
  label: string;
  categories: { id: string; label: string }[];
  series: { id: string; label: string; tone: 'brand' | 'accent'; points: ChartPoint[] }[];
  highText: string;
  lowText: string;
  tableLabel: string;
};
export type AnswerTable = { columns: { key: string; label: string; numeric: boolean }[]; rows: Record<string, string>[] };
export type Figure = { label: string; valueText: string; previousText: string | null; change: string | null; direction: 'up' | 'down' | 'flat' | null };
export type AnswerBody = { text: string; figures: Figure[]; chart: AnswerChart | null; table: AnswerTable | null; truncated: boolean };

// ------------------------------------------------------------ numbers (decimal strings, no floats)

const SCALE = 10_000n;
/** "1234.5" → 12345000n (4 decimals). */
export function units(text: string | null | undefined): bigint {
  if (!text) return 0n;
  const negative = text.startsWith('-');
  const [whole = '0', fraction = ''] = text.replace('-', '').split('.');
  const value = BigInt(whole || '0') * SCALE + BigInt((fraction + '0000').slice(0, 4));
  return negative ? -value : value;
}
const fromUnits = (value: bigint, decimals: number) => {
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const rounded = decimals === 4 ? abs : (abs + SCALE / 10n ** BigInt(decimals) / 2n) / (SCALE / 10n ** BigInt(decimals));
  const base = 10n ** BigInt(decimals);
  const whole = rounded / base;
  const fraction = decimals ? `.${(rounded % base).toString().padStart(decimals, '0')}` : '';
  return `${negative ? '-' : ''}${whole}${fraction}`;
};
const group = (digits: string) => digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');

/** A value as shown: grouped digits, 2 decimals for money and ratios, "%" for percentages. */
export function showValue(value: string | null, metric: MetricDef, currency: string | null): string {
  if (value === null) return '—';
  const [whole = '0', fraction] = value.split('.');
  const sign = whole.startsWith('-') ? '-' : '';
  const digits = group(whole.replace('-', ''));
  if (metric.unit === 'percent') return `${sign}${digits}${fraction ? `.${fraction}` : ''}%`;
  if (metric.unit === 'money') return `${currency ? `${currency} ` : ''}${sign}${digits}.${(fraction ?? '').padEnd(2, '0').slice(0, 2)}`;
  if (metric.unit === 'ratio') return `${sign}${digits}.${(fraction ?? '').padEnd(2, '0').slice(0, 2)}×`;
  return `${sign}${digits}`;
}

/** Change from before to now, in % (1 decimal); null when there was nothing before. */
export function changeOf(now: string | null, before: string | null, metric: MetricDef): { change: string | null; direction: Figure['direction'] } {
  const a = units(now);
  const b = units(before);
  if (metric.unit === 'percent') {
    const diff = fromUnits(a - b, 1);
    return { change: `${diff.startsWith('-') ? '' : '+'}${diff}`, direction: a > b ? 'up' : a < b ? 'down' : 'flat' };
  }
  if (b === 0n) return { change: null, direction: a > 0n ? 'up' : a === 0n ? 'flat' : 'down' };
  const pct = ((a - b) * 1000n * 2n + (a >= b ? b : -b)) / (2n * b); // tenths of a percent, half away from zero
  const text = `${pct < 0n ? '-' : '+'}${(pct < 0n ? -pct : pct) / 10n}.${(pct < 0n ? -pct : pct) % 10n}%`;
  return { change: text, direction: a > b ? 'up' : a < b ? 'down' : 'flat' };
}

/** 0–100 with 2 decimals for a chart, on one scale. */
function levelOf(value: string | null, max: bigint): string {
  if (max <= 0n) return '0.00';
  const v = units(value);
  if (v <= 0n) return '0.00';
  const hundredths = (v * 10_000n) / max;
  return `${hundredths / 100n}.${(hundredths % 100n).toString().padStart(2, '0')}`;
}

// ------------------------------------------------------------ words

const PERIOD_WORDS: Record<Lang, Record<string, string>> = {
  en: { today: 'today', yesterday: 'yesterday', last_7_days: 'in the last 7 days', last_30_days: 'in the last 30 days', last_90_days: 'in the last 90 days', this_week: 'this week', last_week: 'last week', this_month: 'this month', last_month: 'last month', this_year: 'this year', last_year: 'last year', last_n_days: 'in the last {n} days', range: 'from {from} to {to}' },
  ar: { today: 'اليوم', yesterday: 'أمس', last_7_days: 'في آخر 7 أيام', last_30_days: 'في آخر 30 يومًا', last_90_days: 'في آخر 90 يومًا', this_week: 'هذا الأسبوع', last_week: 'الأسبوع الماضي', this_month: 'هذا الشهر', last_month: 'الشهر الماضي', this_year: 'هذا العام', last_year: 'العام الماضي', last_n_days: 'في آخر {n} يومًا', range: 'من {from} إلى {to}' },
  hi: { today: 'आज', yesterday: 'कल', last_7_days: 'पिछले 7 दिनों में', last_30_days: 'पिछले 30 दिनों में', last_90_days: 'पिछले 90 दिनों में', this_week: 'इस हफ़्ते', last_week: 'पिछले हफ़्ते', this_month: 'इस महीने', last_month: 'पिछले महीने', this_year: 'इस साल', last_year: 'पिछले साल', last_n_days: 'पिछले {n} दिनों में', range: '{from} से {to} तक' },
};

/** Keeps a date or number left to right inside Arabic text. */
const ltr = (text: string, language: Lang) => (language === 'ar' ? `⁦${text}⁩` : text);

export function periodWords(period: Period, range: { from: string; to: string }, language: Lang): string {
  const template = PERIOD_WORDS[language][period.code]!;
  const words = template.replace('{n}', period.code === 'last_n_days' ? String(period.days) : '').replace('{from}', ltr(range.from, language)).replace('{to}', ltr(range.to, language));
  return period.code === 'range' ? words : `${words} (${ltr(range.from, language)} – ${ltr(range.to, language)})`;
}

const READING: Record<Lang, { by: (dim: string) => string; top: (n: number) => string; filter: (key: string, value: string) => string; compare: string; sep: string; end: string }> = {
  en: { by: (dim) => `by ${dim}`, top: (n) => `the top ${n}`, filter: (key, value) => `${key}: ${value}`, compare: 'compared with the period before', sep: ', ', end: '.' },
  ar: { by: (dim) => `حسب ${dim}`, top: (n) => `أعلى ${n}`, filter: (key, value) => `${key}: ${value}`, compare: 'مقارنةً بالفترة السابقة', sep: '، ', end: '.' },
  hi: { by: (dim) => `${dim} के हिसाब से`, top: (n) => `सबसे ऊपर के ${n}`, filter: (key, value) => `${key}: ${value}`, compare: 'पिछली अवधि से तुलना के साथ', sep: ', ', end: '।' },
};

/**
 * M25-01 (fix round 1): the plan the AI read the question into, in words, in the question's
 * language ("Leads in the last 30 days (…), by brand, compared with the period before."). Written
 * by code from the checked plan; shown in the AI chip "How I read your question".
 */
export function planReading(plan: Plan, range: { from: string; to: string }, language: Lang): string {
  const words = READING[language];
  const parts = [`${metricOf(plan.metric)?.name[language] ?? plan.metric} ${periodWords(plan.period, range, language)}`];
  if (plan.groupBy) parts.push(words.by(DIMENSION_WORDS[plan.groupBy][language]));
  if (plan.top) parts.push(words.top(plan.top));
  for (const key of FILTER_KEYS) {
    const value = plan.filters[key];
    if (value) parts.push(words.filter(DIMENSION_WORDS[key][language], ltr(value, language)));
  }
  if (plan.compare) parts.push(words.compare);
  return parts.join(words.sep) + words.end;
}

const WORDS = {
  en: {
    single: (metric: string, period: string, value: string) => `${metric} ${period}: ${value}.`,
    compare: (direction: string, change: string, before: string) => (direction === 'flat' ? ` The same as the period before (${before}).` : ` That is ${direction === 'up' ? 'up' : 'down'} ${change} on the period before (${before}).`),
    compareNew: (before: string) => ` The period before had ${before}.`,
    grouped: (metric: string, period: string, dim: string, top: string, value: string, count: number) => `${metric} ${period} by ${dim}: ${top} is highest with ${value}${count > 1 ? `, out of ${count}` : ''}.`,
    series: (metric: string, period: string, dim: string, high: string, highValue: string, low: string, lowValue: string) => `${metric} ${period}, per ${dim}: highest on ${high} (${highValue}), lowest on ${low} (${lowValue}).`,
    total: (value: string) => ` Total: ${value}.`,
    empty: (metric: string, period: string) => `There is no ${metric.toLowerCase()} data ${period}.`,
    none: '(not set)',
    value: 'Value',
    before: 'Period before',
    change: 'Change',
    currency: 'Currency',
    metric: 'Metric',
    cut: 'Only the first rows are shown.',
  },
  ar: {
    single: (metric: string, period: string, value: string) => `${metric} ${period}: ${value}.`,
    compare: (direction: string, change: string, before: string) => (direction === 'flat' ? ` مثل الفترة السابقة (${before}).` : ` أي ${direction === 'up' ? 'بارتفاع' : 'بانخفاض'} ${change} عن الفترة السابقة (${before}).`),
    compareNew: (before: string) => ` كانت الفترة السابقة ${before}.`,
    grouped: (metric: string, period: string, dim: string, top: string, value: string, count: number) => `${metric} ${period} حسب ${dim}: الأعلى ${top} بقيمة ${value}${count > 1 ? ` من أصل ${count}` : ''}.`,
    series: (metric: string, period: string, dim: string, high: string, highValue: string, low: string, lowValue: string) => `${metric} ${period} حسب ${dim}: الأعلى في ${high} (${highValue})، والأدنى في ${low} (${lowValue}).`,
    total: (value: string) => ` الإجمالي: ${value}.`,
    empty: (metric: string, period: string) => `لا توجد بيانات عن ${metric} ${period}.`,
    none: '(غير محدد)',
    value: 'القيمة',
    before: 'الفترة السابقة',
    change: 'التغير',
    currency: 'العملة',
    metric: 'المقياس',
    cut: 'تظهر الصفوف الأولى فقط.',
  },
  hi: {
    single: (metric: string, period: string, value: string) => `${metric} ${period}: ${value}।`,
    compare: (direction: string, change: string, before: string) => (direction === 'flat' ? ` पिछली अवधि जितना ही (${before})।` : ` यानी पिछली अवधि (${before}) से ${change} ${direction === 'up' ? 'ज़्यादा' : 'कम'}।`),
    compareNew: (before: string) => ` पिछली अवधि में ${before} था।`,
    grouped: (metric: string, period: string, dim: string, top: string, value: string, count: number) => `${period} ${dim} के हिसाब से ${metric}: सबसे ज़्यादा ${top} (${value})${count > 1 ? `, कुल ${count} में से` : ''}।`,
    series: (metric: string, period: string, dim: string, high: string, highValue: string, low: string, lowValue: string) => `${period} हर ${dim} ${metric}: सबसे ज़्यादा ${high} (${highValue}), सबसे कम ${low} (${lowValue})।`,
    total: (value: string) => ` कुल: ${value}।`,
    empty: (metric: string, period: string) => `${period} ${metric} का कोई डेटा नहीं है।`,
    none: '(तय नहीं)',
    value: 'मान',
    before: 'पिछली अवधि',
    change: 'बदलाव',
    currency: 'मुद्रा',
    metric: 'मेट्रिक',
    cut: 'सिर्फ़ शुरुआती पंक्तियाँ दिखाई गई हैं।',
  },
} as const;

export const NONE_WORD = (language: Lang) => WORDS[language].none;

/** The words, figures, chart and table of a plan's result. */
export function answerOf(result: PlanResult, language: Lang): AnswerBody {
  const words = WORDS[language];
  const { metric, plan } = result;
  const name = metric.name[language];
  const period = periodWords(plan.period, result.range, language);
  const dim = plan.groupBy;
  const label = (row: Row) => (row.key === '' ? words.none : dim && TIME_DIMENSIONS.includes(dim) ? ltr(row.label, language) : row.label);
  const show = (row: Row | undefined) => (row ? showValue(row.value, metric, metric.currency === 'company' && metric.unit === 'money' ? result.companyCurrency : row.currency) : '—');
  const previousOf = (row: Row) => result.previous?.find((each) => each.key === row.key && each.currency === row.currency);
  const rows = result.rows.filter((row) => row.value !== null);

  if (!rows.length && !(result.previous ?? []).some((row) => row.value !== null && units(row.value) !== 0n)) {
    return { text: words.empty(name, period), figures: [], chart: null, table: null, truncated: false };
  }

  // One number (per currency).
  if (dim === null) {
    const list = rows.length ? rows : (result.previous ?? []).map((row) => ({ ...row, value: '0' }));
    const figures = list.map((row) => {
      const before = previousOf(row);
      const change = result.previous ? changeOf(row.value, before?.value ?? '0', metric) : { change: null, direction: null };
      return { label: row.currency && metric.currency === 'row' ? `${name} (${row.currency})` : name, valueText: show(row), previousText: result.previous ? show(before ?? { ...row, value: '0' }) : null, change: change.change, direction: change.direction };
    });
    let text = words.single(name, period, figures.map((figure) => figure.valueText).join(' · '));
    if (result.previous && figures.length === 1) {
      const figure = figures[0]!;
      text += figure.change === null ? words.compareNew(figure.previousText!) : words.compare(figure.direction!, figure.change, figure.previousText!);
    }
    return { text, figures, chart: null, table: null, truncated: false };
  }

  // Groups: the chart shows one currency (the company's when there; the table shows all).
  const currencies = [...new Set(rows.map((row) => row.currency))];
  const chartCurrency = currencies.includes(result.companyCurrency) ? result.companyCurrency : (currencies[0] ?? null);
  const charted = rows.filter((row) => row.currency === chartCurrency);
  const time = TIME_DIMENSIONS.includes(dim);
  const dimWord = DIMENSION_WORDS[dim][language];
  let text: string;
  if (time) {
    const sorted = [...charted].sort((a, b) => (units(b.value) > units(a.value) ? 1 : units(b.value) < units(a.value) ? -1 : 0));
    const high = sorted[0]!;
    const low = sorted.at(-1)!;
    text = words.series(name, period, dimWord, label(high), show(high), label(low), show(low));
    if (metric.additive) text += words.total(showValue(fromUnits(charted.reduce((sum, row) => sum + units(row.value), 0n), metric.unit === 'money' ? 2 : 0), metric, chartCurrency));
  } else {
    const top = charted[0] ?? rows[0]!;
    text = words.grouped(name, period, dimWord, label(top), show(top), charted.length);
  }
  if (result.truncated) text += ` ${words.cut}`;

  const max = [...charted, ...charted.map((row) => previousOf(row)).filter((row): row is Row => Boolean(row))].reduce((top, row) => (units(row.value) > top ? units(row.value) : top), 0n);
  const series: AnswerChart['series'] = [{ id: 'now', label: period, tone: 'brand', points: charted.map((row) => ({ level: levelOf(row.value, max), valueText: show(row) })) }];
  if (result.previous && !time) series.push({ id: 'before', label: words.before, tone: 'accent', points: charted.map((row) => ({ level: levelOf(previousOf(row)?.value ?? '0', max), valueText: show(previousOf(row) ?? { ...row, value: '0' }) })) });
  const chart: AnswerChart | null = charted.length
    ? {
        type: time ? 'line' : 'bar',
        label: `${name} · ${dimWord}${chartCurrency && metric.unit === 'money' ? ` (${chartCurrency})` : ''}`,
        categories: charted.map((row) => ({ id: `${row.key}|${row.currency ?? ''}`, label: label(row) })),
        series,
        highText: showValue(fromUnits(max, 2), metric, null),
        lowText: showValue('0', metric, null),
        tableLabel: DIMENSION_WORDS[dim][language],
      }
    : null;

  const columns: AnswerTable['columns'] = [{ key: 'key', label: dimWord, numeric: false }];
  if (metric.currency === 'row') columns.push({ key: 'currency', label: words.currency, numeric: false });
  columns.push({ key: 'value', label: name, numeric: true });
  if (result.previous) columns.push({ key: 'before', label: words.before, numeric: true }, { key: 'change', label: words.change, numeric: true });
  const table: AnswerTable = {
    columns,
    rows: rows.map((row) => {
      const before = previousOf(row);
      return {
        key: label(row),
        ...(metric.currency === 'row' ? { currency: row.currency ?? '' } : {}),
        value: show(row),
        ...(result.previous ? { before: show(before ?? { ...row, value: '0' }), change: changeOf(row.value, before?.value ?? '0', metric).change ?? '—' } : {}),
      };
    }),
  };
  return { text, figures: [], chart, table, truncated: result.truncated };
}

/** AI-written SQL: a table of what came back (no chart: the columns are not known). */
export function freeTable(columns: string[], rows: Record<string, string | null>[]): AnswerTable {
  return { columns: columns.map((column) => ({ key: column, label: column, numeric: false })), rows: rows.map((row) => Object.fromEntries(columns.map((column) => [column, row[column] ?? '—']))) };
}

const OTHER_WORDS = {
  en: {
    unknown: (names: string) => `I can't answer that yet. I can answer questions about: ${names}.`,
    free: (count: number) => (count === 0 ? 'Nothing matched.' : count === 1 ? '1 row came back.' : `${count} rows came back.`),
  },
  ar: {
    unknown: (names: string) => `لا أستطيع الإجابة عن هذا بعد. يمكنني الإجابة عن أسئلة حول: ${names}.`,
    free: (count: number) => (count === 0 ? 'لم يطابق شيء.' : count === 1 ? 'عاد صف واحد.' : `عاد ${count} صفًا.`),
  },
  hi: {
    unknown: (names: string) => `मैं अभी इसका जवाब नहीं दे सकता। मैं इनके बारे में सवालों के जवाब दे सकता हूँ: ${names}।`,
    free: (count: number) => (count === 0 ? 'कुछ नहीं मिला।' : count === 1 ? '1 पंक्ति मिली।' : `${count} पंक्तियाँ मिलीं।`),
  },
} as const;

const LIST_JOIN: Record<Lang, string> = { en: ', ', ar: '، ', hi: ', ' };

/** "I can't answer that yet", with the metrics the person may ask about. */
export function unknownText(language: Lang, metricNames: string[]): string {
  return OTHER_WORDS[language].unknown(metricNames.join(LIST_JOIN[language]));
}

/** The words above an AI-written query's table. */
export function freeText(language: Lang, count: number, truncated: boolean): string {
  return `${OTHER_WORDS[language].free(count)}${truncated ? ` ${WORDS[language].cut}` : ''}`;
}
