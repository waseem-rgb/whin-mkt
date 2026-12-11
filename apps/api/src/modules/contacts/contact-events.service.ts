import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';

/** The event types so far. Later modules add theirs (one line); the database takes any code. */
export const EVENT_TYPES = [
  'message_sent',
  'message_delivered',
  'message_opened',
  'message_clicked',
  // M20: the other message statuses a provider reports (event log: <channel>.<status>), and a voice call's end.
  'message_failed',
  'message_read',
  'message_replied',
  'message_bounced',
  'message_complained',
  'message_returned',
  'message_shown',
  'message_dismissed',
  'call_completed',
  'page_visit',
  'form_submitted',
  'purchase',
  'consent_changed',
  'note',
  'crm_synced',
  'merged',
  // M21-04: merged into another contact (on the other person's timeline); a merge undone (both).
  'merged_into',
  'unmerged',
  'created',
  // M01-02, M01-05: added or updated by an import; a rights request about the person.
  'imported',
  'privacy_request',
  // M01-06: joined or left a dynamic segment (written by SegmentsService; journeys' "segment join").
  'segment_joined',
  'segment_left',
  // M06-04: the address was put on the email suppression list (bounce, complaint, unsubscribe, by hand).
  'email_suppressed',
  // M08-04: the contact's lead score crossed the MQL threshold.
  'lead_mql',
  // M08-09: a lead came in from a webhook, Zapier / Make, a CSV upload or WhatsApp.
  'lead_received',
  // M11-01: a known visitor's page views and custom events on the brand's site (site script).
  'page_view',
  'site_event',
  // M14-01, M14-03: registered for an event (or moved up from its waitlist), cancelled, checked in.
  'event_registered',
  'event_cancelled',
  'event_checked_in',
  // M14-04: after the event ended: came (checked in, or marked by the team) or did not come.
  'event_attended',
  'event_no_show',
  // M15-01: money given back on a purchase (its points are reversed); M15-02, M15-03: loyalty.
  'purchase_refunded',
  'loyalty_reward_redeemed',
  'loyalty_tier_changed',
  'referral_signed_up',
  // M16-01: an order reached the customer (the after-delivery survey trigger); a survey answered.
  'order_delivered',
  'survey_answered',
  // M22: a connector linked an existing person; a CRM deal moved; a store checkout left; payments; support tickets.
  'connector_linked',
  'deal_stage_changed',
  'checkout_abandoned',
  'payment_received',
  'payment_failed',
  'ticket_opened',
  'ticket_solved',
] as const;
export type EventType = (typeof EVENT_TYPES)[number];

/** What a module reports. No message bodies: a summary (subject, page, form, order number). */
export type ContactEventInput = {
  contactId: string;
  type: EventType;
  occurredAt?: Date | string;
  channel?: string | null;
  summary?: Record<string, string | number | boolean | null>;
  source?: string;
  /** Purchases: the amount as a decimal string, with its currency (never a float). */
  amount?: { amount: string; currency: string } | null;
  actorId?: string | null;
};

export type ContactEvent = {
  id: string;
  type: string;
  occurredAt: string;
  channel: string | null;
  summary: Record<string, unknown>;
  source: string;
  amount: { amount: string; currency: string } | null;
};

type EventRow = {
  id: string;
  seq: string;
  type: string;
  occurred_at: Date;
  channel: string | null;
  summary: Record<string, unknown>;
  source: string;
  amount: string | null;
  currency: string | null;
};

const MONEY = /^\d{1,14}(\.\d{1,4})?$/;

/**
 * M01-01: a contact's timeline (messages, visits, forms, purchases, consent changes, notes).
 * Append-only. Modules call `record(client, event)` inside their own company transaction.
 */
@Injectable()
export class ContactEventsService {
  constructor(@Inject(Database) private readonly database: Database) {}

  async record(client: pg.PoolClient, event: ContactEventInput): Promise<string> {
    if (event.amount && (!MONEY.test(event.amount.amount) || !/^[A-Z]{3}$/.test(event.amount.currency))) {
      throw ApiError.invalidFields([{ field: 'amount', code: 'field_invalid' }]);
    }
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO contacts.events (contact_id, type, occurred_at, channel, summary, source, amount, currency, actor_id)
       VALUES ($1, $2, coalesce($3::timestamptz, now()), $4, $5, $6, $7, $8, $9) RETURNING id`,
      [
        event.contactId,
        event.type,
        event.occurredAt ? new Date(event.occurredAt).toISOString() : null,
        event.channel ?? null,
        JSON.stringify(event.summary ?? {}),
        event.source ?? 'manual',
        event.amount?.amount ?? null,
        event.amount?.currency ?? null,
        event.actorId ?? null,
      ],
    );
    return rows[0]!.id;
  }

  /** Recorded in its own company transaction (for callers outside one). */
  recordIn(tenantId: string, event: ContactEventInput): Promise<string> {
    return this.database.inTenant(tenantId, (client) => this.record(client, event));
  }

  /** Newest first, `limit` at a time. */
  async list(client: pg.PoolClient, contactId: string, page: { limit?: number; cursor?: string | null } = {}) {
    const limit = Math.min(Math.max(page.limit ?? 50, 1), 200);
    const params: unknown[] = [contactId];
    let after = '';
    if (page.cursor && /^\d{1,18}$/.test(page.cursor)) {
      params.push(page.cursor);
      after = `AND seq < $${params.length}::bigint`;
    }
    params.push(limit + 1);
    const { rows } = await client.query<EventRow>(
      `SELECT id, seq, type, occurred_at, channel, summary, source, amount::text AS amount, currency
         FROM contacts.events WHERE contact_id = $1 ${after}
        ORDER BY seq DESC LIMIT $${params.length}`,
      params,
    );
    const shown = rows.slice(0, limit);
    return {
      items: shown.map(
        (row): ContactEvent => ({
          id: row.id,
          type: row.type,
          occurredAt: row.occurred_at.toISOString(),
          channel: row.channel,
          summary: row.summary,
          source: row.source,
          amount: row.amount && row.currency ? { amount: trimAmount(row.amount), currency: row.currency } : null,
        }),
      ),
      nextCursor: rows.length > limit ? shown.at(-1)!.seq : null,
    };
  }
}

/** "1499.0000" → "1499.00" (two decimals at least, no float). */
export function trimAmount(value: string): string {
  const [whole, fraction = ''] = value.split('.');
  const kept = fraction.replace(/0+$/, '');
  return `${whole}.${kept.padEnd(2, '0')}`;
}
