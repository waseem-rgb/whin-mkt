// M07-08: sentences for the Compliance guard's own reasons (checks that are not country-pack
// rules: the recipient, the template's approval and India's registered DLT template id). The pack
// rules' sentences live in country-packs/reason-messages.ts.
import type { Language } from '../../errors/messages.js';
import { GOVERNOR_MESSAGES } from '../channels/governor-messages.js';

const GUARD_MESSAGES = {
  // M20-11: the Send Governor's reasons.
  ...GOVERNOR_MESSAGES,
  // M27-05: an always-on holdout group.
  holdout: {
    en: 'This person is in the holdout group: they get no marketing messages while it is on, so the company can see what marketing adds.',
    ar: 'هذا الشخص في المجموعة المستبعدة: لا يتلقى رسائل تسويقية ما دامت مفعّلة، لتعرف الشركة ما يضيفه التسويق.',
    hi: 'यह व्यक्ति होल्डआउट ग्रुप में है: इसके चालू रहते इसे कोई मार्केटिंग संदेश नहीं मिलता, ताकि कंपनी देख सके कि मार्केटिंग क्या जोड़ती है।',
  },
  recipient_inactive: {
    en: 'This person is no longer an active contact (archived, merged or erased).',
    ar: 'لم يعد هذا الشخص جهة اتصال نشطة (مؤرشف أو مدمج أو محذوف).',
    hi: 'यह व्यक्ति अब सक्रिय संपर्क नहीं है (आर्काइव, मर्ज या मिटाया गया)।',
  },
  recipient_address_missing: {
    en: 'This person has no {channel} number or address.',
    ar: 'لا يوجد لهذا الشخص رقم أو عنوان {channel}.',
    hi: 'इस व्यक्ति का कोई {channel} नंबर या पता नहीं है।',
  },
  template_not_approved: {
    en: 'The template is not approved yet ({status}). Only approved templates can be sent.',
    ar: 'القالب غير معتمد بعد ({status}). لا يمكن إرسال إلا القوالب المعتمدة.',
    hi: 'टेम्पलेट अभी स्वीकृत नहीं है ({status})। सिर्फ़ स्वीकृत टेम्पलेट ही भेजे जा सकते हैं।',
  },
  dlt_template_mismatch: {
    en: 'The DLT template id on the send ({sent}) is not the one registered for this template ({registered}).',
    ar: 'معرّف قالب DLT في الإرسال ({sent}) ليس المعرّف المسجّل لهذا القالب ({registered}).',
    hi: 'भेजने पर DLT टेम्पलेट आईडी ({sent}) इस टेम्पलेट के लिए पंजीकृत आईडी ({registered}) नहीं है।',
  },
  dlt_text_mismatch: {
    en: 'The message does not match the wording registered at DLT for this template. Send the registered text, with only the {#var#} parts filled in.',
    ar: 'الرسالة لا تطابق الصياغة المسجّلة في DLT لهذا القالب. أرسل النص المسجّل مع ملء أجزاء {#var#} فقط.',
    hi: 'संदेश इस टेम्पलेट के लिए DLT पर पंजीकृत शब्दों से मेल नहीं खाता। पंजीकृत टेक्स्ट भेजें, सिर्फ़ {#var#} वाले हिस्से भरें।',
  },
  template_category_mismatch: {
    en: 'This template is {templateCategory}, so it cannot go as {category}. The category comes from the template.',
    ar: 'هذا القالب من فئة {templateCategory}، فلا يمكن إرساله بفئة {category}. الفئة تأتي من القالب.',
    hi: 'यह टेम्पलेट {templateCategory} है, इसलिए इसे {category} के रूप में नहीं भेजा जा सकता। श्रेणी टेम्पलेट से आती है।',
  },
  whatsapp_opt_out_button_required: {
    en: 'Meta filed this template as marketing, and it has no opt-out button. Add the button in a new version and submit it again.',
    ar: 'صنّفت Meta هذا القالب كتسويقي، وليس فيه زر إلغاء الاشتراك. أضف الزر في نسخة جديدة وأرسلها مرة أخرى.',
    hi: 'Meta ने इस टेम्पलेट को मार्केटिंग माना है, और इसमें ऑप्ट-आउट बटन नहीं है। नए संस्करण में बटन जोड़ें और फिर से जमा करें।',
  },
  whatsapp_window_closed: {
    en: 'A WhatsApp message without a template can go only within 24 hours of the person\'s last message to this number. Use an approved template.',
    ar: 'لا يمكن إرسال رسالة واتساب بدون قالب إلا خلال 24 ساعة من آخر رسالة من الشخص إلى هذا الرقم. استخدم قالبًا معتمدًا.',
    hi: 'बिना टेम्पलेट का WhatsApp संदेश सिर्फ़ व्यक्ति के इस नंबर पर आख़िरी संदेश के 24 घंटे के अंदर जा सकता है। स्वीकृत टेम्पलेट इस्तेमाल करें।',
  },
} as const satisfies Record<string, Record<Language, string>>;

export type GuardCode = keyof typeof GUARD_MESSAGES;
export const ALL_GUARD_MESSAGES: Record<GuardCode, Record<Language, string>> = GUARD_MESSAGES;

const CHANNEL_WORDS: Record<string, Record<Language, string>> = {
  sms: { en: 'SMS', ar: 'الرسائل القصيرة', hi: 'SMS' },
  whatsapp: { en: 'WhatsApp', ar: 'واتساب', hi: 'WhatsApp' },
  email: { en: 'email', ar: 'البريد الإلكتروني', hi: 'ईमेल' },
  push: { en: 'push', ar: 'الإشعارات', hi: 'पुश' },
  rcs: { en: 'RCS', ar: 'رسائل RCS', hi: 'RCS' },
  inapp: { en: 'in-app', ar: 'داخل التطبيق', hi: 'इन-ऐप' },
  voice: { en: 'voice calls', ar: 'المكالمات الصوتية', hi: 'वॉइस कॉल' },
  mail: { en: 'post', ar: 'البريد الورقي', hi: 'डाक' },
};

const STATUS_WORDS: Record<string, Record<Language, string>> = {
  draft: { en: 'draft', ar: 'مسودة', hi: 'ड्राफ़्ट' },
  pending: { en: 'waiting for approval', ar: 'بانتظار الاعتماد', hi: 'स्वीकृति की प्रतीक्षा' },
  rejected: { en: 'rejected', ar: 'مرفوض', hi: 'अस्वीकृत' },
  paused: { en: 'paused', ar: 'متوقف مؤقتًا', hi: 'रोका गया' },
};

export function guardMessage(code: GuardCode, params: Record<string, string | number>, language: Language): string {
  return GUARD_MESSAGES[code][language].replace(/\{(\w+)\}/g, (whole, name: string) => {
    if (!Object.hasOwn(params, name)) return whole;
    const value = String(params[name]);
    if (name === 'channel') return CHANNEL_WORDS[value]?.[language] ?? value;
    if (name === 'status') return STATUS_WORDS[value]?.[language] ?? value;
    return value;
  });
}

export function guardTexts(code: GuardCode, params: Record<string, string | number>): Record<Language, string> {
  return { en: guardMessage(code, params, 'en'), ar: guardMessage(code, params, 'ar'), hi: guardMessage(code, params, 'hi') };
}
