// Error messages in English, Arabic and Hindi. Every error code the API sends is listed here,
// so a screen can always show a sentence in the person's language.

export const LANGUAGES = ['en', 'ar', 'hi'] as const;
export type Language = (typeof LANGUAGES)[number];

const MESSAGES = {
  bad_request: {
    en: 'The request could not be understood.',
    ar: 'تعذّر فهم الطلب.',
    hi: 'अनुरोध समझा नहीं जा सका।',
  },
  validation_failed: {
    en: 'Some fields need attention.',
    ar: 'بعض الحقول تحتاج إلى مراجعة.',
    hi: 'कुछ फ़ील्ड पर ध्यान देना ज़रूरी है।',
  },
  unauthorized: {
    en: 'Please sign in to continue.',
    ar: 'يرجى تسجيل الدخول للمتابعة.',
    hi: 'जारी रखने के लिए कृपया साइन इन करें।',
  },
  forbidden: {
    en: "You don't have permission to do this.",
    ar: 'ليست لديك صلاحية للقيام بذلك.',
    hi: 'आपको यह करने की अनुमति नहीं है।',
  },
  not_found: {
    en: 'We could not find what you asked for.',
    ar: 'لم نعثر على ما طلبته.',
    hi: 'आपने जो माँगा वह हमें नहीं मिला।',
  },
  conflict: {
    en: 'This change conflicts with the current data.',
    ar: 'هذا التغيير يتعارض مع البيانات الحالية.',
    hi: 'यह बदलाव मौजूदा डेटा से मेल नहीं खाता।',
  },
  too_many_requests: {
    en: 'Too many attempts. Please wait a moment and try again.',
    ar: 'محاولات كثيرة جدًا. يرجى الانتظار قليلًا ثم المحاولة مرة أخرى.',
    hi: 'बहुत अधिक प्रयास। कृपया थोड़ी देर रुककर फिर से कोशिश करें।',
  },
  internal_error: {
    en: 'Something went wrong on our side. Please try again.',
    ar: 'حدث خطأ من جهتنا. يرجى المحاولة مرة أخرى.',
    hi: 'हमारी ओर से कुछ गलत हो गया। कृपया फिर से कोशिश करें।',
  },
  service_unavailable: {
    en: 'The service is not ready yet. Please try again shortly.',
    ar: 'الخدمة غير جاهزة بعد. يرجى المحاولة بعد قليل.',
    hi: 'सेवा अभी तैयार नहीं है। कृपया थोड़ी देर बाद कोशिश करें।',
  },
  field_required: {
    en: 'This field is required.',
    ar: 'هذا الحقل مطلوب.',
    hi: 'यह फ़ील्ड आवश्यक है।',
  },
  // M00-07
  country_pack_unknown: {
    en: 'There is no country pack for this country yet.',
    ar: 'لا توجد حزمة دولة لهذا البلد بعد.',
    hi: 'इस देश के लिए अभी कोई कंट्री पैक नहीं है।',
  },
  field_invalid: {
    en: 'This value is not valid.',
    ar: 'هذه القيمة غير صالحة.',
    hi: 'यह मान मान्य नहीं है।',
  },
} as const satisfies Record<string, Record<Language, string>>;

export type ErrorCode = keyof typeof MESSAGES;

export function isErrorCode(code: string): code is ErrorCode {
  return Object.hasOwn(MESSAGES, code);
}

export function messageIn(code: ErrorCode, language: Language): string {
  return MESSAGES[code][language];
}

/** The first supported language in an Accept-Language header, English otherwise. */
export function languageFrom(header: string | undefined): Language {
  if (!header) return 'en';
  const ranked = header
    .split(',')
    .map((part) => {
      const [tag = '', ...params] = part.trim().split(';');
      const q = params.find((p) => p.trim().startsWith('q='));
      return { lang: tag.trim().slice(0, 2).toLowerCase(), q: q ? Number(q.trim().slice(2)) : 1 };
    })
    .filter((entry) => entry.q > 0)
    .sort((a, b) => b.q - a.q);
  const found = ranked.find((entry) => (LANGUAGES as readonly string[]).includes(entry.lang));
  return (found?.lang as Language | undefined) ?? 'en';
}

export const ALL_MESSAGES = MESSAGES;
