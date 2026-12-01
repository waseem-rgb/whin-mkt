import '../../notice.css';
import { Card, EmptyState } from '@whinora/whin-ui';
import { MktLogo } from '@whinora/whin-ui/mkt';
import type { Metadata } from 'next';
import Link from 'next/link';
import { NoticeBody } from '@/components/settings/privacy-notices';
import { MESSAGES } from '@/i18n/catalogue';
import { formatDate } from '@/i18n/dates';
import { directionOf, isLocale, LANGUAGE_NAMES, type Locale } from '@/i18n/locale-basics';
import { translator } from '@/i18n/translate';
import { SERVER_API_URL } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

type PublicNotice = {
  companyName: string;
  language: Locale;
  requestedLanguageShown: boolean;
  version: number;
  title: string;
  body: string;
  effectiveFrom: string;
  languages: Locale[];
};

async function load(companyId: string, lang: string): Promise<PublicNotice | null> {
  try {
    const response = await fetch(`${SERVER_API_URL}/v1/public/notices/${encodeURIComponent(companyId)}/${encodeURIComponent(lang)}`, { cache: 'no-store', signal: AbortSignal.timeout(5000) });
    return response.ok ? ((await response.json()) as PublicNotice) : null;
  } catch {
    return null;
  }
}

export async function generateMetadata(props: { params: Promise<{ companyId: string; lang: string }> }): Promise<Metadata> {
  const { companyId, lang } = await props.params;
  const notice = await load(companyId, lang);
  return { title: notice ? `${notice.title} · ${notice.companyName}` : undefined, robots: { index: true } };
}

/**
 * The public privacy notice (M01-04): /privacy/<companyId>/<lang>, no sign-in, outside the app
 * shell. Always the version in force today; forms and pages link this stable address.
 */
export default async function PublicNoticePage(props: { params: Promise<{ companyId: string; lang: string }> }) {
  const { companyId, lang } = await props.params;
  const asked: Locale = isLocale(lang) ? lang : 'en';
  const notice = await load(companyId, asked);
  const shown = notice?.language ?? asked;
  const t = translator(MESSAGES[shown]);
  return (
    <main className="notice-page" lang={shown} dir={directionOf(shown)}>
      <div className="notice-sheet">
        <MktLogo brand />
        {notice ? (
          <Card className="notice-card">
            <header className="notice-head">
              <p className="muted">{notice.companyName}</p>
              <h1>{notice.title}</h1>
              <p className="notice-meta muted small">
                <span>{t('notices.public.version', { version: notice.version })}</span>
                <span aria-hidden="true">·</span>
                <span>{t('notices.public.effective', { date: formatDate(t, `${notice.effectiveFrom}T12:00:00Z`, 'UTC') })}</span>
              </p>
              {!notice.requestedLanguageShown && <p role="status">{t('notices.public.notInLanguage', { language: LANGUAGE_NAMES[notice.language] })}</p>}
            </header>
            <NoticeBody body={notice.body} />
            {notice.languages.length > 1 && (
              <nav className="notice-languages" aria-label={t('notices.public.otherLanguages')}>
                <span className="muted">{t('notices.public.otherLanguages')}</span>
                {notice.languages
                  .filter((language) => language !== notice.language)
                  .map((language) => (
                    <Link key={language} href={`/privacy/${companyId}/${language}`} lang={language} hrefLang={language}>
                      {LANGUAGE_NAMES[language]}
                    </Link>
                  ))}
              </nav>
            )}
          </Card>
        ) : (
          <Card>
            <EmptyState icon="document" title={t('notices.public.notFoundTitle')} text={t('notices.public.notFoundText')} />
          </Card>
        )}
        <p className="notice-footer muted small">{t('notices.public.footer')}</p>
      </div>
    </main>
  );
}
