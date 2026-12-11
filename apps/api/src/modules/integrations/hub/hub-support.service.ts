// M22-05: support tickets from Zendesk, Freshdesk and Intercom. A ticket is kept once per provider
// id with a short state (status, subject, priority, times); its person sees "Opened a support
// ticket" once and "Support ticket solved" when it is solved or closed; the contact page lists the
// person's open tickets. A ticket never makes a person (only someone already known is linked), and
// its messages are never read or kept.
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { Database } from '../../../database/database.js';
import { ApiError } from '../../../errors/api-error.js';
import { isUuid } from '../../contacts/contact-input.js';
import type { CompanyContext } from '../../identity/session-context.js';
import type { RemoteRecord } from './connector-client.js';
import { type ApplyContext, type Counts, HubRecordsService, pathValue, timeOf } from './hub-records.service.js';

export type TicketStatus = 'open' | 'pending' | 'solved' | 'closed';
type Ticket = { id: string; subject: string; status: TicketStatus; priority: 'low' | 'normal' | 'high' | 'urgent' | null; email: string | null; phone: string | null; personId: string | null; openedAt: Date; updatedAt: Date };

const asObject = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const unix = (value: unknown, fallback: Date) => (typeof value === 'number' && Number.isFinite(value) ? new Date(value * 1000) : timeOf(value, fallback));
const PRIORITIES = ['low', 'normal', 'high', 'urgent'] as const;
const priorityOf = (value: unknown): Ticket['priority'] => {
  if (typeof value === 'number') return PRIORITIES[Math.min(Math.max(value, 1), 4) - 1] ?? null;
  const text = String(value ?? '').toLowerCase();
  return text === 'medium' ? 'normal' : ((PRIORITIES as readonly string[]).includes(text) ? (text as Ticket['priority']) : null);
};
/** A subject is free text a customer typed: kept short, one line. */
const subjectOf = (value: unknown) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, 120) : '') || '—';

const READERS: Record<string, (data: Record<string, unknown>, id: string, now: Date) => Ticket | null> = {
  zendesk: (data, id, now) => {
    const status = String(data.status ?? '');
    const requester = asObject(data.requester);
    return {
      id,
      subject: subjectOf(data.subject),
      status: status === 'solved' ? 'solved' : status === 'closed' ? 'closed' : status === 'pending' || status === 'hold' ? 'pending' : 'open',
      priority: priorityOf(data.priority),
      email: pathValue(requester, 'email'),
      phone: pathValue(requester, 'phone'),
      personId: pathValue(data, 'requester_id'),
      openedAt: timeOf(data.created_at, now),
      updatedAt: timeOf(data.updated_at, now),
    };
  },
  freshdesk: (data, id, now) => {
    const code = Number(data.status);
    const requester = asObject(data.requester);
    return {
      id,
      subject: subjectOf(data.subject),
      status: code === 4 ? 'solved' : code === 5 ? 'closed' : code === 3 || code === 6 || code === 7 ? 'pending' : 'open',
      priority: priorityOf(data.priority),
      email: pathValue(requester, 'email'),
      phone: pathValue(requester, 'phone') ?? pathValue(requester, 'mobile'),
      personId: pathValue(data, 'requester_id'),
      openedAt: timeOf(data.created_at, now),
      updatedAt: timeOf(data.updated_at, now),
    };
  },
  intercom: (data, id, now) => {
    const state = String(data.ticket_state ?? '');
    const contacts = asObject(data.contacts).contacts;
    const first = asObject(Array.isArray(contacts) ? contacts[0] : null);
    return {
      id,
      subject: subjectOf(asObject(data.ticket_attributes)._default_title_),
      status: state === 'resolved' ? 'solved' : state === 'waiting_on_customer' ? 'pending' : 'open',
      priority: data.priority === 'priority' ? 'high' : null,
      email: pathValue(first, 'email'),
      phone: null,
      personId: pathValue(first, 'id'),
      openedAt: unix(data.created_at, now),
      updatedAt: unix(data.updated_at, now),
    };
  },
};

export type OpenTicket = { provider: string; providerName: string; id: string; subject: string; status: TicketStatus; priority: Ticket['priority']; openedAt: string; updatedAt: string };

@Injectable()
export class HubSupportService implements OnModuleInit {
  constructor(
    @Inject(HubRecordsService) private readonly records: HubRecordsService,
    @Inject(Database) private readonly database: Database,
  ) {}

  onModuleInit(): void {
    this.records.register('ticket', (context, items) => this.tickets(context, items));
  }

  private async tickets(context: ApplyContext, items: RemoteRecord[]): Promise<Counts> {
    const counts: Counts = { received: items.length, recorded: 0, updated: 0, unmatched: 0, skipped: 0 };
    const read = READERS[context.provider.id];
    for (const item of items) {
      const ticket = read?.(item.data, item.id, context.now);
      if (!ticket) {
        counts.skipped! += 1;
        continue;
      }
      // A ticket never makes a person: only someone already known is linked.
      const person = await this.records.person(context, ticket.personId, { email: ticket.email, phone: ticket.phone }, false);
      const kept = await this.records.keep(context, 'tickets', ticket.id, person.contactId, {
        subject: ticket.subject,
        status: ticket.status,
        priority: ticket.priority,
        openedAt: ticket.openedAt.toISOString(),
        updatedAt: ticket.updatedAt.toISOString(),
      });
      if (!person.contactId) {
        counts.unmatched! += 1;
        continue;
      }
      const was = typeof kept.before?.status === 'string' ? (kept.before.status as TicketStatus) : null;
      const done = ticket.status === 'solved' || ticket.status === 'closed';
      const summary = { ticket: ticket.id.slice(0, 60), subject: ticket.subject, priority: ticket.priority };
      if (!was) {
        await this.records.timeline(context, person.contactId, 'ticket_opened', summary, ticket.openedAt);
        await this.records.cdpEvent(context, `${context.provider.id}:ticket:${ticket.id}:opened`, 'Ticket Opened', person.contactId, { ticketId: ticket.id, priority: ticket.priority }, ticket.openedAt);
        counts.recorded! += 1;
      } else counts.updated! += 1;
      if (done && (was === null || (was !== 'solved' && was !== 'closed'))) {
        await this.records.timeline(context, person.contactId, 'ticket_solved', summary, ticket.updatedAt);
        await this.records.cdpEvent(context, `${context.provider.id}:ticket:${ticket.id}:solved:${ticket.updatedAt.getTime()}`, 'Ticket Solved', person.contactId, { ticketId: ticket.id }, ticket.updatedAt);
      }
    }
    return counts;
  }

  /** GET /v1/contacts/:id/tickets: the person's open and waiting tickets (newest change first). */
  async openTickets(company: CompanyContext, contactId: string): Promise<{ connected: boolean; items: OpenTicket[]; solvedLast90Days: number }> {
    if (!isUuid(contactId)) throw ApiError.notFound();
    return this.database.inTenant(company.tenantId, async (client) => {
      const params: unknown[] = [contactId];
      const scope = company.brandIds === null ? 'TRUE' : (params.push(company.brandIds), 'c.brand_ids && $2::uuid[]');
      const visible = await client.query(`SELECT 1 FROM contacts.contacts c WHERE c.id = $1 AND ${scope}`, params);
      if (!visible.rowCount) throw ApiError.notFound();
      const connected = (await client.query(`SELECT 1 FROM integrations.hub_connections WHERE provider IN ('zendesk', 'freshdesk', 'intercom') AND status IN ('connected', 'failed') LIMIT 1`)).rowCount! > 0;
      const { rows } = await client.query<{ provider: string; external_id: string; state: Record<string, unknown> }>(
        `SELECT h.provider, r.external_id, r.state FROM integrations.hub_records r JOIN integrations.hub_connections h ON h.id = r.connection_id
          WHERE r.contact_id = $1 AND r.object = 'tickets' AND h.provider IN ('zendesk', 'freshdesk', 'intercom')
          ORDER BY r.state->>'updatedAt' DESC`,
        [contactId],
      );
      const since = Date.now() - 90 * 86_400_000;
      const names: Record<string, string> = { zendesk: 'Zendesk', freshdesk: 'Freshdesk', intercom: 'Intercom' };
      const items: OpenTicket[] = [];
      let solved = 0;
      for (const row of rows) {
        const status = row.state.status as TicketStatus;
        if (status === 'open' || status === 'pending') {
          if (items.length < 20) {
            items.push({ provider: row.provider, providerName: names[row.provider] ?? row.provider, id: row.external_id, subject: String(row.state.subject ?? ''), status, priority: (row.state.priority as Ticket['priority']) ?? null, openedAt: String(row.state.openedAt), updatedAt: String(row.state.updatedAt) });
          }
        } else if (Date.parse(String(row.state.updatedAt)) >= since) solved += 1;
      }
      return { connected, items, solvedLast90Days: solved };
    });
  }
}
