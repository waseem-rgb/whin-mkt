// M27: the error messages of experimentation (kept in their own file so parallel modules do not
// edit the same lines; spread into MESSAGES in messages.ts).
export const EXPERIMENT_MESSAGES = {
  ab_real_channel: {
    en: 'Push tests cannot send for real yet. Choose practice for a push test, or test on email, SMS or WhatsApp.',
    ar: 'لا يمكن لاختبارات الإشعارات الإرسال الفعلي بعد. اختر وضع التدريب لاختبار الإشعارات، أو اختبر عبر البريد الإلكتروني أو الرسائل النصية أو واتساب.',
    hi: 'पुश टेस्ट अभी असली भेजाई नहीं कर सकते। पुश टेस्ट के लिए अभ्यास चुनें, या ईमेल, SMS या WhatsApp पर टेस्ट करें।',
  },
  ab_real_needs_brand: {
    en: 'A test that really sends needs a campaign with a brand. Choose the campaign’s brand first.',
    ar: 'يحتاج الاختبار الذي يرسل فعليًا إلى حملة لها علامة تجارية. اختر العلامة التجارية للحملة أولًا.',
    hi: 'असली भेजने वाले टेस्ट के लिए कैंपेन का ब्रांड होना चाहिए। पहले कैंपेन का ब्रांड चुनें।',
  },
  ab_real_channel_not_set_up: {
    en: 'This brand has not set up this channel yet, so the test cannot send. Set it up in Settings › Channels, or choose practice.',
    ar: 'لم تُعِدّ هذه العلامة التجارية هذه القناة بعد، لذا لا يمكن للاختبار الإرسال. أعِدّها في الإعدادات › القنوات، أو اختر وضع التدريب.',
    hi: 'इस ब्रांड ने यह चैनल अभी सेट नहीं किया है, इसलिए टेस्ट भेज नहीं सकता। इसे सेटिंग्स › चैनल में सेट करें, या अभ्यास चुनें।',
  },
  ab_real_unavailable: {
    en: 'Real sending for tests is not available right now. Try again in a minute.',
    ar: 'الإرسال الفعلي للاختبارات غير متاح الآن. حاول مرة أخرى بعد دقيقة.',
    hi: 'टेस्ट के लिए असली भेजाई अभी उपलब्ध नहीं है। एक मिनट बाद फिर कोशिश करें।',
  },
  ab_real_results_measured: {
    en: 'This test sends for real, so its results are measured from its messages and cannot be typed in.',
    ar: 'هذا الاختبار يرسل فعليًا، لذا تُقاس نتائجه من رسائله ولا يمكن إدخالها يدويًا.',
    hi: 'यह टेस्ट असल में भेजता है, इसलिए इसके नतीजे इसके संदेशों से मापे जाते हैं और हाथ से नहीं भरे जा सकते।',
  },
} as const;
