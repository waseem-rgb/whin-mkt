// M02-01: the providers behind one interface (as in WHIN-Finance): fake (deterministic, scriptable),
// off, Cerebras (OpenAI-style HTTPS, no SDK) and Anthropic (Messages API over HTTPS). A provider
// never sees the database, and its errors carry only a short reason: never the prompt, the answer
// or a key.
import { fakeTestIdeas } from '../experiments/test-ideas.js';
import { fakeAutopilotOutcome, fakeAutopilotPlan } from './fake-autopilot.js';
import { fakeAgentPlan, fakeAgentReview } from './fake-agent-loop.js';
import { ANTHROPIC_DEFAULT_MODEL, CEREBRAS_TEXT_MODEL } from './ai-config.js';
import { normaliseText } from './content-checks.js';
import { guessCategory } from '../messaging/whatsapp-template-rules.js';
import { ADS_FIGURES_TOOL, fakeAdsStep } from './fake-ads.js';
import { ANALYST_FIGURES_TOOL, fakeAnalystStep } from './fake-analyst.js';
import { fakeContentDraftStep } from './fake-content-draft.js';
import { fakeStudioStep } from './fake-studio.js';
import { fakeJourneyDraftStep } from './fake-journey-draft.js';
import { fakeStrategistStep } from './fake-strategist.js';
import { fakeLeadLine, fakeLeadSummary } from '../leads/lead-summary-fake.js';
import { fakeProfileSummary } from '../cdp/profile-summary-text.js';
import { fakeScoringWeights } from '../leads/scoring-weights-fake.js';
import { fakeSurveyThemes } from '../surveys/survey-themes-fake.js';
import { fakeBriefing } from '../insights/briefing-text.js';
import { fakeWhy } from '../insights/why-text.js';
import { fakeInsightsAnswer, type FakeInsightsMeta } from '../insights/fake-insights.js';

export type AiMessage = { role: 'user' | 'assistant'; content: string };

export type ProviderRequest = {
  purpose: string;
  /** Fixed instructions (the data rule and the agent's own instructions). */
  system: string;
  messages: AiMessage[];
  /** Answer with one JSON object (matching `schema` when given). */
  json: boolean;
  schema?: Record<string, unknown>;
  maxTokens: number;
  temperature: number;
  timeoutMs: number;
  signal?: AbortSignal;
  /** Facts the fake provider may use to answer (the agent runtime passes the tool names). */
  meta?: Record<string, unknown>;
};

export type ProviderAnswer = { text: string; usage: { inputTokens: number; outputTokens: number }; model: string };

export interface AiProvider {
  readonly id: string;
  /** Where it processes data: an ISO country code in lower case ("us", "in", "ae") or "local". */
  readonly region: string;
  readonly model: string;
  complete(request: ProviderRequest): Promise<ProviderAnswer>;
}

/** reason: what went wrong in a word. retryable: worth another try (429, 5xx, time-out, network). */
export class AiProviderError extends Error {
  override name = 'AiProviderError';

  constructor(
    readonly reason: 'timeout' | 'rate_limited' | 'server' | 'network' | 'rejected' | 'unauthorized',
    readonly retryable: boolean,
  ) {
    super(`AI provider failed: ${reason}`);
  }

  /** A plain 4xx is the request's own fault and does not mark the provider unwell. */
  get countsForBreaker(): boolean {
    return this.reason !== 'rejected';
  }
}

export function errorOfStatus(status: number): AiProviderError {
  if (status === 429) return new AiProviderError('rate_limited', true);
  if (status >= 500) return new AiProviderError('server', true);
  if (status === 401 || status === 403) return new AiProviderError('unauthorized', false);
  return new AiProviderError('rejected', false);
}

export function asProviderError(error: unknown): AiProviderError {
  if (error instanceof AiProviderError) return error;
  if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) return new AiProviderError('timeout', true);
  if (error instanceof TypeError) return new AiProviderError('network', true);
  return new AiProviderError('rejected', false);
}

/** After 5 failures in a row a provider is left alone for 60 s; then one call is let through. */
export class CircuitBreaker {
  private failures = 0;
  private openedAt: number | null = null;

  constructor(
    private readonly now: () => number = Date.now,
    private readonly limit = 5,
    private readonly openMs = 60_000,
  ) {}

  allows(): boolean {
    if (this.openedAt === null) return true;
    if (this.now() - this.openedAt < this.openMs) return false;
    this.openedAt = this.now();
    return true;
  }

  succeeded(): void {
    this.failures = 0;
    this.openedAt = null;
  }

  failed(): void {
    this.failures += 1;
    if (this.failures >= this.limit) this.openedAt = this.now();
  }

  get isOpen(): boolean {
    return this.openedAt !== null && this.now() - this.openedAt < this.openMs;
  }
}

// ------------------------------------------------------------ fake

/** One scripted answer: text, an object (sent as JSON), an error to throw, or a function of the request. */
export type FakeStep = string | Record<string, unknown> | AiProviderError | ((request: ProviderRequest) => string | Record<string, unknown> | Promise<string | Record<string, unknown>>);

/** Rough tokens: one per 4 characters (deterministic, so tests can count). */
export const fakeTokens = (text: string) => Math.max(1, Math.ceil(text.length / 4));

/**
 * The fake provider: no network. A test scripts its answers (`script`); otherwise it answers
 * deterministically: an agent step first looks at the audience with segments.preview when allowed,
 * then gives a short final answer; any other call echoes a short JSON object.
 */
export class FakeAiProvider implements AiProvider {
  readonly model = 'fake-model';
  readonly requests: ProviderRequest[] = [];
  private readonly steps: FakeStep[] = [];

  constructor(
    readonly id = 'fake',
    readonly region = 'local',
  ) {}

  script(...steps: FakeStep[]): this {
    this.steps.push(...steps);
    return this;
  }

  async complete(request: ProviderRequest): Promise<ProviderAnswer> {
    this.requests.push(request);
    const step = this.steps.shift() ?? defaultFakeAnswer;
    if (step instanceof AiProviderError) throw step;
    const value = typeof step === 'function' ? await step(request) : step;
    const text = typeof value === 'string' ? value : JSON.stringify(value);
    const prompt = request.system + request.messages.map((message) => message.content).join('');
    return { text, usage: { inputTokens: fakeTokens(prompt), outputTokens: fakeTokens(text) }, model: this.model };
  }
}

function defaultFakeAnswer(request: ProviderRequest): Record<string, unknown> {
  if (request.purpose === 'agent.step') {
    const tools = (request.meta?.tools as string[] | undefined) ?? [];
    const step = Number(request.meta?.step ?? 1);
    // M01-07: the draft run (only segments.draft offered).
    if (request.meta?.agent === 'audience' && tools.length === 1 && tools[0] === 'segments.draft') return fakeAudienceDraft(request, step);
    // M05-05: the Content agent's template draft (templates.draft offered).
    if (request.meta?.agent === 'content' && tools.includes('templates.draft')) return fakeContentDraftStep(request);
    // M23: the Content Studio's pieces (studio.check offered).
    if (request.meta?.agent === 'content' && tools.includes('studio.check')) return fakeStudioStep(request);
    // M02-06: the brand voice preview (content.check offered).
    if (request.meta?.agent === 'content' && tools.includes('content.check')) return fakeContentRewrite(request, step);
    // M09-05: the Journey agent's draft from a sentence (only journeys.draft offered).
    if (request.meta?.agent === 'journey' && tools.includes('journeys.draft')) return fakeJourneyDraftStep(request, step);
    // M03-05: the Strategist agent's plan draft.
    if (request.meta?.agent === 'strategist' && tools.includes('planning.draft')) return fakeStrategistStep(request, step, languageOf(request));
    if (step === 1 && tools.includes('segments.preview')) {
      return {
        action: 'tool',
        tool: 'segments.preview',
        input: { rules: { version: 1, root: { op: 'and', rules: [{ type: 'field', field: 'country', operator: 'in', value: ['IN', 'AE'] }] } } },
      };
    }
    // M10-05: the Analyst agent's weekly report (analytics.weeklyFigures offered).
    if (request.meta?.agent === 'analyst' && tools.includes(ANALYST_FIGURES_TOOL)) return fakeAnalystStep(request, step);
    // M13-04: the Ads agent's pacing run (ads.pacingFigures offered).
    if (request.meta?.agent === 'ads' && tools.includes(ADS_FIGURES_TOOL)) return fakeAdsStep(request, step);
    if (request.meta?.agent === 'copilot') return fakeCopilotAnswer(request);
    return { action: 'final', answer: { summary: 'Fake provider: the run finished. No real model was called.' } };
  }
  // M25-01: Ask your data: the question read into a plan over the semantic layer (deterministic).
  if (request.purpose === 'insights.ask') return fakeInsightsAnswer(request.meta as FakeInsightsMeta) as unknown as Record<string, unknown>;
  // M25-06: the daily briefing (the code's summary of the figures given).
  if (request.purpose === 'insights.briefing') return fakeBriefing(request.meta as Parameters<typeof fakeBriefing>[0]);
  if (request.purpose === 'insights.why') return fakeWhy(request.meta as Parameters<typeof fakeWhy>[0]);
  if (request.purpose === 'suggest.contact_tags') return fakeTagSuggestion(request.meta?.signals as Record<string, number> | undefined);
  // M05-02: alt text from the image's facts.
  if (request.purpose === 'suggest.asset_alt_text') return fakeAltText(request.meta?.facts as { name?: string; tags?: string[] } | undefined);
  // M11-05: an SEO title and description from the page's heading and words (deterministic).
  if (request.purpose === 'suggest.page_seo') return fakePageSeo(request.meta?.facts as Parameters<typeof fakePageSeo>[0]);
  // M07-02: the Meta category from the template's words (deterministic).
  if (request.purpose === 'suggest.whatsapp_category') {
    const facts = (request.meta?.facts ?? {}) as { text?: string; optOutButton?: boolean };
    const guess = guessCategory(facts.text ?? '', facts.optOutButton === true);
    return { category: guess.category, confidence: guess.confidence, reasons: guess.reasons.map((code) => ({ code })) };
  }
  // M07-04: a reply draft for a conversation (deterministic, in the asked language).
  // M08-04: scoring weights from won vs lost deal statistics (deterministic).
  // M08-05 / M08-09: the Lead agent's summary and one-line summary (deterministic, in the asked language).
  if (request.purpose === 'summarise.lead') return fakeLeadSummary(request.meta as Parameters<typeof fakeLeadSummary>[0]);
  if (request.purpose === 'summarise.lead_line') return fakeLeadLine(request.meta as Parameters<typeof fakeLeadLine>[0]);
  // M21-07: the profile summary (the code's own summary of the facts, in the asked language).
  if (request.purpose === 'summarise.contact') return fakeProfileSummary(request.meta as Parameters<typeof fakeProfileSummary>[0]);
  // M16-03: the theme summary of survey comments (deterministic, in the asked language).
  // M17-01: the weekly autopilot plan (Strategist) and its outcome summary (Analyst).
  if (request.purpose === 'autopilot.plan') return fakeAutopilotPlan(request.meta as Parameters<typeof fakeAutopilotPlan>[0]);
  // M29-08: the agent loop's planner and reviewer.
  if (request.purpose === 'agents.plan') return fakeAgentPlan(request.meta as Parameters<typeof fakeAgentPlan>[0]);
  if (request.purpose === 'agents.review') return fakeAgentReview(request.meta as Parameters<typeof fakeAgentReview>[0]);
  if (request.purpose === 'autopilot.outcome') return fakeAutopilotOutcome(request.meta as Parameters<typeof fakeAutopilotOutcome>[0]);
  if (request.purpose === 'summarise.survey_themes') return fakeSurveyThemes(request.meta as Parameters<typeof fakeSurveyThemes>[0]);
  // M27-06: test ideas from the figures (the same rules the fallback uses).
  if (request.purpose === 'suggest.test_ideas') return fakeTestIdeas(request.meta as Parameters<typeof fakeTestIdeas>[0]) as unknown as Record<string, unknown>;
  if (request.purpose === 'suggest.scoring_weights') return fakeScoringWeights(request.meta as Parameters<typeof fakeScoringWeights>[0]);
  if (request.purpose === 'suggest.conversation_reply') return fakeConversationReply((request.meta?.facts ?? {}) as { lastCustomer?: string; language?: string; windowOpen?: boolean | null });
  return { answer: 'Fake provider answer' };
}

const FAKE_REPLIES = {
  question: {
    en: 'Thank you for asking! Let me check this for you and get back to you shortly.',
    ar: 'شكرًا على سؤالك! سأتحقق من ذلك وأعود إليك قريبًا.',
    hi: 'पूछने के लिए धन्यवाद! मैं इसे आपके लिए देखकर जल्द ही बताता हूँ।',
  },
  thanks: {
    en: 'Thank you for your message! We are happy to help with anything else you need.',
    ar: 'شكرًا على رسالتك! يسعدنا مساعدتك في أي شيء آخر تحتاجه.',
    hi: 'आपके संदेश के लिए धन्यवाद! आपको और कुछ चाहिए तो हमें बताइए।',
  },
} as const;

/** M07-04: a fixed reply — a question gets "let me check", anything else a thank-you. */
function fakeConversationReply(facts: { lastCustomer?: string; language?: string; windowOpen?: boolean | null }): Record<string, unknown> {
  const language = facts.language === 'ar' || facts.language === 'hi' ? facts.language : 'en';
  const question = /[?؟]/.test(facts.lastCustomer ?? '');
  const reasons = [{ code: question ? 'answers_question' : 'thanks' }, { code: 'brand_voice' }, ...(facts.windowOpen === false ? [{ code: 'window_closed' }] : facts.windowOpen ? [{ code: 'window_open' }] : [])];
  return { reply: FAKE_REPLIES[question ? 'question' : 'thanks'][language], confidence: question ? 0.78 : 0.86, reasons };
}

const FAKE_RULES = { version: 1, root: { op: 'and', rules: [{ type: 'field', field: 'country', operator: 'in', value: ['IN', 'AE'] }] } };

/** M02-02: the copilot's fixed answer, in the language the instructions name, with cards and a button. */
function fakeCopilotAnswer(request: ProviderRequest): Record<string, unknown> {
  const language = /\(Arabic\)/.test(request.system) ? 'ar' : /\(Hindi\)/.test(request.system) ? 'hi' : 'en';
  const words = {
    en: { summary: 'Test answer (no real AI): here are your customers in India and the UAE who may receive email.', label: 'Customers you can email', title: 'Suggested segment', text: 'Save these customers as a segment called "India and UAE customers".', reason1: 'They are in India or the UAE.', reason2: 'They agreed to receive email.', name: 'India and UAE customers' },
    ar: { summary: 'إجابة تجريبية (بدون ذكاء اصطناعي حقيقي): هؤلاء عملاؤك في الهند والإمارات الذين يمكن مراسلتهم بالبريد.', label: 'عملاء يمكنك مراسلتهم بالبريد', title: 'شريحة مقترحة', text: 'احفظ هؤلاء العملاء كشريحة باسم «عملاء الهند والإمارات».', reason1: 'هم في الهند أو الإمارات.', reason2: 'وافقوا على تلقي البريد.', name: 'عملاء الهند والإمارات' },
    hi: { summary: 'टेस्ट जवाब (असली AI नहीं): भारत और UAE के आपके ये ग्राहक ईमेल पा सकते हैं।', label: 'ग्राहक जिन्हें आप ईमेल कर सकते हैं', title: 'सुझाया गया सेगमेंट', text: 'इन ग्राहकों को "भारत और UAE के ग्राहक" नाम के सेगमेंट के रूप में सेव करें।', reason1: 'ये भारत या UAE में हैं।', reason2: 'इन्होंने ईमेल पाने की सहमति दी है।', name: 'भारत और UAE के ग्राहक' },
  }[language];
  // M01-07: "Make a segment of …" → a button that opens the builder with the words filled in.
  const question = /Question: ([^\n]*)/.exec(request.messages[0]?.content ?? '')?.[1] ?? '';
  const makeSegment = /(make|create|build) a segment (of|with|for) (.+)|(?:اصنع|أنشئ) شريحة (?:من|لـ|ل)\s*(.+)|(.+) का सेगमेंट बनाओ/i.exec(question)?.slice(3).find(Boolean)?.trim().slice(0, 300) ?? '';
  return {
    action: 'final',
    answer: {
      summary: words.summary,
      cards: [
        { type: 'segment', rules: FAKE_RULES, marketableFor: ['email'] },
        { type: 'suggestion', title: words.title, text: words.text, confidence: 0.86, reasons: [words.reason1, words.reason2] },
      ],
      actions: makeSegment
        ? [{ page: 'newSegment', describe: makeSegment }]
        : [{ page: 'newSegment', rules: FAKE_RULES, name: words.name }, { page: 'countryPackCheck', pack: 'IN', channel: 'email', category: 'promotional' }],
    },
  };
}

// ------------------------------------------------------------ M01-07: the Audience agent's drafts

const languageOf = (request: ProviderRequest) => (/\(Arabic\)/.test(request.system) ? 'ar' : /\(Hindi\)/.test(request.system) ? 'hi' : 'en');
const doc = (op: 'and' | 'or', ...rules: Record<string, unknown>[]) => ({ version: 1, root: { op, rules } });
type Words3 = { en: string; ar: string; hi: string };
type FakeDraft = { rules: Record<string, unknown>; marketableFor?: string[]; confidence: number; explanation: Words3; reasons: Words3[]; notCovered?: Words3[] };

/** Known prompts (EN, AR, HI) → a fixed draft; anything else gets a low-confidence fallback. */
const FAKE_DRAFTS: { match: RegExp; draft: (text: string) => FakeDraft; recover?: true }[] = [
  {
    // The live check's failure, scripted: first the wrong shape, then the correction the feedback asks for.
    match: /email consent|موافقة.{0,12}البريد|ईमेल.{0,12}सहमति/i,
    recover: true,
    draft: () => ({
      rules: doc('and', { type: 'consent', purpose: 'email', status: 'given' }),
      marketableFor: ['email'],
      confidence: 0.92,
      explanation: { en: 'Everyone who has given email consent.', ar: 'كل من منح الموافقة على البريد الإلكتروني.', hi: 'वे सभी जिन्होंने ईमेल की सहमति दी है।' },
      reasons: [{ en: 'You asked for people with email consent.', ar: 'طلبت الأشخاص الذين وافقوا على البريد.', hi: 'आपने ईमेल सहमति वाले लोग माँगे।' }],
    }),
  },
  {
    match: /dubai|دبي|दुबई/i,
    draft: (text) => ({
      rules: doc(
        'and',
        { type: 'field', field: 'city', operator: 'equals', value: 'Dubai' },
        { type: 'event', event: 'purchase', did: true, atLeast: 2 },
        ...(/90|٩٠/.test(text) ? [{ type: 'event', event: 'purchase', did: false, lastDays: 90 }] : []),
      ),
      confidence: 0.88,
      explanation: {
        en: 'Customers in Dubai who bought at least twice' + (/90/.test(text) ? ', but not in the last 90 days.' : '.'),
        ar: 'عملاء في دبي اشتروا مرتين على الأقل' + (/90|٩٠/.test(text) ? '، لكن ليس خلال آخر 90 يومًا.' : '.'),
        hi: 'दुबई के ग्राहक जिन्होंने कम से कम दो बार ख़रीदा' + (/90|९०/.test(text) ? ', पर पिछले 90 दिनों में नहीं।' : '।'),
      },
      reasons: [
        { en: 'City is Dubai.', ar: 'المدينة هي دبي.', hi: 'शहर दुबई है।' },
        { en: '“Bought twice” is at least 2 purchases.', ar: '«اشتروا مرتين» تعني عمليتي شراء على الأقل.', hi: '“दो बार ख़रीदा” यानी कम से कम 2 ख़रीदारी।' },
      ],
    }),
  },
  {
    match: /hindi|الهندية|हिंदी|हिन्दी/i,
    draft: () => ({
      rules: doc('and', { type: 'field', field: 'language', operator: 'in', value: ['hi'] }, { type: 'consent', purpose: 'whatsapp', status: 'given' }),
      marketableFor: ['whatsapp'],
      confidence: 0.9,
      explanation: { en: 'Contacts whose language is Hindi and who agreed to WhatsApp messages.', ar: 'جهات اتصال لغتها الهندية ووافقت على رسائل واتساب.', hi: 'वे संपर्क जिनकी भाषा हिंदी है और जिन्होंने WhatsApp संदेशों की सहमति दी है।' },
      reasons: [
        { en: 'Language is Hindi.', ar: 'اللغة هي الهندية.', hi: 'भाषा हिंदी है।' },
        { en: 'WhatsApp consent is given.', ar: 'الموافقة على واتساب ممنوحة.', hi: 'WhatsApp सहमति दी गई है।' },
      ],
    }),
  },
  {
    match: /(sign|join|added|new).{0,30}30|30.{0,30}(sign|join)|انضموا|जुड़े/i,
    draft: () => ({
      rules: doc('and', { type: 'field', field: 'created_at', operator: 'within_last_days', value: 30 }),
      confidence: 0.85,
      explanation: { en: 'Contacts added in the last 30 days.', ar: 'جهات اتصال أضيفت خلال آخر 30 يومًا.', hi: 'पिछले 30 दिनों में जोड़े गए संपर्क।' },
      reasons: [{ en: 'Signed up = added in the last 30 days.', ar: 'الانضمام = الإضافة خلال آخر 30 يومًا.', hi: 'जुड़े = पिछले 30 दिनों में जोड़े गए।' }],
    }),
  },
];

const FALLBACK_DRAFT = (): FakeDraft => ({
  rules: doc('and', { type: 'field', field: 'country', operator: 'in', value: ['IN', 'AE'] }),
  confidence: 0.45,
  explanation: { en: 'Test draft (no real AI): contacts in India or the UAE.', ar: 'مسودة تجريبية (بدون ذكاء اصطناعي حقيقي): جهات اتصال في الهند أو الإمارات.', hi: 'टेस्ट ड्राफ़्ट (असली AI नहीं): भारत या UAE के संपर्क।' },
  reasons: [{ en: 'The test AI only knows a few example requests.', ar: 'الذكاء الاصطناعي التجريبي يعرف بعض الطلبات النموذجية فقط.', hi: 'टेस्ट AI केवल कुछ उदाहरण अनुरोध जानता है।' }],
  notCovered: [{ en: 'Most of the request', ar: 'معظم الطلب', hi: 'अनुरोध का ज़्यादातर हिस्सा' }],
});

/** The live check's two wrong shapes (Cerebras, gpt-oss-120b), kept as test fixtures. */
export const LIVE_BAD_DRAFTS = [
  { rules: { field: 'consent.email', value: true, operator: 'equals' }, marketableFor: ['email'] },
  { rules: { rules: [{ field: 'consent.email', value: true, operator: 'equals' }] }, marketableFor: ['email'] },
];

function fakeAudienceDraft(request: ProviderRequest, step: number): Record<string, unknown> {
  const language = languageOf(request);
  const text = request.messages[0]?.content ?? '';
  const known = FAKE_DRAFTS.find((item) => item.match.test(text));
  const draft = known ? known.draft(text) : FALLBACK_DRAFT();
  const input = { ...draft.rules, ...(draft.marketableFor ? { marketableFor: draft.marketableFor } : {}) };
  const last = request.messages.at(-1)?.content ?? '';
  if (known?.recover) {
    // Step 1: the wrong shape. Step 2: corrected only when the feedback named the consent shape.
    if (step === 1) return { action: 'tool', tool: 'segments.draft', input: LIVE_BAD_DRAFTS[0]! };
    if (step === 2) return { action: 'tool', tool: 'segments.draft', input: last.includes('{\\"type\\":\\"consent\\"') || last.includes('"type":"consent"') ? input : LIVE_BAD_DRAFTS[1]! };
  } else if (step === 1) return { action: 'tool', tool: 'segments.draft', input };
  return {
    action: 'final',
    answer: {
      rules: draft.rules,
      marketableFor: draft.marketableFor ?? ['email'],
      explanation: draft.explanation[language],
      confidence: draft.confidence,
      reasons: draft.reasons.map((reason) => reason[language]),
      notCovered: (draft.notCovered ?? []).map((item) => item[language]),
    },
  };
}

// ------------------------------------------------------------ M02-06: the Content agent's rewrite

const FAKE_CLAIM_WORDS = new Set(['best', 'guaranteed', 'guarantee', 'cheapest', '100%', '#1', 'افضل', 'مضمون', 'مضمونه', 'ضمان', 'ارخص', 'सबसे', 'सर्वश्रेष्ठ', 'गारंटी', 'बेस्ट']);

/** A deterministic "rewrite": banned words and absolute claims taken out word by word, marked as a test. */
export function fakeRewrite(system: string, text: string, language: 'en' | 'ar' | 'hi'): string {
  const banned = (/Never use these words or phrases: ([^\n]*)\./.exec(system)?.[1]?.split(', ') ?? []).map((word) => normaliseText(word.replace(/ \(\* = any letters\)$/, '')));
  const stems = banned.filter((word) => word.endsWith('*')).map((word) => word.slice(0, -1).split(' ')[0]!);
  const plain = new Set(banned.filter((word) => !word.endsWith('*')));
  const drop = (word: string) => {
    const bare = normaliseText(word).replace(/[^\p{L}\p{N}\p{M}%#]/gu, '');
    const core = bare.replace(/^(و|ف|ب|ل|ك)?(ال)/u, '');
    return FAKE_CLAIM_WORDS.has(bare) || FAKE_CLAIM_WORDS.has(core) || plain.has(bare) || plain.has(core) || stems.some((stem) => stem && bare.startsWith(stem));
  };
  const out = text.split(/\s+/).filter((word) => word && !drop(word)).join(' ');
  const mark = { en: '(Test rewrite, no real AI)', ar: '(إعادة صياغة تجريبية، بدون ذكاء اصطناعي حقيقي)', hi: '(टेस्ट रीराइट, असली AI नहीं)' }[language];
  return `${mark} ${out}`;
}

function fakeContentRewrite(request: ProviderRequest, step: number): Record<string, unknown> {
  const language = languageOf(request);
  const sample = /Sample text \([^)]*\):\n([\s\S]*?)\n<\/data>/.exec(request.messages[0]?.content ?? '')?.[1] ?? '';
  const text = fakeRewrite(`${request.system}\n${request.messages[0]?.content ?? ''}`, sample.replace(/&lt;/g, '<'), language);
  const target = /For content\.check use ([^\n]*)\./.exec(request.system)?.[1] ?? '';
  const brandId = /"brandId":"([^"]+)"/.exec(target)?.[1] ?? 'company';
  if (step === 1) return { action: 'tool', tool: 'content.check', input: { text, language, brandId } };
  const notes = { en: ['Took out words and claims the brand does not use.'], ar: ['حذفنا الكلمات والادعاءات التي لا تستخدمها العلامة.'], hi: ['ब्रांड जिन शब्दों और दावों का उपयोग नहीं करता, उन्हें हटाया।'] }[language];
  return { action: 'final', answer: { text, notes, confidence: 0.8 } };
}

/** M02-03: tags from the contact's activity counts (no personal data), with a confidence that varies. */
function fakeTagSuggestion(signals: Record<string, number> = {}): Record<string, unknown> {
  const purchases = signals.purchases ?? 0;
  const engaged = (signals.opens ?? 0) + (signals.clicks ?? 0) + (signals.visits ?? 0);
  if (purchases >= 2) return { tags: ['repeat-buyer', 'loyal'], confidence: 0.91, reasons: [{ code: 'purchases', params: { count: purchases } }] };
  if (purchases === 1 || engaged > 0)
    return { tags: [purchases ? 'customer' : 'engaged'], confidence: 0.72, reasons: [purchases ? { code: 'purchases', params: { count: 1 } } : { code: 'engagement', params: { count: engaged } }] };
  return { tags: ['new-lead'], confidence: 0.52, reasons: [{ code: 'little_activity', params: { count: signals.events ?? 0 } }] };
}

/** AI is off: there is no model to call. */
export class OffAiProvider implements AiProvider {
  readonly id = 'off';
  readonly region = 'none';
  readonly model = 'none';

  complete(): Promise<ProviderAnswer> {
    return Promise.reject(new AiProviderError('rejected', false));
  }
}

// ------------------------------------------------------------ Cerebras

export const CEREBRAS_URL = 'https://api.cerebras.ai/v1/chat/completions';

export class CerebrasProvider implements AiProvider {
  readonly id = 'cerebras';
  /** Cerebras processes in the United States (WD-27). */
  readonly region = 'us';

  constructor(
    private readonly apiKey: string,
    readonly model = CEREBRAS_TEXT_MODEL,
    private readonly http: typeof fetch = fetch,
    private readonly url = CEREBRAS_URL,
  ) {}

  async complete(request: ProviderRequest): Promise<ProviderAnswer> {
    try {
      // JSON mode with the schema in the instructions; the gateway validates the answer.
      const system = request.json && request.schema
        ? `${request.system}\n\nAnswer with one JSON object only, matching this JSON Schema:\n${JSON.stringify(request.schema)}`
        : request.system;
      const response = await this.http(this.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${this.apiKey}` },
        body: JSON.stringify({
          model: this.model,
          max_tokens: request.maxTokens,
          temperature: request.temperature,
          ...(request.json ? { response_format: { type: 'json_object' } } : {}),
          messages: [{ role: 'system', content: system }, ...request.messages],
        }),
        signal: request.signal,
      });
      if (!response.ok) throw errorOfStatus(response.status);
      const body = (await response.json()) as { model?: string; choices?: { message?: { content?: unknown } }[]; usage?: { prompt_tokens?: number; completion_tokens?: number } };
      const content = body.choices?.[0]?.message?.content;
      if (typeof content !== 'string' || !content.trim()) throw new AiProviderError('rejected', false);
      return { text: content, usage: { inputTokens: body.usage?.prompt_tokens ?? 0, outputTokens: body.usage?.completion_tokens ?? 0 }, model: body.model ?? this.model };
    } catch (error) {
      throw asProviderError(error);
    }
  }
}

// ------------------------------------------------------------ Anthropic

export const ANTHROPIC_URL = 'https://api.anthropic.com/v1/messages';

export class AnthropicProvider implements AiProvider {
  readonly id = 'anthropic';
  /** The provider does not promise an Indian or UAE region: treated as outside the region (WD-27). */
  readonly region = 'us';

  constructor(
    private readonly apiKey: string,
    readonly model = ANTHROPIC_DEFAULT_MODEL,
    private readonly http: typeof fetch = fetch,
    private readonly url = ANTHROPIC_URL,
  ) {}

  async complete(request: ProviderRequest): Promise<ProviderAnswer> {
    try {
      const system = request.json
        ? `${request.system}\n\nAnswer with one JSON object only${request.schema ? `, matching this JSON Schema:\n${JSON.stringify(request.schema)}` : '.'}`
        : request.system;
      const response = await this.http(this.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': this.apiKey, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({ model: this.model, max_tokens: request.maxTokens, temperature: request.temperature, system, messages: request.messages }),
        signal: request.signal,
      });
      if (!response.ok) throw errorOfStatus(response.status);
      const body = (await response.json()) as { model?: string; content?: { type: string; text?: string }[]; usage?: { input_tokens?: number; output_tokens?: number } };
      const text = (body.content ?? []).filter((part) => part.type === 'text').map((part) => part.text ?? '').join('');
      if (!text.trim()) throw new AiProviderError('rejected', false);
      return { text, usage: { inputTokens: body.usage?.input_tokens ?? 0, outputTokens: body.usage?.output_tokens ?? 0 }, model: body.model ?? this.model };
    } catch (error) {
      throw asProviderError(error);
    }
  }
}

/** M05-02: a fixed alt text built from the asset's name (the fake provider never sees a picture). */
const SEO_ENDINGS = {
  en: (brand: string) => ` Shop online with ${brand}.`,
  ar: (brand: string) => ` تسوّق الآن عبر الإنترنت من ${brand}.`,
  hi: (brand: string) => ` ${brand} से अभी ऑनलाइन खरीदें।`,
} as const;

/** Cuts a text at a word boundary, at most `max` characters. */
function cutWords(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max + 1);
  const space = cut.lastIndexOf(' ');
  return (space > max / 2 ? cut.slice(0, space) : text.slice(0, max)).replace(/[\s,;:–-]+$/, '');
}

function fakePageSeo(facts: { language?: string; brand?: string; pageName?: string; h1?: string | null; text?: string } | undefined): Record<string, unknown> {
  const brand = (facts?.brand ?? 'our brand').slice(0, 40);
  const language = facts?.language === 'ar' || facts?.language === 'hi' ? facts.language : 'en';
  const subject = (facts?.h1 || facts?.pageName || brand).replace(/\s+/g, ' ').trim();
  const title = cutWords(`${cutWords(subject, 60 - brand.length - 3)} | ${brand}`, 60);
  const words = (facts?.text ?? '').replace(/\s+/g, ' ').trim();
  let description = cutWords(words.startsWith(subject) ? words.slice(subject.length).trim() || words : words, 150);
  if (description.length < 70) description = cutWords(`${description || subject}.${SEO_ENDINGS[language](brand)}`.replace(/\.\./g, '.'), 158);
  return { title, description, confidence: 0.78, reasons: [{ code: 'heading' }, { code: 'page_text' }, { code: 'length' }] };
}

function fakeAltText(facts: { name?: string; tags?: string[] } | undefined): Record<string, unknown> {
  const name = (facts?.name ?? 'image').slice(0, 60);
  return {
    altText: { en: `Marketing image: ${name}`, ar: `صورة تسويقية: ${name}`, hi: `मार्केटिंग इमेज: ${name}` },
    confidence: 0.72,
    reasons: [{ code: 'name' }, ...(facts?.tags?.length ? [{ code: 'tags' }] : []), { code: 'colours' }],
  };
}
