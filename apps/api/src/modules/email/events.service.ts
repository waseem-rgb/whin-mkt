// M06-06: provider events (webhooks) in, normalised, stored once per provider event id, and fed to
// the same suppression list and consent ledger the rest of WHIN-MKT uses (M01-08, M06-04):
// - hard bounce → suppressed (hard_bounce); 3 soft bounces in 30 days → suppressed;
// - complaint → suppressed + consent "objected" for email (source email_provider);
// - unsubscribe → suppressed + consent "withdrawn" for email;
// - delivered, opened, clicked, deferred → stored only (M06-05 reports).
// No session: the config id in the address names the company; the provider's signature (or token)
// with that config's keys proves the sender. A replay of a stored event changes nothing.
import { Inject, Injectable, Logger } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { AuditService, SYSTEM } from '../audit/audit.service.js';
import { ConsentService } from '../contacts/consent.service.js';
import { ContactEventsService } from '../contacts/contact-events.service.js';
import { countCall, peekCalls, WEBHOOK_LIMITS } from '../integrations/webhook-limits.js';
import { checkAddress, pinnedGet } from '../integrations/url-policy.js';
import { type ConfigRow, ChannelsService, NO_COMPANY, secretContext } from './channels.service.js';
import { adapterFor } from './providers/registry.js';
import { mockAdapter } from './providers/smtp.js';
import type { NormalisedEvent, WebhookKeys } from './providers/types.js';
import { isMachineOpen } from './report-rules.js';
import { companyActive } from '../platform/site-settings.js';
import { ERASED_EMAIL, erasedValues } from '../contacts/tombstones.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const SOFT_BOUNCE_LIMIT = 3;
/** WD-39: a soft-bounced message is tried at most 3 times (the send and 2 retries), waiting 15 then 60 minutes. */
export const MAX_ATTEMPTS = 3;
export const RETRY_MINUTES = [15, 60] as const;
/** WD-39: a soft bounce is retried only while the message's first send is this recent; later it is only recorded. */
export const SOFT_BOUNCE_RETRY_WINDOW_HOURS = 24;
export const SUPPRESSION_REASONS = ['hard_bounce', 'soft_bounce_repeated', 'complaint', 'unsubscribe', 'manual'] as const;
export type SuppressionReason = (typeof SUPPRESSION_REASONS)[number];
type MessageRow = { id: string; attempts: number; status: string; outcome: string | null; recent: boolean };

/** A recipient row as events see it; "recent" = first sent within the retry window (its hours in parameter `hours`). */
const messageColumns = (hours: string) => `id, attempts, status, outcome, coalesce(coalesce(first_sent_at, sent_at) > now() - make_interval(hours => ${hours}::int), false) AS recent`;

/** Serialises work about one address in a company (soft-bounce counting, one suppression). */
export async function lockAddress(client: pg.PoolClient, tenantId: string, email: string): Promise<void> {
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`email-suppression:${tenantId}:${email}`]);
}

export type IngestResult = { received: number; stored: number; duplicates: number; suppressed: number };
/** M20-14: told after events are stored (the set-up and the count per event type). */
export type IngestedHook = (config: { id: string; tenant_id: string }, counts: Record<string, number>) => void;

/** "a***@example.com": what the audit log and readers without contacts:view see of an address. */
export function maskEmail(email: string): string {
  const [local = '', domain = ''] = email.split('@');
  return `${local.slice(0, 1)}***@${domain}`;
}

@Injectable()
export class EmailEventsService {
  private readonly logger = new Logger('EmailEvents');
  private readonly ingestedHooks: IngestedHook[] = [];

  /** M20-14: deliverability checks the set-up after bounces and complaints arrive. */
  onIngested(hook: IngestedHook): void {
    this.ingestedHooks.push(hook);
  }

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ConsentService) private readonly consent: ConsentService,
    @Inject(ChannelsService) private readonly channels: ChannelsService,
    @Inject(ContactEventsService) private readonly contactEvents: ContactEventsService,
  ) {}

  /** POST /v1/email/webhooks/:configId */
  async receive(configId: string, rawBody: Buffer, headers: Record<string, string | undefined>, clientIp: string | null, now = new Date()): Promise<IngestResult> {
    if (clientIp) await this.limit(`email-webhook-ip:${clientIp}`, WEBHOOK_LIMITS.perAddress);
    if (!UUID.test(configId)) throw new ApiError(401, 'webhook_signature_invalid');
    const config = await this.database.inTenant(NO_COMPANY, async (client) => {
      await client.query(`SELECT set_config('app.email_webhook_config_id', $1, true)`, [configId]);
      const { rows } = await client.query<ConfigRow>('SELECT * FROM email.provider_configs WHERE id = $1', [configId]);
      return rows[0] ?? null;
    });
    if (!config) throw new ApiError(401, 'webhook_signature_invalid');
    if (!(await companyActive(this.database.pool, config.tenant_id))) throw ApiError.notFound();
    const failuresKey = `email-webhook-failed:${clientIp ?? 'unknown'}:${config.id}`;
    await this.limit(failuresKey, WEBHOOK_LIMITS.failedPerAddress, false);
    // Mock mode: events come in the generic signed format (the simulator), whatever the provider.
    const adapter = config.mode === 'mock' ? mockAdapter : adapterFor(config.provider);
    const body = rawBody.toString('utf8');
    let keys: WebhookKeys;
    try {
      keys = this.keysOf(config);
    } catch {
      throw new ApiError(401, 'webhook_signature_invalid');
    }
    const check = await adapter.verifyWebhook({ headers, rawBody: body }, keys, now);
    if (!check.ok) {
      await this.limit(failuresKey, WEBHOOK_LIMITS.failedPerAddress);
      throw new ApiError(401, check.reason === 'too_old' ? 'webhook_signature_expired' : 'webhook_signature_invalid');
    }
    await this.limit(`email-webhook-config:${config.id}`, WEBHOOK_LIMITS.perConnection);
    try {
      JSON.parse(body);
    } catch {
      throw new ApiError(400, 'webhook_body_invalid');
    }
    return this.ingest(config, adapter.parseWebhook(body));
  }

  private keysOf(config: ConfigRow): WebhookKeys {
    const secrets = this.channels.openSecrets(config);
    return {
      sharedSecret: config.webhook_secret_encrypted ? this.channels.box.open(config.webhook_secret_encrypted, secretContext(config.tenant_id, config.id, 'webhook')) : null,
      webhookSigningKey: secrets.webhookSigningKey ?? null,
      publicKey: config.settings.webhookPublicKey ?? null,
      snsTopicArn: config.settings.snsTopicArn ?? null,
      fetchCertificate: (url) => this.fetchCertificate(url),
    };
  }

  /** The SNS signing certificate (live SES only; the URL was checked to be an AWS SNS address). */
  private async fetchCertificate(url: string): Promise<string> {
    const parsed = new URL(url);
    const target = await checkAddress(parsed.origin, { production: true, allowPrivateHosts: [] });
    const answer = await pinnedGet(target, parsed.pathname, {}, 5000);
    if (answer.status !== 200 || !answer.body.includes('BEGIN CERTIFICATE')) throw new Error('certificate not available');
    return answer.body;
  }

  /** Stores each new event and applies it, in one transaction for the config's company. */
  async ingest(config: Pick<ConfigRow, 'id' | 'tenant_id' | 'provider' | 'mode' | 'brand_id'>, events: NormalisedEvent[]): Promise<IngestResult> {
    const provider = config.mode === 'mock' ? 'mock' : config.provider;
    const result: IngestResult = { received: events.length, stored: 0, duplicates: 0, suppressed: 0 };
    if (!events.length) return result;
    const counts: Record<string, number> = {};
    await this.database.inTenant(config.tenant_id, async (client) => {
      for (const event of events) {
        // Serialise events about the same address (soft-bounce counting, one suppression).
        await lockAddress(client, config.tenant_id, event.email);
        const existing = await client.query<{ id: string }>('SELECT id FROM email.suppressions WHERE email = $1 AND lifted_at IS NULL', [event.email]);
        const reason = await this.suppressionReason(client, event);
        const outcome = reason ? (existing.rowCount ? 'already_suppressed' : 'suppressed') : 'stored';
        // M06-05: a machine open (Apple Mail Privacy Protection…) is flagged; the user agent and IP are not kept.
        const machine = event.type === 'opened' && isMachineOpen({ providerFlag: event.machineOpen, userAgent: event.userAgent, ip: event.ip });
        // QA-02: an event about an erased person's address (an old email opened later) is kept without it.
        const erased = (await erasedValues(client, [{ kind: 'email', value: event.email }])).size > 0;
        const inserted = await client.query<{ id: string }>(
          `INSERT INTO email.provider_events (config_id, provider, event_id, type, bounce, email, message_id, url, reason, occurred_at, outcome, machine_open)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, least(coalesce($10::timestamptz, now()), now()), $11, $12)
           ON CONFLICT (tenant_id, provider, event_id) DO NOTHING RETURNING id`,
          [config.id, provider, event.eventId, event.type, event.bounce, erased ? ERASED_EMAIL : event.email, event.messageId, event.url, event.reason, event.occurredAt, outcome, machine],
        );
        const eventRow = inserted.rows[0];
        if (!eventRow) {
          result.duplicates += 1;
          continue;
        }
        result.stored += 1;
        counts[event.type] = (counts[event.type] ?? 0) + 1;
        let suppressedNow = false;
        if (reason && !existing.rowCount) {
          const id = await this.suppress(client, { email: event.email, reason: reason as SuppressionReason, source: 'provider_webhook', provider, eventId: eventRow.id, eventRef: event.eventId, brandId: config.brand_id });
          if (id) {
            result.suppressed += 1;
            suppressedNow = true;
          }
        }
        if (event.type === 'complained' || event.type === 'unsubscribed') await this.recordConsent(client, event.email, event.type === 'complained' ? 'objected' : 'withdrawn', 'email_provider', `${provider} ${event.type} event ${event.eventId}`, event.occurredAt);
        // M06-03/M06-04: the recipient row of the send (reports), and soft-bounce retries.
        const messageId = await this.applyToMessage(client, config.brand_id, event, Boolean(reason) || suppressedNow || Boolean(existing.rowCount), machine);
        if (messageId) await client.query('UPDATE email.provider_events SET send_message_id = $2 WHERE id = $1', [eventRow.id, messageId]);
        // M20-01: delivered, bounced and complained go on the person's timeline (and so the event log: email.delivered, email.bounced, email.complained).
        if (!erased && (event.type === 'delivered' || event.type === 'bounced' || event.type === 'complained')) await this.onTimeline(client, event, messageId);
      }
      if (result.stored) {
        await this.audit.record(client, {
          action: 'receive',
          actor: SYSTEM,
          record: { type: 'email_provider', id: config.id, label: provider },
          after: { ...counts, stored: result.stored, duplicates: result.duplicates },
        });
      }
    });
    if (result.stored) for (const hook of this.ingestedHooks) hook(config, counts);
    return result;
  }

  /** The person the event is about (the message's contact, else every contact with the address) gets a timeline entry. */
  private async onTimeline(client: pg.PoolClient, event: NormalisedEvent, sendMessageId: string | null): Promise<void> {
    const own = sendMessageId ? (await client.query<{ contact_id: string | null }>('SELECT contact_id FROM email.send_messages WHERE id = $1', [sendMessageId])).rows[0]?.contact_id ?? null : null;
    const ids = own ? [own] : (await client.query<{ id: string }>(`SELECT id FROM contacts.contacts WHERE email = $1 AND erased_at IS NULL AND merged_into IS NULL`, [event.email])).rows.map((row) => row.id);
    const type = event.type === 'delivered' ? 'message_delivered' : event.type === 'bounced' ? 'message_bounced' : 'message_complained';
    for (const contactId of ids) {
      await this.contactEvents.record(client, { contactId, type, channel: 'email', occurredAt: event.occurredAt ?? undefined, summary: { ...(event.bounce ? { bounce: event.bounce } : {}), ...(event.reason ? { reason: event.reason.slice(0, 120) } : {}) }, source: 'email' });
    }
  }

  /**
   * M06-04: puts an address on the suppression list (unless it already is), audited and shown on the
   * timeline of every live contact with that address. Returns the new row's id, or null.
   */
  async suppress(
    client: pg.PoolClient,
    input: { email: string; reason: SuppressionReason; source: 'provider_webhook' | 'manual' | 'one_click'; provider?: string | null; eventId?: string | null; eventRef?: string; brandId?: string | null; sendId?: string | null; note?: string | null; by?: { id: string } | null },
  ): Promise<string | null> {
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO email.suppressions (email, reason, source, provider, event_id, brand_id, send_id, note, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (tenant_id, email) WHERE lifted_at IS NULL DO NOTHING RETURNING id`,
      [input.email, input.reason, input.source, input.provider ?? null, input.eventId ?? null, input.brandId ?? null, input.sendId ?? null, input.note ?? null, input.by?.id ?? null],
    );
    const id = inserted.rows[0]?.id;
    if (!id) return null;
    await this.audit.record(client, {
      action: 'create',
      ...(input.by ? {} : { actor: SYSTEM }),
      record: { type: 'email_suppression', id, label: maskEmail(input.email) },
      after: { reason: input.reason, source: input.source, provider: input.provider ?? null, ...(input.eventRef ? { eventId: input.eventRef } : {}), ...(input.note ? { note: input.note } : {}) },
    });
    const contacts = await client.query<{ id: string }>(`SELECT id FROM contacts.contacts WHERE email = $1 AND erased_at IS NULL AND merged_into IS NULL`, [input.email]);
    for (const contact of contacts.rows) {
      await this.contactEvents.record(client, { contactId: contact.id, type: 'email_suppressed', channel: 'email', summary: { reason: input.reason, source: input.source }, source: input.source === 'manual' ? 'manual' : 'email' });
    }
    return id;
  }

  /**
   * M06-04: one-click unsubscribe (List-Unsubscribe-Post) from a sent email: the same effects as a
   * provider's unsubscribe event (suppression + email consent withdrawn), with its own source.
   */
  async unsubscribeByLink(client: pg.PoolClient, input: { tenantId: string; email: string; brandId: string; sendId: string; messageId: string }): Promise<void> {
    await lockAddress(client, input.tenantId, input.email);
    await this.suppress(client, { email: input.email, reason: 'unsubscribe', source: 'one_click', brandId: input.brandId, sendId: input.sendId });
    await this.recordConsent(client, input.email, 'withdrawn', 'list_unsubscribe', `One-click unsubscribe from email (message ${input.messageId})`, null);
    await client.query(`UPDATE email.send_messages SET outcome = 'unsubscribed', updated_at = now() WHERE id = $1 AND (outcome IS NULL OR outcome = 'delivered')`, [input.messageId]);
  }

  /**
   * The send's recipient row an event is about: by the provider's message id, else (events without
   * one, e.g. the simulator) the latest message sent to the address by the brand in the last 3 days.
   * A soft bounce of a message tried fewer than 3 times (1 send + 2 retries) is queued again with a
   * back-off (WD-39), unless the address is now suppressed or the first send is older than
   * SOFT_BOUNCE_RETRY_WINDOW_HOURS (a late bounce report never sends the email again weeks later).
   */
  private async applyToMessage(client: pg.PoolClient, brandId: string, event: NormalisedEvent, suppressed: boolean, machine = false): Promise<string | null> {
    const found = event.messageId
      ? await client.query<MessageRow>(`SELECT ${messageColumns('$2')} FROM email.send_messages WHERE provider_message_id = $1 LIMIT 1`, [event.messageId, SOFT_BOUNCE_RETRY_WINDOW_HOURS])
      : { rows: [] as MessageRow[] };
    const row =
      found.rows[0] ??
      (
        await client.query<MessageRow>(
          `SELECT ${messageColumns('$3')} FROM email.send_messages WHERE email = $1 AND brand_id = $2 AND sent_at > now() - interval '3 days' ORDER BY sent_at DESC LIMIT 1`,
          [event.email, brandId, SOFT_BOUNCE_RETRY_WINDOW_HOURS],
        )
      ).rows[0];
    if (!row) return null;
    await this.applyEvent(client, row, event, suppressed, machine);
    return row.id;
  }

  private async applyEvent(client: pg.PoolClient, row: MessageRow, event: NormalisedEvent, suppressed: boolean, machine: boolean): Promise<void> {
    // When it happened (as the provider says, never in the future).
    const at = event.occurredAt && Date.parse(event.occurredAt) < Date.now() ? event.occurredAt : new Date().toISOString();
    switch (event.type) {
      case 'delivered':
        await client.query(`UPDATE email.send_messages SET outcome = coalesce(outcome, 'delivered'), updated_at = now() WHERE id = $1`, [row.id]);
        return;
      case 'opened':
        // M06-05: a machine open sets "opened" but not "opened by a person".
        await client.query(
          `UPDATE email.send_messages SET opened_at = coalesce(opened_at, $2), human_opened_at = CASE WHEN $3 THEN human_opened_at ELSE coalesce(human_opened_at, $2) END,
                  outcome = coalesce(outcome, 'delivered'), updated_at = now() WHERE id = $1`,
          [row.id, at, machine],
        );
        return;
      case 'clicked':
        await client.query(
          `UPDATE email.send_messages SET clicked_at = coalesce(clicked_at, $2), opened_at = coalesce(opened_at, $2), human_opened_at = coalesce(human_opened_at, $2), outcome = coalesce(outcome, 'delivered'), updated_at = now() WHERE id = $1`,
          [row.id, at],
        );
        return;
      case 'complained':
        await client.query(`UPDATE email.send_messages SET outcome = 'complained', updated_at = now() WHERE id = $1`, [row.id]);
        return;
      case 'unsubscribed':
        await client.query(`UPDATE email.send_messages SET outcome = 'unsubscribed', updated_at = now() WHERE id = $1 AND outcome IS DISTINCT FROM 'complained'`, [row.id]);
        return;
      case 'bounced': {
        if (event.bounce === 'hard' || suppressed || row.status !== 'sent' || row.attempts >= MAX_ATTEMPTS || !row.recent) {
          await client.query(`UPDATE email.send_messages SET outcome = $2, updated_at = now() WHERE id = $1`, [row.id, event.bounce === 'hard' || suppressed ? 'bounced' : 'soft_bounced']);
          return;
        }
        const wait = RETRY_MINUTES[row.attempts - 1] ?? RETRY_MINUTES[RETRY_MINUTES.length - 1]!;
        await client.query(
          `UPDATE email.send_messages SET status = 'queued', outcome = 'soft_bounced', due_at = now() + make_interval(mins => $2), reason = 'soft_bounce_retry', claimed_at = NULL, updated_at = now() WHERE id = $1`,
          [row.id, wait],
        );
        // The send keeps going until the retry is done.
        await client.query(`UPDATE email.sends SET status = 'sending', finished_at = NULL, updated_at = now() WHERE id = (SELECT send_id FROM email.send_messages WHERE id = $1) AND status = 'sent'`, [row.id]);
        return;
      }
      default:
        return;
    }
  }

  private async suppressionReason(client: pg.PoolClient, event: NormalisedEvent): Promise<string | null> {
    if (event.type === 'complained') return 'complaint';
    if (event.type === 'unsubscribed') return 'unsubscribe';
    if (event.type !== 'bounced') return null;
    if (event.bounce === 'hard') return 'hard_bounce';
    // This soft bounce plus the earlier ones in 30 days (a replay was already refused by the id check
    // only after this count, so a duplicate never adds: it is not inserted and its reason unused).
    const { rows } = await client.query<{ count: string }>(
      `SELECT count(*) FROM email.provider_events WHERE email = $1 AND type = 'bounced' AND bounce = 'soft' AND received_at > now() - interval '30 days' AND event_id <> $2`,
      [event.email, event.eventId],
    );
    return Number(rows[0]!.count) + 1 >= SOFT_BOUNCE_LIMIT ? 'soft_bounce_repeated' : null;
  }

  /** Complaint → objected, unsubscribe → withdrawn, for every live contact with this address. */
  private async recordConsent(client: pg.PoolClient, email: string, status: 'objected' | 'withdrawn', source: 'email_provider' | 'list_unsubscribe', proof: string, occurredAt: string | null): Promise<void> {
    const { rows } = await client.query<{ id: string; current: string | null }>(
      `SELECT c.id, cc.status AS current FROM contacts.contacts c
         LEFT JOIN contacts.consent_current cc ON cc.contact_id = c.id AND cc.purpose = 'email'
        WHERE c.email = $1 AND c.erased_at IS NULL AND c.merged_into IS NULL`,
      [email],
    );
    for (const contact of rows) {
      if (contact.current === status || contact.current === 'objected') continue;
      await this.consent.record(
        client,
        {
          contactId: contact.id,
          purpose: 'email',
          status,
          source,
          occurredAt: occurredAt ?? undefined,
          proof: proof.slice(0, 1000),
        },
        maskEmail(email),
      );
    }
  }

  private async limit(key: string, max: number, count = true): Promise<void> {
    const check = count ? await countCall(this.database.pool, key, max) : await peekCalls(this.database.pool, key, max);
    if (!check.allowed) throw new ApiError(429, 'too_many_requests', [], { 'Retry-After': String(check.retryAfterSeconds) });
  }

  /** The brand's latest events (addresses masked unless the reader may see contacts). */
  async recent(tenantId: string, configId: string, unmasked: boolean) {
    const { rows } = await this.database.inTenant(tenantId, (client) =>
      client.query<{ event_id: string; type: string; bounce: string | null; email: string; outcome: string; occurred_at: Date | null; received_at: Date }>(
        `SELECT event_id, type, bounce, email, outcome, occurred_at, received_at FROM email.provider_events WHERE config_id = $1 ORDER BY received_at DESC, id LIMIT 20`,
        [configId],
      ),
    );
    return rows.map((row) => ({
      eventId: row.event_id,
      type: row.type,
      bounce: row.bounce,
      email: unmasked ? row.email : maskEmail(row.email),
      outcome: row.outcome,
      occurredAt: row.occurred_at?.toISOString() ?? null,
      receivedAt: row.received_at.toISOString(),
    }));
  }

  /** Whether an address is on the company's suppression list. */
  async suppressed(client: pg.PoolClient, emails: string[]): Promise<Map<string, string>> {
    if (!emails.length) return new Map();
    const { rows } = await client.query<{ email: string; reason: string }>('SELECT email, reason FROM email.suppressions WHERE email = ANY($1::text[]) AND lifted_at IS NULL', [emails]);
    this.logger.debug(`suppression lookup: ${rows.length}`);
    return new Map(rows.map((row) => [row.email, row.reason]));
  }
}
