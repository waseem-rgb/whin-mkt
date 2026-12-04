import '../../../f/forms-public.css';
import '../../events-public.css';
import { buttonClass, Card, EmptyState, QrFigure, StatusChip, SupportBanner } from '@whinora/whin-ui';
import type { Metadata } from 'next';
import { TicketCancelButton } from '@/components/events/event-public';
import { WhinUiProviders } from '@/components/whin-ui-providers';
import { type MessageKey, MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import { directionOf, isLocale, type Locale } from '@/i18n/locale-basics';
import { translator } from '@/i18n/translate';
import { svgDataUrl, keyOf } from '@/lib/events';
import { loadPublicTicket } from '@/lib/public-form-server';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' };

/**
 * A registrant's own page (M14-01, M14-03): /e/ticket/<signed token> from the email. The QR (an
 * in-person place), the join link (an online place), calendar links, and "I can't come".
 */
export default async function TicketPage(props: { params: Promise<{ token: string }>; searchParams: Promise<{ lang?: string }> }) {
  const [{ token }, { lang }] = await Promise.all([props.params, props.searchParams]);
  const ticket = await loadPublicTicket(token, lang);
  const shown: Locale = ticket?.language ?? (isLocale(lang) ? lang : 'en');
  const t = translator(MESSAGES[shown]);
  const tone = ticket?.status === 'confirmed' && !ticket.eventCancelled ? 'success' : ticket?.status === 'waitlisted' ? 'warning' : 'neutral';
  return (
    <main className="form-page" lang={shown} dir={directionOf(shown)}>
      <div className="form-sheet">
        {ticket ? (
          <I18nProvider locale={shown} messages={MESSAGES[shown]}>
            <WhinUiProviders>
              <p className="form-brand">{ticket.brand}</p>
              <header className="event-hero">
                <StatusChip tone={tone}>{t(ticket.eventCancelled ? 'events.ticket.eventCancelled' : (`events.ticket.status.${keyOf(ticket.status)}` as MessageKey))}</StatusChip>
                <h1>{ticket.title}</h1>
                <p>{t('events.ticket.hello', { name: ticket.firstName })}</p>
                <dl className="event-facts">
                  <div>
                    <dt>{t('events.public.when')}</dt>
                    <dd>{ticket.when}</dd>
                  </div>
                  <div>
                    <dt>{t('events.public.where')}</dt>
                    <dd>{ticket.mode === 'online' ? t('events.public.online') : [ticket.venueName, ticket.venueAddress].filter(Boolean).join(', ')}</dd>
                  </div>
                </dl>
              </header>
              {ticket.qr && (
                <Card title={t('events.ticket.qrTitle')}>
                  <div className="event-ticket">
                    <QrFigure className="event-qr" src={svgDataUrl(ticket.qr.svg)} alt={t('events.ticket.qrAlt')} caption={<span className="ltr event-code">{ticket.qr.code}</span>} />
                    <p className="muted">{ticket.checkedInAt ? t('events.ticket.checkedIn') : t('events.ticket.qrHelp')}</p>
                  </div>
                </Card>
              )}
              {ticket.joinUrl && (
                <Card title={t('events.ticket.joinTitle')}>
                  <div className="event-ticket">
                    <a className={buttonClass('primary')} href={ticket.joinUrl} target="_blank" rel="noopener noreferrer">
                      {t('events.ticket.join')}
                    </a>
                    <p className="muted">{t('events.ticket.joinHelp')}</p>
                  </div>
                </Card>
              )}
              {ticket.status === 'waitlisted' && <SupportBanner title={t('events.ticket.waitlistTitle')} text={t('events.ticket.waitlistText')} />}
              {ticket.calendar && (
                <Card title={t('events.ticket.calendarTitle')}>
                  <div className="event-links">
                    <a className={buttonClass()} href={ticket.calendar.google} target="_blank" rel="noopener noreferrer">
                      {t('events.ticket.google')}
                    </a>
                    <a className={buttonClass()} href={ticket.calendar.outlook} target="_blank" rel="noopener noreferrer">
                      {t('events.ticket.outlook')}
                    </a>
                    <a className={buttonClass()} href={ticket.calendar.ics} download="invite.ics">
                      {t('events.ticket.ics')}
                    </a>
                  </div>
                </Card>
              )}
              {ticket.canCancel && <TicketCancelButton token={token} language={shown} />}
              <p className="event-back">
                <a href={`${ticket.eventUrl}?lang=${shown}`}>{t('events.ticket.eventPage')}</a>
              </p>
            </WhinUiProviders>
          </I18nProvider>
        ) : (
          <Card>
            <EmptyState icon="warning" title={t('events.ticket.missingTitle')} text={t('events.ticket.missingText')} />
          </Card>
        )}
      </div>
    </main>
  );
}
