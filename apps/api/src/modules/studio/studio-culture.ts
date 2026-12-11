// M23-07: a cultural profile per content language — the greeting, the level of formality, the
// region's festivals and moments, number and date style and the script — given to the writer so it
// writes natively rather than translating word for word, and used by the festival check: a festival
// mentioned in a language whose profile does not hold it is a warning (Onam is Kerala's, so it is
// fine in Malayalam and a warning in Gujarati). Pure.
import { normaliseText } from '../ai/content-checks.js';
import type { StudioViolation } from './studio-checks.js';
import { CONTENT_LANGUAGE_NAMES, type ContentLanguage, SCRIPT_OF } from './studio-languages.js';

/** Festivals and moments: the names they are written with (English and native forms). */
export const FESTIVALS: Record<string, string[]> = {
  diwali: ['diwali', 'deepavali', 'दिवाली', 'दीपावली', 'தீபாவளி', 'దీపావళి', 'দীপাবলি', 'ਦੀਵਾਲੀ', 'દિવાળી', 'ದೀಪಾವಳಿ', 'ದೀಪಾವಳಿ', 'ദീപാവലി', 'ديوالي'],
  holi: ['holi', 'होली', 'হোলি', 'હોળી', 'ಹೋಳಿ', 'హోలీ'],
  navratri: ['navratri', 'navaratri', 'नवरात्रि', 'नवरात्र', 'નવરાત્રી', 'નવરાત્રિ', 'ನವರಾತ್ರಿ', 'నవరాత్రి', 'நவராத்திரி'],
  raksha_bandhan: ['raksha bandhan', 'rakhi', 'रक्षाबंधन', 'रक्षा बंधन', 'राखी', 'રક્ષાબંધન'],
  ganesh_chaturthi: ['ganesh chaturthi', 'ganeshotsav', 'गणेश चतुर्थी', 'गणेशोत्सव', 'ಗಣೇಶ ಚತುರ್ಥಿ', 'వినాయక చవితి', 'விநாயகர் சதுர்த்தி'],
  gudi_padwa: ['gudi padwa', 'गुढीपाडवा', 'गुढी पाडवा'],
  uttarayan: ['uttarayan', 'ઉત્તરાયણ'],
  pongal: ['pongal', 'பொங்கல்'],
  sankranti: ['makar sankranti', 'sankranti', 'मकर संक्रांति', 'संक्रांत', 'సంక్రాంతి', 'ಸಂಕ್ರಾಂತಿ', 'মকর সংক্রান্তি'],
  ugadi: ['ugadi', 'ఉగాది', 'ಯುಗಾದಿ'],
  bathukamma: ['bathukamma', 'బతుకమ్మ'],
  durga_puja: ['durga puja', 'pujo', 'দুর্গাপূজা', 'দুর্গা পূজা', 'পুজো'],
  poila_baisakh: ['poila baisakh', 'pohela boishakh', 'পয়লা বৈশাখ'],
  onam: ['onam', 'ഓണം'],
  vishu: ['vishu', 'വിഷു'],
  puthandu: ['puthandu', 'புத்தாண்டு'],
  dasara: ['dasara', 'dussehra', 'दशहरा', 'ದಸರಾ', 'దసరా'],
  ramadan: ['ramadan', 'ramzan', 'رمضان', 'रमज़ान', 'रमजान'],
  eid: ['eid', 'عيد', 'ईद'],
  uae_national_day: ['uae national day', 'اليوم الوطني'],
  christmas: ['christmas', 'क्रिसमस'],
};

export type CulturalProfile = {
  greeting: string;
  formality: string;
  festivals: string[];
  moments: string;
  numbers: string;
  dates: string;
};

/** Where every Indian language's profile overlaps: national festivals and moments. */
const INDIA_ALL = ['diwali', 'holi', 'eid', 'christmas', 'navratri', 'dasara', 'sankranti'];

export const CULTURAL_PROFILES: Record<ContentLanguage, CulturalProfile> = {
  en: { greeting: 'Hello', formality: 'friendly, plain English', festivals: Object.keys(FESTIVALS), moments: 'the brand’s own seasons and sales', numbers: 'the company’s number style', dates: 'the company’s date style' },
  ar: { greeting: 'مرحبًا', formality: 'polite Modern Standard Arabic, warm but respectful', festivals: ['ramadan', 'eid', 'uae_national_day'], moments: 'Ramadan evenings, Eid gifting, National Day, summer holidays', numbers: 'Western digits with Arabic separators where the company uses them', dates: 'DD/MM/YYYY' },
  hi: { greeting: 'नमस्ते', formality: 'आप (respectful), simple everyday Hindi', festivals: [...INDIA_ALL, 'raksha_bandhan', 'ganesh_chaturthi'], moments: 'Diwali shopping, wedding season, Holi, Raksha Bandhan, end-of-season sales', numbers: 'lakh and crore (1,00,000)', dates: 'DD/MM/YYYY' },
  ta: { greeting: 'வணக்கம்', formality: 'நீங்கள் (respectful), natural spoken Tamil, not literary', festivals: [...INDIA_ALL, 'pongal', 'puthandu', 'ganesh_chaturthi'], moments: 'Pongal harvest, Tamil New Year (Puthandu), Deepavali, wedding season', numbers: 'lakh and crore (1,00,000)', dates: 'DD/MM/YYYY' },
  te: { greeting: 'నమస్కారం', formality: 'మీరు (respectful), everyday Telugu', festivals: [...INDIA_ALL, 'ugadi', 'bathukamma', 'ganesh_chaturthi'], moments: 'Ugadi new year, Sankranti, Bathukamma, Vinayaka Chavithi', numbers: 'lakh and crore (1,00,000)', dates: 'DD/MM/YYYY' },
  bn: { greeting: 'নমস্কার', formality: 'আপনি (respectful), everyday Bengali', festivals: [...INDIA_ALL, 'durga_puja', 'poila_baisakh'], moments: 'Durga Puja shopping, Poila Baisakh new year, Kali Puja and Diwali', numbers: 'lakh and crore (1,00,000)', dates: 'DD/MM/YYYY' },
  mr: { greeting: 'नमस्कार', formality: 'तुम्ही/आपण (respectful), everyday Marathi in Devanagari', festivals: [...INDIA_ALL, 'gudi_padwa', 'ganesh_chaturthi'], moments: 'Gudi Padwa new year, Ganeshotsav, Diwali faral, monsoon', numbers: 'lakh and crore (1,00,000)', dates: 'DD/MM/YYYY' },
  gu: { greeting: 'નમસ્તે', formality: 'આપ/તમે (respectful), warm everyday Gujarati', festivals: [...INDIA_ALL, 'uttarayan', 'raksha_bandhan'], moments: 'Navratri garba, Uttarayan kites, Diwali and the Gujarati new year', numbers: 'lakh and crore (1,00,000)', dates: 'DD/MM/YYYY' },
  kn: { greeting: 'ನಮಸ್ಕಾರ', formality: 'ನೀವು (respectful), everyday Kannada', festivals: [...INDIA_ALL, 'ugadi', 'ganesh_chaturthi'], moments: 'Ugadi new year, Mysuru Dasara, Sankranti, Deepavali', numbers: 'lakh and crore (1,00,000)', dates: 'DD/MM/YYYY' },
  ml: { greeting: 'നമസ്കാരം', formality: 'നിങ്ങൾ (respectful), everyday Malayalam', festivals: [...INDIA_ALL, 'onam', 'vishu'], moments: 'Onam (sadya, new clothes), Vishu, Christmas, wedding season', numbers: 'lakh and crore (1,00,000)', dates: 'DD/MM/YYYY' },
};

const LETTER = '[\\p{L}\\p{M}\\p{N}]';
const PATTERNS = Object.entries(FESTIVALS).map(([key, names]) => ({
  key,
  patterns: names.map((name) => new RegExp(`(?<!${LETTER})${normaliseText(name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!${LETTER})`, 'u')),
}));

/** The festivals a text mentions (their keys). */
export function festivalsIn(text: string): string[] {
  const normal = normaliseText(text);
  return PATTERNS.filter((item) => item.patterns.some((pattern) => pattern.test(normal))).map((item) => item.key);
}

/** A festival that does not belong to the language's profile is a warning (English holds them all). */
export function festivalChecks(text: string, language: ContentLanguage): StudioViolation[] {
  const allowed = new Set(CULTURAL_PROFILES[language].festivals);
  return festivalsIn(text)
    .filter((key) => !allowed.has(key))
    .map((key) => ({ code: 'festival_out_of_profile' as const, severity: 'warn' as const, term: FESTIVALS[key]![0]! }));
}

/** The profile in words for the writer (part of its instructions). */
export function culturePrompt(language: ContentLanguage): string {
  const profile = CULTURAL_PROFILES[language];
  if (language === 'en') return '';
  const festivals = profile.festivals.map((key) => FESTIVALS[key]![0]).join(', ');
  return [
    `Cultural profile for ${CONTENT_LANGUAGE_NAMES[language]} (${SCRIPT_OF[language]} script): greeting "${profile.greeting}"; formality: ${profile.formality}.`,
    `Festivals and moments that belong here: ${festivals}; ${profile.moments}. Mention no other festival.`,
    `Numbers: ${profile.numbers}. Dates: ${profile.dates}. Write as a native writer would, never translated word for word.`,
  ].join('\n');
}

/** Adaptation notes shown with an adapted piece (what the profile asked for). */
export function adaptationNotes(from: ContentLanguage, to: ContentLanguage): string[] {
  const profile = CULTURAL_PROFILES[to];
  return [
    `${CONTENT_LANGUAGE_NAMES[from]} → ${CONTENT_LANGUAGE_NAMES[to]} (${SCRIPT_OF[to]} script)`,
    `Greeting: ${profile.greeting}; formality: ${profile.formality}`,
    `Festivals and moments: ${profile.festivals.map((key) => FESTIVALS[key]![0]).join(', ')}`,
    `Numbers: ${profile.numbers}; dates: ${profile.dates}`,
  ];
}
