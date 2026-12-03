// M07-08: sentences for the Compliance guard's own reasons (checks that are not country-pack
// rules: the recipient, the template's approval and India's registered DLT template id). The pack
// rules' sentences live in country-packs/reason-messages.ts.
import type { Language } from '../../errors/messages.js';

const GUARD_MESSAGES = {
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
} as const satisfies Record<string, Record<Language, string>>;

export type GuardCode = keyof typeof GUARD_MESSAGES;
export const ALL_GUARD_MESSAGES: Record<GuardCode, Record<Language, string>> = GUARD_MESSAGES;

const CHANNEL_WORDS: Record<string, Record<Language, string>> = {
  sms: { en: 'SMS', ar: 'الرسائل القصيرة', hi: 'SMS' },
  whatsapp: { en: 'WhatsApp', ar: 'واتساب', hi: 'WhatsApp' },
  email: { en: 'email', ar: 'البريد الإلكتروني', hi: 'ईमेल' },
  push: { en: 'push', ar: 'الإشعارات', hi: 'पुश' },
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
