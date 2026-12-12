// M07-09: sends one WhatsApp or SMS message, whatever the provider:
// 1. the Compliance guard (M07-08) at send time — consent, quiet hours, sender (DLT / AD-),
//    template, opt-out text, DND / DNCR. A block stops it here: no provider is called, ever;
// 2. the channel's primary provider; on a provider-side failure only (5xx, unreachable, throttled,
//    credentials refused) the failover provider, if one is set (WD-42). Never on a compliance
//    block, never on a refused number or message;
// 3. the cost from the provider's rates (country of the number + category), charged to the
//    campaign when the message belongs to one; the guard's answer, the providers tried, the
//    provider id and the cost are stored with the message (messaging.messages), and audited.
// Today the only caller is "Send a test" in Settings › Channels; broadcasts (M07-03) and journeys
// call `send` the same way.
import { JobsService } from '../../background/jobs.service.js';
import { requestFallback } from './fallback-request.js';
import { isMarketing } from '../channels/governor-rules.js';
import { GovernorService } from '../channels/governor.service.js';
import { LIVE_SENDING_OFF, LiveSendingService } from '../channels/live-sending.service.js';
import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { parsePhoneNumberFromString } from 'libphonenumber-js';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import type { Language } from '../../errors/messages.js';
import { AuditService } from '../audit/audit.service.js';
import { ComplianceGuardService, type GuardResult, type GuardTemplate, storedResult } from '../compliance/compliance-guard.service.js';
import { ContactEventsService } from '../contacts/contact-events.service.js';
import type { Category } from '../country-packs/pack-types.js';
import type { CompanyContext } from '../identity/session-context.js';
import { LIVE_OFF, MESSAGING_DELIVERY, type MessagingDelivery } from './delivery.js';
import { type ConfigRow, MessagingChannelsService } from './messaging-channels.service.js';
import { parseTestSend } from './messaging-input.js';
import { FAILOVER_ON, type MessagingChannel, type OutgoingMessage, type SendFailure } from './providers/types.js';
import { WhatsAppTemplatesService } from './whatsapp-templates.service.js';
import { RateCardService } from './rate-card.service.js';
import { smsParts, windowMove } from './broadcast-rules.js';
import { serviceWindow } from './conversation-rules.js';
import { guardTexts } from '../compliance/guard-messages.js';
import { messagingProviderLocation, processingAllowed, REGION_REFUSED, regionSettings } from '../tenant/data-region.js';

export type SendRequest = {
  brandId: string;
  channel: MessagingChannel;
  category: Category;
  kind: 'test' | 'campaign' | 'reply';
  contactId: string | null;
  phone: string | null;
  text: string | null;
  language: string | null;
  template: (GuardTemplate & { name?: string; parameters: string[] }) | null;
  dltTemplateId: string | null;
  campaignId: string | null;
  /** M07-03: the broadcast the message belongs to. */
  broadcastId?: string | null;
  /** M07-03: the WhatsApp number it goes from (Meta's phone number id); default: the provider's. */
  fromPhoneNumberId?: string | null;
  /**
   * M07-03: when the promotional window is the ONLY thing that blocks the message, answer
   * "deferred" with the next opening instead of recording a blocked message (the dispatcher waits).
   */
  deferOutsideWindow?: boolean;
  /** M07-05 / M07-06: the SMS sender name (DLT header) a broadcast picked; default: the set-up's. */
  smsSender?: { senderId: string; dltHeaderId?: string };
  /** M20-11: the Send Governor's message reference and duplicate key (default: a new reference, no key). */
  governorRef?: string;
  dedupKey?: string | null;
  /** M20-12: a fallback message: the same touch for the Governor, and the message it stands in for. */
  sameTouch?: boolean;
  fallbackOf?: { messageId: string; ruleId: string };
};

export type Attempt = { provider: string; role: 'primary' | 'failover'; mode: string; result: 'sent' | SendFailure | 'live_calls_off' | 'region_not_allowed' | 'live_sending_off' };
export type SendResult = {
  messageId: string;
  status: 'blocked' | 'sent' | 'failed' | 'deferred';
  /** Deferred: when the window opens next. */
  nextAllowedAt?: string;
  compliance: GuardResult;
  attempts: Attempt[];
  failover: boolean;
  providerMessageId: string | null;
  failure: string | null;
  cost: { amount: string; currency: string } | null;
  to: string | null;
};

const LIVE_OFF_FAILURE = 'live_calls_off';

@Injectable()
export class MessagingSendService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ComplianceGuardService) private readonly guard: ComplianceGuardService,
    @Inject(ContactEventsService) private readonly events: ContactEventsService,
    @Inject(MessagingChannelsService) private readonly channels: MessagingChannelsService,
    @Inject(MESSAGING_DELIVERY) private readonly delivery: MessagingDelivery,
    @Inject(WhatsAppTemplatesService) private readonly templates: WhatsAppTemplatesService,
    @Inject(RateCardService) private readonly rateCard: RateCardService,
    @Inject(LiveSendingService) private readonly live: LiveSendingService,
    @Inject(GovernorService) private readonly governor: GovernorService,
    @Inject(JobsService) private readonly jobs: JobsService,
  ) {}

  /** POST …/:brandId/:channel/test-send: one message through the guard and the providers. */
  async testSend(company: CompanyContext, brandId: string, channel: MessagingChannel, body: unknown, language: Language): Promise<SendResult> {
    const country = await this.database.inTenant(company.tenantId, async (client) => {
      await this.channels.brand(client, company, brandId);
      return (await client.query<{ country: string }>(`SELECT country FROM tenant.companies WHERE id = current_setting('app.tenant_id')::uuid`)).rows[0]!.country;
    });
    const input = parseTestSend(channel, body, country);
    if (input.phone) {
      // A typed number that belongs to one of the brand's contacts is checked as that contact (consent, country).
      const column = channel === 'whatsapp' ? 'coalesce(whatsapp, phone)' : 'phone';
      const found = await this.database.inTenant(company.tenantId, async (client) =>
        (await client.query<{ id: string }>(`SELECT id FROM contacts.contacts WHERE ${column} = $1 AND $2::uuid = ANY(brand_ids) AND status = 'active' AND erased_at IS NULL AND merged_into IS NULL LIMIT 1`, [input.phone, brandId])).rows[0]?.id,
      );
      if (found) {
        input.contactId = found;
        input.phone = null;
      }
    }
    if (input.contactId) {
      const visible = await this.database.inTenant(company.tenantId, async (client) =>
        (await client.query('SELECT 1 FROM contacts.contacts WHERE id = $1 AND $2::uuid = ANY(brand_ids)', [input.contactId, brandId])).rowCount,
      );
      if (!visible) throw ApiError.invalidFields([{ field: 'contactId', code: 'invalid_choice' }]);
    }
    if (input.campaignId) {
      const found = await this.database.inTenant(company.tenantId, async (client) => (await client.query('SELECT 1 FROM campaigns.campaigns WHERE id = $1', [input.campaignId])).rowCount);
      if (!found) throw ApiError.invalidFields([{ field: 'campaignId', code: 'invalid_choice' }]);
    }
    return this.send(company.tenantId, { brandId, channel, kind: 'test', ...input }, company.userId, language);
  }

  /**
   * M09 fix round 1: what the Compliance guard would say about this message now, without sending or
   * recording anything. The very same inputs as `send` (stored sender, Meta's template, DLT ids, text),
   * so a journey can wait for the window before it claims the message, and "Test with a contact"
   * gives the answer the real send would get. `deferUntil`: only the promotional window blocks it.
   */
  async check(tenantId: string, request: SendRequest, language: Language = 'en', now = new Date()): Promise<{ compliance: GuardResult; deferUntil: Date | null }> {
    const { compliance } = await this.prepare(tenantId, request, language, now, 'check');
    const move = compliance.decision === 'block' ? windowMove(compliance) : null;
    return { compliance, deferUntil: move?.next && !move.blocked ? move.next : null };
  }

  /** The guard's answer for a message, with the set-up it was checked against (one path for check and send). */
  private async prepare(tenantId: string, request: SendRequest, language: Language, now: Date, stage: 'send' | 'check' = 'send') {
    const { sender: stored, configs, company, template } = await this.database.inTenant(tenantId, async (client) => ({
      sender: await this.channels.sender(client, request.brandId, request.channel),
      configs: await this.channels.configs(client, request.brandId, request.channel),
      company: (await client.query<{ country: string; currency: string }>(`SELECT country, currency FROM tenant.companies WHERE id = current_setting('app.tenant_id')::uuid`)).rows[0]!,
      template: await this.whatsappTemplate(client, request),
    }));
    const sender = request.smsSender ? { ...stored, senderId: request.smsSender.senderId, dltHeaderId: request.smsSender.dltHeaderId ?? stored.dltHeaderId } : stored;
    // M07-02: a WhatsApp template's status, category and opt-out button are Meta's (as synced), never the caller's.
    if (template !== undefined) request = { ...request, template };

    // 1. The Compliance guard, for this message, now.
    const guardSender =
      request.channel === 'sms'
        ? {
            ...(sender.senderId ? { smsSenderId: sender.senderId } : {}),
            ...(sender.dltEntityId ? { dltEntityId: sender.dltEntityId } : {}),
            ...(sender.dltHeaderId ? { dltHeaderId: sender.dltHeaderId } : {}),
            ...(request.dltTemplateId ? { dltTemplateId: request.dltTemplateId } : {}),
          }
        : {};
    const compliance = await this.guard.check(
      tenantId,
      {
        channel: request.channel,
        category: request.category,
        stage,
        brandId: request.brandId,
        sender: guardSender,
        template: request.template,
        content: { ...(request.text ? { text: request.text } : {}), ...(request.language ? { language: request.language } : {}) },
        // M07-06: the set-up's local-entity check (UAE promotional SMS need a verified one).
        ...(request.channel === 'sms' && sender.localEntity ? { company: { hasLocalEntity: sender.localEntity.status === 'verified' } } : {}),
      },
      { contactId: request.contactId, phone: request.phone, governorRef: request.governorRef ?? `msg:${randomUUID()}`, dedupKey: request.dedupKey ?? null, governorSameTouch: request.sameTouch === true },
      language,
      now,
    );
    // MF-4 (WD-54): WhatsApp without a template only inside the 24-hour customer service window —
    // the number's last message to the brand under 24 hours old (at `now`, the injected clock).
    if (request.channel === 'whatsapp' && !request.template?.name && !(await this.windowOpen(tenantId, request.brandId, compliance.address, now))) {
      const text = guardTexts('whatsapp_window_closed', {});
      compliance.reasons.push({ code: 'whatsapp_window_closed', rule: 'guard.whatsapp_window', outcome: 'block', params: {}, text, message: text[language] });
      compliance.decision = 'block';
      // M20-11: refused after the Governor admitted it: it does not count.
      if (compliance.governor?.ref) await this.governor.release(tenantId, [compliance.governor.ref]);
    }
    // M20-03 (WD-305): a UAE promotional SMS goes only from a sender ID whose registration is approved.
    if (request.channel === 'sms' && compliance.pack === 'AE' && isMarketing(request.category)) {
      const name = sender.senderId ?? '';
      const header = stored.headers?.find((item) => item.name.toUpperCase() === name.toUpperCase());
      if (header?.registration?.status !== 'approved') {
        const params = { sender: name || '–', status: header?.registration?.status ?? 'not_registered' };
        const text = guardTexts('sms_sender_not_approved', params);
        compliance.reasons.push({ code: 'sms_sender_not_approved', rule: 'guard.sender_registration', outcome: 'block', params, text, message: text[language] });
        compliance.decision = 'block';
        if (compliance.governor?.ref) await this.governor.release(tenantId, [compliance.governor.ref]);
      }
    }
    return { compliance, sender, configs, company, request };
  }

  async send(tenantId: string, input: SendRequest, actorId: string | null, language: Language = 'en', now = new Date()): Promise<SendResult> {
    const { compliance, sender, configs, company, request } = await this.prepare(tenantId, input, language, now);
    const to = compliance.address;
    if (request.deferOutsideWindow && compliance.decision === 'block') {
      const move = windowMove(compliance);
      if (move.next && !move.blocked) return { messageId: '', status: 'deferred', nextAllowedAt: move.next.toISOString(), compliance, attempts: [], failover: false, providerMessageId: null, failure: null, cost: null, to };
    }
    const attempts: Attempt[] = [];
    let status: SendResult['status'] = 'blocked';
    let failure: string | null = null;
    let used: ConfigRow | null = null;
    let providerMessageId: string | null = null;

    if (compliance.decision !== 'block' && to) {
      // 2. The primary provider, then the failover one on a provider-side failure only.
      const order = [configs.primary, configs.failover].filter((row): row is ConfigRow => row !== null);
      if (!order.length) {
        status = 'failed';
        failure = 'provider_not_set';
      }
      const reference = randomUUID();
      // M19-07: a provider outside the company's data region is refused unless the company allowed it.
      const region = order.length ? await this.database.inTenant(tenantId, (client) => regionSettings(client, tenantId)) : null;
      for (const config of order) {
        const outgoing: OutgoingMessage = {
          channel: request.channel,
          to,
          reference,
          callbackUrl: this.channels.webhookUrl(config.id),
          ...(request.template?.name ? { template: { name: request.template.name, language: request.template.language ?? request.language ?? 'en', parameters: request.template.parameters, id: request.template.id ?? null } } : { text: request.text ?? '' }),
          ...(request.channel === 'sms' ? { sender: { ...(sender.senderId ? { senderId: sender.senderId } : {}), ...(sender.dltEntityId ? { dltEntityId: sender.dltEntityId } : {}), ...(sender.dltHeaderId ? { dltHeaderId: sender.dltHeaderId } : {}), ...(request.dltTemplateId ? { dltTemplateId: request.dltTemplateId } : {}) } } : {}),
        };
        const result =
          region && !processingAllowed(messagingProviderLocation(config.provider, config.mode), region)
            ? { id: null, failure: REGION_REFUSED }
            : await this.attempt(config, outgoing, request.fromPhoneNumberId ?? null);
        attempts.push({ provider: config.provider, role: config.role, mode: config.mode, result: result.id ? 'sent' : result.failure! });
        if (result.id) {
          status = 'sent';
          failure = null;
          used = config;
          providerMessageId = result.id;
          break;
        }
        status = 'failed';
        failure = result.failure!;
        used = config;
        if (!(FAILOVER_ON as readonly string[]).includes(result.failure!) && result.failure !== LIVE_OFF_FAILURE && result.failure !== REGION_REFUSED && result.failure !== LIVE_SENDING_OFF) break;
      }
    }

    // M20-11: not sent after all (no provider took it): the Send Governor does not count it.
    if (status !== 'sent' && compliance.governor?.ref) await this.governor.release(tenantId, [compliance.governor.ref]);

    // 3. The cost (only for a message the provider took) and the record.
    const recipientCountry = (to && parsePhoneNumberFromString(to)?.country) || company.country;
    return this.database.inTenant(tenantId, async (client) => {
      // WhatsApp: Meta's rate card (synced), else the provider's rate; SMS: the rate per part × parts.
      const price = status === 'sent' && used ? await this.rateCard.priceFor(client, { channel: request.channel, configId: used.id, country: recipientCountry, category: request.category }) : null;
      const cost = price ? RateCardService.costOf(price, request.channel === 'sms' ? smsParts(request.text ?? '') : 1) : null;
      const rate = cost ? { price: cost.amount, currency: cost.currency } : null;
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO messaging.messages (brand_id, channel, kind, category, contact_id, to_phone, campaign_id, status, compliance, config_id, provider, failover, attempts,
                                         provider_message_id, failure, cost, currency, created_by, broadcast_id, template_name, fallback_of, fallback_rule_id, body)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16::numeric, $17, $18, $19, $20, $21, $22, $23) RETURNING id`,
        [
          request.brandId,
          request.channel,
          request.kind,
          request.category,
          request.contactId,
          to ?? request.phone ?? null,
          request.campaignId,
          status,
          JSON.stringify(storedResult(compliance)),
          used?.id ?? null,
          used?.provider ?? null,
          used?.role === 'failover',
          JSON.stringify(attempts),
          providerMessageId,
          failure,
          rate?.price ?? null,
          rate?.currency ?? null,
          actorId,
          request.broadcastId ?? null,
          request.template?.name ?? null,
          request.fallbackOf?.messageId ?? null,
          request.fallbackOf?.ruleId ?? null,
          // M20-12: the words of a text message (a fallback reuses them).
          !request.template?.name && request.text && request.kind !== 'reply' ? request.text.slice(0, 4096) : null,
        ],
      );
      const id = rows[0]!.id;
      // M20-12: failed at once, or no address on this channel: the brand's fallback rule may send on another one.
      const onlyAddressMissing = status === 'blocked' && compliance.reasons.length > 0 && compliance.reasons.every((reason) => reason.code === 'recipient_address_missing');
      if (!request.fallbackOf && request.contactId && request.kind !== 'test' && (status === 'failed' || onlyAddressMissing)) {
        await requestFallback(client, this.jobs, tenantId, { id, brandId: request.brandId, channel: request.channel }, status === 'failed' ? 'failed' : 'unreachable');
      }
      if (status === 'sent' && request.contactId) {
        await this.events.record(client, { contactId: request.contactId, type: 'message_sent', channel: request.channel, summary: { kind: request.kind, ...(request.template?.name ? { template: request.template.name } : {}) }, source: request.channel });
      }
      // A broadcast's messages are audited once per broadcast (start and finish), not one by one.
      if (!request.broadcastId) await this.audit.record(client, {
        action: 'send',
        record: { type: 'messaging_message', id, label: `${request.channel} · ${maskPhone(to ?? request.phone)}` },
        after: {
          kind: request.kind,
          category: request.category,
          to: maskPhone(to ?? request.phone),
          result: status,
          compliance: compliance.decision,
          reasons: compliance.reasons.map((reason) => reason.code).join(', ') || null,
          providers: attempts.map((attempt) => `${attempt.role}:${attempt.provider}:${attempt.result}`).join(', ') || null,
          failover: used?.role === 'failover',
          cost: rate ? `${rate.price} ${rate.currency}` : null,
          campaignId: request.campaignId,
        },
      });
      return {
        messageId: id,
        status,
        compliance,
        attempts,
        failover: used?.role === 'failover',
        providerMessageId,
        failure,
        cost: rate ? { amount: rate.price, currency: rate.currency } : null,
        to,
      };
    });
  }

  /** The person wrote to this brand on WhatsApp less than 24 hours before `now`. */
  private async windowOpen(tenantId: string, brandId: string, phone: string | null, now: Date): Promise<boolean> {
    if (!phone) return false;
    const last = await this.database.inTenant(tenantId, async (client) =>
      (await client.query<{ at: Date | null }>(`SELECT max(received_at) AS at FROM messaging.inbound_messages WHERE brand_id = $1 AND channel = 'whatsapp' AND from_phone = $2 AND received_at <= $3`, [brandId, phone, now])).rows[0]?.at ?? null,
    );
    return serviceWindow(last, now).open;
  }

  /**
   * M07-02: the WhatsApp template by Meta name in the message's language, from the brand's Meta
   * submissions. Not submitted in that language: "draft" (the guard blocks it). No template: undefined.
   */
  private async whatsappTemplate(client: pg.PoolClient, request: SendRequest): Promise<SendRequest['template'] | undefined> {
    if (request.channel !== 'whatsapp' || !request.template?.name) return undefined;
    const language = request.template.language ?? request.language ?? 'en';
    const stored = await this.templates.forSend(client, request.brandId, request.template.name, language);
    if (!stored) return { id: request.template.name, name: request.template.name, status: 'draft', language, parameters: request.template.parameters };
    const brand = (await client.query<{ name: string }>('SELECT name FROM tenant.brands WHERE id = $1', [request.brandId])).rows[0]?.name ?? '';
    const { mapping, ...guard } = stored;
    return { ...guard, parameters: request.template.parameters.length ? request.template.parameters : WhatsAppTemplatesService.testParameters(mapping, language, brand) };
  }

  /** One provider try. Mock: answered in-process. Live: only with the live switch on. */
  private async attempt(config: ConfigRow, outgoing: OutgoingMessage, fromPhoneNumberId: string | null): Promise<{ id: string | null; failure: SendFailure | typeof LIVE_OFF_FAILURE | typeof LIVE_SENDING_OFF | null }> {
    const adapter = this.channels.adapterOf(config);
    let credentials;
    try {
      credentials = config.mode === 'mock' ? { settings: config.settings, secrets: {} } : this.channels.credentialsOf(config);
    } catch {
      return { id: null, failure: 'credential_rejected' };
    }
    // M07-03: a broadcast picks its WhatsApp number (WD-46): Meta sends from that phone number id.
    if (fromPhoneNumberId && config.channel === 'whatsapp' && config.provider === 'meta_cloud') credentials = { ...credentials, settings: { ...credentials.settings, phoneNumberId: fromPhoneNumberId } };
    const spec = adapter.buildSend(outgoing, credentials);
    // M20-01: no live provider is called while the company's Live sending switch is off.
    if (config.mode === 'live' && !(await this.live.allowed(config.tenant_id))) return { id: null, failure: LIVE_SENDING_OFF };
    let answer;
    try {
      answer = config.mode === 'mock' ? await this.delivery.mock(spec) : await this.delivery.live(spec);
    } catch {
      return { id: null, failure: 'provider_unreachable' };
    }
    if (answer === LIVE_OFF) return { id: null, failure: LIVE_OFF_FAILURE };
    const id = adapter.messageIdFrom(answer);
    return id ? { id, failure: null } : { id: null, failure: adapter.failureOf(answer) };
  }

  /** Recent messages of a channel (numbers masked unless the person may see contacts). */
  async recent(company: CompanyContext, brandId: string, channel: MessagingChannel, seeNumbers: boolean) {
    return this.database.inTenant(company.tenantId, async (client) => {
      await this.channels.brand(client, company, brandId);
      const { rows } = await client.query<{
        id: string;
        kind: string;
        category: string;
        to_phone: string | null;
        status: string;
        compliance: { decision: string; reasons: { code: string; outcome: string }[] };
        provider: string | null;
        failover: boolean;
        failure: string | null;
        cost: string | null;
        currency: string | null;
        campaign_id: string | null;
        created_at: Date;
        updated_at: Date;
        fallback_from: string | null;
      }>(
        `SELECT id, kind, category, to_phone, status, compliance, provider, failover, failure, cost::text AS cost, currency, campaign_id, created_at, updated_at,
                coalesce((SELECT f.channel FROM messaging.messages f WHERE f.id = m.fallback_of), (SELECT c.channel FROM channels.messages c WHERE c.id = m.fallback_of)) AS fallback_from
           FROM messaging.messages m WHERE brand_id = $1 AND channel = $2 ORDER BY created_at DESC LIMIT 20`,
        [brandId, channel],
      );
      return rows.map((row) => ({
        id: row.id,
        kind: row.kind,
        category: row.category,
        to: seeNumbers ? row.to_phone : maskPhone(row.to_phone),
        status: row.status,
        decision: row.compliance.decision,
        reasons: row.compliance.reasons.map((reason) => ({ code: reason.code, outcome: reason.outcome })),
        provider: row.provider,
        failover: row.failover,
        // M20-12: this message stands in for one on another channel (WhatsApp failed → this SMS).
        fallbackFrom: row.fallback_from,
        failure: row.failure,
        cost: row.cost ? { amount: row.cost, currency: row.currency } : null,
        campaignId: row.campaign_id,
        createdAt: row.created_at.toISOString(),
        updatedAt: row.updated_at.toISOString(),
      }));
    });
  }

  /** What the campaign's WhatsApp / SMS messages cost, per channel and currency (decimal text). */
  async campaignCosts(company: CompanyContext, campaignId: string) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const { rows } = await client.query<{ channel: string; currency: string; amount: string; messages: number }>(
        `SELECT channel, currency, sum(cost)::text AS amount, count(*)::int AS messages FROM messaging.messages
          WHERE campaign_id = $1 AND cost IS NOT NULL AND ($2::uuid[] IS NULL OR brand_id = ANY($2::uuid[])) GROUP BY channel, currency ORDER BY channel, currency`,
        [campaignId, company.brandIds],
      );
      return rows;
    });
  }
}

/** +9198•••••676: the country code, two digits and the last three. */
export function maskPhone(phone: string | null | undefined): string {
  if (!phone) return '';
  if (phone.length <= 7) return '•••';
  return `${phone.slice(0, 5)}${'•'.repeat(Math.max(3, phone.length - 8))}${phone.slice(-3)}`;
}
