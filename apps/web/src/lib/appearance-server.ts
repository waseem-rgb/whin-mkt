// Server side: this device's theme, from its cookie (the person's saved theme comes with M00-04).
import { cookies } from 'next/headers';
import { cache } from 'react';
import { resolveTheme, THEME_COOKIE, type Theme } from './appearance';

export const currentTheme = cache(async (): Promise<Theme> => resolveTheme((await cookies()).get(THEME_COOKIE)?.value));
