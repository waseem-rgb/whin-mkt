// Error messages in English, Arabic and Hindi. Every error code the API sends is listed here,
// so a screen can always show a sentence in the person's language.

export const LANGUAGES = ['en', 'ar', 'hi'] as const;
export type Language = (typeof LANGUAGES)[number];

import { CHANNEL_MESSAGES } from './messages-channels.js';
import { PERSONAL_MESSAGES } from './messages-personal.js';
import { EXPERIMENT_MESSAGES } from './messages-experiments.js';
import { ATTRIBUTION_MESSAGES } from './messages-attribution.js';
import { AGENT_MESSAGES } from './messages-agents.js';

const MESSAGES = {
  // M20: real channels and the Send Governor (their own file).
  ...CHANNEL_MESSAGES,
  // M26: the personalisation engine (its own file).
  ...PERSONAL_MESSAGES,
  // M27: experimentation (its own file).
  ...EXPERIMENT_MESSAGES,
  // M28: Attribution 2 (its own file).
  ...ATTRIBUTION_MESSAGES,
  // M29: Agents 2 (its own file).
  ...AGENT_MESSAGES,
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
  // M00-04: company, brands, users and sign-in
  field_too_long: {
    en: 'This is too long.',
    ar: 'هذا النص طويل جدًا.',
    hi: 'यह बहुत लंबा है।',
  },
  invalid_choice: {
    en: 'Choose one of the options.',
    ar: 'اختر أحد الخيارات.',
    hi: 'विकल्पों में से एक चुनें।',
  },
  invalid_email: {
    en: 'Enter a valid email address.',
    ar: 'أدخل عنوان بريد إلكتروني صحيحًا.',
    hi: 'एक मान्य ईमेल पता दर्ज करें।',
  },
  password_too_short: {
    en: 'Use at least 10 characters.',
    ar: 'استخدم 10 أحرف على الأقل.',
    hi: 'कम से कम 10 अक्षर इस्तेमाल करें।',
  },
  password_too_long: {
    en: 'Use at most 128 characters.',
    ar: 'استخدم 128 حرفًا على الأكثر.',
    hi: 'अधिकतम 128 अक्षर इस्तेमाल करें।',
  },
  wrong_password: {
    en: 'This password is not right.',
    ar: 'كلمة المرور هذه غير صحيحة.',
    hi: 'यह पासवर्ड सही नहीं है।',
  },
  brand_name_taken: {
    en: 'Another brand already has this name.',
    ar: 'توجد علامة تجارية أخرى بهذا الاسم.',
    hi: 'इस नाम का एक और ब्रांड पहले से है।',
  },
  last_active_brand: {
    en: 'A company needs at least one active brand. Add another brand before archiving this one.',
    ar: 'تحتاج الشركة إلى علامة تجارية نشطة واحدة على الأقل. أضف علامة أخرى قبل أرشفة هذه.',
    hi: 'कंपनी में कम से कम एक सक्रिय ब्रांड होना चाहिए। इसे संग्रहित करने से पहले दूसरा ब्रांड जोड़ें।',
  },
  already_member: {
    en: 'This person is already a member of the company.',
    ar: 'هذا الشخص عضو في الشركة بالفعل.',
    hi: 'यह व्यक्ति पहले से कंपनी का सदस्य है।',
  },
  already_invited: {
    en: 'This person already has an open invitation. Resend it instead.',
    ar: 'لدى هذا الشخص دعوة مفتوحة بالفعل. أعد إرسالها بدلًا من ذلك.',
    hi: 'इस व्यक्ति के पास पहले से एक खुला निमंत्रण है। उसे दोबारा भेजें।',
  },
  invitation_invalid: {
    en: 'This invitation link is not valid. Ask for a new invitation.',
    ar: 'رابط الدعوة هذا غير صالح. اطلب دعوة جديدة.',
    hi: 'यह निमंत्रण लिंक मान्य नहीं है। नया निमंत्रण माँगें।',
  },
  invitation_expired: {
    en: 'This invitation has expired. Ask for a new invitation.',
    ar: 'انتهت صلاحية هذه الدعوة. اطلب دعوة جديدة.',
    hi: 'यह निमंत्रण समाप्त हो गया है। नया निमंत्रण माँगें।',
  },
  invitation_used: {
    en: 'This invitation has already been used. Sign in instead.',
    ar: 'تم استخدام هذه الدعوة بالفعل. سجّل الدخول بدلًا من ذلك.',
    hi: 'यह निमंत्रण पहले ही इस्तेमाल हो चुका है। इसके बजाय साइन इन करें।',
  },
  unsupported_media_type: {
    en: 'Send this request as JSON.',
    ar: 'أرسل هذا الطلب بصيغة JSON.',
    hi: 'यह अनुरोध JSON में भेजें।',
  },
  // M00 system test (R1 CW-1): one company per tab.
  company_changed: {
    en: 'This page was opened for another company. It will reload with the company you have open now.',
    ar: 'فُتحت هذه الصفحة لشركة أخرى. ستُعاد تحميلها بالشركة المفتوحة لديك الآن.',
    hi: 'यह पेज किसी दूसरी कंपनी के लिए खोला गया था। यह अभी खुली कंपनी के साथ फिर से लोड होगा।',
  },
  company_left: {
    en: 'You no longer belong to the company you had open. Choose another company.',
    ar: 'لم تعد عضوًا في الشركة التي كانت مفتوحة لديك. اختر شركة أخرى.',
    hi: 'अब आप उस कंपनी के सदस्य नहीं हैं जो खुली थी। कोई दूसरी कंपनी चुनें।',
  },
  no_company: {
    en: 'You are not a member of any company yet.',
    ar: 'لست عضوًا في أي شركة بعد.',
    hi: 'आप अभी किसी कंपनी के सदस्य नहीं हैं।',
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
  // M00-10: links to WHIN-Finance and WHIN-CRM
  integration_not_saved: {
    en: 'Save this connection first.',
    ar: 'احفظ هذا الاتصال أولًا.',
    hi: 'पहले यह कनेक्शन सहेजें।',
  },
  integration_live_not_ready: {
    en: 'The live link does not do this yet. Use mock mode for now.',
    ar: 'الربط المباشر لا يدعم هذا بعد. استخدم وضع المحاكاة حاليًا.',
    hi: 'लाइव लिंक अभी यह नहीं करता। फ़िलहाल मॉक मोड इस्तेमाल करें।',
  },
  integration_mock_only: {
    en: 'This works only in mock mode.',
    ar: 'هذا يعمل في وضع المحاكاة فقط.',
    hi: 'यह केवल मॉक मोड में काम करता है।',
  },
  address_not_allowed: {
    en: 'This address is not allowed. Use the public https address of the other system.',
    ar: 'هذا العنوان غير مسموح به. استخدم عنوان https العام للنظام الآخر.',
    hi: 'यह पता अनुमत नहीं है। दूसरे सिस्टम का सार्वजनिक https पता इस्तेमाल करें।',
  },
  credential_required: {
    en: 'Enter the API key again: a saved key is never sent to a new address or mode.',
    ar: 'أدخل مفتاح API مرة أخرى: لا يُرسل المفتاح المحفوظ أبدًا إلى عنوان أو وضع جديد.',
    hi: 'API कुंजी फिर से दर्ज करें: सहेजी गई कुंजी कभी किसी नए पते या मोड पर नहीं भेजी जाती।',
  },
  payload_too_large: {
    en: 'The request is too large.',
    ar: 'الطلب كبير جدًا.',
    hi: 'अनुरोध बहुत बड़ा है।',
  },
  integration_key_invalid: {
    en: 'An API key has at least 8 characters and no spaces.',
    ar: 'يتكوّن مفتاح API من 8 أحرف على الأقل ولا يحتوي على مسافات.',
    hi: 'API कुंजी में कम से कम 8 अक्षर होते हैं और कोई स्पेस नहीं।',
  },
  webhook_signature_invalid: {
    en: 'The webhook signature is missing or not valid.',
    ar: 'توقيع الـ webhook مفقود أو غير صالح.',
    hi: 'वेबहुक हस्ताक्षर नहीं है या मान्य नहीं है।',
  },
  webhook_signature_expired: {
    en: 'The webhook signature is more than 5 minutes old.',
    ar: 'توقيع الـ webhook أقدم من 5 دقائق.',
    hi: 'वेबहुक हस्ताक्षर 5 मिनट से ज़्यादा पुराना है।',
  },
  webhook_body_invalid: {
    en: 'The webhook body is not a valid event.',
    ar: 'محتوى الـ webhook ليس حدثًا صالحًا.',
    hi: 'वेबहुक का मुख्य भाग मान्य इवेंट नहीं है।',
  },
  // M00-05: roles, permissions and approval limits
  last_owner: {
    en: 'A company always keeps at least one owner.',
    ar: 'يجب أن يبقى للشركة مالك واحد على الأقل دائمًا.',
    hi: 'कंपनी में हमेशा कम से कम एक मालिक होना चाहिए।',
  },
  own_role: {
    en: 'You cannot change your own role. Ask another owner.',
    ar: 'لا يمكنك تغيير دورك بنفسك. اطلب ذلك من مالك آخر.',
    hi: 'आप अपनी भूमिका खुद नहीं बदल सकते। किसी दूसरे मालिक से कहें।',
  },
  own_membership: {
    en: 'You cannot remove yourself. Ask another owner.',
    ar: 'لا يمكنك إزالة نفسك. اطلب ذلك من مالك آخر.',
    hi: 'आप खुद को नहीं हटा सकते। किसी दूसरे मालिक से कहें।',
  },
  owner_invite_only: {
    en: 'Only an owner can invite another owner or manage that invitation.',
    ar: 'لا يمكن دعوة مالك جديد أو إدارة دعوته إلا من قِبل مالك.',
    hi: 'केवल मालिक ही किसी दूसरे मालिक को आमंत्रित कर सकता है या उस आमंत्रण को संभाल सकता है।',
  },
  currency_mismatch: {
    en: 'Use the company’s currency for this amount.',
    ar: 'استخدم عملة الشركة لهذا المبلغ.',
    hi: 'इस राशि के लिए कंपनी की मुद्रा का उपयोग करें।',
  },
  brands_required: {
    en: 'Choose at least one brand for an agency member.',
    ar: 'اختر علامة تجارية واحدة على الأقل لعضو الوكالة.',
    hi: 'एजेंसी सदस्य के लिए कम से कम एक ब्रांड चुनें।',
  },
  // M00-09: audit log
  date_range_reversed: {
    en: 'The end date must be on or after the start date.',
    ar: 'يجب أن يكون تاريخ النهاية في تاريخ البداية أو بعده.',
    hi: 'अंतिम तारीख़ शुरुआती तारीख़ के दिन या उसके बाद की होनी चाहिए।',
  },
  // M00-08: Inbox and approvals
  request_not_awaiting: {
    en: 'This request is no longer awaiting approval. Refresh to see what changed.',
    ar: 'هذا الطلب لم يعد بانتظار الموافقة. حدّث الصفحة لترى ما تغيّر.',
    hi: 'यह अनुरोध अब मंज़ूरी की प्रतीक्षा में नहीं है। क्या बदला, यह देखने के लिए पेज रीफ़्रेश करें।',
  },
  own_request: {
    en: 'You raised this request, so someone else must decide it.',
    ar: 'أنت من قدّم هذا الطلب، لذلك يجب أن يقرّر فيه شخص آخر.',
    hi: 'यह अनुरोध आपने किया है, इसलिए इस पर फ़ैसला किसी और को करना होगा।',
  },
  approval_not_allowed: {
    en: 'Your role cannot decide this kind of request.',
    ar: 'دورك لا يسمح لك بالبتّ في هذا النوع من الطلبات.',
    hi: 'आपकी भूमिका इस तरह के अनुरोध पर फ़ैसला नहीं कर सकती।',
  },
  approval_over_limit: {
    en: 'This request is over your own approval limit. Send it back, or ask someone with a higher limit to approve it.',
    ar: 'هذا الطلب يتجاوز حدّ الموافقة الخاص بك. أعده للتعديل، أو اطلب الموافقة من شخص لديه حدّ أعلى.',
    hi: 'यह अनुरोध आपकी अपनी मंज़ूरी सीमा से ज़्यादा है। इसे वापस भेजें, या ज़्यादा सीमा वाले किसी व्यक्ति से मंज़ूरी दिलवाएँ।',
  },
  not_requester: {
    en: 'Only the person who raised this request can do this.',
    ar: 'لا يمكن القيام بذلك إلا لمن قدّم هذا الطلب.',
    hi: 'यह केवल वही व्यक्ति कर सकता है जिसने यह अनुरोध किया है।',
  },
  not_low_risk: {
    en: 'Only low-risk requests can be approved together. Open this one to decide it.',
    ar: 'لا يمكن الموافقة معًا إلا على الطلبات منخفضة المخاطر. افتح هذا الطلب لتقرّر فيه.',
    hi: 'केवल कम जोखिम वाले अनुरोध एक साथ मंज़ूर किए जा सकते हैं। इस पर फ़ैसला करने के लिए इसे खोलें।',
  },
  // M00-11: company sign-up and password reset
  sign_up_code_wrong: {
    en: 'This code is not right. Check the latest email and try again.',
    ar: 'هذا الرمز غير صحيح. تحقّق من أحدث رسالة بريد إلكتروني وحاول مرة أخرى.',
    hi: 'यह कोड सही नहीं है। सबसे नया ईमेल देखें और फिर से कोशिश करें।',
  },
  sign_up_code_expired: {
    en: 'This code has expired. Fill in the sign-up form again to get a new code.',
    ar: 'انتهت صلاحية هذا الرمز. املأ نموذج التسجيل مرة أخرى لتحصل على رمز جديد.',
    hi: 'इस कोड की समय-सीमा ख़त्म हो गई है। नया कोड पाने के लिए साइन-अप फ़ॉर्म फिर से भरें।',
  },
  sign_up_code_used_up: {
    en: 'Too many wrong codes. Fill in the sign-up form again to get a new code.',
    ar: 'أُدخلت رموز خاطئة كثيرة. املأ نموذج التسجيل مرة أخرى لتحصل على رمز جديد.',
    hi: 'बहुत सारे ग़लत कोड। नया कोड पाने के लिए साइन-अप फ़ॉर्म फिर से भरें।',
  },
  reset_link_invalid: {
    en: 'This reset link is not valid or has already been used. Ask for a new link.',
    ar: 'رابط إعادة التعيين هذا غير صالح أو استُخدم من قبل. اطلب رابطًا جديدًا.',
    hi: 'यह रीसेट लिंक मान्य नहीं है या पहले ही इस्तेमाल हो चुका है। नया लिंक माँगें।',
  },
  reset_link_expired: {
    en: 'This reset link has expired. Ask for a new link.',
    ar: 'انتهت صلاحية رابط إعادة التعيين هذا. اطلب رابطًا جديدًا.',
    hi: 'इस रीसेट लिंक की समय-सीमा ख़त्म हो गई है। नया लिंक माँगें।',
  },
  // M01-01, M01-03, M01-04: contacts, consent and privacy notices
  contact_duplicate: {
    en: 'A contact with this email or phone number already exists.',
    ar: 'توجد جهة اتصال بهذا البريد الإلكتروني أو رقم الهاتف بالفعل.',
    hi: 'इस ईमेल या फ़ोन नंबर वाला संपर्क पहले से मौजूद है।',
  },
  phone_invalid: {
    en: 'Enter a valid phone number, with the country code if it is from another country.',
    ar: 'أدخل رقم هاتف صحيحًا، مع رمز الدولة إن كان من دولة أخرى.',
    hi: 'सही फ़ोन नंबर डालें; दूसरे देश का हो तो देश कोड के साथ।',
  },
  contact_archived: {
    en: 'This contact is archived. Restore it first.',
    ar: 'جهة الاتصال هذه مؤرشفة. استعِدها أولًا.',
    hi: 'यह संपर्क संग्रहित है। पहले इसे वापस लाएँ।',
  },
  merge_same_contact: {
    en: 'Choose two different contacts to merge.',
    ar: 'اختر جهتَي اتصال مختلفتين للدمج.',
    hi: 'मिलाने के लिए दो अलग संपर्क चुनें।',
  },
  custom_field_taken: {
    en: 'A field with this key already exists.',
    ar: 'يوجد حقل بهذا المفتاح بالفعل.',
    hi: 'इस कुंजी वाला फ़ील्ड पहले से मौजूद है।',
  },
  notice_not_draft: {
    en: 'This version is published and can no longer be changed. Make a new version instead.',
    ar: 'هذا الإصدار منشور ولا يمكن تغييره. أنشئ إصدارًا جديدًا بدلًا من ذلك.',
    hi: 'यह संस्करण प्रकाशित है और अब बदला नहीं जा सकता। इसकी जगह नया संस्करण बनाएँ।',
  },
  crm_not_connected: {
    en: 'The CRM is not connected. Connect it in Settings → Integrations.',
    ar: 'نظام إدارة العملاء غير متصل. اربطه من الإعدادات ← التكاملات.',
    hi: 'CRM जुड़ा नहीं है। इसे सेटिंग्स → इंटीग्रेशन में जोड़ें।',
  },
  // M01-06: lists and segments
  journey_prediction_forbidden: {
    en: 'Only people who may see scores can use a prediction condition in a journey. Nothing was saved.',
    ar: 'لا يستخدم شرط التوقع في الرحلة إلا من يُسمح له برؤية الدرجات. لم يُحفَظ شيء.',
    hi: 'यात्रा में अनुमान वाली शर्त सिर्फ़ वही लोग इस्तेमाल कर सकते हैं जो स्कोर देख सकते हैं। कुछ भी सहेजा नहीं गया।',
  },
  segment_score_forbidden: {
    en: 'Only people who may see scores can use a score rule, or a segment built on scores. Nothing was done.',
    ar: 'لا يستخدم قاعدة الدرجات، أو شريحة مبنية على الدرجات، إلا من يُسمح له برؤية الدرجات. لم يُنفَّذ شيء.',
    hi: 'स्कोर नियम, या स्कोर पर बना सेगमेंट, सिर्फ़ वही लोग इस्तेमाल कर सकते हैं जो स्कोर देख सकते हैं। कुछ नहीं किया गया।',
  },
  segment_cycle: {
    en: 'A segment cannot include itself, also not through another segment.',
    ar: 'لا يمكن أن تتضمن الشريحة نفسها، ولا عبر شريحة أخرى.',
    hi: 'कोई सेगमेंट ख़ुद को शामिल नहीं कर सकता, किसी दूसरे सेगमेंट के ज़रिए भी नहीं।',
  },
  segment_too_deep: {
    en: 'Groups can be nested at most 3 levels deep.',
    ar: 'يمكن تداخل المجموعات حتى 3 مستويات كحد أقصى.',
    hi: 'समूहों को ज़्यादा से ज़्यादा 3 स्तर तक एक-दूसरे के अंदर रखा जा सकता है।',
  },
  segment_too_many_conditions: {
    en: 'A segment can have at most 50 conditions.',
    ar: 'يمكن أن تحتوي الشريحة على 50 شرطًا كحد أقصى.',
    hi: 'एक सेगमेंट में ज़्यादा से ज़्यादा 50 शर्तें हो सकती हैं।',
  },
  segment_name_taken: {
    en: 'Another list or segment already has this name.',
    ar: 'هناك قائمة أو شريحة أخرى بهذا الاسم بالفعل.',
    hi: 'इस नाम की कोई दूसरी सूची या सेगमेंट पहले से है।',
  },
  segment_archived: {
    en: 'This list or segment is archived. Restore it first.',
    ar: 'هذه القائمة أو الشريحة مؤرشفة. استعِدها أولًا.',
    hi: 'यह सूची या सेगमेंट आर्काइव है। पहले इसे वापस लाएँ।',
  },
  segment_in_use: {
    en: 'Another segment uses this one in its rules. Change that segment first.',
    ar: 'تستخدم شريحة أخرى هذه الشريحة في شروطها. عدّل تلك الشريحة أولًا.',
    hi: 'कोई दूसरा सेगमेंट अपने नियमों में इसका इस्तेमाल करता है। पहले उस सेगमेंट को बदलें।',
  },
  segment_consent_filter_locked: {
    en: 'Only an Owner can include people without consent, and only for service messages.',
    ar: 'لا يمكن إلا للمالك تضمين أشخاص دون موافقتهم، وللرسائل الخدمية فقط.',
    hi: 'बिना सहमति वाले लोगों को केवल Owner शामिल कर सकता है, और केवल सेवा संदेशों के लिए।',
  },
  list_too_many_contacts: {
    en: 'Add at most 1,000 contacts at a time.',
    ar: 'أضف 1,000 جهة اتصال كحد أقصى في كل مرة.',
    hi: 'एक बार में ज़्यादा से ज़्यादा 1,000 संपर्क जोड़ें।',
  },
  // M01-02, M01-08, M01-05: imports, preference centre, rights requests
  import_file_type: {
    en: 'Choose a CSV (.csv) or Excel (.xlsx) file.',
    ar: 'اختر ملف CSV ‏(.csv) أو Excel ‏(.xlsx).',
    hi: 'CSV (.csv) या Excel (.xlsx) फ़ाइल चुनें।',
  },
  import_file_too_large: {
    en: 'The file is larger than 10 MB. Split it into smaller files.',
    ar: 'حجم الملف أكبر من 10 ميغابايت. قسّمه إلى ملفات أصغر.',
    hi: 'फ़ाइल 10 MB से बड़ी है। इसे छोटी फ़ाइलों में बाँटें।',
  },
  import_no_header: {
    en: 'The file needs a first row of column names and at least one row of data.',
    ar: 'يجب أن يحتوي الملف على صف أول بأسماء الأعمدة وصف بيانات واحد على الأقل.',
    hi: 'फ़ाइल की पहली पंक्ति में कॉलम के नाम और कम से कम एक पंक्ति डेटा होना चाहिए।',
  },
  import_too_many_rows: {
    en: 'The file has more than 50,000 rows. Split it into smaller files.',
    ar: 'يحتوي الملف على أكثر من 50,000 صف. قسّمه إلى ملفات أصغر.',
    hi: 'फ़ाइल में 50,000 से ज़्यादा पंक्तियाँ हैं। इसे छोटी फ़ाइलों में बाँटें।',
  },
  import_too_many_columns: {
    en: 'The file has more than 256 columns.',
    ar: 'يحتوي الملف على أكثر من 256 عمودًا.',
    hi: 'फ़ाइल में 256 से ज़्यादा कॉलम हैं।',
  },
  import_file_unreadable: {
    en: 'This file could not be read. Save it again as CSV (UTF-8) or .xlsx and try again.',
    ar: 'تعذّرت قراءة هذا الملف. احفظه مجددًا بصيغة CSV ‏(UTF-8) أو ‎.xlsx وحاول مرة أخرى.',
    hi: 'यह फ़ाइल पढ़ी नहीं जा सकी। इसे CSV (UTF-8) या .xlsx में दोबारा सेव करके फिर कोशिश करें।',
  },
  import_workbook_too_large: {
    en: 'This Excel file is too large once unpacked. Save only the sheet with the contacts.',
    ar: 'ملف Excel هذا كبير جدًا بعد فكّه. احفظ ورقة جهات الاتصال فقط.',
    hi: 'यह Excel फ़ाइल खोलने पर बहुत बड़ी है। केवल संपर्कों वाली शीट सेव करें।',
  },
  import_workbook_macros: {
    en: 'Files with macros or links to other workbooks cannot be imported.',
    ar: 'لا يمكن استيراد ملفات تحتوي على وحدات ماكرو أو روابط إلى مصنفات أخرى.',
    hi: 'मैक्रो या दूसरी वर्कबुक के लिंक वाली फ़ाइलें इंपोर्ट नहीं की जा सकतीं।',
  },
  import_not_draft: {
    en: 'This import is already finished.',
    ar: 'اكتمل هذا الاستيراد بالفعل.',
    hi: 'यह इंपोर्ट पहले ही पूरा हो चुका है।',
  },
  import_has_errors: {
    en: 'Some rows have problems. Nothing was imported: fix the file and try again.',
    ar: 'بعض الصفوف فيها مشكلات. لم يُستورد شيء: صحّح الملف وحاول مرة أخرى.',
    hi: 'कुछ पंक्तियों में समस्याएँ हैं। कुछ भी इंपोर्ट नहीं हुआ: फ़ाइल ठीक करके फिर कोशिश करें।',
  },
  import_no_identifier: {
    en: 'Map at least one column to email, phone or WhatsApp.',
    ar: 'اربط عمودًا واحدًا على الأقل بالبريد الإلكتروني أو الهاتف أو واتساب.',
    hi: 'कम से कम एक कॉलम को ईमेल, फ़ोन या WhatsApp से जोड़ें।',
  },
  import_bought_list: {
    en: 'A bought or scraped list cannot be used as consent for marketing. Import it as not marketable.',
    ar: 'لا يمكن اعتبار قائمة مشتراة أو مجمّعة من الإنترنت موافقة على التسويق. استوردها كجهات غير قابلة للتسويق.',
    hi: 'ख़रीदी गई या इंटरनेट से जुटाई गई सूची को मार्केटिंग की सहमति नहीं माना जा सकता। इसे मार्केटिंग के लिए नहीं के रूप में इंपोर्ट करें।',
  },
  import_proof_required: {
    en: 'Describe where the consent came from and when it was collected.',
    ar: 'صِف مصدر الموافقة ومتى جُمعت.',
    hi: 'बताएँ कि सहमति कहाँ से मिली और कब ली गई।',
  },
  import_consent_value: {
    en: 'Use yes or no (or given / withdrawn) in a consent column.',
    ar: 'استخدم نعم أو لا (أو given / withdrawn) في عمود الموافقة.',
    hi: 'सहमति वाले कॉलम में हाँ या नहीं (या given / withdrawn) लिखें।',
  },
  import_duplicate_in_file: {
    en: 'The same email or phone appears earlier in this file.',
    ar: 'البريد الإلكتروني أو الهاتف نفسه موجود في صف سابق من هذا الملف.',
    hi: 'यही ईमेल या फ़ोन इस फ़ाइल में पहले भी आ चुका है।',
  },
  import_brand_unknown: {
    en: 'No brand with this name (or not one of yours).',
    ar: 'لا توجد علامة تجارية بهذا الاسم (أو ليست من علاماتك).',
    hi: 'इस नाम का कोई ब्रांड नहीं है (या वह आपका नहीं है)।',
  },
  preference_link_invalid: {
    en: 'This link is not valid any more. Use the link in our latest message, or contact us.',
    ar: 'هذا الرابط لم يعد صالحًا. استخدم الرابط في أحدث رسالة منا، أو تواصل معنا.',
    hi: 'यह लिंक अब मान्य नहीं है। हमारे सबसे नए संदेश का लिंक इस्तेमाल करें या हमसे संपर्क करें।',
  },
  privacy_request_closed: {
    en: 'This request is already closed.',
    ar: 'هذا الطلب مغلق بالفعل.',
    hi: 'यह अनुरोध पहले ही बंद हो चुका है।',
  },
  privacy_wrong_type: {
    en: 'This action does not fit this type of request.',
    ar: 'هذا الإجراء لا يناسب هذا النوع من الطلبات.',
    hi: 'यह कार्रवाई इस प्रकार के अनुरोध के लिए नहीं है।',
  },
  privacy_confirm_mismatch: {
    en: 'Type the word exactly as shown to confirm.',
    ar: 'اكتب الكلمة كما تظهر تمامًا للتأكيد.',
    hi: 'पुष्टि के लिए शब्द ठीक वैसा ही लिखें जैसा दिखाया गया है।',
  },
  contact_erased: {
    en: 'This person’s data was erased. Their record cannot be changed.',
    ar: 'مُحيت بيانات هذا الشخص. لا يمكن تغيير سجله.',
    hi: 'इस व्यक्ति का डेटा मिटा दिया गया है। उसका रिकॉर्ड बदला नहीं जा सकता।',
  },
  // M01 system test fixes (MF-3, MF-4, CAN-WAIT 3)
  contact_previously_erased: {
    en: 'This email or phone number belonged to a person whose data was erased at their request. They are not added again unless someone who manages privacy requests confirms that the person asked to be added.',
    ar: 'هذا البريد الإلكتروني أو رقم الهاتف لشخص مُحيت بياناته بناءً على طلبه. لا تُعاد إضافته إلا إذا أكّد مسؤول طلبات الخصوصية أن الشخص طلب إضافته.',
    hi: 'यह ईमेल या फ़ोन नंबर ऐसे व्यक्ति का था जिसका डेटा उसके अनुरोध पर मिटाया गया। उसे दोबारा तभी जोड़ा जाता है जब गोपनीयता अनुरोध संभालने वाला व्यक्ति पुष्टि करे कि उसने ख़ुद जोड़ने को कहा है।',
  },
  consent_device_not_allowed: {
    en: 'The IP address and device are recorded only when the person acts themselves (a form or the preference page). Write what happened in the proof instead.',
    ar: 'يُسجَّل عنوان IP والجهاز فقط عندما يتصرّف الشخص بنفسه (نموذج أو صفحة التفضيلات). اكتب ما حدث في الإثبات بدلًا من ذلك.',
    hi: 'IP पता और डिवाइस तभी दर्ज होते हैं जब व्यक्ति ख़ुद कुछ करे (फ़ॉर्म या प्राथमिकता पेज)। इसके बजाय जो हुआ वह प्रमाण में लिखें।',
  },
  privacy_confirm_invalid: {
    en: 'This confirmation link is not valid any more. It works once, for 24 hours. Ask again from the link in our latest message.',
    ar: 'رابط التأكيد هذا لم يعد صالحًا. يصلح لمرة واحدة ولمدة 24 ساعة. اطلب مجددًا من الرابط في أحدث رسالة منا.',
    hi: 'यह पुष्टि लिंक अब मान्य नहीं है। यह एक बार, 24 घंटे तक काम करता है। हमारे सबसे नए संदेश के लिंक से फिर से अनुरोध करें।',
  },
  privacy_not_confirmed: {
    en: 'The person has not confirmed this request yet. Wait for their confirmation, or check their identity and record it first.',
    ar: 'لم يؤكّد الشخص هذا الطلب بعد. انتظر تأكيده، أو تحقّق من هويته وسجّل ذلك أولًا.',
    hi: 'व्यक्ति ने अभी इस अनुरोध की पुष्टि नहीं की है। उसकी पुष्टि का इंतज़ार करें, या पहले उसकी पहचान जाँचकर दर्ज करें।',
  },
  privacy_already_confirmed: {
    en: 'This request is already confirmed.',
    ar: 'هذا الطلب مؤكَّد بالفعل.',
    hi: 'इस अनुरोध की पुष्टि पहले ही हो चुकी है।',
  },
  pdf_unavailable: {
    en: 'The PDF could not be made right now. Download the JSON file, or try again later.',
    ar: 'تعذّر إنشاء ملف PDF الآن. نزّل ملف JSON أو حاول لاحقًا.',
    hi: 'अभी PDF नहीं बन सकी। JSON फ़ाइल डाउनलोड करें या बाद में कोशिश करें।',
  },
  // M02-01, M02-04, M02-05: AI gateway, agent runtime, AI & agents settings
  ai_off: {
    en: 'AI is switched off on this server.',
    ar: 'الذكاء الاصطناعي متوقف على هذا الخادم.',
    hi: 'इस सर्वर पर AI बंद है।',
  },
  // M19-07: only India can be chosen for now.
  data_region_not_available: {
    en: 'That data region is not available yet. India is the only region for now.',
    ar: 'منطقة البيانات هذه غير متاحة بعد. الهند هي المنطقة الوحيدة حاليًا.',
    hi: 'यह डेटा क्षेत्र अभी उपलब्ध नहीं है। फ़िलहाल केवल भारत उपलब्ध है।',
  },
  ai_region_not_allowed: {
    en: 'AI is not available for your company right now. Please contact support.',
    ar: 'الذكاء الاصطناعي غير متاح لشركتك حاليًا. يُرجى التواصل مع الدعم.',
    hi: 'AI अभी आपकी कंपनी के लिए उपलब्ध नहीं है। कृपया सपोर्ट से संपर्क करें।',
  },
  ai_budget_reached: {
    en: "This month's AI budget is used up. An Owner can raise it in Settings → AI & agents.",
    ar: 'استُنفدت ميزانية الذكاء الاصطناعي لهذا الشهر. يمكن للمالك رفعها من الإعدادات ← الذكاء الاصطناعي والوكلاء.',
    hi: 'इस महीने का AI बजट ख़त्म हो गया है। कोई Owner इसे सेटिंग्स → AI और एजेंट में बढ़ा सकता है।',
  },
  ai_unavailable: {
    en: 'The AI service is not answering right now. Please try again in a few minutes.',
    ar: 'خدمة الذكاء الاصطناعي لا تستجيب الآن. يرجى المحاولة بعد دقائق.',
    hi: 'AI सेवा अभी जवाब नहीं दे रही है। कृपया कुछ मिनट बाद फिर कोशिश करें।',
  },
  ai_invalid_output: {
    en: 'The AI answer could not be used. Please try again.',
    ar: 'تعذّر استخدام إجابة الذكاء الاصطناعي. يرجى المحاولة مرة أخرى.',
    hi: 'AI का जवाब इस्तेमाल नहीं किया जा सका। कृपया फिर कोशिश करें।',
  },
  agent_off: {
    en: 'This agent is switched off. An Owner can switch it on in Settings → AI & agents.',
    ar: 'هذا الوكيل متوقف. يمكن للمالك تشغيله من الإعدادات ← الذكاء الاصطناعي والوكلاء.',
    hi: 'यह एजेंट बंद है। कोई Owner इसे सेटिंग्स → AI और एजेंट में चालू कर सकता है।',
  },
  agent_not_runnable: {
    en: 'The Compliance guard checks every send by itself; it is not run as an agent.',
    ar: 'حارس الامتثال يفحص كل إرسال تلقائيًا؛ ولا يُشغَّل كوكيل.',
    hi: 'कंप्लायंस गार्ड हर भेजे जाने वाले संदेश को ख़ुद जाँचता है; इसे एजेंट की तरह नहीं चलाया जाता।',
  },
  // M17-04: assistant tokens and the MCP server.
  assistant_token_invalid: {
    en: 'This assistant token is not valid: it is unknown, expired or revoked. Make a new one in Settings → Assistants.',
    ar: 'رمز المساعد هذا غير صالح: غير معروف أو منتهي الصلاحية أو مُلغى. أنشئ رمزًا جديدًا من الإعدادات ← المساعدون.',
    hi: 'यह असिस्टेंट टोकन मान्य नहीं है: अज्ञात, समाप्त या रद्द है। सेटिंग्स → असिस्टेंट में नया बनाएँ।',
  },
  assistant_token_limit: {
    en: 'You already have 5 active assistant tokens. Revoke one before making another.',
    ar: 'لديك بالفعل 5 رموز مساعد نشطة. ألغِ أحدها قبل إنشاء رمز آخر.',
    hi: 'आपके पास पहले से 5 सक्रिय असिस्टेंट टोकन हैं। नया बनाने से पहले एक रद्द करें।',
  },
  assistant_token_revoked: {
    en: 'This assistant token is already revoked.',
    ar: 'رمز المساعد هذا مُلغى بالفعل.',
    hi: 'यह असिस्टेंट टोकन पहले ही रद्द हो चुका है।',
  },
  // M21: the customer data platform (Events API write keys, identity graph, accounts).
  cdp_key_invalid: {
    en: 'This write key is not valid: it is unknown or revoked. Make a new one in Settings → Data sources.',
    ar: 'مفتاح الكتابة هذا غير صالح: غير معروف أو مُلغى. أنشئ مفتاحًا جديدًا من الإعدادات ← مصادر البيانات.',
    hi: 'यह राइट की मान्य नहीं है: अज्ञात है या रद्द हो चुकी है। सेटिंग्स → डेटा स्रोत में नई बनाएँ।',
  },
  cdp_origin_not_allowed: {
    en: 'This website is not allowed to send events with this write key.',
    ar: 'لا يُسمح لهذا الموقع بإرسال أحداث بمفتاح الكتابة هذا.',
    hi: 'इस वेबसाइट को इस राइट की से इवेंट भेजने की अनुमति नहीं है।',
  },
  cdp_event_invalid: {
    en: 'The events could not be read. Send JSON with a type (track, identify, page or screen) and an anonymousId or userId.',
    ar: 'تعذّرت قراءة الأحداث. أرسل JSON يتضمن نوعًا (track أو identify أو page أو screen) ومعرّف anonymousId أو userId.',
    hi: 'इवेंट पढ़े नहीं जा सके। JSON भेजें जिसमें type (track, identify, page या screen) और anonymousId या userId हो।',
  },
  cdp_batch_too_large: {
    en: 'Too many events in one request: send at most 100.',
    ar: 'أحداث كثيرة جدًا في طلب واحد: أرسل 100 حدث على الأكثر.',
    hi: 'एक अनुरोध में बहुत ज़्यादा इवेंट: अधिकतम 100 भेजें।',
  },
  cdp_source_revoked: {
    en: 'This data source is already revoked.',
    ar: 'مصدر البيانات هذا مُلغى بالفعل.',
    hi: 'यह डेटा स्रोत पहले ही रद्द हो चुका है।',
  },
  unmerge_done: {
    en: 'This merge was already undone.',
    ar: 'تم التراجع عن هذا الدمج بالفعل.',
    hi: 'यह मर्ज पहले ही पलटा जा चुका है।',
  },
  unmerge_later_merge: {
    en: 'This merge cannot be undone: a later merge involving the same people must be undone first.',
    ar: 'لا يمكن التراجع عن هذا الدمج: يجب أولًا التراجع عن دمج لاحق يشمل الأشخاص أنفسهم.',
    hi: 'यह मर्ज पलटा नहीं जा सकता: पहले उन्हीं लोगों वाला बाद का मर्ज पलटें।',
  },
  account_free_mail_domain: {
    en: 'A free email domain (like gmail.com) cannot be an account’s domain.',
    ar: 'لا يمكن أن يكون نطاق بريد مجاني (مثل gmail.com) نطاقًا لحساب.',
    hi: 'मुफ़्त ईमेल डोमेन (जैसे gmail.com) किसी अकाउंट का डोमेन नहीं हो सकता।',
  },
  account_domain_taken: {
    en: 'Another account already has this domain.',
    ar: 'لدى حساب آخر هذا النطاق بالفعل.',
    hi: 'यह डोमेन पहले से किसी दूसरे अकाउंट का है।',
  },
  account_member_elsewhere: {
    en: 'This contact is already in another account. Remove them there first.',
    ar: 'جهة الاتصال هذه موجودة في حساب آخر بالفعل. أزلها من هناك أولًا.',
    hi: 'यह संपर्क पहले से किसी दूसरे अकाउंट में है। पहले उसे वहाँ से हटाएँ।',
  },
  identity_match_closed: {
    en: 'This possible match was already decided or no longer applies.',
    ar: 'تم البت في هذا التطابق المحتمل بالفعل أو لم يعد ينطبق.',
    hi: 'इस संभावित मिलान पर पहले ही फ़ैसला हो चुका है या यह अब लागू नहीं है।',
  },
  compliance_guard_locked: {
    en: 'The Compliance guard is always on and cannot be changed.',
    ar: 'حارس الامتثال يعمل دائمًا ولا يمكن تغييره.',
    hi: 'कंप्लायंस गार्ड हमेशा चालू रहता है और इसे बदला नहीं जा सकता।',
  },
  agent_action_gone: {
    en: 'This agent action can no longer be run (the tool or the person it was for has changed).',
    ar: 'لم يعد بالإمكان تنفيذ إجراء الوكيل هذا (تغيّرت الأداة أو الشخص الذي طُلب لأجله).',
    hi: 'एजेंट की यह कार्रवाई अब नहीं चलाई जा सकती (टूल या वह व्यक्ति बदल गया है जिसके लिए यह थी)।',
  },
  tool_not_registered: {
    en: 'The agent asked for a tool that does not exist. Nothing was done.',
    ar: 'طلب الوكيل أداة غير موجودة. لم يُنفَّذ شيء.',
    hi: 'एजेंट ने ऐसा टूल माँगा जो मौजूद नहीं है। कुछ नहीं किया गया।',
  },
  tool_not_allowed: {
    en: 'This agent may not use that tool. Nothing was done.',
    ar: 'لا يُسمح لهذا الوكيل باستخدام تلك الأداة. لم يُنفَّذ شيء.',
    hi: 'यह एजेंट वह टूल इस्तेमाल नहीं कर सकता। कुछ नहीं किया गया।',
  },
  tool_forbidden: {
    en: 'Neither you nor an agent working for you may do this. Nothing was done.',
    ar: 'لا يُسمح لك ولا لوكيل يعمل لصالحك بهذا. لم يُنفَّذ شيء.',
    hi: 'न आप और न आपके लिए काम करने वाला एजेंट यह कर सकता है। कुछ नहीं किया गया।',
  },
  tool_input_invalid: {
    en: 'The agent gave the tool details it could not use. Nothing was done.',
    ar: 'أعطى الوكيل الأداة تفاصيل لا يمكن استخدامها. لم يُنفَّذ شيء.',
    hi: 'एजेंट ने टूल को ऐसे विवरण दिए जो इस्तेमाल नहीं हो सकते। कुछ नहीं किया गया।',
  },
  tool_limit_exceeded: {
    en: 'The agent asked to send or spend more than this tool allows in one go. Nothing was done.',
    ar: 'طلب الوكيل إرسال أو إنفاق أكثر مما تسمح به هذه الأداة في مرة واحدة. لم يُنفَّذ شيء.',
    hi: 'एजेंट ने एक बार में इस टूल की सीमा से ज़्यादा भेजने या ख़र्च करने को कहा। कुछ नहीं किया गया।',
  },
  agent_daily_cap: {
    en: "This agent has reached today's cap. It can act again after midnight, or an Owner can raise the cap.",
    ar: 'بلغ هذا الوكيل الحد اليومي. يمكنه العمل مجددًا بعد منتصف الليل، أو يمكن للمالك رفع الحد.',
    hi: 'यह एजेंट आज की सीमा तक पहुँच गया है। आधी रात के बाद यह फिर काम कर सकता है, या कोई Owner सीमा बढ़ा सकता है।',
  },
  agent_step_limit: {
    en: 'The agent stopped after the most steps one run may take.',
    ar: 'توقف الوكيل بعد بلوغ أقصى عدد من الخطوات المسموح بها في تشغيل واحد.',
    hi: 'एक रन में अधिकतम चरण पूरे होने पर एजेंट रुक गया।',
  },
  agent_token_limit: {
    en: 'The agent stopped after using the most text one run may use.',
    ar: 'توقف الوكيل بعد استخدام أقصى قدر من النص المسموح به في تشغيل واحد.',
    hi: 'एक रन में इस्तेमाल हो सकने वाले अधिकतम टेक्स्ट तक पहुँचने पर एजेंट रुक गया।',
  },
  // M02 system test: per-person limits on AI features (preview, draft, tag chip)
  ai_rate_limited: {
    en: 'You used this AI feature many times in a short time. Please wait a minute and try again.',
    ar: 'استخدمت ميزة الذكاء الاصطناعي هذه مرات كثيرة في وقت قصير. يرجى الانتظار دقيقة ثم المحاولة مجددًا.',
    hi: 'आपने कम समय में यह AI सुविधा कई बार इस्तेमाल की। कृपया एक मिनट रुककर फिर कोशिश करें।',
  },
  // M02-02, M02-03: WHIN AI copilot and AI suggestions
  copilot_rate_limited: {
    en: 'You asked a lot of questions in a short time. Please wait a minute and ask again.',
    ar: 'طرحت أسئلة كثيرة في وقت قصير. يرجى الانتظار دقيقة ثم السؤال مجددًا.',
    hi: 'आपने कम समय में बहुत सारे सवाल पूछे। कृपया एक मिनट रुककर फिर पूछें।',
  },
  suggestion_decided: {
    en: 'This suggestion was already decided.',
    ar: 'تم البت في هذا الاقتراح من قبل.',
    hi: 'इस सुझाव पर पहले ही फ़ैसला हो चुका है।',
  },
  suggestion_not_undoable: {
    en: 'Only an accepted suggestion can be undone.',
    ar: 'يمكن التراجع عن الاقتراح المقبول فقط.',
    hi: 'केवल स्वीकार किए गए सुझाव को ही पहले जैसा किया जा सकता है।',
  },
  suggestion_undo_expired: {
    en: 'Undo is only possible for 30 seconds. Change the record by hand instead.',
    ar: 'التراجع ممكن خلال 30 ثانية فقط. عدّل السجل يدويًا بدلًا من ذلك.',
    hi: 'पहले जैसा करना केवल 30 सेकंड तक संभव है। अब रिकॉर्ड को ख़ुद बदलें।',
  },
  suggestion_undo_not_yours: {
    en: 'Only the person who accepted this suggestion can undo it.',
    ar: 'يمكن فقط للشخص الذي قبل هذا الاقتراح التراجع عنه.',
    hi: 'इस सुझाव को केवल वही व्यक्ति पहले जैसा कर सकता है जिसने इसे स्वीकार किया।',
  },
  suggestion_none: {
    en: 'The AI has no new tags to suggest for this contact.',
    ar: 'لا يملك الذكاء الاصطناعي وسومًا جديدة يقترحها لجهة الاتصال هذه.',
    hi: 'AI के पास इस संपर्क के लिए सुझाने को कोई नया टैग नहीं है।',
  },
  // M01-07: segment from plain words
  segment_draft_failed: {
    en: 'The AI could not turn this into a segment. Try describing the audience differently, or build the rules by hand.',
    ar: 'لم يتمكن الذكاء الاصطناعي من تحويل هذا إلى شريحة. جرّب وصف الجمهور بطريقة أخرى، أو أنشئ القواعد يدويًا.',
    hi: 'AI इसे सेगमेंट में नहीं बदल सका। ऑडियंस को दूसरे शब्दों में बताकर देखें, या नियम ख़ुद बनाएँ।',
  },
  // M02-06: brand voice and knowledge
  catalogue_has_errors: {
    en: 'Some rows of the catalogue file have problems. Nothing was imported: fix the rows listed and upload the file again.',
    ar: 'في بعض صفوف ملف الكتالوج مشكلات. لم يُستورد أي شيء: صحّح الصفوف المذكورة ثم ارفع الملف مرة أخرى.',
    hi: 'कैटलॉग फ़ाइल की कुछ पंक्तियों में समस्याएँ हैं। कुछ भी इम्पोर्ट नहीं हुआ: बताई गई पंक्तियाँ ठीक करके फ़ाइल फिर से अपलोड करें।',
  },
  catalogue_too_many_rows: {
    en: 'A catalogue can have at most 2,000 products. Split the file or remove rows.',
    ar: 'يمكن أن يضم الكتالوج 2000 منتج كحد أقصى. قسّم الملف أو احذف بعض الصفوف.',
    hi: 'एक कैटलॉग में ज़्यादा से ज़्यादा 2,000 उत्पाद हो सकते हैं। फ़ाइल को बाँटें या कुछ पंक्तियाँ हटाएँ।',
  },
  voice_preview_failed: {
    en: 'The Content agent could not rewrite this text. Try a shorter text or try again later.',
    ar: 'لم يتمكن وكيل المحتوى من إعادة صياغة هذا النص. جرّب نصًا أقصر أو حاول لاحقًا.',
    hi: 'कंटेंट एजेंट यह टेक्स्ट दोबारा नहीं लिख सका। छोटा टेक्स्ट आज़माएँ या बाद में फिर कोशिश करें।',
  },
  // M03-04, M03-03: spend actuals and budgets sent to WHIN-Finance
  spend_amount_invalid: {
    en: 'Enter an amount above zero with no more decimals than the currency has (2 for INR and AED). Amounts are never rounded.',
    ar: 'أدخل مبلغًا أكبر من صفر دون منازل عشرية أكثر مما تسمح به العملة (منزلتان للروبية والدرهم). لا تُقرَّب المبالغ أبدًا.',
    hi: 'शून्य से ज़्यादा राशि डालें, मुद्रा से ज़्यादा दशमलव अंक नहीं (INR और AED के लिए 2)। राशियाँ कभी राउंड नहीं की जातीं।',
  },
  spend_receipt_type: {
    en: 'A receipt must be a PDF, JPG or PNG file.',
    ar: 'يجب أن يكون الإيصال ملف PDF أو JPG أو PNG.',
    hi: 'रसीद PDF, JPG या PNG फ़ाइल होनी चाहिए।',
  },
  spend_receipt_too_large: {
    en: 'A receipt can be at most 5 MB.',
    ar: 'يمكن أن يكون حجم الإيصال 5 ميغابايت على الأكثر.',
    hi: 'रसीद ज़्यादा से ज़्यादा 5 MB की हो सकती है।',
  },
  spend_finance_not_connected: {
    en: 'WHIN-Finance is not connected. Connect and test it in Settings → Integrations first.',
    ar: 'WHIN-Finance غير متصل. اربطه واختبره أولًا من الإعدادات ← التكاملات.',
    hi: 'WHIN-Finance जुड़ा नहीं है। पहले सेटिंग्स → इंटीग्रेशन में इसे जोड़ें और जाँचें।',
  },
  spend_plan_not_approved: {
    en: 'Only an approved plan’s budget is sent to WHIN-Finance.',
    ar: 'تُرسَل ميزانية الخطة المعتمدة فقط إلى WHIN-Finance.',
    hi: 'सिर्फ़ मंज़ूर प्लान का बजट WHIN-Finance को भेजा जाता है।',
  },
  // M04-01, M04-04, M04-06: campaigns
  campaign_not_editable: {
    en: 'This campaign is completed or archived and can no longer be changed.',
    ar: 'هذه الحملة مكتملة أو مؤرشفة ولا يمكن تغييرها.',
    hi: 'यह कैंपेन पूरा या आर्काइव हो चुका है, अब इसे बदला नहीं जा सकता।',
  },
  campaign_transition_refused: {
    en: 'This campaign’s status does not allow that step.',
    ar: 'حالة هذه الحملة لا تسمح بهذه الخطوة.',
    hi: 'इस कैंपेन की स्थिति में यह कदम नहीं उठाया जा सकता।',
  },
  campaign_request_outdated: {
    en: 'This request is out of date: the campaign changed after it was raised.',
    ar: 'هذا الطلب قديم: تغيّرت الحملة بعد إرساله.',
    hi: 'यह अनुरोध पुराना है: भेजे जाने के बाद कैंपेन बदल गया।',
  },
  campaign_view_name_taken: {
    en: 'You already have a view with this name.',
    ar: 'لديك عرض محفوظ بهذا الاسم بالفعل.',
    hi: 'इस नाम का एक व्यू आपके पास पहले से है।',
  },
  // M04-02, M04-03: campaign activities and the marketing calendar
  activity_outside_campaign: {
    en: 'An activity must take place within its campaign’s dates. To go beyond them, change the campaign’s dates first (an approved campaign then goes back for approval).',
    ar: 'يجب أن يقع النشاط ضمن تواريخ حملته. لتجاوزها غيّر تواريخ الحملة أولًا (وعندها تعود الحملة المعتمدة إلى الاعتماد).',
    hi: 'गतिविधि अपने कैंपेन की तारीख़ों के अंदर ही होनी चाहिए। उससे आगे ले जाने के लिए पहले कैंपेन की तारीख़ें बदलें (तब मंज़ूर कैंपेन फिर से मंज़ूरी के लिए जाता है)।',
  },
  activity_campaign_no_dates: {
    en: 'Give the campaign its start and end dates first.',
    ar: 'حدّد تاريخي بداية الحملة ونهايتها أولًا.',
    hi: 'पहले कैंपेन की शुरू और ख़त्म होने की तारीख़ें डालें।',
  },
  activity_channel_not_on_campaign: {
    en: 'This campaign does not use this channel, so its audience was not checked for consent on it. Add the channel to the campaign first (an approved campaign then goes back for approval).',
    ar: 'لا تستخدم هذه الحملة هذه القناة، لذلك لم يُتحقق من موافقة جمهورها عليها. أضف القناة إلى الحملة أولًا (وعندها تعود الحملة المعتمدة إلى الاعتماد).',
    hi: 'यह कैंपेन इस चैनल का इस्तेमाल नहीं करता, इसलिए इसकी ऑडियंस की सहमति इस पर जाँची नहीं गई। पहले चैनल को कैंपेन में जोड़ें (तब मंज़ूर कैंपेन फिर से मंज़ूरी के लिए जाता है)।',
  },
  activity_over_budget: {
    en: 'The activities’ costs would be more than the campaign’s budget. Raise the campaign’s budget first (an approved campaign then goes back for approval).',
    ar: 'ستتجاوز تكاليف الأنشطة ميزانية الحملة. ارفع ميزانية الحملة أولًا (وعندها تعود الحملة المعتمدة إلى الاعتماد).',
    hi: 'गतिविधियों की लागत कैंपेन के बजट से ज़्यादा हो जाएगी। पहले कैंपेन का बजट बढ़ाएँ (तब मंज़ूर कैंपेन फिर से मंज़ूरी के लिए जाता है)।',
  },
  campaign_activities_outside: {
    en: 'These dates would leave some of the campaign’s activities outside. Move or remove those activities first.',
    ar: 'هذه التواريخ ستترك بعض أنشطة الحملة خارجها. انقل تلك الأنشطة أو احذفها أولًا.',
    hi: 'इन तारीख़ों से कैंपेन की कुछ गतिविधियाँ बाहर रह जाएँगी। पहले उन गतिविधियों को खिसकाएँ या हटाएँ।',
  },
  campaign_budget_below_activities: {
    en: 'The budget would be less than what the campaign’s activities cost. Lower those costs first.',
    ar: 'ستصبح الميزانية أقل من تكاليف أنشطة الحملة. خفّض تلك التكاليف أولًا.',
    hi: 'बजट कैंपेन की गतिविधियों की लागत से कम हो जाएगा। पहले वे लागतें घटाएँ।',
  },
  campaign_waiting_locked: {
    en: 'This campaign is waiting in the Inbox. Wait for the decision, or withdraw the request, before moving it.',
    ar: 'هذه الحملة بانتظار القرار في صندوق الوارد. انتظر القرار أو اسحب الطلب قبل نقلها.',
    hi: 'यह कैंपेन इनबॉक्स में फ़ैसले का इंतज़ार कर रहा है। उसे खिसकाने से पहले फ़ैसले का इंतज़ार करें या अनुरोध वापस लें।',
  },
  // M04-05: A/B tests
  ab_metric_open_channel: {
    en: 'WhatsApp and SMS do not report opens. Choose clicks or orders as the winner metric.',
    ar: 'لا يُبلغ واتساب والرسائل النصية عن الفتح. اختر النقرات أو الطلبات مقياسًا للفوز.',
    hi: 'WhatsApp और SMS खुलने की जानकारी नहीं देते। विजेता के लिए क्लिक या ऑर्डर चुनें।',
  },
  ab_subject_channel: {
    en: 'WhatsApp and SMS messages have no subject line. Test the content, send time or offer instead.',
    ar: 'لا يوجد سطر موضوع لرسائل واتساب والرسائل النصية. اختبر المحتوى أو وقت الإرسال أو العرض بدلًا من ذلك.',
    hi: 'WhatsApp और SMS संदेशों में विषय पंक्ति नहीं होती। इसके बजाय सामग्री, भेजने का समय या ऑफ़र टेस्ट करें।',
  },
  ab_split_total: {
    en: 'The variants’ shares must add up to exactly 100 %.',
    ar: 'يجب أن يكون مجموع حصص النسخ 100٪ بالضبط.',
    hi: 'वेरिएंट के हिस्सों का जोड़ ठीक 100% होना चाहिए।',
  },
  ab_share_invalid: {
    en: 'Enter a share above 0 %, a whole number or one decimal (for example 50 or 33.4).',
    ar: 'أدخل حصة أكبر من 0٪، رقمًا صحيحًا أو بمنزلة عشرية واحدة (مثل 50 أو 33.4).',
    hi: '0% से ज़्यादा हिस्सा डालें, पूरी संख्या या एक दशमलव तक (जैसे 50 या 33.4)।',
  },
  ab_variant_count: {
    en: 'A test has 2 to 4 variants (A to D).',
    ar: 'يضم الاختبار من 2 إلى 4 نسخ (من A إلى D).',
    hi: 'एक टेस्ट में 2 से 4 वेरिएंट (A से D) होते हैं।',
  },
  ab_variants_same: {
    en: 'The variants must differ in the thing being tested.',
    ar: 'يجب أن تختلف النسخ في العنصر الذي يجري اختباره.',
    hi: 'जिस चीज़ को टेस्ट किया जा रहा है, उसमें वेरिएंट अलग होने चाहिए।',
  },
  ab_one_variable: {
    en: 'Test one thing at a time: everything except the tested part must be the same in every variant.',
    ar: 'اختبر شيئًا واحدًا في كل مرة: كل ما عدا الجزء المختبَر يجب أن يكون متطابقًا في جميع النسخ.',
    hi: 'एक बार में एक ही चीज़ टेस्ट करें: टेस्ट होने वाले हिस्से के अलावा बाक़ी सब हर वेरिएंट में एक जैसा हो।',
  },
  ab_test_percent: {
    en: 'The test group is 1 % to 90 % of the audience, a whole number or one decimal: the rest receive the winner.',
    ar: 'مجموعة الاختبار من 1٪ إلى 90٪ من الجمهور، رقمًا صحيحًا أو بمنزلة عشرية واحدة: والباقون يتلقون النسخة الفائزة.',
    hi: 'टेस्ट ग्रुप ऑडियंस का 1% से 90% हो, पूरी संख्या या एक दशमलव तक: बाक़ी लोगों को विजेता भेजा जाता है।',
  },
  ab_wait_hours: {
    en: 'Wait 1 to 168 hours (one week), in whole hours.',
    ar: 'مدة الانتظار من 1 إلى 168 ساعة (أسبوع)، بساعات كاملة.',
    hi: '1 से 168 घंटे (एक हफ़्ता) तक इंतज़ार करें, पूरे घंटों में।',
  },
  ab_wait_after_campaign: {
    en: 'The winner would be picked after the campaign ends. Shorten the wait or start the test earlier.',
    ar: 'سيُختار الفائز بعد انتهاء الحملة. قصّر مدة الانتظار أو ابدأ الاختبار مبكرًا.',
    hi: 'विजेता कैंपेन ख़त्म होने के बाद चुना जाएगा। इंतज़ार घटाएँ या टेस्ट पहले शुरू करें।',
  },
  ab_quiet_hours: {
    en: 'This time is outside the hours promotional messages may go out in this country. Pick a time inside the allowed window.',
    ar: 'هذا الوقت خارج الساعات المسموح فيها بإرسال الرسائل الترويجية في هذا البلد. اختر وقتًا ضمن الفترة المسموح بها.',
    hi: 'यह समय इस देश में प्रचार संदेश भेजने के अनुमत घंटों से बाहर है। अनुमत समय के अंदर का समय चुनें।',
  },
  ab_content_blocked: {
    en: 'This text does not pass the content checks (banned words, claims that need proof or a missing opt-out). Change it and try again.',
    ar: 'هذا النص لا يجتاز فحوص المحتوى (كلمات محظورة، أو ادعاءات تحتاج إلى إثبات، أو غياب طريقة إلغاء الاشتراك). عدّله وحاول مرة أخرى.',
    hi: 'यह टेक्स्ट सामग्री जाँच में पास नहीं होता (प्रतिबंधित शब्द, सबूत माँगने वाले दावे या ऑप्ट-आउट की कमी)। इसे बदलकर फिर कोशिश करें।',
  },
  ab_activity_channel: {
    en: 'Pick an activity on the same channel as the test.',
    ar: 'اختر نشاطًا على القناة نفسها التي يجري عليها الاختبار.',
    hi: 'टेस्ट वाले चैनल की ही गतिविधि चुनें।',
  },
  ab_result_over_sent: {
    en: 'Enter a whole number no larger than the number sent.',
    ar: 'أدخل رقمًا صحيحًا لا يزيد على عدد المرسَل إليهم.',
    hi: 'भेजे गए से ज़्यादा नहीं, एक पूरी संख्या डालें।',
  },
  ab_test_locked: {
    en: 'This test has started, so its variants and split can no longer change. You can still enter results, pick the winner or cancel it.',
    ar: 'بدأ هذا الاختبار، لذا لم يعد بالإمكان تغيير نسخه وتقسيمه. لا يزال بإمكانك إدخال النتائج أو اختيار الفائز أو إلغاؤه.',
    hi: 'यह टेस्ट शुरू हो चुका है, इसलिए इसके वेरिएंट और बँटवारा अब नहीं बदल सकते। आप अब भी नतीजे डाल सकते हैं, विजेता चुन सकते हैं या इसे रद्द कर सकते हैं।',
  },
  ab_test_campaign_not_approved: {
    en: 'Submit the campaign and get it approved first: a test goes out only with an approved campaign.',
    ar: 'أرسل الحملة واحصل على اعتمادها أولًا: لا يُرسل الاختبار إلا مع حملة معتمدة.',
    hi: 'पहले कैंपेन सबमिट करके उसे मंज़ूर कराएँ: टेस्ट केवल मंज़ूर कैंपेन के साथ जाता है।',
  },
  ab_test_start_passed: {
    en: 'The test’s start time has passed. Change it to a later time first.',
    ar: 'مضى وقت بدء الاختبار. غيّره إلى وقت لاحق أولًا.',
    hi: 'टेस्ट शुरू होने का समय निकल चुका है। पहले उसे बाद का समय करें।',
  },
  ab_test_audience_too_small: {
    en: 'The audience is too small: at least one variant would reach nobody. Raise the test group or use fewer variants.',
    ar: 'الجمهور صغير جدًا: نسخة واحدة على الأقل لن تصل إلى أحد. زد مجموعة الاختبار أو استخدم نسخًا أقل.',
    hi: 'ऑडियंस बहुत छोटी है: कम से कम एक वेरिएंट किसी तक नहीं पहुँचेगा। टेस्ट ग्रुप बढ़ाएँ या कम वेरिएंट रखें।',
  },
  ab_test_transition_refused: {
    en: 'This test cannot do that in its current status.',
    ar: 'لا يمكن تنفيذ ذلك على هذا الاختبار في حالته الحالية.',
    hi: 'यह टेस्ट अपनी मौजूदा स्थिति में ऐसा नहीं कर सकता।',
  },
  ab_test_not_running: {
    en: 'Results and the winner are for a test that is running or waiting for a decision.',
    ar: 'النتائج واختيار الفائز متاحة فقط لاختبار قيد التشغيل أو بانتظار قرار.',
    hi: 'नतीजे और विजेता केवल चल रहे या फ़ैसले का इंतज़ार कर रहे टेस्ट के लिए हैं।',
  },
  // M04 system test fixes
  campaign_channel_in_use: {
    en: 'This channel is still used by the campaign’s activities or A/B tests. Cancel them, or move them to another channel, before removing it.',
    ar: 'لا تزال أنشطة الحملة أو اختبارات A/B تستخدم هذه القناة. ألغِها أو انقلها إلى قناة أخرى قبل إزالتها.',
    hi: 'यह चैनल अभी भी कैंपेन की गतिविधियों या A/B टेस्ट में इस्तेमाल हो रहा है। इसे हटाने से पहले उन्हें रद्द करें या दूसरे चैनल पर ले जाएँ।',
  },
  campaign_ab_tests_outside: {
    en: 'These dates would leave an A/B test of the campaign outside them. Change or cancel that test first.',
    ar: 'هذه التواريخ ستترك أحد اختبارات A/B للحملة خارجها. عدّل ذلك الاختبار أو ألغه أولًا.',
    hi: 'इन तारीख़ों से कैंपेन का एक A/B टेस्ट बाहर रह जाएगा। पहले उस टेस्ट को बदलें या रद्द करें।',
  },
  campaign_move_ab_refused: {
    en: 'This move would put an A/B test’s send time outside the allowed hours or in the past. Change or cancel that test first.',
    ar: 'هذا النقل سيجعل وقت إرسال أحد اختبارات A/B خارج الساعات المسموح بها أو في الماضي. عدّل ذلك الاختبار أو ألغه أولًا.',
    hi: 'इस बदलाव से एक A/B टेस्ट के भेजने का समय अनुमत घंटों से बाहर या बीते समय में चला जाएगा। पहले उस टेस्ट को बदलें या रद्द करें।',
  },
  ab_test_campaign_not_running: {
    en: 'The winner is picked, and sent to the rest, only while the campaign is Running. Resume the campaign or wait for its approval first.',
    ar: 'يُختار الفائز ويُرسل إلى الباقين فقط أثناء تشغيل الحملة. استأنف الحملة أو انتظر اعتمادها أولًا.',
    hi: 'विजेता केवल तभी चुना और बाक़ी लोगों को भेजा जाता है जब कैंपेन चल रहा हो। पहले कैंपेन फिर से शुरू करें या उसकी मंज़ूरी का इंतज़ार करें।',
  },
  activity_campaign_waiting: {
    en: 'This campaign is waiting in the Inbox, so its activities cannot change now. Wait for the decision, or withdraw the request first. Results can still be entered.',
    ar: 'هذه الحملة بانتظار القرار في صندوق الوارد، لذا لا يمكن تغيير أنشطتها الآن. انتظر القرار أو اسحب الطلب أولًا. لا يزال بإمكانك إدخال النتائج.',
    hi: 'यह कैंपेन इनबॉक्स में फ़ैसले का इंतज़ार कर रहा है, इसलिए अभी इसकी गतिविधियाँ नहीं बदल सकतीं। फ़ैसले का इंतज़ार करें या पहले अनुरोध वापस लें। नतीजे अब भी डाले जा सकते हैं।',
  },
  // M05-04 (system test): content is resubmitted from the template
  content_resubmit_from_record: {
    en: 'Change the content and submit it again from its page: it is checked again there.',
    ar: 'عدّل المحتوى وأرسله مرة أخرى من صفحته: سيُفحص هناك من جديد.',
    hi: 'कंटेंट बदलें और उसे उसके पेज से फिर से सबमिट करें: वहाँ उसकी फिर से जाँच होती है।',
  },
  resubmit_from_record: {
    en: 'Change the campaign and submit it again from the campaign’s page: it is checked again there.',
    ar: 'عدّل الحملة وأرسلها مرة أخرى من صفحة الحملة: ستُفحص هناك من جديد.',
    hi: 'कैंपेन बदलें और उसे कैंपेन के पेज से फिर से सबमिट करें: वहाँ उसकी फिर से जाँच होती है।',
  },
  // M05-01: brand kits
  brand_kit_colour_invalid: {
    en: 'Enter a colour as a hex code, for example #1d4ed8.',
    ar: 'أدخل اللون برمز سداسي عشري، مثل ‎#1d4ed8.',
    hi: 'रंग हेक्स कोड में डालें, जैसे #1d4ed8।',
  },
  brand_kit_footer_default_language: {
    en: 'Fill in the email footer in the brand’s main language (sender name, address and unsubscribe line).',
    ar: 'املأ تذييل البريد بلغة العلامة الأساسية (اسم المرسل والعنوان وسطر إلغاء الاشتراك).',
    hi: 'ब्रांड की मुख्य भाषा में ईमेल फ़ुटर भरें (भेजने वाले का नाम, पता और अनसब्सक्राइब पंक्ति)।',
  },
  brand_kit_footer_text: {
    en: 'Use plain text only: no HTML, and no placeholders other than {{unsubscribe_link}} and {{preferences_link}}.',
    ar: 'استخدم نصًا عاديًا فقط: بدون HTML، وبدون عناصر نائبة غير {{unsubscribe_link}} و{{preferences_link}}.',
    hi: 'केवल सादा टेक्स्ट लिखें: HTML नहीं, और {{unsubscribe_link}} व {{preferences_link}} के अलावा कोई प्लेसहोल्डर नहीं।',
  },
  brand_kit_unsubscribe_missing: {
    en: 'The country rules require an unsubscribe link in promotional email: keep {{unsubscribe_link}} in this line.',
    ar: 'تتطلب قواعد الدولة رابط إلغاء اشتراك في البريد الترويجي: أبقِ {{unsubscribe_link}} في هذا السطر.',
    hi: 'देश के नियमों के अनुसार प्रमोशनल ईमेल में अनसब्सक्राइब लिंक ज़रूरी है: इस पंक्ति में {{unsubscribe_link}} रखें।',
  },
  brand_kit_reason_required: {
    en: 'Say why you keep this colour pair (at least 5 characters).',
    ar: 'اذكر سبب الإبقاء على زوج الألوان هذا (5 أحرف على الأقل).',
    hi: 'बताएँ कि आप यह रंग-जोड़ी क्यों रख रहे हैं (कम से कम 5 अक्षर)।',
  },
  // M05-01 (system test): restore never drops a logo silently
  brand_kit_restore_logo_gone: {
    en: 'This version uses a logo that has been archived, deleted or moved to another brand since, so it was not restored. Restore the asset in the library, or change the logo in the current kit and save.',
    ar: 'يستخدم هذا الإصدار شعارًا أُرشف أو حُذف أو نُقل إلى علامة أخرى منذ ذلك الحين، لذا لم تتم استعادته. استعد الملف في المكتبة، أو غيّر الشعار في الهوية الحالية واحفظها.',
    hi: 'यह संस्करण ऐसा लोगो इस्तेमाल करता है जो तब से आर्काइव, डिलीट या किसी दूसरे ब्रांड में चला गया है, इसलिए इसे वापस नहीं लाया गया। लाइब्रेरी में एसेट वापस लाएँ, या मौजूदा किट में लोगो बदलकर सेव करें।',
  },
  brand_kit_logo_invalid: {
    en: 'Pick an active image from the asset library, of this brand or for all brands.',
    ar: 'اختر صورة نشطة من مكتبة الملفات، لهذه العلامة أو لكل العلامات.',
    hi: 'एसेट लाइब्रेरी से इस ब्रांड की या सभी ब्रांड के लिए कोई सक्रिय इमेज चुनें।',
  },
  brand_kit_contrast_failing: {
    en: 'Some colour pairs are hard to read (below WCAG AA). Change the colours, or keep them anyway and say why.',
    ar: 'بعض أزواج الألوان صعبة القراءة (أقل من مستوى WCAG AA). غيّر الألوان، أو أبقِها واذكر السبب.',
    hi: 'कुछ रंग-जोड़ियाँ पढ़ने में मुश्किल हैं (WCAG AA से कम)। रंग बदलें, या कारण बताकर उन्हें वैसे ही रखें।',
  },
  brand_kit_brand_archived: {
    en: 'This brand is archived, so its brand kit cannot change. Restore the brand first.',
    ar: 'هذه العلامة مؤرشفة، لذا لا يمكن تغيير مجموعة هويتها. استعد العلامة أولًا.',
    hi: 'यह ब्रांड आर्काइव है, इसलिए इसका ब्रांड किट बदला नहीं जा सकता। पहले ब्रांड को वापस लाएँ।',
  },
  // M05-02: the asset library
  asset_type_refused: {
    en: 'This file type is not accepted. Upload a PNG, JPG, WebP, GIF or SVG image, a PDF or an MP4 video.',
    ar: 'نوع الملف هذا غير مقبول. ارفع صورة PNG أو JPG أو WebP أو GIF أو SVG، أو ملف PDF، أو فيديو MP4.',
    hi: 'यह फ़ाइल प्रकार स्वीकार नहीं है। PNG, JPG, WebP, GIF या SVG इमेज, PDF या MP4 वीडियो अपलोड करें।',
  },
  asset_too_large: {
    en: 'This file is too large. Images and PDFs can be up to 10 MB, SVGs 1 MB and videos 15 MB (and images up to 40 megapixels).',
    ar: 'هذا الملف كبير جدًا. الحد للصور وملفات PDF هو 10 ميغابايت، ولـ SVG ميغابايت واحد، وللفيديو 15 ميغابايت (والصور حتى 40 ميغابكسل).',
    hi: 'यह फ़ाइल बहुत बड़ी है। इमेज और PDF 10 MB तक, SVG 1 MB तक और वीडियो 15 MB तक हो सकते हैं (और इमेज 40 मेगापिक्सल तक)।',
  },
  asset_svg_unsafe: {
    en: 'This SVG contains scripts, event handlers, links to other files or parts that cannot be checked (other XML namespaces, CSS escapes), so it was refused. Export it again as a plain SVG, or upload a PNG.',
    ar: 'يحتوي ملف SVG هذا على نصوص برمجية أو معالجات أحداث أو روابط لملفات أخرى أو أجزاء لا يمكن فحصها (نطاقات XML أخرى أو رموز هروب CSS)، لذا رُفض. صدّره مرة أخرى كملف SVG بسيط، أو ارفع صورة PNG.',
    hi: 'इस SVG में स्क्रिप्ट, इवेंट हैंडलर, दूसरी फ़ाइलों के लिंक या ऐसे हिस्से हैं जिन्हें जाँचा नहीं जा सकता (दूसरे XML नेमस्पेस, CSS एस्केप), इसलिए इसे अस्वीकार किया गया। इसे सादे SVG के रूप में फिर से एक्सपोर्ट करें, या PNG अपलोड करें।',
  },
  asset_video_location: {
    en: 'This video stores the place where it was recorded (location data). Export it again without location, then upload it.',
    ar: 'يحفظ هذا الفيديو المكان الذي سُجّل فيه (بيانات الموقع). صدّره مرة أخرى بدون الموقع ثم ارفعه.',
    hi: 'इस वीडियो में वह जगह दर्ज है जहाँ इसे रिकॉर्ड किया गया था (लोकेशन डेटा)। इसे लोकेशन के बिना फिर से एक्सपोर्ट करें, फिर अपलोड करें।',
  },
  asset_image_unreadable: {
    en: 'This image could not be read. It may be damaged; save it again and upload it.',
    ar: 'تعذّرت قراءة هذه الصورة. ربما تكون تالفة؛ احفظها مرة أخرى ثم ارفعها.',
    hi: 'यह इमेज पढ़ी नहीं जा सकी। शायद यह ख़राब है; इसे फिर से सेव करके अपलोड करें।',
  },
  asset_archived: {
    en: 'This asset is archived. Restore it first.',
    ar: 'هذا الملف مؤرشف. استعده أولًا.',
    hi: 'यह एसेट आर्काइव है। पहले इसे वापस लाएँ।',
  },
  asset_in_use: {
    en: 'This asset is used (see “Used in”), so it cannot be deleted. Archive it instead, or remove it where it is used first.',
    ar: 'هذا الملف مستخدم (انظر «مستخدم في»)، لذا لا يمكن حذفه. أرشفه بدلًا من ذلك، أو أزِله من أماكن استخدامه أولًا.',
    hi: 'यह एसेट इस्तेमाल हो रहा है (“कहाँ इस्तेमाल हुआ” देखें), इसलिए इसे हटाया नहीं जा सकता। इसके बजाय इसे आर्काइव करें, या पहले इसे वहाँ से हटाएँ जहाँ यह इस्तेमाल हुआ है।',
  },
  asset_in_use_brand: {
    en: 'This asset is used, so its brand cannot change. Remove it where it is used first.',
    ar: 'هذا الملف مستخدم، لذا لا يمكن تغيير علامته. أزِله من أماكن استخدامه أولًا.',
    hi: 'यह एसेट इस्तेमाल हो रहा है, इसलिए इसका ब्रांड बदला नहीं जा सकता। पहले इसे वहाँ से हटाएँ जहाँ यह इस्तेमाल हुआ है।',
  },
  asset_brand_mismatch: {
    en: 'This asset belongs to another brand than the campaign. Pick an asset of the campaign’s brand, or one for all brands.',
    ar: 'هذا الملف تابع لعلامة غير علامة الحملة. اختر ملفًا لعلامة الحملة، أو ملفًا لكل العلامات.',
    hi: 'यह एसेट कैंपेन के ब्रांड का नहीं, किसी दूसरे ब्रांड का है। कैंपेन के ब्रांड का या सभी ब्रांड के लिए कोई एसेट चुनें।',
  },
  asset_alt_text_images_only: {
    en: 'Alt text is written for images only.',
    ar: 'يُكتب النص البديل للصور فقط.',
    hi: 'ऑल्ट टेक्स्ट सिर्फ़ इमेज के लिए लिखा जाता है।',
  },
  folder_cycle: {
    en: 'A folder cannot be moved into itself or one of its own sub-folders.',
    ar: 'لا يمكن نقل مجلد إلى داخله أو إلى أحد مجلداته الفرعية.',
    hi: 'किसी फ़ोल्डर को उसी में या उसके किसी सब-फ़ोल्डर में नहीं ले जाया जा सकता।',
  },
  folder_name_taken: {
    en: 'There is already a folder with this name here. Pick another name.',
    ar: 'يوجد مجلد بهذا الاسم هنا بالفعل. اختر اسمًا آخر.',
    hi: 'यहाँ इस नाम का फ़ोल्डर पहले से है। कोई दूसरा नाम चुनें।',
  },
  folder_not_empty: {
    en: 'Only an empty folder can be deleted. Move its assets and sub-folders out first (archived assets count too).',
    ar: 'لا يمكن حذف إلا مجلد فارغ. انقل ملفاته ومجلداته الفرعية أولًا (الملفات المؤرشفة تُحتسب أيضًا).',
    hi: 'सिर्फ़ ख़ाली फ़ोल्डर हटाया जा सकता है। पहले उसके एसेट और सब-फ़ोल्डर बाहर ले जाएँ (आर्काइव एसेट भी गिने जाते हैं)।',
  },
  campaign_asset_archived_campaign: {
    en: 'This campaign is archived, so its assets cannot change.',
    ar: 'هذه الحملة مؤرشفة، لذا لا يمكن تغيير ملفاتها.',
    hi: 'यह कैंपेन आर्काइव है, इसलिए इसके एसेट बदले नहीं जा सकते।',
  },
  // M03-01, M03-02: marketing plan, goals and budget split
  plan_period_invalid: {
    en: 'The dates do not match the period: a year or quarter must follow the company’s fiscal year, and a custom period can be at most two years.',
    ar: 'التواريخ لا تطابق الفترة: يجب أن تتبع السنة أو الربع السنة المالية للشركة، ولا تتجاوز الفترة المخصّصة سنتين.',
    hi: 'तारीख़ें अवधि से मेल नहीं खातीं: साल या तिमाही कंपनी के वित्त वर्ष के अनुसार होनी चाहिए, और कस्टम अवधि ज़्यादा से ज़्यादा दो साल की हो सकती है।',
  },
  plan_date_outside: {
    en: 'Pick a date inside the plan’s period.',
    ar: 'اختر تاريخًا ضمن فترة الخطة.',
    hi: 'प्लान की अवधि के अंदर की तारीख़ चुनें।',
  },
  plan_locked: {
    en: 'This plan is approved and locked. Request a change; it needs approval too.',
    ar: 'هذه الخطة معتمدة ومقفلة. اطلب تعديلًا؛ والتعديل يحتاج إلى اعتماد أيضًا.',
    hi: 'यह प्लान मंज़ूर होकर लॉक है। बदलाव का अनुरोध करें; उसे भी मंज़ूरी चाहिए।',
  },
  plan_not_editable: {
    en: 'This plan cannot be changed in its current status.',
    ar: 'لا يمكن تعديل هذه الخطة في حالتها الحالية.',
    hi: 'इस प्लान को इसकी मौजूदा स्थिति में बदला नहीं जा सकता।',
  },
  // M03 system test (CW7)
  plan_no_change_open: {
    en: 'This plan has no open change request (it may already have been decided).',
    ar: 'لا يوجد طلب تعديل مفتوح لهذه الخطة (ربما تم البت فيه بالفعل).',
    hi: 'इस प्लान का कोई बदलाव अनुरोध खुला नहीं है (शायद उस पर पहले ही फ़ैसला हो चुका है)।',
  },
  plan_change_open: {
    en: 'This plan already has an open change request.',
    ar: 'لهذه الخطة طلب تعديل مفتوح بالفعل.',
    hi: 'इस प्लान का एक बदलाव अनुरोध पहले से खुला है।',
  },
  plan_no_goals: {
    en: 'Add at least one goal before submitting the plan.',
    ar: 'أضف هدفًا واحدًا على الأقل قبل إرسال الخطة.',
    hi: 'प्लान भेजने से पहले कम से कम एक लक्ष्य जोड़ें।',
  },
  plan_budget_not_reconciled: {
    en: 'The budget lines must add up to exactly the plan total. Open Budget, click Edit, then use “Fit the lines to the total”.',
    ar: 'يجب أن يساوي مجموع بنود الميزانية إجمالي الخطة تمامًا. افتح الميزانية واضغط تعديل ثم استخدم «ضبط البنود على الإجمالي».',
    hi: 'बजट लाइनों का जोड़ प्लान के कुल के बिल्कुल बराबर होना चाहिए। बजट खोलें, एडिट दबाएँ, फिर “लाइनों को कुल बजट के बराबर करें” का उपयोग करें।',
  },
  plan_request_outdated: {
    en: 'This request is for an older version of the plan. Withdraw it; a newer request is in the Inbox.',
    ar: 'هذا الطلب لنسخة أقدم من الخطة. اسحبه؛ يوجد طلب أحدث في صندوق الوارد.',
    hi: 'यह अनुरोध प्लान के पुराने संस्करण का है। इसे वापस लें; नया अनुरोध इनबॉक्स में है।',
  },
  // M03-05, M03-06: the Strategist agent's plan drafts and pacing alerts
  plan_draft_failed: {
    en: 'The Strategist agent could not make a plan from this. Try a clearer goal or budget, or build the plan by hand.',
    ar: 'لم يتمكن وكيل الاستراتيجية من إعداد خطة من هذا. جرّب هدفًا أو ميزانية أوضح، أو أنشئ الخطة يدويًا.',
    hi: 'स्ट्रैटेजिस्ट एजेंट इससे प्लान नहीं बना सका। लक्ष्य या बजट और साफ़ लिखकर देखें, या प्लान ख़ुद बनाएँ।',
  },
  plan_draft_decided: {
    en: 'This draft was already used or dismissed.',
    ar: 'تم استخدام هذه المسودة أو تجاهلها بالفعل.',
    hi: 'यह ड्राफ़्ट पहले ही इस्तेमाल या ख़ारिज हो चुका है।',
  },
  notice_acknowledge_only: {
    en: 'This is a notice: it can only be acknowledged.',
    ar: 'هذا إشعار: يمكن فقط الإقرار باستلامه.',
    hi: 'यह एक सूचना है: इसे केवल स्वीकार (देख लिया) किया जा सकता है।',
  },
  pacing_suggestion_outdated: {
    en: 'The plan changed since this suggestion was made. Open the plan’s Budget tab for a fresh one.',
    ar: 'تغيّرت الخطة منذ إعداد هذا الاقتراح. افتح تبويب الميزانية في الخطة للحصول على اقتراح جديد.',
    hi: 'यह सुझाव बनने के बाद प्लान बदल गया है। नए सुझाव के लिए प्लान का बजट टैब खोलें।',
  },
  pacing_undo_too_late: {
    en: 'The change request was already sent for approval or closed, so it can no longer be undone here.',
    ar: 'أُرسل طلب التعديل للاعتماد أو أُغلق بالفعل، لذا لا يمكن التراجع عنه هنا.',
    hi: 'बदलाव अनुरोध मंज़ूरी के लिए भेजा जा चुका है या बंद हो चुका है, इसलिए इसे यहाँ वापस नहीं लिया जा सकता।',
  },
  // M05-03: templates
  template_variable_unknown: {
    en: 'This variable is not in the list. Use one of: {{first_name}}, {{last_name}}, {{name}}, {{company}}, {{city}}, {{brand_name}}, {{offer_code}}, {{offer_end_date}}, {{store_link}}, {{unsubscribe_link}}, {{preferences_link}}.',
    ar: 'هذا المتغيّر غير موجود في القائمة. استخدم أحد: {{first_name}} و{{last_name}} و{{name}} و{{company}} و{{city}} و{{brand_name}} و{{offer_code}} و{{offer_end_date}} و{{store_link}} و{{unsubscribe_link}} و{{preferences_link}}.',
    hi: 'यह वेरिएबल सूची में नहीं है। इनमें से एक इस्तेमाल करें: {{first_name}}, {{last_name}}, {{name}}, {{company}}, {{city}}, {{brand_name}}, {{offer_code}}, {{offer_end_date}}, {{store_link}}, {{unsubscribe_link}}, {{preferences_link}}।',
  },
  template_syntax_invalid: {
    en: 'Write variables as {{first_name}} or with a fallback as {{first_name|there}}. Other code in braces is not allowed.',
    ar: 'اكتب المتغيّرات بالشكل {{first_name}} أو مع قيمة بديلة {{first_name|بك}}. لا يُسمح بأي رموز أخرى داخل الأقواس.',
    hi: 'वेरिएबल {{first_name}} या विकल्प के साथ {{first_name|जी}} की तरह लिखें। ब्रैकेट में कोई और कोड नहीं चलेगा।',
  },
  template_variables_not_here: {
    en: 'Variables cannot be used in this field.',
    ar: 'لا يمكن استخدام المتغيّرات في هذا الحقل.',
    hi: 'इस फ़ील्ड में वेरिएबल इस्तेमाल नहीं हो सकते।',
  },
  template_whatsapp_header_variables: {
    en: 'A WhatsApp header can hold one variable at most.',
    ar: 'يمكن أن يحتوي عنوان واتساب على متغيّر واحد فقط.',
    hi: 'WhatsApp हेडर में ज़्यादा से ज़्यादा एक वेरिएबल हो सकता है।',
  },
  template_whatsapp_buttons: {
    en: 'A WhatsApp template can have up to 10 buttons: at most 2 links and 1 phone number, with the quick replies next to each other.',
    ar: 'يمكن أن يحتوي قالب واتساب على 10 أزرار كحد أقصى: رابطان على الأكثر ورقم هاتف واحد، مع وضع الردود السريعة متجاورة.',
    hi: 'WhatsApp टेम्पलेट में ज़्यादा से ज़्यादा 10 बटन हो सकते हैं: अधिकतम 2 लिंक और 1 फ़ोन नंबर, और क्विक रिप्लाई एक साथ।',
  },
  template_sms_too_long: {
    en: 'This SMS is longer than 10 parts. Shorten it.',
    ar: 'هذه الرسالة النصية أطول من 10 أجزاء. اختصرها.',
    hi: 'यह SMS 10 हिस्सों से लंबा है। इसे छोटा करें।',
  },
  template_checks_blocked: {
    en: 'The content checks found something that must be fixed first (banned words, claims without proof or a missing opt-out). See the checks next to the preview.',
    ar: 'وجدت فحوص المحتوى ما يجب إصلاحه أولًا (كلمات محظورة أو ادعاءات بلا إثبات أو غياب طريقة إلغاء الاشتراك). راجع الفحوص بجانب المعاينة.',
    hi: 'कंटेंट जाँच में कुछ ऐसा मिला जिसे पहले ठीक करना होगा (प्रतिबंधित शब्द, बिना सबूत के दावे या ऑप्ट-आउट नहीं)। प्रीव्यू के पास जाँच देखें।',
  },
  template_brand_archived: {
    en: 'This brand is archived. Choose an active brand.',
    ar: 'هذه العلامة التجارية مؤرشفة. اختر علامة نشطة.',
    hi: 'यह ब्रांड आर्काइव है। कोई सक्रिय ब्रांड चुनें।',
  },
  template_usage_channel: {
    en: 'This template is for another channel than this activity or A/B test.',
    ar: 'هذا القالب لقناة مختلفة عن قناة هذا النشاط أو اختبار A/B.',
    hi: 'यह टेम्पलेट इस गतिविधि या A/B टेस्ट से अलग चैनल के लिए है।',
  },
  template_usage_brand: {
    en: 'This template belongs to another brand than the campaign.',
    ar: 'هذا القالب يخص علامة تجارية غير علامة الحملة.',
    hi: 'यह टेम्पलेट कैंपेन से अलग ब्रांड का है।',
  },
  template_usage_target_closed: {
    en: 'This activity or A/B test is finished or cancelled.',
    ar: 'هذا النشاط أو اختبار A/B منتهٍ أو ملغى.',
    hi: 'यह गतिविधि या A/B टेस्ट पूरा या रद्द हो चुका है।',
  },
  // M05-04: content approval
  content_archived: {
    en: 'This content is archived.',
    ar: 'هذا المحتوى مؤرشف.',
    hi: 'यह कंटेंट आर्काइव है।',
  },
  content_not_draft: {
    en: 'Only a Draft can be submitted for approval. Save a new version first.',
    ar: 'يمكن إرسال المسودة فقط للاعتماد. احفظ نسخة جديدة أولًا.',
    hi: 'मंज़ूरी के लिए केवल ड्राफ़्ट भेजा जा सकता है। पहले नया संस्करण सेव करें।',
  },
  content_not_awaiting: {
    en: 'This content is not waiting for approval.',
    ar: 'هذا المحتوى ليس بانتظار الاعتماد.',
    hi: 'यह कंटेंट मंज़ूरी का इंतज़ार नहीं कर रहा है।',
  },
  // M05-04 (system test): the category is part of what was approved
  template_category_locked: {
    en: 'The category cannot change once a version of this template has been approved: the approval checked the text for this category. Duplicate the template to use another category.',
    ar: 'لا يمكن تغيير الفئة بعد اعتماد إصدار من هذا القالب، لأن الاعتماد راجع النص لهذه الفئة. انسخ القالب لاستخدام فئة أخرى.',
    hi: 'इस टेम्पलेट का कोई संस्करण मंज़ूर होने के बाद श्रेणी नहीं बदली जा सकती, क्योंकि मंज़ूरी में टेक्स्ट इसी श्रेणी के लिए जाँचा गया था। दूसरी श्रेणी के लिए टेम्पलेट की कॉपी बनाएँ।',
  },
  // M06-02: the email builder's blocks
  email_blocks_invalid: {
    en: 'This block is not one the email builder knows. Remove it and add it again.',
    ar: 'هذه الكتلة غير معروفة لمنشئ البريد. احذفها وأضفها مرة أخرى.',
    hi: 'ईमेल बिल्डर इस ब्लॉक को नहीं पहचानता। इसे हटाकर फिर से जोड़ें।',
  },
  email_blocks_version: {
    en: 'This email was made with another version of the builder. Reload the page and try again.',
    ar: 'أُنشئ هذا البريد بإصدار آخر من المنشئ. أعد تحميل الصفحة وحاول مرة أخرى.',
    hi: 'यह ईमेल बिल्डर के किसी और संस्करण से बना है। पेज दोबारा लोड करके फिर कोशिश करें।',
  },
  email_blocks_too_many: {
    en: 'An email can hold up to 40 blocks (80 with the blocks inside columns). Remove some.',
    ar: 'يمكن أن يحتوي البريد على 40 كتلة كحد أقصى (80 مع الكتل داخل الأعمدة). احذف بعضها.',
    hi: 'एक ईमेल में अधिकतम 40 ब्लॉक हो सकते हैं (कॉलम के अंदर वाले मिलाकर 80)। कुछ हटाएँ।',
  },
  email_block_nesting: {
    en: 'Columns can hold text, images, buttons, products, dividers and social links, but not other columns or the footer.',
    ar: 'يمكن أن تحتوي الأعمدة على نصوص وصور وأزرار ومنتجات وفواصل وروابط تواصل، وليس على أعمدة أخرى أو التذييل.',
    hi: 'कॉलम में टेक्स्ट, इमेज, बटन, प्रोडक्ट, डिवाइडर और सोशल लिंक हो सकते हैं, पर दूसरे कॉलम या फ़ुटर नहीं।',
  },
  email_block_link_invalid: {
    en: 'Use a full https:// link, or one of the link variables {{store_link}}, {{unsubscribe_link}} or {{preferences_link}}.',
    ar: 'استخدم رابطًا كاملًا يبدأ بـ https:// أو أحد متغيرات الروابط {{store_link}} أو {{unsubscribe_link}} أو {{preferences_link}}.',
    hi: 'पूरा https:// लिंक लिखें, या लिंक वेरिएबल {{store_link}}, {{unsubscribe_link}} या {{preferences_link}} में से एक।',
  },
  email_block_image_unusable: {
    en: 'This picture cannot be used here: pick an active image of this brand from the asset library.',
    ar: 'لا يمكن استخدام هذه الصورة هنا: اختر صورة نشطة لهذه العلامة من مكتبة الملفات.',
    hi: 'यह तस्वीर यहाँ इस्तेमाल नहीं हो सकती: एसेट लाइब्रेरी से इस ब्रांड की कोई सक्रिय इमेज चुनें।',
  },
  email_block_price_invalid: {
    en: 'Write the price as a number with up to 2 decimals, for example 1999 or 1999.50.',
    ar: 'اكتب السعر رقمًا بخانتين عشريتين كحد أقصى، مثل 1999 أو 1999.50.',
    hi: 'कीमत को अधिकतम 2 दशमलव वाली संख्या में लिखें, जैसे 1999 या 1999.50।',
  },
  content_awaiting_approval: {
    en: 'This content is waiting for approval and cannot be changed. Withdraw it first.',
    ar: 'هذا المحتوى بانتظار الاعتماد ولا يمكن تعديله. اسحبه أولًا.',
    hi: 'यह कंटेंट मंज़ूरी का इंतज़ार कर रहा है और बदला नहीं जा सकता। पहले इसे वापस लें।',
  },
  content_changed_meanwhile: {
    en: 'Someone saved a newer version meanwhile. Reload the page and make your change again.',
    ar: 'حفظ شخص آخر نسخة أحدث في الأثناء. أعد تحميل الصفحة وأجرِ تعديلك مرة أخرى.',
    hi: 'इस बीच किसी ने नया संस्करण सेव किया है। पेज दोबारा लोड करें और बदलाव फिर से करें।',
  },
  content_request_outdated: {
    en: 'This request is outdated: the content changed since it was submitted.',
    ar: 'هذا الطلب قديم: تغيّر المحتوى منذ إرساله.',
    hi: 'यह अनुरोध पुराना है: भेजने के बाद कंटेंट बदल गया है।',
  },
  content_not_approved: {
    en: 'Only approved content can be scheduled. Get the template version approved first, or choose an approved version.',
    ar: 'يمكن جدولة المحتوى المعتمد فقط. احصل على اعتماد نسخة القالب أولًا أو اختر نسخة معتمدة.',
    hi: 'केवल मंज़ूर कंटेंट शेड्यूल हो सकता है। पहले टेम्पलेट संस्करण को मंज़ूरी दिलाएँ या कोई मंज़ूर संस्करण चुनें।',
  },
  comment_not_author: {
    en: 'Only the person who wrote a comment can change it.',
    ar: 'يمكن لكاتب التعليق فقط تعديله.',
    hi: 'टिप्पणी केवल उसे लिखने वाला ही बदल सकता है।',
  },
  comment_edit_window_passed: {
    en: 'A comment can be changed for 5 minutes after writing it. Add a new comment instead.',
    ar: 'يمكن تعديل التعليق خلال 5 دقائق من كتابته فقط. أضف تعليقًا جديدًا بدلًا من ذلك.',
    hi: 'टिप्पणी लिखने के 5 मिनट तक ही बदली जा सकती है। इसकी जगह नई टिप्पणी जोड़ें।',
  },
  // M05-05: Content agent drafts
  template_not_ai_draft: {
    en: 'This version was not written by the Content agent.',
    ar: 'هذه النسخة لم يكتبها وكيل المحتوى.',
    hi: 'यह संस्करण कंटेंट एजेंट ने नहीं लिखा है।',
  },
  template_ai_draft_decided: {
    en: 'This AI draft was already accepted or dismissed, or it has moved on (submitted or used).',
    ar: 'تم قبول هذه المسودة من الذكاء الاصطناعي أو رفضها من قبل، أو تقدّمت (أُرسلت أو استُخدمت).',
    hi: 'यह AI ड्राफ़्ट पहले ही स्वीकार या ख़ारिज हो चुका है, या आगे बढ़ चुका है (भेजा या इस्तेमाल हुआ)।',
  },
  // M06-06, M06-01: email providers, sending domains, the sending gate
  email_provider_not_set: {
    en: 'This brand has no email provider yet. Set one up in Settings › Channels first.',
    ar: 'لا يوجد مزوّد بريد إلكتروني لهذه العلامة بعد. أعدّه أولًا في الإعدادات › القنوات.',
    hi: 'इस ब्रांड का अभी कोई ईमेल प्रदाता नहीं है। पहले सेटिंग्स › चैनल में इसे सेट करें।',
  },
  email_dedicated_ip_unsupported: {
    en: 'This provider does not offer a dedicated IP here. Keep the shared IP.',
    ar: 'هذا المزوّد لا يوفّر عنوان IP مخصّصًا هنا. أبقِ عنوان IP المشترك.',
    hi: 'यह प्रदाता यहाँ समर्पित IP नहीं देता। साझा IP ही रखें।',
  },
  email_domain_invalid: {
    en: 'Type a domain name such as mail.yourbrand.com (no https:// and no @).',
    ar: 'اكتب اسم نطاق مثل mail.yourbrand.com (بدون https:// وبدون @).',
    hi: 'mail.yourbrand.com जैसा डोमेन नाम लिखें (https:// और @ के बिना)।',
  },
  email_domain_taken: {
    en: 'This domain is already added in your company.',
    ar: 'هذا النطاق مُضاف بالفعل في شركتك.',
    hi: 'यह डोमेन आपकी कंपनी में पहले से जोड़ा गया है।',
  },
  email_mock_only: {
    en: 'This works only with the mock provider on this computer (and only for .example or .test domains).',
    ar: 'يعمل هذا فقط مع المزوّد التجريبي على هذا الجهاز (وفقط لنطاقات ‎.example أو ‎.test).',
    hi: 'यह केवल इस कंप्यूटर पर मॉक प्रदाता के साथ काम करता है (और केवल .example या .test डोमेन के लिए)।',
  },
  email_no_domain: {
    en: 'Add a sending domain for this brand first.',
    ar: 'أضف نطاق إرسال لهذه العلامة أولًا.',
    hi: 'पहले इस ब्रांड के लिए भेजने वाला डोमेन जोड़ें।',
  },
  // M06-03, M06-04: email sends and the suppression list
  email_send_not_draft: {
    en: 'This send is already scheduled, sending or finished. Cancel the schedule first to change it.',
    ar: 'هذا الإرسال مجدول أو قيد الإرسال أو انتهى. ألغِ الجدولة أولًا لتغييره.',
    hi: 'यह भेजना पहले से शेड्यूल, जारी या पूरा है। बदलने के लिए पहले शेड्यूल रद्द करें।',
  },
  email_send_not_cancellable: {
    en: 'Only a scheduled send or one that is still sending can be cancelled.',
    ar: 'لا يمكن إلغاء إلا إرسال مجدول أو إرسال لا يزال جاريًا.',
    hi: 'सिर्फ़ शेड्यूल किया गया या अभी चल रहा भेजना ही रद्द किया जा सकता है।',
  },
  email_send_template_not_approved: {
    en: 'Only an approved version of an email template can be sent. Get this version approved first.',
    ar: 'لا يمكن إرسال إلا نسخة معتمدة من قالب البريد. احصل على اعتماد هذه النسخة أولًا.',
    hi: 'सिर्फ़ ईमेल टेम्पलेट का स्वीकृत संस्करण ही भेजा जा सकता है। पहले इस संस्करण को स्वीकृत कराएँ।',
  },
  email_footer_address_missing: {
    en: "The brand kit's email footer has no postal address. Add it in Content › Brand kit before sending.",
    ar: 'تذييل البريد في هوية العلامة لا يتضمن عنوانًا بريديًا. أضفه في المحتوى › هوية العلامة قبل الإرسال.',
    hi: 'ब्रांड किट के ईमेल फ़ुटर में डाक पता नहीं है। भेजने से पहले कंटेंट › ब्रांड किट में जोड़ें।',
  },
  email_send_campaign_not_ready: {
    en: 'The campaign must be approved (Scheduled or Running) before its emails can be scheduled.',
    ar: 'يجب اعتماد الحملة (مجدولة أو جارية) قبل جدولة رسائلها.',
    hi: 'ईमेल शेड्यूल करने से पहले कैंपेन स्वीकृत (शेड्यूल्ड या चालू) होना चाहिए।',
  },
  send_request_outdated: {
    en: 'This send is no longer waiting for this approval (it was changed, cancelled or asked again). Refresh the Inbox.',
    ar: 'لم يعد هذا الإرسال ينتظر هذا الاعتماد (عُدّل أو أُلغي أو طُلب مجددًا). حدّث صندوق الوارد.',
    hi: 'यह भेजना अब इस मंज़ूरी का इंतज़ार नहीं कर रहा (बदला गया, रद्द हुआ या फिर से माँगा गया)। इनबॉक्स रीफ़्रेश करें।',
  },
  send_resubmit_from_record: {
    en: 'Change the send on its own page and schedule it again from there.',
    ar: 'عدّل الإرسال في صفحته وجدوِله مجددًا من هناك.',
    hi: 'भेजने को उसके अपने पेज पर बदलें और वहीं से फिर शेड्यूल करें।',
  },
  email_send_no_recipients: {
    en: 'Nobody in this audience can receive the email (consent, suppression list, sandbox). Check the audience breakdown.',
    ar: 'لا يمكن لأحد في هذا الجمهور تلقي الرسالة (الموافقة، قائمة الحظر، وضع الاختبار). راجع تفاصيل الجمهور.',
    hi: 'इस ऑडियंस में कोई भी ईमेल नहीं पा सकता (सहमति, सप्रेशन सूची, सैंडबॉक्स)। ऑडियंस का ब्योरा देखें।',
  },
  email_send_time_past: {
    en: 'Pick a time at least 5 minutes from now and within 90 days.',
    ar: 'اختر وقتًا بعد 5 دقائق على الأقل من الآن وخلال 90 يومًا.',
    hi: 'अभी से कम से कम 5 मिनट बाद और 90 दिनों के भीतर का समय चुनें।',
  },
  // M07-08: the Compliance guard
  compliance_all_blocked: {
    en: 'The Compliance guard blocks this message for everyone in the audience. See the reasons, fix them and try again.',
    ar: 'يحظر حارس الامتثال هذه الرسالة لكل الجمهور. راجع الأسباب وأصلحها ثم حاول مرة أخرى.',
    hi: 'कम्प्लायंस गार्ड इस ऑडियंस में सभी के लिए यह संदेश रोकता है। कारण देखें, उन्हें ठीक करें और फिर कोशिश करें।',
  },
  // M07-09: WhatsApp and SMS providers
  messaging_provider_not_set: {
    en: 'This channel has no provider yet. Set one up in Settings › Channels first.',
    ar: 'لا يوجد مزوّد لهذه القناة بعد. أعدّه أولًا في الإعدادات › القنوات.',
    hi: 'इस चैनल का अभी कोई प्रदाता नहीं है। पहले सेटिंग्स › चैनल में इसे सेट करें।',
  },
  business_finder_off: {
    en: 'The business finder is not set up on this site yet.',
    ar: 'أداة البحث عن الأنشطة التجارية غير مُعدّة على هذا الموقع بعد.',
    hi: 'बिज़नेस फ़ाइंडर इस साइट पर अभी सेट नहीं है।',
  },
  business_finder_cap_reached: {
    en: 'Your company has used today’s business searches. Try again tomorrow.',
    ar: 'استخدمت شركتك عمليات البحث عن الأنشطة التجارية لهذا اليوم. حاول مرة أخرى غدًا.',
    hi: 'आपकी कंपनी ने आज की बिज़नेस खोजें इस्तेमाल कर ली हैं। कल फिर कोशिश करें।',
  },
  business_finder_failed: {
    en: 'Google Maps did not answer. Please try again in a moment.',
    ar: 'لم تستجب خرائط Google. يرجى المحاولة مرة أخرى بعد قليل.',
    hi: 'Google Maps से जवाब नहीं मिला। कृपया थोड़ी देर में फिर कोशिश करें।',
  },
  consent_withdrawn_later: {
    en: 'This person withdrew or objected to this consent after that date. Ask them again and record today’s date.',
    ar: 'سحب هذا الشخص موافقته أو اعترض بعد ذلك التاريخ. اسأله من جديد وسجّل تاريخ اليوم.',
    hi: 'इस व्यक्ति ने उस तारीख के बाद यह सहमति वापस ली या आपत्ति की। उनसे फिर से पूछें और आज की तारीख दर्ज करें।',
  },
  consent_date_30_days: {
    en: 'Choose a date in the last 30 days.',
    ar: 'اختر تاريخًا خلال آخر 30 يومًا.',
    hi: 'पिछले 30 दिनों में से कोई तारीख चुनें।',
  },
  consent_date_2_years: {
    en: 'Choose a date in the last 2 years.',
    ar: 'اختر تاريخًا خلال آخر سنتين.',
    hi: 'पिछले 2 साल में से कोई तारीख चुनें।',
  },
  lead_quality_decided: {
    en: 'Someone already decided about this lead.',
    ar: 'اتخذ شخص آخر قرارًا بشأن هذا العميل المحتمل بالفعل.',
    hi: 'इस लीड पर किसी ने पहले ही फ़ैसला कर दिया है।',
  },
  consent_claim_decided: {
    en: 'This consent claim was already decided.',
    ar: 'تم البت في طلب الموافقة هذا بالفعل.',
    hi: 'सहमति के इस दावे पर पहले ही फ़ैसला हो चुका है।',
  },
  prospect_converted: {
    en: 'This prospect is already a lead, so it is kept.',
    ar: 'هذه الشركة المستهدفة أصبحت عميلًا محتملًا بالفعل، لذا يُحتفظ بها.',
    hi: 'यह संभावित ग्राहक पहले ही लीड बन चुका है, इसलिए रखा जाता है।',
  },
  prospect_do_not_contact: {
    en: 'This business asked not to be contacted. It is kept that way.',
    ar: 'طلبت هذه الشركة عدم التواصل معها، وسيبقى الأمر كذلك.',
    hi: 'इस व्यवसाय ने संपर्क न करने को कहा है। यह ऐसा ही रहेगा।',
  },
  prospect_registry_check_required: {
    en: 'Confirm you checked that this number is not on the do-not-call register.',
    ar: 'أكّد أنك تحققت من أن هذا الرقم غير مسجّل في سجل عدم الاتصال.',
    hi: 'पुष्टि करें कि आपने जाँच लिया है कि यह नंबर डू-नॉट-कॉल रजिस्टर में नहीं है।',
  },
  prospect_contact_required: {
    en: 'Enter an email or a phone number for the person.',
    ar: 'أدخل بريدًا إلكترونيًا أو رقم هاتف للشخص.',
    hi: 'व्यक्ति का ईमेल या फ़ोन नंबर डालें।',
  },
  prospect_person_erased: {
    en: 'This person asked for their data to be erased, so they cannot be added again.',
    ar: 'طلب هذا الشخص محو بياناته، لذا لا يمكن إضافته مرة أخرى.',
    hi: 'इस व्यक्ति ने अपना डेटा मिटाने को कहा था, इसलिए उन्हें फिर से नहीं जोड़ा जा सकता।',
  },
  campaign_outside_plan: {
    en: "The campaign's dates are outside its marketing plan's period. Change the dates or pick the plan for that period.",
    ar: 'تواريخ الحملة خارج فترة خطة التسويق المرتبطة بها. غيّر التواريخ أو اختر خطة تلك الفترة.',
    hi: 'कैंपेन की तारीख़ें उसकी मार्केटिंग प्लान की अवधि से बाहर हैं। तारीख़ें बदलें या उस अवधि की प्लान चुनें।',
  },
  messaging_offer_missing: {
    en: 'The message uses offer details that are still empty (offer code, end date or store link). Fill them in on the draft before scheduling.',
    ar: 'تستخدم الرسالة تفاصيل عرض ما زالت فارغة (رمز العرض أو تاريخ الانتهاء أو رابط المتجر). املأها في المسودة قبل الجدولة.',
    hi: 'संदेश में ऑफ़र की ऐसी जानकारी है जो अभी खाली है (ऑफ़र कोड, समाप्ति तिथि या स्टोर लिंक)। शेड्यूल करने से पहले ड्राफ़्ट में इन्हें भरें।',
  },
  messaging_failover_needs_primary: {
    en: 'A failover provider needs a primary provider. Set up (or keep) the primary one first.',
    ar: 'يحتاج المزوّد الاحتياطي إلى مزوّد أساسي. أعدّ المزوّد الأساسي (أو أبقِه) أولًا.',
    hi: 'फ़ेलओवर प्रदाता के लिए मुख्य प्रदाता ज़रूरी है। पहले मुख्य प्रदाता सेट करें (या रखें)।',
  },
  messaging_mock_only: {
    en: 'This works only with the mock provider on this computer.',
    ar: 'يعمل هذا فقط مع المزوّد التجريبي على هذا الجهاز.',
    hi: 'यह केवल इस कंप्यूटर पर मॉक प्रदाता के साथ काम करता है।',
  },
  messaging_rate_duplicate: {
    en: 'This country and category already have a rate in the list.',
    ar: 'لهذا البلد وهذه الفئة سعر موجود بالفعل في القائمة.',
    hi: 'इस देश और श्रेणी की दर सूची में पहले से है।',
  },
  // M07-03, M07-05, M07-06: broadcasts and SMS set-ups
  messaging_rate_card_live_not_ready: {
    en: "Fetching Meta's live rate card is not built yet. Switch live calls off to use the sample rate card on this computer.",
    ar: 'جلب جدول أسعار Meta المباشر غير متاح بعد. أوقف الاتصالات المباشرة لاستخدام جدول الأسعار التجريبي على هذا الجهاز.',
    hi: 'Meta का लाइव रेट कार्ड लाना अभी नहीं बना है। इस कंप्यूटर पर सैंपल रेट कार्ड के लिए लाइव कॉल बंद करें।',
  },
  messaging_broadcast_template_not_at_meta: {
    en: 'This WhatsApp template is not approved by Meta in its language yet. Submit it in Content › Templates and wait for Meta to approve it.',
    ar: 'قالب واتساب هذا لم تعتمده Meta بلغته بعد. أرسله من المحتوى › القوالب وانتظر اعتماد Meta.',
    hi: 'यह WhatsApp टेम्पलेट अपनी भाषा में अभी Meta से स्वीकृत नहीं है। कंटेंट › टेम्पलेट से इसे भेजें और Meta की स्वीकृति का इंतज़ार करें।',
  },
  messaging_dlt_template_missing: {
    en: 'In India every SMS must use a DLT-registered template. Add the DLT template id and the registered wording to this template in Settings › Channels › SMS first.',
    ar: 'في الهند يجب أن تستخدم كل رسالة قصيرة قالبًا مسجّلًا في DLT. أضف معرّف قالب DLT والصياغة المسجّلة لهذا القالب أولًا في الإعدادات › القنوات › الرسائل القصيرة.',
    hi: 'भारत में हर SMS को DLT में पंजीकृत टेम्पलेट इस्तेमाल करना होता है। पहले सेटिंग्स › चैनल › SMS में इस टेम्पलेट की DLT टेम्पलेट आईडी और पंजीकृत शब्द जोड़ें।',
  },
  messaging_broadcast_no_recipients: {
    en: 'Nobody in this audience can receive the message (consent, number, brand). Check the audience breakdown.',
    ar: 'لا يمكن لأحد في هذا الجمهور تلقي الرسالة (الموافقة، الرقم، العلامة). راجع تفاصيل الجمهور.',
    hi: 'इस ऑडियंस में कोई भी संदेश नहीं पा सकता (सहमति, नंबर, ब्रांड)। ऑडियंस का ब्योरा देखें।',
  },
  messaging_broadcast_over_budget: {
    en: "The cost estimate is more than what is left of the campaign's budget. Make the audience smaller or raise the campaign budget (it then needs approval again).",
    ar: 'تقدير التكلفة أكبر من المتبقي في ميزانية الحملة. صغّر الجمهور أو ارفع ميزانية الحملة (وستحتاج إلى اعتماد جديد).',
    hi: 'लागत का अनुमान कैंपेन के बचे बजट से ज़्यादा है। ऑडियंस छोटी करें या कैंपेन का बजट बढ़ाएँ (तब फिर से स्वीकृति चाहिए)।',
  },
  sms_sender_ad_prefix: {
    en: 'In the UAE a promotional SMS sender name must start with AD- (for example AD-DESERT).',
    ar: 'في الإمارات يجب أن يبدأ اسم مرسل الرسائل الترويجية بـ AD- (مثل AD-DESERT).',
    hi: 'UAE में प्रचार SMS के भेजने वाले का नाम AD- से शुरू होना चाहिए (जैसे AD-DESERT)।',
  },
  sms_sender_too_long: {
    en: 'A sender name may have at most 11 characters, AD- included.',
    ar: 'يمكن أن يتكون اسم المرسل من 11 حرفًا كحد أقصى، بما في ذلك AD-.',
    hi: 'भेजने वाले के नाम में ज़्यादा से ज़्यादा 11 अक्षर हो सकते हैं, AD- समेत।',
  },
  sms_sender_duplicate: {
    en: 'This sender name is already in the list.',
    ar: 'اسم المرسل هذا موجود في القائمة بالفعل.',
    hi: 'भेजने वाले का यह नाम सूची में पहले से है।',
  },
  sms_sender_wrong_type: {
    en: 'This sender name is registered for another kind of message. Pick a sender of the message’s type (promotional, transactional or service).',
    ar: 'اسم المرسل هذا مسجّل لنوع آخر من الرسائل. اختر مرسلًا من نوع الرسالة (ترويجية أو معاملات أو خدمة).',
    hi: 'भेजने वाले का यह नाम दूसरी तरह के संदेशों के लिए पंजीकृत है। संदेश के प्रकार (प्रचार, लेन-देन या सेवा) वाला भेजने वाला चुनें।',
  },
  // M07-01: WhatsApp numbers
  messaging_live_off: {
    en: 'Live calls to Meta are switched off on this computer. Use the mock sign-up, or ask your administrator to switch live calls on.',
    ar: 'الاتصالات المباشرة مع Meta متوقفة على هذا الجهاز. استخدم التسجيل التجريبي، أو اطلب من المسؤول تشغيل الاتصالات المباشرة.',
    hi: 'इस कंप्यूटर पर Meta से लाइव कॉल बंद हैं। मॉक साइन-अप इस्तेमाल करें, या अपने एडमिनिस्ट्रेटर से लाइव कॉल चालू करने को कहें।',
  },
  whatsapp_signup_code_invalid: {
    en: 'That code is not right. Check the 6 digits and try again.',
    ar: 'هذا الرمز غير صحيح. تحقق من الأرقام الستة وحاول مرة أخرى.',
    hi: 'यह कोड सही नहीं है। 6 अंक जाँचें और फिर कोशिश करें।',
  },
  whatsapp_signup_expired: {
    en: 'This sign-up has expired or used all its tries. Start again.',
    ar: 'انتهت صلاحية هذا التسجيل أو استُنفدت محاولاته. ابدأ من جديد.',
    hi: 'यह साइन-अप समाप्त हो गया है या इसकी सभी कोशिशें खत्म हो गई हैं। फिर से शुरू करें।',
  },
  whatsapp_number_taken: {
    en: 'This number is already connected in your company.',
    ar: 'هذا الرقم متصل بالفعل في شركتك.',
    hi: 'यह नंबर आपकी कंपनी में पहले से जुड़ा है।',
  },
  whatsapp_number_disconnected: {
    en: 'This number is disconnected. Connect it again first.',
    ar: 'هذا الرقم غير متصل. أعد توصيله أولًا.',
    hi: 'यह नंबर डिस्कनेक्ट है। पहले इसे फिर से जोड़ें।',
  },
  whatsapp_meta_unreachable: {
    en: 'Meta did not answer as expected. Try again in a few minutes.',
    ar: 'لم تُجب Meta كما هو متوقع. حاول مرة أخرى بعد بضع دقائق.',
    hi: 'Meta ने उम्मीद के मुताबिक जवाब नहीं दिया। कुछ मिनट बाद फिर कोशिश करें।',
  },
  whatsapp_number_needed: {
    en: 'Connect a WhatsApp number for this brand first (Settings › Channels › WhatsApp).',
    ar: 'صِل رقم واتساب لهذه العلامة أولًا (الإعدادات › القنوات › واتساب).',
    hi: 'पहले इस ब्रांड के लिए WhatsApp नंबर जोड़ें (सेटिंग्स › चैनल › WhatsApp)।',
  },
  // M07-02: WhatsApp templates at Meta
  template_whatsapp_header_media: {
    en: 'A WhatsApp template has a text header or a media header, not both.',
    ar: 'لقالب واتساب ترويسة نصية أو ترويسة وسائط، وليس كلتيهما.',
    hi: 'WhatsApp टेम्पलेट में या तो टेक्स्ट हेडर होता है या मीडिया हेडर, दोनों नहीं।',
  },
  whatsapp_template_not_whatsapp: {
    en: 'Only WhatsApp templates are submitted to Meta.',
    ar: 'تُرسل قوالب واتساب فقط إلى Meta.',
    hi: 'केवल WhatsApp टेम्पलेट Meta को भेजे जाते हैं।',
  },
  whatsapp_template_not_approved: {
    en: 'Only an approved version can be submitted to Meta. Get this version approved first.',
    ar: 'يمكن إرسال نسخة معتمدة فقط إلى Meta. اعتمد هذه النسخة أولًا.',
    hi: 'Meta को केवल स्वीकृत संस्करण भेजा जा सकता है। पहले यह संस्करण स्वीकृत कराएँ।',
  },
  whatsapp_template_opt_out_required: {
    en: 'A marketing template needs a "Stop promotions" quick reply before it goes to Meta. Add the opt-out button, then get the new version approved.',
    ar: 'يحتاج القالب التسويقي إلى زر رد سريع "إيقاف العروض" قبل إرساله إلى Meta. أضف زر إلغاء الاشتراك ثم اعتمد النسخة الجديدة.',
    hi: 'मार्केटिंग टेम्पलेट को Meta भेजने से पहले "प्रचार बंद करें" क्विक रिप्लाई चाहिए। ऑप्ट-आउट बटन जोड़ें, फिर नया संस्करण स्वीकृत कराएँ।',
  },
  whatsapp_template_in_review: {
    en: 'This template is already at Meta in this language (waiting for review or approved). Wait for the answer, or submit a newer approved version.',
    ar: 'هذا القالب موجود بالفعل لدى Meta بهذه اللغة (بانتظار المراجعة أو معتمد). انتظر الرد أو أرسل نسخة معتمدة أحدث.',
    hi: 'यह टेम्पलेट इस भाषा में पहले से Meta के पास है (समीक्षा की प्रतीक्षा में या स्वीकृत)। जवाब की प्रतीक्षा करें, या नया स्वीकृत संस्करण भेजें।',
  },
  whatsapp_template_name_taken: {
    en: 'This name is already used for this language in the WhatsApp Business Account. Pick another name.',
    ar: 'هذا الاسم مستخدم بالفعل لهذه اللغة في حساب واتساب للأعمال. اختر اسمًا آخر.',
    hi: 'यह नाम इस भाषा के लिए WhatsApp बिज़नेस अकाउंट में पहले से इस्तेमाल है। कोई दूसरा नाम चुनें।',
  },
  whatsapp_template_media_invalid: {
    en: 'Pick an image, video or document of this brand from the asset library for the header.',
    ar: 'اختر صورة أو فيديو أو مستندًا لهذه العلامة من مكتبة الملفات للترويسة.',
    hi: 'हेडर के लिए एसेट लाइब्रेरी से इस ब्रांड की इमेज, वीडियो या दस्तावेज़ चुनें।',
  },
  whatsapp_template_media_live: {
    en: 'Media headers can be submitted to Meta only with the mock provider for now. Use a text header for a live account.',
    ar: 'يمكن حاليًا إرسال ترويسات الوسائط إلى Meta مع المزوّد التجريبي فقط. استخدم ترويسة نصية للحساب المباشر.',
    hi: 'अभी मीडिया हेडर केवल मॉक प्रदाता के साथ Meta को भेजे जा सकते हैं। लाइव अकाउंट के लिए टेक्स्ट हेडर इस्तेमाल करें।',
  },
  email_send_blocked: {
    en: 'This brand cannot send yet: check the provider and the sending domain in Settings › Channels.',
    ar: 'لا يمكن لهذه العلامة الإرسال بعد: راجع المزوّد ونطاق الإرسال في الإعدادات › القنوات.',
    hi: 'यह ब्रांड अभी नहीं भेज सकता: सेटिंग्स › चैनल में प्रदाता और भेजने वाला डोमेन जाँचें।',
  },
  email_click_link_invalid: {
    en: 'This link is not valid.',
    ar: 'هذا الرابط غير صالح.',
    hi: 'यह लिंक मान्य नहीं है।',
  },
  email_report_not_started: {
    en: 'This send has not started yet, so there is no report.',
    ar: 'لم يبدأ هذا الإرسال بعد، لذلك لا يوجد تقرير.',
    hi: 'यह भेजना अभी शुरू नहीं हुआ है, इसलिए कोई रिपोर्ट नहीं है।',
  },
  email_unsubscribe_link_invalid: {
    en: 'This unsubscribe link is not valid.',
    ar: 'رابط إلغاء الاشتراك هذا غير صالح.',
    hi: 'यह सदस्यता छोड़ने का लिंक मान्य नहीं है।',
  },
  suppression_exists: {
    en: 'This address is already on the suppression list.',
    ar: 'هذا العنوان موجود بالفعل في قائمة الحظر.',
    hi: 'यह पता पहले से सप्रेशन सूची में है।',
  },
  suppression_already_lifted: {
    en: 'This suppression was already lifted.',
    ar: 'تم رفع هذا الحظر من قبل.',
    hi: 'यह सप्रेशन पहले ही हटाया जा चुका है।',
  },
  suppression_complaint_confirm: {
    en: 'This person marked your email as spam. Confirm that you have their fresh permission before lifting it.',
    ar: 'أبلغ هذا الشخص عن رسالتك كرسالة مزعجة. أكّد أن لديك إذنه من جديد قبل رفع الحظر.',
    hi: 'इस व्यक्ति ने आपका ईमेल स्पैम बताया था। हटाने से पहले पुष्टि करें कि आपके पास उनकी नई अनुमति है।',
  },
  // M07-04: Conversations (WhatsApp and SMS replies)
  conversation_window_closed: {
    en: 'More than 24 hours have passed since the customer last wrote. Only an approved WhatsApp template can be sent now.',
    ar: 'مرّت أكثر من 24 ساعة منذ آخر رسالة من العميل. يمكن الآن إرسال قالب واتساب معتمد فقط.',
    hi: 'ग्राहक के आख़िरी संदेश को 24 घंटे से ज़्यादा हो गए हैं। अब केवल स्वीकृत WhatsApp टेम्पलेट भेजा जा सकता है।',
  },
  conversation_template_not_approved: {
    en: 'This template is not approved for this brand and language. Pick another one.',
    ar: 'هذا القالب غير معتمد لهذه العلامة التجارية وهذه اللغة. اختر قالبًا آخر.',
    hi: 'यह टेम्पलेट इस ब्रांड और भाषा के लिए स्वीकृत नहीं है। कोई दूसरा चुनें।',
  },
  conversation_template_values_missing: {
    en: 'This template has values this conversation cannot fill (for example an offer code). Pick a template without them, or send it as a broadcast.',
    ar: 'في هذا القالب قيم لا تستطيع هذه المحادثة ملأها (مثل رمز العرض). اختر قالبًا بدونها، أو أرسله كبث.',
    hi: 'इस टेम्पलेट में ऐसे मान हैं जो यह बातचीत नहीं भर सकती (जैसे ऑफ़र कोड)। उनके बिना वाला टेम्पलेट चुनें, या इसे ब्रॉडकास्ट के रूप में भेजें।',
  },
  push_confirm_invalid: {
    en: 'This confirmation link is not valid any more. Subscribe again on the brand\'s page.',
    ar: 'رابط التأكيد هذا لم يعد صالحًا. اشترك مرة أخرى من صفحة العلامة التجارية.',
    hi: 'यह पुष्टि लिंक अब मान्य नहीं है। ब्रांड के पेज पर फिर से सदस्यता लें।',
  },
  conversation_nothing_to_answer: {
    en: 'There is no message from the customer to answer yet.',
    ar: 'لا توجد رسالة من العميل للرد عليها بعد.',
    hi: 'अभी ग्राहक का कोई संदेश नहीं है जिसका जवाब दिया जाए।',
  },
  conversation_crm_failed: {
    en: 'WHIN-CRM did not accept this. Nothing was created; try again or turn the CRM link off to keep it here.',
    ar: 'لم يقبل WHIN-CRM هذا الطلب. لم يُنشأ شيء؛ حاول مرة أخرى أو أوقف ربط CRM لحفظه هنا.',
    hi: 'WHIN-CRM ने इसे स्वीकार नहीं किया। कुछ नहीं बना; फिर से कोशिश करें या इसे यहीं रखने के लिए CRM लिंक बंद करें।',
  },
  // M07-07: push notifications
  push_site_unknown: {
    en: 'This notification sign-up page is not set up.',
    ar: 'صفحة الاشتراك في الإشعارات هذه غير مُعدّة.',
    hi: 'यह सूचना सदस्यता पेज सेट नहीं है।',
  },
  push_not_configured: {
    en: 'This brand has no push set-up yet. Create its keys in Settings › Channels › Push first.',
    ar: 'لا يوجد إعداد إشعارات لهذه العلامة التجارية بعد. أنشئ مفاتيحها أولًا في الإعدادات › القنوات › الإشعارات.',
    hi: 'इस ब्रांड का पुश सेट-अप अभी नहीं है। पहले सेटिंग्स › चैनल › पुश में इसकी कुंजियाँ बनाएँ।',
  },
  push_no_subscribers: {
    en: 'Nobody in this list or segment has subscribed to this brand\'s notifications with consent.',
    ar: 'لم يشترك أحد في هذه القائمة أو الشريحة في إشعارات هذه العلامة التجارية بموافقته.',
    hi: 'इस सूची या सेगमेंट में किसी ने भी सहमति के साथ इस ब्रांड की सूचनाओं की सदस्यता नहीं ली है।',
  },
  // M08-01 forms, M08-04 lead scoring
  form_too_many_fields: {
    en: 'A form can have at most 30 fields.',
    ar: 'يمكن أن يحتوي النموذج على 30 حقلًا كحد أقصى.',
    hi: 'एक फ़ॉर्म में अधिकतम 30 फ़ील्ड हो सकते हैं।',
  },
  form_field_key_taken: {
    en: 'Two fields have the same key. Give each field its own key.',
    ar: 'يوجد حقلان بالمفتاح نفسه. أعطِ كل حقل مفتاحًا خاصًا به.',
    hi: 'दो फ़ील्ड की कुंजी एक जैसी है। हर फ़ील्ड को अपनी अलग कुंजी दें।',
  },
  form_field_map_taken: {
    en: 'Only one field can fill this contact field.',
    ar: 'يمكن لحقل واحد فقط أن يملأ حقل جهة الاتصال هذا.',
    hi: 'संपर्क के इस फ़ील्ड को सिर्फ़ एक फ़ील्ड भर सकता है।',
  },
  form_pattern_invalid: {
    en: 'This pattern cannot be used. Use a simple pattern of at most 200 characters, without repeated groups.',
    ar: 'لا يمكن استخدام هذا النمط. استخدم نمطًا بسيطًا لا يزيد على 200 حرف ومن دون مجموعات مكررة.',
    hi: 'यह पैटर्न इस्तेमाल नहीं हो सकता। अधिकतम 200 अक्षरों का सरल पैटर्न दें, बिना दोहराए गए समूहों के।',
  },
  form_redirect_not_https: {
    en: 'The page after sending must be a full https:// address.',
    ar: 'يجب أن تكون الصفحة بعد الإرسال عنوانًا كاملًا يبدأ بـ https://.',
    hi: 'भेजने के बाद का पेज पूरा https:// पता होना चाहिए।',
  },
  form_text_missing: {
    en: 'This text is missing in one of the form\'s languages.',
    ar: 'هذا النص غير موجود في إحدى لغات النموذج.',
    hi: 'यह लेख फ़ॉर्म की किसी एक भाषा में नहीं है।',
  },
  form_no_fields: {
    en: 'Add at least one field before publishing.',
    ar: 'أضف حقلًا واحدًا على الأقل قبل النشر.',
    hi: 'प्रकाशित करने से पहले कम से कम एक फ़ील्ड जोड़ें।',
  },
  form_needs_contact_field: {
    en: 'Add an email or phone field that fills the contact, so the lead can be reached.',
    ar: 'أضف حقل بريد إلكتروني أو هاتف يملأ بيانات جهة الاتصال، حتى يمكن التواصل مع العميل المحتمل.',
    hi: 'संपर्क भरने वाला ईमेल या फ़ोन फ़ील्ड जोड़ें, ताकि लीड से संपर्क हो सके।',
  },
  form_consent_needs_email: {
    en: 'Email consent needs an email field that fills the contact.',
    ar: 'تحتاج الموافقة على البريد الإلكتروني إلى حقل بريد يملأ بيانات جهة الاتصال.',
    hi: 'ईमेल सहमति के लिए संपर्क भरने वाला ईमेल फ़ील्ड ज़रूरी है।',
  },
  form_consent_needs_phone: {
    en: 'WhatsApp, SMS or call consent needs a phone field that fills the contact.',
    ar: 'تحتاج الموافقة على واتساب أو الرسائل النصية أو المكالمات إلى حقل هاتف يملأ بيانات جهة الاتصال.',
    hi: 'व्हाट्सऐप, SMS या कॉल की सहमति के लिए संपर्क भरने वाला फ़ोन फ़ील्ड ज़रूरी है।',
  },
  form_double_opt_in_needs_email: {
    en: 'Confirming consent by email needs a required email field.',
    ar: 'يتطلب تأكيد الموافقة عبر البريد حقل بريد إلكتروني إلزاميًا.',
    hi: 'ईमेल से सहमति की पुष्टि के लिए ज़रूरी ईमेल फ़ील्ड चाहिए।',
  },
  form_number_out_of_range: {
    en: 'Enter a number in the allowed range.',
    ar: 'أدخل رقمًا ضمن النطاق المسموح.',
    hi: 'अनुमत सीमा में कोई संख्या दर्ज करें।',
  },
  form_too_short: {
    en: 'This answer is too short.',
    ar: 'هذه الإجابة قصيرة جدًا.',
    hi: 'यह जवाब बहुत छोटा है।',
  },
  form_pattern_mismatch: {
    en: 'This answer is not in the expected format.',
    ar: 'هذه الإجابة ليست بالصيغة المتوقعة.',
    hi: 'यह जवाब अपेक्षित प्रारूप में नहीं है।',
  },
  form_archived: {
    en: 'This form is archived and cannot be changed.',
    ar: 'هذا النموذج مؤرشف ولا يمكن تغييره.',
    hi: 'यह फ़ॉर्म संग्रहीत है और बदला नहीं जा सकता।',
  },
  form_captcha_not_live: {
    en: 'hCaptcha and Turnstile are not switched on in this installation. Use the built-in protection instead.',
    ar: 'لم يتم تفعيل hCaptcha وTurnstile في هذا التثبيت. استخدم الحماية المدمجة بدلًا منهما.',
    hi: 'इस इंस्टॉलेशन में hCaptcha और Turnstile चालू नहीं हैं। इसकी जगह अंतर्निहित सुरक्षा इस्तेमाल करें।',
  },
  form_not_published: {
    en: 'Publish the form first.',
    ar: 'انشر النموذج أولًا.',
    hi: 'पहले फ़ॉर्म प्रकाशित करें।',
  },
  form_unknown: {
    en: 'This form does not exist or is no longer available.',
    ar: 'هذا النموذج غير موجود أو لم يعد متاحًا.',
    hi: 'यह फ़ॉर्म मौजूद नहीं है या अब उपलब्ध नहीं है।',
  },
  form_closed: {
    en: 'This form is not taking answers at the moment.',
    ar: 'لا يستقبل هذا النموذج إجابات في الوقت الحالي.',
    hi: 'यह फ़ॉर्म अभी जवाब नहीं ले रहा है।',
  },
  form_token_expired: {
    en: 'This page was open too long. Reload it and send your answers again.',
    ar: 'ظلت هذه الصفحة مفتوحة لفترة طويلة. أعد تحميلها وأرسل إجاباتك مرة أخرى.',
    hi: 'यह पेज बहुत देर तक खुला रहा। इसे फिर से लोड करें और अपने जवाब दोबारा भेजें।',
  },
  form_too_fast: {
    en: 'That was very quick. Please check your answers and send again.',
    ar: 'كان ذلك سريعًا جدًا. يرجى مراجعة إجاباتك ثم الإرسال مرة أخرى.',
    hi: 'यह बहुत जल्दी हुआ। कृपया अपने जवाब जाँचें और फिर से भेजें।',
  },
  form_challenge_failed: {
    en: 'The page could not check that you are a person. Reload it and try again.',
    ar: 'تعذّر على الصفحة التحقق من أنك شخص حقيقي. أعد تحميلها وحاول مرة أخرى.',
    hi: 'पेज यह जाँच नहीं सका कि आप इंसान हैं। इसे फिर से लोड करें और दोबारा कोशिश करें।',
  },
  form_captcha_failed: {
    en: 'Please complete the check that you are a person.',
    ar: 'يرجى إكمال التحقق من أنك شخص حقيقي.',
    hi: 'कृपया यह जाँच पूरी करें कि आप इंसान हैं।',
  },
  form_confirm_invalid: {
    en: 'This confirmation link is not valid or has expired. Send the form again to get a new one.',
    ar: 'رابط التأكيد هذا غير صالح أو منتهي الصلاحية. أرسل النموذج مرة أخرى للحصول على رابط جديد.',
    hi: 'यह पुष्टि लिंक मान्य नहीं है या इसकी अवधि ख़त्म हो गई है। नया लिंक पाने के लिए फ़ॉर्म फिर से भेजें।',
  },
  scoring_too_many_rules: {
    en: 'A scoring model can have at most 50 rules.',
    ar: 'يمكن أن يحتوي نموذج التقييم على 50 قاعدة كحد أقصى.',
    hi: 'स्कोरिंग मॉडल में अधिकतम 50 नियम हो सकते हैं।',
  },
  scoring_points_invalid: {
    en: 'Points must be a whole number from -100 to 100, not 0.',
    ar: 'يجب أن تكون النقاط عددًا صحيحًا من -100 إلى 100، وليست 0.',
    hi: 'अंक -100 से 100 तक की पूर्ण संख्या होने चाहिए, 0 नहीं।',
  },
  scoring_model_exists: {
    en: 'There is already a scoring model for this company or brand.',
    ar: 'يوجد بالفعل نموذج تقييم لهذه الشركة أو العلامة التجارية.',
    hi: 'इस कंपनी या ब्रांड के लिए स्कोरिंग मॉडल पहले से है।',
  },
  scoring_model_outdated: {
    en: 'Someone changed this model while you were editing. Reload it and make your change again.',
    ar: 'غيّر شخص آخر هذا النموذج أثناء تعديلك. أعد تحميله وأجرِ تغييرك مرة أخرى.',
    hi: 'आपके बदलाव करते समय किसी और ने यह मॉडल बदल दिया। इसे फिर से लोड करें और अपना बदलाव दोबारा करें।',
  },
  scoring_threshold_invalid: {
    en: 'The MQL threshold must be a whole number from 1 to 1000.',
    ar: 'يجب أن يكون حد العميل المؤهل تسويقيًا عددًا صحيحًا من 1 إلى 1000.',
    hi: 'MQL सीमा 1 से 1000 तक की पूर्ण संख्या होनी चाहिए।',
  },
  scoring_weights_none: {
    en: 'Won and lost deals match these rules about equally: the AI has no new points to suggest.',
    ar: 'تتطابق الصفقات الرابحة والخاسرة مع هذه القواعد بالقدر نفسه تقريبًا: لا توجد نقاط جديدة يقترحها الذكاء الاصطناعي.',
    hi: 'जीती और हारी डील इन नियमों से लगभग बराबर मेल खाती हैं: AI के पास सुझाने के लिए नए अंक नहीं हैं।',
  },
  scoring_not_enough_deals: {
    en: 'There are not enough won and lost deals yet to suggest weights (at least 2 of each).',
    ar: 'لا توجد صفقات رابحة وخاسرة كافية بعد لاقتراح الأوزان (صفقتان على الأقل من كل نوع).',
    hi: 'वज़न सुझाने के लिए अभी जीती और हारी हुई डील पर्याप्त नहीं हैं (हर तरह की कम से कम 2)।',
  },
  lead_move_not_allowed: {
    en: 'This lead cannot move there from where it is now. Reload to see its latest status.',
    ar: 'لا يمكن نقل هذا العميل المحتمل إلى هناك من حالته الحالية. أعد التحميل لرؤية آخر حالة.',
    hi: 'इस लीड को इसकी मौजूदा स्थिति से वहाँ नहीं ले जाया जा सकता। नई स्थिति देखने के लिए पेज फिर से खोलें।',
  },
  lead_crm_owned: {
    en: 'This lead is in WHIN-CRM: its sales status comes from the CRM. Change it there.',
    ar: 'هذا العميل المحتمل موجود في WHIN-CRM: تأتي حالة المبيعات من CRM. غيّرها هناك.',
    hi: 'यह लीड WHIN-CRM में है: इसकी सेल्स स्थिति CRM से आती है। इसे वहीं बदलें।',
  },
  lead_not_in_crm: {
    en: 'This lead has not been handed to WHIN-CRM yet.',
    ar: 'لم يُسلَّم هذا العميل المحتمل إلى WHIN-CRM بعد.',
    hi: 'यह लीड अभी WHIN-CRM को नहीं सौंपी गई है।',
  },
  lead_source_key_invalid: {
    en: 'The API key is missing or wrong for this lead source.',
    ar: 'مفتاح API مفقود أو غير صحيح لمصدر العملاء المحتملين هذا.',
    hi: 'इस लीड स्रोत के लिए API कुंजी नहीं है या गलत है।',
  },
  lead_source_paused: {
    en: 'This lead source is paused: it takes no leads until it is turned on again.',
    ar: 'مصدر العملاء المحتملين هذا متوقف مؤقتًا: لا يستقبل عملاء حتى يُعاد تشغيله.',
    hi: 'यह लीड स्रोत रुका हुआ है: फिर से चालू होने तक यह कोई लीड नहीं लेगा।',
  },
  lead_auto_reply_not_allowed: {
    en: 'This template cannot be used here: leads without marketing consent (and every email auto-reply) may only get a service or transactional template.',
    ar: 'لا يمكن استخدام هذا القالب هنا: العملاء المحتملون بدون موافقة تسويقية (وكل رد آلي بالبريد) يتلقون قالب خدمة أو معاملات فقط.',
    hi: 'यह टेम्पलेट यहाँ इस्तेमाल नहीं हो सकता: बिना मार्केटिंग सहमति वाली लीड (और हर ईमेल ऑटो-जवाब) को केवल सेवा या लेन-देन टेम्पलेट मिल सकता है।',
  },
  lead_auto_reply_dlt_missing: {
    en: 'In India an SMS auto-reply needs a template registered on DLT. Add its DLT template id first.',
    ar: 'في الهند يحتاج الرد الآلي بالرسائل النصية إلى قالب مسجل في DLT. أضف معرّف قالب DLT أولًا.',
    hi: 'भारत में SMS ऑटो-जवाब के लिए DLT पर पंजीकृत टेम्पलेट चाहिए। पहले उसका DLT टेम्पलेट आईडी जोड़ें।',
  },
  lead_auto_reply_done: {
    en: "This lead's auto-reply was already sent.",
    ar: 'تم إرسال الرد الآلي لهذا العميل المحتمل بالفعل.',
    hi: 'इस लीड का ऑटो-जवाब पहले ही भेजा जा चुका है।',
  },
  // M08-02 landing pages, M08-03 pop-ups
  page_link_invalid: {
    en: 'Use a full https:// address, or # and the name of a block on this page.',
    ar: 'استخدم عنوانًا كاملًا يبدأ بـ https://، أو # واسم قسم في هذه الصفحة.',
    hi: 'पूरा https:// पता दें, या # के साथ इसी पेज के किसी ब्लॉक का नाम।',
  },
  page_image_unusable: {
    en: 'This picture cannot be used. Choose a picture from the asset library.',
    ar: 'لا يمكن استخدام هذه الصورة. اختر صورة من مكتبة الملفات.',
    hi: 'यह तस्वीर इस्तेमाल नहीं हो सकती। एसेट लाइब्रेरी से कोई तस्वीर चुनें।',
  },
  page_blocks_invalid: {
    en: 'The page content could not be read. Reload the page and try again.',
    ar: 'تعذّرت قراءة محتوى الصفحة. أعد تحميل الصفحة وحاول مرة أخرى.',
    hi: 'पेज की सामग्री पढ़ी नहीं जा सकी। पेज दोबारा लोड करके फिर कोशिश करें।',
  },
  page_block_not_allowed: {
    en: 'This block cannot be used here.',
    ar: 'لا يمكن استخدام هذا القسم هنا.',
    hi: 'यह ब्लॉक यहाँ इस्तेमाल नहीं हो सकता।',
  },
  page_columns_count: {
    en: 'Columns need 2 or 3 columns.',
    ar: 'تحتاج الأعمدة إلى عمودين أو ثلاثة.',
    hi: 'कॉलम ब्लॉक में 2 या 3 कॉलम होने चाहिए।',
  },
  page_too_many_blocks: {
    en: 'There are too many blocks. Remove some first.',
    ar: 'عدد الأقسام كبير جدًا. احذف بعضها أولًا.',
    hi: 'ब्लॉक बहुत ज़्यादा हैं। पहले कुछ हटाएँ।',
  },
  page_too_many_items: {
    en: 'There are too many items in this list.',
    ar: 'توجد عناصر كثيرة جدًا في هذه القائمة.',
    hi: 'इस सूची में बहुत ज़्यादा चीज़ें हैं।',
  },
  page_form_unusable: {
    en: "Choose a published form of this page's brand.",
    ar: 'اختر نموذجًا منشورًا لعلامة هذه الصفحة التجارية.',
    hi: 'इस पेज के ब्रांड का कोई प्रकाशित फ़ॉर्म चुनें।',
  },
  page_video_host: {
    en: 'Only YouTube and Vimeo videos can be shown. Paste the video\'s address.',
    ar: 'يمكن عرض فيديوهات YouTube وVimeo فقط. الصق عنوان الفيديو.',
    hi: 'सिर्फ़ YouTube और Vimeo के वीडियो दिखाए जा सकते हैं। वीडियो का पता चिपकाएँ।',
  },
  page_empty: {
    en: 'Add at least one block.',
    ar: 'أضف قسمًا واحدًا على الأقل.',
    hi: 'कम से कम एक ब्लॉक जोड़ें।',
  },
  page_slug_invalid: {
    en: 'Use lower-case letters, digits and hyphens (for example diwali-offer).',
    ar: 'استخدم أحرفًا إنجليزية صغيرة وأرقامًا وشرطات (مثل diwali-offer).',
    hi: 'छोटे अंग्रेज़ी अक्षर, अंक और हाइफ़न इस्तेमाल करें (जैसे diwali-offer)।',
  },
  page_slug_taken: {
    en: "Another page of this brand already uses this address.",
    ar: 'تستخدم صفحة أخرى لهذه العلامة التجارية هذا العنوان بالفعل.',
    hi: 'इस ब्रांड का कोई और पेज पहले से यह पता इस्तेमाल करता है।',
  },
  page_archived: {
    en: 'This page is archived and cannot be changed.',
    ar: 'هذه الصفحة مؤرشفة ولا يمكن تغييرها.',
    hi: 'यह पेज संग्रहित है और बदला नहीं जा सकता।',
  },
  page_not_published: {
    en: 'This page is not published.',
    ar: 'هذه الصفحة غير منشورة.',
    hi: 'यह पेज प्रकाशित नहीं है।',
  },
  page_version_unknown: {
    en: 'This version does not exist.',
    ar: 'هذا الإصدار غير موجود.',
    hi: 'यह संस्करण मौजूद नहीं है।',
  },
  page_domain_invalid: {
    en: 'Type a domain or subdomain such as offers.yourbrand.com (no https:// and no path).',
    ar: 'اكتب نطاقًا أو نطاقًا فرعيًا مثل offers.yourbrand.com (بدون https:// وبدون مسار).',
    hi: 'offers.yourbrand.com जैसा डोमेन या सबडोमेन लिखें (https:// और पाथ के बिना)।',
  },
  page_domain_taken: {
    en: 'This domain is already connected.',
    ar: 'هذا النطاق مرتبط بالفعل.',
    hi: 'यह डोमेन पहले से जुड़ा है।',
  },
  page_domain_not_verified: {
    en: 'Verify the domain first: add its DNS records and press Check now.',
    ar: 'تحقق من النطاق أولًا: أضف سجلات DNS واضغط "تحقق الآن".',
    hi: 'पहले डोमेन सत्यापित करें: इसके DNS रिकॉर्ड जोड़ें और "अभी जाँचें" दबाएँ।',
  },
  page_mock_only: {
    en: 'Only test domains (.example, .test) can be added to the local test DNS.',
    ar: 'يمكن إضافة نطاقات الاختبار فقط (.example و.test) إلى DNS الاختبار المحلي.',
    hi: 'स्थानीय टेस्ट DNS में सिर्फ़ टेस्ट डोमेन (.example, .test) जोड़े जा सकते हैं।',
  },
  popup_split_invalid: {
    en: 'The split must be between 10% and 90%.',
    ar: 'يجب أن تكون نسبة التقسيم بين 10٪ و90٪.',
    hi: 'बँटवारा 10% और 90% के बीच होना चाहिए।',
  },
  popup_number_range: {
    en: 'This number is outside the allowed range.',
    ar: 'هذا الرقم خارج النطاق المسموح.',
    hi: 'यह संख्या अनुमत सीमा से बाहर है।',
  },
  popup_dates_order: {
    en: 'The end must be after the start.',
    ar: 'يجب أن تكون النهاية بعد البداية.',
    hi: 'अंत, शुरुआत के बाद होना चाहिए।',
  },
  popup_archived: {
    en: 'This pop-up is archived and cannot be changed.',
    ar: 'هذه النافذة المنبثقة مؤرشفة ولا يمكن تغييرها.',
    hi: 'यह पॉप-अप संग्रहित है और बदला नहीं जा सकता।',
  },
  popup_no_ab: {
    en: 'This pop-up has no A/B test, so there is no winner to pick.',
    ar: 'لا يوجد اختبار A/B لهذه النافذة المنبثقة، فلا يوجد فائز لاختياره.',
    hi: 'इस पॉप-अप में A/B टेस्ट नहीं है, इसलिए विजेता चुनने को कुछ नहीं है।',
  },
  // M08-06, M08-08: ad lead forms and missed calls.
  ad_leads_mock_only: {
    en: 'Test leads work only with a mock connection on this computer.',
    ar: 'تعمل العملاء التجريبيون فقط مع اتصال تجريبي على هذا الجهاز.',
    hi: 'टेस्ट लीड केवल इस कंप्यूटर पर मॉक कनेक्शन के साथ काम करती हैं।',
  },
  ad_leads_live_off: {
    en: 'Live calls to the ad platform are switched off, so this lead could not be read. Leads that carry their own answers still arrive.',
    ar: 'الاتصالات المباشرة بمنصة الإعلانات متوقفة، لذا تعذّرت قراءة هذا العميل المحتمل. العملاء الذين يصلون مع إجاباتهم يستمرون في الوصول.',
    hi: 'विज्ञापन प्लेटफ़ॉर्म से लाइव कॉल बंद हैं, इसलिए यह लीड पढ़ी नहीं जा सकी। जिन लीड के साथ उनके जवाब आते हैं, वे फिर भी आती हैं।',
  },
  ad_leads_live_not_built: {
    en: 'Reading leads from the live ad platform is not built yet. Use the mock connection on this computer.',
    ar: 'قراءة العملاء المحتملين من منصة الإعلانات الحقيقية غير متاحة بعد. استخدم الاتصال التجريبي على هذا الجهاز.',
    hi: 'लाइव विज्ञापन प्लेटफ़ॉर्म से लीड पढ़ना अभी नहीं बना है। इस कंप्यूटर पर मॉक कनेक्शन इस्तेमाल करें।',
  },
  ad_lead_no_contact_field: {
    en: 'The lead had no email or phone number in the mapped fields. Check the field mapping.',
    ar: 'لم يتضمن العميل المحتمل بريدًا إلكترونيًا أو رقم هاتف في الحقول المربوطة. راجع ربط الحقول.',
    hi: 'मैप किए गए फ़ील्ड में लीड का कोई ईमेल या फ़ोन नंबर नहीं था। फ़ील्ड मैपिंग जाँचें।',
  },
  missed_call_number_taken: {
    en: 'This number is already set up as a missed-call number.',
    ar: 'هذا الرقم معدّ بالفعل كرقم للمكالمات الفائتة.',
    hi: 'यह नंबर पहले से मिस्ड-कॉल नंबर के रूप में सेट है।',
  },
  site_lead_parse_failed: {
    en: 'No lead could be read from this message: it needs an email address or a phone number in the site\'s usual layout.',
    ar: 'تعذّرت قراءة عميل محتمل من هذه الرسالة: يلزم بريد إلكتروني أو رقم هاتف بالتنسيق المعتاد للموقع.',
    hi: 'इस संदेश से कोई लीड नहीं पढ़ी जा सकी: इसमें साइट के सामान्य ढाँचे में ईमेल पता या फ़ोन नंबर होना चाहिए।',
  },
  // M09-02, M09-03, M09-04: journeys.
  journey_no_steps: {
    en: 'Add at least one step before the journey can go live.',
    ar: 'أضف خطوة واحدة على الأقل قبل تشغيل الرحلة.',
    hi: 'जर्नी लाइव करने से पहले कम से कम एक चरण जोड़ें।',
  },
  journey_no_start: {
    en: 'Choose the first step of the journey.',
    ar: 'اختر الخطوة الأولى في الرحلة.',
    hi: 'जर्नी का पहला चरण चुनें।',
  },
  journey_too_many_steps: {
    en: 'A journey can have at most 60 steps.',
    ar: 'يمكن أن تضم الرحلة 60 خطوة على الأكثر.',
    hi: 'एक जर्नी में अधिकतम 60 चरण हो सकते हैं।',
  },
  journey_edge_duplicate: {
    en: 'This step already has a next step on this path.',
    ar: 'هذه الخطوة لها خطوة تالية بالفعل في هذا المسار.',
    hi: 'इस रास्ते पर इस चरण का अगला चरण पहले से है।',
  },
  journey_has_loop: {
    en: 'The steps go round in a loop. A journey must always move forward.',
    ar: 'الخطوات تدور في حلقة. يجب أن تتقدم الرحلة دائمًا إلى الأمام.',
    hi: 'चरण एक घेरे में घूमते हैं। जर्नी को हमेशा आगे बढ़ना चाहिए।',
  },
  journey_unreachable_step: {
    en: 'No path leads to this step. Connect it or remove it.',
    ar: 'لا يوجد مسار يؤدي إلى هذه الخطوة. اربطها أو احذفها.',
    hi: 'कोई रास्ता इस चरण तक नहीं जाता। इसे जोड़ें या हटाएँ।',
  },
  journey_template_not_approved: {
    en: "Choose an approved template of this journey's brand.",
    ar: 'اختر قالبًا معتمدًا للعلامة التجارية لهذه الرحلة.',
    hi: 'इस जर्नी के ब्रांड का स्वीकृत टेम्पलेट चुनें।',
  },
  journey_webhook_not_allowed: {
    en: "This web address is not on the company's webhook allow-list. An admin can add its host in journey settings.",
    ar: 'عنوان الويب هذا ليس ضمن قائمة الويب هوك المسموح بها للشركة. يمكن للمسؤول إضافة المضيف في إعدادات الرحلات.',
    hi: 'यह वेब पता कंपनी की वेबहुक अनुमति सूची में नहीं है। एडमिन जर्नी सेटिंग में इसका होस्ट जोड़ सकते हैं।',
  },
  journey_not_ready: {
    en: 'The journey is not ready to go live yet. Fix the steps marked below.',
    ar: 'الرحلة ليست جاهزة للتشغيل بعد. أصلح الخطوات المحددة أدناه.',
    hi: 'जर्नी अभी लाइव होने के लिए तैयार नहीं है। नीचे चिह्नित चरण ठीक करें।',
  },
  journey_not_draft: {
    en: 'Only a draft journey can go live. This one has already started.',
    ar: 'لا يمكن تشغيل إلا رحلة في حالة مسودة. هذه الرحلة بدأت بالفعل.',
    hi: 'केवल ड्राफ़्ट जर्नी लाइव हो सकती है। यह पहले ही शुरू हो चुकी है।',
  },
  journey_not_live: {
    en: 'The journey is not live, so no one can be enrolled now.',
    ar: 'الرحلة ليست قيد التشغيل، لذا لا يمكن تسجيل أحد الآن.',
    hi: 'जर्नी लाइव नहीं है, इसलिए अभी किसी को नामांकित नहीं किया जा सकता।',
  },
  journey_stopped: {
    en: 'This journey has been stopped and can no longer be changed. Make a new journey instead.',
    ar: 'تم إيقاف هذه الرحلة نهائيًا ولا يمكن تغييرها. أنشئ رحلة جديدة بدلًا منها.',
    hi: 'यह जर्नी बंद कर दी गई है और अब बदली नहीं जा सकती। इसके बजाय नई जर्नी बनाएँ।',
  },
  journey_status_invalid: {
    en: 'The journey is not in a state where this can be done. Refresh the page.',
    ar: 'حالة الرحلة لا تسمح بهذا الإجراء. حدّث الصفحة.',
    hi: 'जर्नी ऐसी स्थिति में नहीं है कि यह किया जा सके। पेज रीफ़्रेश करें।',
  },
  journey_nothing_waiting: {
    en: 'This contact has no waiting step to skip.',
    ar: 'لا توجد خطوة انتظار لهذا العميل لتخطيها.',
    hi: 'इस संपर्क का कोई प्रतीक्षा चरण छोड़ने के लिए नहीं है।',
  },
  journey_enrol_already_in: {
    en: 'This contact is already in the journey.',
    ar: 'هذا العميل موجود بالفعل في الرحلة.',
    hi: 'यह संपर्क पहले से जर्नी में है।',
  },
  journey_enrol_not_again: {
    en: 'This contact has been through the journey before, and the journey does not let people enter twice.',
    ar: 'مرّ هذا العميل بالرحلة من قبل، والرحلة لا تسمح بالدخول مرتين.',
    hi: 'यह संपर्क पहले इस जर्नी से गुज़र चुका है, और जर्नी दोबारा प्रवेश की अनुमति नहीं देती।',
  },
  journey_enrol_too_soon: {
    en: 'This contact entered the journey recently. They can enter again after the waiting days set in the journey.',
    ar: 'دخل هذا العميل الرحلة مؤخرًا. يمكنه الدخول مجددًا بعد أيام الانتظار المحددة في الرحلة.',
    hi: 'यह संपर्क हाल ही में जर्नी में आया था। जर्नी में तय दिनों के बाद वह फिर से आ सकता है।',
  },
  journey_enrol_contact_not_active: {
    en: 'This contact is archived or erased and cannot enter a journey.',
    ar: 'هذا العميل مؤرشف أو محذوف ولا يمكنه دخول رحلة.',
    hi: 'यह संपर्क संग्रहीत या मिटाया गया है और जर्नी में नहीं आ सकता।',
  },
  journey_enrol_not_brand_contact: {
    en: "This contact does not belong to the journey's brand.",
    ar: 'هذا العميل لا ينتمي إلى العلامة التجارية لهذه الرحلة.',
    hi: 'यह संपर्क जर्नी के ब्रांड का नहीं है।',
  },
  // M09 wave 2: the canvas checks, starters and the Journey agent.
  journey_webhook_secret_missing: {
    en: 'Make the webhook signing secret in Journeys → Settings first: calls are signed with it.',
    ar: 'أنشئ أولًا سر توقيع الويب هوك في الرحلات ← الإعدادات: تُوقَّع الاستدعاءات به.',
    hi: 'पहले जर्नी → सेटिंग में वेबहुक साइनिंग सीक्रेट बनाएँ: कॉल उसी से साइन होती हैं।',
  },
  journey_starter_needs_finance: {
    en: 'This starter needs the WHIN-Finance link. An admin can link it in Settings → Integrations.',
    ar: 'تحتاج هذه الرحلة الجاهزة إلى ربط WHIN-Finance. يمكن للمسؤول ربطه في الإعدادات ← التكاملات.',
    hi: 'इस स्टार्टर के लिए WHIN-Finance लिंक चाहिए। एडमिन इसे सेटिंग → इंटीग्रेशन में जोड़ सकते हैं।',
  },
  journey_draft_failed: {
    en: 'The Journey agent could not build a journey from this sentence. Try saying what starts it and which messages to send.',
    ar: 'تعذّر على وكيل الرحلات بناء رحلة من هذه الجملة. جرّب ذكر ما يبدؤها والرسائل التي تُرسل.',
    hi: 'जर्नी एजेंट इस वाक्य से जर्नी नहीं बना सका। बताएँ कि यह कब शुरू हो और कौन-से संदेश भेजे जाएँ।',
  },
  // M10-05: the Analyst agent's weekly report.
  analyst_report_failed: {
    en: 'The Analyst agent could not write the weekly report this time. Nothing was sent. Please try again later.',
    ar: 'تعذّر على وكيل التحليل كتابة التقرير الأسبوعي هذه المرة. لم يُرسل شيء. يرجى المحاولة لاحقًا.',
    hi: 'एनालिस्ट एजेंट इस बार साप्ताहिक रिपोर्ट नहीं लिख सका। कुछ नहीं भेजा गया। कृपया बाद में फिर कोशिश करें।',
  },
  analyst_report_running: {
    en: 'A weekly report is being written right now. Please wait a moment.',
    ar: 'يُكتب تقرير أسبوعي الآن. يرجى الانتظار قليلًا.',
    hi: 'अभी एक साप्ताहिक रिपोर्ट लिखी जा रही है। कृपया थोड़ा इंतज़ार करें।',
  },
  // M10 fix round 1 (CW-2): only a held report can be released.
  analyst_report_not_held: {
    en: 'This report is not held, so there is nothing to release.',
    ar: 'هذا التقرير غير محجوز، فلا يوجد ما يُفرج عنه.',
    hi: 'यह रिपोर्ट रोकी नहीं गई है, इसलिए जारी करने को कुछ नहीं है।',
  },
  // M25-02, M25-03: Ask your data (the semantic layer and safe queries).
  insights_metric_unknown: {
    en: 'That is not one of the metrics Ask your data knows.',
    ar: 'هذا ليس من المقاييس التي يعرفها «اسأل بياناتك».',
    hi: 'यह उन मेट्रिक्स में से नहीं है जिन्हें "अपने डेटा से पूछें" जानता है।',
  },
  insights_period_invalid: {
    en: 'The period is not valid (at most two years, start before end).',
    ar: 'الفترة غير صالحة (عامان كحد أقصى، والبداية قبل النهاية).',
    hi: 'अवधि सही नहीं है (ज़्यादा से ज़्यादा दो साल, शुरुआत अंत से पहले)।',
  },
  insights_group_not_allowed: {
    en: 'This metric cannot be split that way.',
    ar: 'لا يمكن تقسيم هذا المقياس بهذه الطريقة.',
    hi: 'इस मेट्रिक को इस तरह बाँटा नहीं जा सकता।',
  },
  insights_filter_not_allowed: {
    en: 'This metric cannot be filtered that way.',
    ar: 'لا يمكن تصفية هذا المقياس بهذه الطريقة.',
    hi: 'इस मेट्रिक को इस तरह छाँटा नहीं जा सकता।',
  },
  insights_plan_invalid: {
    en: 'The question could not be turned into a safe query.',
    ar: 'تعذّر تحويل السؤال إلى استعلام آمن.',
    hi: 'सवाल को सुरक्षित क्वेरी में बदला नहीं जा सका।',
  },
  insights_money_hidden: {
    en: 'Money figures need the right to see budgets and spend.',
    ar: 'تحتاج الأرقام المالية إلى صلاحية رؤية الميزانيات والإنفاق.',
    hi: 'पैसे के आँकड़ों के लिए बजट और खर्च देखने की अनुमति चाहिए।',
  },
  insights_word_taken: {
    en: 'This word is already used for a metric.',
    ar: 'هذه الكلمة مستخدمة بالفعل لمقياس.',
    hi: 'यह शब्द पहले से किसी मेट्रिक के लिए इस्तेमाल हो रहा है।',
  },
  insights_sql_refused: {
    en: 'The query was refused: only a single read-only question about your own marketing figures may run.',
    ar: 'رُفض الاستعلام: لا يُسمح إلا بسؤال واحد للقراءة فقط عن أرقامك التسويقية.',
    hi: 'क्वेरी अस्वीकार की गई: सिर्फ़ आपके अपने मार्केटिंग आँकड़ों के बारे में एक, केवल पढ़ने वाला सवाल चल सकता है।',
  },
  insights_query_too_costly: {
    en: 'This question would read too much data at once. Ask for a shorter period or fewer groups.',
    ar: 'هذا السؤال سيقرأ بيانات كثيرة جدًا دفعة واحدة. اطلب فترة أقصر أو مجموعات أقل.',
    hi: 'यह सवाल एक साथ बहुत ज़्यादा डेटा पढ़ेगा। छोटी अवधि या कम समूह पूछें।',
  },
  insights_answer_too_large: {
    en: 'The answer is too large to show (over 1 MB). Ask for fewer rows, fewer columns or a shorter period.',
    ar: 'الإجابة أكبر من أن تُعرض (أكثر من 1 ميغابايت). اطلب صفوفًا أو أعمدة أقل أو فترة أقصر.',
    hi: 'जवाब दिखाने के लिए बहुत बड़ा है (1 MB से ज़्यादा)। कम पंक्तियाँ, कम कॉलम या छोटी अवधि पूछें।',
  },
  insights_query_timeout: {
    en: 'The question took too long to answer. Ask for a shorter period.',
    ar: 'استغرقت الإجابة وقتًا طويلًا جدًا. اطلب فترة أقصر.',
    hi: 'जवाब देने में बहुत देर लगी। छोटी अवधि पूछें।',
  },
  insights_report_question: {
    en: 'This question could not be read as a question about one metric. Try it on the Ask page first.',
    ar: 'تعذّرت قراءة هذا السؤال كسؤال عن مقياس واحد. جرّبه في صفحة اسأل أولًا.',
    hi: 'यह सवाल किसी एक मेट्रिक के सवाल के रूप में नहीं पढ़ा जा सका। पहले इसे पूछें पेज पर आज़माएँ।',
  },
  insights_reports_full: {
    en: 'Your company has the most scheduled reports it can have (30). Delete one first.',
    ar: 'لدى شركتك الحد الأقصى من التقارير المجدولة (30). احذف واحدًا أولًا.',
    hi: 'आपकी कंपनी के पास अधिकतम तय रिपोर्ट (30) हैं। पहले एक हटाएँ।',
  },
  insights_not_pinnable: {
    en: 'Only an answered question about a metric can be saved to a dashboard.',
    ar: 'لا يمكن حفظ سؤال في لوحة إلا إذا كان عن مقياس وتمت الإجابة عنه.',
    hi: 'सिर्फ़ किसी मेट्रिक के बारे में जवाब दिया गया सवाल ही डैशबोर्ड में सहेजा जा सकता है।',
  },
  insights_dashboard_full: {
    en: 'This dashboard already has the most widgets it can hold. Remove one first.',
    ar: 'تحتوي هذه اللوحة على أكبر عدد ممكن من العناصر. احذف واحدًا أولًا.',
    hi: 'इस डैशबोर्ड में पहले से अधिकतम विजेट हैं। पहले एक हटाएँ।',
  },
  insights_free_sql_not_allowed: {
    en: 'Only people who see every brand and money figures get answers written as free SQL. Ask about one of the listed metrics.',
    ar: 'لا يحصل على إجابات مكتوبة بلغة SQL الحرة إلا من يرى كل العلامات والأرقام المالية. اسأل عن أحد المقاييس المدرجة.',
    hi: 'मुक्त SQL में लिखे जवाब सिर्फ़ उन्हें मिलते हैं जो हर ब्रांड और पैसे के आँकड़े देखते हैं। सूची के किसी मेट्रिक के बारे में पूछें।',
  },
  // M11-01, M11-02, M11-03: website tracking, the consent banner, UTM rules and short links.
  tracking_domain_invalid: {
    en: 'Enter a domain such as www.example.com or *.example.com (no http://, no path).',
    ar: 'أدخل نطاقًا مثل www.example.com أو ‎*.example.com (بدون http://‎ وبدون مسار).',
    hi: 'www.example.com या *.example.com जैसा डोमेन लिखें (http:// और पाथ के बिना)।',
  },
  tracking_banner_text_missing: {
    en: 'Every banner language needs all its texts.',
    ar: 'تحتاج كل لغة في الشريط إلى جميع نصوصها.',
    hi: 'बैनर की हर भाषा के सभी टेक्स्ट ज़रूरी हैं।',
  },
  link_url_unsafe: {
    en: 'Only http:// and https:// addresses can be used, without a user name or password.',
    ar: 'يمكن استخدام عناوين http://‎ وhttps://‎ فقط، بدون اسم مستخدم أو كلمة مرور.',
    hi: 'सिर्फ़ http:// और https:// पते इस्तेमाल हो सकते हैं, यूज़र नेम या पासवर्ड के बिना।',
  },
  link_other_domain: {
    en: 'This address is not on the brand’s own or allowed domains. Tick “Use this domain anyway” to save it (it is recorded in the audit log).',
    ar: 'هذا العنوان ليس على نطاقات العلامة أو النطاقات المسموح بها. اختر «استخدام هذا النطاق على أي حال» لحفظه (يُسجَّل في سجل التدقيق).',
    hi: 'यह पता ब्रांड के अपने या अनुमत डोमेन पर नहीं है। सहेजने के लिए “फिर भी यह डोमेन इस्तेमाल करें” चुनें (यह ऑडिट लॉग में दर्ज होगा)।',
  },
  utm_value_invalid: {
    en: 'Use lower-case letters, digits, “-”, “_” or “.” (at most 100 characters).',
    ar: 'استخدم أحرفًا لاتينية صغيرة وأرقامًا و«-» و«_» و«.» (100 حرف كحد أقصى).',
    hi: 'छोटे अक्षर, अंक, “-”, “_” या “.” इस्तेमाल करें (ज़्यादा से ज़्यादा 100 अक्षर)।',
  },
  utm_value_not_allowed: {
    en: 'This value is not in the company’s UTM rules.',
    ar: 'هذه القيمة غير موجودة في قواعد UTM للشركة.',
    hi: 'यह मान कंपनी के UTM नियमों में नहीं है।',
  },
  link_bulk_too_many: {
    en: 'Make at most 100 links at a time.',
    ar: 'أنشئ 100 رابط كحد أقصى في كل مرة.',
    hi: 'एक बार में ज़्यादा से ज़्यादा 100 लिंक बनाएँ।',
  },
  link_expired: {
    en: 'This link has ended.',
    ar: 'انتهت صلاحية هذا الرابط.',
    hi: 'यह लिंक समाप्त हो गया है।',
  },
  // M11-04, M11-05: page analytics goals and SEO checks.
  tracking_event_name_invalid: {
    en: 'Use an event name such as newsletter_signup: lower-case letters, digits and “_”, starting with a letter (at most 40).',
    ar: 'استخدم اسم حدث مثل newsletter_signup: أحرف لاتينية صغيرة وأرقام و«_»، ويبدأ بحرف (40 حرفًا كحد أقصى).',
    hi: 'newsletter_signup जैसा इवेंट नाम लिखें: छोटे अक्षर, अंक और “_”, अक्षर से शुरू (ज़्यादा से ज़्यादा 40)।',
  },
  tracking_no_site: {
    en: 'This brand has no site key yet. Make it in Settings › Website tracking first.',
    ar: 'لا يوجد مفتاح موقع لهذه العلامة بعد. أنشئه أولًا من الإعدادات › تتبع الموقع.',
    hi: 'इस ब्रांड की साइट की अभी नहीं है। पहले सेटिंग्स › वेबसाइट ट्रैकिंग में बनाएँ।',
  },
  seo_check_too_often: {
    en: 'The SEO check was run a short while ago. Wait a few minutes before checking again.',
    ar: 'تم تشغيل فحص تحسين محركات البحث قبل قليل. انتظر بضع دقائق قبل الفحص مرة أخرى.',
    hi: 'SEO जाँच अभी कुछ देर पहले चलाई गई थी। दोबारा जाँचने से पहले कुछ मिनट रुकें।',
  },
  seo_nothing_to_check: {
    en: 'There is nothing to check yet: publish a landing page of this brand or add its website in Settings › Website tracking (allowed domains).',
    ar: 'لا يوجد ما يُفحص بعد: انشر صفحة هبوط لهذه العلامة أو أضف موقعها في الإعدادات › تتبع الموقع (النطاقات المسموح بها).',
    hi: 'अभी जाँचने को कुछ नहीं है: इस ब्रांड का कोई लैंडिंग पेज पब्लिश करें या सेटिंग्स › वेबसाइट ट्रैकिंग (अनुमत डोमेन) में उसकी वेबसाइट जोड़ें।',
  },
  seo_page_not_hosted: {
    en: 'AI suggestions can be saved only into this app’s own landing pages.',
    ar: 'يمكن حفظ اقتراحات الذكاء الاصطناعي في صفحات الهبوط الخاصة بهذا التطبيق فقط.',
    hi: 'AI सुझाव सिर्फ़ इसी ऐप के अपने लैंडिंग पेज में सहेजे जा सकते हैं।',
  },
  social_live_not_built: {
    en: "Only the test (mock) networks can be connected for now. Live connections to the real networks are not built yet.",
    ar: "لا يمكن حاليًا ربط سوى الشبكات التجريبية. الربط المباشر بالشبكات الحقيقية لم يُبنَ بعد.",
    hi: "अभी सिर्फ़ टेस्ट (मॉक) नेटवर्क जोड़े जा सकते हैं। असली नेटवर्क से सीधा जुड़ाव अभी नहीं बना है।",
  },
  social_oauth_state_invalid: {
    en: "This connection link has expired or was already used. Start connecting again.",
    ar: "انتهت صلاحية رابط الربط هذا أو استُخدم من قبل. ابدأ الربط من جديد.",
    hi: "यह जोड़ने का लिंक पुराना हो गया है या पहले ही इस्तेमाल हो चुका है। फिर से जोड़ना शुरू करें।",
  },
  social_oauth_denied: {
    en: "Access was not given on the network’s screen, so nothing was connected.",
    ar: "لم تُمنح الصلاحية على شاشة الشبكة، لذلك لم يُربط أي حساب.",
    hi: "नेटवर्क की स्क्रीन पर अनुमति नहीं दी गई, इसलिए कुछ नहीं जुड़ा।",
  },
  social_oauth_code_invalid: {
    en: "The network did not accept the sign-in answer. Start connecting again.",
    ar: "لم تقبل الشبكة رد تسجيل الدخول. ابدأ الربط من جديد.",
    hi: "नेटवर्क ने साइन-इन का जवाब स्वीकार नहीं किया। फिर से जोड़ना शुरू करें।",
  },
  social_account_exists: {
    en: "This account is already connected to this company.",
    ar: "هذا الحساب مربوط بهذه الشركة بالفعل.",
    hi: "यह खाता पहले से इस कंपनी से जुड़ा है।",
  },
  social_reconnect_other_account: {
    en: "You signed in to a different account. Reconnect with the same account, or connect the other one as a new account.",
    ar: "سجّلت الدخول إلى حساب مختلف. أعد الربط بالحساب نفسه، أو اربط الحساب الآخر كحساب جديد.",
    hi: "आपने किसी दूसरे खाते में साइन इन किया। उसी खाते से दोबारा जोड़ें, या दूसरे खाते को नया खाता बनाकर जोड़ें।",
  },
  social_account_disconnected: {
    en: "This account is disconnected.",
    ar: "هذا الحساب غير مربوط.",
    hi: "यह खाता डिस्कनेक्ट है।",
  },
  social_account_needs_reconnect: {
    en: "This account needs to be reconnected before posts can go out on it.",
    ar: "يجب إعادة ربط هذا الحساب قبل نشر المنشورات عليه.",
    hi: "इस खाते पर पोस्ट जाने से पहले इसे दोबारा जोड़ना होगा।",
  },
  social_account_no_access: {
    en: "You may not post to this account. Ask an owner or marketing manager to add you to its posters.",
    ar: "لا يُسمح لك بالنشر على هذا الحساب. اطلب من المالك أو مدير التسويق إضافتك إلى ناشريه.",
    hi: "आप इस खाते पर पोस्ट नहीं कर सकते। मालिक या मार्केटिंग मैनेजर से कहें कि आपको इसके पोस्ट करने वालों में जोड़ें।",
  },
  social_posters_invalid: {
    en: "Choose people of this company who may post and who work on this brand.",
    ar: "اختر أشخاصًا من هذه الشركة يُسمح لهم بالنشر ويعملون على هذه العلامة.",
    hi: "इस कंपनी के ऐसे लोग चुनें जो पोस्ट कर सकते हैं और इस ब्रांड पर काम करते हैं।",
  },
  social_accounts_required: {
    en: "Choose at least one account to post to.",
    ar: "اختر حسابًا واحدًا على الأقل للنشر عليه.",
    hi: "पोस्ट करने के लिए कम से कम एक खाता चुनें।",
  },
  social_accounts_other_brand: {
    en: "Every account must belong to the post’s brand.",
    ar: "يجب أن يتبع كل حساب علامة المنشور.",
    hi: "हर खाता पोस्ट के ब्रांड का होना चाहिए।",
  },
  social_post_partly_published: {
    en: "This post is already live on at least one network, so it cannot be changed or deleted. Cancel what is still waiting, or write a new post.",
    ar: "هذا المنشور منشور فعلًا على شبكة واحدة على الأقل، لذا لا يمكن تعديله أو حذفه. ألغِ ما لا يزال بالانتظار، أو اكتب منشورًا جديدًا.",
    hi: "यह पोस्ट कम से कम एक नेटवर्क पर पहले से लाइव है, इसलिए इसे बदला या हटाया नहीं जा सकता। जो अभी बाक़ी है उसे रद्द करें, या नई पोस्ट लिखें।",
  },
  social_post_not_editable: {
    en: "This post can no longer be changed. Copy it into a new post instead.",
    ar: "لم يعد بالإمكان تعديل هذا المنشور. انسخه إلى منشور جديد بدلًا من ذلك.",
    hi: "इस पोस्ट को अब बदला नहीं जा सकता। इसकी जगह इसे नई पोस्ट में कॉपी करें।",
  },
  social_post_waiting: {
    en: "This post is waiting for approval. Withdraw it from the Inbox first to change it.",
    ar: "هذا المنشور بانتظار الاعتماد. اسحبه من صندوق الوارد أولًا لتعديله.",
    hi: "यह पोस्ट मंज़ूरी के इंतज़ार में है। इसे बदलने के लिए पहले इनबॉक्स से वापस लें।",
  },
  social_post_not_draft: {
    en: "Only a draft can be sent for approval.",
    ar: "لا يمكن إرسال سوى المسودة للاعتماد.",
    hi: "सिर्फ़ ड्राफ़्ट को मंज़ूरी के लिए भेजा जा सकता है।",
  },
  social_post_not_cancellable: {
    en: "Only a scheduled post, or one waiting for approval, can be cancelled.",
    ar: "لا يمكن إلغاء سوى منشور مجدول أو بانتظار الاعتماد.",
    hi: "सिर्फ़ शेड्यूल की गई या मंज़ूरी के इंतज़ार वाली पोस्ट रद्द की जा सकती है।",
  },
  social_post_not_failed: {
    en: "Only a post that failed on a network can be tried again.",
    ar: "لا يمكن إعادة المحاولة إلا لمنشور فشل على إحدى الشبكات.",
    hi: "सिर्फ़ किसी नेटवर्क पर विफल हुई पोस्ट को दोबारा आज़माया जा सकता है।",
  },
  social_post_checks_failed: {
    en: "Some networks’ versions break their rules or the brand rules. Fix them before sending for approval.",
    ar: "بعض نسخ الشبكات تخالف قواعدها أو قواعد العلامة. أصلحها قبل الإرسال للاعتماد.",
    hi: "कुछ नेटवर्क के संस्करण उनके नियम या ब्रांड के नियम तोड़ते हैं। मंज़ूरी के लिए भेजने से पहले उन्हें ठीक करें।",
  },
  social_time_past: {
    en: "Choose a time in the future.",
    ar: "اختر وقتًا في المستقبل.",
    hi: "भविष्य का कोई समय चुनें।",
  },
  social_time_required: {
    en: "Choose when to publish.",
    ar: "اختر وقت النشر.",
    hi: "चुनें कि कब प्रकाशित करना है।",
  },
  social_resubmit_from_record: {
    en: "Change the post in Social media and send it for approval again from there.",
    ar: "عدّل المنشور في وسائل التواصل الاجتماعي وأرسله للاعتماد مجددًا من هناك.",
    hi: "सोशल मीडिया में पोस्ट बदलें और वहीं से उसे फिर मंज़ूरी के लिए भेजें।",
  },
  social_text_required: {
    en: "Write the post’s text, or add a photo or video.",
    ar: "اكتب نص المنشور، أو أضف صورة أو فيديو.",
    hi: "पोस्ट का टेक्स्ट लिखें, या फ़ोटो या वीडियो जोड़ें।",
  },
  social_text_too_long: {
    en: "The text is longer than this network allows.",
    ar: "النص أطول مما تسمح به هذه الشبكة.",
    hi: "टेक्स्ट इस नेटवर्क की सीमा से लंबा है।",
  },
  social_title_required: {
    en: "YouTube needs a video title.",
    ar: "يحتاج يوتيوب إلى عنوان للفيديو.",
    hi: "YouTube को वीडियो का शीर्षक चाहिए।",
  },
  social_title_too_long: {
    en: "The title is longer than this network allows (100 characters on YouTube).",
    ar: "العنوان أطول مما تسمح به هذه الشبكة (100 حرف على يوتيوب).",
    hi: "शीर्षक इस नेटवर्क की सीमा से लंबा है (YouTube पर 100 अक्षर)।",
  },
  social_too_many_hashtags: {
    en: "Too many hashtags for this network.",
    ar: "عدد الوسوم أكثر مما تسمح به هذه الشبكة.",
    hi: "इस नेटवर्क के लिए बहुत ज़्यादा हैशटैग।",
  },
  social_media_required: {
    en: "This network needs a photo or a video.",
    ar: "تحتاج هذه الشبكة إلى صورة أو فيديو.",
    hi: "इस नेटवर्क को फ़ोटो या वीडियो चाहिए।",
  },
  social_video_required: {
    en: "This network needs one video (MP4).",
    ar: "تحتاج هذه الشبكة إلى فيديو واحد (MP4).",
    hi: "इस नेटवर्क को एक वीडियो (MP4) चाहिए।",
  },
  social_too_many_images: {
    en: "Too many photos for this network.",
    ar: "عدد الصور أكثر مما تسمح به هذه الشبكة.",
    hi: "इस नेटवर्क के लिए बहुत ज़्यादा फ़ोटो।",
  },
  social_too_many_videos: {
    en: "Only one video can be posted on this network.",
    ar: "لا يمكن نشر سوى فيديو واحد على هذه الشبكة.",
    hi: "इस नेटवर्क पर सिर्फ़ एक वीडियो पोस्ट हो सकता है।",
  },
  social_media_mixed: {
    en: "Photos and a video cannot be posted together on this network.",
    ar: "لا يمكن نشر صور وفيديو معًا على هذه الشبكة.",
    hi: "इस नेटवर्क पर फ़ोटो और वीडियो साथ में पोस्ट नहीं हो सकते।",
  },
  social_media_type: {
    en: "This file type cannot be posted on this network.",
    ar: "لا يمكن نشر هذا النوع من الملفات على هذه الشبكة.",
    hi: "इस तरह की फ़ाइल इस नेटवर्क पर पोस्ट नहीं हो सकती।",
  },
  social_link_not_clickable: {
    en: "Links in Instagram captions cannot be clicked. Put the link in the bio or a story.",
    ar: "الروابط في تعليقات إنستغرام غير قابلة للنقر. ضع الرابط في النبذة أو في قصة.",
    hi: "Instagram कैप्शन में लिंक क्लिक नहीं होते। लिंक बायो या स्टोरी में डालें।",
  },
  social_content_blocked: {
    en: "The text breaks the brand rules (banned words or claims). See the checks.",
    ar: "النص يخالف قواعد العلامة (كلمات محظورة أو ادعاءات). راجع الفحوص.",
    hi: "टेक्स्ट ब्रांड के नियम तोड़ता है (प्रतिबंधित शब्द या दावे)। जाँच देखें।",
  },
  social_dm_window_closed: {
    en: "More than 24 hours have passed since this person last wrote. The network allows no new direct message now; answer when they write again.",
    ar: "مرّت أكثر من 24 ساعة منذ آخر رسالة من هذا الشخص. لا تسمح الشبكة الآن برسالة مباشرة جديدة؛ أجب عندما يكتب مرة أخرى.",
    hi: "इस व्यक्ति के आख़िरी संदेश को 24 घंटे से ज़्यादा हो गए हैं। नेटवर्क अभी नया डायरेक्ट मैसेज नहीं भेजने देता; जब वे फिर लिखें तब जवाब दें।",
  },
  social_lead_exists: {
    en: "A lead was already made from this item.",
    ar: "تم إنشاء عميل محتمل من هذا العنصر من قبل.",
    hi: "इस आइटम से लीड पहले ही बन चुकी है।",
  },
  social_mock_only: {
    en: "This works only with a test (mock) account on this computer.",
    ar: "يعمل هذا فقط مع حساب تجريبي على هذا الجهاز.",
    hi: "यह केवल इस कंप्यूटर के टेस्ट (मॉक) खाते के साथ काम करता है।",
  },
  social_keyword_limit: {
    en: "A brand can listen for at most 10 keywords. Remove one first.",
    ar: "يمكن للعلامة متابعة 10 كلمات مفتاحية كحد أقصى. احذف واحدة أولاً.",
    hi: "एक ब्रांड अधिकतम 10 कीवर्ड सुन सकता है। पहले एक हटाएँ।",
  },
  social_keyword_exists: {
    en: "This brand already listens for this keyword.",
    ar: "هذه العلامة تتابع هذه الكلمة المفتاحية بالفعل.",
    hi: "यह ब्रांड इस कीवर्ड को पहले से सुन रहा है।",
  },
  social_keyword_invalid: {
    en: "A keyword has 2 to 60 characters, with at least one letter or digit.",
    ar: "تتكون الكلمة المفتاحية من 2 إلى 60 حرفًا، وفيها حرف أو رقم واحد على الأقل.",
    hi: "कीवर्ड में 2 से 60 अक्षर हों, जिनमें कम से कम एक अक्षर या अंक हो।",
  },
  // M13-01, M13-02: ad accounts, synced spend, ad audiences
  spend_entry_synced: {
    en: "This spend was synced from an ad platform. It changes only with the next sync; map the ad campaign in Ads to move it.",
    ar: "تمت مزامنة هذا الإنفاق من منصة إعلانات. لا يتغير إلا مع المزامنة التالية؛ اربط الحملة الإعلانية في الإعلانات لنقله.",
    hi: "यह ख़र्च विज्ञापन प्लैटफ़ॉर्म से सिंक हुआ है। यह सिर्फ़ अगले सिंक से बदलता है; इसे दूसरी जगह ले जाने के लिए विज्ञापन में विज्ञापन कैंपेन को मैप करें।",
  },
  ads_live_not_built: {
    en: "Only the test (mock) ad platforms can be connected for now. Live connections to Google Ads, Meta and LinkedIn are not built yet.",
    ar: "لا يمكن حاليًا ربط سوى منصات الإعلانات التجريبية. الربط المباشر بإعلانات Google وMeta وLinkedIn لم يُبنَ بعد.",
    hi: "अभी सिर्फ़ टेस्ट (मॉक) विज्ञापन प्लैटफ़ॉर्म जोड़े जा सकते हैं। Google Ads, Meta और LinkedIn से सीधा जुड़ाव अभी नहीं बना है।",
  },
  ads_account_disconnected: {
    en: "This ad account is disconnected. Connect it again from Ads › Accounts.",
    ar: "حساب الإعلانات هذا غير مربوط. اربطه مرة أخرى من الإعلانات › الحسابات.",
    hi: "यह विज्ञापन खाता हटा दिया गया है। विज्ञापन › खाते से इसे फिर से जोड़ें।",
  },
  ads_account_not_connected: {
    en: "This ad account needs to be reconnected before it can be used.",
    ar: "يجب إعادة ربط حساب الإعلانات هذا قبل استخدامه.",
    hi: "इस विज्ञापन खाते को इस्तेमाल करने से पहले दोबारा जोड़ना होगा।",
  },
  ads_oauth_state_invalid: {
    en: "This connection has expired or was already used. Start again with Connect.",
    ar: "انتهت صلاحية هذا الربط أو استُخدم من قبل. ابدأ من جديد باختيار «ربط».",
    hi: "यह जुड़ाव पुराना हो गया है या पहले ही इस्तेमाल हो चुका है। जोड़ें से फिर शुरू करें।",
  },
  ads_oauth_denied: {
    en: "The ad platform did not give access, so nothing was connected.",
    ar: "لم تمنح منصة الإعلانات الإذن، لذلك لم يُربط شيء.",
    hi: "विज्ञापन प्लैटफ़ॉर्म ने पहुँच नहीं दी, इसलिए कुछ नहीं जोड़ा गया।",
  },
  ads_oauth_code_invalid: {
    en: "The ad platform's answer could not be checked. Start again with Connect.",
    ar: "تعذّر التحقق من رد منصة الإعلانات. ابدأ من جديد باختيار «ربط».",
    hi: "विज्ञापन प्लैटफ़ॉर्म का जवाब जाँचा नहीं जा सका। जोड़ें से फिर शुरू करें।",
  },
  ads_grant_expired: {
    en: "The list of ad accounts to choose from has expired. Start again with Connect.",
    ar: "انتهت صلاحية قائمة حسابات الإعلانات المتاحة للاختيار. ابدأ من جديد باختيار «ربط».",
    hi: "चुनने के लिए विज्ञापन खातों की सूची पुरानी हो गई है। जोड़ें से फिर शुरू करें।",
  },
  ads_pick_one: {
    en: "Choose at least one ad account (at most 20).",
    ar: "اختر حساب إعلانات واحدًا على الأقل (20 كحد أقصى).",
    hi: "कम से कम एक विज्ञापन खाता चुनें (ज़्यादा से ज़्यादा 20)।",
  },
  ads_account_exists: {
    en: "This ad account is already connected.",
    ar: "حساب الإعلانات هذا مربوط بالفعل.",
    hi: "यह विज्ञापन खाता पहले से जुड़ा है।",
  },
  ads_reconnect_other_account: {
    en: "The login you used cannot reach this ad account. Reconnect with a login that manages it.",
    ar: "لا يصل تسجيل الدخول الذي استخدمته إلى حساب الإعلانات هذا. أعد الربط بتسجيل دخول يديره.",
    hi: "आपने जिस लॉगिन का इस्तेमाल किया वह इस विज्ञापन खाते तक नहीं पहुँचता। इसे संभालने वाले लॉगिन से दोबारा जोड़ें।",
  },
  ads_campaign_other_brand: {
    en: "Choose a campaign of the same brand as the ad account.",
    ar: "اختر حملة من العلامة التجارية نفسها لحساب الإعلانات.",
    hi: "विज्ञापन खाते के ही ब्रांड का कैंपेन चुनें।",
  },
  ads_audience_agency: {
    en: "Agency users cannot send contacts to ad platforms.",
    ar: "لا يمكن لمستخدمي الوكالة إرسال جهات الاتصال إلى منصات الإعلانات.",
    hi: "एजेंसी उपयोगकर्ता संपर्कों को विज्ञापन प्लैटफ़ॉर्म पर नहीं भेज सकते।",
  },
  ads_segment_other_brand: {
    en: "Choose an active list or segment of the ad account's brand (or one for every brand).",
    ar: "اختر قائمة أو شريحة نشطة لعلامة حساب الإعلانات (أو واحدة لكل العلامات).",
    hi: "विज्ञापन खाते के ब्रांड की (या सभी ब्रांड की) कोई सक्रिय सूची या सेगमेंट चुनें।",
  },
  ads_terms_not_accepted: {
    en: "The ad platform has not accepted customer lists for this account yet: accept its customer list terms on the platform, then try again.",
    ar: "لم تقبل منصة الإعلانات قوائم العملاء لهذا الحساب بعد: وافق على شروط قوائم العملاء على المنصة ثم حاول مرة أخرى.",
    hi: "विज्ञापन प्लैटफ़ॉर्म ने इस खाते के लिए अभी ग्राहक सूचियाँ स्वीकार नहीं की हैं: प्लैटफ़ॉर्म पर ग्राहक सूची की शर्तें स्वीकार करें, फिर दोबारा कोशिश करें।",
  },
  ads_lookalike_too_small: {
    en: "The audience is too small for a look-alike. Add more people with consent first.",
    ar: "الجمهور صغير جدًا لإنشاء جمهور مشابه. أضف أولًا مزيدًا من الأشخاص الموافقين.",
    hi: "लुक-अलाइक के लिए ऑडियंस बहुत छोटी है। पहले सहमति वाले और लोग जोड़ें।",
  },
  ads_lookalike_not_supported: {
    en: "This ad platform does not offer this kind of look-alike.",
    ar: "لا تقدّم منصة الإعلانات هذه هذا النوع من الجماهير المشابهة.",
    hi: "यह विज्ञापन प्लैटफ़ॉर्म इस तरह की लुक-अलाइक ऑडियंस नहीं देता।",
  },
  ads_platform_failed: {
    en: "The ad platform did not answer. Please try again later.",
    ar: "لم تستجب منصة الإعلانات. يرجى المحاولة لاحقًا.",
    hi: "विज्ञापन प्लैटफ़ॉर्म ने जवाब नहीं दिया। कृपया बाद में दोबारा कोशिश करें।",
  },
  ads_audience_removed: {
    en: "This audience was removed.",
    ar: "تمت إزالة هذا الجمهور.",
    hi: "यह ऑडियंस हटा दी गई है।",
  },
  ads_audience_lookalike: {
    en: "A look-alike is made by the platform; it cannot be refreshed or copied.",
    ar: "الجمهور المشابه تنشئه المنصة؛ لا يمكن تحديثه أو نسخه.",
    hi: "लुक-अलाइक प्लैटफ़ॉर्म बनाता है; इसे रीफ़्रेश या कॉपी नहीं किया जा सकता।",
  },
  ads_conversions_off: {
    en: "Offline conversions are turned off for this ad account. Turn them on first.",
    ar: "التحويلات غير المتصلة متوقفة لحساب الإعلانات هذا. شغّلها أولًا.",
    hi: "इस विज्ञापन खाते के लिए ऑफ़लाइन कन्वर्ज़न बंद हैं। पहले इन्हें चालू करें।",
  },
  ads_conversion_not_failed: {
    en: "Only a failed conversion can be tried again.",
    ar: "لا يمكن إعادة المحاولة إلا لتحويل فاشل.",
    hi: "सिर्फ़ विफल कन्वर्ज़न को दोबारा भेजा जा सकता है।",
  },
  ads_pacing_act_off: {
    en: "Ads pacing is set to suggest only: the Ads agent may not change budgets. An Owner or Marketing manager can switch it to act.",
    ar: "وتيرة الإعلانات مضبوطة على الاقتراح فقط: لا يجوز لوكيل الإعلانات تغيير الميزانيات. يمكن للمالك أو مدير التسويق تحويلها إلى التنفيذ.",
    hi: "विज्ञापन पेसिंग सिर्फ़ सुझाव पर है: विज्ञापन एजेंट बजट नहीं बदल सकता। मालिक या मार्केटिंग मैनेजर इसे 'काम करें' पर कर सकते हैं।",
  },
  ads_pacing_daily_limit: {
    en: "The Ads agent has made as many budget changes today as the pacing settings allow.",
    ar: "أجرى وكيل الإعلانات اليوم أقصى عدد من تغييرات الميزانية تسمح به إعدادات الوتيرة.",
    hi: "विज्ञापन एजेंट आज पेसिंग सेटिंग में तय सीमा जितने बजट बदलाव कर चुका है।",
  },
  ads_pacing_cap: {
    en: "This daily budget could spend more than is left of the campaign budget or its budget line before they end. It was not set.",
    ar: "قد تنفق هذه الميزانية اليومية أكثر مما تبقى من ميزانية الحملة أو بند الميزانية قبل انتهائهما. لم يتم ضبطها.",
    hi: "यह दैनिक बजट कैंपेन बजट या उसकी बजट लाइन के ख़त्म होने से पहले बची रक़म से ज़्यादा ख़र्च कर सकता है। इसे सेट नहीं किया गया।",
  },
  ads_pacing_no_cap: {
    en: "This ad campaign has no spend cap (map it to a WHIN campaign with a budget or a budget line), so its budget can only be lowered.",
    ar: "لا يوجد حد إنفاق لهذه الحملة الإعلانية (اربطها بحملة WHIN لها ميزانية أو بند ميزانية)، لذا يمكن خفض ميزانيتها فقط.",
    hi: "इस विज्ञापन कैंपेन की ख़र्च सीमा नहीं है (इसे बजट या बजट लाइन वाले WHIN कैंपेन से मैप करें), इसलिए इसका बजट सिर्फ़ घटाया जा सकता है।",
  },
  ads_pacing_no_end: {
    en: "The campaign or its budget line has no end date, so its daily budget can only be lowered.",
    ar: "لا يوجد تاريخ انتهاء للحملة أو لبند ميزانيتها، لذا يمكن خفض ميزانيتها اليومية فقط.",
    hi: "कैंपेन या उसकी बजट लाइन की कोई अंतिम तारीख़ नहीं है, इसलिए इसका दैनिक बजट सिर्फ़ घटाया जा सकता है।",
  },
  ads_pacing_ended: {
    en: "The campaign or its budget line has ended, so its daily budget can only be lowered.",
    ar: "انتهت الحملة أو بند ميزانيتها، لذا يمكن خفض ميزانيتها اليومية فقط.",
    hi: "कैंपेन या उसकी बजट लाइन ख़त्म हो चुकी है, इसलिए इसका दैनिक बजट सिर्फ़ घटाया जा सकता है।",
  },
  ads_pacing_change_too_big: {
    en: "This raise is larger than the pacing settings allow for one change.",
    ar: "هذه الزيادة أكبر مما تسمح به إعدادات الوتيرة لتغيير واحد.",
    hi: "यह बढ़ोतरी एक बदलाव के लिए पेसिंग सेटिंग की सीमा से ज़्यादा है।",
  },
  ads_pacing_change_invalid: {
    en: "The ad campaign or the amount is not valid.",
    ar: "الحملة الإعلانية أو المبلغ غير صالح.",
    hi: "विज्ञापन कैंपेन या रक़म सही नहीं है।",
  },
  ads_pacing_currency: {
    en: "This ad account is in another currency than the company's, so its budget is not paced.",
    ar: "حساب الإعلانات هذا بعملة غير عملة الشركة، لذا لا تُضبط وتيرة ميزانيته.",
    hi: "यह विज्ञापन खाता कंपनी की मुद्रा से अलग मुद्रा में है, इसलिए इसके बजट की पेसिंग नहीं होती।",
  },
  ads_pacing_no_budget: {
    en: "The platform has not told us this campaign's daily budget yet. Sync the account first.",
    ar: "لم تخبرنا المنصة بعد بالميزانية اليومية لهذه الحملة. زامن الحساب أولًا.",
    hi: "प्लैटफ़ॉर्म ने अभी इस कैंपेन का दैनिक बजट नहीं बताया है। पहले खाता सिंक करें।",
  },
  ads_pacing_no_change: {
    en: "The daily budget is already this amount.",
    ar: "الميزانية اليومية بهذا المبلغ بالفعل.",
    hi: "दैनिक बजट पहले से यही है।",
  },
  ads_pacing_not_suggested: {
    en: "This suggestion was already applied, dismissed or replaced by a newer check.",
    ar: "تم تطبيق هذا الاقتراح أو تجاهله أو استبداله بفحص أحدث.",
    hi: "यह सुझाव पहले ही लागू, ख़ारिज या नई जाँच से बदल दिया गया है।",
  },
  ads_pacing_undo_not_applied: {
    en: "Only an applied change can be undone.",
    ar: "لا يمكن التراجع إلا عن تغيير مطبق.",
    hi: "सिर्फ़ लागू हुए बदलाव को वापस लिया जा सकता है।",
  },
  ads_pacing_undo_outdated: {
    en: "The budget changed again since. Undo the latest change first.",
    ar: "تغيرت الميزانية مرة أخرى منذ ذلك الحين. تراجع عن آخر تغيير أولًا.",
    hi: "उसके बाद बजट फिर बदला है। पहले सबसे नया बदलाव वापस लें।",
  },
  // M14-01, M14-03: events, registration and check-in.
  event_unknown: {
    en: 'This event does not exist or is not open to the public.',
    ar: 'هذه الفعالية غير موجودة أو غير متاحة للعامة.',
    hi: 'यह इवेंट मौजूद नहीं है या सबके लिए खुला नहीं है।',
  },
  event_registration_closed: {
    en: 'Registration for this event is closed.',
    ar: 'التسجيل في هذه الفعالية مغلق.',
    hi: 'इस इवेंट के लिए रजिस्ट्रेशन बंद हो गया है।',
  },
  event_registration_not_open: {
    en: 'Registration for this event has not opened yet.',
    ar: 'لم يُفتح التسجيل في هذه الفعالية بعد.',
    hi: 'इस इवेंट के लिए रजिस्ट्रेशन अभी खुला नहीं है।',
  },
  event_full: {
    en: 'This event is full.',
    ar: 'هذه الفعالية مكتملة.',
    hi: 'यह इवेंट भर गया है।',
  },
  event_cancelled: {
    en: 'This event is cancelled.',
    ar: 'تم إلغاء هذه الفعالية.',
    hi: 'यह इवेंट रद्द हो गया है।',
  },
  event_not_editable: {
    en: 'A cancelled event cannot be changed.',
    ar: 'لا يمكن تغيير فعالية ملغاة.',
    hi: 'रद्द इवेंट को बदला नहीं जा सकता।',
  },
  event_not_draft: {
    en: 'This event is already published.',
    ar: 'هذه الفعالية منشورة بالفعل.',
    hi: 'यह इवेंट पहले से प्रकाशित है।',
  },
  event_not_published: {
    en: 'This event is not published.',
    ar: 'هذه الفعالية غير منشورة.',
    hi: 'यह इवेंट प्रकाशित नहीं है।',
  },
  event_type_locked: {
    en: 'A published event keeps its type (registrants chose how to join).',
    ar: 'تحتفظ الفعالية المنشورة بنوعها (اختار المسجلون طريقة الحضور).',
    hi: 'प्रकाशित इवेंट का प्रकार नहीं बदलता (रजिस्टर करने वालों ने जुड़ने का तरीका चुना है)।',
  },
  event_ends_before_start: {
    en: 'The end must be after the start.',
    ar: 'يجب أن يكون الانتهاء بعد البداية.',
    hi: 'समाप्ति शुरुआत के बाद होनी चाहिए।',
  },
  event_join_url_invalid: {
    en: 'Enter a join link that starts with https://.',
    ar: 'أدخل رابط انضمام يبدأ بـ https://.',
    hi: 'https:// से शुरू होने वाला जुड़ने का लिंक डालें।',
  },
  event_join_url_required: {
    en: 'Online and hybrid events need a join link.',
    ar: 'تحتاج الفعاليات عبر الإنترنت والمختلطة إلى رابط انضمام.',
    hi: 'ऑनलाइन और हाइब्रिड इवेंट के लिए जुड़ने का लिंक ज़रूरी है।',
  },
  event_venue_required: {
    en: 'In-person and hybrid events need the venue address.',
    ar: 'تحتاج الفعاليات الحضورية والمختلطة إلى عنوان المكان.',
    hi: 'व्यक्तिगत और हाइब्रिड इवेंट के लिए जगह का पता ज़रूरी है।',
  },
  event_capacity_invalid: {
    en: 'Capacity is a whole number from 1 to 100,000, or empty for no limit.',
    ar: 'السعة رقم صحيح من 1 إلى 100,000، أو فارغة بلا حد.',
    hi: 'क्षमता 1 से 1,00,000 तक की पूरी संख्या है, या बिना सीमा के लिए ख़ाली छोड़ें।',
  },
  event_window_invalid: {
    en: 'Registration must close after it opens and no later than the event ends.',
    ar: 'يجب أن يُغلق التسجيل بعد فتحه وألا يتجاوز نهاية الفعالية.',
    hi: 'रजिस्ट्रेशन खुलने के बाद और इवेंट ख़त्म होने से पहले बंद होना चाहिए।',
  },
  event_campaign_unknown: {
    en: 'Choose a campaign of this brand (or one for every brand).',
    ar: 'اختر حملة لهذه العلامة التجارية (أو حملة لكل العلامات).',
    hi: 'इस ब्रांड का कैंपेन चुनें (या सभी ब्रांड वाला)।',
  },
  event_ticket_invalid: {
    en: 'This registration link is not valid.',
    ar: 'رابط التسجيل هذا غير صالح.',
    hi: 'यह रजिस्ट्रेशन लिंक मान्य नहीं है।',
  },
  event_cannot_cancel: {
    en: 'This registration can no longer be cancelled.',
    ar: 'لم يعد من الممكن إلغاء هذا التسجيل.',
    hi: 'यह रजिस्ट्रेशन अब रद्द नहीं किया जा सकता।',
  },
  event_confirm_invalid: {
    en: 'This confirmation link is not valid or has expired.',
    ar: 'رابط التأكيد هذا غير صالح أو منتهي الصلاحية.',
    hi: 'यह पुष्टि लिंक मान्य नहीं है या इसकी अवधि ख़त्म हो गई है।',
  },
  event_registration_cancelled: {
    en: 'This registration is already cancelled.',
    ar: 'هذا التسجيل ملغى بالفعل.',
    hi: 'यह रजिस्ट्रेशन पहले से रद्द है।',
  },
  event_not_staff: {
    en: 'You are not on the check-in staff of this event.',
    ar: 'لست ضمن فريق تسجيل الحضور لهذه الفعالية.',
    hi: 'आप इस इवेंट की चेक-इन टीम में नहीं हैं।',
  },
  event_staff_invalid: {
    en: 'Check-in staff must be members who work on this brand.',
    ar: 'يجب أن يكون فريق تسجيل الحضور من الأعضاء العاملين على هذه العلامة.',
    hi: 'चेक-इन टीम में इस ब्रांड पर काम करने वाले सदस्य ही हो सकते हैं।',
  },
  event_walk_in_full: {
    en: 'The event is full. A manager can let this guest in above capacity.',
    ar: 'الفعالية مكتملة. يمكن لمدير السماح بدخول هذا الضيف فوق السعة.',
    hi: 'इवेंट भर गया है। मैनेजर इस मेहमान को क्षमता से ऊपर अंदर आने दे सकता है।',
  },
  event_overbook_not_allowed: {
    en: 'Only a marketing manager or owner can let guests in above capacity.',
    ar: 'لا يسمح بالدخول فوق السعة إلا لمدير التسويق أو المالك.',
    hi: 'क्षमता से ऊपर मेहमानों को सिर्फ़ मार्केटिंग मैनेजर या मालिक अंदर आने दे सकते हैं।',
  },
  event_walk_in_contact_required: {
    en: 'Enter an email or a mobile number.',
    ar: 'أدخل بريدًا إلكترونيًا أو رقم جوال.',
    hi: 'ईमेल या मोबाइल नंबर डालें।',
  },
  event_walk_in_registered: {
    en: 'This email is already registered: scan their ticket or find them in the list.',
    ar: 'هذا البريد مسجل بالفعل: امسح تذكرته أو ابحث عنه في القائمة.',
    hi: 'यह ईमेल पहले से रजिस्टर है: उनका टिकट स्कैन करें या सूची में ढूँढें।',
  },
  event_walk_in_erased: {
    en: 'This person asked for their data to be erased; they cannot be registered.',
    ar: 'طلب هذا الشخص محو بياناته؛ لا يمكن تسجيله.',
    hi: 'इस व्यक्ति ने अपना डेटा मिटाने को कहा था; उन्हें रजिस्टर नहीं किया जा सकता।',
  },
  event_sync_too_large: {
    en: 'Too many check-ins in one go: send at most 500.',
    ar: 'عدد كبير جدًا من تسجيلات الحضور دفعة واحدة: أرسل 500 على الأكثر.',
    hi: 'एक बार में बहुत ज़्यादा चेक-इन: ज़्यादा से ज़्यादा 500 भेजें।',
  },
  event_no_email: {
    en: 'This registration has no email address.',
    ar: 'لا يحتوي هذا التسجيل على بريد إلكتروني.',
    hi: 'इस रजिस्ट्रेशन में ईमेल पता नहीं है।',
  },
  event_email_failed: {
    en: 'The email could not be sent.',
    ar: 'تعذّر إرسال الرسالة.',
    hi: 'ईमेल नहीं भेजा जा सका।',
  },
  contact_not_visible: {
    en: 'This person belongs to a brand you do not work on.',
    ar: 'ينتمي هذا الشخص إلى علامة تجارية لا تعمل عليها.',
    hi: 'यह व्यक्ति ऐसे ब्रांड का है जिस पर आप काम नहीं करते।',
  },
  event_ticket_price_invalid: {
    en: 'Enter a price above zero for a paid ticket (in the company\'s currency).',
    ar: 'أدخل سعرًا أكبر من صفر للتذكرة المدفوعة (بعملة الشركة).',
    hi: 'सशुल्क टिकट के लिए शून्य से ज़्यादा कीमत डालें (कंपनी की मुद्रा में)।',
  },
  event_promo_code_invalid: {
    en: 'Use 3 to 30 letters, digits, - or _ for the code.',
    ar: 'استخدم من 3 إلى 30 حرفًا أو رقمًا أو - أو _ للرمز.',
    hi: 'कोड में 3 से 30 अक्षर, अंक, - या _ इस्तेमाल करें।',
  },
  event_promo_value_invalid: {
    en: 'Enter a discount: a percentage from 1 to 100, or an amount above zero.',
    ar: 'أدخل خصمًا: نسبة من 1 إلى 100، أو مبلغًا أكبر من صفر.',
    hi: 'छूट डालें: 1 से 100 प्रतिशत, या शून्य से ज़्यादा रकम।',
  },
  event_promo_not_valid: {
    en: 'This promo code is not valid.',
    ar: 'رمز الخصم هذا غير صالح.',
    hi: 'यह प्रोमो कोड मान्य नहीं है।',
  },
  event_promo_used_up: {
    en: 'This promo code has been used up.',
    ar: 'تم استنفاد رمز الخصم هذا.',
    hi: 'यह प्रोमो कोड पूरा इस्तेमाल हो चुका है।',
  },
  event_promo_not_for_ticket: {
    en: 'This promo code does not apply to the ticket you chose.',
    ar: 'رمز الخصم هذا لا ينطبق على التذكرة التي اخترتها.',
    hi: 'यह प्रोमो कोड आपके चुने टिकट पर लागू नहीं होता।',
  },
  event_promo_code_taken: {
    en: 'This event already has a promo code with this name.',
    ar: 'لدى هذه الفعالية رمز خصم بهذا الاسم بالفعل.',
    hi: 'इस इवेंट में इस नाम का प्रोमो कोड पहले से है।',
  },
  event_promo_codes_too_many: {
    en: 'An event can have at most 50 promo codes.',
    ar: 'يمكن أن تحتوي الفعالية على 50 رمز خصم كحد أقصى.',
    hi: 'एक इवेंट में ज़्यादा से ज़्यादा 50 प्रोमो कोड हो सकते हैं।',
  },
  event_ticket_types_too_many: {
    en: 'An event can have at most 10 ticket types.',
    ar: 'يمكن أن تحتوي الفعالية على 10 أنواع تذاكر كحد أقصى.',
    hi: 'एक इवेंट में ज़्यादा से ज़्यादा 10 तरह के टिकट हो सकते हैं।',
  },
  event_ticket_capacity_over: {
    en: 'A ticket type cannot have more places than the event.',
    ar: 'لا يمكن أن يحتوي نوع التذكرة على أماكن أكثر من الفعالية.',
    hi: 'किसी टिकट में इवेंट से ज़्यादा जगहें नहीं हो सकतीं।',
  },
  event_ticket_price_locked: {
    en: 'Tickets of this type were already sold: its price and kind cannot change. Add a new type instead.',
    ar: 'بيعت تذاكر من هذا النوع بالفعل: لا يمكن تغيير سعره ونوعه. أضف نوعًا جديدًا بدلًا من ذلك.',
    hi: 'इस टिकट की बिक्री हो चुकी है: इसकी कीमत और प्रकार नहीं बदल सकते। इसकी जगह नया टिकट जोड़ें।',
  },
  event_ticket_unavailable: {
    en: 'This ticket is not on sale now.',
    ar: 'هذه التذكرة غير معروضة للبيع الآن.',
    hi: 'यह टिकट अभी बिक्री पर नहीं है।',
  },
  event_ticket_sold_out: {
    en: 'This ticket is sold out. Choose another one.',
    ar: 'نفدت هذه التذكرة. اختر تذكرة أخرى.',
    hi: 'यह टिकट बिक चुका है। कोई दूसरा चुनें।',
  },
  event_payment_not_due: {
    en: 'There is nothing to pay for this registration.',
    ar: 'لا يوجد ما يجب دفعه لهذا التسجيل.',
    hi: 'इस रजिस्ट्रेशन के लिए कुछ भुगतान नहीं करना है।',
  },
  event_hold_expired: {
    en: 'The time to pay ran out and the place was released. Register again if places are left.',
    ar: 'انتهى وقت الدفع وتم تحرير المكان. سجّل مرة أخرى إن بقيت أماكن.',
    hi: 'भुगतान का समय ख़त्म हो गया और जगह छोड़ दी गई। जगह बची हो तो फिर से रजिस्टर करें।',
  },
  payments_mock_not_in_production: {
    en: 'The test payment gateway works only on a test system. Connect a real payment provider.',
    ar: 'تعمل بوابة الدفع التجريبية على نظام الاختبار فقط. اربط مزود دفع حقيقيًا.',
    hi: 'टेस्ट पेमेंट गेटवे सिर्फ़ टेस्ट सिस्टम पर चलता है। असली पेमेंट प्रोवाइडर जोड़ें।',
  },
  payments_provider_unavailable: {
    en: 'The payment provider could not be reached. Try again in a minute.',
    ar: 'تعذّر الوصول إلى مزود الدفع. حاول مرة أخرى بعد دقيقة.',
    hi: 'पेमेंट प्रोवाइडर से संपर्क नहीं हो सका। एक मिनट बाद फिर कोशिश करें।',
  },
  payments_checkout_unknown: {
    en: 'This payment page is not valid.',
    ar: 'صفحة الدفع هذه غير صالحة.',
    hi: 'यह भुगतान पेज मान्य नहीं है।',
  },
  payments_checkout_done: {
    en: 'This payment was already completed.',
    ar: 'اكتملت هذه الدفعة بالفعل.',
    hi: 'यह भुगतान पहले ही पूरा हो चुका है।',
  },
  payments_receipt_unknown: {
    en: 'There is no receipt for this registration.',
    ar: 'لا يوجد إيصال لهذا التسجيل.',
    hi: 'इस रजिस्ट्रेशन की कोई रसीद नहीं है।',
  },
  payments_refund_failed: {
    en: 'The refund could not be made. Nothing was changed; try again.',
    ar: 'تعذّر إجراء الاسترداد. لم يتغير شيء؛ حاول مرة أخرى.',
    hi: 'रिफ़ंड नहीं हो सका। कुछ नहीं बदला; फिर कोशिश करें।',
  },
  event_order_not_refundable: {
    en: 'This order has nothing left to refund.',
    ar: 'لا يوجد في هذا الطلب ما يمكن استرداده.',
    hi: 'इस ऑर्डर में रिफ़ंड के लिए कुछ नहीं बचा।',
  },
  event_refund_amount_invalid: {
    en: 'Enter an amount above zero and not more than what is left to refund.',
    ar: 'أدخل مبلغًا أكبر من صفر ولا يزيد على المتبقي للاسترداد.',
    hi: 'शून्य से ज़्यादा और बची रकम से कम या बराबर रकम डालें।',
  },
  event_paid_use_refund: {
    en: 'This ticket was paid for. Refund it instead (the refund cancels the ticket).',
    ar: 'تم دفع ثمن هذه التذكرة. استردّ المبلغ بدلًا من ذلك (الاسترداد يلغي التذكرة).',
    hi: 'इस टिकट का भुगतान हुआ है। इसकी जगह रिफ़ंड करें (रिफ़ंड से टिकट रद्द हो जाता है)।',
  },
  event_link_invalid: {
    en: 'Enter a full https:// link.',
    ar: 'أدخل رابط https:// كاملًا.',
    hi: 'पूरा https:// लिंक डालें।',
  },
  event_recording_online_only: {
    en: 'A recording link is for online and hybrid events.',
    ar: 'رابط التسجيل مخصص للفعاليات عبر الإنترنت والهجينة.',
    hi: 'रिकॉर्डिंग लिंक ऑनलाइन और हाइब्रिड इवेंट के लिए है।',
  },
  event_attendance_not_yet: {
    en: 'Attendance can be marked once the event has started.',
    ar: 'يمكن تسجيل الحضور بعد بدء الفعالية.',
    hi: 'इवेंट शुरू होने के बाद ही हाज़िरी लगाई जा सकती है।',
  },
  event_attendance_not_confirmed: {
    en: 'Only confirmed registrations can be marked as attended.',
    ar: 'يمكن تسجيل حضور التسجيلات المؤكدة فقط.',
    hi: 'सिर्फ़ पक्के रजिस्ट्रेशन की हाज़िरी लगाई जा सकती है।',
  },
  event_attendance_scanned: {
    en: 'This person was checked in by QR code; that cannot be undone here.',
    ar: 'تم تسجيل حضور هذا الشخص برمز QR؛ لا يمكن التراجع عن ذلك هنا.',
    hi: 'इस व्यक्ति का चेक-इन QR कोड से हुआ है; इसे यहाँ बदला नहीं जा सकता।',
  },
  event_followup_done: {
    en: 'This event was already followed up.',
    ar: 'تمت متابعة هذه الفعالية بالفعل.',
    hi: 'इस इवेंट का फ़ॉलो-अप पहले ही हो चुका है।',
  },
  event_not_ended: {
    en: 'The event has not ended yet.',
    ar: 'لم تنتهِ الفعالية بعد.',
    hi: 'इवेंट अभी ख़त्म नहीं हुआ है।',
  },
  event_no_contact: {
    en: 'This registration has no contact, so marketing emails cannot be sent.',
    ar: 'لا يرتبط هذا التسجيل بجهة اتصال، لذا لا يمكن إرسال رسائل تسويقية.',
    hi: 'इस रजिस्ट्रेशन से कोई कॉन्टैक्ट जुड़ा नहीं है, इसलिए मार्केटिंग ईमेल नहीं भेजे जा सकते।',
  },
  // M15-01, M15-02, M15-03: loyalty programme, rewards and referrals.
  loyalty_no_programme: {
    en: 'There is no loyalty programme yet. Set it up first.',
    ar: 'لا يوجد برنامج ولاء بعد. أنشئه أولًا.',
    hi: 'अभी कोई लॉयल्टी प्रोग्राम नहीं है। पहले उसे सेट करें।',
  },
  loyalty_finance_not_connected: {
    en: 'WHIN-Finance is not connected. Connect it in Settings → Integrations before taking points from its invoices.',
    ar: 'WHIN-Finance غير متصل. اربطه من الإعدادات ← التكاملات قبل احتساب النقاط من فواتيره.',
    hi: 'WHIN-Finance जुड़ा नहीं है। उसके इनवॉइस से पॉइंट लेने से पहले सेटिंग्स → इंटीग्रेशन में उसे जोड़ें।',
  },
  loyalty_not_enough_points: {
    en: 'The member does not have enough points for this reward.',
    ar: 'لا يملك العضو نقاطًا كافية لهذه المكافأة.',
    hi: 'इस इनाम के लिए सदस्य के पास पर्याप्त पॉइंट नहीं हैं।',
  },
  loyalty_reward_unavailable: {
    en: 'This reward is not available now (archived, out of stock, outside its dates or above the member’s tier).',
    ar: 'هذه المكافأة غير متاحة الآن (مؤرشفة أو نفدت أو خارج تواريخها أو أعلى من فئة العضو).',
    hi: 'यह इनाम अभी उपलब्ध नहीं है (संग्रहित, स्टॉक ख़त्म, तारीख़ों से बाहर या सदस्य के टियर से ऊपर)।',
  },
  loyalty_reward_needs_fixed_value: {
    en: 'While WHIN-Finance is linked a reward becomes a credit note, so it needs a fixed amount, not a percentage.',
    ar: 'أثناء الربط مع WHIN-Finance تصبح المكافأة إشعارًا دائنًا، لذا تحتاج إلى مبلغ ثابت وليس نسبة مئوية.',
    hi: 'WHIN-Finance जुड़ा होने पर इनाम क्रेडिट नोट बनता है, इसलिए उसे प्रतिशत नहीं, तय रकम चाहिए।',
  },
  loyalty_no_email: {
    en: 'The member has no email address.',
    ar: 'لا يوجد عنوان بريد إلكتروني للعضو.',
    hi: 'सदस्य का कोई ईमेल पता नहीं है।',
  },
  loyalty_email_failed: {
    en: 'The member email could not be sent.',
    ar: 'تعذر إرسال رسالة العضو.',
    hi: 'सदस्य को ईमेल नहीं भेजा जा सका।',
  },
  loyalty_member_closed: {
    en: 'This membership is closed.',
    ar: 'هذه العضوية مغلقة.',
    hi: 'यह सदस्यता बंद है।',
  },
  loyalty_code_unknown: {
    en: 'This code is not known, already used or expired.',
    ar: 'هذا الرمز غير معروف أو مستخدم أو منتهي الصلاحية.',
    hi: 'यह कोड अज्ञात है, पहले इस्तेमाल हो चुका है या उसकी अवधि ख़त्म हो गई है।',
  },
  loyalty_redemption_not_cancellable: {
    en: 'Only an unused code can be cancelled.',
    ar: 'لا يمكن إلغاء إلا رمز غير مستخدم.',
    hi: 'केवल बिना इस्तेमाल हुआ कोड रद्द किया जा सकता है।',
  },
  loyalty_referral_not_allowed: {
    en: 'This person cannot be referred: they are already a customer, a member who referred them, or referred before.',
    ar: 'لا يمكن إحالة هذا الشخص: فهو عميل بالفعل أو العضو الذي أحاله أو أُحيل من قبل.',
    hi: 'इस व्यक्ति को रेफ़र नहीं किया जा सकता: वे पहले से ग्राहक हैं, खुद रेफ़र करने वाले सदस्य हैं या पहले रेफ़र हो चुके हैं।',
  },
  loyalty_referral_code_unknown: {
    en: 'This referral code is not known.',
    ar: 'رمز الإحالة هذا غير معروف.',
    hi: 'यह रेफ़रल कोड अज्ञात है।',
  },
  loyalty_referral_not_flagged: {
    en: 'Only a flagged referral can be approved or rejected.',
    ar: 'لا يمكن الموافقة أو الرفض إلا على إحالة مُعلَّمة.',
    hi: 'केवल फ़्लैग किया गया रेफ़रल ही मंज़ूर या अस्वीकार किया जा सकता है।',
  },
  loyalty_tier_points_taken: {
    en: 'Another tier already starts at this number of points.',
    ar: 'هناك فئة أخرى تبدأ بهذا العدد من النقاط.',
    hi: 'इतने पॉइंट पर पहले से कोई दूसरा टियर शुरू होता है।',
  },
  loyalty_adjust_below_zero: {
    en: 'This would take the balance below zero.',
    ar: 'سيؤدي هذا إلى رصيد أقل من الصفر.',
    hi: 'इससे बैलेंस शून्य से कम हो जाएगा।',
  },
  survey_too_many_questions: {
    en: 'A survey can have at most 30 questions.',
    ar: 'يمكن أن يحتوي الاستبيان على 30 سؤالًا كحد أقصى.',
    hi: 'एक सर्वे में अधिकतम 30 सवाल हो सकते हैं।',
  },
  survey_question_key_taken: {
    en: 'Two questions have the same key. Give each question its own key.',
    ar: 'يوجد سؤالان بالمفتاح نفسه. أعطِ كل سؤال مفتاحًا خاصًا به.',
    hi: 'दो सवालों की कुंजी एक जैसी है। हर सवाल को अपनी कुंजी दें।',
  },
  survey_options_needed: {
    en: 'A choice question needs 2 to 20 options.',
    ar: 'يحتاج سؤال الاختيار إلى خيارين إلى 20 خيارًا.',
    hi: 'विकल्प वाले सवाल में 2 से 20 विकल्प चाहिए।',
  },
  survey_logic_invalid: {
    en: '"Show only if" must point to an earlier question and to answers it can have.',
    ar: 'يجب أن يشير شرط «اعرض فقط إذا» إلى سؤال سابق وإلى إجابات ممكنة له.',
    hi: '"सिर्फ़ तब दिखाएँ" किसी पिछले सवाल और उसके संभव जवाबों से जुड़ा होना चाहिए।',
  },
  survey_link_unknown: {
    en: 'This survey link is not valid or the survey is closed.',
    ar: 'رابط الاستبيان هذا غير صالح أو أن الاستبيان مغلق.',
    hi: 'यह सर्वे लिंक मान्य नहीं है या सर्वे बंद हो चुका है।',
  },
  survey_already_answered: {
    en: 'This survey has already been answered. Thank you!',
    ar: 'تمت الإجابة عن هذا الاستبيان بالفعل. شكرًا لك!',
    hi: 'इस सर्वे का जवाब पहले ही दिया जा चुका है। धन्यवाद!',
  },
  survey_link_expired: {
    en: 'This survey link has expired.',
    ar: 'انتهت صلاحية رابط الاستبيان هذا.',
    hi: 'इस सर्वे लिंक की समय-सीमा ख़त्म हो गई है।',
  },
  survey_archived: {
    en: 'This survey is archived and cannot be changed.',
    ar: 'هذا الاستبيان مؤرشف ولا يمكن تغييره.',
    hi: 'यह सर्वे संग्रहित है और बदला नहीं जा सकता।',
  },
  survey_questions_locked: {
    en: 'Answers have come in, so the questions can no longer change. Make a copy as a new survey instead.',
    ar: 'وصلت إجابات، لذا لا يمكن تغيير الأسئلة. أنشئ استبيانًا جديدًا بدلًا من ذلك.',
    hi: 'जवाब आ चुके हैं, इसलिए सवाल अब नहीं बदल सकते। इसकी जगह नया सर्वे बनाएँ।',
  },
  survey_anonymous_locked: {
    en: 'Invites have gone out or answers have come in, so whether the survey is anonymous can no longer change. Make a new survey instead.',
    ar: 'أُرسلت دعوات أو وصلت إجابات، لذا لا يمكن تغيير كون الاستبيان مجهول الهوية. أنشئ استبيانًا جديدًا بدلًا من ذلك.',
    hi: 'न्योते भेजे जा चुके हैं या जवाब आ चुके हैं, इसलिए सर्वे गुमनाम है या नहीं, यह अब नहीं बदल सकता। इसकी जगह नया सर्वे बनाएँ।',
  },
  survey_status_invalid: {
    en: 'The survey cannot move to that status from its current one.',
    ar: 'لا يمكن نقل الاستبيان إلى هذه الحالة من حالته الحالية.',
    hi: 'सर्वे अपनी मौजूदा स्थिति से उस स्थिति में नहीं जा सकता।',
  },
  survey_not_active: {
    en: 'Open the survey before sending invites.',
    ar: 'افتح الاستبيان قبل إرسال الدعوات.',
    hi: 'न्योते भेजने से पहले सर्वे खोलें।',
  },
  survey_no_comments: {
    en: 'There are no comments to summarise yet.',
    ar: 'لا توجد تعليقات لتلخيصها بعد.',
    hi: 'अभी सारांश के लिए कोई टिप्पणी नहीं है।',
  },
  survey_throttled: {
    en: 'This contact was surveyed recently, so no invite was sent.',
    ar: 'تم استطلاع رأي جهة الاتصال هذه مؤخرًا، لذا لم تُرسل دعوة.',
    hi: 'इस संपर्क से हाल ही में सर्वे करवाया गया था, इसलिए न्योता नहीं भेजा गया।',
  },
  survey_invite_failed: {
    en: 'The invite could not be sent. Try again later.',
    ar: 'تعذر إرسال الدعوة. حاول مرة أخرى لاحقًا.',
    hi: 'न्योता नहीं भेजा जा सका। बाद में फिर कोशिश करें।',
  },
  survey_whatsapp_template_missing: {
    en: 'Choose an approved WhatsApp template for this survey.',
    ar: 'اختر قالب واتساب معتمدًا لهذا الاستبيان.',
    hi: 'इस सर्वे के लिए स्वीकृत WhatsApp टेम्पलेट चुनें।',
  },
  survey_whatsapp_template_marketing_only: {
    en: 'Survey invites on WhatsApp need a template in Meta’s Marketing category.',
    ar: 'تحتاج دعوات الاستبيان عبر واتساب إلى قالب من فئة التسويق لدى Meta.',
    hi: 'WhatsApp पर सर्वे न्योते के लिए Meta की मार्केटिंग श्रेणी का टेम्पलेट चाहिए।',
  },
  // M17-01: autopilot.
  autopilot_segment_name_taken: {
    en: 'A segment with this name already exists with other rules. Rename the proposal (Edit) or the other segment, then approve again.',
    ar: 'توجد بالفعل شريحة بهذا الاسم بقواعد أخرى. غيّر اسم المقترح (تعديل) أو اسم الشريحة الأخرى، ثم وافق مرة أخرى.',
    hi: 'इस नाम का सेगमेंट पहले से है, पर उसके नियम अलग हैं। प्रस्ताव (बदलें) या दूसरे सेगमेंट का नाम बदलें, फिर दोबारा मंज़ूर करें।',
  },
  autopilot_paused: {
    en: 'Autopilot is paused (kill switch). An Owner or Marketing manager can turn it back on in Agents → Weekly plan.',
    ar: 'الطيار الآلي متوقف (مفتاح الإيقاف). يمكن للمالك أو مدير التسويق تشغيله مجددًا من الوكلاء ← الخطة الأسبوعية.',
    hi: 'ऑटोपायलट रुका हुआ है (किल स्विच)। कोई Owner या मार्केटिंग मैनेजर इसे एजेंट → साप्ताहिक योजना में फिर से चालू कर सकता है।',
  },
  autopilot_plan_exists: {
    en: 'This week’s plan is already prepared.',
    ar: 'تم إعداد خطة هذا الأسبوع بالفعل.',
    hi: 'इस हफ़्ते की योजना पहले से तैयार है।',
  },
  autopilot_plan_not_ready: {
    en: 'This plan has no proposals, so there is no outcome to report.',
    ar: 'لا تحتوي هذه الخطة على مقترحات، لذلك لا توجد نتيجة للإبلاغ عنها.',
    hi: 'इस योजना में कोई प्रस्ताव नहीं है, इसलिए बताने को कोई नतीजा नहीं है।',
  },
  autopilot_proposal_closed: {
    en: 'This proposal was already decided or replaced.',
    ar: 'تم البت في هذا المقترح أو استبداله بالفعل.',
    hi: 'इस प्रस्ताव पर पहले ही फ़ैसला हो चुका है या उसे बदल दिया गया है।',
  },
  autopilot_undo_not_possible: {
    en: 'This can no longer be undone: the 24 hours have passed, or what it made was changed since.',
    ar: 'لم يعد التراجع ممكنًا: مرت 24 ساعة، أو تم تغيير ما أنشأه منذ ذلك الحين.',
    hi: 'अब इसे वापस नहीं लिया जा सकता: 24 घंटे बीत चुके हैं, या जो बना था वह तब से बदल चुका है।',
  },
  autopilot_nothing_to_propose: {
    en: 'The agent found nothing to propose this week.',
    ar: 'لم يجد الوكيل ما يقترحه هذا الأسبوع.',
    hi: 'एजेंट को इस हफ़्ते प्रस्ताव के लिए कुछ नहीं मिला।',
  },
  pilot_live_provider_refused: {
    en: 'This is a test site: real providers and live connections are off. Use the practice (mock) mode; emails go to the shared test mailbox.',
    ar: 'هذا موقع تجريبي: المزودون الحقيقيون والاتصالات المباشرة متوقفة. استخدم وضع التدريب (المحاكاة)؛ تذهب الرسائل إلى صندوق البريد التجريبي المشترك.',
    hi: 'यह टेस्ट साइट है: असली प्रोवाइडर और लाइव कनेक्शन बंद हैं। अभ्यास (मॉक) मोड इस्तेमाल करें; ईमेल साझा टेस्ट मेलबॉक्स में जाते हैं।',
  },
  company_disabled: {
    en: 'This company is switched off on this site. Ask the site team if you think this is a mistake.',
    ar: 'هذه الشركة موقوفة على هذا الموقع. اسأل فريق الموقع إن كنت تظن أن هذا خطأ.',
    hi: 'इस साइट पर यह कंपनी बंद की गई है। अगर आपको लगता है कि यह ग़लती है तो साइट टीम से पूछें।',
  },
  sign_up_closed: {
    en: 'Sign-ups are closed on this site for now.',
    ar: 'التسجيل مغلق على هذا الموقع حاليًا.',
    hi: 'इस साइट पर अभी साइन-अप बंद हैं।',
  },
  platform_confirm_mismatch: {
    en: 'Type the exact text shown to confirm.',
    ar: 'اكتب النص المعروض تمامًا للتأكيد.',
    hi: 'पुष्टि के लिए दिखाया गया टेक्स्ट बिल्कुल वैसा ही लिखें।',
  },
  platform_reset_pilot_only: {
    en: 'Resetting the whole site is available only on a test site (pilot mode).',
    ar: 'إعادة ضبط الموقع بالكامل متاحة فقط على موقع تجريبي (وضع التجربة).',
    hi: 'पूरी साइट को रीसेट करना सिर्फ़ टेस्ट साइट (पायलट मोड) पर उपलब्ध है।',
  },
  job_not_failed: {
    en: 'Only a failed or cancelled job can be tried again.',
    ar: 'لا يمكن إعادة محاولة إلا مهمة فاشلة أو ملغاة.',
    hi: 'केवल विफल या रद्द किया गया काम फिर से आज़माया जा सकता है।',
  },
  job_not_cancellable: {
    en: 'Only a failed or waiting job can be cancelled.',
    ar: 'لا يمكن إلغاء إلا مهمة فاشلة أو في الانتظار.',
    hi: 'केवल विफल या प्रतीक्षा में पड़ा काम रद्द किया जा सकता है।',
  },
  platform_purge_failed: {
    en: 'The company is hidden and its people are blocked, but its data could not be removed. See the server runbook.',
    ar: 'الشركة مخفية وموظفوها ممنوعون، لكن تعذّر حذف بياناتها. راجع دليل تشغيل الخادم.',
    hi: 'कंपनी छिपा दी गई है और उसके लोग रोके गए हैं, पर उसका डेटा हटाया नहीं जा सका। सर्वर रनबुक देखें।',
  },
  platform_totp_required: {
    en: 'Enter the code from your authenticator app to open the platform admin pages.',
    ar: 'أدخل الرمز من تطبيق المصادقة لفتح صفحات مدير المنصة.',
    hi: 'प्लेटफ़ॉर्म एडमिन पेज खोलने के लिए अपने ऑथेंटिकेटर ऐप का कोड डालें।',
  },
  platform_totp_enrolled: {
    en: 'An authenticator app is already set up. To set up a new one, ask the server team to reset it with the admin command.',
    ar: 'تطبيق المصادقة مُعدّ بالفعل. لإعداد تطبيق جديد، اطلب من فريق الخادم إعادة ضبطه بأمر المدير.',
    hi: 'ऑथेंटिकेटर ऐप पहले से सेट है। नया सेट करने के लिए सर्वर टीम से एडमिन कमांड से उसे रीसेट करवाएँ।',
  },
  platform_totp_not_set_up: {
    en: 'Set up your authenticator app first.',
    ar: 'أعدّ تطبيق المصادقة أولًا.',
    hi: 'पहले अपना ऑथेंटिकेटर ऐप सेट करें।',
  },
  platform_totp_wrong: {
    en: 'That code is not right. Enter the current 6-digit code from your authenticator app.',
    ar: 'هذا الرمز غير صحيح. أدخل الرمز الحالي المكوّن من 6 أرقام من تطبيق المصادقة.',
    hi: 'यह कोड सही नहीं है। अपने ऑथेंटिकेटर ऐप का मौजूदा 6 अंकों का कोड डालें।',
  },
  reset_totp_required: {
    en: 'This account also needs the code from its authenticator app to reset the password.',
    ar: 'يحتاج هذا الحساب أيضًا إلى الرمز من تطبيق المصادقة لإعادة تعيين كلمة المرور.',
    hi: 'पासवर्ड रीसेट करने के लिए इस खाते को उसके ऑथेंटिकेटर ऐप का कोड भी चाहिए।',
  },
  reset_admin_use_cli: {
    en: "This account's password can only be reset on the server (the admin command).",
    ar: 'لا يمكن إعادة تعيين كلمة مرور هذا الحساب إلا على الخادم (أمر المدير).',
    hi: 'इस खाते का पासवर्ड सिर्फ़ सर्वर पर (एडमिन कमांड से) रीसेट हो सकता है।',
  },
  hub_connector_not_ready: {
    en: "This connector is coming soon: it cannot be connected yet.",
    ar: "هذا الموصل قادم قريبًا: لا يمكن ربطه بعد.",
    hi: "यह कनेक्टर जल्द आ रहा है: इसे अभी जोड़ा नहीं जा सकता।",
  },
  hub_wrong_auth: {
    en: "This connector signs in another way. Use the button shown on its page.",
    ar: "يسجّل هذا الموصل الدخول بطريقة أخرى. استخدم الزر الظاهر في صفحته.",
    hi: "यह कनेक्टर दूसरे तरीके से साइन इन करता है। उसके पेज पर दिखाया गया बटन इस्तेमाल करें।",
  },
  hub_live_app_missing: {
    en: "Live sign-in for this connector is not set up on this server yet. Use the practice (mock) mode, or ask the site team to add the provider app.",
    ar: "تسجيل الدخول المباشر لهذا الموصل غير مُعدّ على هذا الخادم بعد. استخدم وضع التدريب (المحاكاة)، أو اطلب من فريق الموقع إضافة تطبيق المزود.",
    hi: "इस कनेक्टर का लाइव साइन-इन इस सर्वर पर अभी सेट नहीं है। अभ्यास (मॉक) मोड इस्तेमाल करें, या साइट टीम से प्रोवाइडर ऐप जोड़ने को कहें।",
  },
  hub_oauth_state_invalid: {
    en: "This sign-in link has expired or was already used. Start connecting again.",
    ar: "انتهت صلاحية رابط تسجيل الدخول هذا أو استُخدم من قبل. ابدأ الربط من جديد.",
    hi: "यह साइन-इन लिंक समाप्त हो गया है या पहले ही इस्तेमाल हो चुका है। फिर से जोड़ना शुरू करें।",
  },
  hub_oauth_code_invalid: {
    en: "The provider did not confirm the sign-in. Start connecting again.",
    ar: "لم يؤكد المزود تسجيل الدخول. ابدأ الربط من جديد.",
    hi: "प्रोवाइडर ने साइन-इन की पुष्टि नहीं की। फिर से जोड़ना शुरू करें।",
  },
  hub_not_connected: {
    en: "Connect this connector first.",
    ar: "اربط هذا الموصل أولًا.",
    hi: "पहले यह कनेक्टर जोड़ें।",
  },
  hub_no_webhooks: {
    en: "This connector does not send webhooks.",
    ar: "هذا الموصل لا يرسل إشعارات ويب.",
    hi: "यह कनेक्टर वेबहुक नहीं भेजता।",
  },
  hub_mapping_duplicate: {
    en: "Each WHIN-MKT field can be filled by one field only.",
    ar: "يمكن ملء كل حقل في WHIN-MKT من حقل واحد فقط.",
    hi: "WHIN-MKT का हर फ़ील्ड सिर्फ़ एक फ़ील्ड से भरा जा सकता है।",
  },
  hub_mapping_needs_identifier: {
    en: "Map an email or a phone field, so people can be matched.",
    ar: "اربط حقل بريد إلكتروني أو هاتف حتى تتم مطابقة الأشخاص.",
    hi: "ईमेल या फ़ोन फ़ील्ड मैप करें, ताकि लोगों का मिलान हो सके।",
  },
  hub_region_not_allowed: {
    en: "This provider handles data outside your company's data region. Allow providers outside the region in Settings → Data region, or use the practice (mock) mode.",
    ar: "يعالج هذا المزود البيانات خارج منطقة بيانات شركتك. اسمح بالمزودين خارج المنطقة من الإعدادات ← منطقة البيانات، أو استخدم وضع التدريب (المحاكاة).",
    hi: "यह प्रोवाइडर आपकी कंपनी के डेटा क्षेत्र से बाहर डेटा संभालता है। सेटिंग्स → डेटा क्षेत्र में क्षेत्र से बाहर के प्रोवाइडर की अनुमति दें, या अभ्यास (मॉक) मोड इस्तेमाल करें।",
  },
  hub_warehouse_query_invalid: {
    en: "Use one read-only query that starts with SELECT or WITH, without comments or a second statement.",
    ar: "استخدم استعلامًا واحدًا للقراءة فقط يبدأ بـ SELECT أو WITH، بلا تعليقات أو عبارة ثانية.",
    hi: "एक ही रीड-ओनली क्वेरी इस्तेमाल करें जो SELECT या WITH से शुरू हो, बिना टिप्पणी या दूसरे स्टेटमेंट के।",
  },
  hub_warehouse_query_unsupported: {
    en: "The practice warehouse runs only SELECT columns FROM a table, with one simple WHERE and LIMIT.",
    ar: "مستودع التدريب يشغّل فقط SELECT لأعمدة FROM جدول، مع WHERE بسيط واحد وLIMIT.",
    hi: "प्रैक्टिस वेयरहाउस केवल किसी टेबल से कॉलम का SELECT चलाता है, एक सरल WHERE और LIMIT के साथ।",
  },
  hub_warehouse_name_taken: {
    en: "This warehouse already has one with that name.",
    ar: "يوجد بالفعل عنصر بهذا الاسم في هذا المستودع.",
    hi: "इस वेयरहाउस में इस नाम का एक पहले से है।",
  },
  api_key_invalid: {
    en: "Send a valid API key in the Authorization header (Bearer whapi_…). It may be wrong, expired or revoked.",
    ar: "أرسل مفتاح API صالحًا في ترويسة Authorization ‏(Bearer whapi_…). قد يكون خاطئًا أو منتهيًا أو ملغى.",
    hi: "Authorization हेडर में मान्य API कुंजी भेजें (Bearer whapi_…)। यह गलत, समाप्त या रद्द हो सकती है।",
  },
  api_scope_missing: {
    en: "This API key is not allowed to do this. Its scopes, or its maker's role, do not include it.",
    ar: "لا يُسمح لمفتاح API هذا بذلك. لا تشمله نطاقاته أو دور منشئه.",
    hi: "इस API कुंजी को यह करने की अनुमति नहीं है। इसके दायरे या इसे बनाने वाले की भूमिका में यह शामिल नहीं है।",
  },
  api_scope_not_allowed: {
    en: "You can only give a key scopes your own role has.",
    ar: "يمكنك منح المفتاح فقط النطاقات التي يملكها دورك.",
    hi: "आप कुंजी को केवल वही दायरे दे सकते हैं जो आपकी अपनी भूमिका में हैं।",
  },
  api_key_limit: {
    en: "This company already has 25 active API keys. Revoke one you no longer use first.",
    ar: "لدى هذه الشركة 25 مفتاح API نشطًا بالفعل. ألغِ أولًا مفتاحًا لم تعد تستخدمه.",
    hi: "इस कंपनी के पास पहले से 25 सक्रिय API कुंजियाँ हैं। पहले कोई ऐसी कुंजी रद्द करें जिसका अब उपयोग नहीं होता।",
  },
  api_key_revoked: {
    en: "This API key is already revoked.",
    ar: "مفتاح API هذا ملغى بالفعل.",
    hi: "यह API कुंजी पहले ही रद्द है।",
  },
  api_contact_not_visible: {
    en: "A contact with this email exists in a brand this key's maker cannot see.",
    ar: "توجد جهة اتصال بهذا البريد في علامة تجارية لا يراها منشئ هذا المفتاح.",
    hi: "इस ईमेल वाला संपर्क ऐसे ब्रांड में है जिसे इस कुंजी का निर्माता नहीं देख सकता।",
  },
  marketplace_app_not_ready: {
    en: "This app is coming soon and cannot be installed yet.",
    ar: "هذا التطبيق قادم قريبًا ولا يمكن تثبيته بعد.",
    hi: "यह ऐप जल्द आ रहा है और अभी इंस्टॉल नहीं किया जा सकता।",
  },
  marketplace_app_installed: {
    en: "This app is already installed. Uninstall it first to install it again.",
    ar: "هذا التطبيق مثبّت بالفعل. ألغِ تثبيته أولًا لتثبيته من جديد.",
    hi: "यह ऐप पहले से इंस्टॉल है। दोबारा इंस्टॉल करने के लिए पहले इसे अनइंस्टॉल करें।",
  },
  marketplace_region_not_allowed: {
    en: "This app handles data outside your company's data region. Allow providers outside the region in Settings → Data region to install it.",
    ar: "يعالج هذا التطبيق البيانات خارج منطقة بيانات شركتك. اسمح بالمزودين خارج المنطقة من الإعدادات ← منطقة البيانات لتثبيته.",
    hi: "यह ऐप आपकी कंपनी के डेटा क्षेत्र से बाहर डेटा संभालता है। इसे इंस्टॉल करने के लिए सेटिंग्स → डेटा क्षेत्र में क्षेत्र से बाहर के प्रोवाइडर की अनुमति दें।",
  },
  marketplace_app_not_installed: {
    en: "This app is not installed.",
    ar: "هذا التطبيق غير مثبّت.",
    hi: "यह ऐप इंस्टॉल नहीं है।",
  },
  hub_warehouse_table_unknown: {
    en: "This table is not in the warehouse, or the model was saved before tables and filters: open it, pick its table and save it again.",
    ar: "هذا الجدول غير موجود في المستودع، أو حُفظ النموذج قبل الجداول والمرشحات: افتحه واختر جدوله واحفظه مرة أخرى.",
    hi: "यह टेबल वेयरहाउस में नहीं है, या मॉडल टेबल और फ़िल्टर से पहले सहेजा गया था: इसे खोलें, इसकी टेबल चुनें और फिर से सहेजें।",
  },
  hub_reconnect_refused: {
    en: "The new details were refused, so the connection keeps working with its current details.",
    ar: "رُفضت التفاصيل الجديدة، لذلك يستمر الاتصال بالعمل بتفاصيله الحالية.",
    hi: "नए विवरण अस्वीकार कर दिए गए, इसलिए कनेक्शन अपने मौजूदा विवरणों के साथ चलता रहेगा।",
  },
  hub_chat_user_not_yours: {
    en: "In the practice workspace you can type only as your own linked chat user, or as one nobody has linked.",
    ar: "في مساحة التدريب يمكنك الكتابة فقط باسم مستخدم الدردشة المرتبط بك، أو باسم مستخدم لم يربطه أحد.",
    hi: "अभ्यास वर्कस्पेस में आप केवल अपने जुड़े चैट यूज़र के रूप में, या ऐसे यूज़र के रूप में लिख सकते हैं जिसे किसी ने नहीं जोड़ा है।",
  },
  // M23-03 studio media (images; video and voice reuse them)
  studio_media_off: {
    en: 'Making this kind of media is switched off on this server.',
    ar: 'إنشاء هذا النوع من الوسائط متوقف على هذا الخادم.',
    hi: 'इस सर्वर पर इस तरह का मीडिया बनाना बंद है।',
  },
  studio_media_not_ready: {
    en: 'The media provider is not set up yet: it needs the owner’s account key.',
    ar: 'مزوّد الوسائط غير مُعدّ بعد: يحتاج إلى مفتاح حساب المالك.',
    hi: 'मीडिया प्रोवाइडर अभी सेट नहीं है: इसे मालिक के अकाउंट की कुंजी चाहिए।',
  },
  studio_media_failed: {
    en: 'The media could not be made. Nothing was charged; try again.',
    ar: 'تعذّر إنشاء الوسائط. لم يُحتسب أي مبلغ؛ حاول مرة أخرى.',
    hi: 'मीडिया नहीं बन सका। कोई शुल्क नहीं लगा; फिर कोशिश करें।',
  },
  studio_media_too_large: {
    en: 'The file is larger than 10 MB.',
    ar: 'الملف أكبر من 10 ميغابايت.',
    hi: 'फ़ाइल 10 MB से बड़ी है।',
  },
  studio_media_blocked: {
    en: 'The brand checker blocked this media: fix the reasons shown first.',
    ar: 'منع مدقق العلامة هذه الوسائط: أصلح الأسباب الظاهرة أولًا.',
    hi: 'ब्रांड चेकर ने यह मीडिया रोका है: पहले दिखाए गए कारण ठीक करें।',
  },
  studio_media_in_library: {
    en: 'This media is already in the asset library.',
    ar: 'هذه الوسائط موجودة بالفعل في مكتبة الأصول.',
    hi: 'यह मीडिया पहले से एसेट लाइब्रेरी में है।',
  },
  studio_media_not_image: {
    en: 'Only PNG, JPEG or WebP images can be used here.',
    ar: 'يمكن استخدام صور PNG أو JPEG أو WebP فقط هنا.',
    hi: 'यहाँ केवल PNG, JPEG या WebP इमेज इस्तेमाल हो सकती हैं।',
  },
  studio_media_archived: {
    en: 'This media is archived.',
    ar: 'هذه الوسائط مؤرشفة.',
    hi: 'यह मीडिया आर्काइव है।',
  },
  studio_media_busy: {
    en: 'This media is still being made. Wait until it is ready or failed.',
    ar: 'ما زالت هذه الوسائط قيد الإنشاء. انتظر حتى تجهز أو تفشل.',
    hi: 'यह मीडिया अभी बन रहा है। तैयार या विफल होने तक रुकें।',
  },
  // M23-04 studio video, M23-05 voice-overs
  studio_video_needs_script: {
    en: 'Choose a video script piece.',
    ar: 'اختر قطعة من نوع نص فيديو.',
    hi: 'वीडियो स्क्रिप्ट वाला पीस चुनें।',
  },
  studio_video_script_blocked: {
    en: 'This video script still has problems that must be fixed (see its checks). Fix and save it, then make the video.',
    ar: 'ما زالت في نص الفيديو هذا مشكلات يجب إصلاحها (راجع فحوصه). أصلحه واحفظه ثم أنشئ الفيديو.',
    hi: 'इस वीडियो स्क्रिप्ट में अभी भी ऐसी समस्याएँ हैं जिन्हें ठीक करना ज़रूरी है (इसकी जाँच देखें)। इसे ठीक करके सेव करें, फिर वीडियो बनाएँ।',
  },
  studio_video_too_long: {
    en: 'The video is longer than this format allows (reels up to 90 seconds, banners up to 15).',
    ar: 'الفيديو أطول مما تسمح به هذه الصيغة (الريلز حتى 90 ثانية واللافتات حتى 15).',
    hi: 'वीडियो इस फ़ॉर्मेट की सीमा से लंबा है (रील 90 सेकंड तक, बैनर 15 तक)।',
  },
  studio_voice_language: {
    en: 'The voice provider does not speak this language. Nothing was charged.',
    ar: 'مزوّد الصوت لا يدعم هذه اللغة. لم يُحتسب أي مبلغ.',
    hi: 'वॉइस प्रोवाइडर यह भाषा नहीं बोलता। कोई शुल्क नहीं लगा।',
  },
  studio_voice_script: {
    en: 'The text is not written in the chosen language’s script.',
    ar: 'النص غير مكتوب بخط اللغة المختارة.',
    hi: 'टेक्स्ट चुनी गई भाषा की लिपि में नहीं लिखा है।',
  },
  studio_voice_blocked: {
    en: 'The text breaks the brand rules (banned words or unproven claims). Fix it first.',
    ar: 'النص يخالف قواعد العلامة (كلمات محظورة أو ادعاءات غير مثبتة). أصلحه أولًا.',
    hi: 'टेक्स्ट ब्रांड के नियम तोड़ता है (प्रतिबंधित शब्द या बिना सबूत के दावे)। पहले ठीक करें।',
  },
  // M23-11 campaign kit
  studio_kit_short: {
    en: 'The campaign kit cannot start: something it needs is short. Nothing was made.',
    ar: 'لا يمكن بدء حزمة الحملة: ينقصها شيء تحتاجه. لم يُنشأ شيء.',
    hi: 'कैंपेन किट शुरू नहीं हो सकती: इसकी ज़रूरत की कोई चीज़ कम है। कुछ नहीं बनाया गया।',
  },
  studio_kit_not_retryable: {
    en: 'Only an item that failed or timed out can be tried again.',
    ar: 'يمكن إعادة محاولة العنصر الذي فشل أو انتهت مهلته فقط.',
    hi: 'सिर्फ़ वही आइटम दोबारा आज़माया जा सकता है जो विफल हुआ या जिसका समय ख़त्म हुआ।',
  },
  studio_kit_item_failed: {
    en: 'The Content agent could not write a draft that passes the checks. Try again.',
    ar: 'لم يتمكن وكيل المحتوى من كتابة مسودة تجتاز الفحوصات. حاول مرة أخرى.',
    hi: 'कंटेंट एजेंट जाँच पास करने वाला ड्राफ़्ट नहीं लिख सका। फिर से कोशिश करें।',
  },
  // M23-10 auto-accessibility
  studio_alt_undo_expired: {
    en: 'It is too late to undo: Undo is possible for 30 seconds.',
    ar: 'فات وقت التراجع: يمكن التراجع خلال 30 ثانية فقط.',
    hi: 'अब पूर्ववत नहीं हो सकता: पूर्ववत सिर्फ़ 30 सेकंड तक संभव है।',
  },
  studio_alt_none: {
    en: 'There is no alt text to accept or dismiss yet. Suggest alt text first.',
    ar: 'لا يوجد نص بديل لقبوله أو تجاهله بعد. اقترح نصًا بديلًا أولًا.',
    hi: 'अभी स्वीकार या ख़ारिज करने के लिए कोई वैकल्पिक टेक्स्ट नहीं है। पहले वैकल्पिक टेक्स्ट सुझाएँ।',
  },
  studio_fix_not_needed: {
    en: 'This fix does not apply here.',
    ar: 'هذا الإصلاح لا ينطبق هنا.',
    hi: 'यह सुधार यहाँ लागू नहीं होता।',
  },
  studio_voice_not_in_library: {
    en: 'Voice-overs stay in the studio; the asset library does not keep audio. Download it instead.',
    ar: 'تبقى التعليقات الصوتية في الاستوديو؛ لا تحفظ مكتبة الأصول الملفات الصوتية. نزّلها بدلًا من ذلك.',
    hi: 'वॉइस-ओवर स्टूडियो में ही रहते हैं; एसेट लाइब्रेरी ऑडियो नहीं रखती। इसके बजाय डाउनलोड करें।',
  },
  // M23-01 the Content Studio's pieces
  studio_piece_archived: {
    en: "This piece is archived. Restore it before changing it.",
    ar: "هذه القطعة مؤرشفة. استعدها قبل تغييرها.",
    hi: "यह पीस आर्काइव है। बदलने से पहले इसे वापस लाएँ।",
  },
  studio_piece_not_archived: {
    en: "This piece is not archived.",
    ar: "هذه القطعة ليست مؤرشفة.",
    hi: "यह पीस आर्काइव नहीं है।",
  },
  studio_piece_not_draft: {
    en: "Only a draft can be marked ready.",
    ar: "يمكن وضع علامة جاهز على المسودة فقط.",
    hi: "केवल ड्राफ़्ट को तैयार चिह्नित किया जा सकता है।",
  },
  studio_piece_not_ready: {
    en: "This piece is not marked ready.",
    ar: "هذه القطعة غير محددة كجاهزة.",
    hi: "यह पीस तैयार चिह्नित नहीं है।",
  },
  studio_piece_blocked: {
    en: "This piece still has problems that must be fixed (see the checks). Fix them, save, then mark it ready.",
    ar: "ما زالت في هذه القطعة مشكلات يجب إصلاحها (راجع الفحوص). أصلحها واحفظ ثم حددها كجاهزة.",
    hi: "इस पीस में अभी भी ऐसी समस्याएँ हैं जिन्हें ठीक करना ज़रूरी है (जाँच देखें)। उन्हें ठीक करें, सेव करें, फिर तैयार चिह्नित करें।",
  },
  studio_piece_changed: {
    en: "Someone else saved this piece meanwhile. Reload it to see their changes, then save again.",
    ar: "حفظ شخص آخر هذه القطعة في الأثناء. أعد تحميلها لترى تغييراته ثم احفظ مرة أخرى.",
    hi: "इस बीच किसी और ने यह पीस सेव कर दिया। उनके बदलाव देखने के लिए इसे दोबारा लोड करें, फिर से सेव करें।",
  },
  // M24-03 lookalike audiences
  lookalike_seed_too_small: {
    en: "The seed has fewer than 20 people with profiling consent. Choose a bigger seed.",
    ar: "تضم البذرة أقل من 20 شخصًا لديهم موافقة على التحليل. اختر بذرة أكبر.",
    hi: "सीड में प्रोफ़ाइलिंग सहमति वाले 20 से कम लोग हैं। बड़ा सीड चुनें।",
  },
  lookalike_needs_clv: {
    en: "Lifetime value has not been worked out yet, so there are no top customers to start from. Use a list or segment instead.",
    ar: "لم تُحسب القيمة الدائمة للعميل بعد، لذلك لا يوجد كبار عملاء للبدء منهم. استخدم قائمة أو شريحة بدلًا من ذلك.",
    hi: "लाइफ़टाइम वैल्यू अभी तक नहीं निकाली गई है, इसलिए शुरू करने के लिए कोई टॉप ग्राहक नहीं हैं। इसके बजाय कोई सूची या सेगमेंट इस्तेमाल करें।",
  },
  lookalike_seed_gone: {
    en: "The list or segment this lookalike started from has been archived.",
    ar: "تمت أرشفة القائمة أو الشريحة التي بدأ منها هذا الجمهور المشابه.",
    hi: "जिस सूची या सेगमेंट से यह मिलती-जुलती ऑडियंस बनी थी, उसे आर्काइव कर दिया गया है।",
  },
  lookalike_no_candidates: {
    en: "There is nobody else with profiling consent to choose from.",
    ar: "لا يوجد أي شخص آخر لديه موافقة على التحليل للاختيار منه.",
    hi: "चुनने के लिए प्रोफ़ाइलिंग सहमति वाला कोई और व्यक्ति नहीं है।",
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
