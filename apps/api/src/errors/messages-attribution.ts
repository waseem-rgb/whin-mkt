// M28: the error messages of Attribution 2 (kept in their own file so parallel modules do not edit
// the same lines; spread into MESSAGES in messages.ts).
export const ATTRIBUTION_MESSAGES = {
  mmm_run_busy: {
    en: 'A mix model run is already waiting or running. Wait for it to finish, then run it again.',
    ar: 'هناك تشغيل لنموذج المزيج التسويقي قيد الانتظار أو التنفيذ. انتظر حتى ينتهي ثم شغّله مرة أخرى.',
    hi: 'मिक्स मॉडल का एक रन पहले से प्रतीक्षा में है या चल रहा है। उसके पूरा होने तक रुकें, फिर दोबारा चलाएँ।',
  },
  mmm_no_model: {
    en: 'There is no finished mix model for this data yet. Run the mix model first.',
    ar: 'لا يوجد نموذج مزيج مكتمل لهذه البيانات بعد. شغّل نموذج المزيج أولاً.',
    hi: 'इस डेटा के लिए अभी कोई पूरा मिक्स मॉडल नहीं है। पहले मिक्स मॉडल चलाएँ।',
  },
  lift_not_draft: {
    en: 'Only a draft lift test can be changed or started.',
    ar: 'يمكن تعديل اختبار الأثر أو بدؤه فقط وهو مسودة.',
    hi: 'केवल ड्राफ़्ट लिफ़्ट टेस्ट ही बदला या शुरू किया जा सकता है।',
  },
  lift_not_running: {
    en: 'This lift test is not running.',
    ar: 'اختبار الأثر هذا ليس قيد التشغيل.',
    hi: 'यह लिफ़्ट टेस्ट नहीं चल रहा है।',
  },
  lift_running: {
    en: 'End the lift test before deleting it.',
    ar: 'أنهِ اختبار الأثر قبل حذفه.',
    hi: 'हटाने से पहले लिफ़्ट टेस्ट समाप्त करें।',
  },
  lift_no_members: {
    en: 'The list or segment has no active people to split.',
    ar: 'لا يوجد في القائمة أو الشريحة أشخاص نشطون لتقسيمهم.',
    hi: 'सूची या सेगमेंट में बाँटने के लिए कोई सक्रिय व्यक्ति नहीं है।',
  },
  lift_cities_overlap: {
    en: 'A city cannot be both a test city and a control city.',
    ar: 'لا يمكن أن تكون المدينة مدينة اختبار ومدينة مقارنة معاً.',
    hi: 'कोई शहर टेस्ट शहर और कंट्रोल शहर दोनों नहीं हो सकता।',
  },
  opportunity_from_crm: {
    en: 'This opportunity comes from WHIN-CRM: change it there (only its account can be set here).',
    ar: 'هذه الفرصة واردة من WHIN-CRM: عدّلها هناك (يمكن هنا تعيين حسابها فقط).',
    hi: 'यह अवसर WHIN-CRM से आया है: इसे वहीं बदलें (यहाँ केवल इसका खाता सेट किया जा सकता है)।',
  },
  offline_columns: {
    en: 'The file needs a header line with at least the columns "order id" and "amount", and an "email" or "phone" column.',
    ar: 'يحتاج الملف إلى سطر عناوين يتضمن على الأقل العمودين "order id" و"amount"، وعمود "email" أو "phone".',
    hi: 'फ़ाइल में हेडर लाइन चाहिए, जिसमें कम से कम "order id" और "amount" कॉलम हों, और एक "email" या "phone" कॉलम हो।',
  },
  offline_too_many_rows: {
    en: 'Too many rows: upload at most 5,000 sales at a time.',
    ar: 'عدد الصفوف كبير جداً: ارفع 5,000 عملية بيع كحد أقصى في كل مرة.',
    hi: 'बहुत अधिक पंक्तियाँ: एक बार में अधिकतम 5,000 बिक्री अपलोड करें।',
  },
} as const;
