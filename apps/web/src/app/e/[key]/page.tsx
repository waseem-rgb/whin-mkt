import '../../f/forms-public.css';
import '../events-public.css';
import { Card, EmptyState, StatusChip } from '@whinora/whin-ui';
import type { Metadata } from 'next';
import { EventRegistration } from '@/components/events/event-public';
import { WhinUiProviders } from '@/components/whin-ui-providers';
import { type MessageKey, MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import { directionOf, isLocale, type Locale } from '@/i18n/locale-basics';
import { translator } from '@/i18n/translate';
import { STATE_TONE, keyOf } from '@/lib/events';
import { loadPublicEvent } from '@/lib/public-form-server';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false, follow: false } };

/**
 * An event's hosted page (M14-01, WD-189): /e/<public key>?lang=&utm_…, no sign-in. What, when
 * (in the event's own time zone), where (never the join link), and the registration form.
 */
export default async function EventPage(props: { params: Promise<{ key: string }>; searchParams: Promise<{ lang?: string }> }) {
  const [{ key }, { lang }] = await Promise.all([props.params, props.searchParams]);
  const event = await loadPublicEvent(key, lang);
  const shown: Locale = event?.language ?? (isLocale(lang) ? lang : 'en');
  const t = translator(MESSAGES[shown]);
  return (
    <main className="form-page" lang={shown} dir={directionOf(shown)}>
      <div className="form-sheet">
        {event ? (
          <I18nProvider locale={shown} messages={MESSAGES[shown]}>
            <WhinUiProviders>
              <p className="form-brand">{event.brand}</p>
              <header className="event-hero">
                <StatusChip tone={STATE_TONE[event.state]}>{t(`events.publicState.${keyOf(event.state)}` as MessageKey)}</StatusChip>
                <h1>{event.title}</h1>
                <dl className="event-facts">
                  <div>
                    <dt>{t('events.public.when')}</dt>
                    <dd>{event.when}</dd>
                  </div>
                  <div>
                    <dt>{t('events.public.where')}</dt>
                    <dd>{event.type === 'online' ? t('events.public.online') : [event.venueName, event.venueAddress].filter(Boolean).join(', ') + (event.type === 'hybrid' ? ` · ${t('events.public.orOnline')}` : '')}</dd>
                  </div>
                  {event.placesLeft !== null && (
                    <div>
                      <dt>{t('events.public.places')}</dt>
                      <dd>{t('events.public.placesLeft', { count: event.placesLeft })}</dd>
                    </div>
                  )}
                </dl>
                {event.description && <p className="event-description">{event.description}</p>}
                {event.state === 'waitlist' && <p className="muted">{t('events.public.waitlistNote')}</p>}
                {event.type !== 'in_person' && <p className="muted">{t('events.public.linkNote')}</p>}
              </header>
              {event.languages.length > 1 && (
                <nav className="event-languages" aria-label={t('events.public.languages')}>
                  {event.languages.map((language) => (
                    <a key={language} href={`/e/${encodeURIComponent(key)}?lang=${language}`} aria-current={language === event.language ? 'true' : undefined} lang={language}>
                      {t(`events.languageNative.${keyOf(language)}` as MessageKey)}
                    </a>
                  ))}
                </nav>
              )}
              <Card>
                <EventRegistration event={event} />
              </Card>
            </WhinUiProviders>
          </I18nProvider>
        ) : (
          <Card>
            <EmptyState icon="warning" title={t('events.public.missingTitle')} text={t('events.public.missingText')} />
          </Card>
        )}
      </div>
    </main>
  );
}
