// M28: the error messages of Attribution 2 (kept in their own file so parallel modules do not edit
// the same lines; spread into MESSAGES in messages.ts).
export const ATTRIBUTION_MESSAGES = {
  mmm_run_busy: {
    en: 'A mix model run is already waiting or running. Wait for it to finish, then run it again.',
    ar: 'هناك تشغيل لنموذج المزيج التسويقي قيد الانتظار أو التنفيذ. انتظر حتى ينتهي ثم شغّله مرة أخرى.',
    hi: 'मिक्स मॉडल का एक रन पहले से प्रतीक्षा में है या चल रहा है। उसके पूरा होने तक रुकें, फिर दोबारा चलाएँ।',
  },
} as const;
