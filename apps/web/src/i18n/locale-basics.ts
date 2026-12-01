// The small language helpers every screen uses, kept apart from the message files so they don't
// pull all three languages' texts into the browser (same split as WHIN-Finance, LOC-13).

/** English, Arabic (right to left) and Hindi. */
export const LOCALES = ['en', 'ar', 'hi'] as const;
export type Locale = (typeof LOCALES)[number];

/** Each language in its own words: the labels of every language switch. */
export const LANGUAGE_NAMES: Record<Locale, string> = {
  en: 'English',
  ar: 'العربية',
  hi: 'हिन्दी',
};

export const DEFAULT_LOCALE: Locale = 'en';
/** This device's language until the signed-in person's saved choice is known (M00-04). */
export const LOCALE_COOKIE = 'whinmkt-locale';

export function isLocale(value: unknown): value is Locale {
  return LOCALES.includes(value as Locale);
}

export function resolveLocale(value: string | null | undefined): Locale {
  return isLocale(value) ? value : DEFAULT_LOCALE;
}

export function directionOf(locale: Locale): 'ltr' | 'rtl' {
  return locale === 'ar' ? 'rtl' : 'ltr';
}

/** Fills {placeholders} in a translated text: fillIn('Show {count} more', { count: '5' }). */
export function fillIn(text: string, values: Record<string, string | number>): string {
  return text.replace(/\{(\w+)\}/g, (match, name: string) =>
    Object.hasOwn(values, name) ? String(values[name]) : match,
  );
}

/** The cookie that remembers the language on this device for a year. */
export function localeCookie(locale: Locale): string {
  return `${LOCALE_COOKIE}=${locale}; path=/; max-age=${60 * 60 * 24 * 365}; samesite=lax`;
}
