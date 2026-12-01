import '../../privacy/notice.css';
import '../../preferences/preferences.css';
import { Card, EmptyState } from '@whinora/whin-ui';
import { MktLogo } from '@whinora/whin-ui/mkt';
import type { Metadata } from 'next';
import Link from 'next/link';
import { UnsubscribeButton } from '@/components/privacy/preference-form';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import { directionOf } from '@/i18n/locale-basics';
import { translator } from '@/i18n/translate';
import { loadPreferences } from '@/lib/privacy-server';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' };

/** /unsubscribe/<token> (M01-08): where /u/<token> sends a person who clicks the link. Nothing changes until they press the button. */
export default async function UnsubscribePage(props: { params: Promise<{ token: string }> }) {
  const { token } = await props.params;
  const page = await loadPreferences(token);
  const shown = page?.language ?? 'en';
  const t = translator(MESSAGES[shown]);
  // The sender's name: the brand, or the company when the brand has none.
  const sender = page ? page.brand.name || page.companyName : '';
  return (
    <main className="notice-page" lang={shown} dir={directionOf(shown)}>
      <div className="notice-sheet">
        <MktLogo brand />
        <Card className="preference-card">
          {page ? (
            <I18nProvider locale={shown} messages={MESSAGES[shown]}>
              <p className="muted">{sender}</p>
              <h1>{t('preferences.unsubscribeTitle')}</h1>
              <p>{t('preferences.unsubscribeText', { brand: sender })}</p>
              <UnsubscribeButton token={token} />
              <p>
                <Link href={`/preferences/${token}`}>{t('preferences.manageAll')}</Link>
              </p>
            </I18nProvider>
          ) : (
            <EmptyState icon="warning" title={t('preferences.invalidTitle')} text={t('preferences.invalidText')} />
          )}
        </Card>
      </div>
    </main>
  );
}
