import '../../forms-public.css';
import { Card } from '@whinora/whin-ui';
import type { Metadata } from 'next';
import { FormConfirmButton } from '@/components/forms/public-form';
import { WhinUiProviders } from '@/components/whin-ui-providers';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import { directionOf, isLocale, type Locale } from '@/i18n/locale-basics';
import { translator } from '@/i18n/translate';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' };

/**
 * /f/confirm/<token>?lang= (M08-01, WD-63): the double opt-in link in the email. Opening it changes
 * nothing (mail scanners open links); the person presses Confirm and the consent is recorded.
 */
export default async function FormConfirmPage(props: { params: Promise<{ token: string }>; searchParams: Promise<{ lang?: string }> }) {
  const [{ token }, { lang }] = await Promise.all([props.params, props.searchParams]);
  const shown: Locale = isLocale(lang) ? lang : 'en';
  const t = translator(MESSAGES[shown]);
  return (
    <main className="form-page" lang={shown} dir={directionOf(shown)}>
      <div className="form-sheet">
        <I18nProvider locale={shown} messages={MESSAGES[shown]}>
          <WhinUiProviders>
            <Card title={t('forms.confirm.title')} titleAs="h2">
              <div className="public-form">
                <p>{t('forms.confirm.text')}</p>
                <FormConfirmButton token={token} language={shown} />
              </div>
            </Card>
          </WhinUiProviders>
        </I18nProvider>
      </div>
    </main>
  );
}
