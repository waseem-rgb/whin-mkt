// M27-06: AI test ideas (WD-388). Pure: the figures the ideas come from (past tests, rates, channels:
// never contact data), the rule-based ideas (used when the AI is off, over budget or not allowed in
// the data region, and by the fake provider), checking an AI answer, and the people each idea needs
// from the sample-size calculator. Ideas are suggestions only: nothing is created or started here.
import type { Language } from '../../errors/messages.js';
import { sampleSize } from './stats-rules.js';

export const IDEA_KINDS = ['subject', 'content', 'send_time', 'offer', 'multivariate', 'journey', 'page'] as const;
export type IdeaKind = (typeof IDEA_KINDS)[number];
export const IDEA_METRICS = ['open', 'click', 'order'] as const;
export type IdeaMetric = (typeof IDEA_METRICS)[number];
export const IDEA_REASONS = ['untested', 'no_clear_winner', 'winner_found', 'rates_low', 'few_tests', 'flagged'] as const;
export type IdeaReason = (typeof IDEA_REASONS)[number];
/** The smallest lift worth finding, relative (the calculator's input). */
export const IDEA_MIN_LIFT = 10;
export const MAX_IDEAS = 3;

/** What the ideas are based on: figures only. */
export type IdeaFacts = {
  tests: { variable: string; channel: string; metric: string; status: string; winner: boolean; confidence: number | null; lift: number | null }[];
  otherTests: { journey: number; page: number; offer: number };
  channels: string[];
  /** The average measured or typed rate per metric (per cent), when known. */
  rates: Partial<Record<IdeaMetric, number>>;
  dailyPeople: number | null;
  /** Ideas for one campaign's A/B tab: only A/B kinds. */
  campaign: boolean;
};

export type Idea = {
  kind: IdeaKind;
  channel: string | null;
  metric: IdeaMetric;
  hypothesis: string;
  variants: string[];
  why: string;
  reason: IdeaReason;
  baselinePct: number;
  minLiftPct: number;
  peoplePerVariant: number | null;
  days: number | null;
};

const DEFAULT_RATE: Record<IdeaMetric, number> = { open: 20, click: 3, order: 1 };
const AB_KINDS: readonly IdeaKind[] = ['subject', 'content', 'send_time', 'offer', 'multivariate'];

type Words = { hypothesis: string; variants: string[] };
const TEXT: Record<Language, Record<IdeaKind, Words> & { why: Record<IdeaReason, string> }> = {
  en: {
    subject: { hypothesis: 'A subject that names a concrete benefit gets more opens than a general one.', variants: ['Your current style of subject', 'The same offer, with the benefit in the first words'] },
    content: { hypothesis: 'A shorter message with one clear button gets more clicks.', variants: ['The current message', 'Half as long, one button near the top'] },
    send_time: { hypothesis: 'Sending in the evening, when people read at home, gets more opens than mid-morning.', variants: ['11:00', '19:00'] },
    offer: { hypothesis: 'A clear saving (an amount off) brings more orders than a percentage.', variants: ['10% off', 'A fixed amount off of about the same value'] },
    multivariate: { hypothesis: 'Your best subject works even better with the shorter message: test both together.', variants: ['2 subjects', '× 2 contents (4 combinations)'] },
    journey: { hypothesis: 'A welcome journey with a second reminder after 3 days brings more first orders.', variants: ['The current welcome journey', 'A copy with one more reminder'] },
    page: { hypothesis: 'A landing page with the form above the fold gets more answers.', variants: ['The current page', 'A copy with the form moved up'] },
    why: {
      untested: 'You have not tested this yet, so there is room to learn.',
      no_clear_winner: 'Your last test of this kind had no clear winner: a bolder difference is easier to measure.',
      winner_found: 'A past test found a winner: build on it.',
      rates_low: 'Your rate here is below the usual level, so a change may lift it.',
      few_tests: 'You have run few tests so far; this one is simple to start with.',
      flagged: 'Some figures looked like instructions to the AI and were ignored.',
    },
  },
  ar: {
    subject: { hypothesis: 'عنوان يذكر فائدة واضحة يحصل على فتح أكثر من عنوان عام.', variants: ['أسلوب عنوانك الحالي', 'العرض نفسه مع الفائدة في الكلمات الأولى'] },
    content: { hypothesis: 'رسالة أقصر بزر واحد واضح تحصل على نقرات أكثر.', variants: ['الرسالة الحالية', 'نصف الطول وزر واحد قرب الأعلى'] },
    send_time: { hypothesis: 'الإرسال مساءً، حين يقرأ الناس في البيت، يحصل على فتح أكثر من منتصف الصباح.', variants: ['11:00', '19:00'] },
    offer: { hypothesis: 'توفير واضح (مبلغ مخصوم) يجلب طلبات أكثر من نسبة مئوية.', variants: ['خصم 10%', 'مبلغ ثابت مخصوم بقيمة مقاربة'] },
    multivariate: { hypothesis: 'أفضل عنوان لديك قد يعمل أفضل مع الرسالة الأقصر: اختبرهما معًا.', variants: ['عنوانان', '× محتويان (4 تركيبات)'] },
    journey: { hypothesis: 'رحلة ترحيب مع تذكير ثانٍ بعد 3 أيام تجلب طلبات أولى أكثر.', variants: ['رحلة الترحيب الحالية', 'نسخة مع تذكير إضافي'] },
    page: { hypothesis: 'صفحة هبوط يظهر فيها النموذج في أعلى الشاشة تحصل على إجابات أكثر.', variants: ['الصفحة الحالية', 'نسخة مع نقل النموذج إلى الأعلى'] },
    why: {
      untested: 'لم تختبر هذا بعد، فهناك مجال للتعلّم.',
      no_clear_winner: 'لم يكن لآخر اختبار من هذا النوع فائز واضح: الفرق الأوضح أسهل في القياس.',
      winner_found: 'وجد اختبار سابق فائزًا: ابنِ عليه.',
      rates_low: 'معدلك هنا أقل من المعتاد، لذا قد يرفعه التغيير.',
      few_tests: 'أجريت اختبارات قليلة حتى الآن؛ هذا الاختبار سهل البدء.',
      flagged: 'بدت بعض الأرقام كتعليمات للذكاء الاصطناعي فتم تجاهلها.',
    },
  },
  hi: {
    subject: { hypothesis: 'साफ़ फ़ायदा बताने वाला सब्जेक्ट सामान्य सब्जेक्ट से ज़्यादा खुलता है।', variants: ['आपके मौजूदा सब्जेक्ट का अंदाज़', 'वही ऑफ़र, फ़ायदा पहले शब्दों में'] },
    content: { hypothesis: 'एक साफ़ बटन वाला छोटा संदेश ज़्यादा क्लिक पाता है।', variants: ['मौजूदा संदेश', 'आधी लंबाई, ऊपर एक बटन'] },
    send_time: { hypothesis: 'शाम को, जब लोग घर पर पढ़ते हैं, भेजने से सुबह के मुक़ाबले ज़्यादा खुलते हैं।', variants: ['11:00', '19:00'] },
    offer: { hypothesis: 'साफ़ बचत (तय रक़म की छूट) प्रतिशत से ज़्यादा ऑर्डर लाती है।', variants: ['10% छूट', 'लगभग उतनी ही तय रक़म की छूट'] },
    multivariate: { hypothesis: 'आपका सबसे अच्छा सब्जेक्ट छोटे संदेश के साथ और अच्छा चल सकता है: दोनों साथ परखें।', variants: ['2 सब्जेक्ट', '× 2 कंटेंट (4 जोड़)'] },
    journey: { hypothesis: '3 दिन बाद दूसरे रिमाइंडर वाली वेलकम जर्नी ज़्यादा पहले ऑर्डर लाती है।', variants: ['मौजूदा वेलकम जर्नी', 'एक और रिमाइंडर वाली कॉपी'] },
    page: { hypothesis: 'फ़ॉर्म को ऊपर रखने वाला लैंडिंग पेज ज़्यादा जवाब पाता है।', variants: ['मौजूदा पेज', 'फ़ॉर्म ऊपर वाली कॉपी'] },
    why: {
      untested: 'आपने इसे अभी तक नहीं परखा, इसलिए सीखने की गुंजाइश है।',
      no_clear_winner: 'इस तरह के पिछले टेस्ट में साफ़ विजेता नहीं था: बड़ा अंतर मापना आसान है।',
      winner_found: 'पिछले टेस्ट में विजेता मिला: उसी पर आगे बढ़ें।',
      rates_low: 'यहाँ आपकी दर सामान्य से कम है, इसलिए बदलाव से बढ़ सकती है।',
      few_tests: 'आपने अब तक कम टेस्ट किए हैं; यह शुरू करने में आसान है।',
      flagged: 'कुछ आँकड़े AI के लिए निर्देश जैसे लगे और छोड़ दिए गए।',
    },
  },
};

const METRIC_OF: Record<IdeaKind, IdeaMetric> = { subject: 'open', content: 'click', send_time: 'open', offer: 'order', multivariate: 'click', journey: 'order', page: 'order' };
const VARIANTS_OF: Record<IdeaKind, number> = { subject: 2, content: 2, send_time: 2, offer: 2, multivariate: 4, journey: 2, page: 2 };

/** The people per version an idea needs: the calculator at 95% confidence and 80% power. */
export function sizeOf(kind: IdeaKind, metric: IdeaMetric, facts: Pick<IdeaFacts, 'rates' | 'dailyPeople'>) {
  const baselinePct = Number((facts.rates[metric] ?? DEFAULT_RATE[metric]).toFixed(2));
  const size = sampleSize({ baselinePct, minLiftPct: IDEA_MIN_LIFT, variants: VARIANTS_OF[kind], confidencePct: 95, powerPct: 80, dailyPeople: facts.dailyPeople });
  return { baselinePct, minLiftPct: IDEA_MIN_LIFT, peoplePerVariant: size?.perVariant ?? null, days: size?.days ?? null };
}

function channelFor(kind: IdeaKind, facts: IdeaFacts): string | null {
  if (kind === 'journey' || kind === 'page') return null;
  if (kind === 'subject' || kind === 'multivariate') return 'email';
  return facts.channels.find((c) => c === 'email' || c === 'sms' || c === 'whatsapp') ?? 'email';
}

/** Why this kind: never tested, last one unclear, a winner to build on, a low rate, or few tests. */
function reasonFor(kind: IdeaKind, facts: IdeaFacts): IdeaReason | null {
  if (kind === 'journey' || kind === 'page') return facts.otherTests[kind] === 0 ? 'untested' : null;
  const own = facts.tests.filter((test) => test.variable === kind && test.status === 'completed');
  if (kind === 'multivariate') return facts.tests.some((test) => test.variable === 'subject' && test.winner) && !own.length ? 'winner_found' : null;
  if (!facts.tests.some((test) => test.variable === kind)) return facts.tests.length < 3 ? 'few_tests' : 'untested';
  const last = own[0];
  if (last && (!last.winner || (last.confidence ?? 0) < 0.95)) return 'no_clear_winner';
  const rate = facts.rates[METRIC_OF[kind]];
  if (rate !== undefined && rate < DEFAULT_RATE[METRIC_OF[kind]] / 2) return 'rates_low';
  return null;
}

/** Up to 3 ideas from the figures alone (the order is the priority). */
export function ruleIdeas(facts: IdeaFacts, language: Language): Idea[] {
  const kinds = (facts.campaign ? AB_KINDS : IDEA_KINDS).filter((kind) => kind !== 'send_time' || facts.channels.length > 0);
  const out: Idea[] = [];
  for (const kind of kinds) {
    if (out.length >= MAX_IDEAS) break;
    const reason = reasonFor(kind, facts);
    if (!reason) continue;
    out.push(ideaOf(kind, channelFor(kind, facts), METRIC_OF[kind], TEXT[language][kind].hypothesis, TEXT[language][kind].variants, TEXT[language].why[reason], reason, facts));
  }
  // Nothing new to suggest: a sharper subject test always teaches something.
  if (!out.length) out.push(ideaOf('subject', 'email', 'open', TEXT[language].subject.hypothesis, TEXT[language].subject.variants, TEXT[language].why.no_clear_winner, 'no_clear_winner', facts));
  return out;
}

function ideaOf(kind: IdeaKind, channel: string | null, metric: IdeaMetric, hypothesis: string, variants: string[], why: string, reason: IdeaReason, facts: IdeaFacts): Idea {
  return { kind, channel, metric, hypothesis, variants, why, reason, ...sizeOf(kind, metric, facts) };
}

const text = (value: unknown, max: number) => (typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : null);

/**
 * The AI's ideas, checked: known kinds and metrics, A/B kinds only for a campaign, words only (the
 * numbers always come from the calculator). Anything else is dropped.
 */
export function checkedIdeas(value: unknown, facts: IdeaFacts): Idea[] {
  const list = (value as { ideas?: unknown })?.ideas;
  if (!Array.isArray(list)) return [];
  const out: Idea[] = [];
  for (const raw of list.slice(0, MAX_IDEAS)) {
    const item = raw as Record<string, unknown>;
    const kind = item.kind as IdeaKind;
    if (!IDEA_KINDS.includes(kind) || (facts.campaign && !AB_KINDS.includes(kind))) continue;
    const metric = IDEA_METRICS.includes(item.metric as IdeaMetric) ? (item.metric as IdeaMetric) : METRIC_OF[kind];
    const hypothesis = text(item.hypothesis, 300);
    const why = text(item.why, 300);
    const variants = Array.isArray(item.variants) ? item.variants.map((v) => text(v, 120)).filter((v): v is string => v !== null).slice(0, 4) : [];
    if (!hypothesis || !why || variants.length < 2) continue;
    const reason = IDEA_REASONS.includes(item.reason as IdeaReason) ? (item.reason as IdeaReason) : 'untested';
    out.push(ideaOf(kind, channelFor(kind, facts), metric, hypothesis, variants, why, reason, facts));
  }
  return out;
}

/** The fake provider's answer (no real model): the rule-based ideas, as the model would write them. */
export function fakeTestIdeas(meta: { facts?: IdeaFacts; language?: Language } | undefined) {
  const facts = meta?.facts ?? { tests: [], otherTests: { journey: 0, page: 0, offer: 0 }, channels: ['email'], rates: {}, dailyPeople: null, campaign: false };
  const ideas = ruleIdeas(facts, meta?.language ?? 'en').map(({ kind, metric, hypothesis, variants, why, reason }) => ({ kind, metric, hypothesis, variants, why, reason }));
  return { ideas, confidence: facts.tests.length >= 3 ? 0.8 : 0.66, reasons: [facts.tests.length ? 'past_tests' : 'no_past_tests', 'calculator'] };
}
