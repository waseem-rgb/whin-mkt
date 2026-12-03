import '../forms-public.css';
import { Card, EmptyState } from '@whinora/whin-ui';
import type { Metadata } from 'next';
import { PublicFormView } from '@/components/forms/public-form';
import { WhinUiProviders } from '@/components/whin-ui-providers';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import { directionOf, isLocale, type Locale } from '@/i18n/locale-basics';
import { translator } from '@/i18n/translate';
import type { PublicForm } from '@/lib/forms';
import { SERVER_API_URL } from '@/lib/request-context';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false, follow: false } };

async function loadForm(key: string, lang?: string): Promise<PublicForm | null> {
  try {
    const query = lang && isLocale(lang) ? `?lang=${lang}` : '';
    const response = await fetch(`${SERVER_API_URL}/v1/public/forms/${encodeURIComponent(key)}${query}`, { cache: 'no-store', signal: AbortSignal.timeout(5000) });
    return response.ok ? ((await response.json()) as PublicForm) : null;
  } catch {
    return null;
  }
}

/**
 * A brand's hosted form (M08-01): /f/<public key>?lang=&utm_…, no sign-in, outside the app shell.
 * With ?embed=1 it is the page inside another site's frame (iframe code or embed.js): no page
 * background, and its height is passed to the embedding page.
 */
export default async function HostedFormPage(props: { params: Promise<{ key: string }>; searchParams: Promise<{ lang?: string; embed?: string }> }) {
  const [{ key }, { lang, embed }] = await Promise.all([props.params, props.searchParams]);
  const form = await loadForm(key, lang);
  const shown: Locale = form?.language ?? (isLocale(lang) ? lang : 'en');
  const t = translator(MESSAGES[shown]);
  return (
    <main className={`form-page${embed === '1' ? ' is-embedded' : ''}`} lang={shown} dir={directionOf(shown)}>
      <div className="form-sheet">
        {form ? (
          <I18nProvider locale={shown} messages={MESSAGES[shown]}>
            <WhinUiProviders>
              <p className="form-brand">{form.brand}</p>
              <PublicFormView form={form} />
            </WhinUiProviders>
          </I18nProvider>
        ) : (
          <Card>
            <EmptyState icon="warning" title={t('forms.public.missingTitle')} text={t('forms.public.missingText')} />
          </Card>
        )}
      </div>
    </main>
  );
}
