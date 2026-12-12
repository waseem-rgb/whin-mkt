// M06-01: the single sending gate every email send passes (M06-03 calls `check` per batch). It
// decides, in this order (WD-37):
// 1. the brand has a provider set-up (live: tested and connected);
// 2. the From address is on one of the brand's sending domains;
// 3. sandbox on → only the company's own team may receive; sandbox off → the domain must be
//    verified (SPF, DKIM, DMARC and the provider's return path all found);
// 4. per recipient: not on the suppression list; a team address with no contact passes (test
//    sends); anyone else must be a contact and pass the Compliance guard (M07-08: the one guard
//    every channel calls — country pack rules: consent for email, unsubscribe link on promotional
//    email…). Its answer comes back per recipient (`compliance`) to be stored with the message.
// It also gives the limits sending must keep (configured, with the warm-up ceiling).
import { GovernorService } from '../channels/governor.service.js';
import { LIVE_SENDING_OFF, LiveSendingService } from '../channels/live-sending.service.js';
import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import type { Language } from '../../errors/messages.js';
import { AuditService } from '../audit/audit.service.js';
import { ComplianceGuardService, type GuardStage, type StoredGuardResult, storedResult } from '../compliance/compliance-guard.service.js';
import type { Category } from '../country-packs/pack-types.js';
import type { CompanyContext } from '../identity/session-context.js';
import { ChannelsService, type DomainRow, newWebhookSecret, secretContext } from './channels.service.js';
import { EMAIL_DELIVERY, type EmailDelivery } from './delivery.js';
import { EmailEventsService, maskEmail } from './events.service.js';
import { signedGenericEvent } from './providers/generic.js';
import { adapterFor } from './providers/registry.js';
import { mockAdapter } from './providers/smtp.js';
import { emailOf, type EventType, type OutgoingEmail, type SmtpMessageSpec } from './providers/types.js';
import { mocksAllowed, mailboxUrl } from '../../mocks.js';
import { emailProviderLocation, processingAllowed, regionSettings } from '../tenant/data-region.js';
import { pausesCategory } from './deliverability.js';

export type GateInput = {
  brandId: string;
  from: string;
  /** M20-11: ref / dedupKey for the Send Governor (a sender's own message reference). */
  recipients: { email: string; contactId?: string | null; ref?: string | null; dedupKey?: string | null }[];
  category: Category;
  hasUnsubscribeLink: boolean;
  scheduledAt?: string;
  /** M07-08: schedule (a summary) or send (each message); default send. */
  stage?: GuardStage;
};

export type GateReason = { code: string; message?: string };
export type GateDecision = {
  /** False when the whole send is refused (reasons say why). */
  allowed: boolean;
  reasons: GateReason[];
  /** governorRef: admitted by the Send Governor under this reference (release it if the provider fails). */
  recipients: { email: string; allowed: boolean; team: boolean; reasons: GateReason[]; compliance: StoredGuardResult | null; governorRef?: string | null }[];
  sandbox: boolean;
  mode: 'mock' | 'live' | null;
  domain: { domain: string; status: DomainRow['status'] } | null;
  limits: { perSecond: number; perDay: number; warmupCeiling: number | null } | null;
};

const CATEGORIES: Category[] = ['promotional', 'transactional', 'service'] as Category[];

/** What the test email says, in the sender's language. */
const TEST_TEXTS: Record<Language, { subject: string; body: string }> = {
  en: { subject: 'Test email from {brand}', body: 'This is a test email from {brand}, sent through {provider} from {from}. If you can read it, sending works.' },
  ar: { subject: 'رسالة تجريبية من {brand}', body: 'هذه رسالة تجريبية من {brand}، أُرسلت عبر {provider} من {from}. إذا كنت تقرؤها فالإرسال يعمل.' },
  hi: { subject: '{brand} की ओर से टेस्ट ईमेल', body: 'यह {brand} की ओर से टेस्ट ईमेल है, जो {provider} के ज़रिए {from} से भेजा गया। अगर आप इसे पढ़ पा रहे हैं, तो भेजना काम कर रहा है।' },
};

const SIMULATIONS: Record<string, { type: EventType; bounce?: 'hard' | 'soft'; url?: string; reason?: string }> = {
  delivered: { type: 'delivered' },
  bounce_hard: { type: 'bounced', bounce: 'hard', reason: '550 5.1.1 mailbox does not exist (simulated)' },
  bounce_soft: { type: 'bounced', bounce: 'soft', reason: '452 4.2.2 mailbox full (simulated)' },
  complaint: { type: 'complained' },
  open: { type: 'opened' },
  click: { type: 'clicked', url: 'https://www.example.com/offer' },
  unsubscribe: { type: 'unsubscribed' },
};
export const SIMULATION_TYPES = Object.keys(SIMULATIONS);

const PROVIDER_NAMES: Record<string, string> = { mock: 'Mock provider', ses: 'Amazon SES', sendgrid: 'SendGrid', brevo: 'Brevo', mailgun: 'Mailgun', smtp: 'SMTP', resend: 'Resend' };

@Injectable()
export class SendingGateService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ComplianceGuardService) private readonly guard: ComplianceGuardService,
    @Inject(ChannelsService) private readonly channels: ChannelsService,
    @Inject(EmailEventsService) private readonly events: EmailEventsService,
    @Inject(EMAIL_DELIVERY) private readonly delivery: EmailDelivery,
    @Inject(LiveSendingService) private readonly live: LiveSendingService,
    @Inject(GovernorService) private readonly governor: GovernorService,
  ) {}

  /** The gate. Reads only; the caller records the send (and its audit entry). */
  async check(tenantId: string, input: GateInput, language: Language, now = new Date()): Promise<GateDecision> {
    const from = emailOf(input.from);
    const fromDomain = from?.split('@')[1] ?? null;
    return this.database.inTenant(tenantId, async (client) => {
      const config = await this.channels.configRow(client, input.brandId);
      const domains = await client.query<DomainRow>('SELECT * FROM email.sending_domains WHERE brand_id = $1', [input.brandId]);
      const domain = domains.rows.find((row) => row.domain === fromDomain) ?? null;
      const decision: GateDecision = {
        allowed: true,
        reasons: [],
        recipients: [],
        sandbox: config?.sandbox ?? true,
        mode: config?.mode ?? null,
        domain: domain ? { domain: domain.domain, status: domain.status } : null,
        limits: config ? this.channels.limitsOf(config, domains.rows, now) : null,
      };
      const block = (code: string) => {
        decision.allowed = false;
        decision.reasons.push({ code });
      };
      if (!config) block('email_provider_not_set');
      else if (config.mode === 'live' && config.status !== 'connected') block('email_provider_not_connected');
      // M20-14: promotional email of a brand paused for its complaint or bounce rate (transactional goes on).
      if (config?.promo_paused_at && pausesCategory(input.category)) block('email_promotional_paused');
      if (!domain) block('email_from_domain_unknown');
      else if (!decision.sandbox && domain.status !== 'verified') block('email_domain_unverified');

      const team = await this.teamAddresses(client);
      const addresses = input.recipients.map((recipient) => emailOf(recipient.email) ?? recipient.email.toLowerCase());
      const suppressed = await this.events.suppressed(client, addresses);
      const pending: { email: string; isTeam: boolean; reasons: GateReason[]; contactId: string | null; guarded: boolean; ref: string | null; dedupKey: string | null }[] = [];
      for (const [index, recipient] of input.recipients.entries()) {
        const email = addresses[index]!;
        const isTeam = team.has(email);
        const reasons: GateReason[] = [];
        if (!emailOf(recipient.email)) reasons.push({ code: 'email_address_invalid' });
        if (suppressed.has(email)) reasons.push({ code: 'email_suppressed', message: suppressed.get(email) });
        if (decision.sandbox && !isTeam) reasons.push({ code: 'email_sandbox_team_only' });
        const guarded = !isTeam || Boolean(recipient.contactId);
        const contactId = guarded ? (recipient.contactId ?? (await this.contactFor(client, email))) : null;
        if (guarded && !contactId) reasons.push({ code: 'email_not_a_contact' });
        pending.push({ email, isTeam, reasons, contactId, guarded, ref: recipient.ref ?? null, dedupKey: recipient.dedupKey ?? null });
      }
      // M07-08: the Compliance guard (one entry point for every channel), for everyone at once.
      const toCheck = pending.filter((item) => item.contactId);
      const results = toCheck.length
        ? await this.guard.checkMany(
            tenantId,
            { channel: 'email', category: input.category, stage: input.stage ?? 'send', brandId: input.brandId, ...(input.scheduledAt ? { scheduledAt: input.scheduledAt } : {}), sender: { emailFrom: from ?? input.from, hasUnsubscribeLink: input.hasUnsubscribeLink } },
            toCheck.map((item) => ({ contactId: item.contactId, governorRef: item.ref, dedupKey: item.dedupKey })),
            language,
            now,
          )
        : [];
      const byContact = new Map(toCheck.map((item, index) => [item, results[index]!]));
      for (const item of pending) {
        const result = byContact.get(item);
        // Blocks refuse; warnings are kept with the message (compliance) but do not stop it.
        if (result) item.reasons.push(...result.reasons.filter((reason) => reason.outcome === 'block').map((reason) => ({ code: `compliance:${reason.code}`, message: reason.message })));
        decision.recipients.push({ email: item.email, allowed: item.reasons.length === 0 && decision.allowed, team: item.isTeam, reasons: item.reasons, compliance: result ? storedResult(result) : null, governorRef: result?.governor?.ref ?? null });
      }
      return decision;
    }).then(async (decision) => {
      // M20-11: a message the gate refuses for its own reasons (suppressed, sandbox, provider) is not counted.
      const refused = decision.recipients.filter((item) => !item.allowed && item.governorRef).map((item) => item.governorRef!);
      if (refused.length) await this.governor.release(tenantId, refused);
      for (const item of decision.recipients) if (!item.allowed) item.governorRef = null;
      return decision;
    });
  }

  /**
   * M20 fix round 1: a message the gate admitted (governorRef) that did not go out after all — a
   * provider failure, live sending off, an error while building it: its place under the Send
   * Governor's cap is given back. Never throws (the sender's own outcome stands).
   */
  async release(tenantId: string, ref: string | null | undefined): Promise<void> {
    if (!ref) return;
    await this.governor.release(tenantId, [ref]).catch(() => undefined);
  }

  private async teamAddresses(client: pg.PoolClient): Promise<Set<string>> {
    const { rows } = await client.query<{ email: string }>('SELECT lower(u.email) AS email FROM identity.memberships m JOIN identity.users u ON u.id = m.user_id');
    return new Set(rows.map((row) => row.email));
  }

  private async contactFor(client: pg.PoolClient, email: string): Promise<string | null> {
    const { rows } = await client.query<{ id: string }>(`SELECT id FROM contacts.contacts WHERE email = $1 AND status = 'active' AND erased_at IS NULL AND merged_into IS NULL LIMIT 1`, [email]);
    return rows[0]?.id ?? null;
  }

  /** POST …/check-send: the gate's answer for one typed address (nothing is sent). */
  async dryRun(company: CompanyContext, brandId: string, body: unknown, language: Language): Promise<GateDecision> {
    const input = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
    const email = emailOf(input.email);
    const category = input.category ?? 'promotional';
    const problems = [];
    if (!email) problems.push({ field: 'email', code: 'field_invalid' as const });
    if (!CATEGORIES.includes(category as Category)) problems.push({ field: 'category', code: 'invalid_choice' as const });
    if (problems.length) throw ApiError.invalidFields(problems);
    const from = await this.fromAddress(company, brandId, input.domainId);
    return this.check(company.tenantId, { brandId, from, recipients: [{ email: email! }], category: category as Category, hasUnsubscribeLink: true, stage: 'check' }, language);
  }

  /** hello@<domain>: the chosen domain, else the brand's first verified one, else its first one. */
  private async fromAddress(company: CompanyContext, brandId: string, domainId: unknown): Promise<string> {
    return this.database.inTenant(company.tenantId, async (client) => {
      await this.channels.brand(client, company, brandId);
      const { rows } = await client.query<DomainRow>(`SELECT * FROM email.sending_domains WHERE brand_id = $1 ORDER BY (status = 'verified') DESC, domain`, [brandId]);
      const chosen = typeof domainId === 'string' ? rows.find((row) => row.id === domainId) : rows[0];
      if (!chosen) throw new ApiError(409, 'email_no_domain');
      return `hello@${chosen.domain}`;
    });
  }

  /**
   * "Send a test email": to the signed-in person only (a team address), through the gate and the
   * brand's provider (mock: this copy's Mailpit). Audited as a send.
   */
  async testSend(company: CompanyContext, brandId: string, body: unknown, user: { email: string; name: string }, language: Language) {
    const input = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
    const from = await this.fromAddress(company, brandId, input.domainId);
    const decision = await this.check(company.tenantId, { brandId, from, recipients: [{ email: user.email }], category: 'service' as Category, hasUnsubscribeLink: false }, language);
    const { brand, config, region } = await this.database.inTenant(company.tenantId, async (client) => ({
      brand: await this.channels.brand(client, company, brandId),
      config: await this.channels.configRow(client, brandId),
      region: await regionSettings(client, company.tenantId),
    }));
    // M19 fix round 1: the test email obeys the data region like every other send, and says why.
    if (config && !processingAllowed(emailProviderLocation(config.provider, config.mode, config.settings as Record<string, unknown>), region)) {
      decision.allowed = false;
      decision.reasons.push({ code: 'email_region_not_allowed' });
    }
    const blocked = !decision.allowed || !decision.recipients[0]?.allowed;
    const ourId = randomUUID();
    let messageId: string | null = null;
    let failure: string | null = null;
    if (!blocked && config) {
      const texts = TEST_TEXTS[language];
      const fill = (text: string) => text.replace('{brand}', brand.name).replace('{provider}', PROVIDER_NAMES[config.provider]!).replace('{from}', from);
      const escape = (text: string) => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
      const email: OutgoingEmail = {
        from: { email: from, name: brand.name },
        to: { email: user.email, name: user.name },
        subject: fill(texts.subject),
        text: fill(texts.body),
        html: `<div dir="${language === 'ar' ? 'rtl' : 'ltr'}" lang="${language}" style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5"><p>${escape(fill(texts.body))}</p></div>`,
        metadata: { whin_message_id: ourId },
      };
      try {
        if (config.mode === 'mock') messageId = (await this.delivery.mock(mockAdapter.buildSend(email, { settings: {}, secrets: {} }) as SmtpMessageSpec)).messageId;
        else if (!(await this.live.allowed(company.tenantId))) failure = LIVE_SENDING_OFF;
        else {
          const adapter = adapterFor(config.provider);
          const credentials = this.channels.credentialsOf(config);
          const spec = adapter.buildSend(email, credentials, new Date());
          const answer = spec.kind === 'smtp' ? await this.delivery.smtp(spec, credentials) : await this.delivery.http(spec);
          if (!answer.ok) failure = 'provider_error';
          messageId = adapter.messageIdFrom(answer.status, answer.headers, answer.body);
        }
      } catch {
        failure = 'provider_unreachable';
      }
    }
    await this.database.inTenant(company.tenantId, (client) =>
      this.audit.record(client, {
        action: 'send',
        record: { type: 'email_provider', id: config?.id ?? null, label: brand.name },
        after: {
          kind: 'test_email',
          to: maskEmail(user.email.toLowerCase()),
          from,
          result: blocked ? 'refused' : failure ?? 'sent',
          reasons: [...decision.reasons, ...(decision.recipients[0]?.reasons ?? [])].map((reason) => reason.code).join(', ') || null,
        },
      }),
    );
    return { sent: !blocked && !failure, failure, messageId, to: user.email, decision, mailpitUrl: config?.mode === 'mock' ? this.mailpitUrl() : null };
  }

  private mailpitUrl(): string | null {
    return mailboxUrl(this.config);
  }

  /**
   * Local mode only: a signed provider event (delivered, bounce, complaint, open, click,
   * unsubscribe) sent through the same webhook path a real provider uses.
   */
  async simulate(company: CompanyContext, brandId: string, body: unknown) {
    if (!mocksAllowed(this.config)) throw ApiError.notFound();
    const input = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
    const simulation = typeof input.type === 'string' ? SIMULATIONS[input.type] : undefined;
    const email = emailOf(input.email);
    const problems = [];
    if (!simulation) problems.push({ field: 'type', code: 'invalid_choice' as const });
    if (!email) problems.push({ field: 'email', code: 'field_invalid' as const });
    if (problems.length) throw ApiError.invalidFields(problems);
    const config = await this.database.inTenant(company.tenantId, async (client) => {
      await this.channels.brand(client, company, brandId);
      return this.channels.configRow(client, brandId);
    });
    if (!config) throw new ApiError(409, 'email_provider_not_set');
    if (config.mode !== 'mock') throw new ApiError(409, 'email_mock_only');
    let secret: string;
    if (config.webhook_secret_encrypted) secret = this.channels.box.open(config.webhook_secret_encrypted, secretContext(company.tenantId, config.id, 'webhook'));
    else {
      secret = newWebhookSecret();
      await this.database.inTenant(company.tenantId, (client) =>
        client.query('UPDATE email.provider_configs SET webhook_secret_encrypted = $2 WHERE id = $1', [config.id, this.channels.box.seal(secret, secretContext(company.tenantId, config.id, 'webhook'))]),
      );
    }
    const eventId = `sim_${randomUUID()}`;
    const request = signedGenericEvent(secret, { id: eventId, email: email!, ...simulation! });
    await this.database.inTenant(company.tenantId, (client) =>
      this.audit.record(client, { action: 'send', record: { type: 'email_provider', id: config.id, label: 'mock' }, after: { simulatedEvent: input.type as string, eventId, to: maskEmail(email!) } }),
    );
    const result = await this.events.receive(config.id, Buffer.from(request.rawBody), request.headers, null);
    return { eventId, type: simulation!.type, ...result };
  }
}
