// M00-07: the sentence for every reason code the rules engine can give, in English, Arabic and Hindi.
// `{name}` is replaced by the reason's parameter of that name. Parameters that are words
// (a consent purpose, a jurisdiction, a message category) are shown in the reader's language:
// purposes and jurisdictions from the pack's labels, categories from CATEGORY_LABELS below.
import type { Language } from '../../errors/messages.js';
import type { Category, LocalText } from './pack-types.js';

export const CATEGORY_LABELS: Record<Category, LocalText> = {
  promotional: { en: 'promotional', ar: 'ترويجية', hi: 'प्रचार' },
  transactional: { en: 'transactional', ar: 'معاملات', hi: 'लेन-देन' },
  service: { en: 'service', ar: 'خدمة', hi: 'सेवा' },
  'service-explicit': { en: 'service (explicit consent)', ar: 'خدمة (بموافقة صريحة)', hi: 'सेवा (स्पष्ट सहमति)' },
  'service-implicit': { en: 'service (implicit)', ar: 'خدمة (ضمنية)', hi: 'सेवा (निहित)' },
  marketing: { en: 'marketing', ar: 'تسويق', hi: 'मार्केटिंग' },
  utility: { en: 'utility', ar: 'خدمية', hi: 'यूटिलिटी' },
  authentication: { en: 'authentication', ar: 'مصادقة', hi: 'प्रमाणीकरण' },
};

const REASON_MESSAGES = {
  consent_missing: {
    en: 'There is no consent from this person for {purpose}.',
    ar: 'لا توجد موافقة من هذا الشخص على {purpose}.',
    hi: 'इस व्यक्ति से {purpose} के लिए सहमति नहीं है।',
  },
  consent_withdrawn: {
    en: 'This person has withdrawn consent for {purpose}.',
    ar: 'سحب هذا الشخص موافقته على {purpose}.',
    hi: 'इस व्यक्ति ने {purpose} के लिए अपनी सहमति वापस ले ली है।',
  },
  marketing_objection: {
    en: 'This person has objected to {purpose}.',
    ar: 'اعترض هذا الشخص على {purpose}.',
    hi: 'इस व्यक्ति ने {purpose} पर आपत्ति जताई है।',
  },
  jurisdiction_rules_apply: {
    en: 'Your company is in {jurisdiction}: its own data protection law also applies. Check with your advisor.',
    ar: 'شركتك مسجّلة في {jurisdiction}: ينطبق أيضًا قانون حماية البيانات الخاص بها. راجع مستشارك.',
    hi: 'आपकी कंपनी {jurisdiction} में है: वहाँ का अपना डेटा संरक्षण कानून भी लागू होता है। अपने सलाहकार से पुष्टि करें।',
  },
  registration_ids_missing: {
    en: 'Registered {registry} details are missing: {missing}.',
    ar: 'بيانات التسجيل في {registry} ناقصة: {missing}.',
    hi: '{registry} पंजीकरण का विवरण नहीं दिया गया है: {missing}।',
  },
  dnd_registered: {
    en: 'This number is on the {registry} do-not-disturb list, so promotional messages cannot be sent to it.',
    ar: 'هذا الرقم مسجّل في قائمة {registry} لعدم الإزعاج، لذلك لا يمكن إرسال رسائل ترويجية إليه.',
    hi: 'यह नंबर {registry} की "परेशान न करें" सूची में है, इसलिए इस पर प्रचार संदेश नहीं भेजे जा सकते।',
  },
  dnd_status_unknown: {
    en: 'This number has not been checked against the {registry} do-not-disturb list yet.',
    ar: 'لم يتم التحقق بعد من هذا الرقم في قائمة {registry} لعدم الإزعاج.',
    hi: 'इस नंबर की जाँच अभी तक {registry} की "परेशान न करें" सूची से नहीं की गई है।',
  },
  sender_id_missing: {
    en: 'The SMS sender name is missing.',
    ar: 'اسم مرسل الرسالة النصية غير موجود.',
    hi: 'SMS भेजने वाले का नाम नहीं दिया गया है।',
  },
  sender_prefix_missing: {
    en: 'Promotional SMS sender names must start with "{prefix}".',
    ar: 'يجب أن يبدأ اسم مرسل الرسائل النصية الترويجية بـ "{prefix}".',
    hi: 'प्रचार SMS भेजने वाले का नाम "{prefix}" से शुरू होना चाहिए।',
  },
  sender_id_too_long: {
    en: 'The SMS sender name has {length} characters; the most allowed is {maxLength}, including the prefix.',
    ar: 'اسم مرسل الرسالة النصية طويل جدًا (عدد الأحرف: {length})؛ الحد الأقصى المسموح به مع البادئة: {maxLength}.',
    hi: 'SMS भेजने वाले के नाम में {length} अक्षर हैं; उपसर्ग सहित अधिकतम {maxLength} अक्षरों की अनुमति है।',
  },
  opt_out_text_missing: {
    en: 'Promotional messages must tell people how to opt out (for example: {examples}).',
    ar: 'يجب أن توضّح الرسائل الترويجية طريقة إلغاء الاشتراك (مثلًا: {examples}).',
    hi: 'प्रचार संदेशों में यह बताना ज़रूरी है कि सदस्यता कैसे छोड़ें (उदाहरण: {examples})।',
  },
  local_entity_required: {
    en: 'Promotional SMS in this country can only be sent by a locally registered company.',
    ar: 'لا يمكن إرسال الرسائل النصية الترويجية في هذا البلد إلا من شركة مسجّلة محليًا.',
    hi: 'इस देश में प्रचार SMS केवल स्थानीय रूप से पंजीकृत कंपनी ही भेज सकती है।',
  },
  outside_promotional_window: {
    en: 'Promotional messages may only go out between {start} and {end} ({timeZone}); this one is set for {localTime}. Next allowed time: {nextAllowedLocal}.',
    ar: 'لا يُسمح بإرسال الرسائل الترويجية إلا بين {start} و{end} ({timeZone})؛ وهذه الرسالة مجدولة في {localTime}. أقرب وقت مسموح: {nextAllowedLocal}.',
    hi: 'प्रचार संदेश केवल {start} से {end} ({timeZone}) के बीच भेजे जा सकते हैं; यह संदेश {localTime} के लिए तय है। अगला अनुमत समय: {nextAllowedLocal}।',
  },
  outside_promotional_window_no_next: {
    en: 'Promotional messages may only go out between {start} and {end} ({timeZone}); this one is set for {localTime}. In the next {searchDays} days there is no time that is inside this window for the recipient too.',
    ar: 'لا يُسمح بإرسال الرسائل الترويجية إلا بين {start} و{end} ({timeZone})؛ وهذه الرسالة مجدولة في {localTime}. لا يوجد خلال الأيام الـ{searchDays} القادمة وقت يقع ضمن هذه الفترة لدى المستلم أيضًا.',
    hi: 'प्रचार संदेश केवल {start} से {end} ({timeZone}) के बीच भेजे जा सकते हैं; यह संदेश {localTime} के लिए तय है। अगले {searchDays} दिनों में ऐसा कोई समय नहीं है जो प्राप्तकर्ता के लिए भी इस अवधि में आता हो।',
  },
  outside_recipient_window: {
    en: 'For the recipient it will be {recipientLocalTime} ({recipientTimeZone}), outside {start}–{end} in their own time zone. Next time inside the window both in {timeZone} and for the recipient: {nextAllowedLocal} ({timeZone}), which is {nextAllowedRecipientLocal} for the recipient.',
    ar: 'سيكون الوقت لدى المستلم {recipientLocalTime} ({recipientTimeZone})، أي خارج الفترة {start}–{end} في منطقته الزمنية. أقرب وقت يقع ضمن الفترة في {timeZone} ولدى المستلم معًا: {nextAllowedLocal} ({timeZone})، أي {nextAllowedRecipientLocal} بتوقيت المستلم.',
    hi: 'प्राप्तकर्ता के यहाँ उस समय {recipientLocalTime} ({recipientTimeZone}) होगा, जो उनके समय क्षेत्र में {start}–{end} की अवधि से बाहर है। {timeZone} और प्राप्तकर्ता, दोनों के लिए अवधि के भीतर अगला समय: {nextAllowedLocal} ({timeZone}), यानी प्राप्तकर्ता के लिए {nextAllowedRecipientLocal}।',
  },
  outside_recipient_window_no_next: {
    en: 'For the recipient it will be {recipientLocalTime} ({recipientTimeZone}), outside {start}–{end} in their own time zone. In the next {searchDays} days there is no time inside the window both in {timeZone} and for the recipient.',
    ar: 'سيكون الوقت لدى المستلم {recipientLocalTime} ({recipientTimeZone})، أي خارج الفترة {start}–{end} في منطقته الزمنية. لا يوجد خلال الأيام الـ{searchDays} القادمة وقت يقع ضمن الفترة في {timeZone} ولدى المستلم معًا.',
    hi: 'प्राप्तकर्ता के यहाँ उस समय {recipientLocalTime} ({recipientTimeZone}) होगा, जो उनके समय क्षेत्र में {start}–{end} की अवधि से बाहर है। अगले {searchDays} दिनों में ऐसा कोई समय नहीं है जो {timeZone} और प्राप्तकर्ता, दोनों के लिए अवधि के भीतर हो।',
  },
  unsubscribe_link_missing: {
    en: 'Promotional emails must contain an unsubscribe link.',
    ar: 'يجب أن تحتوي رسائل البريد الإلكتروني الترويجية على رابط لإلغاء الاشتراك.',
    hi: 'प्रचार ईमेल में सदस्यता छोड़ने (अनसब्सक्राइब) का लिंक होना ज़रूरी है।',
  },
  whatsapp_template_missing: {
    en: 'Choose an approved WhatsApp template for this message.',
    ar: 'اختر قالب واتساب معتمدًا لهذه الرسالة.',
    hi: 'इस संदेश के लिए एक स्वीकृत WhatsApp टेम्पलेट चुनें।',
  },
  whatsapp_category_mismatch: {
    en: 'The WhatsApp template is in the "{templateCategory}" category, but this message is "{category}".',
    ar: 'قالب واتساب من فئة «{templateCategory}»، بينما هذه الرسالة من فئة «{category}».',
    hi: 'WhatsApp टेम्पलेट "{templateCategory}" श्रेणी का है, लेकिन यह संदेश "{category}" श्रेणी का है।',
  },
  whatsapp_opt_out_missing: {
    en: 'WhatsApp marketing templates must have an opt-out button.',
    ar: 'يجب أن تحتوي قوالب واتساب التسويقية على زر لإلغاء الاشتراك.',
    hi: 'WhatsApp मार्केटिंग टेम्पलेट में सदस्यता छोड़ने का बटन होना ज़रूरी है।',
  },
  price_without_currency: {
    en: 'The offer seems to show a price without a currency. Show the total price, for example in {currency}.',
    ar: 'يبدو أن العرض يذكر سعرًا دون عملة. اذكر السعر الإجمالي، مثلًا بـ {currency}.',
    hi: 'ऑफ़र में मुद्रा के बिना कीमत दिख रही है। कुल कीमत दिखाएँ, उदाहरण के लिए {currency} में।',
  },
  language_not_in_pack: {
    en: 'The message language "{language}" is not one of this country\'s languages ({languages}).',
    ar: 'لغة الرسالة "{language}" ليست من لغات هذا البلد ({languages}).',
    hi: 'संदेश की भाषा "{language}" इस देश की भाषाओं ({languages}) में शामिल नहीं है।',
  },
} as const satisfies Record<string, Record<Language, string>>;

export type ReasonCode = keyof typeof REASON_MESSAGES;
export const ALL_REASON_MESSAGES: Record<ReasonCode, Record<Language, string>> = REASON_MESSAGES;

export function isReasonCode(code: string): code is ReasonCode {
  return Object.hasOwn(REASON_MESSAGES, code);
}

/** Shows a parameter value in the reader's language, or undefined to show it as it is. */
export type Localise = (name: string, value: string | number, language: Language) => string | undefined;

/** Category parameters as words in the reader's language. */
export const localiseCategory: Localise = (name, value, language) =>
  (name === 'category' || name === 'templateCategory') && Object.hasOwn(CATEGORY_LABELS, String(value))
    ? CATEGORY_LABELS[value as Category][language]
    : undefined;

/** The reason's sentence in `language`, with its parameters filled in. */
export function reasonMessage(
  code: ReasonCode,
  params: Record<string, string | number>,
  language: Language,
  localise: Localise = localiseCategory,
): string {
  return REASON_MESSAGES[code][language].replace(/\{(\w+)\}/g, (whole, name: string) => {
    if (!Object.hasOwn(params, name)) return whole;
    const value = params[name] as string | number;
    return localise(name, value, language) ?? String(value);
  });
}
