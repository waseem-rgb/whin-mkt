// M05-03: the read-only starter templates for India and UAE seasons. Original text written for
// WHIN-MKT (no copied copy), respectful of each occasion: greetings first, offers second; no
// national symbols used as decoration for national days; Ramadan messages avoid daytime food
// promotions and lead with iftar, giving and family. Every promotional SMS carries the country's
// opt-out wording, every promotional WhatsApp message a "Stop offers" quick reply, and emails get
// the brand kit's footer (with its unsubscribe link) when rendered. A company duplicates a starter
// into its own templates; the starters themselves never change per company.
// No value imports: the seed script (plain Node) loads this file directly.
import type { Language } from '../../errors/messages.js';
import type { TemplateBody, TemplateCategory, TemplateChannel } from './template-rules.js';

export type Starter = {
  key: string;
  country: 'IN' | 'AE';
  /** A country pack holiday id, or one of SEASON_NAMES' own seasons. */
  season: string;
  channel: TemplateChannel;
  language: Language;
  category: TemplateCategory;
  body: TemplateBody;
};

/** Seasons that are not in the country packs' holiday lists. */
export const SEASON_NAMES: Record<string, Record<Language, string>> = {
  'back-to-school': { en: 'Back to school', ar: 'العودة إلى المدارس', hi: 'स्कूल की वापसी' },
  summer: { en: 'Summer', ar: 'الصيف', hi: 'गर्मियाँ' },
};

const SHOP = 'https://example.com/shop';
const wa = (header: string, body: string, footer: string, shop: string, stop: string): TemplateBody => ({
  header,
  body,
  footer,
  buttons: [
    { type: 'url', text: shop, url: SHOP },
    { type: 'quick_reply', text: stop, url: '' },
  ],
});

export const STARTERS: Starter[] = [
  // ------------------------------------------------------------ India: Diwali
  {
    key: 'in-diwali-whatsapp-en', country: 'IN', season: 'diwali', channel: 'whatsapp', language: 'en', category: 'promotional',
    body: wa('Happy Diwali from {{brand_name}}', 'Hello {{first_name|there}}, may this Diwali fill your home with light and sweetness. Our festive collection of lamps, decor and gifts is ready for you. Use code {{offer_code}} for a little extra joy until {{offer_end_date}}. Happy Diwali!', 'Reply with Stop offers to opt out', 'See the collection', 'Stop offers'),
  },
  {
    key: 'in-diwali-whatsapp-hi', country: 'IN', season: 'diwali', channel: 'whatsapp', language: 'hi', category: 'promotional',
    body: wa('{{brand_name}} की ओर से दीपावली की शुभकामनाएँ', 'नमस्ते {{first_name|जी}}, यह दीपावली आपके घर को रोशनी और मिठास से भर दे। दीये, सजावट और उपहारों का हमारा त्योहारी संग्रह तैयार है। {{offer_end_date}} तक कोड {{offer_code}} का इस्तेमाल करें। शुभ दीपावली!', 'ऑफ़र बंद करने के लिए बंद करें दबाएँ', 'संग्रह देखें', 'ऑफ़र बंद करें'),
  },
  {
    key: 'in-diwali-email-en', country: 'IN', season: 'diwali', channel: 'email', language: 'en', category: 'promotional',
    body: {
      subject: 'Light up your Diwali, {{first_name|friend}}',
      preheader: 'Lamps, decor and gifts for the festival of lights',
      body: 'Dear {{first_name|friend}},\n\nDiwali is a time to come home, clean, decorate and share sweets with the people we love. We have put together lamps, rangoli colours, decor and gift boxes to make that a little easier.\n\nUse code {{offer_code}} at checkout until {{offer_end_date}}.\n\nShop the collection: {{store_link}}\n\nWishing you and your family a bright and happy Diwali,\nThe {{brand_name}} team',
    },
  },
  {
    key: 'in-diwali-email-hi', country: 'IN', season: 'diwali', channel: 'email', language: 'hi', category: 'promotional',
    body: {
      subject: '{{first_name|आप}} की दीपावली को रोशन करें',
      preheader: 'दीयों के त्योहार के लिए दीये, सजावट और उपहार',
      body: 'प्रिय {{first_name|ग्राहक}},\n\nदीपावली घर लौटने, सफ़ाई और सजावट करने और अपनों के साथ मिठाई बाँटने का समय है। हमने दीये, रंगोली के रंग, सजावट और उपहार के डिब्बे एक जगह जुटाए हैं।\n\n{{offer_end_date}} तक चेकआउट पर कोड {{offer_code}} डालें।\n\nसंग्रह देखें: {{store_link}}\n\nआपको और आपके परिवार को दीपावली की हार्दिक शुभकामनाएँ,\n{{brand_name}} टीम',
    },
  },
  {
    key: 'in-diwali-sms-en', country: 'IN', season: 'diwali', channel: 'sms', language: 'en', category: 'promotional',
    body: { body: 'Happy Diwali from {{brand_name}}! Festive lamps, decor and gifts are in store. Code {{offer_code}} till {{offer_end_date}}. Reply STOP to opt out.' },
  },
  {
    key: 'in-diwali-sms-hi', country: 'IN', season: 'diwali', channel: 'sms', language: 'hi', category: 'promotional',
    body: { body: '{{brand_name}} की ओर से शुभ दीपावली! दीये, सजावट और उपहार आ गए हैं। कोड {{offer_code}}, {{offer_end_date}} तक। ऑफ़र बंद करने के लिए STOP भेजें।' },
  },
  {
    key: 'in-diwali-push-en', country: 'IN', season: 'diwali', channel: 'push', language: 'en', category: 'promotional',
    body: { title: 'Diwali gifts are here', body: 'Lamps, decor and sweets boxes for the festival of lights. Code {{offer_code}} until {{offer_end_date}}.' },
  },
  {
    key: 'in-diwali-social-en', country: 'IN', season: 'diwali', channel: 'social', language: 'en', category: 'promotional',
    body: { body: 'Clean homes, new lamps, rangoli at the door and sweets for the neighbours. However you celebrate, we wish you a Diwali full of light. Our festive collection is in store and online now. #HappyDiwali #FestivalOfLights' },
  },
  // ------------------------------------------------------------ India: Holi
  {
    key: 'in-holi-whatsapp-en', country: 'IN', season: 'holi', channel: 'whatsapp', language: 'en', category: 'promotional',
    body: wa('Happy Holi, {{first_name|there}}', 'Colours, music and gujiya with friends: Holi is here. Pick up skin-friendly colours, white kurtas and party snacks from {{brand_name}}. Code {{offer_code}} works until {{offer_end_date}}. Play safe and have fun!', 'Reply with Stop offers to opt out', 'Shop for Holi', 'Stop offers'),
  },
  {
    key: 'in-holi-sms-hi', country: 'IN', season: 'holi', channel: 'sms', language: 'hi', category: 'promotional',
    body: { body: 'होली मुबारक! {{brand_name}} पर त्वचा के लिए सुरक्षित रंग और त्योहार का सामान। कोड {{offer_code}}। ऑफ़र बंद करने के लिए STOP भेजें।' },
  },
  {
    key: 'in-holi-social-hi', country: 'IN', season: 'holi', channel: 'social', language: 'hi', category: 'promotional',
    body: { body: 'रंग, गुजिया और अपनों का साथ। आप सभी को {{brand_name}} की ओर से होली की ढेरों शुभकामनाएँ! सुरक्षित रंगों से खेलें और पानी बचाएँ। #होली #HappyHoli' },
  },
  // ------------------------------------------------------------ India: Independence Day and Republic Day
  {
    key: 'in-independence-day-email-en', country: 'IN', season: 'independence-day', channel: 'email', language: 'en', category: 'promotional',
    body: {
      subject: 'Celebrating Independence Day with you',
      preheader: 'A long weekend of made-in-India favourites',
      body: 'Dear {{first_name|friend}},\n\nOn 15 August we celebrate the freedom that so many worked for. This week we are featuring products made by Indian makers and small businesses, from handloom textiles to local crafts.\n\nUse code {{offer_code}} until {{offer_end_date}}: {{store_link}}\n\nJai Hind,\nThe {{brand_name}} team',
    },
  },
  {
    key: 'in-independence-day-social-en', country: 'IN', season: 'independence-day', channel: 'social', language: 'en', category: 'promotional',
    body: { body: 'Happy Independence Day! Today we thank everyone who made India free, and we celebrate the makers, weavers and small businesses who keep it creative. #IndependenceDay #MadeInIndia' },
  },
  {
    key: 'in-republic-day-email-en', country: 'IN', season: 'republic-day', channel: 'email', language: 'en', category: 'promotional',
    body: {
      subject: 'Republic Day weekend picks for you, {{first_name|friend}}',
      preheader: 'Our Republic Day sale runs until {{offer_end_date}}',
      body: 'Dear {{first_name|friend}},\n\nOn 26 January India celebrates its Constitution. Our Republic Day sale brings you savings on home, kitchen and family favourites.\n\nCode {{offer_code}} is valid until {{offer_end_date}}: {{store_link}}\n\nWarm wishes,\nThe {{brand_name}} team',
    },
  },
  {
    key: 'in-republic-day-sms-en', country: 'IN', season: 'republic-day', channel: 'sms', language: 'en', category: 'promotional',
    body: { body: '{{brand_name}} Republic Day sale: savings on home and kitchen till {{offer_end_date}}. Code {{offer_code}}. Reply STOP to opt out.' },
  },
  {
    key: 'in-republic-day-sms-hi', country: 'IN', season: 'republic-day', channel: 'sms', language: 'hi', category: 'promotional',
    body: { body: '{{brand_name}} गणतंत्र दिवस सेल: घर और रसोई पर बचत, {{offer_end_date}} तक। कोड {{offer_code}}। बंद करने के लिए STOP भेजें।' },
  },
  // ------------------------------------------------------------ India: Eid and back to school
  {
    key: 'in-eid-al-fitr-whatsapp-en', country: 'IN', season: 'eid-al-fitr', channel: 'whatsapp', language: 'en', category: 'promotional',
    body: wa('Eid Mubarak from {{brand_name}}', 'Eid Mubarak, {{first_name|dear friend}}! May this Eid bring peace and happiness to your home. Our festive edit of clothes, gifts and sweets boxes is ready. Code {{offer_code}} until {{offer_end_date}}. Eid Mubarak!', 'Reply with Stop offers to opt out', 'See the Eid edit', 'Stop offers'),
  },
  {
    key: 'in-back-to-school-email-en', country: 'IN', season: 'back-to-school', channel: 'email', language: 'en', category: 'promotional',
    body: {
      subject: 'Ready for the new school year?',
      preheader: 'Bags, stationery and lunch boxes in one place',
      body: 'Hello {{first_name|there}},\n\nThe new term starts soon. Tick off the list in one go: school bags, notebooks, stationery, water bottles and lunch boxes.\n\nCode {{offer_code}} is valid until {{offer_end_date}}: {{store_link}}\n\nHave a great term,\nThe {{brand_name}} team',
    },
  },
  {
    key: 'in-back-to-school-landing-en', country: 'IN', season: 'back-to-school', channel: 'landing_page', language: 'en', category: 'promotional',
    body: { headline: 'Everything for the new term', body: 'School bags, stationery, uniforms and lunch boxes, all in one place. Use code {{offer_code}} until {{offer_end_date}}.', buttonText: 'Shop the list', buttonUrl: SHOP },
  },
  // ------------------------------------------------------------ UAE: Ramadan
  {
    key: 'ae-ramadan-whatsapp-ar', country: 'AE', season: 'ramadan', channel: 'whatsapp', language: 'ar', category: 'promotional',
    body: wa('رمضان كريم من {{brand_name}}', 'مرحبًا {{first_name|بك}}، نتمنى لك ولعائلتك شهرًا مباركًا مليئًا بالخير. جهّزنا لك تشكيلة لموائد الإفطار وهدايا الشهر الفضيل. استخدم الرمز {{offer_code}} حتى {{offer_end_date}}. رمضان كريم!', 'لإيقاف العروض اضغط إيقاف العروض', 'تصفّح التشكيلة', 'إيقاف العروض'),
  },
  {
    key: 'ae-ramadan-whatsapp-en', country: 'AE', season: 'ramadan', channel: 'whatsapp', language: 'en', category: 'promotional',
    body: wa('Ramadan Kareem from {{brand_name}}', 'Hello {{first_name|there}}, we wish you and your family a blessed month. Our Ramadan collection for iftar tables and gifting is ready. Use code {{offer_code}} until {{offer_end_date}}. Ramadan Kareem!', 'Reply with Stop offers to opt out', 'See the collection', 'Stop offers'),
  },
  {
    key: 'ae-ramadan-email-ar', country: 'AE', season: 'ramadan', channel: 'email', language: 'ar', category: 'promotional',
    body: {
      subject: 'رمضان كريم يا {{first_name|صديقنا}}',
      preheader: 'تشكيلة الإفطار والهدايا لشهر الخير',
      body: 'عزيزنا {{first_name|العميل}}،\n\nيجمعنا رمضان على موائد الإفطار ولحظات العطاء مع الأهل والأصدقاء. جمعنا لك أواني التقديم والفوانيس وعلب الهدايا في مكان واحد.\n\nاستخدم الرمز {{offer_code}} حتى {{offer_end_date}}: {{store_link}}\n\nكل عام وأنتم بخير،\nفريق {{brand_name}}',
    },
  },
  {
    key: 'ae-ramadan-email-en', country: 'AE', season: 'ramadan', channel: 'email', language: 'en', category: 'promotional',
    body: {
      subject: 'Ramadan Kareem, {{first_name|friend}}',
      preheader: 'Iftar serving pieces, lanterns and gift boxes',
      body: 'Dear {{first_name|friend}},\n\nRamadan brings families and friends together around the iftar table. We have gathered serving pieces, lanterns and gift boxes for the month in one place.\n\nUse code {{offer_code}} until {{offer_end_date}}: {{store_link}}\n\nRamadan Kareem,\nThe {{brand_name}} team',
    },
  },
  {
    key: 'ae-ramadan-sms-ar', country: 'AE', season: 'ramadan', channel: 'sms', language: 'ar', category: 'promotional',
    body: { body: 'رمضان كريم من {{brand_name}}. تشكيلة الإفطار والهدايا متوفرة الآن. الرمز {{offer_code}}. للإلغاء أرسل B إلى 7726' },
  },
  {
    key: 'ae-ramadan-push-ar', country: 'AE', season: 'ramadan', channel: 'push', language: 'ar', category: 'promotional',
    body: { title: 'رمضان كريم', body: 'جهّز مائدة الإفطار مع تشكيلتنا الجديدة. الرمز {{offer_code}} حتى {{offer_end_date}}.' },
  },
  // ------------------------------------------------------------ UAE: Eid al-Fitr
  {
    key: 'ae-eid-al-fitr-whatsapp-ar', country: 'AE', season: 'eid-al-fitr', channel: 'whatsapp', language: 'ar', category: 'promotional',
    body: wa('عيد مبارك من {{brand_name}}', 'عيدكم مبارك يا {{first_name|صديقنا}}! نتمنى لكم عيدًا سعيدًا مع الأهل والأحبة. تشكيلة ملابس وهدايا العيد بانتظارك، والرمز {{offer_code}} صالح حتى {{offer_end_date}}. عيدكم سعيد!', 'لإيقاف العروض اضغط إيقاف العروض', 'تسوّق للعيد', 'إيقاف العروض'),
  },
  {
    key: 'ae-eid-al-fitr-sms-en', country: 'AE', season: 'eid-al-fitr', channel: 'sms', language: 'en', category: 'promotional',
    body: { body: 'Eid Mubarak from {{brand_name}}! Eid outfits and gifts are in store. Code {{offer_code}}. To stop, send B to 7726' },
  },
  {
    key: 'ae-eid-al-fitr-social-ar', country: 'AE', season: 'eid-al-fitr', channel: 'social', language: 'ar', category: 'promotional',
    body: { body: 'عيد الفطر مبارك! كل عام وأنتم وأحبتكم بخير. شكرًا لأنكم جزء من عائلة {{brand_name}}. #عيد_مبارك' },
  },
  // ------------------------------------------------------------ UAE: National Day
  {
    key: 'ae-national-day-email-en', country: 'AE', season: 'national-day', channel: 'email', language: 'en', category: 'promotional',
    body: {
      subject: 'Celebrating UAE National Day together',
      preheader: 'Eid Al Etihad picks for the long weekend',
      body: 'Dear {{first_name|friend}},\n\nOn 2 December we celebrate the union of the Emirates and everyone who calls this country home. Enjoy our National Day picks for family outings and gatherings this long weekend.\n\nUse code {{offer_code}} until {{offer_end_date}}: {{store_link}}\n\nHappy National Day,\nThe {{brand_name}} team',
    },
  },
  {
    key: 'ae-national-day-social-ar', country: 'AE', season: 'national-day', channel: 'social', language: 'ar', category: 'promotional',
    body: { body: 'كل عام والإمارات بخير. نحتفل معكم بعيد الاتحاد ونفخر بأن نكون جزءًا من هذا الوطن المعطاء. #عيد_الاتحاد' },
  },
  {
    key: 'ae-national-day-sms-ar', country: 'AE', season: 'national-day', channel: 'sms', language: 'ar', category: 'promotional',
    body: { body: 'عيد اتحاد سعيد من {{brand_name}}! عروض عطلة عيد الاتحاد حتى {{offer_end_date}}. الرمز {{offer_code}}. للإلغاء أرسل B إلى 7726' },
  },
  // ------------------------------------------------------------ UAE: summer and back to school
  {
    key: 'ae-summer-landing-en', country: 'AE', season: 'summer', channel: 'landing_page', language: 'en', category: 'promotional',
    body: { headline: 'Stay cool this summer', body: 'Indoor games, travel essentials and home cooling picks for the hot months. Use code {{offer_code}} until {{offer_end_date}}.', buttonText: 'Shop summer', buttonUrl: SHOP },
  },
  {
    key: 'ae-back-to-school-email-ar', country: 'AE', season: 'back-to-school', channel: 'email', language: 'ar', category: 'promotional',
    body: {
      subject: 'استعد للعام الدراسي الجديد',
      preheader: 'الحقائب والقرطاسية وعلب الطعام في مكان واحد',
      body: 'مرحبًا {{first_name|بك}}،\n\nيبدأ العام الدراسي قريبًا. جهّز قائمة أطفالك دفعة واحدة: الحقائب والدفاتر والقرطاسية وزجاجات الماء وعلب الطعام.\n\nالرمز {{offer_code}} صالح حتى {{offer_end_date}}: {{store_link}}\n\nنتمنى لأطفالكم عامًا موفقًا،\nفريق {{brand_name}}',
    },
  },
  {
    key: 'ae-back-to-school-push-en', country: 'AE', season: 'back-to-school', channel: 'push', language: 'en', category: 'promotional',
    body: { title: 'Back to school, sorted', body: 'Bags, stationery and lunch boxes in one place. Code {{offer_code}} until {{offer_end_date}}.' },
  },
];

export function starterByKey(key: string): Starter | undefined {
  return STARTERS.find((starter) => starter.key === key);
}
