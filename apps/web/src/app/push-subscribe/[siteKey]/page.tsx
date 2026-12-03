import '../../privacy/notice.css';
import '../push-subscribe.css';
import { Card, EmptyState } from '@whinora/whin-ui';
import { MktLogo } from '@whinora/whin-ui/mkt';
import type { Metadata } from 'next';
import { PushPromptForm } from '@/components/push/push-prompt';
import { WhinUiProviders } from '@/components/whin-ui-providers';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import { directionOf, isLocale, type Locale } from '@/i18n/locale-basics';
import { translator } from '@/i18n/translate';
import type { PushPrompt } from '@/lib/push';
import { SERVER_API_URL } from '@/lib/request-context';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' };

async function loadPrompt(siteKey: string, lang?: string): Promise<PushPrompt | null> {
  try {
    const query = lang && isLocale(lang) ? `?lang=${lang}` : '';
    const response = await fetch(`${SERVER_API_URL}/v1/public/push/${encodeURIComponent(siteKey)}${query}`, { cache: 'no-store', signal: AbortSignal.timeout(5000) });
    return response.ok ? ((await response.json()) as PushPrompt) : null;
  } catch {
    return null;
  }
}

/** A brand's hosted push subscribe prompt (M07-07): /push-subscribe/<site key>?lang=, no sign-in, outside the app shell. */
export default async function PushSubscribePage(props: { params: Promise<{ siteKey: string }>; searchParams: Promise<{ lang?: string }> }) {
  const [{ siteKey }, { lang }] = await Promise.all([props.params, props.searchParams]);
  const prompt = await loadPrompt(siteKey, lang);
  const shown: Locale = prompt?.language ?? (isLocale(lang) ? lang : 'en');
  const t = translator(MESSAGES[shown]);
  return (
    <main className="notice-page" lang={shown} dir={directionOf(shown)}>
      <div className="notice-sheet">
        <MktLogo brand />
        {prompt ? (
          <I18nProvider locale={shown} messages={MESSAGES[shown]}>
            <WhinUiProviders>
              <PushPromptForm siteKey={siteKey} prompt={prompt} />
            </WhinUiProviders>
          </I18nProvider>
        ) : (
          <Card>
            <EmptyState icon="warning" title={t('push.prompt.invalidTitle')} text={t('push.prompt.invalidText')} />
          </Card>
        )}
      </div>
    </main>
  );
}
