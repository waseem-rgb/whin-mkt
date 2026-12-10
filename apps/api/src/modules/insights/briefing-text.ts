// M25-06: the words of a daily briefing written by code (also the fake provider's answer), and the
// check that a summary states no number the figures do not hold.
import type { Lang, MetricKey } from './semantic-layer.js';

export type BriefingFigure = { metric: MetricKey; label: string; valueText: string; previousText: string | null; change: string | null; direction: 'up' | 'down' | 'flat' | null };
export type BriefingBody = {
  day: string;
  language: Lang;
  summary: string;
  ai: boolean;
  confidence: string | null;
  reasons: string[];
  figures: BriefingFigure[];
  anomalies: { id: string; text: string }[];
  approvals: { id: string; title: string; typeName: string; notice: boolean; requestedBy: string }[];
};

export const BRIEFING_WORDS: Record<Lang, { yesterday: string; anomalies: (n: number) => string; approvals: (n: number) => string; none: string; subject: (date: string) => string; hello: (name: string) => string; practice: string }> = {
  en: {
    yesterday: 'Yesterday',
    anomalies: (n) => (n === 1 ? '1 unusual figure to look at.' : `${n} unusual figures to look at.`),
    approvals: (n) => (n === 1 ? '1 item waits for your approval.' : `${n} items wait for your approval.`),
    none: 'Nothing waits for you.',
    subject: (date) => `Your daily briefing — ${date}`,
    hello: (name) => `Good morning ${name},`,
    practice: 'Practice mock: recorded, nothing was sent.',
  },
  ar: {
    yesterday: 'أمس',
    anomalies: (n) => (n === 1 ? 'رقم واحد غير معتاد يستحق النظر.' : `${n} أرقام غير معتادة تستحق النظر.`),
    approvals: (n) => (n === 1 ? 'عنصر واحد ينتظر موافقتك.' : `${n} عناصر تنتظر موافقتك.`),
    none: 'لا شيء ينتظرك.',
    subject: (date) => `ملخصك اليومي — ${date}`,
    hello: (name) => `صباح الخير ${name}،`,
    practice: 'محاكاة تدريبية: سُجّلت الرسالة ولم يُرسل شيء.',
  },
  hi: {
    yesterday: 'कल',
    anomalies: (n) => (n === 1 ? '1 असामान्य आँकड़ा देखने लायक है।' : `${n} असामान्य आँकड़े देखने लायक हैं।`),
    approvals: (n) => (n === 1 ? '1 चीज़ आपकी मंज़ूरी का इंतज़ार कर रही है।' : `${n} चीज़ें आपकी मंज़ूरी का इंतज़ार कर रही हैं।`),
    none: 'आपके लिए कुछ इंतज़ार में नहीं है।',
    subject: (date) => `आपकी रोज़ की ब्रीफ़िंग — ${date}`,
    hello: (name) => `सुप्रभात ${name},`,
    practice: 'अभ्यास मॉक: संदेश दर्ज हुआ, कुछ भेजा नहीं गया।',
  },
};

/** The summary written by code (and the fake provider's answer): figures, alerts and approvals. */
export function codeSummary(body: Pick<BriefingBody, 'language' | 'figures' | 'anomalies' | 'approvals'>): string {
  const words = BRIEFING_WORDS[body.language];
  const sep = body.language === 'ar' ? '، ' : ', ';
  const end = body.language === 'hi' ? '।' : '.';
  const figures = body.figures
    .slice(0, 4)
    .map((figure) => `${figure.label} ${figure.valueText}${figure.change ? ` (${figure.change})` : ''}`)
    .join(sep);
  const parts = [`${words.yesterday}: ${figures}${end}`];
  if (body.anomalies.length) parts.push(words.anomalies(body.anomalies.length));
  parts.push(body.approvals.length ? words.approvals(body.approvals.length) : words.none);
  return parts.join(' ');
}

/** Every number the summary states must be one the figures hold (or a count of alerts / approvals). */
/**
 * Western digits for Arabic-Indic (٠-٩), Persian (۰-۹) and Devanagari (०-९) ones, "." for the
 * Arabic decimal separator (٫) and "," for the Arabic thousands separator (٬), so a figure the
 * model writes in AR or HI digits is checked like any other (fix round 1).
 */
export function westernDigits(text: string): string {
  return text
    .replace(/[\u0660-\u0669]/g, (char) => String(char.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (char) => String(char.charCodeAt(0) - 0x06f0))
    .replace(/[\u0966-\u096F]/g, (char) => String(char.charCodeAt(0) - 0x0966))
    .replace(/\u066B/g, '.')
    .replace(/\u066C/g, ',');
}

export function numbersAreKnown(summary: string, body: Pick<BriefingBody, 'figures' | 'anomalies' | 'approvals'>): boolean {
  const known = new Set<string>();
  const add = (text: string | null) => {
    for (const match of westernDigits(text ?? '').matchAll(/\d[\d,]*(?:\.\d+)?/g)) known.add(match[0].replace(/,/g, ''));
  };
  for (const figure of body.figures) [figure.valueText, figure.previousText, figure.change].forEach(add);
  add(String(body.anomalies.length));
  add(String(body.approvals.length));
  for (const match of westernDigits(summary).matchAll(/\d[\d,]*(?:\.\d+)?/g)) if (!known.has(match[0].replace(/,/g, ''))) return false;
  return true;
}


const REASONS: Record<Lang, string[]> = {
  en: ['Written from yesterday\'s figures against the day before.', 'Unusual figures and items waiting for you come first when there are any.'],
  ar: ['كُتب من أرقام أمس مقارنة باليوم الذي قبله.', 'تأتي الأرقام غير المعتادة والعناصر التي تنتظرك أولًا إن وُجدت.'],
  hi: ['कल के आँकड़ों की तुलना उससे पहले के दिन से करके लिखा गया।', 'असामान्य आँकड़े और आपके इंतज़ार वाली चीज़ें, अगर हों, पहले आती हैं।'],
};

/** The fake provider's briefing: the code's summary, with a fixed confidence and reasons. */
export function fakeBriefing(meta: { facts?: Pick<BriefingBody, 'language' | 'figures' | 'anomalies' | 'approvals'> } | undefined): Record<string, unknown> {
  const facts = meta?.facts ?? { language: 'en' as const, figures: [], anomalies: [], approvals: [] };
  return { summary: codeSummary(facts), confidence: 0.8, reasons: REASONS[facts.language] };
}
