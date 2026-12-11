'use client';

import { Card, EmptyState, StatusChip } from '@whinora/whin-ui';
import { formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { type ContactTickets, PRIORITY_KEYS, TICKET_STATUS_KEYS, TICKET_TONES } from '@/lib/connectors';

/** M22-05: the person's open and waiting support tickets (Zendesk, Freshdesk, Intercom). */
export function OpenTicketsCard(props: { data: ContactTickets; timeZone: string }) {
  const { t } = useI18n();
  const { items, solvedLast90Days } = props.data;
  return (
    <Card title={t('hub.tickets.title')} icon="help">
      {items.length === 0 ? (
        <EmptyState icon="check" title={t('hub.tickets.none')} />
      ) : (
        <ul className="hub-tickets">
          {items.map((ticket) => (
            <li key={`${ticket.provider}:${ticket.id}`} className="hub-ticket">
              <span className="hub-ticket-subject">
                <strong>{ticket.subject}</strong>
                <span className="hub-ticket-meta">
                  {t('hub.tickets.meta', { provider: ticket.providerName, id: ticket.id, opened: formatDateTime(t, ticket.openedAt, props.timeZone) })}
                </span>
              </span>
              <span className="hub-ticket-chips">
                {ticket.priority && <StatusChip tone={ticket.priority === 'urgent' || ticket.priority === 'high' ? 'warning' : 'neutral'}>{t(PRIORITY_KEYS[ticket.priority])}</StatusChip>}
                <StatusChip tone={TICKET_TONES[ticket.status]}>{t(TICKET_STATUS_KEYS[ticket.status])}</StatusChip>
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="hub-ticket-meta">{t('hub.tickets.solved', { count: solvedLast90Days })}</p>
    </Card>
  );
}
