import '../../../privacy/notice.css';
import '../../push-subscribe.css';
import { Card } from '@whinora/whin-ui';
import { MktLogo } from '@whinora/whin-ui/mkt';
import type { Metadata } from 'next';
import { PushConfirmButton } from '@/components/push/push-prompt';
import { WhinUiProviders } from '@/components/whin-ui-providers';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import { directionOf, isLocale, type Locale } from '@/i18n/locale-basics';
import { translator } from '@/i18n/translate';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' };

/**
 * /push-subscribe/confirm/<token>?lang= (M07 fix round 1, MF-2): the page the push confirmation
 * email links to. Opening it changes nothing (mail scanners open links); the person presses Confirm.
 */
export default async function PushConfirmPage(props: { params: Promise<{ token: string }>; searchParams: Promise<{ lang?: string }> }) {
  const [{ token }, { lang }] = await Promise.all([props.params, props.searchParams]);
  const shown: Locale = isLocale(lang) ? lang : 'en';
  const t = translator(MESSAGES[shown]);
  return (
    <main className="notice-page" lang={shown} dir={directionOf(shown)}>
      <div className="notice-sheet">
        <MktLogo brand />
        <I18nProvider locale={shown} messages={MESSAGES[shown]}>
          <WhinUiProviders>
            <Card title={t('push.confirm.title')} titleAs="h2">
              <div className="push-prompt">
                <p>{t('push.confirm.text')}</p>
                <PushConfirmButton token={token} />
              </div>
            </Card>
          </WhinUiProviders>
        </I18nProvider>
      </div>
    </main>
  );
}
