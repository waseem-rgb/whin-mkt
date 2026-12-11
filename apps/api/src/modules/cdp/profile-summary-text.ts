// M21-07: the AI profile summary's facts, the code's own summary (EN / AR / HI), the check every
// model sentence must pass, and the fake provider's answer. No imports from the AI module, so the
// fake provider can use it without an import cycle (WD-256).

export type SummaryLanguage = 'en' | 'ar' | 'hi';
export const SUMMARY_PURPOSES = ['email', 'whatsapp', 'sms', 'calls', 'profiling'] as const;
export type SummaryPurpose = (typeof SUMMARY_PURPOSES)[number];
/** The parts of the facts a sentence may name as its sources. */
export const SOURCES = ['who', 'account', 'service', 'consent', 'interests', 'engagement', 'scores', 'next_step'] as const;
export type SummarySource = (typeof SOURCES)[number];
export const NEXT_STEPS = ['ask_consent', 'sales_call', 'win_back', 're_engage', 'nurture'] as const;
export type NextStep = (typeof NEXT_STEPS)[number];

/**
 * What the model sees: facts only, no names, emails or phone numbers (names are replaced before
 * this is built; page paths lose their query). Without profiling consent the behavioural parts
 * (interests, engagement, scores) are left out: only service facts remain.
 */
export type ProfileFacts = {
  profiling: boolean;
  who: { company: string | null; city: string | null; country: string | null; language: string; customerSince: string };
  account: { name: string; role: string; score: number } | null;
  service: { purchases: number; lastPurchase: string | null; formsSent: number; eventRegistrations: number };
  consent: Record<SummaryPurpose, string>;
  interests?: { pages: string[]; events: string[] };
  engagement?: { last30Days: number; previous30Days: number; trend: 'up' | 'down' | 'steady' };
  scores?: { lead: number | null; conversion: { score: number; band: string } | null; churn: { score: number; band: string } | null };
  nextStep: NextStep;
};

export type SummarySentence = { text: string; sources: SummarySource[] };

/** The code's choice of next step (also the model's: it may only word it). */
export function nextStepOf(facts: Omit<ProfileFacts, 'nextStep'>): NextStep {
  const marketing = (['email', 'whatsapp', 'sms'] as const).some((purpose) => facts.consent[purpose] === 'given');
  if (!marketing) return 'ask_consent';
  if (facts.scores?.churn?.band === 'high') return 'win_back';
  if (facts.scores?.conversion?.band === 'high' || (facts.scores?.lead ?? 0) >= 60) return 'sales_call';
  if (facts.engagement?.trend === 'down') return 're_engage';
  return 'nurture';
}

type Words = {
  works: (company: string) => string;
  noCompany: string;
  inCity: (city: string) => string;
  since: (month: string) => string;
  account: (name: string, role: string, score: number) => string;
  roles: Record<string, string>;
  service: (purchases: number, last: string | null) => string;
  interests: (pages: string[], events: string[]) => string;
  noInterests: string;
  engagement: (last: number, previous: number, trend: 'up' | 'down' | 'steady') => string;
  scores: (lead: number | null, conversion: string | null, churn: string | null) => string;
  bands: Record<string, string>;
  serviceOnly: string;
  consent: (given: string[], other: string[]) => string;
  purposes: Record<SummaryPurpose, string>;
  next: Record<NextStep, string>;
  list: (items: string[]) => string;
};

const listWith = (and: string, sep: string) => (items: string[]) => (items.length <= 1 ? (items[0] ?? '') : `${items.slice(0, -1).join(sep)}${and}${items.at(-1)}`);

export const SUMMARY_WORDS: Record<SummaryLanguage, Words> = {
  en: {
    works: (company) => `Works at ${company}`,
    noCompany: 'No company on file',
    inCity: (city) => `, based in ${city}`,
    since: (month) => `; a contact since ${month}.`,
    account: (name, role, score) => `In the B2B account ${name} as ${role}; the account scores ${score} of 100.`,
    roles: { decision_maker: 'decision maker', champion: 'champion', influencer: 'influencer', user: 'user', blocker: 'blocker', unknown: 'role not known' },
    service: (purchases, last) => (purchases ? `Has made ${purchases} purchases, the last on ${last}.` : 'Has made no purchases yet.'),
    interests: (pages, events) => `Recently interested in ${[...pages, ...events].join(', ')}.`,
    noInterests: 'No recent website or app activity.',
    engagement: (last, previous, trend) => `Engagement is ${trend === 'up' ? 'rising' : trend === 'down' ? 'falling' : 'steady'}: ${last} actions in the last 30 days against ${previous} in the 30 days before.`,
    scores: (lead, conversion, churn) => [lead !== null ? `Lead score ${lead}` : 'No lead score', conversion ? `conversion chance ${conversion}` : null, churn ? `churn risk ${churn}` : null].filter(Boolean).join(', ') + '.',
    bands: { high: 'high', medium: 'medium', low: 'low' },
    serviceOnly: 'No profiling consent, so interests and predictions are left out.',
    consent: (given, other) => (given.length ? `Consent given for ${listWith(' and ', ', ')(given)}` : 'No consent given yet') + (other.length ? `; none for ${listWith(' or ', ', ')(other)}.` : '.'),
    purposes: { email: 'email', whatsapp: 'WhatsApp', sms: 'SMS', calls: 'calls', profiling: 'profiling' },
    next: {
      ask_consent: 'Next step: ask for consent before any marketing message.',
      sales_call: 'Next step: hand to sales for a call.',
      win_back: 'Next step: a win-back offer.',
      re_engage: 'Next step: a re-engagement message on a consented channel.',
      nurture: 'Next step: keep nurturing with useful content.',
    },
    list: listWith(' and ', ', '),
  },
  ar: {
    works: (company) => `يعمل في ${company}`,
    noCompany: 'لا توجد شركة مسجلة',
    inCity: (city) => `، ومقره ${city}`,
    since: (month) => `؛ جهة اتصال منذ ${month}.`,
    account: (name, role, score) => `ضمن حساب الشركات ${name} بدور ${role}؛ نقاط الحساب ${score} من 100.`,
    roles: { decision_maker: 'صاحب القرار', champion: 'داعم', influencer: 'مؤثر', user: 'مستخدم', blocker: 'معارض', unknown: 'دور غير معروف' },
    service: (purchases, last) => (purchases ? `أجرى ${purchases} عمليات شراء، آخرها في ${last}.` : 'لم يُجرِ أي عملية شراء بعد.'),
    interests: (pages, events) => `اهتم مؤخرًا بـ ${[...pages, ...events].join('، ')}.`,
    noInterests: 'لا يوجد نشاط حديث على الموقع أو التطبيق.',
    engagement: (last, previous, trend) => `التفاعل ${trend === 'up' ? 'في ازدياد' : trend === 'down' ? 'في تراجع' : 'مستقر'}: ${last} إجراء خلال آخر 30 يومًا مقابل ${previous} في الثلاثين يومًا التي قبلها.`,
    scores: (lead, conversion, churn) => [lead !== null ? `نقاط العميل المحتمل ${lead}` : 'لا توجد نقاط للعميل المحتمل', conversion ? `فرصة التحويل ${conversion}` : null, churn ? `خطر المغادرة ${churn}` : null].filter(Boolean).join('، ') + '.',
    bands: { high: 'عالية', medium: 'متوسطة', low: 'منخفضة' },
    serviceOnly: 'لا توجد موافقة على التحليل، لذلك لا تظهر الاهتمامات والتوقعات.',
    consent: (given, other) => (given.length ? `الموافقة ممنوحة لـ ${listWith(' و', '، ')(given)}` : 'لم تُمنح أي موافقة بعد') + (other.length ? `؛ ولا موافقة لـ ${listWith(' أو ', '، ')(other)}.` : '.'),
    purposes: { email: 'البريد الإلكتروني', whatsapp: 'واتساب', sms: 'الرسائل النصية', calls: 'المكالمات', profiling: 'التحليل' },
    next: {
      ask_consent: 'الخطوة التالية: اطلب الموافقة قبل أي رسالة تسويقية.',
      sales_call: 'الخطوة التالية: سلّمه لفريق المبيعات لإجراء مكالمة.',
      win_back: 'الخطوة التالية: عرض لاستعادته.',
      re_engage: 'الخطوة التالية: رسالة لإعادة التفاعل عبر قناة موافق عليها.',
      nurture: 'الخطوة التالية: استمر في رعايته بمحتوى مفيد.',
    },
    list: listWith(' و', '، '),
  },
  hi: {
    works: (company) => `${company} में काम करते हैं`,
    noCompany: 'कोई कंपनी दर्ज नहीं',
    inCity: (city) => `, ${city} में`,
    since: (month) => `; ${month} से संपर्क में।`,
    account: (name, role, score) => `B2B अकाउंट ${name} में ${role} के रूप में; अकाउंट का स्कोर 100 में से ${score} है।`,
    roles: { decision_maker: 'निर्णय लेने वाले', champion: 'समर्थक', influencer: 'प्रभावक', user: 'उपयोगकर्ता', blocker: 'विरोधी', unknown: 'भूमिका अज्ञात' },
    service: (purchases, last) => (purchases ? `${purchases} बार ख़रीदारी की है, आख़िरी ${last} को।` : 'अभी तक कोई ख़रीदारी नहीं की।'),
    interests: (pages, events) => `हाल में इनमें रुचि दिखाई: ${[...pages, ...events].join(', ')}।`,
    noInterests: 'वेबसाइट या ऐप पर हाल की कोई गतिविधि नहीं।',
    engagement: (last, previous, trend) => `जुड़ाव ${trend === 'up' ? 'बढ़ रहा है' : trend === 'down' ? 'घट रहा है' : 'स्थिर है'}: पिछले 30 दिनों में ${last} गतिविधियाँ, उससे पहले के 30 दिनों में ${previous}।`,
    scores: (lead, conversion, churn) => [lead !== null ? `लीड स्कोर ${lead}` : 'कोई लीड स्कोर नहीं', conversion ? `कन्वर्ज़न की संभावना ${conversion}` : null, churn ? `छोड़ने का जोखिम ${churn}` : null].filter(Boolean).join(', ') + '।',
    bands: { high: 'ऊँची', medium: 'मध्यम', low: 'कम' },
    serviceOnly: 'प्रोफ़ाइलिंग की सहमति नहीं है, इसलिए रुचियाँ और अनुमान नहीं दिखाए गए।',
    consent: (given, other) => (given.length ? `${listWith(' और ', ', ')(given)} के लिए सहमति दी है` : 'अभी तक कोई सहमति नहीं दी') + (other.length ? `; ${listWith(' या ', ', ')(other)} के लिए नहीं।` : '।'),
    purposes: { email: 'ईमेल', whatsapp: 'व्हाट्सऐप', sms: 'SMS', calls: 'कॉल', profiling: 'प्रोफ़ाइलिंग' },
    next: {
      ask_consent: 'अगला क़दम: किसी भी मार्केटिंग संदेश से पहले सहमति माँगें।',
      sales_call: 'अगला क़दम: कॉल के लिए सेल्स को सौंपें।',
      win_back: 'अगला क़दम: वापस लाने का ऑफ़र।',
      re_engage: 'अगला क़दम: सहमति वाले चैनल पर दोबारा जोड़ने का संदेश।',
      nurture: 'अगला क़दम: उपयोगी कंटेंट से जुड़ाव बनाए रखें।',
    },
    list: listWith(' और ', ', '),
  },
};

/** The code's own summary: 3–5 sentences from the facts, each with its sources. */
export function codeSummary(facts: ProfileFacts, language: SummaryLanguage): SummarySentence[] {
  const words = SUMMARY_WORDS[language];
  const out: SummarySentence[] = [];
  const who = (facts.who.company ? words.works(facts.who.company) : words.noCompany) + (facts.who.city ? words.inCity(facts.who.city) : '') + words.since(facts.who.customerSince);
  out.push({ text: who, sources: ['who'] });
  if (facts.account) out.push({ text: words.account(facts.account.name, words.roles[facts.account.role] ?? facts.account.role, facts.account.score), sources: ['account'] });
  if (facts.profiling && facts.interests && facts.engagement) {
    const interests = facts.interests.pages.length || facts.interests.events.length ? words.interests(facts.interests.pages.slice(0, 3), facts.interests.events.slice(0, 2)) : words.noInterests;
    out.push({ text: `${interests} ${words.engagement(facts.engagement.last30Days, facts.engagement.previous30Days, facts.engagement.trend)}`, sources: ['interests', 'engagement'] });
    const scores = facts.scores;
    if (scores) out.push({ text: words.scores(scores.lead, scores.conversion ? words.bands[scores.conversion.band]! : null, scores.churn ? words.bands[scores.churn.band]! : null), sources: ['scores'] });
  } else {
    out.push({ text: `${words.service(facts.service.purchases, facts.service.lastPurchase)} ${words.serviceOnly}`, sources: ['service'] });
  }
  const given = SUMMARY_PURPOSES.filter((purpose) => facts.consent[purpose] === 'given').map((purpose) => words.purposes[purpose]);
  const other = (['email', 'whatsapp', 'sms'] as const).filter((purpose) => facts.consent[purpose] !== 'given').map((purpose) => words.purposes[purpose]);
  out.push({ text: words.consent(given, other), sources: ['consent'] });
  out.push({ text: words.next[facts.nextStep], sources: ['next_step'] });
  // 3–5 sentences: the consent sentence goes when there are six.
  if (out.length > 5) out.splice(out.length - 2, 1);
  return out;
}

const DIGITS: Record<string, string> = { '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9', '०': '0', '१': '1', '२': '2', '३': '3', '४': '4', '५': '5', '६': '6', '७': '7', '८': '8', '९': '9' };
const asciiDigits = (text: string) => text.replace(/[٠-٩०-९]/g, (digit) => DIGITS[digit] ?? digit);
const numbersOf = (text: string) => [...asciiDigits(text).replace(/(\d),(?=\d{2,3}\b)/g, '$1').matchAll(/\d+(?:\.\d+)?/g)].map((match) => String(Number(match[0])));

/**
 * Whether the model's answer may be shown: 3–5 sentences, each with known sources that the facts
 * hold, no email address or phone-like number, and every number one the facts hold.
 */
export function checkSentences(value: unknown, facts: ProfileFacts): SummarySentence[] | null {
  const sentences = (value as { sentences?: unknown } | null)?.sentences;
  if (!Array.isArray(sentences) || sentences.length < 3 || sentences.length > 5) return null;
  const known = new Set([...numbersOf(JSON.stringify(facts)), '30', '100']);
  const present = new Set<SummarySource>(SOURCES.filter((source) => source === 'next_step' || (source === 'who' ? true : facts[source as keyof ProfileFacts] !== undefined && facts[source as keyof ProfileFacts] !== null)));
  const out: SummarySentence[] = [];
  for (const sentence of sentences) {
    const text = typeof (sentence as { text?: unknown })?.text === 'string' ? (sentence as { text: string }).text.trim() : '';
    const sources = (sentence as { sources?: unknown })?.sources;
    if (!text || text.length > 400 || !Array.isArray(sources) || !sources.length) return null;
    if (!sources.every((source): source is SummarySource => typeof source === 'string' && present.has(source as SummarySource))) return null;
    if (/@|\+?\d[\d\s-]{7,}\d/.test(asciiDigits(text))) return null;
    if (!numbersOf(text).every((number) => known.has(number))) return null;
    out.push({ text, sources: [...new Set(sources as SummarySource[])] });
  }
  return out;
}

/** The fake provider's answer: the code's summary in the asked language (deterministic). */
export function fakeProfileSummary(meta: { facts?: ProfileFacts; language?: string } | undefined): Record<string, unknown> {
  const language: SummaryLanguage = meta?.language === 'ar' || meta?.language === 'hi' ? meta.language : 'en';
  if (!meta?.facts) return { sentences: [] };
  return { sentences: codeSummary(meta.facts, language) };
}
