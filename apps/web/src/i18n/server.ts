// Server side: the visitor's language and t() for server components.
import { cookies } from 'next/headers';
import { cache } from 'react';
import { MESSAGES } from './catalogue';
import { LOCALE_COOKIE, type Locale, resolveLocale } from './locale-basics';
import { type Translate, translator } from './translate';

/** This request's language: the device's choice (cookie); the signed-in person's saved language
 *  takes over once sign-in exists (M00-04). */
export const currentLocale = cache(async (): Promise<Locale> => resolveLocale((await cookies()).get(LOCALE_COOKIE)?.value));

export const getI18n = cache(async (): Promise<{ locale: Locale; t: Translate }> => {
  const locale = await currentLocale();
  return { locale, t: translator(MESSAGES[locale]) };
});
