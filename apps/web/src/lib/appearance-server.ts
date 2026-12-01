// Server side: the theme to draw. The signed-in person's saved theme (the same on every device,
// M00-04), else this device's cookie.
import { cookies } from 'next/headers';
import { cache } from 'react';
import { resolveTheme, THEME_COOKIE, type Theme } from './appearance';
import { loadSession } from './request-context';

export const currentTheme = cache(async (): Promise<Theme> => {
  const session = await loadSession();
  if (session.status === 'signed-in') return resolveTheme(session.session.user.theme);
  return resolveTheme((await cookies()).get(THEME_COOKIE)?.value);
});
