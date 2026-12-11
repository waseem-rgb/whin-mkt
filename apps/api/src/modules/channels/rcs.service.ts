// M20-05: RCS business messages. Per brand an RCS agent (Google RBM: agent id and its sealed
// service-account key; or the practice agent on this computer). "Send a test RCS message" to a
// contact: text or a rich card (title, text, image link, up to 4 buttons or suggested replies),
// through the Send Governor and the Compliance guard (the country pack's RCS rules: consent for the
// "rcs" purpose, the promotional window). The number's RCS capability is checked first: a number
// that cannot get RCS is not sent (rcs_not_capable), so a fallback rule (M20-12) can take over.
// Webhooks (delivered, read, reply, suggestion clicked) are signed and accepted once per event id.
import { randomUUID } from 'node:crypto';
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { Database } from '../../database/database.js';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import type { Language } from '../../errors/messages.js';
import { ComplianceGuardService, storedResult } from '../compliance/compliance-guard.service.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import type { Category } from '../country-packs/pack-types.js';
import { pinnedRequest } from '../email/delivery.js';
import { can, type CompanyContext } from '../identity/session-context.js';
import { checkAddress } from '../integrations/url-policy.js';
import { parseServiceAccount } from '../push/app-push.js';
import { fcmTokenAnswer } from '../push/app-push.js';
import { GovernorService } from './governor.service.js';
import { LiveSendingService } from './live-sending.service.js';
import { liveCallsAllowed } from './channel-adapters.js';
import { ChannelMessagesService, messageView } from './channel-messages.service.js';
import { ChannelProvidersService, type ProviderRow } from './channel-providers.service.js';
import { type BuiltRequest, capabilityAnswer, capabilityRequest, practiceCapable, type RcsButton, type RcsContent, rbmTokenRequest, readWebhook, sendAnswer, sendRequest, STOP_WORDS } from './rbm.js';

const RCS_CATEGORIES: readonly Category[] = ['promotional', 'transactional', 'service'];

export function readContent(value: unknown, problems: FieldProblem[]): RcsContent {
  const input = objectWithOnly(value ?? {}, ['kind', 'text', 'title', 'imageUrl', 'buttons']);
  const kind = input.kind === 'card' ? 'card' : input.kind === 'text' || input.kind === undefined ? 'text' : null;
  if (!kind) problems.push({ field: 'content.kind', code: 'invalid_choice' });
  const text = typeof input.text === 'string' ? input.text.trim() : '';
  if (!text) problems.push({ field: 'content.text', code: 'field_required' });
  else if (text.length > (kind === 'card' ? 2000 : 3072)) problems.push({ field: 'content.text', code: 'field_too_long' });
  const title = typeof input.title === 'string' && input.title.trim() ? input.title.trim() : null;
  if (title && title.length > 200) problems.push({ field: 'content.title', code: 'field_too_long' });
  const imageUrl = typeof input.imageUrl === 'string' && input.imageUrl.trim() ? input.imageUrl.trim() : null;
  if (imageUrl && (!/^https:\/\/[^\s<>"]+$/.test(imageUrl) || imageUrl.length > 500)) problems.push({ field: 'content.imageUrl', code: 'field_invalid' });
  const buttons: RcsButton[] = [];
  if (input.buttons !== undefined) {
    if (!Array.isArray(input.buttons) || input.buttons.length > 4) problems.push({ field: 'content.buttons', code: 'field_invalid' });
    else
      input.buttons.forEach((item, index) => {
        const button = objectWithOnly(item ?? {}, ['type', 'text', 'url']);
        const type = button.type === 'url' ? 'url' : 'reply';
        const words = typeof button.text === 'string' ? button.text.trim() : '';
        const url = typeof button.url === 'string' ? button.url.trim() : '';
        if (!words || words.length > 25) problems.push({ field: `content.buttons.${index}.text`, code: 'field_invalid' });
        if (type === 'url' && (!/^https:\/\/[^\s<>"]+$/.test(url) || url.length > 500)) problems.push({ field: `content.buttons.${index}.url`, code: 'field_invalid' });
        buttons.push({ type, text: words, ...(type === 'url' ? { url } : {}) });
      });
  }
  return { kind: kind ?? 'text', text, title: kind === 'card' ? title : null, imageUrl: kind === 'card' ? imageUrl : null, buttons };
}

@Injectable()
export class RcsService implements OnModuleInit {
  private readonly tokens = new Map<string, { token: string; expiresAt: Date }>();

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(ComplianceGuardService) private readonly guard: ComplianceGuardService,
    @Inject(GovernorService) private readonly governor: GovernorService,
    @Inject(LiveSendingService) private readonly live: LiveSendingService,
    @Inject(ChannelProvidersService) private readonly providers: ChannelProvidersService,
    @Inject(ChannelMessagesService) private readonly messages: ChannelMessagesService,
  ) {}

  onModuleInit(): void {
    this.messages.registerWebhook('rcs', (row, raw, headers) => {
      const event = readWebhook(raw, headers['x-goog-signature'], this.providers.webhookSecretOf(row));
      if (!event) return null;
      if (event.kind === 'verify') return { answer: { secret: event.secret }, events: [] };
      if (event.kind === 'status') return { answer: {}, events: [{ eventId: event.eventId, providerMessageId: event.messageId, messageId: event.messageId, status: event.status, at: event.at }] };
      if (event.kind === 'reply') return { answer: {}, events: [{ eventId: event.eventId, phone: event.phone, status: 'replied', details: { reply: event.text.slice(0, 200), ...(event.postback ? { postback: event.postback } : {}) }, stop: STOP_WORDS.test(event.text), at: event.at }] };
      return { answer: {}, events: [] };
    });
    this.messages.registerSimulator('rcs', (body) => {
      if (body.event === 'delivered' || body.event === 'read') return { status: body.event };
      if (body.event === 'reply') {
        const text = typeof body.text === 'string' && body.text.trim() ? body.text.trim().slice(0, 200) : 'Yes';
        return { status: 'replied', details: { reply: text }, stop: STOP_WORDS.test(text) };
      }
      return null;
    });
    this.providers.registerTester('rcs', 'google_rbm', async (row, key, now) => {
      const account = key ? parseServiceAccount(key) : null;
      if (!account) return 'key_missing';
      return (await this.accessToken(account, now)) ? null : 'credential_rejected';
    });
  }

  private async call(request: BuiltRequest): Promise<{ status: number; body: string }> {
    const target = await checkAddress(request.url.replace(/\?.*$/, ''), { production: this.config.nodeEnv === 'production', allowPrivateHosts: this.config.integrationsAllowPrivateHosts });
    const url = new URL(request.url);
    const answer = await pinnedRequest(target, request.method, `${url.pathname}${url.search}`, request.headers, request.body, 15_000);
    return { status: answer.status, body: answer.body };
  }

  private async accessToken(account: NonNullable<ReturnType<typeof parseServiceAccount>>, now: Date): Promise<string | null> {
    const cached = this.tokens.get(account.clientEmail);
    if (cached && cached.expiresAt.getTime() > now.getTime()) return cached.token;
    try {
      const answer = await this.call(rbmTokenRequest(account, now));
      const token = fcmTokenAnswer(answer.status, answer.body, now);
      if (token) this.tokens.set(account.clientEmail, token);
      return token?.token ?? null;
    } catch {
      return null;
    }
  }

  /** Practice: answered here. Live: the capability check, then the agent message (switches checked first). */
  private async deliver(tenantId: string, row: ProviderRow, phone: string, messageId: string, content: RcsContent, now: Date): Promise<{ ok: true; id: string } | { ok: false; failure: string }> {
    if (row.mode !== 'live') return practiceCapable(phone) ? { ok: true, id: `practice-rcs.${messageId}` } : { ok: false, failure: 'rcs_not_capable' };
    if (!(await this.live.allowed(tenantId))) return { ok: false, failure: 'live_sending_off' };
    if (!liveCallsAllowed()) return { ok: false, failure: 'live_calls_off' };
    const key = this.providers.keyOf(row);
    const account = key ? parseServiceAccount(key) : null;
    const agentId = row.settings.agentId;
    if (!account || !agentId) return { ok: false, failure: 'credential_rejected' };
    const token = await this.accessToken(account, now);
    if (!token) return { ok: false, failure: 'credential_rejected' };
    try {
      const capable = capabilityAnswer((await this.call(capabilityRequest(agentId, phone, token, randomUUID()))).status);
      if (capable === 'not_capable') return { ok: false, failure: 'rcs_not_capable' };
      const answer = await this.call(sendRequest(agentId, phone, token, messageId, content));
      return sendAnswer(answer.status, answer.body);
    } catch {
      return { ok: false, failure: 'provider_unreachable' };
    }
  }

  /** POST /v1/channels/rcs/send-test { brandId, contactId, category, content }. */
  async sendTest(company: CompanyContext, body: unknown, language: Language, now = new Date()) {
    if (!can(company, 'sends:send')) throw ApiError.forbidden();
    const input = objectWithOnly(body, ['brandId', 'contactId', 'category', 'content']);
    const problems: FieldProblem[] = [];
    if (typeof input.brandId !== 'string' || !isUuid(input.brandId)) problems.push({ field: 'brandId', code: 'field_required' });
    if (typeof input.contactId !== 'string' || !isUuid(input.contactId)) problems.push({ field: 'contactId', code: 'field_required' });
    const category = (input.category ?? 'promotional') as Category;
    if (!RCS_CATEGORIES.includes(category)) problems.push({ field: 'category', code: 'invalid_choice' });
    const content = readContent(input.content, problems);
    if (problems.length) throw ApiError.invalidFields(problems);
    const brandId = input.brandId as string;
    const contactId = input.contactId as string;
    const { brand, provider } = await this.database.inTenant(company.tenantId, async (client) => {
      const found = await this.providers.brand(client, company, brandId);
      const contact = (await client.query<{ brand_ids: string[] | null }>(`SELECT brand_ids FROM contacts.contacts WHERE id = $1 AND status = 'active' AND erased_at IS NULL`, [contactId])).rows[0];
      if (!contact || (company.brandIds && contact.brand_ids && !contact.brand_ids.some((id) => company.brandIds!.includes(id)))) throw ApiError.invalidFields([{ field: 'contactId', code: 'invalid_choice' }]);
      return { brand: found, provider: await this.providers.row(client, found.id, 'rcs') };
    });
    if (!provider) throw new ApiError(409, 'channel_not_set_up');
    const ref = `rcs:${randomUUID()}`;
    const [result] = await this.guard.checkMany(company.tenantId, { channel: 'rcs', category, stage: 'send', content: { text: content.text, language } }, [{ contactId, governorRef: ref }], language, now);
    const compliance = storedResult(result!);
    const label = `${brand.name} · RCS`;
    const summary = { kind: content.kind, text: content.text.slice(0, 500), ...(content.title ? { title: content.title } : {}), ...(content.imageUrl ? { imageUrl: content.imageUrl } : {}), buttons: content.buttons };
    if (result!.decision === 'block') {
      const blocked = await this.database.inTenant(company.tenantId, (client) =>
        this.messages.create(client, { brandId, channel: 'rcs', provider, contactId, kind: 'test', category, status: 'blocked', content: summary, compliance: { ...compliance, reasons: result!.reasons.map((reason) => ({ code: reason.code, outcome: reason.outcome, message: reason.message })) }, failure: result!.reasons.filter((reason) => reason.outcome === 'block').map((reason) => reason.code).join(', ').slice(0, 300), createdBy: company.userId, label }),
      );
      return messageView(blocked);
    }
    const queued = await this.database.inTenant(company.tenantId, (client) =>
      this.messages.create(client, { brandId, channel: 'rcs', provider, contactId, kind: 'test', category, status: 'queued', content: summary, compliance: { ...compliance, reasons: result!.reasons.map((reason) => ({ code: reason.code, outcome: reason.outcome, message: reason.message })) }, createdBy: company.userId, label }),
    );
    const outcome = await this.deliver(company.tenantId, provider, result!.address ?? '', queued.id, content, now);
    // Not sent: the Send Governor does not count it.
    if (!outcome.ok && result!.governor?.ref) await this.governor.release(company.tenantId, [result!.governor.ref]);
    const done = await this.database.inTenant(company.tenantId, (client) => this.messages.sent(client, queued, outcome, now));
    return messageView(done);
  }
}
