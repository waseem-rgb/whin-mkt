import '../../../privacy/notice.css';
import '../../preferences.css';
import { Card } from '@whinora/whin-ui';
import { MktLogo } from '@whinora/whin-ui/mkt';
import type { Metadata } from 'next';
import { ConfirmRequestButton } from '@/components/privacy/preference-form';
import { WhinUiProviders } from '@/components/whin-ui-providers';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import { directionOf, isLocale, type Locale } from '@/i18n/locale-basics';
import { translator } from '@/i18n/translate';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' };

/**
 * /preferences/confirm/<token>?lang= (M01 system test MF-4): the page the confirmation email links
 * to. Opening it changes nothing (mail scanners open links); the person presses the button.
 */
export default async function ConfirmRequestPage(props: { params: Promise<{ token: string }>; searchParams: Promise<{ lang?: string }> }) {
  const [{ token }, { lang }] = await Promise.all([props.params, props.searchParams]);
  const shown: Locale = isLocale(lang) ? lang : 'en';
  const t = translator(MESSAGES[shown]);
  return (
    <main className="notice-page" lang={shown} dir={directionOf(shown)}>
      <div className="notice-sheet">
        <MktLogo brand />
        <I18nProvider locale={shown} messages={MESSAGES[shown]}>
          <WhinUiProviders>
            <Card className="preference-card">
              <h1>{t('preferences.confirmTitle')}</h1>
              <p>{t('preferences.confirmText')}</p>
              <ConfirmRequestButton token={token} />
            </Card>
          </WhinUiProviders>
        </I18nProvider>
      </div>
    </main>
  );
}
