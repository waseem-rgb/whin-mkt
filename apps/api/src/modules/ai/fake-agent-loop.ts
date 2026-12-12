// M29-08: the planner's and the reviewer's answers of the fake provider (no real model), and the
// rules the loop falls back on when no model can be called. Deterministic: the planner takes the
// candidates in the order the code built them (most useful first) up to the most allowed; the
// reviewer says what happened in the run's language from the counts it was given, never more.
type Lang = 'en' | 'ar' | 'hi';
export type PlanCandidate = { key: string; title: string; tool: string; reason: string };
export type ReviewCounts = { done: number; waiting: number; simulated: number; suggested: number; refused: number; wouldRun: number; wouldAsk: number };

const langOf = (value: unknown): Lang => (value === 'ar' || value === 'hi' ? value : 'en');

const PLAN_SUMMARY: Record<Lang, (count: number) => string> = {
  en: (count) => (count ? `I picked ${count} actions from what your data shows, most useful first.` : 'Your data shows nothing to do right now.'),
  ar: (count) => (count ? `اخترت ${count} إجراءات مما تُظهره بياناتك، الأهم أولاً.` : 'لا تُظهر بياناتك شيئًا لفعله الآن.'),
  hi: (count) => (count ? `आपके डेटा के आधार पर मैंने ${count} कार्रवाइयाँ चुनीं, सबसे उपयोगी पहले।` : 'आपके डेटा में अभी करने को कुछ नहीं है।'),
};

/** The planner: every candidate in order, up to `max`, with the candidate's own reason. */
export function fakeAgentPlan(meta: { candidates?: PlanCandidate[]; max?: number; language?: string } | undefined): Record<string, unknown> {
  const picks = (meta?.candidates ?? []).slice(0, meta?.max ?? 5);
  return { summary: PLAN_SUMMARY[langOf(meta?.language)](picks.length), steps: picks.map((candidate) => ({ key: candidate.key, why: candidate.reason })), confidence: picks.length ? 0.7 : 0.5 };
}

const REVIEW: Record<Lang, { simulation: (c: ReviewCounts) => string; real: (c: ReviewCounts) => string; refused: (n: number) => string }> = {
  en: {
    simulation: (c) => `Simulation only: nothing was sent, spent or changed. For real, ${c.wouldRun} actions would run on their own and ${c.wouldAsk} would ask for approval.`,
    real: (c) => `${c.done} actions done, ${c.waiting} waiting for approval in the Inbox, ${c.suggested} only suggested.`,
    refused: (n) => ` ${n} were refused; see each step for why.`,
  },
  ar: {
    simulation: (c) => `محاكاة فقط: لم يُرسل أو يُنفق أو يتغير شيء. عند التنفيذ الفعلي سيُنفّذ ${c.wouldRun} إجراءات تلقائيًا وسيطلب ${c.wouldAsk} الموافقة.`,
    real: (c) => `تم تنفيذ ${c.done} إجراءات، و${c.waiting} بانتظار الموافقة في صندوق الوارد، و${c.suggested} مقترحة فقط.`,
    refused: (n) => ` تم رفض ${n}؛ راجع كل خطوة لمعرفة السبب.`,
  },
  hi: {
    simulation: (c) => `सिर्फ़ सिमुलेशन: कुछ भेजा, ख़र्च या बदला नहीं गया। असल में ${c.wouldRun} कार्रवाइयाँ ख़ुद चलेंगी और ${c.wouldAsk} मंज़ूरी माँगेंगी।`,
    real: (c) => `${c.done} कार्रवाइयाँ पूरी हुईं, ${c.waiting} इनबॉक्स में मंज़ूरी के इंतज़ार में, ${c.suggested} सिर्फ़ सुझाई गईं।`,
    refused: (n) => ` ${n} अस्वीकार हुईं; कारण के लिए हर कदम देखें।`,
  },
};

/** The reviewer's words for a run (also the fallback when no model can be called). */
export function reviewText(counts: ReviewCounts, simulation: boolean, language: string): string {
  const words = REVIEW[langOf(language)];
  return (simulation ? words.simulation(counts) : words.real(counts)) + (counts.refused ? words.refused(counts.refused) : '');
}

export function fakeAgentReview(meta: { counts?: ReviewCounts; simulation?: boolean; language?: string } | undefined): Record<string, unknown> {
  const counts = meta?.counts ?? { done: 0, waiting: 0, simulated: 0, suggested: 0, refused: 0, wouldRun: 0, wouldAsk: 0 };
  return { summary: reviewText(counts, meta?.simulation === true, meta?.language ?? 'en'), confidence: 0.8 };
}
