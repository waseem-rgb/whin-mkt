// M26: the error messages of the personalisation engine (kept in their own file so parallel modules
// do not edit the same lines; spread into MESSAGES in messages.ts).
export const PERSONAL_MESSAGES = {
  personal_archived: {
    en: 'This has been archived and is kept as it was. Make a new one instead.',
    ar: 'تمت أرشفة هذا العنصر ويُحفظ كما كان. أنشئ عنصرًا جديدًا بدلًا منه.',
    hi: 'इसे संग्रहित कर दिया गया है और यह जैसा था वैसा ही रखा गया है। इसकी जगह नया बनाएँ।',
  },
  personal_status_not_allowed: {
    en: 'This status change is not allowed from the current status.',
    ar: 'لا يُسمح بتغيير الحالة هذا من الحالة الحالية.',
    hi: 'मौजूदा स्थिति से यह स्थिति बदलना संभव नहीं है।',
  },
  personal_key_taken: {
    en: 'This brand already uses this key. Choose another key.',
    ar: 'تستخدم هذه العلامة التجارية هذا المفتاح بالفعل. اختر مفتاحًا آخر.',
    hi: 'यह ब्रांड पहले से इस की (key) का इस्तेमाल करता है। कोई दूसरी की चुनें।',
  },
  personal_default_last: {
    en: 'The default version must be the last one, and there can be only one.',
    ar: 'يجب أن تكون النسخة الافتراضية هي الأخيرة، ولا يمكن أن تكون هناك إلا واحدة.',
    hi: 'डिफ़ॉल्ट संस्करण आख़िरी होना चाहिए, और सिर्फ़ एक ही हो सकता है।',
  },
} as const;
