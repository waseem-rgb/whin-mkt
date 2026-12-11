// M20: the error messages of the real channels and the Send Governor (kept in their own file so
// parallel modules do not edit the same lines; spread into MESSAGES in messages.ts).
export const CHANNEL_MESSAGES = {
  sending_live_pilot: {
    en: 'This is a test site: live sending cannot be switched on here. Every message stays in the shared test mailbox.',
    ar: 'هذا موقع تجريبي: لا يمكن تشغيل الإرسال الفعلي هنا. تبقى كل الرسائل في صندوق البريد التجريبي المشترك.',
    hi: 'यह एक टेस्ट साइट है: यहाँ लाइव भेजना चालू नहीं किया जा सकता। हर संदेश साझा टेस्ट मेलबॉक्स में ही रहता है।',
  },
  sending_live_confirm_mismatch: {
    en: 'Type the company name exactly as shown to switch live sending on.',
    ar: 'اكتب اسم الشركة كما هو معروض تمامًا لتشغيل الإرسال الفعلي.',
    hi: 'लाइव भेजना चालू करने के लिए कंपनी का नाम ठीक वैसे ही लिखें जैसा दिखाया गया है।',
  },
  sms_sender_not_pending: {
    en: 'Only a sender ID waiting for approval can be approved or rejected. Register it first.',
    ar: 'لا يمكن اعتماد أو رفض معرّف المرسل إلا إذا كان بانتظار الاعتماد. سجّله أولًا.',
    hi: 'सिर्फ़ स्वीकृति की प्रतीक्षा वाली सेंडर आईडी ही स्वीकृत या अस्वीकृत की जा सकती है। पहले इसे पंजीकृत करें।',
  },
  push_app_no_brand: {
    en: 'This data source has no brand, so an app push token cannot be kept. Choose the brand of the source in Settings › Data sources.',
    ar: 'مصدر البيانات هذا بلا علامة تجارية، لذلك لا يمكن حفظ رمز إشعارات التطبيق. اختر العلامة التجارية للمصدر من الإعدادات › مصادر البيانات.',
    hi: 'इस डेटा स्रोत का कोई ब्रांड नहीं है, इसलिए ऐप पुश टोकन नहीं रखा जा सकता। सेटिंग्स › डेटा स्रोत में स्रोत का ब्रांड चुनें।',
  },
  mail_address_undeliverable: {
    en: 'A piece sent to this address came back. Correct the address on the person’s profile before sending again.',
    ar: 'عادت قطعة بريدية أُرسلت إلى هذا العنوان. صحّح العنوان في ملف الشخص قبل الإرسال مرة أخرى.',
    hi: 'इस पते पर भेजा गया डाक वापस आ गया। दोबारा भेजने से पहले व्यक्ति की प्रोफ़ाइल में पता ठीक करें।',
  },
  inapp_message_ended: {
    en: 'This in-app message has ended and is kept as it was. Make a new message instead.',
    ar: 'انتهت رسالة التطبيق هذه وتُحفظ كما كانت. أنشئ رسالة جديدة بدلًا منها.',
    hi: 'यह इन-ऐप संदेश समाप्त हो चुका है और जैसा था वैसा रखा गया है। इसकी जगह नया संदेश बनाएँ।',
  },
  inapp_status_not_allowed: {
    en: 'This in-app message cannot move to that status from where it is now.',
    ar: 'لا يمكن نقل رسالة التطبيق هذه إلى تلك الحالة من حالتها الحالية.',
    hi: 'यह इन-ऐप संदेश अपनी मौजूदा स्थिति से उस स्थिति में नहीं जा सकता।',
  },
  channel_not_set_up: {
    en: 'This channel is not set up for the brand yet. Choose a provider in Settings › Channels first.',
    ar: 'هذه القناة غير مُعدّة لهذه العلامة التجارية بعد. اختر مزوّدًا من الإعدادات › القنوات أولًا.',
    hi: 'इस ब्रांड के लिए यह चैनल अभी सेट नहीं है। पहले सेटिंग्स › चैनल में कोई प्रदाता चुनें।',
  },
  channel_message_blocked: {
    en: 'This message was blocked by the compliance check, so nothing can be simulated for it.',
    ar: 'حُظرت هذه الرسالة في فحص الامتثال، لذلك لا يمكن محاكاة أي شيء لها.',
    hi: 'यह संदेश अनुपालन जाँच में रोका गया था, इसलिए इसके लिए कुछ भी सिम्युलेट नहीं किया जा सकता।',
  },
  live_sending_off: {
    en: 'Live sending is switched off for this company, so no real provider was called. An Owner can switch it on in Settings › Sending.',
    ar: 'الإرسال الفعلي متوقف لهذه الشركة، لذلك لم يُستدعَ أي مزوّد حقيقي. يمكن للمالك تشغيله من الإعدادات › الإرسال.',
    hi: 'इस कंपनी के लिए लाइव भेजना बंद है, इसलिए किसी असली प्रदाता को नहीं बुलाया गया। कोई Owner इसे सेटिंग्स › भेजना में चालू कर सकता है।',
  },
  email_live_calls_off: {
    en: 'Live email sending is switched off on this server, so no real email provider was called. Your WHIN-MKT administrator can switch it on.',
    ar: 'إرسال البريد الإلكتروني الفعلي متوقف على هذا الخادم، لذلك لم يُستدعَ أي مزوّد بريد حقيقي. يمكن لمسؤول WHIN-MKT تشغيله.',
    hi: 'इस सर्वर पर लाइव ईमेल भेजना बंद है, इसलिए किसी असली ईमेल प्रदाता को नहीं बुलाया गया। आपका WHIN-MKT व्यवस्थापक इसे चालू कर सकता है।',
  },
  social_live_pilot: {
    en: 'This is a test site: live social accounts cannot be connected here. Practice accounts work as before.',
    ar: 'هذا موقع تجريبي: لا يمكن ربط حسابات تواصل اجتماعي فعلية هنا. تعمل الحسابات التجريبية كما كانت.',
    hi: 'यह एक टेस्ट साइट है: यहाँ असली सोशल खाते नहीं जोड़े जा सकते। अभ्यास खाते पहले की तरह काम करते हैं।',
  },
  social_live_network_not_built: {
    en: 'X has no live connection yet. Connect a practice account, or choose Facebook, Instagram, LinkedIn, TikTok or YouTube.',
    ar: 'لا يوجد ربط فعلي لمنصة X بعد. اربط حسابًا تجريبيًا، أو اختر فيسبوك أو إنستغرام أو لينكدإن أو تيك توك أو يوتيوب.',
    hi: 'X के लिए अभी कोई लाइव कनेक्शन नहीं है। अभ्यास खाता जोड़ें, या Facebook, Instagram, LinkedIn, TikTok या YouTube चुनें।',
  },
  social_live_keys_missing: {
    en: 'This server has no developer app keys for this network, so a live account cannot be connected. Ask your WHIN-MKT administrator to add them.',
    ar: 'لا توجد على هذا الخادم مفاتيح تطبيق المطوّر لهذه الشبكة، لذلك لا يمكن ربط حساب فعلي. اطلب من مسؤول WHIN-MKT إضافتها.',
    hi: 'इस सर्वर पर इस नेटवर्क की डेवलपर ऐप कुंजियाँ नहीं हैं, इसलिए लाइव खाता नहीं जोड़ा जा सकता। अपने WHIN-MKT व्यवस्थापक से इन्हें जोड़ने को कहें।',
  },
  social_live_calls_off: {
    en: 'Live calls to the social networks are switched off on this server, so the connection could not be finished. Nothing was sent to the network.',
    ar: 'الاتصالات الفعلية بشبكات التواصل الاجتماعي متوقفة على هذا الخادم، لذلك تعذّر إكمال الربط. لم يُرسَل شيء إلى الشبكة.',
    hi: 'इस सर्वर पर सोशल नेटवर्क से लाइव कॉल बंद हैं, इसलिए कनेक्शन पूरा नहीं हो सका। नेटवर्क को कुछ नहीं भेजा गया।',
  },
  social_live_unreachable: {
    en: 'The network did not answer, so the account was not connected. Try connecting again in a few minutes.',
    ar: 'لم تستجب الشبكة، لذلك لم يُربط الحساب. حاول الربط مرة أخرى بعد بضع دقائق.',
    hi: 'नेटवर्क ने जवाब नहीं दिया, इसलिए खाता नहीं जुड़ा। कुछ मिनट बाद फिर से जोड़कर देखें।',
  },
  social_live_no_account: {
    en: 'The network found no page, business account or channel this sign-in may post to. Check the account’s role on the network, then connect again.',
    ar: 'لم تجد الشبكة صفحة أو حساب أعمال أو قناة يُسمح لتسجيل الدخول هذا بالنشر عليها. تحقّق من دور الحساب على الشبكة ثم أعد الربط.',
    hi: 'नेटवर्क को कोई पेज, बिज़नेस खाता या चैनल नहीं मिला जिस पर यह साइन-इन पोस्ट कर सके। नेटवर्क पर खाते की भूमिका जाँचें, फिर दोबारा जोड़ें।',
  },
  ads_live_pilot: {
    en: 'This is a test site: live ad accounts cannot be connected here. Practice accounts work as before.',
    ar: 'هذا موقع تجريبي: لا يمكن ربط حسابات إعلانية فعلية هنا. تعمل الحسابات التجريبية كما كانت.',
    hi: 'यह एक टेस्ट साइट है: यहाँ असली विज्ञापन खाते नहीं जोड़े जा सकते। अभ्यास खाते पहले की तरह काम करते हैं।',
  },
  ads_live_keys_missing: {
    en: 'This server has no developer credentials for this ad platform, so a live account cannot be connected. Ask your WHIN-MKT administrator to add them.',
    ar: 'لا توجد على هذا الخادم بيانات اعتماد المطوّر لمنصة الإعلانات هذه، لذلك لا يمكن ربط حساب فعلي. اطلب من مسؤول WHIN-MKT إضافتها.',
    hi: 'इस सर्वर पर इस विज्ञापन प्लेटफ़ॉर्म के डेवलपर क्रेडेंशियल नहीं हैं, इसलिए लाइव खाता नहीं जोड़ा जा सकता। अपने WHIN-MKT व्यवस्थापक से इन्हें जोड़ने को कहें।',
  },
  ads_live_calls_off: {
    en: 'Live calls to the ad platforms are switched off on this server, so the connection could not be finished. Nothing was sent to the platform.',
    ar: 'الاتصالات الفعلية بمنصات الإعلانات متوقفة على هذا الخادم، لذلك تعذّر إكمال الربط. لم يُرسَل شيء إلى المنصة.',
    hi: 'इस सर्वर पर विज्ञापन प्लेटफ़ॉर्म से लाइव कॉल बंद हैं, इसलिए कनेक्शन पूरा नहीं हो सका। प्लेटफ़ॉर्म को कुछ नहीं भेजा गया।',
  },
  email_promotional_paused: {
    en: 'Promotional email for this brand is paused because of its complaint or bounce rate. Transactional email still goes out. An Owner or Marketing manager can resume it in Settings › Sending › Deliverability.',
    ar: 'البريد الترويجي لهذه العلامة التجارية متوقف مؤقتًا بسبب معدل الشكاوى أو الارتداد. ما زال البريد التشغيلي يُرسل. يمكن للمالك أو مدير التسويق استئنافه من الإعدادات › الإرسال › قابلية التسليم.',
    hi: 'शिकायत या बाउंस दर के कारण इस ब्रांड का प्रचार ईमेल रुका हुआ है। लेन-देन वाला ईमेल अब भी जाता है। कोई Owner या मार्केटिंग मैनेजर इसे सेटिंग्स › भेजना › डिलीवरेबिलिटी में फिर शुरू कर सकता है।',
  },
  deliverability_not_paused: {
    en: 'Promotional email for this brand is not paused.',
    ar: 'البريد الترويجي لهذه العلامة التجارية غير متوقف.',
    hi: 'इस ब्रांड का प्रचार ईमेल रुका हुआ नहीं है।',
  },
  deliverability_practice_only: {
    en: 'Simulated provider events can only be added to a practice email set-up on this computer or the test site.',
    ar: 'لا يمكن إضافة أحداث مزوّد محاكاة إلا إلى إعداد بريد تجريبي على هذا الجهاز أو الموقع التجريبي.',
    hi: 'सिम्युलेटेड प्रदाता इवेंट सिर्फ़ इस कंप्यूटर या टेस्ट साइट पर अभ्यास ईमेल सेट-अप में जोड़े जा सकते हैं।',
  },
  deliverability_pool_needs_dedicated: {
    en: 'An IP or pool name is only kept for a dedicated IP. Choose a dedicated IP in the brand’s email set-up first.',
    ar: 'يُحفظ اسم عنوان IP أو المجموعة لعنوان IP مخصّص فقط. اختر عنوان IP مخصّصًا في إعداد البريد للعلامة التجارية أولًا.',
    hi: 'IP या पूल का नाम सिर्फ़ समर्पित IP के लिए रखा जाता है। पहले ब्रांड के ईमेल सेट-अप में समर्पित IP चुनें।',
  },
} as const;
