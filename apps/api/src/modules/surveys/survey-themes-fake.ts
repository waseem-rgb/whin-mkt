// M16-03: the fake provider's theme summary of survey comments (no imports from the AI module, so
// the provider can use it without an import cycle). Deterministic and in the asked language: each
// comment is put under the themes whose words it contains (English, Arabic and Hindi words).

export const THEME_KEYS = ['delivery', 'price', 'quality', 'service', 'website', 'other'] as const;
export type ThemeKey = (typeof THEME_KEYS)[number];

const WORDS: Record<Exclude<ThemeKey, 'other'>, string[]> = {
  delivery: ['deliver', 'late', 'delay', 'shipping', 'courier', 'arrive', 'توصيل', 'تأخر', 'شحن', 'डिलीवरी', 'देर', 'पहुँच'],
  price: ['price', 'expensive', 'cheap', 'cost', 'discount', 'offer', 'سعر', 'غالي', 'خصم', 'कीमत', 'महँग', 'सस्त', 'छूट'],
  quality: ['quality', 'broken', 'damage', 'sturdy', 'comfortable', 'fabric', 'جودة', 'مكسور', 'تالف', 'मज़बूत', 'क्वालिटी', 'टूट', 'ख़राब'],
  service: ['staff', 'service', 'helpful', 'rude', 'support', 'call', 'خدمة', 'موظف', 'स्टाफ', 'सेवा', 'मदद'],
  website: ['website', 'app', 'checkout', 'online', 'site', 'موقع', 'تطبيق', 'वेबसाइट', 'ऐप'],
};

const NEGATIVE = ['late', 'delay', 'broken', 'damage', 'rude', 'expensive', 'bad', 'poor', 'slow', 'never', 'تأخر', 'مكسور', 'سيئ', 'غالي', 'देर', 'ख़राब', 'टूट', 'महँग'];

const LABELS: Record<'en' | 'ar' | 'hi', Record<ThemeKey, string> & { summary: string; none: string }> = {
  en: { delivery: 'Delivery and timing', price: 'Price and offers', quality: 'Product quality', service: 'Staff and service', website: 'Website and app', other: 'Other comments', summary: '{count} comments. Most talk about {top}.', none: 'No comments yet.' },
  ar: { delivery: 'التوصيل والمواعيد', price: 'الأسعار والعروض', quality: 'جودة المنتج', service: 'الموظفون والخدمة', website: 'الموقع والتطبيق', other: 'تعليقات أخرى', summary: '{count} تعليقًا. يتحدث معظمها عن {top}.', none: 'لا توجد تعليقات بعد.' },
  hi: { delivery: 'डिलीवरी और समय', price: 'कीमत और ऑफ़र', quality: 'प्रोडक्ट की क्वालिटी', service: 'स्टाफ़ और सेवा', website: 'वेबसाइट और ऐप', other: 'अन्य टिप्पणियाँ', summary: '{count} टिप्पणियाँ। ज़्यादातर {top} के बारे में हैं।', none: 'अभी कोई टिप्पणी नहीं।' },
};

/** Themes found in the comments, biggest first; each with its count and whether it is mostly negative. */
export function themesOf(comments: string[]): { key: ThemeKey; count: number; negative: number }[] {
  const found = new Map<ThemeKey, { count: number; negative: number }>();
  for (const comment of comments) {
    const text = comment.toLowerCase();
    const negative = NEGATIVE.some((word) => text.includes(word));
    const keys = (Object.keys(WORDS) as Exclude<ThemeKey, 'other'>[]).filter((key) => WORDS[key].some((word) => text.includes(word)));
    for (const key of keys.length ? keys : (['other'] as ThemeKey[])) {
      const entry = found.get(key) ?? { count: 0, negative: 0 };
      entry.count += 1;
      if (negative) entry.negative += 1;
      found.set(key, entry);
    }
  }
  return [...found.entries()].map(([key, value]) => ({ key, ...value })).sort((a, b) => b.count - a.count || THEME_KEYS.indexOf(a.key) - THEME_KEYS.indexOf(b.key));
}

export function fakeSurveyThemes(meta: { comments?: string[]; language?: string } | undefined): Record<string, unknown> {
  const language = meta?.language === 'ar' || meta?.language === 'hi' ? meta.language : 'en';
  const words = LABELS[language];
  const comments = meta?.comments ?? [];
  const themes = themesOf(comments).slice(0, 5);
  if (!themes.length) return { summary: words.none, themes: [], confidence: 0.5 };
  return {
    summary: words.summary.replace('{count}', String(comments.length)).replace('{top}', words[themes[0]!.key]),
    themes: themes.map((theme) => ({ label: words[theme.key], count: theme.count, sentiment: theme.negative * 2 > theme.count ? 'negative' : theme.negative ? 'mixed' : 'positive' })),
    confidence: comments.length >= 10 ? 0.86 : 0.7,
  };
}
