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
} as const;
