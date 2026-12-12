// M27: the error messages of experimentation (kept in their own file so parallel modules do not
// edit the same lines; spread into MESSAGES in messages.ts).
export const EXPERIMENT_MESSAGES = {
  ab_real_channel: {
    en: 'Push tests cannot send for real yet. Choose practice for a push test, or test on email, SMS or WhatsApp.',
    ar: 'لا يمكن لاختبارات الإشعارات الإرسال الفعلي بعد. اختر وضع التدريب لاختبار الإشعارات، أو اختبر عبر البريد الإلكتروني أو الرسائل النصية أو واتساب.',
    hi: 'पुश टेस्ट अभी असली भेजाई नहीं कर सकते। पुश टेस्ट के लिए अभ्यास चुनें, या ईमेल, SMS या WhatsApp पर टेस्ट करें।',
  },
  ab_bandit_real: {
    en: 'Bandit mode needs a test that sends for real (email, SMS or WhatsApp) and tests one message, not send times.',
    ar: 'يحتاج وضع الاختبار المتكيّف إلى اختبار يرسل فعليًا (بريد إلكتروني أو رسائل نصية أو واتساب) ويختبر الرسالة، لا أوقات الإرسال.',
    hi: 'बैंडिट मोड के लिए ऐसा टेस्ट चाहिए जो असली भेजे (ईमेल, SMS या WhatsApp) और संदेश को परखे, भेजने का समय नहीं।',
  },
  experiment_bandit_kind: {
    en: 'Only page and offer tests can run as a bandit. A journey test keeps an even split.',
    ar: 'يمكن تشغيل اختبارات الصفحات والعروض فقط كاختبار متكيّف. يحتفظ اختبار الرحلة بتقسيم متساوٍ.',
    hi: 'केवल पेज और ऑफ़र टेस्ट बैंडिट की तरह चल सकते हैं। जर्नी टेस्ट बराबर बँटवारा रखता है।',
  },
  holdout_share_invalid: {
    en: 'Choose a share from 1 to 20 %, in steps of 0.1.',
    ar: 'اختر نسبة من 1 إلى 20%، بخطوات 0.1.',
    hi: '1 से 20% तक का हिस्सा चुनें, 0.1 के कदमों में।',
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
  // M27-02
  ab_multivariate_channel: {
    en: 'A multivariate test mixes subjects and contents, so it runs on email only.',
    ar: 'يمزج الاختبار متعدد المتغيرات بين العناوين والمحتوى، لذا يعمل عبر البريد الإلكتروني فقط.',
    hi: 'मल्टीवेरिएट टेस्ट विषय और सामग्री मिलाता है, इसलिए यह केवल ईमेल पर चलता है।',
  },
  ab_multivariate_grid: {
    en: 'A multivariate test needs 2 or 3 subjects and 2 or 3 contents, with every combination once (4 to 9 cells).',
    ar: 'يحتاج الاختبار متعدد المتغيرات إلى عنوانين أو ثلاثة ومحتويين أو ثلاثة، مع كل تركيبة مرة واحدة (من 4 إلى 9 خلايا).',
    hi: 'मल्टीवेरिएट टेस्ट में 2 या 3 विषय और 2 या 3 सामग्री चाहिए, हर जोड़ी एक बार (4 से 9 सेल)।',
  },
  experiment_arm_count: {
    en: 'A test has 2 to 4 versions (A to D).',
    ar: 'يضم الاختبار من 2 إلى 4 نسخ (من A إلى D).',
    hi: 'एक टेस्ट में 2 से 4 संस्करण (A से D) होते हैं।',
  },
  experiment_arms_same: {
    en: 'Each version must be a different journey, page or offer.',
    ar: 'يجب أن تكون كل نسخة رحلة أو صفحة أو عرضًا مختلفًا.',
    hi: 'हर संस्करण अलग जर्नी, पेज या ऑफ़र होना चाहिए।',
  },
  experiment_arm_invalid: {
    en: 'The versions must belong to one brand you work on: journeys of one brand, pages of one site or offers of one slot.',
    ar: 'يجب أن تنتمي النسخ إلى علامة تجارية واحدة تعمل عليها: رحلات علامة واحدة أو صفحات موقع واحد أو عروض خانة واحدة.',
    hi: 'संस्करण आपके एक ही ब्रांड के होने चाहिए: एक ब्रांड की जर्नी, एक साइट के पेज या एक स्लॉट के ऑफ़र।',
  },
  experiment_arm_not_live: {
    en: 'Every version must be live to start: journeys Live, pages Published, offers Live.',
    ar: 'يجب أن تكون كل النسخ فعّالة للبدء: الرحلات نشطة، والصفحات منشورة، والعروض نشطة.',
    hi: 'शुरू करने के लिए हर संस्करण चालू होना चाहिए: जर्नी लाइव, पेज प्रकाशित, ऑफ़र लाइव।',
  },
  experiment_arm_busy: {
    en: 'One of these is already in another running test. Stop that test first.',
    ar: 'إحدى هذه النسخ موجودة بالفعل في اختبار آخر قيد التشغيل. أوقف ذلك الاختبار أولًا.',
    hi: 'इनमें से एक पहले से दूसरे चल रहे टेस्ट में है। पहले वह टेस्ट रोकें।',
  },
  experiment_kind_fixed: {
    en: 'The kind of a test cannot change. Make a new test instead.',
    ar: 'لا يمكن تغيير نوع الاختبار. أنشئ اختبارًا جديدًا بدلًا من ذلك.',
    hi: 'टेस्ट का प्रकार नहीं बदल सकता। इसके बजाय नया टेस्ट बनाएँ।',
  },
  experiment_not_draft: {
    en: 'Only a Draft test can be changed or started.',
    ar: 'لا يمكن تغيير أو بدء إلا الاختبار المسودة.',
    hi: 'केवल ड्राफ़्ट टेस्ट बदला या शुरू किया जा सकता है।',
  },
  experiment_not_running: {
    en: 'This test is not running.',
    ar: 'هذا الاختبار ليس قيد التشغيل.',
    hi: 'यह टेस्ट नहीं चल रहा है।',
  },
  experiment_not_completed: {
    en: 'Only a completed test with a winner can apply it.',
    ar: 'لا يمكن تطبيق الفائز إلا لاختبار مكتمل له فائز.',
    hi: 'केवल विजेता वाला पूरा टेस्ट ही उसे लागू कर सकता है।',
  },
  experiment_already_applied: {
    en: 'The winner of this test is already applied.',
    ar: 'تم تطبيق الفائز في هذا الاختبار بالفعل.',
    hi: 'इस टेस्ट का विजेता पहले ही लागू है।',
  },
  experiment_winner_invalid: {
    en: 'Choose the winner from the test’s versions.',
    ar: 'اختر الفائز من نسخ الاختبار.',
    hi: 'टेस्ट के संस्करणों में से विजेता चुनें।',
  },
  journey_enrol_other_arm: {
    en: 'This person is in another version of a running journey test, so they do not enter this journey.',
    ar: 'هذا الشخص ضمن نسخة أخرى من اختبار رحلة قيد التشغيل، لذا لا يدخل هذه الرحلة.',
    hi: 'यह व्यक्ति चल रहे जर्नी टेस्ट के दूसरे संस्करण में है, इसलिए इस जर्नी में नहीं आता।',
  },
} as const;
