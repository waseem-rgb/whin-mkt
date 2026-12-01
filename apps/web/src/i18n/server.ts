// Server side: the visitor's language and t() for server components.
import { cookies, headers } from 'next/headers';
import { cache } from 'react';
import { loadSession } from '@/lib/request-context';
import { MESSAGES } from './catalogue';
import { browserLocale, isLocale, LOCALE_COOKIE, type Locale } from './locale-basics';
import { type Translate, translator } from './translate';

/**
 * This device's language without asking the API: the switch's cookie, else (a first visit) the
 * browser's own language (M00-04). Used where a session lookup would be too costly (the /api proxy).
 */
export const deviceLocale = cache(async (): Promise<Locale> => {
  const cookie = (await cookies()).get(LOCALE_COOKIE)?.value;
  if (isLocale(cookie)) return cookie;
  return browserLocale((await headers()).get('accept-language'));
});

/** This request's language: the signed-in person's saved language, else this device's (M00-04). */
export const currentLocale = cache(async (): Promise<Locale> => {
  const session = await loadSession();
  if (session.status === 'signed-in' && isLocale(session.session.user.language)) return session.session.user.language;
  return deviceLocale();
});

export const getI18n = cache(async (): Promise<{ locale: Locale; t: Translate }> => {
  const locale = await currentLocale();
  return { locale, t: translator(MESSAGES[locale]) };
});

/** t() in this device's language, without a session lookup (the /api proxy's own errors). */
export const getDeviceI18n = cache(async (): Promise<{ locale: Locale; t: Translate }> => {
  const locale = await deviceLocale();
  return { locale, t: translator(MESSAGES[locale]) };
});
