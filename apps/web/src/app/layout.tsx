import '@whinora/whin-ui/tokens.css';
import '@whinora/whin-ui/components.css';
import '@whinora/whin-ui/shell.css';
import '@whinora/whin-ui/mkt.css';
import './globals.css';
import type { Metadata } from 'next';
import { Inter, Noto_Sans_Arabic, Noto_Sans_Devanagari } from 'next/font/google';
import { headers } from 'next/headers';
import type { ReactNode } from 'react';
import { InlineScript } from '@/components/inline-script';
import { PilotBanner } from '@/components/pilot-banner';
import { pilotMode } from '@/lib/pilot';
import { WhinUiProviders } from '@/components/whin-ui-providers';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import { directionOf } from '@/i18n/locale-basics';
import { currentLocale, getI18n } from '@/i18n/server';
import { THEME_SCRIPT, themeAttributes } from '@/lib/appearance';
import { currentTheme } from '@/lib/appearance-server';
import { NONCE_HEADER } from '@/lib/csp';
import { publicFormLocale } from '@/lib/public-form-server';
import { PATH_HEADER } from '@/lib/session';

// next/font downloads these at build time and serves them from our own server (no font CDN at run
// time). The handbook's fonts: Inter for English, Noto Sans Arabic for Arabic, Noto Sans
// Devanagari for Hindi. globals.css puts them in --font, --font-ar and --font-hi.
const inter = Inter({ subsets: ['latin'], weight: ['400', '600', '700', '800'], display: 'swap', variable: '--font-inter' });
const notoArabic = Noto_Sans_Arabic({ subsets: ['arabic'], weight: ['400', '600', '700'], display: 'swap', variable: '--font-noto-arabic' });
const notoDevanagari = Noto_Sans_Devanagari({
  subsets: ['devanagari'],
  weight: ['400', '600', '700'],
  display: 'swap',
  variable: '--font-noto-devanagari',
});

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getI18n();
  return { title: t('meta.title'), description: t('meta.description') };
}

export default async function RootLayout({ children }: { children: ReactNode }) {
  const [deviceOrUser, theme, requestHeaders] = await Promise.all([currentLocale(), currentTheme(), headers()]);
  // CW-5: a hosted form page is in the form's language (for screen readers too), not the device's.
  const locale = (await publicFormLocale(requestHeaders.get(PATH_HEADER))) ?? deviceOrUser;
  // R1 CW-3: the proxy's per-request nonce lets this one inline script run under the CSP.
  const nonce = requestHeaders.get(NONCE_HEADER) ?? undefined;
  return (
    // The head script may change data-theme before React starts ("system"): not a mismatch.
    <html
      lang={locale}
      dir={directionOf(locale)}
      className={`${inter.variable} ${notoArabic.variable} ${notoDevanagari.variable}`}
      {...themeAttributes(theme)}
      suppressHydrationWarning
    >
      <head>
        {/* Runs before paint; also on a real 404, which the browser draws itself (InlineScript). */}
        <InlineScript name="theme" code={THEME_SCRIPT} nonce={nonce} />
      </head>
      <body>
        <I18nProvider locale={locale} messages={MESSAGES[locale]}>
          <WhinUiProviders>
            {/* Hosted test site: a strip on every page (PILOT_MODE, read at run time). */}
            {pilotMode() && <PilotBanner />}
            {children}
          </WhinUiProviders>
        </I18nProvider>
      </body>
    </html>
  );
}
