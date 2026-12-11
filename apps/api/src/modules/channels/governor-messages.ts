// M20-11: the Send Governor's reasons, in the Compliance guard's form (spread into its messages).
import type { Language } from '../../errors/messages.js';

export const GOVERNOR_MESSAGES = {
  governor_cap_day: {
    en: 'This person already got {count} marketing messages in the last 24 hours, across all channels (the company’s limit is {cap}).',
    ar: 'تلقّى هذا الشخص {count} رسائل تسويقية خلال آخر 24 ساعة عبر كل القنوات (حدّ الشركة {cap}).',
    hi: 'इस व्यक्ति को पिछले 24 घंटों में सभी चैनलों पर {count} मार्केटिंग संदेश मिल चुके हैं (कंपनी की सीमा {cap} है)।',
  },
  governor_cap_week: {
    en: 'This person already got {count} marketing messages in the last 7 days, across all channels (the company’s limit is {cap}).',
    ar: 'تلقّى هذا الشخص {count} رسائل تسويقية خلال آخر 7 أيام عبر كل القنوات (حدّ الشركة {cap}).',
    hi: 'इस व्यक्ति को पिछले 7 दिनों में सभी चैनलों पर {count} मार्केटिंग संदेश मिल चुके हैं (कंपनी की सीमा {cap} है)।',
  },
  governor_cap_channel: {
    en: 'This person already got {cap} marketing messages on {channel} in the last 24 hours (the company’s limit for this channel).',
    ar: 'تلقّى هذا الشخص {cap} رسائل تسويقية عبر {channel} خلال آخر 24 ساعة (حدّ الشركة لهذه القناة).',
    hi: 'इस व्यक्ति को पिछले 24 घंटों में {channel} पर {cap} मार्केटिंग संदेश मिल चुके हैं (इस चैनल के लिए कंपनी की सीमा)।',
  },
  governor_quiet_hours: {
    en: 'It is quiet hours for this person ({start}–{end} in {timeZone}). The message waits until {nextAllowedLocal} their time.',
    ar: 'إنها ساعات الهدوء لهذا الشخص ({start}–{end} بتوقيت {timeZone}). تنتظر الرسالة حتى {nextAllowedLocal} بتوقيته.',
    hi: 'इस व्यक्ति के लिए शांत समय है ({start}–{end}, {timeZone})। संदेश उनके समय {nextAllowedLocal} तक रुकेगा।',
  },
  // M20-03: not the Governor's, but a channel rule kept with the M20 reasons.
  sms_sender_not_approved: {
    en: 'The sender ID {sender} is not approved for promotional SMS in the UAE (registration: {status}). Register it and wait for approval.',
    ar: 'معرّف المرسل {sender} غير معتمد للرسائل القصيرة الترويجية في الإمارات (التسجيل: {status}). سجّله وانتظر الاعتماد.',
    hi: 'सेंडर आईडी {sender} UAE में प्रमोशनल SMS के लिए स्वीकृत नहीं है (पंजीकरण: {status})। इसे पंजीकृत करें और स्वीकृति का इंतज़ार करें।',
  },
  governor_duplicate: {
    en: 'The same message already went to this person in the last {hours} hours. It is not sent twice.',
    ar: 'أُرسلت الرسالة نفسها إلى هذا الشخص خلال آخر {hours} ساعة. لا تُرسل مرتين.',
    hi: 'यही संदेश पिछले {hours} घंटों में इस व्यक्ति को जा चुका है। यह दो बार नहीं भेजा जाता।',
  },
} as const satisfies Record<string, Record<Language, string>>;
