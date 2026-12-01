import '../../privacy/notice.css';
import '../preferences.css';
import { Card, EmptyState } from '@whinora/whin-ui';
import { MktLogo } from '@whinora/whin-ui/mkt';
import type { Metadata } from 'next';
import { PreferenceForm } from '@/components/privacy/preference-form';
import { WhinUiProviders } from '@/components/whin-ui-providers';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import { directionOf, isLocale, type Locale } from '@/i18n/locale-basics';
import { translator } from '@/i18n/translate';
import { loadPreferences } from '@/lib/privacy-server';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' };

/** The hosted preference centre (M01-08): /preferences/<token>?lang=, no sign-in, outside the app shell. */
export default async function PreferencesPage(props: { params: Promise<{ token: string }>; searchParams: Promise<{ lang?: string }> }) {
  const [{ token }, { lang }] = await Promise.all([props.params, props.searchParams]);
  const page = await loadPreferences(token, lang);
  const shown: Locale = page?.language ?? (isLocale(lang) ? lang : 'en');
  const t = translator(MESSAGES[shown]);
  return (
    <main className="notice-page" lang={shown} dir={directionOf(shown)}>
      <div className="notice-sheet">
        <MktLogo brand />
        {page ? (
          <I18nProvider locale={shown} messages={MESSAGES[shown]}>
            <WhinUiProviders>
              <PreferenceForm token={token} page={page} />
            </WhinUiProviders>
          </I18nProvider>
        ) : (
          <Card>
            <EmptyState icon="warning" title={t('preferences.invalidTitle')} text={t('preferences.invalidText')} />
          </Card>
        )}
      </div>
    </main>
  );
}
