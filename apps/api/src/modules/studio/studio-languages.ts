// M23-01, M23-07: the languages generated content may be written in. The app's own screens stay in
// EN/AR/HI (errors/messages.ts LANGUAGES); generated content may also be in seven more Indian
// languages, each checked against its own script (Marathi in Devanagari, Tamil in Tamil script…)
// and written with its cultural profile (studio-culture.ts). Pure.
import { inLanguage } from '../ai/content-checks.js';

export const CONTENT_LANGUAGES = ['en', 'ar', 'hi', 'ta', 'te', 'bn', 'mr', 'gu', 'kn', 'ml'] as const;
export type ContentLanguage = (typeof CONTENT_LANGUAGES)[number];
/** The languages templates (and so channel variants) use: the app's own three. */
export const APP_CONTENT_LANGUAGES = ['en', 'ar', 'hi'] as const;

export const isContentLanguage = (value: unknown): value is ContentLanguage => typeof value === 'string' && (CONTENT_LANGUAGES as readonly string[]).includes(value);

/** The language's English name (for the model). */
export const CONTENT_LANGUAGE_NAMES: Record<ContentLanguage, string> = {
  en: 'English',
  ar: 'Arabic',
  hi: 'Hindi',
  ta: 'Tamil',
  te: 'Telugu',
  bn: 'Bengali',
  mr: 'Marathi',
  gu: 'Gujarati',
  kn: 'Kannada',
  ml: 'Malayalam',
};

/** The script each language is written in, as Unicode ranges. */
const SCRIPTS = {
  latin: /[A-Za-z]/g,
  arabic: /[ؠ-ي]/g,
  devanagari: /[ऀ-ॿ]/g,
  bengali: /[ঀ-৿]/g,
  gujarati: /[઀-૿]/g,
  tamil: /[஀-௿]/g,
  telugu: /[ఀ-౿]/g,
  kannada: /[ಀ-೿]/g,
  malayalam: /[ഀ-ൿ]/g,
} as const;
export type ScriptName = keyof typeof SCRIPTS;
export const SCRIPT_OF: Record<ContentLanguage, ScriptName> = { en: 'latin', ar: 'arabic', hi: 'devanagari', ta: 'tamil', te: 'telugu', bn: 'bengali', mr: 'devanagari', gu: 'gujarati', kn: 'kannada', ml: 'malayalam' };

/** The script with the most letters in `text` (none when it has no letters). */
export function mainScript(text: string): ScriptName | 'none' {
  let best: ScriptName | 'none' = 'none';
  let most = 0;
  for (const [name, pattern] of Object.entries(SCRIPTS) as [ScriptName, RegExp][]) {
    const count = (text.match(pattern) ?? []).length;
    if (count > most) {
      best = name;
      most = count;
    }
  }
  return best;
}

/** Whether `text` is written in the language's own script. */
export function scriptMatches(text: string, language: ContentLanguage): boolean {
  if (language === 'en' || language === 'ar' || language === 'hi') return inLanguage(text, language);
  return mainScript(text) === SCRIPT_OF[language];
}

/** Right to left? */
export const directionOf = (language: ContentLanguage): 'rtl' | 'ltr' => (language === 'ar' ? 'rtl' : 'ltr');
