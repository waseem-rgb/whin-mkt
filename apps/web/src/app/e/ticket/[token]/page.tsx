import '../../../f/forms-public.css';
import '../../events-public.css';
import { Amount, Card, EmptyState, QrFigure, StatusChip, SupportBanner } from '@whinora/whin-ui';
import type { Metadata } from 'next';
import { TicketCancelButton, TicketPayButton } from '@/components/events/event-public';
import { WhinUiProviders } from '@/components/whin-ui-providers';
import { type MessageKey, MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import { directionOf, isLocale, type Locale } from '@/i18n/locale-basics';
import { translator } from '@/i18n/translate';
import { amountDigits } from '@/i18n/format';
import { groupingOf, svgDataUrl, keyOf } from '@/lib/events';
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
  const tone = ticket?.status === 'confirmed' && !ticket.eventCancelled ? 'success' : ticket?.status === 'waitlisted' || ticket?.status === 'pending_payment' ? 'warning' : 'neutral';
  const order = ticket?.order ?? null;
  const money = (amount: string) => (order ? <Amount value={amountDigits(amount, order.currency, groupingOf(order.currency))} currency={order.currency} /> : null);
  const holdUntil = ticket?.holdExpiresAt ? new Intl.DateTimeFormat(shown === 'ar' ? 'ar-AE-u-nu-latn' : shown === 'hi' ? 'hi-IN-u-nu-latn' : 'en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: ticket.timeZone }).format(new Date(ticket.holdExpiresAt)) : '';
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
                  {ticket.ticket && (
                    <div>
                      <dt>{t('events.ticket.ticket')}</dt>
                      <dd>{ticket.ticket.name}</dd>
                    </div>
                  )}
                </dl>
              </header>
              {ticket.status === 'pending_payment' && (
                <Card title={t('events.ticket.payTitle')}>
                  <div className="event-ticket">
                    {order && <p className="event-pay-total">{money(order.total)}</p>}
                    <p className="muted">{ticket.canPay ? t('events.ticket.payHeld', { time: holdUntil }) : t('events.ticket.payExpired')}</p>
                    {order?.status === 'failed' && <SupportBanner title={t('events.ticket.payFailedTitle')} text={t('events.ticket.payFailedText')} />}
                    {ticket.canPay && <TicketPayButton token={token} language={shown} />}
                  </div>
                </Card>
              )}
              {order && ticket.receiptUrl && (
                <Card title={t('events.ticket.paymentTitle')}>
                  <div className="event-ticket">
                    <p>
                      {t(`events.order.${keyOf(order.status)}` as MessageKey)} · {money(order.total)}
                    </p>
                    {order.refunded !== '0.00' && order.refunded !== '0' && Number(order.refunded) > 0 && <p className="muted">{t('events.ticket.refunded', { amount: `${order.currency} ${amountDigits(order.refunded, order.currency, groupingOf(order.currency))}` })}</p>}
                    <a className="btn btn-outline" href={ticket.receiptUrl} download>
                      {t('events.ticket.receipt')}
                    </a>
                  </div>
                </Card>
              )}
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
                    <a className="btn btn-primary" href={ticket.joinUrl} target="_blank" rel="noopener noreferrer">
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
                    <a className="btn btn-outline" href={ticket.calendar.google} target="_blank" rel="noopener noreferrer">
                      {t('events.ticket.google')}
                    </a>
                    <a className="btn btn-outline" href={ticket.calendar.outlook} target="_blank" rel="noopener noreferrer">
                      {t('events.ticket.outlook')}
                    </a>
                    <a className="btn btn-outline" href={ticket.calendar.ics} download="invite.ics">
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
