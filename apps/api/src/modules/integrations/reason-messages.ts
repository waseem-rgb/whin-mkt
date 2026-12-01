// M00-10: the sentence for every test/sync reason code, in English, Arabic and Hindi.
import type { Language } from '../../errors/messages.js';
import type { Mode, ReasonCode } from './link-types.js';

const REASONS: Record<ReasonCode, Record<Language, string>> = {
  connected: {
    en: 'Connected. The other system answered and accepted the key.',
    ar: 'متصل. استجاب النظام الآخر وقبل المفتاح.',
    hi: 'कनेक्ट हो गया। दूसरे सिस्टम ने जवाब दिया और कुंजी स्वीकार की।',
  },
  not_configured: {
    en: 'Enter the address and the API key first.',
    ar: 'أدخل العنوان ومفتاح API أولًا.',
    hi: 'पहले पता और API कुंजी दर्ज करें।',
  },
  address_not_allowed: {
    en: 'This address is not allowed. Use the public https address of WHIN-Finance or WHIN-CRM.',
    ar: 'هذا العنوان غير مسموح به. استخدم عنوان https العام لـ WHIN-Finance أو WHIN-CRM.',
    hi: 'यह पता अनुमत नहीं है। WHIN-Finance या WHIN-CRM का सार्वजनिक https पता इस्तेमाल करें।',
  },
  not_reachable: {
    en: 'The other system could not be reached or did not answer as expected. Check the address and try again.',
    ar: 'تعذّر الوصول إلى النظام الآخر أو لم يستجب كما هو متوقع. تحقق من العنوان وحاول مرة أخرى.',
    hi: 'दूसरे सिस्टम तक नहीं पहुँच सके या उसने उम्मीद के मुताबिक जवाब नहीं दिया। पता जाँचें और फिर से कोशिश करें।',
  },
  credential_rejected: {
    en: 'The API key was refused. Check it, or make a new key in the other system.',
    ar: 'تم رفض مفتاح API. تحقق منه أو أنشئ مفتاحًا جديدًا في النظام الآخر.',
    hi: 'API कुंजी अस्वीकार कर दी गई। उसे जाँचें, या दूसरे सिस्टम में नई कुंजी बनाएँ।',
  },
  permission_missing: {
    en: 'The API key works but lacks a permission this link needs.',
    ar: 'مفتاح API يعمل لكنه يفتقد صلاحية يحتاجها هذا الربط.',
    hi: 'API कुंजी काम करती है, पर इसमें इस लिंक के लिए ज़रूरी एक अनुमति नहीं है।',
  },
  secret_unreadable: {
    en: 'The saved key can no longer be read. Enter it again.',
    ar: 'لم يعد من الممكن قراءة المفتاح المحفوظ. أدخله مرة أخرى.',
    hi: 'सहेजी गई कुंजी अब पढ़ी नहीं जा सकती। उसे फिर से दर्ज करें।',
  },
};

const MOCK_CONNECTED: Record<Language, string> = {
  en: 'Connected to the built-in sample service (mock mode).',
  ar: 'متصل بخدمة العينة المدمجة (وضع المحاكاة).',
  hi: 'बिल्ट-इन नमूना सेवा से कनेक्ट (मॉक मोड)।',
};

export function reasonMessage(reason: ReasonCode, language: Language, mode: Mode): string {
  if (reason === 'connected' && mode === 'mock') return MOCK_CONNECTED[language];
  return REASONS[reason][language];
}

export const ALL_REASON_MESSAGES = REASONS;
