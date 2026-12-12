// M29: the error messages of Agents 2 (kept in their own file so parallel modules do not edit the
// same lines; spread into MESSAGES in messages.ts).
export const AGENT_MESSAGES = {
  agents_stopped: {
    en: 'All agent actions are stopped for this company. An Owner can switch them back on in Agents › Policies.',
    ar: 'تم إيقاف جميع إجراءات الوكلاء لهذه الشركة. يمكن للمالك إعادة تشغيلها من الوكلاء › السياسات.',
    hi: 'इस कंपनी के लिए एजेंटों की सभी कार्रवाइयाँ रोकी गई हैं। मालिक इन्हें एजेंट › नीतियाँ में फिर से चालू कर सकता है।',
  },
  agent_policy_never: {
    en: 'The company’s policy does not let agents do this kind of action.',
    ar: 'سياسة الشركة لا تسمح للوكلاء بهذا النوع من الإجراءات.',
    hi: 'कंपनी की नीति एजेंटों को इस तरह की कार्रवाई करने नहीं देती।',
  },
  agent_policy_invalid: {
    en: 'This choice is not possible for this kind of action.',
    ar: 'هذا الخيار غير ممكن لهذا النوع من الإجراءات.',
    hi: 'इस तरह की कार्रवाई के लिए यह विकल्प संभव नहीं है।',
  },
  agent_step_not_undoable: {
    en: 'This step cannot be undone: it changed nothing, was already undone, or its tool has no undo.',
    ar: 'لا يمكن التراجع عن هذه الخطوة: لم تغيّر شيئًا أو تم التراجع عنها أو أن أداتها لا تدعم التراجع.',
    hi: 'यह कदम वापस नहीं लिया जा सकता: इसने कुछ नहीं बदला, पहले ही वापस लिया जा चुका है, या इसके टूल में वापसी नहीं है।',
  },
  agent_undo_changed: {
    en: 'What the agent made has been changed since, so it was not undone. Change it on its own page instead.',
    ar: 'تم تغيير ما أنشأه الوكيل منذ ذلك الحين، لذا لم يتم التراجع عنه. غيّره من صفحته بدلاً من ذلك.',
    hi: 'एजेंट ने जो बनाया था वह तब से बदल चुका है, इसलिए उसे वापस नहीं लिया गया। उसे उसके अपने पेज पर बदलें।',
  },
  agent_run_not_simulation: {
    en: 'Only a simulation can be run for real.',
    ar: 'يمكن تشغيل المحاكاة فقط بشكل فعلي.',
    hi: 'केवल सिमुलेशन को ही असली रूप से चलाया जा सकता है।',
  },
  agent_memory_personal_data: {
    en: 'Memory must not hold personal data: remove email addresses, phone numbers and customer names.',
    ar: 'يجب ألا تحتوي الذاكرة على بيانات شخصية: احذف عناوين البريد وأرقام الهواتف وأسماء العملاء.',
    hi: 'मेमोरी में निजी डेटा नहीं होना चाहिए: ईमेल पते, फ़ोन नंबर और ग्राहकों के नाम हटाएँ।',
  },
  agent_memory_full: {
    en: 'The memory is full (500 items). Delete items you no longer need first.',
    ar: 'الذاكرة ممتلئة (500 عنصر). احذف العناصر التي لم تعد تحتاجها أولاً.',
    hi: 'मेमोरी भरी हुई है (500 आइटम)। पहले वे आइटम हटाएँ जिनकी अब ज़रूरत नहीं।',
  },
  agent_nothing_to_do: {
    en: 'The agent found nothing to do with your data right now.',
    ar: 'لم يجد الوكيل ما يفعله ببياناتك الآن.',
    hi: 'एजेंट को अभी आपके डेटा के साथ करने के लिए कुछ नहीं मिला।',
  },
  agent_run_busy: {
    en: 'This agent is already running for the company. Wait for it to finish.',
    ar: 'هذا الوكيل يعمل بالفعل لهذه الشركة. انتظر حتى ينتهي.',
    hi: 'यह एजेंट कंपनी के लिए पहले से चल रहा है। उसके पूरा होने तक रुकें।',
  },
  ads_not_practice: {
    en: 'Agents may only change practice ad accounts while live ads are off.',
    ar: 'يمكن للوكلاء تغيير حسابات الإعلانات التجريبية فقط ما دامت الإعلانات الحقيقية متوقفة.',
    hi: 'जब तक लाइव विज्ञापन बंद हैं, एजेंट सिर्फ़ अभ्यास विज्ञापन खातों को बदल सकते हैं।',
  },
  ads_not_active: {
    en: 'This ad campaign is not running, so it cannot be paused.',
    ar: 'هذه الحملة الإعلانية لا تعمل، لذا لا يمكن إيقافها مؤقتًا.',
    hi: 'यह विज्ञापन कैंपेन नहीं चल रहा, इसलिए इसे रोका नहीं जा सकता।',
  },
  ads_shift_invalid: {
    en: 'A budget shift needs two different ad campaigns in the same account currency and an amount within the from-campaign’s budget.',
    ar: 'يتطلب نقل الميزانية حملتين إعلانيتين مختلفتين بعملة الحساب نفسها ومبلغًا ضمن ميزانية الحملة المصدر.',
    hi: 'बजट शिफ़्ट के लिए एक ही खाता मुद्रा में दो अलग विज्ञापन कैंपेन और स्रोत कैंपेन के बजट के भीतर राशि चाहिए।',
  },
  hygiene_finding_gone: {
    en: 'This finding no longer applies: the data has changed since the agent looked.',
    ar: 'لم تعد هذه الملاحظة سارية: تغيّرت البيانات منذ أن فحصها الوكيل.',
    hi: 'यह खोज अब लागू नहीं होती: एजेंट के देखने के बाद डेटा बदल गया है।',
  },
} as const;
