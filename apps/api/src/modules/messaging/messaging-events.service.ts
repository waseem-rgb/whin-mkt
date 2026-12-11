// M07-09: provider webhooks for WhatsApp and SMS (status reports and inbound messages), and the
// local "simulate" button for the mock providers. One address per provider set-up:
// /v1/messaging/webhooks/<config id>. The provider's signature (Meta X-Hub-Signature-256, Twilio
// X-Twilio-Signature, the mock's Whinora-Signature) over the raw body is the only proof; each event
// is stored once (a replay is acknowledged, never processed twice).
// - Status (sent, delivered, read, failed) updates our message; it never goes backwards.
// - Inbound messages go to the STOP / START keyword check (M01-08, InboundKeywordsService): STOP
//   withdraws that channel's consent at once. Replies are kept (M07-01) and open their conversation
//   in the shared inbox (M07-04).
import { JobsService } from '../../background/jobs.service.js';
import { requestFallback } from './fallback-request.js';
import { ContactEventsService } from '../contacts/contact-events.service.js';
import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { AuditService, SYSTEM } from '../audit/audit.service.js';
import type { CompanyContext } from '../identity/session-context.js';
import { countCall, peekCalls, WEBHOOK_LIMITS } from '../integrations/webhook-limits.js';
import { InboundKeywordsService } from '../privacy/inbound-keywords.service.js';
import { type ConfigRow, MessagingChannelsService } from './messaging-channels.service.js';
import { maskPhone } from './messaging-send.service.js';
import { signedAccountUpdate, signedGenericEvent } from './providers/mock.js';
import type { AccountUpdate, MessageEventType, MessagingChannel, MessagingEvent, WhatsAppAdapter } from './providers/types.js';
import { WhatsAppNumbersService } from './whatsapp-numbers.service.js';
import { isOptOutText, OPT_OUT_PAYLOAD } from './whatsapp-template-rules.js';
import { WhatsAppTemplatesService } from './whatsapp-templates.service.js';
import { ConversationsService } from './conversations.service.js';
import { mocksAllowed } from '../../mocks.js';
import { companyActive } from '../platform/site-settings.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NO_COMPANY = '00000000-0000-0000-0000-000000000000';
/** A status never goes backwards (a late "sent" after "read" changes nothing). */
const RANK: Record<string, number> = { queued: 0, sent: 1, delivered: 2, read: 3, failed: 4, blocked: 5 };

export type IngestResult = { received: number; stored: number; duplicates: number; optedOut: number; accountUpdates?: number };

const SIMULATIONS: Record<string, MessageEventType> = { sent: 'sent', delivered: 'delivered', read: 'read', failed: 'failed', reply: 'inbound', stop: 'inbound', button: 'inbound', media: 'inbound', /* M08-08 */ ad_reply: 'inbound' };
export const MESSAGING_SIMULATIONS = Object.keys(SIMULATIONS);

@Injectable()
export class MessagingEventsService {
  private readonly logger = new Logger('MessagingEvents');

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(MessagingChannelsService) private readonly channels: MessagingChannelsService,
    @Inject(InboundKeywordsService) private readonly keywords: InboundKeywordsService,
    @Inject(WhatsAppNumbersService) private readonly numbers: WhatsAppNumbersService,
    @Inject(WhatsAppTemplatesService) private readonly templates: WhatsAppTemplatesService,
    @Inject(ConversationsService) private readonly conversations: ConversationsService,
    @Inject(ContactEventsService) private readonly contactEvents: ContactEventsService,
    @Inject(JobsService) private readonly jobs: JobsService,
  ) {}

  private async configRow(configId: string): Promise<ConfigRow | null> {
    if (!UUID.test(configId)) return null;
    return this.database.inTenant(NO_COMPANY, async (client) => {
      await client.query(`SELECT set_config('app.messaging_webhook_config_id', $1, true)`, [configId]);
      const { rows } = await client.query<ConfigRow>('SELECT * FROM messaging.provider_configs WHERE id = $1', [configId]);
      return rows[0] ?? null;
    });
  }

  /** GET: Meta's subscription handshake (hub.mode=subscribe, our verify token, the challenge). */
  async challenge(configId: string, query: Record<string, unknown>): Promise<string> {
    const config = await this.configRow(configId);
    if (!config || config.channel !== 'whatsapp') throw new ApiError(403, 'webhook_signature_invalid');
    let keys;
    try {
      keys = this.channels.keysOf(config);
    } catch {
      throw new ApiError(403, 'webhook_signature_invalid');
    }
    const answer = (this.channels.adapterOf(config) as WhatsAppAdapter).webhookChallenge(query, keys);
    if (!answer) throw new ApiError(403, 'webhook_signature_invalid');
    return answer;
  }

  async receive(configId: string, rawBody: Buffer, headers: Record<string, string | undefined>, clientIp: string | null, now = new Date()): Promise<IngestResult> {
    if (clientIp) await this.limit(`messaging-webhook-ip:${clientIp}`, WEBHOOK_LIMITS.perAddress);
    const config = await this.configRow(configId);
    if (!config) throw new ApiError(401, 'webhook_signature_invalid');
    if (!(await companyActive(this.database.pool, config.tenant_id))) throw ApiError.notFound();
    const failuresKey = `messaging-webhook-failed:${clientIp ?? 'unknown'}:${config.id}`;
    await this.limit(failuresKey, WEBHOOK_LIMITS.failedPerAddress, false);
    const adapter = this.channels.adapterOf(config);
    const request = { headers, rawBody: rawBody.toString('utf8'), url: this.channels.webhookUrl(config.id) };
    let keys;
    try {
      keys = this.channels.keysOf(config);
    } catch {
      throw new ApiError(401, 'webhook_signature_invalid');
    }
    const check = adapter.verifyWebhook(request, keys, now);
    if (!check.ok) {
      await this.limit(failuresKey, WEBHOOK_LIMITS.failedPerAddress);
      throw new ApiError(401, check.reason === 'too_old' ? 'webhook_signature_expired' : 'webhook_signature_invalid');
    }
    await this.limit(`messaging-webhook-config:${config.id}`, WEBHOOK_LIMITS.perConnection);
    const result = await this.ingest(config, adapter.parseWebhook(request));
    // M07-01 / M07-02: account updates (quality rating, display name review, template status).
    if (adapter.channel === 'whatsapp') {
      const updates = adapter.parseAccountUpdates(request);
      if (updates.length) result.accountUpdates = await this.ingestAccount(config, updates);
      // Health: the last time this set-up's numbers heard from the provider.
      await this.database.inTenant(config.tenant_id, (client) => client.query('UPDATE messaging.whatsapp_numbers SET last_webhook_at = now() WHERE config_id = $1', [config.id]));
    }
    return result;
  }

  /** Each account update once (a replay is acknowledged, never applied twice). */
  private async ingestAccount(config: ConfigRow, updates: AccountUpdate[]): Promise<number> {
    let applied = 0;
    for (const update of updates) {
      await this.database.inTenant(config.tenant_id, async (client) => {
        const { rows } = await client.query<{ id: string }>(
          `INSERT INTO messaging.provider_events (config_id, provider, event_id, type, error) VALUES ($1, $2, $3, 'account', $4) ON CONFLICT (tenant_id, provider, event_id) DO NOTHING RETURNING id`,
          [config.id, config.mode === 'mock' ? 'mock' : config.provider, update.eventId, update.kind === 'template' ? (update.reason?.slice(0, 200) ?? null) : null],
        );
        if (!rows[0]) return;
        const outcome = update.kind === 'template' ? await this.templates.applyWebhook(client, update) : await this.numbers.applyAccountUpdate(client, config, update);
        await client.query('UPDATE messaging.provider_events SET outcome = $2 WHERE id = $1', [rows[0].id, outcome]);
        applied += 1;
      });
    }
    return applied;
  }

  private async ingest(config: ConfigRow, events: MessagingEvent[]): Promise<IngestResult> {
    const result: IngestResult = { received: events.length, stored: 0, duplicates: 0, optedOut: 0 };
    for (const event of events) {
      const inserted = await this.database.inTenant(config.tenant_id, async (client) => {
        const { rows } = await client.query<{ id: string }>(
          `INSERT INTO messaging.provider_events (config_id, provider, event_id, type, phone, provider_message_id, error, occurred_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT (tenant_id, provider, event_id) DO NOTHING RETURNING id`,
          [config.id, config.mode === 'mock' ? 'mock' : config.provider, event.eventId, event.type, event.phone, event.messageId, event.error, event.occurredAt],
        );
        const id = rows[0]?.id ?? null;
        if (id && event.type !== 'inbound' && event.messageId) {
          const updated = await client.query<{ id: string; contact_id: string | null; brand_id: string; fallback_of: string | null }>(
            `UPDATE messaging.messages SET status = $2, failure = CASE WHEN $2 = 'failed' THEN coalesce(failure, 'provider_reported_failure') ELSE failure END, updated_at = now()
              WHERE provider_message_id = $1 AND config_id = $3 AND (CASE status WHEN 'queued' THEN 0 WHEN 'sent' THEN 1 WHEN 'delivered' THEN 2 WHEN 'read' THEN 3 ELSE 9 END) < $4
              RETURNING id, contact_id, brand_id, fallback_of`,
            [event.messageId, event.type, config.id, RANK[event.type]],
          );
          // M20-02 / M20-03: delivered, read and failed reach the person's timeline (and the event log as whatsapp.delivered, sms.failed…).
          const message = updated.rows[0];
          if (message?.contact_id && (event.type === 'delivered' || event.type === 'read' || event.type === 'failed')) {
            await this.contactEvents.record(client, { contactId: message.contact_id, type: `message_${event.type}`, channel: config.channel, summary: { message: message.id, ...(event.error ? { error: event.error.slice(0, 120) } : {}) }, source: config.channel });
          }
          // M20-12: a failed message may go again on the brand's fallback channel (once).
          if (message?.contact_id && event.type === 'failed' && !message.fallback_of) await requestFallback(client, this.jobs, config.tenant_id, { id: message.id, brandId: message.brand_id, channel: config.channel }, 'failed');
        }
        return id;
      });
      if (!inserted) {
        result.duplicates += 1;
        continue;
      }
      result.stored += 1;
      // M07-01: replies are kept for the shared inbox (M07-04).
      const replyId = event.type === 'inbound' && event.phone ? await this.storeReply(config, inserted, event) : null;
      // An opt-out quick reply ("Stop promotions", or our opt-out payload) counts as STOP.
      const optOutButton = event.type === 'inbound' && event.inboundKind === 'button' && (event.payload === OPT_OUT_PAYLOAD || isOptOutText(event.text ?? ''));
      const keywordText = optOutButton ? 'stop' : event.text;
      if (event.type === 'inbound' && event.phone && keywordText) {
        let outcome = 'none';
        let keyword: 'stop' | 'start' | null = null;
        try {
          const answer = await this.keywords.handle({ tenantId: config.tenant_id, channel: config.channel, from: event.phone, text: keywordText, brandId: config.brand_id });
          outcome = answer.result;
          keyword = answer.keyword;
        } catch (error) {
          this.logger.warn(`inbound keyword check failed (${(error as Error).name})`);
          outcome = 'error';
        }
        if (outcome === 'opted_out') result.optedOut += 1;
        await this.database.inTenant(config.tenant_id, async (client) => {
          await client.query('UPDATE messaging.provider_events SET keyword = $2, outcome = $3 WHERE id = $1', [inserted, keyword, outcome]);
          if (replyId && keyword) await client.query('UPDATE messaging.inbound_messages SET keyword = $2 WHERE id = $1', [replyId, keyword]);
          if (keyword) {
            await this.audit.record(client, {
              action: 'receive',
              actor: SYSTEM,
              record: { type: 'messaging_provider', id: config.id, label: `${config.channel} · ${config.role}` },
              after: { inbound: keyword, from: maskPhone(event.phone), result: outcome },
            });
          }
        });
      }
    }
    return result;
  }

  /**
   * The seam for the shared inbox (M07-04): one row per inbound message — text, a button reply
   * (with its payload) or a media placeholder (the media id; the file is fetched later), the
   * contact it came from (by number, in the set-up's brand), the number it reached and the message
   * of ours it answers.
   */
  private async storeReply(config: ConfigRow, eventRowId: string, event: MessagingEvent): Promise<string | null> {
    return this.database.inTenant(config.tenant_id, async (client) => {
      const column = config.channel === 'whatsapp' ? 'coalesce(whatsapp, phone)' : 'phone';
      const contact = (await client.query<{ id: string }>(`SELECT id FROM contacts.contacts WHERE ${column} = $1 AND $2::uuid = ANY(brand_ids) AND erased_at IS NULL AND merged_into IS NULL ORDER BY status = 'active' DESC LIMIT 1`, [event.phone, config.brand_id])).rows[0];
      const number = config.channel === 'whatsapp' ? (await client.query<{ id: string }>(`SELECT id FROM messaging.whatsapp_numbers WHERE config_id = $1 AND status = 'connected' ORDER BY ($2::text IS NOT NULL AND phone_number_id = $2) DESC, is_default DESC LIMIT 1`, [config.id, event.businessNumberId ?? null])).rows[0] : undefined;
      const replyTo = event.replyTo ? (await client.query<{ id: string }>('SELECT id FROM messaging.messages WHERE provider_message_id = $1 AND config_id = $2 LIMIT 1', [event.replyTo, config.id])).rows[0] : undefined;
      const kind = event.inboundKind ?? (event.mediaId ? 'media' : event.text ? 'text' : 'other');
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO messaging.inbound_messages (brand_id, channel, config_id, number_id, event_id, provider_message_id, from_phone, contact_id, kind, text, button_payload, media_type, media_id, reply_to_message_id, received_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, coalesce($15::timestamptz, now())) ON CONFLICT (tenant_id, event_id) DO NOTHING RETURNING id`,
        [config.brand_id, config.channel, config.id, number?.id ?? null, eventRowId, event.messageId, event.phone, contact?.id ?? null, kind, event.text, event.payload ?? null, event.mediaType ?? null, event.mediaId, replyTo?.id ?? null, event.occurredAt],
      );
      // M07-04: the reply opens (or reopens) its conversation in the shared inbox.
      if (rows[0] && event.phone) {
        const at = event.occurredAt ? new Date(event.occurredAt) : new Date();
        await this.conversations.fromInbound(client, { brandId: config.brand_id, channel: config.channel, phone: event.phone, contactId: contact?.id ?? null, at: Number.isNaN(at.getTime()) ? new Date() : at, text: kind === 'text' ? event.text : null, referral: event.referral ?? null });
      }
      return rows[0]?.id ?? null;
    });
  }

  /** The newest replies on a brand's channel (numbers masked unless the person may see contacts). */
  async recentReplies(company: CompanyContext, brandId: string, seeNumbers: boolean) {
    return this.database.inTenant(company.tenantId, async (client) => {
      await this.channels.brand(client, company, brandId);
      const { rows } = await client.query<{ id: string; channel: string; from_phone: string; contact_id: string | null; kind: string; text: string | null; button_payload: string | null; media_type: string | null; keyword: string | null; reply_to_message_id: string | null; number_phone: string | null; received_at: Date }>(
        `SELECT r.id, r.channel, r.from_phone, r.contact_id, r.kind, r.text, r.button_payload, r.media_type, r.keyword, r.reply_to_message_id, n.display_phone AS number_phone, r.received_at
           FROM messaging.inbound_messages r LEFT JOIN messaging.whatsapp_numbers n ON n.id = r.number_id
          WHERE r.brand_id = $1 AND r.channel = 'whatsapp' ORDER BY r.received_at DESC LIMIT 20`,
        [brandId],
      );
      return rows.map((row) => ({
        id: row.id,
        from: seeNumbers ? row.from_phone : maskPhone(row.from_phone),
        contactId: seeNumbers ? row.contact_id : null,
        kind: row.kind,
        // The words of a reply are personal data: only for people who may see contacts.
        text: seeNumbers ? row.text : null,
        mediaType: row.media_type,
        keyword: row.keyword,
        answersMessage: row.reply_to_message_id,
        toNumber: row.number_phone,
        receivedAt: row.received_at.toISOString(),
      }));
    });
  }

  private async limit(key: string, max: number, count = true): Promise<void> {
    const check = count ? await countCall(this.database.pool, key, max) : await peekCalls(this.database.pool, key, max);
    if (!check.allowed) throw new ApiError(429, 'too_many_requests', [], { 'Retry-After': String(check.retryAfterSeconds) });
  }

  /**
   * M07-01, this computer only: the mock "Meta" changes a number — its quality rating (and
   * messaging tier) or the display name review — through the same webhook path a real one uses.
   */
  async simulateNumber(company: CompanyContext, numberId: string, body: unknown): Promise<IngestResult> {
    if (!mocksAllowed(this.config)) throw ApiError.notFound();
    const input = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
    const { row, config } = await this.database.inTenant(company.tenantId, async (client) => {
      const found = await this.numbers.row(client, company, numberId);
      const configRow = found.config_id ? (await client.query<ConfigRow>('SELECT * FROM messaging.provider_configs WHERE id = $1', [found.config_id])).rows[0] : undefined;
      return { row: found, config: configRow ?? null };
    });
    if (row.mode !== 'mock' || !config || config.mode !== 'mock') throw new ApiError(409, 'messaging_mock_only');
    const secret = this.channels.keysOf(config).sharedSecret;
    if (!secret) throw new ApiError(409, 'messaging_mock_only');
    const eventId = `sim_${randomUUID()}`;
    let update: AccountUpdate;
    if (input.kind === 'quality' && ['GREEN', 'YELLOW', 'RED'].includes(String(input.quality))) {
      const limit = typeof input.limit === 'string' && /^TIER_(50|250|1K|10K|100K|UNLIMITED)$/.test(input.limit) ? (input.limit as 'TIER_1K') : null;
      update = { eventId, kind: 'quality', wabaId: row.waba_id, phone: row.display_phone, phoneNumberId: row.phone_number_id, quality: input.quality as 'GREEN', limit };
    } else if (input.kind === 'name' && ['approved', 'declined'].includes(String(input.nameStatus))) {
      update = { eventId, kind: 'name', wabaId: row.waba_id, phone: row.display_phone, phoneNumberId: row.phone_number_id, nameStatus: input.nameStatus as 'approved', displayName: row.display_name, reason: input.nameStatus === 'declined' ? 'The display name does not match the business name.' : null };
    } else throw ApiError.invalidFields([{ field: 'kind', code: 'invalid_choice' }]);
    const request = signedAccountUpdate(secret, update, this.channels.webhookUrl(config.id));
    return this.receive(config.id, Buffer.from(request.rawBody), request.headers, null);
  }

  /**
   * Local mode only: a signed provider event (sent, delivered, read, failed for a message; a reply
   * or STOP from a number) sent through the same webhook path a real provider uses.
   */
  async simulate(company: CompanyContext, brandId: string, channel: MessagingChannel, body: unknown): Promise<IngestResult & { eventId: string; type: MessageEventType }> {
    if (!mocksAllowed(this.config)) throw ApiError.notFound();
    const input = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
    const type = typeof input.type === 'string' ? SIMULATIONS[input.type] : undefined;
    if (!type) throw ApiError.invalidFields([{ field: 'type', code: 'invalid_choice' }]);
    const { config, message } = await this.database.inTenant(company.tenantId, async (client) => {
      await this.channels.brand(client, company, brandId);
      const configs = await this.channels.configs(client, brandId, channel);
      let message: { config_id: string | null; provider_message_id: string | null; to_phone: string | null } | null = null;
      if (type !== 'inbound') {
        if (typeof input.messageId !== 'string' || !UUID.test(input.messageId)) throw ApiError.invalidFields([{ field: 'messageId', code: 'field_required' }]);
        const { rows } = await client.query<{ config_id: string | null; provider_message_id: string | null; to_phone: string | null }>(
          'SELECT config_id, provider_message_id, to_phone FROM messaging.messages WHERE id = $1 AND brand_id = $2 AND channel = $3',
          [input.messageId, brandId, channel],
        );
        message = rows[0] ?? null;
        if (!message?.provider_message_id) throw ApiError.invalidFields([{ field: 'messageId', code: 'invalid_choice' }]);
      }
      const configId = message?.config_id ?? configs.primary?.id;
      const config = [configs.primary, configs.failover].find((row) => row?.id === configId) ?? null;
      return { config, message };
    });
    if (!config) throw new ApiError(409, 'messaging_provider_not_set');
    if (config.mode !== 'mock') throw new ApiError(409, 'messaging_mock_only');
    const phone = type === 'inbound' ? (typeof input.phone === 'string' ? input.phone : '') : (message?.to_phone ?? '');
    if (type === 'inbound' && !/^\+[1-9][0-9]{6,14}$/.test(phone)) throw ApiError.invalidFields([{ field: 'phone', code: 'phone_invalid' }]);
    const text = input.type === 'stop' ? 'STOP' : typeof input.text === 'string' && input.text.trim() ? input.text.trim().slice(0, 1000) : 'Thank you';
    const secret = this.channels.keysOf(config).sharedSecret;
    if (!secret) throw new ApiError(409, 'messaging_mock_only');
    const eventId = `sim_${randomUUID()}`;
    // M07-01: a button reply (the opt-out button by default) or a photo (a media placeholder).
    const inbound =
      input.type === 'button'
        ? { kind: 'button' as const, text: typeof input.text === 'string' && input.text.trim() ? input.text.trim().slice(0, 100) : 'Stop promotions', payload: typeof input.text === 'string' && input.text.trim() ? input.text.trim().slice(0, 100) : OPT_OUT_PAYLOAD }
        : input.type === 'media'
          ? { kind: 'media' as const, mediaType: 'image' as const, mediaId: `mock-media-${randomUUID().slice(0, 8)}`, text: typeof input.text === 'string' && input.text.trim() ? input.text.trim().slice(0, 1000) : '' }
          : input.type === 'ad_reply'
            ? {
                kind: 'text' as const,
                text: typeof input.text === 'string' && input.text.trim() ? input.text.trim().slice(0, 1000) : 'Hi, I saw your ad. Is the teak sofa set still on offer?',
                // M08-08: the simulated click-to-WhatsApp ad (Meta's referral object; fake ids).
                referral: { source_type: 'ad', source_id: '120200000000222', source_url: 'https://fb.me/mock-ctwa-ad', headline: 'Diwali sofa sale: chat with us', body: 'Up to 30% off teak sofas', media_type: 'image', ctwa_clid: `mock-ctwa-${randomUUID().slice(0, 12)}` },
              }
            : { kind: 'text' as const, text };
    const request = signedGenericEvent(
      secret,
      { id: eventId, type, phone, ...(message?.provider_message_id ? { messageId: message.provider_message_id } : {}), ...(type === 'failed' ? { error: 'simulated failure' } : {}), ...(type === 'inbound' ? inbound : {}) },
      this.channels.webhookUrl(config.id),
    );
    await this.database.inTenant(company.tenantId, (client) =>
      this.audit.record(client, { action: 'send', record: { type: 'messaging_provider', id: config.id, label: `${channel} · mock` }, after: { simulatedEvent: input.type as string, eventId, phone: maskPhone(phone) } }),
    );
    const result = await this.receive(config.id, Buffer.from(request.rawBody), request.headers, null);
    return { eventId, type, ...result };
  }
}
