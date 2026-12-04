// M17-01: the fake provider's Strategist agent for the weekly autopilot plan, and the Analyst's
// outcome summary (no real model). Deterministic: it takes the catalogue it was given in order,
// writes titles and reasons in the plan's language from the numbers it was given, never more.
type Lang = 'en' | 'ar' | 'hi';
type Candidate = { action: string; kind: string; title: string; reasons: { code: string; params: Record<string, string | number> }[] };

const TITLES: Record<string, Record<Lang, string>> = {
  churn_segment: { en: 'Group the customers at risk of leaving', ar: 'تجميع العملاء المعرّضين للمغادرة', hi: 'छोड़ने के जोखिम वाले ग्राहकों का सेगमेंट बनाएँ' },
  churn_winback: { en: 'Win back customers at risk with a thank-you offer', ar: 'استعادة العملاء المعرّضين للمغادرة بعرض شكر', hi: 'जोखिम वाले ग्राहकों को धन्यवाद ऑफ़र से वापस लाएँ' },
  hot_leads_segment: { en: 'Group the leads most likely to buy', ar: 'تجميع العملاء المحتملين الأقرب للشراء', hi: 'सबसे ज़्यादा ख़रीदने वाले लीड का सेगमेंट बनाएँ' },
  season_campaign: { en: 'Prepare the coming season’s campaign', ar: 'تحضير حملة الموسم القادم', hi: 'आने वाले मौसम का कैंपेन तैयार करें' },
  inactive_segment: { en: 'Group customers who stopped buying', ar: 'تجميع العملاء الذين توقفوا عن الشراء', hi: 'ख़रीद बंद कर चुके ग्राहकों का सेगमेंट बनाएँ' },
  detractor_calls: { en: 'Call back unhappy customers this week', ar: 'الاتصال بالعملاء غير الراضين هذا الأسبوع', hi: 'इस हफ़्ते नाराज़ ग्राहकों को वापस कॉल करें' },
  use_send_time: { en: 'Send emails at each person’s best time', ar: 'إرسال الرسائل في أفضل وقت لكل شخص', hi: 'हर व्यक्ति के सबसे अच्छे समय पर ईमेल भेजें' },
  newsletter: { en: 'Keep in touch with this week’s newsletter', ar: 'البقاء على تواصل عبر نشرة هذا الأسبوع', hi: 'इस हफ़्ते के न्यूज़लेटर से जुड़े रहें' },
};

const SUMMARY: Record<Lang, (count: number) => string> = {
  en: (count) => `This week I prepared ${count} proposals from your scores, seasons and survey answers. Nothing is sent or spent until you approve, and campaigns stay drafts.`,
  ar: (count) => `أعددت هذا الأسبوع ${count} مقترحات من الدرجات والمواسم وإجابات الاستبيانات. لا يُرسل أو يُنفق شيء قبل موافقتك، وتبقى الحملات مسودات.`,
  hi: (count) => `इस हफ़्ते मैंने आपके स्कोर, मौसम और सर्वे जवाबों से ${count} प्रस्ताव तैयार किए। आपकी मंज़ूरी तक कुछ भी भेजा या ख़र्च नहीं होगा, और कैंपेन ड्राफ़्ट ही रहेंगे।`,
};

const WHY: Record<Lang, (candidate: Candidate) => string> = {
  en: (c) => c.reasons.map((r) => Object.entries(r.params).map(([k, v]) => `${k}: ${v}`).join(', ')).join('; '),
  ar: (c) => c.reasons.map((r) => Object.entries(r.params).map(([k, v]) => `${k}: ${v}`).join('، ')).join('؛ '),
  hi: (c) => c.reasons.map((r) => Object.entries(r.params).map(([k, v]) => `${k}: ${v}`).join(', ')).join('; '),
};

const CONFIDENCE: Record<string, number> = { churn_segment: 0.86, churn_winback: 0.74, hot_leads_segment: 0.82, season_campaign: 0.78, inactive_segment: 0.8, detractor_calls: 0.9, use_send_time: 0.7, newsletter: 0.6 };

export function fakeAutopilotPlan(meta: { candidates?: Candidate[]; language?: Lang; max?: number } | undefined): Record<string, unknown> {
  const language: Lang = meta?.language ?? 'en';
  const picks = (meta?.candidates ?? []).slice(0, meta?.max ?? 5);
  return {
    summary: SUMMARY[language](picks.length),
    items: picks.map((candidate) => ({ action: candidate.action, title: TITLES[candidate.action]?.[language] ?? candidate.title, why: WHY[language](candidate), confidence: CONFIDENCE[candidate.action] ?? 0.6 })),
    confidence: 0.75,
  };
}

const OUTCOME: Record<Lang, (c: { approved: number; skipped: number; open: number; made: number }) => string> = {
  en: (c) => `Last week you approved ${c.approved} proposals and skipped ${c.skipped}; ${c.open} were left open. ${c.made} segments or draft campaigns were made from them.`,
  ar: (c) => `وافقت الأسبوع الماضي على ${c.approved} مقترحات وتخطيت ${c.skipped}؛ وبقي ${c.open} مفتوحة. نتج عنها ${c.made} شرائح أو مسودات حملات.`,
  hi: (c) => `पिछले हफ़्ते आपने ${c.approved} प्रस्ताव मंज़ूर किए और ${c.skipped} छोड़े; ${c.open} खुले रहे। इनसे ${c.made} सेगमेंट या ड्राफ़्ट कैंपेन बने।`,
};

export function fakeAutopilotOutcome(meta: { counts?: { approved: number; skipped: number; open: number; made: number }; language?: Lang } | undefined): Record<string, unknown> {
  const counts = meta?.counts ?? { approved: 0, skipped: 0, open: 0, made: 0 };
  return { summary: OUTCOME[meta?.language ?? 'en'](counts), confidence: 0.8 };
}
