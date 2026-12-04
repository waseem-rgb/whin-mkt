import '../../f/forms-public.css';
import '../../(app)/loyalty/loyalty.css';
import { Card, EmptyState } from '@whinora/whin-ui';
import type { Metadata } from 'next';
import { ReferralJoin } from '@/components/loyalty/referral-join';
import { WhinUiProviders } from '@/components/whin-ui-providers';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import { directionOf, isLocale, type Locale } from '@/i18n/locale-basics';
import { translator } from '@/i18n/translate';
import { loadReferralPage } from '@/lib/public-form-server';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' };

/**
 * The referral page (M15-03): /ref/<code>, no sign-in. It names the brand and the programme, never
 * the member who shared it; a friend joins with their name and email. The link is not consent:
 * offers only when the friend ticks the box (WD-208).
 */
export default async function ReferralPage(props: { params: Promise<{ code: string }>; searchParams: Promise<{ lang?: string }> }) {
  const [{ code }, { lang }] = await Promise.all([props.params, props.searchParams]);
  const page = await loadReferralPage(code, lang);
  const shown: Locale = page?.language ?? (isLocale(lang) ? lang : 'en');
  const t = translator(MESSAGES[shown]);
  return (
    <main className="form-page" lang={shown} dir={directionOf(shown)}>
      <div className="form-sheet">
        {page ? (
          <I18nProvider locale={shown} messages={MESSAGES[shown]}>
            <WhinUiProviders>
              <p className="form-brand">{page.brand}</p>
              <Card>
                <ReferralJoin code={code} page={page} />
              </Card>
            </WhinUiProviders>
          </I18nProvider>
        ) : (
          <Card>
            <EmptyState icon="warning" title={t('loyalty.public.unknown')} />
          </Card>
        )}
      </div>
    </main>
  );
}
