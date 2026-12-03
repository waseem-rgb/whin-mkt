// M09-06: starter journeys per country pack (India, UAE). Each starter is a ready draft: the trigger,
// waits, branches and message steps are set; the templates, segments and people are left "to fill"
// (placeholders: going live checks them). Words in EN / AR / HI. Message steps say whether they are
// marketing (consent needed; the Compliance guard blocks without it) or service. Waits keep the
// pack's quiet hours, and seasonal starters send at a time inside the pack's promotional window
// (WD-105). The post-purchase starter needs the WHIN-Finance link (ADR-0002: hidden behind a reason
// when it is not linked). Pure: the service adds the company's facts (country, date fields, links).
import type { Language } from '../../errors/messages.js';
import type { LoadedPack, LocalText } from '../country-packs/pack-types.js';
import { type Definition, layoutDefinition, type NodeType, type Trigger } from './journey-definition.js';

export const STARTER_KEYS = ['welcome', 'abandoned_enquiry', 'birthday', 'diwali', 'ramadan_eid', 'win_back', 'lead_nurture', 'post_purchase', 'review_request'] as const;
export type StarterKey = (typeof STARTER_KEYS)[number];
export type MessageCategory = 'marketing' | 'service';

const L = (en: string, ar: string, hi: string): LocalText => ({ en, ar, hi });

/** What a starter needs to know about the company to build its draft. */
export type StarterContext = {
  pack: LoadedPack;
  /** Active custom date fields (keys), for the birthday starter. */
  dateFields: string[];
  financeLinked: boolean;
  language: Language;
  /** Today in the company's time zone (YYYY-MM-DD), for the next season date. */
  today: string;
};

type StepSpec = { id: string; type: NodeType; config: Record<string, unknown>; category?: MessageCategory; note: LocalText };
type Built = { trigger: Trigger; entry: Definition['entry']; goal: Definition['goal']; steps: StepSpec[]; edges: Definition['edges'] };
type StarterSpec = {
  key: StarterKey;
  countries: string[];
  /** The pack holiday this starter is timed around. */
  season?: string;
  needsFinance?: boolean;
  name: LocalText;
  summary: LocalText;
  /** What the person still fills in before going live. */
  fill: LocalText[];
  /** What to expect (a range, never a promise). */
  expected: LocalText;
  build: (ctx: StarterContext) => Built;
};

const chain = (...ids: string[]) => ids.slice(1).map((to, index) => ({ from: ids[index]!, to }));
const wait = (amount: number, unit: 'hours' | 'days' = 'days') => ({ mode: 'duration', amount, unit, quietHours: true });
/** A send time two hours after the pack's promotional window opens (10:00 → 12:00 IST, 09:00 → 11:00 UAE). */
export function sendTimeOf(pack: LoadedPack): { time: string; window: string } {
  const promo = pack.quietHours.promotional ?? Object.values(pack.quietHours)[0];
  const [h = 10, m = 0] = (promo?.start ?? '10:00').split(':').map(Number);
  const time = `${String(Math.min(h + 2, 23)).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  return { time, window: promo ? `${promo.start}–${promo.end}` : '' };
}
const whatsapp = (ctx: StarterContext) => ({ language: ctx.language });

const NOTE = {
  marketingConsent: L('Marketing: sent only to people who agreed to it.', 'تسويقية: تُرسل فقط لمن وافق عليها.', 'मार्केटिंग: केवल उन्हें भेजा जाता है जिन्होंने सहमति दी है।'),
  service: L('Service: a reply to what the person asked for.', 'خدمة: رد على ما طلبه الشخص.', 'सेवा: व्यक्ति के अनुरोध का जवाब।'),
};

export const STARTERS: StarterSpec[] = [
  {
    key: 'welcome',
    countries: ['IN', 'AE'],
    name: L('Welcome series', 'سلسلة الترحيب', 'स्वागत शृंखला'),
    summary: L(
      'When someone fills in a form: a welcome email at once, then after 2 days a WhatsApp introduction if they opened it, or a reminder email if not.',
      'عندما يملأ شخص نموذجًا: بريد ترحيب فورًا، ثم بعد يومين تعريف عبر واتساب إن فتحه، أو بريد تذكير إن لم يفتحه.',
      'जब कोई फ़ॉर्म भरे: तुरंत स्वागत ईमेल, फिर 2 दिन बाद खोला हो तो व्हाट्सऐप परिचय, नहीं तो रिमाइंडर ईमेल।',
    ),
    fill: [
      L('The welcome email template (service)', 'قالب بريد الترحيب (خدمة)', 'स्वागत ईमेल टेम्पलेट (सेवा)'),
      L('The WhatsApp introduction template (marketing)', 'قالب التعريف عبر واتساب (تسويقي)', 'व्हाट्सऐप परिचय टेम्पलेट (मार्केटिंग)'),
      L('The reminder email template (marketing)', 'قالب بريد التذكير (تسويقي)', 'रिमाइंडर ईमेल टेम्पलेट (मार्केटिंग)'),
    ],
    expected: L(
      'Usually 40–60 % open the welcome email; 5–10 % of new contacts reply or buy within two weeks.',
      'عادةً يفتح 40–60 % بريد الترحيب، ويرد أو يشتري 5–10 % من الجهات الجديدة خلال أسبوعين.',
      'आम तौर पर 40–60 % स्वागत ईमेल खोलते हैं; 5–10 % नए संपर्क दो हफ़्तों में जवाब देते या ख़रीदते हैं।',
    ),
    build: (ctx) => ({
      trigger: { kind: 'form_submitted', formId: null },
      entry: { reEntry: 'never' },
      goal: { condition: { kind: 'event', event: 'purchase', happened: true } },
      steps: [
        { id: 'welcome', type: 'send_email', config: {}, category: 'service', note: L('Suggested words: "Thank you for your interest, {{first_name}}. Here is what happens next…"', 'نص مقترح: «شكرًا لاهتمامك يا {{first_name}}. إليك الخطوات التالية…»', 'सुझाए शब्द: "आपकी रुचि के लिए धन्यवाद, {{first_name}}। आगे क्या होगा…"') },
        { id: 'wait-2d', type: 'wait', config: wait(2), note: L('Two days to read the welcome email; quiet hours are kept.', 'يومان لقراءة بريد الترحيب، مع احترام ساعات الهدوء.', 'स्वागत ईमेल पढ़ने के लिए दो दिन; शांत घंटों का ध्यान रखा जाता है।') },
        { id: 'opened', type: 'branch', config: { condition: { kind: 'event', event: 'email_opened', happened: true } }, note: L('Did they open the welcome email?', 'هل فتح بريد الترحيب؟', 'क्या उन्होंने स्वागत ईमेल खोला?') },
        { id: 'intro', type: 'send_whatsapp', config: whatsapp(ctx), category: 'marketing', note: L('Suggested words: "Hello {{first_name}}, here are three favourites our customers love."', 'نص مقترح: «مرحبًا {{first_name}}، إليك ثلاثة منتجات يحبها عملاؤنا.»', 'सुझाए शब्द: "नमस्ते {{first_name}}, ये तीन चीज़ें हमारे ग्राहकों को बहुत पसंद हैं।"') },
        { id: 'reminder', type: 'send_email', config: {}, category: 'marketing', note: L('Suggested words: "Still thinking it over? Here is a short guide."', 'نص مقترح: «ما زلت تفكر؟ إليك دليلًا قصيرًا.»', 'सुझाए शब्द: "अभी सोच रहे हैं? यह छोटी गाइड देखें।"') },
      ],
      edges: [...chain('welcome', 'wait-2d', 'opened'), { from: 'opened', to: 'intro', branch: 'yes' }, { from: 'opened', to: 'reminder', branch: 'no' }],
    }),
  },
  {
    key: 'abandoned_enquiry',
    countries: ['IN', 'AE'],
    name: L('Abandoned enquiry follow-up', 'متابعة الاستفسار غير المكتمل', 'अधूरी पूछताछ का फ़ॉलो-अप'),
    summary: L(
      'Someone visits the enquiry or quote page but sends no form: a day later an email, then a WhatsApp nudge two days after that if they still have not asked.',
      'يزور شخص صفحة الاستفسار أو عرض السعر ولا يرسل النموذج: بعد يوم بريد، ثم تذكير واتساب بعد يومين إن لم يسأل بعد.',
      'कोई पूछताछ या कोटेशन पेज देखे पर फ़ॉर्म न भेजे: एक दिन बाद ईमेल, फिर दो दिन बाद भी न पूछे तो व्हाट्सऐप।',
    ),
    fill: [
      L('The enquiry or quote page', 'صفحة الاستفسار أو عرض السعر', 'पूछताछ या कोटेशन पेज'),
      L('The follow-up email template (marketing)', 'قالب بريد المتابعة (تسويقي)', 'फ़ॉलो-अप ईमेल टेम्पलेट (मार्केटिंग)'),
      L('The WhatsApp nudge template (marketing)', 'قالب تذكير واتساب (تسويقي)', 'व्हाट्सऐप रिमाइंडर टेम्पलेट (मार्केटिंग)'),
    ],
    expected: L('Brings back about 5–15 % of people who left the enquiry page.', 'يعيد نحو 5–15 % ممن غادروا صفحة الاستفسار.', 'पूछताछ पेज छोड़ने वालों में से लगभग 5–15 % लौट आते हैं।'),
    build: (ctx) => ({
      trigger: { kind: 'page_visit', pageId: null },
      entry: { reEntry: 'after_days', days: 30 },
      goal: { condition: { kind: 'event', event: 'form_submitted', happened: true } },
      steps: [
        { id: 'wait-1d', type: 'wait', config: wait(1), note: L('Give them a day to come back on their own.', 'امنحه يومًا ليعود بنفسه.', 'उन्हें ख़ुद लौटने के लिए एक दिन दें।') },
        { id: 'asked', type: 'branch', config: { condition: { kind: 'event', event: 'form_submitted', happened: true } }, note: L('Did they send the enquiry form after all?', 'هل أرسل نموذج الاستفسار في النهاية؟', 'क्या उन्होंने आख़िर में पूछताछ फ़ॉर्म भेजा?') },
        { id: 'done', type: 'exit', config: {}, note: L('They asked: nothing more to send.', 'لقد سأل: لا حاجة لإرسال المزيد.', 'उन्होंने पूछ लिया: और कुछ भेजने की ज़रूरत नहीं।') },
        { id: 'follow-up', type: 'send_email', config: {}, category: 'marketing', note: L('Suggested words: "Need help choosing? Reply and we will call you back."', 'نص مقترح: «تحتاج مساعدة في الاختيار؟ رد علينا وسنتصل بك.»', 'सुझाए शब्द: "चुनने में मदद चाहिए? जवाब दें, हम आपको कॉल करेंगे।"') },
        { id: 'wait-2d', type: 'wait', config: wait(2), note: L('Two more days; quiet hours are kept.', 'يومان آخران، مع احترام ساعات الهدوء.', 'दो दिन और; शांत घंटों का ध्यान रखा जाता है।') },
        { id: 'nudge', type: 'send_whatsapp', config: whatsapp(ctx), category: 'marketing', note: L('Suggested words: "Hello {{first_name}}, can we help with your enquiry?"', 'نص مقترح: «مرحبًا {{first_name}}، هل نساعدك في استفسارك؟»', 'सुझाए शब्द: "नमस्ते {{first_name}}, क्या हम आपकी पूछताछ में मदद करें?"') },
      ],
      edges: [...chain('wait-1d', 'asked'), { from: 'asked', to: 'done', branch: 'yes' }, { from: 'asked', to: 'follow-up', branch: 'no' }, ...chain('follow-up', 'wait-2d', 'nudge')],
    }),
  },
  {
    key: 'birthday',
    countries: ['IN', 'AE'],
    name: L('Birthday or anniversary', 'عيد الميلاد أو الذكرى السنوية', 'जन्मदिन या सालगिरह'),
    summary: L(
      'On the contact\'s birthday or anniversary, a greeting on WhatsApp at the set time, and a tag so you can count who got it.',
      'في يوم ميلاد العميل أو ذكراه السنوية، تهنئة عبر واتساب في الوقت المحدد، ووسم لتعرف من وصلته.',
      'संपर्क के जन्मदिन या सालगिरह पर तय समय पर व्हाट्सऐप बधाई, और एक टैग ताकि आप गिन सकें किसे मिली।',
    ),
    fill: [
      L('The date field (Birthday or Anniversary)', 'حقل التاريخ (الميلاد أو الذكرى)', 'तारीख़ का फ़ील्ड (जन्मदिन या सालगिरह)'),
      L('The greeting template (marketing)', 'قالب التهنئة (تسويقي)', 'बधाई टेम्पलेट (मार्केटिंग)'),
    ],
    expected: L('Greetings are read by 70–90 % on WhatsApp; a small offer in them often brings 3–8 % of people back.', 'يقرأ 70–90 % التهاني على واتساب، وعرض صغير فيها يعيد غالبًا 3–8 % من الأشخاص.', 'व्हाट्सऐप पर 70–90 % बधाई पढ़ते हैं; उसमें छोटा ऑफ़र अक्सर 3–8 % लोगों को वापस लाता है।'),
    build: (ctx) => {
      const field = ctx.dateFields.find((key) => key === 'birthday') ?? ctx.dateFields.find((key) => /birth|anniv/.test(key)) ?? null;
      const { time } = sendTimeOf(ctx.pack);
      return {
        trigger: { kind: 'date', field, offsetDays: 0, time },
        entry: { reEntry: 'after_days', days: 300 },
        goal: null,
        steps: [
          { id: 'greeting', type: 'send_whatsapp', config: whatsapp(ctx), category: 'marketing', note: L('Suggested words: "Happy birthday, {{first_name}}! A small gift from us: {{offer_code}}."', 'نص مقترح: «عيد ميلاد سعيد يا {{first_name}}! هدية صغيرة منا: {{offer_code}}.»', 'सुझाए शब्द: "जन्मदिन मुबारक, {{first_name}}! हमारी ओर से छोटा तोहफ़ा: {{offer_code}}।"') },
          { id: 'tag', type: 'tag', config: { add: ['birthday-greeted'], remove: [], rescore: false }, note: L('Marks who got the greeting this year.', 'يحدد من وصلته التهنئة هذا العام.', 'इस साल किसे बधाई मिली, यह दर्ज करता है।') },
        ],
        edges: chain('greeting', 'tag'),
      };
    },
  },
  {
    key: 'diwali',
    countries: ['IN'],
    season: 'diwali',
    name: L('Diwali offers', 'عروض ديوالي', 'दिवाली ऑफ़र'),
    summary: L(
      'People who join your Diwali segment get the festive offer on WhatsApp at a good time of day, and an email reminder three days later if they did not click.',
      'من ينضم إلى شريحة ديوالي يتلقى العرض الاحتفالي عبر واتساب في وقت مناسب من اليوم، وتذكيرًا بالبريد بعد ثلاثة أيام إن لم ينقر.',
      'जो आपके दिवाली सेगमेंट में जुड़ते हैं उन्हें दिन के अच्छे समय पर व्हाट्सऐप पर त्योहारी ऑफ़र, और क्लिक न करें तो तीन दिन बाद ईमेल रिमाइंडर।',
    ),
    fill: [
      L('The Diwali segment', 'شريحة ديوالي', 'दिवाली सेगमेंट'),
      L('The WhatsApp offer template and its offer code (marketing)', 'قالب عرض واتساب ورمز العرض (تسويقي)', 'व्हाट्सऐप ऑफ़र टेम्पलेट और ऑफ़र कोड (मार्केटिंग)'),
      L('The reminder email template (marketing)', 'قالب بريد التذكير (تسويقي)', 'रिमाइंडर ईमेल टेम्पलेट (मार्केटिंग)'),
    ],
    expected: L('Festive offers on WhatsApp are often clicked by 10–25 %; plan for most orders in the week before Diwali.', 'غالبًا ينقر 10–25 % على العروض الاحتفالية عبر واتساب؛ توقّع معظم الطلبات في الأسبوع الذي يسبق ديوالي.', 'व्हाट्सऐप पर त्योहारी ऑफ़र पर अक्सर 10–25 % क्लिक करते हैं; ज़्यादातर ऑर्डर दिवाली से पहले वाले हफ़्ते में आते हैं।'),
    build: (ctx) => seasonal(ctx, 'festive'),
  },
  {
    key: 'ramadan_eid',
    countries: ['AE'],
    season: 'ramadan',
    name: L('Ramadan and Eid greetings', 'تهاني رمضان والعيد', 'रमज़ान और ईद की बधाई'),
    summary: L(
      'People who join your Ramadan segment get a Ramadan greeting with your offer at a calm time of day (inside the promotional hours, never at iftar), and an email reminder before Eid if they did not click.',
      'من ينضم إلى شريحة رمضان يتلقى تهنئة رمضانية مع عرضك في وقت هادئ من اليوم (ضمن ساعات الترويج، وليس وقت الإفطار)، وتذكيرًا بالبريد قبل العيد إن لم ينقر.',
      'जो आपके रमज़ान सेगमेंट में जुड़ते हैं उन्हें दिन के शांत समय पर (प्रचार के घंटों में, इफ़्तार के समय कभी नहीं) आपके ऑफ़र के साथ रमज़ान की बधाई, और क्लिक न करें तो ईद से पहले ईमेल रिमाइंडर।',
    ),
    fill: [
      L('The Ramadan segment', 'شريحة رمضان', 'रमज़ान सेगमेंट'),
      L('The WhatsApp greeting template and its offer code (marketing)', 'قالب تهنئة واتساب ورمز العرض (تسويقي)', 'व्हाट्सऐप बधाई टेम्पलेट और ऑफ़र कोड (मार्केटिंग)'),
      L('The Eid reminder email template (marketing)', 'قالب بريد تذكير العيد (تسويقي)', 'ईद रिमाइंडर ईमेल टेम्पलेट (मार्केटिंग)'),
    ],
    expected: L('Ramadan greetings are widely read; offers do best in the last ten days before Eid.', 'تُقرأ تهاني رمضان على نطاق واسع، وتنجح العروض أكثر في الأيام العشرة الأخيرة قبل العيد.', 'रमज़ान की बधाई ख़ूब पढ़ी जाती है; ऑफ़र ईद से पहले के आख़िरी दस दिनों में सबसे अच्छे चलते हैं।'),
    build: (ctx) => seasonal(ctx, 'ramadan'),
  },
  {
    key: 'win_back',
    countries: ['IN', 'AE'],
    name: L('Win back quiet customers', 'استعادة العملاء الغائبين', 'शांत ग्राहकों को वापस लाएँ'),
    summary: L(
      'Customers who join a "no purchase in 90 days" segment get a we-miss-you email; if they still have not bought a week later, a WhatsApp offer, and they are tagged.',
      'العملاء الذين ينضمون إلى شريحة «لا شراء منذ 90 يومًا» يتلقون بريد «اشتقنا إليك»، وإن لم يشتروا بعد أسبوع يصلهم عرض واتساب ويُوسمون.',
      'जो ग्राहक "90 दिनों से कोई ख़रीद नहीं" सेगमेंट में आते हैं उन्हें "हमें आपकी याद आई" ईमेल; हफ़्ते भर बाद भी न ख़रीदें तो व्हाट्सऐप ऑफ़र और एक टैग।',
    ),
    fill: [
      L('The "no purchase in 90 days" segment', 'شريحة «لا شراء منذ 90 يومًا»', '"90 दिनों से कोई ख़रीद नहीं" सेगमेंट'),
      L('The we-miss-you email template (marketing)', 'قالب بريد «اشتقنا إليك» (تسويقي)', '"हमें आपकी याद आई" ईमेल टेम्पलेट (मार्केटिंग)'),
      L('The WhatsApp offer template (marketing)', 'قالب عرض واتساب (تسويقي)', 'व्हाट्सऐप ऑफ़र टेम्पलेट (मार्केटिंग)'),
    ],
    expected: L('Typically 3–10 % of quiet customers buy again.', 'عادةً يشتري 3–10 % من العملاء الغائبين مرة أخرى.', 'आम तौर पर 3–10 % शांत ग्राहक फिर से ख़रीदते हैं।'),
    build: (ctx) => ({
      trigger: { kind: 'segment_joined', segmentId: null },
      entry: { reEntry: 'after_days', days: 90 },
      goal: { condition: { kind: 'event', event: 'purchase', happened: true } },
      steps: [
        { id: 'miss-you', type: 'send_email', config: {}, category: 'marketing', note: L('Suggested words: "We miss you, {{first_name}}. Here is what is new since your last visit."', 'نص مقترح: «اشتقنا إليك يا {{first_name}}. إليك الجديد منذ زيارتك الأخيرة.»', 'सुझाए शब्द: "हमें आपकी याद आई, {{first_name}}। आपकी पिछली ख़रीद के बाद क्या नया है, देखें।"') },
        { id: 'wait-7d', type: 'wait', config: wait(7), note: L('A week to come back on their own.', 'أسبوع ليعود بنفسه.', 'ख़ुद लौटने के लिए एक हफ़्ता।') },
        { id: 'bought', type: 'branch', config: { condition: { kind: 'event', event: 'purchase', happened: true } }, note: L('Did they buy since the email?', 'هل اشترى منذ البريد؟', 'क्या ईमेल के बाद उन्होंने ख़रीदा?') },
        { id: 'offer', type: 'send_whatsapp', config: whatsapp(ctx), category: 'marketing', note: L('Suggested words: "A welcome-back offer for you: {{offer_code}} until {{offer_end_date}}."', 'نص مقترح: «عرض عودة خاص بك: {{offer_code}} حتى {{offer_end_date}}.»', 'सुझाए शब्द: "आपके लिए वापसी ऑफ़र: {{offer_code}}, {{offer_end_date}} तक।"') },
        { id: 'tag', type: 'tag', config: { add: ['win-back-tried'], remove: [], rescore: true }, note: L('Marks who got the win-back offer.', 'يحدد من وصله عرض الاستعادة.', 'किसे वापसी ऑफ़र मिला, यह दर्ज करता है।') },
      ],
      edges: [...chain('miss-you', 'wait-7d', 'bought'), { from: 'bought', to: 'offer', branch: 'no' }, ...chain('offer', 'tag')],
    }),
  },
  {
    key: 'lead_nurture',
    countries: ['IN', 'AE'],
    name: L('Lead nurture after a form', 'رعاية العميل المحتمل بعد النموذج', 'फ़ॉर्म के बाद लीड की देखभाल'),
    summary: L(
      'After a form, a helpful email; three days later, people with a score of 50 or more go to a salesperson with a call task, the others get a second email.',
      'بعد النموذج، بريد مفيد؛ وبعد ثلاثة أيام يُحال من تبلغ نقاطه 50 أو أكثر إلى مندوب مبيعات مع مهمة اتصال، ويتلقى الآخرون بريدًا ثانيًا.',
      'फ़ॉर्म के बाद एक उपयोगी ईमेल; तीन दिन बाद 50 या ज़्यादा स्कोर वाले कॉल टास्क के साथ सेल्सपर्सन को, बाक़ी को दूसरा ईमेल।',
    ),
    fill: [
      L('The first and second email templates (marketing)', 'قالبا البريد الأول والثاني (تسويقي)', 'पहला और दूसरा ईमेल टेम्पलेट (मार्केटिंग)'),
      L('The salesperson who gets the lead', 'مندوب المبيعات الذي يتسلم العميل', 'लीड पाने वाला सेल्सपर्सन'),
    ],
    expected: L('About 10–20 % of form leads reach a score of 50 within a week.', 'نحو 10–20 % من عملاء النماذج يبلغون 50 نقطة خلال أسبوع.', 'लगभग 10–20 % फ़ॉर्म लीड एक हफ़्ते में 50 स्कोर तक पहुँचती हैं।'),
    build: () => ({
      trigger: { kind: 'form_submitted', formId: null },
      entry: { reEntry: 'after_exit' },
      goal: { condition: { kind: 'score', op: 'gte', value: 80 } },
      steps: [
        { id: 'helpful', type: 'send_email', config: {}, category: 'marketing', note: L('Suggested words: "Three things people ask us before they buy."', 'نص مقترح: «ثلاثة أسئلة يطرحها الناس قبل الشراء.»', 'सुझाए शब्द: "ख़रीदने से पहले लोग हमसे ये तीन बातें पूछते हैं।"') },
        { id: 'wait-3d', type: 'wait', config: wait(3), note: L('Three days for the score to build up.', 'ثلاثة أيام لتتراكم النقاط.', 'स्कोर बनने के लिए तीन दिन।') },
        { id: 'hot', type: 'branch', config: { condition: { kind: 'score', op: 'gte', value: 50 } }, note: L('Is the lead score 50 or more?', 'هل نقاط العميل 50 أو أكثر؟', 'क्या लीड स्कोर 50 या ज़्यादा है?') },
        { id: 'owner', type: 'assign_owner', config: {}, note: L('Choose the salesperson who follows up.', 'اختر مندوب المبيعات الذي يتابع.', 'फ़ॉलो-अप करने वाला सेल्सपर्सन चुनें।') },
        { id: 'call', type: 'create_task', config: { title: 'Call {name} about their enquiry', dueInDays: 1, ownerId: null }, note: L('A call task for tomorrow.', 'مهمة اتصال للغد.', 'कल के लिए कॉल टास्क।') },
        { id: 'second', type: 'send_email', config: {}, category: 'marketing', note: L('Suggested words: "Customer stories you might like."', 'نص مقترح: «قصص عملاء قد تعجبك.»', 'सुझाए शब्द: "ग्राहकों की कहानियाँ जो आपको पसंद आ सकती हैं।"') },
      ],
      edges: [...chain('helpful', 'wait-3d', 'hot'), { from: 'hot', to: 'owner', branch: 'yes' }, ...chain('owner', 'call'), { from: 'hot', to: 'second', branch: 'no' }],
    }),
  },
  {
    key: 'post_purchase',
    countries: ['IN', 'AE'],
    needsFinance: true,
    name: L('After a purchase (WHIN-Finance)', 'بعد الشراء (WHIN-Finance)', 'ख़रीद के बाद (WHIN-Finance)'),
    summary: L(
      'When an invoice is posted in WHIN-Finance: a thank-you email two days later, then a care-tips email a week after.',
      'عند ترحيل فاتورة في WHIN-Finance: بريد شكر بعد يومين، ثم بريد نصائح العناية بعد أسبوع.',
      'जब WHIN-Finance में इनवॉइस पोस्ट हो: दो दिन बाद धन्यवाद ईमेल, फिर एक हफ़्ते बाद देखभाल के सुझाव वाला ईमेल।',
    ),
    fill: [
      L('The thank-you email template (service)', 'قالب بريد الشكر (خدمة)', 'धन्यवाद ईमेल टेम्पलेट (सेवा)'),
      L('The care-tips email template (marketing)', 'قالب بريد نصائح العناية (تسويقي)', 'देखभाल सुझाव ईमेल टेम्पलेट (मार्केटिंग)'),
    ],
    expected: L('Thank-you emails are opened by 50–70 %; care tips bring 2–5 % repeat orders.', 'يفتح 50–70 % بريد الشكر، وتجلب نصائح العناية 2–5 % طلبات متكررة.', 'धन्यवाद ईमेल 50–70 % खोलते हैं; देखभाल सुझाव 2–5 % दोबारा ऑर्डर लाते हैं।'),
    build: () => ({
      trigger: { kind: 'purchase', source: 'finance', minAmount: null },
      entry: { reEntry: 'after_exit' },
      goal: null,
      steps: [
        { id: 'wait-2d', type: 'wait', config: wait(2), note: L('Two days after the invoice.', 'يومان بعد الفاتورة.', 'इनवॉइस के दो दिन बाद।') },
        { id: 'thanks', type: 'send_email', config: {}, category: 'service', note: L('Suggested words: "Thank you for your order, {{first_name}}. Here is how to reach us."', 'نص مقترح: «شكرًا على طلبك يا {{first_name}}. إليك طريقة التواصل معنا.»', 'सुझाए शब्द: "आपके ऑर्डर के लिए धन्यवाद, {{first_name}}। हमसे ऐसे संपर्क करें।"') },
        { id: 'wait-7d', type: 'wait', config: wait(7), note: L('A week to use the product.', 'أسبوع لاستخدام المنتج.', 'प्रोडक्ट इस्तेमाल करने के लिए एक हफ़्ता।') },
        { id: 'care', type: 'send_email', config: {}, category: 'marketing', note: L('Suggested words: "Care tips for your new purchase."', 'نص مقترح: «نصائح العناية بمشترياتك الجديدة.»', 'सुझाए शब्द: "आपकी नई ख़रीद की देखभाल के सुझाव।"') },
      ],
      edges: chain('wait-2d', 'thanks', 'wait-7d', 'care'),
    }),
  },
  {
    key: 'review_request',
    countries: ['IN', 'AE'],
    name: L('Review request', 'طلب تقييم', 'रिव्यू का अनुरोध'),
    summary: L(
      'Five days after a purchase, ask for a review on WhatsApp; if there is no reply in three days, one email reminder.',
      'بعد خمسة أيام من الشراء، اطلب تقييمًا عبر واتساب، وإن لم يرد خلال ثلاثة أيام، تذكير واحد بالبريد.',
      'ख़रीद के पाँच दिन बाद व्हाट्सऐप पर रिव्यू माँगें; तीन दिन में जवाब न आए तो एक ईमेल रिमाइंडर।',
    ),
    fill: [
      L('The WhatsApp review request template (marketing)', 'قالب طلب التقييم عبر واتساب (تسويقي)', 'व्हाट्सऐप रिव्यू अनुरोध टेम्पलेट (मार्केटिंग)'),
      L('The reminder email template (marketing)', 'قالب بريد التذكير (تسويقي)', 'रिमाइंडर ईमेल टेम्पलेट (मार्केटिंग)'),
    ],
    expected: L('Usually 5–15 % of buyers leave a review when asked.', 'عادةً يترك 5–15 % من المشترين تقييمًا عند الطلب.', 'आम तौर पर पूछने पर 5–15 % ख़रीदार रिव्यू देते हैं।'),
    build: (ctx) => ({
      trigger: { kind: 'purchase', source: 'any', minAmount: null },
      entry: { reEntry: 'after_days', days: 60 },
      goal: null,
      steps: [
        { id: 'wait-5d', type: 'wait', config: wait(5), note: L('Five days to try the product.', 'خمسة أيام لتجربة المنتج.', 'प्रोडक्ट आज़माने के लिए पाँच दिन।') },
        { id: 'ask', type: 'send_whatsapp', config: whatsapp(ctx), category: 'marketing', note: L('Suggested words: "How do you like it, {{first_name}}? A short review helps others choose."', 'نص مقترح: «ما رأيك يا {{first_name}}؟ تقييم قصير يساعد الآخرين على الاختيار.»', 'सुझाए शब्द: "कैसा लगा, {{first_name}}? छोटा-सा रिव्यू दूसरों को चुनने में मदद करता है।"') },
        { id: 'wait-3d', type: 'wait', config: wait(3), note: L('Three days for a reply.', 'ثلاثة أيام للرد.', 'जवाब के लिए तीन दिन।') },
        { id: 'replied', type: 'branch', config: { condition: { kind: 'event', event: 'whatsapp_replied', happened: true } }, note: L('Did they reply on WhatsApp?', 'هل ردّ عبر واتساب؟', 'क्या उन्होंने व्हाट्सऐप पर जवाब दिया?') },
        { id: 'reminder', type: 'send_email', config: {}, category: 'marketing', note: L('Suggested words: "One minute to tell us how we did?"', 'نص مقترح: «دقيقة واحدة لتخبرنا برأيك؟»', 'सुझाए शब्द: "एक मिनट में बताएँ हमने कैसा किया?"') },
      ],
      edges: [...chain('wait-5d', 'ask', 'wait-3d', 'replied'), { from: 'replied', to: 'reminder', branch: 'no' }],
    }),
  },
];

/** Diwali / Ramadan: wait until a calm time inside the pack's promotional window, then the offer. */
function seasonal(ctx: StarterContext, kind: 'festive' | 'ramadan'): Built {
  const { time } = sendTimeOf(ctx.pack);
  const ramadan = kind === 'ramadan';
  return {
    trigger: { kind: 'segment_joined', segmentId: null },
    entry: { reEntry: 'after_days', days: 300 },
    goal: { condition: { kind: 'event', event: 'purchase', happened: true } },
    steps: [
      {
        id: 'good-time',
        type: 'wait',
        config: { mode: 'until', time, quietHours: true },
        note: ramadan
          ? L(`Waits until ${time}: inside the promotional hours of the country pack, well before iftar.`, `ينتظر حتى ${time}: ضمن ساعات الترويج في حزمة الدولة، وقبل الإفطار بوقت كافٍ.`, `${time} तक रुकता है: कंट्री पैक के प्रचार घंटों में, इफ़्तार से काफ़ी पहले।`)
          : L(`Waits until ${time}: inside the promotional hours of the country pack.`, `ينتظر حتى ${time}: ضمن ساعات الترويج في حزمة الدولة.`, `${time} तक रुकता है: कंट्री पैक के प्रचार घंटों में।`),
      },
      {
        id: 'offer',
        type: 'send_whatsapp',
        config: whatsapp(ctx),
        category: 'marketing',
        note: ramadan
          ? L('Suggested words: "Ramadan Kareem, {{first_name}}. Our Ramadan offer: {{offer_code}} until {{offer_end_date}}."', 'نص مقترح: «رمضان كريم يا {{first_name}}. عرضنا الرمضاني: {{offer_code}} حتى {{offer_end_date}}.»', 'सुझाए शब्द: "रमज़ान करीम, {{first_name}}। हमारा रमज़ान ऑफ़र: {{offer_code}}, {{offer_end_date}} तक।"')
          : L('Suggested words: "Happy Diwali, {{first_name}}! Festive offer: {{offer_code}} until {{offer_end_date}}."', 'نص مقترح: «ديوالي سعيد يا {{first_name}}! عرض الموسم: {{offer_code}} حتى {{offer_end_date}}.»', 'सुझाए शब्द: "दिवाली की शुभकामनाएँ, {{first_name}}! त्योहारी ऑफ़र: {{offer_code}}, {{offer_end_date}} तक।"'),
      },
      { id: 'wait-3d', type: 'wait', config: wait(3), note: L('Three days; quiet hours are kept.', 'ثلاثة أيام، مع احترام ساعات الهدوء.', 'तीन दिन; शांत घंटों का ध्यान रखा जाता है।') },
      { id: 'clicked', type: 'branch', config: { condition: { kind: 'event', event: 'whatsapp_clicked', happened: true } }, note: L('Did they tap the offer?', 'هل نقر على العرض؟', 'क्या उन्होंने ऑफ़र पर टैप किया?') },
      {
        id: 'reminder',
        type: 'send_email',
        config: {},
        category: 'marketing',
        note: ramadan
          ? L('Suggested words: "Eid is close: your offer ends soon."', 'نص مقترح: «العيد قريب: ينتهي عرضك قريبًا.»', 'सुझाए शब्द: "ईद क़रीब है: आपका ऑफ़र जल्द ख़त्म होगा।"')
          : L('Suggested words: "Diwali is close: your offer ends soon."', 'نص مقترح: «ديوالي قريب: ينتهي عرضك قريبًا.»', 'सुझाए शब्द: "दिवाली क़रीब है: आपका ऑफ़र जल्द ख़त्म होगा।"'),
      },
    ],
    edges: [...chain('good-time', 'offer', 'wait-3d', 'clicked'), { from: 'clicked', to: 'reminder', branch: 'no' }],
  };
}

export function starterOf(key: string): StarterSpec | null {
  return STARTERS.find((starter) => starter.key === key) ?? null;
}

export function startersFor(country: string): StarterSpec[] {
  return STARTERS.filter((starter) => starter.countries.includes(country));
}

/** The next dates of the starter's season in the pack (from today on), or null. */
export function seasonOf(spec: StarterSpec, pack: LoadedPack, today: string, language: Language): { name: string; startsOn: string; endsOn: string; approximate: boolean } | null {
  if (!spec.season) return null;
  const holiday = pack.holidays.find((item) => item.id === spec.season);
  const next = holiday?.dates.filter((date) => (date.end ?? date.start) >= today).sort((a, b) => a.start.localeCompare(b.start))[0];
  if (!holiday || !next) return null;
  return { name: holiday.name[language], startsOn: next.start, endsOn: next.end ?? next.start, approximate: next.approximate };
}

/** The draft a starter makes: its definition (laid out for the canvas), each step's note and category. */
export function buildStarter(spec: StarterSpec, ctx: StarterContext): { definition: Definition; notes: Record<string, string>; categories: Record<string, MessageCategory>; fill: string[] } {
  const built = spec.build(ctx);
  const definition = layoutDefinition({
    trigger: built.trigger,
    entry: built.entry,
    goal: built.goal,
    start: built.steps[0]?.id ?? null,
    nodes: built.steps.map((step) => ({ id: step.id, type: step.type, position: { x: 0, y: 0 }, config: step.config })),
    edges: built.edges,
  });
  const notes: Record<string, string> = {};
  const categories: Record<string, MessageCategory> = {};
  for (const step of built.steps) {
    notes[step.id] = step.note[ctx.language];
    if (step.category) {
      categories[step.id] = step.category;
      notes[step.id] = `${notes[step.id]} ${(step.category === 'marketing' ? NOTE.marketingConsent : NOTE.service)[ctx.language]}`;
    }
  }
  return { definition, notes, categories, fill: spec.fill.map((item) => item[ctx.language]) };
}

/** The gallery's view of one starter (in the person's language). */
export function starterView(spec: StarterSpec, ctx: StarterContext) {
  const built = spec.build(ctx);
  const messages = built.steps.filter((step) => step.category);
  return {
    key: spec.key,
    name: spec.name[ctx.language],
    summary: spec.summary[ctx.language],
    expected: spec.expected[ctx.language],
    fill: spec.fill.map((item) => item[ctx.language]),
    trigger: built.trigger.kind,
    steps: built.steps.map((step) => ({ type: step.type, category: step.category ?? null })),
    marketing: messages.filter((step) => step.category === 'marketing').length,
    service: messages.filter((step) => step.category === 'service').length,
    season: seasonOf(spec, ctx.pack, ctx.today, ctx.language),
    sendTime: spec.season ? sendTimeOf(ctx.pack) : null,
    needsFinance: Boolean(spec.needsFinance),
    available: !spec.needsFinance || ctx.financeLinked,
  };
}

export function starterName(spec: StarterSpec, language: Language): string {
  return spec.name[language];
}

export function starterSummary(spec: StarterSpec, language: Language): string {
  return spec.summary[language];
}
