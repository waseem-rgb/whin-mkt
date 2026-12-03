// M08-01: the words of a form's consent box per purpose and its privacy-notice link come from the
// company's country pack (`forms` section), never from the screen: the same rule set for every
// form of the company, in the language the person reads the form in.
import type { LoadedPack } from '../country-packs/pack-types.js';

const FALLBACK = {
  consentText: {
    en: 'Yes, {brand} may send me offers and news by {channel}. I can withdraw this consent at any time.',
    ar: 'نعم، يمكن لـ{brand} إرسال العروض والأخبار إليّ عبر {channel}. يمكنني سحب هذه الموافقة في أي وقت.',
    hi: 'हाँ, {brand} मुझे {channel} पर ऑफ़र और ख़बरें भेज सकता है। मैं यह सहमति कभी भी वापस ले सकता/सकती हूँ।',
  },
  noticeLinkText: { en: 'Read our privacy notice', ar: 'اقرأ إشعار الخصوصية', hi: 'हमारी गोपनीयता सूचना पढ़ें' },
  channelNames: {
    email: { en: 'email', ar: 'البريد الإلكتروني', hi: 'ईमेल' },
    whatsapp: { en: 'WhatsApp', ar: 'واتساب', hi: 'व्हाट्सऐप' },
    sms: { en: 'SMS', ar: 'الرسائل النصية', hi: 'SMS' },
    calls: { en: 'phone calls', ar: 'المكالمات الهاتفية', hi: 'फ़ोन कॉल' },
  } as Record<string, Record<string, string>>,
};

type Lang = 'en' | 'ar' | 'hi';

/** The exact words of the consent box for this purpose (recorded with the consent as proof). */
export function consentWording(pack: LoadedPack, purpose: string, language: Lang, brand: string): string {
  const template = pack.forms?.consentText[language] ?? FALLBACK.consentText[language];
  const channel = pack.forms?.channelNames[purpose]?.[language] ?? FALLBACK.channelNames[purpose]?.[language] ?? purpose;
  return template.replaceAll('{brand}', brand).replaceAll('{channel}', channel);
}

export function channelName(pack: LoadedPack, purpose: string, language: Lang): string {
  return pack.forms?.channelNames[purpose]?.[language] ?? FALLBACK.channelNames[purpose]?.[language] ?? purpose;
}

export function noticeLinkText(pack: LoadedPack, language: Lang): string {
  return pack.forms?.noticeLinkText[language] ?? FALLBACK.noticeLinkText[language];
}
