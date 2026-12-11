// M20-10: direct mail through a print API. Per brand a print partner (Lob, PostGrid or the practice
// one; key sealed, last 4 shown), the return address and the price per piece. A person's postal
// address lives beside the contact (contacts:edit, audited). A piece (postcard or letter) is made
// from a front and back text with merge fields, previewed, and sent to one person through the Send
// Governor and the Compliance guard (postal-mail consent from the country pack); it needs a
// complete address in a country the partner serves, and the partner's address check runs first.
// Tracking webhooks (rendered, mailed, in transit, delivered, returned; signed, once each) move the
// piece on; a returned piece marks the address undeliverable.
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import type pg from 'pg';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import type { Language } from '../../errors/messages.js';
import { AuditService } from '../audit/audit.service.js';
import { ComplianceGuardService, storedResult } from '../compliance/compliance-guard.service.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import type { Category } from '../country-packs/pack-types.js';
import { pinnedRequest } from '../email/delivery.js';
import { can, type CompanyContext } from '../identity/session-context.js';
import { checkAddress } from '../integrations/url-policy.js';
import { webhookToken } from '../messaging/providers/token-webhook.js';
import { liveCallsAllowed } from './channel-adapters.js';
import { type ChannelEvent, ChannelMessagesService, type ChannelMessageRow, messageView, type WebhookOutcome } from './channel-messages.service.js';
import { ChannelProvidersService, type ProviderRow } from './channel-providers.service.js';
import { GovernorService } from './governor.service.js';
import { LiveSendingService } from './live-sending.service.js';
import {
  type AddressCheck,
  addressProblems,
  type BuiltRequest,
  lobPieceRequest,
  lobVerifyAnswer,
  lobVerifyRequest,
  type MailFormat,
  merge,
  pieceAnswer,
  type PostalAddress,
  postgridPieceRequest,
  postgridVerifyAnswer,
  postgridVerifyRequest,
  practiceCheck,
  readLob,
  readPostgrid,
  SERVED,
  verifyLob,
} from './print-mail.js';

const MAIL_CATEGORIES: readonly Category[] = ['promotional', 'transactional', 'service'];
type AddressRow = { line1: string; line2: string | null; city: string; region: string | null; postal_code: string | null; country: string; undeliverable: boolean; undeliverable_at: Date | null; updated_at: Date };

export const addressView = (row: AddressRow | undefined) =>
  row ? { line1: row.line1, line2: row.line2, city: row.city, region: row.region, postalCode: row.postal_code, country: row.country, undeliverable: row.undeliverable, undeliverableAt: row.undeliverable_at, updatedAt: row.updated_at } : null;

const text = (value: unknown, max: number) => (typeof value === 'string' && value.trim() ? value.trim().slice(0, max + 1) : null);

/** The practice partner's webhook signature (hex HMAC-SHA256 of the body). */
export function practiceMailSignature(secret: string, body: Buffer | string): string {
  return createHmac('sha256', secret).update(body).digest('hex');
}

@Injectable()
export class MailService implements OnModuleInit {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ComplianceGuardService) private readonly guard: ComplianceGuardService,
    @Inject(GovernorService) private readonly governor: GovernorService,
    @Inject(LiveSendingService) private readonly live: LiveSendingService,
    @Inject(ChannelProvidersService) private readonly providers: ChannelProvidersService,
    @Inject(ChannelMessagesService) private readonly messages: ChannelMessagesService,
  ) {}

  onModuleInit(): void {
    this.messages.registerWebhook('mail', (row, raw, headers, now) => this.webhook(row, raw, headers, now));
    this.messages.onStatus('mail', (client, message, event) => this.afterEvent(client, message, event));
    this.messages.registerSimulator('mail', (body) => {
      const event = String(body.event ?? '');
      return ['rendered', 'mailed', 'in_transit', 'delivered', 'returned'].includes(event) ? { status: event as ChannelEvent['status'] } : null;
    });
    this.providers.registerTester('mail', 'lob', async (row, key) => (key && row.settings.fromLine1 ? null : 'key_missing'));
    this.providers.registerTester('mail', 'postgrid', async (row, key) => (key && row.settings.fromLine1 ? null : 'key_missing'));
  }

  // ---- the person's postal address (contacts:view reads, contacts:edit changes) ----

  private async contactRow(client: pg.PoolClient, company: CompanyContext, contactId: string) {
    if (!isUuid(contactId)) throw ApiError.notFound();
    const row = (await client.query<{ id: string; first_name: string | null; last_name: string | null; city: string | null; brand_ids: string[] | null; language: string | null }>(`SELECT id, first_name, last_name, city, brand_ids, language FROM contacts.contacts WHERE id = $1 AND status = 'active' AND erased_at IS NULL`, [contactId])).rows[0];
    if (!row || (company.brandIds && row.brand_ids && !row.brand_ids.some((id) => company.brandIds!.includes(id)))) throw ApiError.notFound();
    return row;
  }

  /** GET /v1/contacts/:id/postal-address. */
  async address(company: CompanyContext, contactId: string) {
    return this.database.inTenant(company.tenantId, async (client) => {
      await this.contactRow(client, company, contactId);
      return { address: addressView((await client.query<AddressRow>('SELECT * FROM contacts.postal_addresses WHERE contact_id = $1', [contactId])).rows[0]) };
    });
  }

  /** PUT /v1/contacts/:id/postal-address { line1, line2?, city, region?, postalCode?, country } (null clears it). */
  async saveAddress(company: CompanyContext, contactId: string, body: unknown) {
    if (!can(company, 'contacts:edit')) throw ApiError.forbidden();
    const clear = body === null || (typeof body === 'object' && body !== null && (body as Record<string, unknown>).clear === true);
    const input = clear ? {} : objectWithOnly(body, ['line1', 'line2', 'city', 'region', 'postalCode', 'country']);
    const problems: FieldProblem[] = [];
    const value = {
      line1: text(input.line1, 200),
      line2: text(input.line2, 200),
      city: text(input.city, 100),
      region: text(input.region, 100),
      postalCode: text(input.postalCode, 12),
      country: typeof input.country === 'string' ? input.country.trim().toUpperCase() : '',
    };
    if (!clear) {
      if (!value.line1) problems.push({ field: 'line1', code: 'field_required' });
      else if (value.line1.length > 200) problems.push({ field: 'line1', code: 'field_too_long' });
      if (value.line2 && value.line2.length > 200) problems.push({ field: 'line2', code: 'field_too_long' });
      if (!value.city) problems.push({ field: 'city', code: 'field_required' });
      else if (value.city.length > 100) problems.push({ field: 'city', code: 'field_too_long' });
      if (value.region && value.region.length > 100) problems.push({ field: 'region', code: 'field_too_long' });
      if (value.postalCode && !/^[A-Za-z0-9 -]{2,12}$/.test(value.postalCode)) problems.push({ field: 'postalCode', code: 'field_invalid' });
      if (!/^[A-Z]{2}$/.test(value.country)) problems.push({ field: 'country', code: 'field_required' });
      if (problems.length) throw ApiError.invalidFields(problems);
    }
    return this.database.inTenant(company.tenantId, async (client) => {
      const contact = await this.contactRow(client, company, contactId);
      const before = addressView((await client.query<AddressRow>('SELECT * FROM contacts.postal_addresses WHERE contact_id = $1', [contactId])).rows[0]);
      let after: ReturnType<typeof addressView> = null;
      if (clear) {
        await client.query('DELETE FROM contacts.postal_addresses WHERE contact_id = $1', [contactId]);
      } else {
        // A new address is deliverable again until a piece comes back.
        const row = (
          await client.query<AddressRow>(
            `INSERT INTO contacts.postal_addresses (contact_id, line1, line2, city, region, postal_code, country, updated_by)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
             ON CONFLICT (tenant_id, contact_id) DO UPDATE SET line1 = EXCLUDED.line1, line2 = EXCLUDED.line2, city = EXCLUDED.city, region = EXCLUDED.region,
               postal_code = EXCLUDED.postal_code, country = EXCLUDED.country, undeliverable = false, undeliverable_at = NULL, updated_by = EXCLUDED.updated_by, updated_at = now()
             RETURNING *`,
            [contactId, value.line1, value.line2, value.city, value.region, value.postalCode, value.country, company.userId],
          )
        ).rows[0]!;
        after = addressView(row);
      }
      // Field names and the country only: the address itself is not copied into the audit log.
      await this.audit.record(client, { action: 'update', record: { type: 'contact', id: contactId, label: [contact.first_name, contact.last_name].filter(Boolean).join(' ') || contactId }, before: { postalAddress: before ? before.country : null }, after: { postalAddress: after ? after.country : null } });
      return { address: after };
    });
  }

  // ---- the pieces ----

  private readPiece(body: unknown) {
    const input = objectWithOnly(body, ['brandId', 'contactId', 'category', 'format', 'front', 'back']);
    const problems: FieldProblem[] = [];
    if (typeof input.brandId !== 'string' || !isUuid(input.brandId)) problems.push({ field: 'brandId', code: 'field_required' });
    if (typeof input.contactId !== 'string' || !isUuid(input.contactId)) problems.push({ field: 'contactId', code: 'field_required' });
    const category = (input.category ?? 'promotional') as Category;
    if (!MAIL_CATEGORIES.includes(category)) problems.push({ field: 'category', code: 'invalid_choice' });
    const format = (input.format ?? 'postcard') as MailFormat;
    if (format !== 'postcard' && format !== 'letter') problems.push({ field: 'format', code: 'invalid_choice' });
    const max = format === 'postcard' ? 600 : 3000;
    const front = typeof input.front === 'string' ? input.front.trim() : '';
    const back = typeof input.back === 'string' ? input.back.trim() : '';
    if (!front) problems.push({ field: 'front', code: 'field_required' });
    else if (front.length > max) problems.push({ field: 'front', code: 'field_too_long' });
    if (back.length > max) problems.push({ field: 'back', code: 'field_too_long' });
    if (problems.length) throw ApiError.invalidFields(problems);
    return { brandId: input.brandId as string, contactId: input.contactId as string, category, format, front, back };
  }

  private async context(client: pg.PoolClient, company: CompanyContext, piece: { brandId: string; contactId: string; front: string; back: string }) {
    const brand = await this.providers.brand(client, company, piece.brandId);
    const contact = await this.contactRow(client, company, piece.contactId);
    const values = { firstName: contact.first_name, lastName: contact.last_name, city: contact.city, brand: brand.name };
    const rtl = contact.language === 'ar' || /[؀-ۿ]/.test(piece.front);
    return { brand, contact, rendered: { front: merge(piece.front, values), back: merge(piece.back, values) }, rtl };
  }

  /** POST /v1/channels/mail/preview: the piece with this person's merge fields filled in. */
  async preview(company: CompanyContext, body: unknown) {
    const piece = this.readPiece(body);
    return this.database.inTenant(company.tenantId, async (client) => {
      const { rendered, rtl } = await this.context(client, company, piece);
      return { format: piece.format, front: rendered.front, back: rendered.back, rtl };
    });
  }

  private returnAddress(brandName: string, row: ProviderRow): PostalAddress {
    const s = row.settings;
    return { name: s.fromName || brandName, line1: s.fromLine1 ?? '', line2: null, city: s.fromCity ?? '', region: s.fromRegion ?? null, postalCode: s.fromPostalCode ?? null, country: s.fromCountry ?? '' };
  }

  private async call(request: BuiltRequest): Promise<{ status: number; body: string }> {
    const target = await checkAddress(request.url, { production: this.config.nodeEnv === 'production', allowPrivateHosts: this.config.integrationsAllowPrivateHosts });
    const url = new URL(request.url);
    const answer = await pinnedRequest(target, request.method, `${url.pathname}${url.search}`, request.headers, request.body, 15_000);
    return { status: answer.status, body: answer.body };
  }

  /** The partner's address check (practice: postal code format); live only with both switches on. */
  private async checkWithPartner(tenantId: string, row: ProviderRow, to: PostalAddress): Promise<AddressCheck | { ok: false; reason: string }> {
    const partner = row.provider as 'practice' | 'lob' | 'postgrid';
    if (!SERVED[partner]?.includes(to.country)) return { ok: false, reason: 'country_not_served' };
    if (row.mode !== 'live') return practiceCheck(to);
    if (!(await this.live.allowed(tenantId))) return { ok: false, reason: 'live_sending_off' };
    if (!liveCallsAllowed()) return { ok: false, reason: 'live_calls_off' };
    const key = this.providers.keyOf(row);
    if (!key) return { ok: false, reason: 'credential_rejected' };
    try {
      if (partner === 'lob') {
        const answer = await this.call(lobVerifyRequest(key, to));
        return lobVerifyAnswer(answer.status, answer.body);
      }
      const answer = await this.call(postgridVerifyRequest(key, to));
      return postgridVerifyAnswer(answer.status, answer.body);
    } catch {
      return { ok: false, reason: 'provider_unreachable' };
    }
  }

  private async print(row: ProviderRow, input: Parameters<typeof lobPieceRequest>[0], messageId: string): Promise<{ ok: true; id: string } | { ok: false; failure: string }> {
    if (row.mode !== 'live') return { ok: true, id: `practice-piece.${messageId}` };
    try {
      const answer = await this.call(row.provider === 'lob' ? lobPieceRequest(input) : postgridPieceRequest(input));
      return pieceAnswer(answer.status, answer.body);
    } catch {
      return { ok: false, failure: 'provider_unreachable' };
    }
  }

  /** POST /v1/channels/mail/send-test { brandId, contactId, category, format, front, back }. */
  async sendTest(company: CompanyContext, body: unknown, language: Language, now = new Date()) {
    if (!can(company, 'sends:send')) throw ApiError.forbidden();
    const piece = this.readPiece(body);
    const prepared = await this.database.inTenant(company.tenantId, async (client) => {
      const context = await this.context(client, company, piece);
      const provider = await this.providers.row(client, piece.brandId, 'mail');
      const address = (await client.query<AddressRow>('SELECT * FROM contacts.postal_addresses WHERE contact_id = $1', [piece.contactId])).rows[0];
      return { ...context, provider, address };
    });
    if (!prepared.provider) throw new ApiError(409, 'channel_not_set_up');
    const provider = prepared.provider;
    const to: PostalAddress | null = prepared.address ? { name: [prepared.contact.first_name, prepared.contact.last_name].filter(Boolean).join(' ') || 'Resident', line1: prepared.address.line1, line2: prepared.address.line2, city: prepared.address.city, region: prepared.address.region, postalCode: prepared.address.postal_code, country: prepared.address.country } : null;
    // Needed before anything is checked or counted: a complete address the partner can post to.
    const missing = addressProblems(to);
    if (missing.length || !to) throw ApiError.invalidFields(missing.map((field) => ({ field: `address.${field}`, code: 'field_required' as const })));
    if (prepared.address?.undeliverable) throw new ApiError(409, 'mail_address_undeliverable');
    const label = `${prepared.brand.name} · ${piece.format}`;
    const content = { format: piece.format, front: prepared.rendered.front, back: prepared.rendered.back, rtl: prepared.rtl, country: to.country };
    const create = (status: 'blocked' | 'queued', compliance: Record<string, unknown> | null, failure?: string) =>
      this.database.inTenant(company.tenantId, (client) => this.messages.create(client, { brandId: piece.brandId, channel: 'mail', provider, contactId: piece.contactId, kind: 'test', category: piece.category, status, content, compliance, failure: failure ?? null, createdBy: company.userId, label }));
    const checked = await this.checkWithPartner(company.tenantId, provider, to);
    if (!checked.ok) return messageView(await create('blocked', null, checked.reason));
    const [result] = await this.guard.checkMany(company.tenantId, { channel: 'mail', category: piece.category, stage: 'send', content: { text: `${prepared.rendered.front}\n${prepared.rendered.back}`, language: prepared.rtl ? 'ar' : 'en' } }, [{ contactId: piece.contactId, governorRef: `mail:${randomUUID()}` }], language, now);
    const compliance = { ...storedResult(result!), reasons: result!.reasons.map((reason) => ({ code: reason.code, outcome: reason.outcome, message: reason.message })) };
    if (result!.decision === 'block') return messageView(await create('blocked', compliance, result!.reasons.filter((reason) => reason.outcome === 'block').map((reason) => reason.code).join(', ').slice(0, 300)));
    const queued = await create('queued', compliance);
    const key = this.providers.keyOf(provider) ?? '';
    const outcome = await this.print(provider, { key, format: piece.format, to, from: this.returnAddress(prepared.brand.name, provider), front: prepared.rendered.front, back: prepared.rendered.back, rtl: prepared.rtl, reference: queued.id }, queued.id);
    if (!outcome.ok && result!.governor?.ref) await this.governor.release(company.tenantId, [result!.governor.ref]);
    const done = await this.database.inTenant(company.tenantId, (client) => this.messages.sent(client, queued, outcome, now));
    return messageView(done);
  }

  /** Lob (signed), PostGrid (our token in its address), practice (our HMAC). */
  private webhook(row: ProviderRow, raw: Buffer, headers: Record<string, string | undefined>, now: Date): WebhookOutcome | null {
    const secret = this.providers.webhookSecretOf(row);
    const equal = (given: string | undefined, expected: string) => {
      const a = Buffer.from(given ?? '');
      const b = Buffer.from(expected);
      return a.length === b.length && timingSafeEqual(a, b);
    };
    let read: ReturnType<typeof readLob>;
    if (row.provider === 'lob') {
      if (!verifyLob(secret, headers['lob-signature-timestamp'], headers['lob-signature'], raw, now)) return null;
      read = readLob(raw);
    } else if (row.provider === 'postgrid') {
      if (!equal(headers['x-whin-token'], webhookToken(secret))) return null;
      read = readPostgrid(raw);
    } else {
      if (!equal(headers['x-whin-signature'], practiceMailSignature(secret, raw))) return null;
      read = readLob(raw);
    }
    if (!read) return { answer: {}, events: [] };
    return { answer: {}, events: [{ eventId: read.eventId, providerMessageId: read.pieceId, status: read.status }] };
  }

  /** A returned piece: the address is marked undeliverable (no more pieces until it is changed). */
  private async afterEvent(client: pg.PoolClient, message: ChannelMessageRow, event: ChannelEvent): Promise<void> {
    if (event.status !== 'returned' || !message.contact_id) return;
    await client.query('UPDATE contacts.postal_addresses SET undeliverable = true, undeliverable_at = now() WHERE contact_id = $1 AND NOT undeliverable', [message.contact_id]);
  }
}
