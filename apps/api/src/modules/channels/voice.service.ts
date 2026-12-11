// M20-09: voice calls with an IVR menu. Per brand a caller ID and a provider (Exotel, Twilio or the
// practice one; keys sealed, last 4 shown). "Make a test call" to a contact: a spoken text in
// EN/AR/HI or a recording link, then the menu (1: a call back is asked for, a lead is made; 2: these
// calls stop, calls consent withdrawn at once; 9: hear it again), through the Send Governor and the
// Compliance guard with the country pack's voice rules (India: NCPR and the promotional window; UAE: DNCR and
// its window; consent for calls). Status and key-press webhooks (Twilio signature; Exotel: our
// token in the callback address; each event once) move the call on and write call_completed on
// the timeline and in the event log; practice mode simulates each outcome.
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import type pg from 'pg';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import type { Language } from '../../errors/messages.js';
import { ComplianceGuardService, storedResult } from '../compliance/compliance-guard.service.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import type { Category } from '../country-packs/pack-types.js';
import { pinnedRequest } from '../email/delivery.js';
import { can, type CompanyContext } from '../identity/session-context.js';
import { checkAddress } from '../integrations/url-policy.js';
import { LeadIntakeService } from '../leads/lead-intake.service.js';
import { webhookToken } from '../messaging/providers/token-webhook.js';
import { liveCallsAllowed } from './channel-adapters.js';
import { type ChannelEvent, ChannelMessagesService, type ChannelMessageRow, messageView, type WebhookOutcome } from './channel-messages.service.js';
import { ChannelProvidersService, type ProviderRow } from './channel-providers.service.js';
import { GovernorService } from './governor.service.js';
import { LiveSendingService } from './live-sending.service.js';
import { type BuiltRequest, exotelCallAnswer, exotelCallRequest, keyMeaning, readExotel, readTwilio, twilioCallAnswer, twilioCallRequest, twimlAfterKey, twimlMenu, verifyTwilio, type VoiceLanguage, type VoiceScript } from './voice-flow.js';

const VOICE_CATEGORIES: readonly Category[] = ['promotional', 'transactional', 'service'];

/** The practice provider's own webhook signature (hex HMAC-SHA256 of the body with the set-up's secret). */
export function practiceSignature(secret: string, body: Buffer | string): string {
  return createHmac('sha256', secret).update(body).digest('hex');
}

export function readScript(value: unknown, problems: FieldProblem[]): VoiceScript {
  const input = objectWithOnly(value ?? {}, ['language', 'text', 'recordingUrl']);
  const language = (['en', 'ar', 'hi'] as const).includes(input.language as VoiceLanguage) ? (input.language as VoiceLanguage) : null;
  if (!language) problems.push({ field: 'script.language', code: 'invalid_choice' });
  const text = typeof input.text === 'string' && input.text.trim() ? input.text.trim() : null;
  const recordingUrl = typeof input.recordingUrl === 'string' && input.recordingUrl.trim() ? input.recordingUrl.trim() : null;
  if (!text && !recordingUrl) problems.push({ field: 'script.text', code: 'field_required' });
  if (text && text.length > 1000) problems.push({ field: 'script.text', code: 'field_too_long' });
  if (recordingUrl && (!/^https:\/\/[^\s<>"]+\.(mp3|wav)(\?[^\s<>"]*)?$/i.test(recordingUrl) || recordingUrl.length > 500)) problems.push({ field: 'script.recordingUrl', code: 'field_invalid' });
  return { language: language ?? 'en', text, recordingUrl };
}

function formOf(raw: Buffer): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of new URLSearchParams(raw.toString('utf8'))) out[name] = value.slice(0, 500);
  return out;
}

@Injectable()
export class VoiceService implements OnModuleInit {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(ModuleRef) private readonly moduleRef: ModuleRef,
    @Inject(ComplianceGuardService) private readonly guard: ComplianceGuardService,
    @Inject(GovernorService) private readonly governor: GovernorService,
    @Inject(LiveSendingService) private readonly live: LiveSendingService,
    @Inject(ChannelProvidersService) private readonly providers: ChannelProvidersService,
    @Inject(ChannelMessagesService) private readonly messages: ChannelMessagesService,
  ) {}

  onModuleInit(): void {
    this.messages.registerWebhook('voice', (row, raw, headers) => this.webhook(row, raw, headers));
    this.messages.onStatus('voice', (client, message, event) => this.afterEvent(client, message, event));
    this.messages.registerSimulator('voice', (body) => {
      const event = String(body.event ?? '');
      if (event === 'answered' || event === 'no_answer' || event === 'busy' || event === 'failed') return { status: event };
      if (event === 'completed') return { status: 'completed', details: { duration: typeof body.duration === 'number' ? Math.max(0, Math.min(3600, Math.round(body.duration))) : 35 } };
      const digit = /^key([129])$/.exec(event)?.[1];
      if (digit) return { status: 'answered', details: { digit }, stop: digit === '2' };
      return null;
    });
    this.providers.registerTester('voice', 'twilio', async (row, key) => (key && row.settings.accountSid ? null : 'key_missing'));
    this.providers.registerTester('voice', 'exotel', async (row, key) => (key && row.settings.accountSid ? null : 'key_missing'));
  }

  /** Where the provider calls back (Exotel: with our token, as it signs nothing). */
  callbackUrl(row: ProviderRow, kind: 'status' | 'gather'): string {
    const base = `${this.providers.webhookUrl(row.id)}?kind=${kind}`;
    return row.provider === 'exotel' ? `${base}&token=${webhookToken(this.providers.webhookSecretOf(row))}` : base;
  }

  /** The providers' callbacks: Twilio (signed), Exotel (our token), practice (our HMAC). Twilio's key press is answered with TwiML. */
  private async webhook(row: ProviderRow, raw: Buffer, headers: Record<string, string | undefined>): Promise<WebhookOutcome | null> {
    const secret = this.providers.webhookSecretOf(row);
    const query = new URLSearchParams(headers['x-whin-query'] ?? '');
    const kind = query.get('kind') === 'gather' ? 'gather' : 'status';
    let read: ReturnType<typeof readTwilio>;
    if (row.provider === 'twilio') {
      const form = formOf(raw);
      const token = this.providers.keyOf(row);
      const url = `${this.providers.webhookUrl(row.id)}${headers['x-whin-query'] ? `?${headers['x-whin-query']}` : ''}`;
      if (!token || !verifyTwilio(token, url, form, headers['x-twilio-signature'])) return null;
      read = readTwilio(form);
    } else if (row.provider === 'exotel') {
      const given = Buffer.from(headers['x-whin-token'] ?? '');
      const expected = Buffer.from(webhookToken(secret));
      if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
      read = readExotel(formOf(raw));
    } else {
      const given = Buffer.from(headers['x-whin-signature'] ?? '');
      const expected = Buffer.from(practiceSignature(secret, raw));
      if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
      read = readTwilio(formOf(raw)) ?? readExotel(formOf(raw));
    }
    if (!read) return { answer: {}, events: [] };
    const events: ChannelEvent[] = [];
    if (read.digit) events.push({ eventId: `${read.callId}:key:${read.digit}`, providerMessageId: read.callId, status: 'answered', details: { digit: read.digit }, stop: read.digit === '2' });
    if (read.status) events.push({ eventId: `${read.callId}:${read.status}`, providerMessageId: read.callId, status: read.status, details: read.duration !== null ? { duration: read.duration } : undefined });
    if (row.provider === 'twilio' && kind === 'gather') {
      const script = await this.database.inTenant(row.tenant_id, async (client) => (await client.query<{ content: VoiceScript }>('SELECT content FROM channels.messages WHERE provider_id = $1 AND provider_message_id = $2', [row.id, read.callId])).rows[0]?.content);
      if (script) return { answer: { twiml: twimlAfterKey(script, read.digit, this.callbackUrl(row, 'gather')) }, events };
    }
    return { answer: {}, events };
  }

  /** Key 1: a lead (the person asked for a call back), once per call, through the one lead intake. Key 2 is the stop (handled with the consent). */
  private async afterEvent(client: pg.PoolClient, message: ChannelMessageRow, event: ChannelEvent): Promise<void> {
    if (keyMeaning(String(event.details?.digit ?? '')) !== 'callback' || !message.contact_id || message.details.leadId) return;
    const contact = (await client.query<{ phone: string | null; first_name: string | null; last_name: string | null; email: string | null }>('SELECT phone, first_name, last_name, email FROM contacts.contacts WHERE id = $1', [message.contact_id])).rows[0];
    if (!contact?.phone) return;
    // Resolved when needed: the leads module is not a dependency of the channels module.
    const intake = this.moduleRef.get(LeadIntakeService, { strict: false });
    const now = event.at ?? new Date();
    const result = await intake.intake(client, message.tenant_id, {
      brandId: message.brand_id,
      source: 'voice_ivr',
      title: 'Asked for a call back (voice call, key 1)',
      externalRef: null,
      person: { email: contact.email, phone: contact.phone, whatsapp: null, firstName: contact.first_name, lastName: contact.last_name, name: null, companyName: null, city: null, language: (['en', 'ar', 'hi'] as const).find((item) => item === message.content.language) ?? 'en' },
      utm: {},
      consents: [],
      consentPending: false,
      // The person pressed 1 to be called back: a service reply, never marketing consent.
      noConsentBasis: 'service_reply_only',
      proof: `Key 1 pressed on voice call ${message.id}`,
      ledgerSource: 'api',
      ip: null,
      userAgent: null,
      event: { type: 'lead_received', channel: null, summary: { via: 'voice', source: 'voice_ivr' } },
      occurredAt: now,
      details: { message: 'Pressed 1 on a voice call to ask for a call back.' },
      channel: 'sms',
    });
    if (result.leadId) await client.query(`UPDATE channels.messages SET details = details || jsonb_build_object('leadId', $2::text) WHERE id = $1`, [message.id, result.leadId]);
  }

  private async call(request: BuiltRequest): Promise<{ status: number; body: string }> {
    const target = await checkAddress(request.url.replace(/\?.*$/, ''), { production: this.config.nodeEnv === 'production', allowPrivateHosts: this.config.integrationsAllowPrivateHosts });
    const url = new URL(request.url);
    const answer = await pinnedRequest(target, request.method, `${url.pathname}${url.search}`, request.headers, request.body, 15_000);
    return { status: answer.status, body: answer.body };
  }

  private async dial(tenantId: string, row: ProviderRow, phone: string, script: VoiceScript, messageId: string): Promise<{ ok: true; id: string } | { ok: false; failure: string }> {
    if (row.mode !== 'live') return { ok: true, id: `practice-call.${messageId}` };
    if (!(await this.live.allowed(tenantId))) return { ok: false, failure: 'live_sending_off' };
    if (!liveCallsAllowed()) return { ok: false, failure: 'live_calls_off' };
    const key = this.providers.keyOf(row);
    if (!key) return { ok: false, failure: 'credential_rejected' };
    try {
      if (row.provider === 'twilio') {
        const answer = await this.call(twilioCallRequest({ accountSid: row.settings.accountSid!, authToken: key, to: phone, from: row.settings.callerId!, twiml: twimlMenu(script, this.callbackUrl(row, 'gather')), statusUrl: this.callbackUrl(row, 'status') }));
        return twilioCallAnswer(answer.status, answer.body);
      }
      const [apiKey = '', apiToken = ''] = key.split(':');
      const answer = await this.call(exotelCallRequest({ accountSid: row.settings.accountSid!, apiKey, apiToken, subdomain: row.settings.subdomain ?? 'api.exotel.com', to: phone, callerId: row.settings.callerId!, flowUrl: row.settings.flowUrl!, statusUrl: this.callbackUrl(row, 'status') }));
      return exotelCallAnswer(answer.status, answer.body);
    } catch {
      return { ok: false, failure: 'provider_unreachable' };
    }
  }

  /** POST /v1/channels/voice/test-call { brandId, contactId, category, script: { language, text | recordingUrl } }. */
  async testCall(company: CompanyContext, body: unknown, language: Language, now = new Date()) {
    if (!can(company, 'sends:send')) throw ApiError.forbidden();
    const input = objectWithOnly(body, ['brandId', 'contactId', 'category', 'script']);
    const problems: FieldProblem[] = [];
    if (typeof input.brandId !== 'string' || !isUuid(input.brandId)) problems.push({ field: 'brandId', code: 'field_required' });
    if (typeof input.contactId !== 'string' || !isUuid(input.contactId)) problems.push({ field: 'contactId', code: 'field_required' });
    const category = (input.category ?? 'promotional') as Category;
    if (!VOICE_CATEGORIES.includes(category)) problems.push({ field: 'category', code: 'invalid_choice' });
    const script = readScript(input.script, problems);
    if (problems.length) throw ApiError.invalidFields(problems);
    const brandId = input.brandId as string;
    const contactId = input.contactId as string;
    const { brand, provider } = await this.database.inTenant(company.tenantId, async (client) => {
      const found = await this.providers.brand(client, company, brandId);
      const contact = (await client.query<{ brand_ids: string[] | null }>(`SELECT brand_ids FROM contacts.contacts WHERE id = $1 AND status = 'active' AND erased_at IS NULL`, [contactId])).rows[0];
      if (!contact || (company.brandIds && contact.brand_ids && !contact.brand_ids.some((id) => company.brandIds!.includes(id)))) throw ApiError.invalidFields([{ field: 'contactId', code: 'invalid_choice' }]);
      return { brand: found, provider: await this.providers.row(client, found.id, 'voice') };
    });
    if (!provider) throw new ApiError(409, 'channel_not_set_up');
    const [result] = await this.guard.checkMany(company.tenantId, { channel: 'voice', category, stage: 'send', content: { text: script.text ?? '', language: script.language } }, [{ contactId, governorRef: `voice:${randomUUID()}` }], language, now);
    const compliance = { ...storedResult(result!), reasons: result!.reasons.map((reason) => ({ code: reason.code, outcome: reason.outcome, message: reason.message })) };
    const label = `${brand.name} · voice`;
    const content = { language: script.language, text: script.text, recordingUrl: script.recordingUrl };
    if (result!.decision === 'block') {
      const blocked = await this.database.inTenant(company.tenantId, (client) =>
        this.messages.create(client, { brandId, channel: 'voice', provider, contactId, kind: 'test', category, status: 'blocked', content, compliance, failure: result!.reasons.filter((reason) => reason.outcome === 'block').map((reason) => reason.code).join(', ').slice(0, 300), createdBy: company.userId, label }),
      );
      return messageView(blocked);
    }
    const queued = await this.database.inTenant(company.tenantId, (client) => this.messages.create(client, { brandId, channel: 'voice', provider, contactId, kind: 'test', category, status: 'queued', content, compliance, createdBy: company.userId, label }));
    const outcome = await this.dial(company.tenantId, provider, result!.address ?? '', script, queued.id);
    if (!outcome.ok && result!.governor?.ref) await this.governor.release(company.tenantId, [result!.governor.ref]);
    const done = await this.database.inTenant(company.tenantId, async (client) => {
      const sent = await this.messages.sent(client, queued, outcome, now);
      return outcome.ok ? this.messages.setStatus(client, sent, { eventId: `ringing:${sent.id}`, status: 'ringing', at: now }) : sent;
    });
    return messageView(done);
  }
}
