// M00-07: the sentence for every reason code the rules engine can give, in English, Arabic and Hindi.
// `{name}` is replaced by the reason's parameter of that name.
import type { Language } from '../../errors/messages.js';

const REASON_MESSAGES = {
  consent_missing: {
    en: 'There is no consent from this person for "{purpose}" messages.',
    ar: 'لا توجد موافقة من هذا الشخص على رسائل "{purpose}".',
    hi: 'इस व्यक्ति से "{purpose}" संदेशों के लिए सहमति नहीं है।',
  },
  consent_withdrawn: {
    en: 'This person has withdrawn consent for "{purpose}" messages.',
    ar: 'سحب هذا الشخص موافقته على رسائل "{purpose}".',
    hi: 'इस व्यक्ति ने "{purpose}" संदेशों के लिए अपनी सहमति वापस ले ली है।',
  },
  marketing_objection: {
    en: 'This person has objected to direct marketing ("{purpose}").',
    ar: 'اعترض هذا الشخص على التسويق المباشر ("{purpose}").',
    hi: 'इस व्यक्ति ने प्रत्यक्ष मार्केटिंग ("{purpose}") पर आपत्ति जताई है।',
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
    ar: 'اسم مرسل الرسالة النصية مكوّن من {length} حرفًا؛ والحد الأقصى المسموح به {maxLength} بما في ذلك البادئة.',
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
    ar: 'قالب واتساب مصنّف ضمن فئة "{templateCategory}"، بينما هذه الرسالة من فئة "{category}".',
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

/** The reason's sentence in `language`, with its parameters filled in. */
export function reasonMessage(code: ReasonCode, params: Record<string, string | number>, language: Language): string {
  return REASON_MESSAGES[code][language].replace(/\{(\w+)\}/g, (whole, name: string) =>
    Object.hasOwn(params, name) ? String(params[name]) : whole,
  );
}
