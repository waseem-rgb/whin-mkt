// M05-05: the fake provider's Content agent draft (no real model): a canned, checked template per
// channel and language (the brief's words are not used), sent to templates.draft, then the final
// answer. Briefs containing "test recovery" first send a draft with an unknown variable and an
// unproven claim; "test wrong language" first (tests use the "zz7-…" forms: a word like "test" can be masked as
// a contact's name another test left behind) sends the English draft for an Arabic or Hindi
// request. Each is corrected only after templates.draft refuses it, so the correction path is
// tested without a real model.
import type { ProviderRequest } from './providers.js';

type Lang = 'en' | 'ar' | 'hi';
type Target = { channel: string; language: Lang; category: string; country: string; optOutLine: string | null };

const WORDS = {
  en: {
    name: 'Season news',
    subject: 'Something new for you at {{brand_name}}',
    preheader: 'Fresh picks chosen for you this week',
    email: 'Hello {{first_name|there}},\n\nWe have picked something new for you this season. Use code {{offer_code}} until {{offer_end_date}}.\n\nSee what is new: {{store_link}}',
    waHeader: 'News from {{brand_name}}',
    waBody: 'Hello {{first_name|there}}, something new is waiting for you this season. Use code {{offer_code}} until {{offer_end_date}}. See you soon!',
    waFooter: 'Reply Stop offers to opt out',
    stop: 'Stop offers',
    sms: '{{brand_name}}: something new for you. Code {{offer_code}} until {{offer_end_date}}.',
    pushTitle: 'News from {{brand_name}}',
    push: 'Something new for you. Code {{offer_code}} until {{offer_end_date}}.',
    social: 'Something new is here at {{brand_name}}. Use code {{offer_code}} until {{offer_end_date}}. {{store_link}}',
    headline: 'Something new at {{brand_name}}',
    page: 'Fresh picks for this season, chosen with care.\n\nUse code {{offer_code}} until {{offer_end_date}}.',
    reasons: ['Built on the goal and the offer in the brief.', 'Short sentences, as the brand voice asks.'],
  },
  ar: {
    name: 'أخبار الموسم',
    subject: 'جديد لك من {{brand_name}}',
    preheader: 'اختيارات جديدة لك هذا الأسبوع',
    email: 'مرحبًا {{first_name|بك}}،\n\nاخترنا لك تشكيلة جديدة لهذا الموسم. استخدم الرمز {{offer_code}} حتى {{offer_end_date}}.\n\nاكتشف الجديد: {{store_link}}',
    waHeader: 'أخبار {{brand_name}}',
    waBody: 'مرحبًا {{first_name|بك}}، تشكيلة جديدة بانتظارك هذا الموسم. استخدم الرمز {{offer_code}} حتى {{offer_end_date}}. نراك قريبًا!',
    waFooter: 'أرسل إيقاف العروض لإلغاء الاشتراك',
    stop: 'إيقاف العروض',
    sms: '{{brand_name}}: جديد لك هذا الموسم. الرمز {{offer_code}} حتى {{offer_end_date}}.',
    pushTitle: 'أخبار {{brand_name}}',
    push: 'جديد لك هذا الموسم. الرمز {{offer_code}} حتى {{offer_end_date}}.',
    social: 'تشكيلة جديدة وصلت إلى {{brand_name}}. استخدم الرمز {{offer_code}} حتى {{offer_end_date}}. {{store_link}}',
    headline: 'جديد الموسم في {{brand_name}}',
    page: 'اختيارات جديدة لهذا الموسم، منتقاة بعناية.\n\nاستخدم الرمز {{offer_code}} حتى {{offer_end_date}}.',
    reasons: ['بنيت المسودة على الهدف والعرض في الملخص.', 'جمل قصيرة كما يطلب أسلوب العلامة.'],
  },
  hi: {
    name: 'मौसम की ख़बर',
    subject: '{{brand_name}} की ओर से आपके लिए कुछ नया',
    preheader: 'इस हफ़्ते आपके लिए नई पसंद',
    email: 'नमस्ते {{first_name|दोस्त}},\n\nइस मौसम हमने आपके लिए कुछ नया चुना है। {{offer_end_date}} तक कोड {{offer_code}} इस्तेमाल करें।\n\nनया देखें: {{store_link}}',
    waHeader: '{{brand_name}} की ख़बर',
    waBody: 'नमस्ते {{first_name|दोस्त}}, इस मौसम आपके लिए कुछ नया इंतज़ार कर रहा है। {{offer_end_date}} तक कोड {{offer_code}} इस्तेमाल करें। जल्द मिलते हैं!',
    waFooter: 'ऑफ़र रोकने के लिए बंद करें भेजें',
    stop: 'ऑफ़र बंद करें',
    sms: '{{brand_name}}: आपके लिए कुछ नया। कोड {{offer_code}}, {{offer_end_date}} तक।',
    pushTitle: '{{brand_name}} की ख़बर',
    push: 'आपके लिए कुछ नया। कोड {{offer_code}}, {{offer_end_date}} तक।',
    social: '{{brand_name}} पर कुछ नया आया है। {{offer_end_date}} तक कोड {{offer_code}} इस्तेमाल करें। {{store_link}}',
    headline: '{{brand_name}} पर नया मौसम',
    page: 'इस मौसम के लिए ध्यान से चुनी गई नई चीज़ें।\n\n{{offer_end_date}} तक कोड {{offer_code}} इस्तेमाल करें।',
    reasons: ['ड्राफ़्ट ब्रीफ़ के लक्ष्य और ऑफ़र पर आधारित है।', 'ब्रांड की आवाज़ के अनुसार छोटे वाक्य।'],
  },
};

/** The canned draft of a channel and language (passes the checks for the sample brands). */
export function fakeTemplateDraft(target: Target, language: Lang = target.language): { name: string; body: Record<string, unknown> } {
  const words = WORDS[language];
  const promotional = target.category === 'promotional';
  const bodies: Record<string, Record<string, unknown>> = {
    email: { subject: words.subject, preheader: words.preheader, body: words.email },
    whatsapp: { header: words.waHeader, body: words.waBody, footer: promotional ? words.waFooter : '', buttons: promotional ? [{ type: 'quick_reply', text: words.stop }] : [] },
    sms: { body: target.optOutLine ? `${words.sms} ${target.optOutLine}` : words.sms },
    push: { title: words.pushTitle, body: words.push },
    social: { body: words.social },
    landing_page: { headline: words.headline, body: words.page, buttonText: '', buttonUrl: '' },
  };
  return { name: words.name, body: bodies[target.channel] ?? { body: words.social } };
}

/** The draft target the run's instructions carry ("Draft target: {…}"). */
export function draftTargetOf(system: string): Target {
  const line = /Draft target: (\{[^\n]*\})/.exec(system)?.[1];
  try {
    const parsed = JSON.parse(line ?? '{}') as Partial<Target>;
    return { channel: parsed.channel ?? 'sms', language: (parsed.language ?? 'en') as Lang, category: parsed.category ?? 'promotional', country: parsed.country ?? 'IN', optOutLine: parsed.optOutLine ?? null };
  } catch {
    return { channel: 'sms', language: 'en', category: 'promotional', country: 'IN', optOutLine: null };
  }
}

/**
 * M23-06: with "zz7facts" in the brief the long channels (email, social, landing page) carry the
 * master's percentages and codes (found in the brief itself: words around them may be masked as
 * contact names); the short ones drop them.
 */
function withFacts(draft: { name: string; body: Record<string, unknown> }, target: Target, brief: string) {
  if (!/zz7facts/i.test(brief) || !['email', 'social', 'landing_page'].includes(target.channel)) return draft;
  const facts = [...new Set((brief.match(/\d+%|\b[A-Z]{2,}\d+\b/g) ?? []).map((fact) => fact.replace('%', '')))];
  return facts.length ? { ...draft, body: { ...draft.body, body: `${String(draft.body.body)}\n${facts.join(' · ')}` } } : draft;
}

export function fakeContentDraftStep(request: ProviderRequest): Record<string, unknown> {
  const target = draftTargetOf(request.system);
  const brief = request.messages[0]?.content ?? '';
  const last = request.messages.at(-1)!;
  const good = withFacts(fakeTemplateDraft(target), target, brief);
  const call = (draft: { name: string; body: Record<string, unknown> }) => ({ action: 'tool', tool: 'templates.draft', input: draft });
  if (request.messages.length === 1) {
    if (/test recovery|zz7-recovery/i.test(brief)) {
      const bad = fakeTemplateDraft(target);
      return call({ ...bad, body: { ...bad.body, body: `${String(bad.body.body)} {{customer_name}} guaranteed` } });
    }
    if (/test wrong language|zz7-wrong-language/i.test(brief) && target.language !== 'en') return call(fakeTemplateDraft(target, 'en'));
    return call(good);
  }
  if (last.role === 'user' && last.content.startsWith('Result of templates.draft: executed')) {
    return { action: 'final', answer: { draft: good, confidence: 0.86, reasons: WORDS[target.language].reasons } };
  }
  return call(good);
}
