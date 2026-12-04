// M12-03, M12-04: the fixtures of the mock networks — no network is ever called (WD-147).
// - The mock listening source: for a keyword and a time range it "finds" public mentions, the same
//   ones every time (each hour of the range has about a one-in-six chance of a mention, worked out
//   from a keyed hash), in the brand's languages, with fake people and `.mock.example` addresses.
//   "Simulate a spike" makes a burst of mostly negative mentions (hand tests of the spike alert).
// - Sample comments, direct messages and mentions the mock network's webhook sends for a hand test.
// No imports besides node:crypto, so the seed script can load it directly.
import { createHmac, randomBytes } from 'node:crypto';

type Lang = 'en' | 'ar' | 'hi';
type Tone = 'positive' | 'neutral' | 'negative';
export type MockMention = { sourceId: string; network: 'facebook' | 'instagram' | 'linkedin' | 'x' | 'youtube' | 'web'; authorHandle: string; authorName: string; text: string; url: string; language: Lang; tone: Tone; publishedAt: Date };

const TEMPLATES: Record<Lang, Record<Tone, string[]>> = {
  en: {
    positive: ['Just picked up a lamp in the {k}: lovely quality, thank you!', '{k} has the best cushions in town. Highly recommend.', 'Great service with {k} today, delivery was fast.'],
    neutral: ['Does anyone know when the {k} ends?', 'Saw an ad for {k} this morning.', 'Is {k} open on Sunday?'],
    negative: ['Ordered in the {k}, delivery is late and nobody answers. Disappointed.', '{k}: my table arrived broken. I want a refund.', 'Worst experience with {k} customer care.'],
  },
  hi: {
    positive: ['{k} से लिया सोफ़ा बहुत अच्छा है, धन्यवाद!', '{k} की सजावट शानदार है।'],
    neutral: ['{k} कब तक चलेगी?', '{k} का नया कैटलॉग देखा।'],
    negative: ['{k} की डिलीवरी में देरी, बहुत निराश हूँ।', '{k} से आया लैंप टूटा हुआ था, रिफंड चाहिए।'],
  },
  ar: {
    positive: ['تجربة رائعة مع {k}، شكرا!', 'منتجات {k} ممتاز وجودة عالية.'],
    neutral: ['متى ينتهي عرض {k}؟', 'شاهدت إعلان {k} اليوم.'],
    negative: ['طلبي من {k} متأخر والخدمة سيئة.', 'وصلني منتج مكسور من {k}، أريد استرداد المبلغ.'],
  },
};

const PEOPLE: Record<Lang, { handle: string; name: string }[]> = {
  en: [
    { handle: '@homestyle_anu', name: 'Anu R.' },
    { handle: '@decor.dev', name: 'Dev K.' },
    { handle: '@meera_reads', name: 'Meera S.' },
    { handle: '@sam.builds', name: 'Sam T.' },
    { handle: '@citylamps', name: 'City Lamps Blog' },
  ],
  hi: [
    { handle: '@ghar_sajao', name: 'राहुल व.' },
    { handle: '@neha.decor', name: 'नेहा प.' },
    { handle: '@sundar_ghar', name: 'सुंदर घर' },
  ],
  ar: [
    { handle: '@dubai_home', name: 'سارة م.' },
    { handle: '@bayt.style', name: 'خالد ع.' },
    { handle: '@uae_deals', name: 'عروض الإمارات' },
  ],
};

const NETWORKS = ['instagram', 'x', 'facebook', 'youtube', 'linkedin', 'web'] as const;
const HOUR = 3_600_000;

function urlOf(network: MockMention['network'], id: string): string {
  return network === 'web' ? `https://news.mock.example/a/${id}` : `https://${network}.mock.example/m/${id}`;
}

function build(seed: Buffer, keyword: string, languages: Lang[], tone: Tone, at: Date, id: string): MockMention {
  const language = languages[seed[3]! % languages.length]!;
  const list = TEMPLATES[language][tone];
  const person = PEOPLE[language][seed[5]! % PEOPLE[language].length]!;
  const network = NETWORKS[seed[4]! % NETWORKS.length]!;
  return { sourceId: `mock-${id}`, network, authorHandle: person.handle, authorName: person.name, text: list[seed[6]! % list.length]!.replace('{k}', keyword), url: urlOf(network, id), language, tone, publishedAt: at };
}

/**
 * The mentions the mock listening source finds for a keyword between `from` (excluded) and `to`
 * (included). Deterministic: the same keyword, key and hour always give the same mention.
 */
export function mockMentions(key: Buffer, keyword: string, languages: Lang[], from: Date, to: Date): MockMention[] {
  const norm = keyword.toLowerCase();
  const out: MockMention[] = [];
  const first = Math.floor(from.getTime() / HOUR);
  const last = Math.floor(to.getTime() / HOUR);
  for (let hour = Math.max(first, last - 24 * 8); hour <= last; hour += 1) {
    const seed = createHmac('sha256', key).update(`listen:${norm}:${hour}`).digest();
    if (seed[0]! >= 40) continue; // about 4 a day
    const at = new Date(hour * HOUR + (seed[1]! % 60) * 60_000);
    if (at.getTime() <= from.getTime() || at.getTime() > to.getTime()) continue;
    const tone: Tone = seed[2]! < 128 ? 'positive' : seed[2]! < 218 ? 'neutral' : 'negative';
    out.push(build(seed, keyword, languages, tone, at, seed.subarray(8, 20).toString('hex')));
  }
  return out;
}

/** A burst of `count` mentions in the last 3 hours, about two in three negative (hand tests). */
export function mockSpike(keyword: string, languages: Lang[], now: Date, count = 24): MockMention[] {
  const out: MockMention[] = [];
  for (let index = 0; index < count; index += 1) {
    const seed = randomBytes(32);
    const tone: Tone = index % 3 === 2 ? 'neutral' : 'negative';
    out.push(build(seed, keyword, languages, tone, new Date(now.getTime() - (seed[1]! % 180) * 60_000), seed.subarray(8, 20).toString('hex')));
  }
  return out;
}

// ------------------------------------------------------------------ inbox samples

const INBOUND: Record<Lang, Record<'comment' | 'dm' | 'mention', string[]>> = {
  en: {
    comment: ['Love this! Is it available in blue?', 'My order is late again. Very disappointed.', 'What is the price of the brass lamp?'],
    dm: ['Hi, can you tell me if the teak sofa is in stock in Pune?', 'I got a damaged cushion cover. How do I return it?', 'Thanks for the quick delivery!'],
    mention: ['Beautiful new collection from {brand}!', '{brand} still has not answered my complaint.', 'Shopping at {brand} this weekend.'],
  },
  hi: {
    comment: ['बहुत अच्छा डिज़ाइन है! दाम क्या है?', 'डिलीवरी में देरी हो रही है, निराश हूँ।'],
    dm: ['नमस्ते, क्या यह सोफ़ा दिल्ली में मिलेगा?', 'मेरा लैंप टूटा हुआ आया है।'],
    mention: ['{brand} की दिवाली सेल शानदार है।', '{brand} की सर्विस खराब है।'],
  },
  ar: {
    comment: ['تصميم رائع! هل يتوفر باللون الأزرق؟', 'طلبي متأخر ولم يرد أحد.'],
    dm: ['مرحبا، هل الأريكة متوفرة في دبي؟', 'وصلني منتج مكسور، كيف أسترجعه؟'],
    mention: ['مجموعة {brand} الجديدة جميلة جدا!', 'خدمة {brand} سيئة هذا الأسبوع.'],
  },
};

const SENDERS: Record<Lang, { id: string; handle: string; name: string }[]> = {
  en: [
    { id: 'mock-user-1001', handle: '@priti.decor', name: 'Priti Desai' },
    { id: 'mock-user-1002', handle: '@vikram_home', name: 'Vikram Rao' },
    { id: 'mock-user-1003', handle: '@aisha.k', name: 'Aisha K.' },
  ],
  hi: [
    { id: 'mock-user-2001', handle: '@ramesh_ghar', name: 'रमेश गुप्ता' },
    { id: 'mock-user-2002', handle: '@sunita.home', name: 'सुनीता' },
  ],
  ar: [
    { id: 'mock-user-3001', handle: '@fatima.dxb', name: 'فاطمة' },
    { id: 'mock-user-3002', handle: '@omar_home', name: 'عمر' },
  ],
};

/** A sample comment, message or mention for the mock webhook (the `index`-th, in a language). */
export function sampleInbound(kind: 'comment' | 'dm' | 'mention', language: Lang, index: number, brand: string): { text: string; author: { id: string; handle: string; name: string } } {
  const texts = INBOUND[language][kind];
  const people = SENDERS[language];
  return { text: texts[index % texts.length]!.replace('{brand}', brand), author: people[index % people.length]! };
}
