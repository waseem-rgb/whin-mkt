import '@whinora/whin-ui/tokens.css';
import '@whinora/whin-ui/components.css';
import '@whinora/whin-ui/shell.css';
import './globals.css';
import type { Metadata } from 'next';
import { Inter, Noto_Sans_Arabic, Noto_Sans_Devanagari } from 'next/font/google';
import type { ReactNode } from 'react';
import { WhinUiProviders } from '@/components/whin-ui-providers';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import { directionOf } from '@/i18n/locale-basics';
import { currentLocale, getI18n } from '@/i18n/server';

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

// Theme switching comes with the shell (M00-03).
export default async function RootLayout({ children }: { children: ReactNode }) {
  const locale = await currentLocale();
  return (
    <html
      lang={locale}
      dir={directionOf(locale)}
      className={`${inter.variable} ${notoArabic.variable} ${notoDevanagari.variable}`}
    >
      <body>
        <I18nProvider locale={locale} messages={MESSAGES[locale]}>
          <WhinUiProviders>{children}</WhinUiProviders>
        </I18nProvider>
      </body>
    </html>
  );
}
