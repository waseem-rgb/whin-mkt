// M23-01, M23-07: the languages generated content may be written in. The app's own screens stay in
// EN/AR/HI (errors/messages.ts LANGUAGES); generated content may use more (M23-07 adds the Indian
// languages with their cultural profiles). Pure.
import { inLanguage } from '../ai/content-checks.js';

export const CONTENT_LANGUAGES = ['en', 'ar', 'hi'] as const;
export type ContentLanguage = (typeof CONTENT_LANGUAGES)[number];

export const isContentLanguage = (value: unknown): value is ContentLanguage => typeof value === 'string' && (CONTENT_LANGUAGES as readonly string[]).includes(value);

/** The language's English name (for the model). */
export const CONTENT_LANGUAGE_NAMES: Record<ContentLanguage, string> = { en: 'English', ar: 'Arabic', hi: 'Hindi' };

/** Whether `text` is written in the language's own script. */
export function scriptMatches(text: string, language: ContentLanguage): boolean {
  return inLanguage(text, language);
}

/** Right to left? */
export const directionOf = (language: ContentLanguage): 'rtl' | 'ltr' => (language === 'ar' ? 'rtl' : 'ltr');
