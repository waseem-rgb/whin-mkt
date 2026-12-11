// M23: the fake provider's Content Studio answers (no real model): a canned piece per kind and
// language that passes the checks, sent to studio.check, then the final answer. Requests with
// "zz7-recovery" first send a draft with an unproven claim ("guaranteed"), corrected only after
// studio.check refuses it; "zz7-always-bad" never corrects it (the failure path). Product
// descriptions use the product name given in the request ("Product: …"). Words per language live
// in STUDIO_WORDS (M23-07 adds the Indian languages).
import { INDIAN_STUDIO_WORDS } from './fake-studio-indian.js';
import type { ProviderRequest } from './providers.js';

export type StudioWords = {
  headlines: [string, string, string];
  primary: string;
  description: string;
  title: string;
  meta: string;
  sections: [string, string][];
  cta: string;
  scenes: [string, string, string][];
  product: { short: (name: string) => string; long: (name: string) => string; bullets: [string, string, string] };
  reasons: [string, string];
};

export const STUDIO_WORDS: Record<string, StudioWords> = {
  en: {
    headlines: ['A new season is here', 'Fresh picks for your home', 'Comfort for every room'],
    primary: 'Our new season collection is here, with soft textures and warm colours chosen for you.',
    description: 'See what is new this week.',
    title: 'How to refresh your home for the new season',
    meta: 'Simple ideas to bring new colour and comfort into your home this season.',
    sections: [
      ['Start with one colour', 'Pick one warm colour and repeat it in a few small places, such as cushions and a throw.'],
      ['Add soft textures', 'Mix linen and cotton to make a room feel calm and welcoming.'],
      ['Let the light in', 'Move heavy things away from the windows and let the morning light do the work.'],
      ['Keep what you love', 'A new season is a good time to keep the pieces that matter and let the rest go.'],
    ],
    cta: 'See the collection',
    scenes: [
      ['A bright living room in morning light', 'A new season is here.', 'New season'],
      ['Close-up of soft cushions in warm colours', 'Soft textures, warm colours.', 'Soft and warm'],
      ['The brand logo on the brand colour', 'Come and see what is new.', 'See what is new'],
    ],
    product: {
      short: (name) => `${name}: soft, simple and made for everyday use.`,
      long: (name) => `${name} brings calm comfort to your home. It is easy to care for and fits with the rest of your room.`,
      bullets: ['Easy to care for', 'Made for everyday use', 'Fits any room'],
    },
    reasons: ['Built on the goal and the offer in the brief.', 'Short sentences, as the brand voice asks.'],
  },
  ar: {
    headlines: ['موسم جديد وصل', 'اختيارات جديدة لبيتك', 'راحة لكل غرفة'],
    primary: 'وصلت تشكيلة الموسم الجديد بملمس ناعم وألوان دافئة اخترناها لك.',
    description: 'اكتشف الجديد هذا الأسبوع.',
    title: 'كيف تجدد بيتك مع الموسم الجديد',
    meta: 'أفكار بسيطة تضيف لونًا جديدًا وراحة إلى بيتك هذا الموسم.',
    sections: [
      ['ابدأ بلون واحد', 'اختر لونًا دافئًا وكرره في أماكن صغيرة مثل الوسائد والغطاء.'],
      ['أضف ملمسًا ناعمًا', 'امزج الكتان والقطن لتصبح الغرفة هادئة ومرحّبة.'],
      ['دع الضوء يدخل', 'أبعد الأشياء الثقيلة عن النوافذ ودع ضوء الصباح يقوم بالباقي.'],
      ['احتفظ بما تحب', 'الموسم الجديد وقت مناسب للاحتفاظ بالقطع المهمة والتخلي عن الباقي.'],
    ],
    cta: 'شاهد التشكيلة',
    scenes: [
      ['غرفة معيشة مشرقة في ضوء الصباح', 'وصل موسم جديد.', 'موسم جديد'],
      ['لقطة قريبة لوسائد ناعمة بألوان دافئة', 'ملمس ناعم وألوان دافئة.', 'ناعم ودافئ'],
      ['شعار العلامة على لونها', 'تعال واكتشف الجديد.', 'اكتشف الجديد'],
    ],
    product: {
      short: (name) => `${name}: ناعم وبسيط ومصنوع للاستخدام اليومي.`,
      long: (name) => `${name} يضيف راحة هادئة إلى بيتك. العناية به سهلة ويتناسب مع بقية الغرفة.`,
      bullets: ['سهل العناية', 'للاستخدام اليومي', 'يناسب كل غرفة'],
    },
    reasons: ['بنيت المسودة على الهدف والعرض في الملخص.', 'جمل قصيرة كما يطلب أسلوب العلامة.'],
  },
  hi: {
    headlines: ['नया मौसम आ गया है', 'आपके घर के लिए नई पसंद', 'हर कमरे के लिए आराम'],
    primary: 'नए मौसम का कलेक्शन आ गया है, मुलायम बनावट और गर्म रंगों के साथ जो आपके लिए चुने गए हैं।',
    description: 'इस हफ़्ते नया क्या है, देखिए।',
    title: 'नए मौसम के लिए अपने घर को कैसे नया करें',
    meta: 'इस मौसम अपने घर में नया रंग और आराम लाने के आसान तरीके।',
    sections: [
      ['एक रंग से शुरू करें', 'एक गर्म रंग चुनें और उसे कुशन और चादर जैसी छोटी जगहों पर दोहराएँ।'],
      ['मुलायम बनावट जोड़ें', 'लिनन और कॉटन मिलाकर कमरे को शांत और अपनापन भरा बनाएँ।'],
      ['रोशनी आने दें', 'भारी चीज़ें खिड़कियों से हटाएँ और सुबह की रोशनी को काम करने दें।'],
      ['जो पसंद है उसे रखें', 'नया मौसम ज़रूरी चीज़ें रखने और बाक़ी छोड़ने का अच्छा समय है।'],
    ],
    cta: 'कलेक्शन देखें',
    scenes: [
      ['सुबह की रोशनी में एक उजला कमरा', 'नया मौसम आ गया है।', 'नया मौसम'],
      ['गर्म रंगों के मुलायम कुशन', 'मुलायम बनावट, गर्म रंग।', 'मुलायम और गर्म'],
      ['ब्रांड के रंग पर ब्रांड का लोगो', 'आइए, नया देखिए।', 'नया देखें'],
    ],
    product: {
      short: (name) => `${name}: मुलायम, सादा और रोज़ के इस्तेमाल के लिए।`,
      long: (name) => `${name} आपके घर में शांत आराम लाता है। इसकी देखभाल आसान है और यह कमरे की बाक़ी चीज़ों के साथ मेल खाता है।`,
      bullets: ['देखभाल आसान', 'रोज़ के इस्तेमाल के लिए', 'हर कमरे में जँचे'],
    },
    reasons: ['ड्राफ़्ट ब्रीफ़ के लक्ष्य और ऑफ़र पर आधारित है।', 'ब्रांड की आवाज़ के अनुसार छोटे वाक्य।'],
  },
};

Object.assign(STUDIO_WORDS, INDIAN_STUDIO_WORDS);

type Target = { kind: string; language: string };

function targetOf(system: string): Target {
  try {
    const parsed = JSON.parse(/Studio target: (\{[^\n]*\})/.exec(system)?.[1] ?? '{}') as Partial<Target>;
    return { kind: parsed.kind ?? 'ad_copy', language: parsed.language ?? 'en' };
  } catch {
    return { kind: 'ad_copy', language: 'en' };
  }
}

/** The canned body of a kind in a language (passes the checks for the sample brands). */
export function fakeStudioBody(kind: string, language: string, productName = 'This product'): { name: string; body: Record<string, unknown> } {
  const w = STUDIO_WORDS[language] ?? STUDIO_WORDS.en!;
  switch (kind) {
    case 'blog_post':
      return { name: w.title, body: { title: w.title, metaDescription: w.meta, sections: w.sections.map(([heading, text]) => ({ heading, text })) } };
    case 'landing_page':
      return { name: w.headlines[0], body: { headline: w.headlines[0], subheadline: w.primary.slice(0, 150), sections: w.sections.slice(0, 3).map(([heading, text]) => ({ heading, text })), ctaLabel: w.cta, seoTitle: w.headlines[1].slice(0, 60), seoDescription: w.meta.slice(0, 160) } };
    case 'video_script':
      return { name: w.scenes[0]![2], body: { title: w.title.slice(0, 90), durationSeconds: 15, scenes: w.scenes.map(([visual, voiceover, onScreenText]) => ({ visual, voiceover, onScreenText, seconds: 5 })) } };
    case 'product_description':
      // "zz7-invent" in the product name: the copy states a price that is not in the facts (M23-02).
      return { name: productName, body: { seoTitle: productName.slice(0, 60), short: `${w.product.short(productName)}${/zz7-invent/i.test(productName) ? ' 999' : ''}`.slice(0, 160), long: w.product.long(productName), bullets: [...w.product.bullets] } };
    default:
      return { name: w.headlines[0], body: { headlines: [...w.headlines], primaryText: w.primary.slice(0, 125), description: w.description, cta: 'shop_now' } };
  }
}

export function fakeStudioStep(request: ProviderRequest): Record<string, unknown> {
  const target = targetOf(request.system);
  const first = request.messages[0]?.content ?? '';
  const productName = /Product: ([^\n]{1,100})/.exec(first)?.[1]?.trim() ?? 'This product';
  const good = fakeStudioBody(target.kind, target.language, productName);
  const bad = () => {
    const draft = fakeStudioBody(target.kind, target.language, productName);
    const body = draft.body as Record<string, unknown>;
    // An unproven claim in the first text field of every kind.
    const key = Object.keys(body).find((field) => typeof body[field] === 'string') ?? 'primaryText';
    return { ...draft, body: { ...body, [key]: `${String(body[key] ?? '')} guaranteed`.trim() } };
  };
  const call = (draft: { name: string; body: Record<string, unknown> }) => ({ action: 'tool', tool: 'studio.check', input: draft });
  const last = request.messages.at(-1)!;
  const words = STUDIO_WORDS[target.language] ?? STUDIO_WORDS.en!;
  if (/zz7-always-bad/i.test(first)) {
    if (request.messages.length === 1) return call(bad());
    return { action: 'final', answer: { draft: bad(), confidence: 0.5, reasons: [] } };
  }
  // An invented fact is never corrected: after the refusal the fake answers with it anyway.
  if (/zz7-invent/i.test(first) && request.messages.length > 1) return { action: 'final', answer: { draft: good, confidence: 0.5, reasons: [] } };
  if (request.messages.length === 1) return call(/zz7-recovery/i.test(first) && !/previous draft was refused/i.test(first) ? bad() : good);
  if (last.role === 'user' && last.content.startsWith('Result of studio.check: executed')) return { action: 'final', answer: { draft: good, confidence: 0.86, reasons: [...words.reasons] } };
  return call(good);
}
