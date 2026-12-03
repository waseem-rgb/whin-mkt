// M08-05 / M08-09: the fake provider's answers for the Lead agent's lead summary and one-line
// summary (no imports from the AI module, so the provider can use it without an import cycle).
// Deterministic and in the asked language, built only from the facts it is given.

type Facts = {
  source?: string;
  stage?: string;
  score?: number;
  need?: string | null;
  budget?: string | null;
  urgency?: string | null;
  activity?: Record<string, number>;
  scoreChanges?: number;
};

const WORDS = {
  en: { need: 'Needs', budget: 'Budget', urgency: 'Urgency', unknown: 'not said', from: 'Came in from', score: 'score', activity: 'Activity', none: 'no activity recorded yet', stage: 'stage' },
  ar: { need: 'يحتاج', budget: 'الميزانية', urgency: 'الاستعجال', unknown: 'غير مذكور', from: 'وصل من', score: 'النقاط', activity: 'النشاط', none: 'لا يوجد نشاط مسجل بعد', stage: 'المرحلة' },
  hi: { need: 'ज़रूरत', budget: 'बजट', urgency: 'जल्दी', unknown: 'नहीं बताया', from: 'स्रोत', score: 'स्कोर', activity: 'गतिविधि', none: 'अभी कोई गतिविधि दर्ज नहीं', stage: 'चरण' },
} as const;

const lang = (value: unknown): keyof typeof WORDS => (value === 'ar' || value === 'hi' ? value : 'en');

export function fakeLeadLine(meta: { facts?: Facts; language?: string } | undefined): Record<string, unknown> {
  const words = WORDS[lang(meta?.language)];
  const facts = meta?.facts ?? {};
  const need = facts.need ?? words.unknown;
  const budget = facts.budget ?? words.unknown;
  const urgency = facts.urgency ?? words.unknown;
  return { need, budget, urgency, line: `${words.need}: ${need} · ${words.budget}: ${budget} · ${words.urgency}: ${urgency}` };
}

export function fakeLeadSummary(meta: { facts?: Facts; language?: string } | undefined): Record<string, unknown> {
  const words = WORDS[lang(meta?.language)];
  const facts = meta?.facts ?? {};
  const activity = Object.entries(facts.activity ?? {})
    .filter(([, count]) => count > 0)
    .map(([type, count]) => `${type} × ${count}`)
    .join(', ');
  const line = fakeLeadLine(meta).line as string;
  return {
    summary: `${words.from} ${facts.source ?? '—'} (${words.stage}: ${facts.stage ?? 'new'}, ${words.score} ${facts.score ?? 0}). ${line}. ${words.activity}: ${activity || words.none}.`,
  };
}
