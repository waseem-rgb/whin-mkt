import '../../../privacy/notice.css';
import '../../../preferences/preferences.css';
import { Card, EmptyState } from '@whinora/whin-ui';
import { MktLogo } from '@whinora/whin-ui/mkt';
import type { Metadata } from 'next';
import { EmailUnsubscribeButton } from '@/components/sends/email-unsubscribe';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import { directionOf, isLocale } from '@/i18n/locale-basics';
import { translator } from '@/i18n/translate';
import { SERVER_API_URL } from '@/lib/request-context';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' };

type Page = { brand: string; maskedEmail: string; language: string; unsubscribed: boolean };

async function load(token: string): Promise<Page | null> {
  try {
    const response = await fetch(`${SERVER_API_URL}/v1/public/email/unsubscribe/${encodeURIComponent(token)}`, { cache: 'no-store', signal: AbortSignal.timeout(5000) });
    return response.ok ? ((await response.json()) as Page) : null;
  } catch {
    return null;
  }
}

/** /unsubscribe/email/<token> (M06-04): where a click on an email's unsubscribe link lands. Nothing changes until the button. */
export default async function EmailUnsubscribePage(props: { params: Promise<{ token: string }> }) {
  const { token } = await props.params;
  const page = await load(token);
  const shown = page && isLocale(page.language) ? page.language : 'en';
  const t = translator(MESSAGES[shown]);
  return (
    <main className="notice-page" lang={shown} dir={directionOf(shown)}>
      <div className="notice-sheet">
        <MktLogo brand />
        <Card className="preference-card">
          {page ? (
            <I18nProvider locale={shown} messages={MESSAGES[shown]}>
              <p className="muted">{page.brand}</p>
              <h1>{t('sends.unsubscribe.title')}</h1>
              <p>{t('sends.unsubscribe.text', { brand: page.brand, email: page.maskedEmail })}</p>
              {page.unsubscribed ? (
                <p className="preference-ok" role="status">
                  {t('sends.unsubscribe.done', { brand: page.brand })}
                </p>
              ) : (
                <EmailUnsubscribeButton token={token} brand={page.brand} />
              )}
            </I18nProvider>
          ) : (
            <EmptyState icon="warning" title={t('sends.unsubscribe.invalidTitle')} text={t('sends.unsubscribe.invalidText')} />
          )}
        </Card>
      </div>
    </main>
  );
}
