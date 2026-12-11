// M20-05: the messages of the channels kept in channels.messages (RCS now; voice and direct mail
// next): made after the Compliance guard and the Send Governor, moved on by the provider's signed
// webhooks (each event id once) or, in practice mode, by "Simulate"; each status a person should see
// goes on the contact's timeline and into the event log (<channel>.<status>). A STOP reply withdraws
// the channel's consent at once. A failed or unreachable message asks for its fallback (M20-12).
import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { mocksAllowed } from '../../mocks.js';
import type pg from 'pg';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { JobsService } from '../../background/jobs.service.js';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { AuditService, SYSTEM } from '../audit/audit.service.js';
import { isUuid } from '../contacts/contact-input.js';
import { ConsentService } from '../contacts/consent.service.js';
import { ContactEventsService, type EventType } from '../contacts/contact-events.service.js';
import { NO_COMPANY } from '../email/channels.service.js';
import { checkLimits } from '../identity/request-limits.js';
import { can, type CompanyContext } from '../identity/session-context.js';
import { requestFallback } from '../messaging/fallback-request.js';
import { companyActive } from '../platform/site-settings.js';
import type { OtherChannel } from './channel-adapters.js';
import { ChannelProvidersService, type ProviderRow } from './channel-providers.service.js';

export type ChannelStatus = 'blocked' | 'queued' | 'sent' | 'delivered' | 'read' | 'replied' | 'failed' | 'ringing' | 'answered' | 'no_answer' | 'busy' | 'completed' | 'rendered' | 'mailed' | 'in_transit' | 'returned' | 'cancelled';

export type ChannelMessageRow = {
  id: string;
  tenant_id: string;
  brand_id: string;
  channel: OtherChannel;
  provider_id: string | null;
  provider: string;
  contact_id: string | null;
  kind: 'test' | 'campaign';
  category: string;
  status: ChannelStatus;
  content: Record<string, unknown>;
  details: Record<string, unknown>;
  compliance: Record<string, unknown> | null;
  provider_message_id: string | null;
  failure: string | null;
  created_at: Date;
  updated_at: Date;
};

/** One thing a provider reported (a webhook) or practice mode simulated. */
export type ChannelEvent = {
  eventId: string;
  /** The provider's message id, or ours (practice), or a person's number (a reply). */
  providerMessageId?: string | null;
  messageId?: string | null;
  phone?: string | null;
  status?: ChannelStatus;
  details?: Record<string, unknown>;
  /** A reply that says STOP (or a key press that stops calls): the channel's consent is withdrawn. */
  stop?: boolean;
  at?: Date | null;
};

export type WebhookOutcome = { answer: Record<string, unknown>; events: ChannelEvent[] };
export type WebhookHandler = (row: ProviderRow, raw: Buffer, headers: Record<string, string | undefined>, now: Date) => WebhookOutcome | null | Promise<WebhookOutcome | null>;
/** What a channel does after a status changed (voice: a lead for key 1). Runs inside the transaction. */
export type StatusHook = (client: pg.PoolClient, message: ChannelMessageRow, event: ChannelEvent) => Promise<void>;
/** Practice mode: what "Simulate …" means on this channel (null: not an event of this channel). */
export type Simulator = (body: Record<string, unknown>, message: ChannelMessageRow) => Omit<ChannelEvent, 'eventId'> | null;

/** Higher replaces lower; a final status is never replaced (a late "delivered" after "read" is ignored). */
const RANK: Record<ChannelStatus, number> = {
  blocked: 100, cancelled: 100, queued: 0, sent: 10, ringing: 15, rendered: 12, mailed: 14, in_transit: 16, delivered: 20, answered: 25, read: 30, replied: 40,
  no_answer: 90, busy: 90, completed: 95, failed: 90, returned: 95,
};
const FINAL: readonly ChannelStatus[] = ['blocked', 'cancelled', 'failed', 'no_answer', 'busy', 'completed', 'returned'];

/** The statuses a person sees on the timeline (and the event log: <channel>.<status>). */
const TIMELINE: Partial<Record<OtherChannel, Partial<Record<ChannelStatus, EventType>>>> = {
  rcs: { sent: 'message_sent', delivered: 'message_delivered', read: 'message_read', replied: 'message_replied', failed: 'message_failed' },
  voice: { completed: 'call_completed', no_answer: 'call_completed', busy: 'call_completed', failed: 'call_completed' },
  mail: { mailed: 'message_sent', delivered: 'message_delivered', returned: 'message_returned' },
};
export const CONSENT_PURPOSE: Record<OtherChannel, 'rcs' | 'calls' | 'postal'> = { rcs: 'rcs', voice: 'calls', mail: 'postal' };

export const messageView = (row: ChannelMessageRow, contactName: string | null = null) => ({
  id: row.id,
  channel: row.channel,
  provider: row.provider,
  kind: row.kind,
  category: row.category,
  status: row.status,
  contactId: row.contact_id,
  contactName,
  content: row.content,
  details: row.details,
  failure: row.failure,
  compliance: row.compliance,
  createdAt: row.created_at.toISOString(),
  updatedAt: row.updated_at.toISOString(),
});

@Injectable()
export class ChannelMessagesService {
  private readonly webhooks = new Map<OtherChannel, WebhookHandler>();
  private readonly hooks = new Map<OtherChannel, StatusHook>();
  private readonly simulators = new Map<OtherChannel, Simulator>();

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ConsentService) private readonly consent: ConsentService,
    @Inject(ContactEventsService) private readonly contactEvents: ContactEventsService,
    @Inject(JobsService) private readonly jobs: JobsService,
    @Inject(ChannelProvidersService) private readonly providers: ChannelProvidersService,
  ) {}

  registerWebhook(channel: OtherChannel, handler: WebhookHandler): void {
    this.webhooks.set(channel, handler);
  }

  onStatus(channel: OtherChannel, hook: StatusHook): void {
    this.hooks.set(channel, hook);
  }

  registerSimulator(channel: OtherChannel, simulator: Simulator): void {
    this.simulators.set(channel, simulator);
  }

  /** A new message (after the guard), audited as a send. */
  async create(
    client: pg.PoolClient,
    input: { brandId: string; channel: OtherChannel; provider: ProviderRow | null; contactId: string | null; kind: 'test' | 'campaign'; category: string; status: ChannelStatus; content: Record<string, unknown>; compliance: Record<string, unknown> | null; failure?: string | null; createdBy: string | null; label: string },
  ): Promise<ChannelMessageRow> {
    const row = (
      await client.query<ChannelMessageRow>(
        `INSERT INTO channels.messages (brand_id, channel, provider_id, provider, contact_id, kind, category, status, content, compliance, failure, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING *`,
        [input.brandId, input.channel, input.provider?.id ?? null, input.provider?.provider ?? 'none', input.contactId, input.kind, input.category, input.status, JSON.stringify(input.content), input.compliance ? JSON.stringify(input.compliance) : null, input.failure ?? null, input.createdBy],
      )
    ).rows[0]!;
    await this.audit.record(client, { action: 'send', actor: input.createdBy ? undefined : SYSTEM, record: { type: 'channel_message', id: row.id, label: input.label }, after: { channel: row.channel, provider: row.provider, kind: row.kind, category: row.category, status: row.status, contactId: row.contact_id, failure: row.failure } });
    return row;
  }

  /** The provider took it (its id) or refused it (the reason: the message failed). */
  async sent(client: pg.PoolClient, row: ChannelMessageRow, outcome: { ok: true; id: string } | { ok: false; failure: string }, at: Date): Promise<ChannelMessageRow> {
    if (outcome.ok) {
      await client.query('UPDATE channels.messages SET provider_message_id = $2 WHERE id = $1', [row.id, outcome.id]);
      return this.setStatus(client, { ...row, provider_message_id: outcome.id }, { eventId: `sent:${row.id}`, status: 'sent', at });
    }
    await client.query('UPDATE channels.messages SET failure = $2 WHERE id = $1', [row.id, outcome.failure.slice(0, 300)]);
    return this.setStatus(client, { ...row, failure: outcome.failure }, { eventId: `failed:${row.id}`, status: 'failed', details: { failure: outcome.failure }, at });
  }

  /** Moves a message on (never back), writes the timeline, withdraws consent on STOP, asks for a fallback on failure. */
  async setStatus(client: pg.PoolClient, row: ChannelMessageRow, event: ChannelEvent): Promise<ChannelMessageRow> {
    const status = event.status ?? row.status;
    const at = event.at ?? new Date();
    let current = row;
    const moves = status !== row.status && !FINAL.includes(row.status) && RANK[status] >= RANK[row.status];
    if (moves || event.details) {
      current = (
        await client.query<ChannelMessageRow>(`UPDATE channels.messages SET status = $2, details = details || $3::jsonb, updated_at = now() WHERE id = $1 RETURNING *`, [row.id, moves ? status : row.status, JSON.stringify(event.details ?? {})])
      ).rows[0]!;
    }
    if (moves && current.contact_id) {
      const type = TIMELINE[row.channel]?.[status];
      if (type) {
        const summary: Record<string, string | number | boolean | null> = { message: row.id, status };
        for (const [name, value] of Object.entries(event.details ?? {})) if (['digit', 'duration', 'failure', 'postback'].includes(name) && (typeof value === 'string' || typeof value === 'number')) summary[name] = value;
        await this.contactEvents.record(client, { contactId: current.contact_id, type, channel: row.channel, occurredAt: at, source: `${row.channel}_provider`, summary });
      }
    }
    if (event.stop && current.contact_id) {
      await this.consent.record(client, { contactId: current.contact_id, purpose: CONSENT_PURPOSE[row.channel], status: 'withdrawn', source: 'stop_keyword', proof: `${row.channel.toUpperCase()} reply / key press to message ${row.id}`.slice(0, 1000), recordedBy: null });
    }
    if (moves || event.details) await this.hooks.get(row.channel)?.(client, current, event);
    if (moves && status === 'failed') {
      const unreachable = /not_capable|not_reachable/.test(current.failure ?? String(event.details?.failure ?? ''));
      await requestFallback(client, this.jobs, current.tenant_id, { id: current.id, brandId: current.brand_id, channel: current.channel }, unreachable ? 'unreachable' : 'failed');
    }
    return current;
  }

  /** POST /v1/channels/webhooks/:providerId: signed by the provider; each event id once. */
  async receive(providerId: string, raw: Buffer, headers: Record<string, string | undefined>, clientIp: string | null, now = new Date()) {
    if (clientIp) await checkLimits(this.database.pool, [{ key: `channels-webhook-ip:${clientIp}`, max: 600, seconds: 60 }]);
    if (!isUuid(providerId)) throw new ApiError(401, 'webhook_signature_invalid');
    const tenantId = (await this.database.inTenant(NO_COMPANY, (client) => client.query<{ id: string | null }>('SELECT channels.provider_company($1) AS id', [providerId]))).rows[0]?.id;
    if (!tenantId) throw new ApiError(401, 'webhook_signature_invalid');
    if (!(await companyActive(this.database.pool, tenantId))) throw ApiError.notFound();
    const row = await this.database.inTenant(tenantId, async (client) => (await client.query<ProviderRow>('SELECT * FROM channels.providers WHERE id = $1', [providerId])).rows[0]!);
    const handler = this.webhooks.get(row.channel);
    const outcome = handler ? await handler(row, raw, headers, now) : null;
    if (!outcome) throw new ApiError(401, 'webhook_signature_invalid');
    let applied = 0;
    for (const event of outcome.events) if (await this.apply(tenantId, row, event)) applied += 1;
    return { ...outcome.answer, received: outcome.events.length, applied };
  }

  /** One event: once per event id; the message by its provider id, ours, or the person's number. */
  async apply(tenantId: string, provider: ProviderRow, event: ChannelEvent): Promise<boolean> {
    return this.database.inTenant(tenantId, async (client) => {
      const message = await this.find(client, provider, event);
      const fresh = await client.query(`INSERT INTO channels.provider_events (provider_id, event_id, type, message_id) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`, [provider.id, event.eventId.slice(0, 200), (event.status ?? 'event').slice(0, 40), message?.id ?? null]);
      if (!fresh.rowCount || !message) return false;
      await this.setStatus(client, message, event);
      return true;
    });
  }

  private async find(client: pg.PoolClient, provider: ProviderRow, event: ChannelEvent): Promise<ChannelMessageRow | null> {
    if (event.messageId && isUuid(event.messageId)) {
      const own = (await client.query<ChannelMessageRow>('SELECT * FROM channels.messages WHERE id = $1 AND provider_id = $2', [event.messageId, provider.id])).rows[0];
      if (own) return own;
    }
    if (event.providerMessageId) {
      const theirs = (await client.query<ChannelMessageRow>('SELECT * FROM channels.messages WHERE provider_id = $1 AND provider_message_id = $2', [provider.id, event.providerMessageId])).rows[0];
      if (theirs) return theirs;
    }
    if (event.phone) {
      // A reply: the latest message of this set-up to a person with that number.
      const digits = event.phone.replace(/[^\d]/g, '');
      return (
        (
          await client.query<ChannelMessageRow>(
            `SELECT m.* FROM channels.messages m JOIN contacts.contacts c ON c.id = m.contact_id
              WHERE m.provider_id = $1 AND regexp_replace(coalesce(c.phone, ''), '[^0-9]', '', 'g') = $2 AND m.status NOT IN ('blocked', 'cancelled')
              ORDER BY m.created_at DESC LIMIT 1`,
            [provider.id, digits],
          )
        ).rows[0] ?? null
      );
    }
    return null;
  }

  /** GET /v1/channels/:channel/messages?brandId=: the brand's last 20 messages. */
  async recent(company: CompanyContext, channel: OtherChannel, brandId: string) {
    return this.database.inTenant(company.tenantId, async (client) => {
      await this.providers.brand(client, company, brandId);
      const { rows } = await client.query<ChannelMessageRow & { contact_name: string | null }>(
        `SELECT m.*, c.display_name AS contact_name FROM channels.messages m LEFT JOIN contacts.contacts c ON c.id = m.contact_id
          WHERE m.brand_id = $1 AND m.channel = $2 ORDER BY m.created_at DESC LIMIT 20`,
        [brandId, channel],
      );
      return { items: rows.map((row) => messageView(row, row.contact_name)) };
    });
  }

  /** The message, for its own channel's screens (brand visibility checked). */
  async message(client: pg.PoolClient, company: CompanyContext, id: string): Promise<ChannelMessageRow> {
    if (!isUuid(id)) throw ApiError.notFound();
    const row = (await client.query<ChannelMessageRow>('SELECT * FROM channels.messages WHERE id = $1', [id])).rows[0];
    if (!row || (company.brandIds && !company.brandIds.includes(row.brand_id))) throw ApiError.notFound();
    return row;
  }

  /** POST /v1/channels/messages/:id/simulate (practice mode only): what the provider would report. */
  async simulate(company: CompanyContext, id: string, body: unknown) {
    if (!mocksAllowed(this.config)) throw ApiError.notFound();
    if (!can(company, 'sends:send')) throw ApiError.forbidden();
    const input = body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
    return this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.message(client, company, id);
      const provider = row.provider_id ? (await client.query<ProviderRow>('SELECT * FROM channels.providers WHERE id = $1', [row.provider_id])).rows[0] : null;
      if (provider?.mode === 'live') throw new ApiError(409, 'messaging_mock_only');
      if (row.status === 'blocked') throw new ApiError(409, 'channel_message_blocked');
      const event = this.simulators.get(row.channel)?.(input, row);
      if (!event) throw ApiError.invalidFields([{ field: 'event', code: 'invalid_choice' }]);
      const updated = await this.setStatus(client, row, { ...event, eventId: `simulated:${randomUUID()}` });
      return messageView(updated);
    });
  }
}
