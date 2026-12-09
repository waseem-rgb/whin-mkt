// M14-02: tickets and payments of events.
//  - Ticket types and promo codes per event (events:edit makes and changes them; events:view reads).
//  - One payment provider per company, behind one interface (ADR-0002): standalone, the built-in
//    payment-gateway connector (today only its local mock: a hosted checkout page we serve
//    ourselves and signed webhooks; refused in production like the M12 / M13 mocks); linked, a
//    WHIN-Finance payment link (Finance makes the invoice and reports "paid" by its webhook; refunds
//    are its credit notes). Screens never ask which one is in use.
//  - A paid registration holds its seat while the person pays (CHECKOUT_HOLD_MINUTES; a place that
//    opened up on the waitlist: PROMOTED_HOLD_HOURS); it is confirmed only by the provider's
//    payment webhook. A hold that runs out releases the seat (the waitlist moves up).
//  - Receipts: an email with the receipt and a PDF, and the receipt page (country pack words).
//  - Refunds (events:manage): full or partial, through the provider the order was paid with; a
//    full refund cancels the ticket and frees the seat. A payment that arrives after its hold ran
//    out, and the paid orders of a cancelled event, are refunded by the system (WD-197).
//  - Every change is in the audit log (amounts, never card or personal details).
import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type pg from 'pg';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { AuditService, SYSTEM } from '../audit/audit.service.js';
import { ContactEventsService } from '../contacts/contact-events.service.js';
import { isUuid, objectWithOnly, type ContactLanguage } from '../contacts/contact-input.js';
import { CountryPacksService } from '../country-packs/country-packs.service.js';
import { localTime } from '../country-packs/local-time.js';
import { can, type CompanyContext } from '../identity/session-context.js';
import { IntegrationsService, type InboundHandler } from '../integrations/integrations.service.js';
import { MockFinanceLink } from '../integrations/mock/mock-links.js';
import { verifyWebhookSignature, signWebhookBody } from '../integrations/webhook-signature.js';
import { ScoringService } from '../leads/scoring.service.js';
import { PdfRenderer } from '../privacy/pdf-renderer.js';
import { EventMailService, eventTimeText, type EventMailKind, type MailExtra } from './event-mail.service.js';
import { manageToken, textOf, wallClock } from './event-rules.js';
import { type EventRow, HOLDS_PLACE, loadEvent, promoteWaitlist, ticketTypeSold } from './event-store.js';
import {
  CHECKOUT_HOLD_MINUTES,
  linkToken,
  MAX_PROMO_CODES,
  MAX_TICKET_TYPES,
  mockGatewaySecret,
  normalised,
  type PaymentProviderKind,
  priceAfter,
  readLinkToken,
  readPromo,
  readRefundAmount,
  readTicketType,
  receiptNumber,
  taxInside,
  ticketSaleState,
  toMinor,
  fromMinor,
} from './payment-rules.js';
import { receiptBlock, receiptPage, type ReceiptData } from './receipt.js';
import { mocksAllowed } from '../../mocks.js';

type Mail = { registrationId: string; kind: EventMailKind; extra?: MailExtra };

export type TicketTypeRow = {
  id: string;
  event_id: string;
  name: Record<string, string>;
  description: Record<string, string>;
  kind: 'free' | 'paid';
  price: string;
  currency: string;
  capacity: number | null;
  sales_start_at: Date | null;
  sales_end_at: Date | null;
  position: number;
  status: 'active' | 'hidden';
  sample: boolean;
};

type PromoRow = {
  id: string;
  event_id: string;
  code: string;
  kind: 'percent' | 'fixed';
  value: string;
  ticket_type_ids: string[];
  max_uses: number | null;
  valid_from: Date | null;
  valid_until: Date | null;
  active: boolean;
};

export type OrderRow = {
  id: string;
  tenant_id: string;
  seq: string;
  number: string | null;
  event_id: string;
  registration_id: string;
  ticket_type_id: string;
  promo_code_id: string | null;
  provider: PaymentProviderKind;
  provider_ref: string | null;
  checkout_url: string | null;
  status: 'pending' | 'paid' | 'failed' | 'expired' | 'refunded' | 'partly_refunded';
  currency: string;
  list_price: string;
  discount: string;
  total: string;
  tax_label: string | null;
  tax_rate: string | null;
  tax_amount: string | null;
  refunded: string;
  invoice_ref: string | null;
  invoice_number: string | null;
  expires_at: Date;
  paid_at: Date | null;
  receipt_sent_at: Date | null;
  created_at: Date;
};

export const TICKET_COLUMNS = 'id, event_id, name, description, kind, price::text, currency, capacity, sales_start_at, sales_end_at, position, status, sample';
const PROMO_COLUMNS = 'id, event_id, code, kind, value::text, ticket_type_ids, max_uses, valid_from, valid_until, active';
const ORDER_COLUMNS = `o.id, o.tenant_id, o.seq, o.number, o.event_id, o.registration_id, o.ticket_type_id, o.promo_code_id, o.provider, o.provider_ref, o.checkout_url, o.status, o.currency,
  o.list_price::text, o.discount::text, o.total::text, o.tax_label, o.tax_rate::text, o.tax_amount::text, o.refunded::text, o.invoice_ref, o.invoice_number, o.expires_at, o.paid_at, o.receipt_sent_at, o.created_at`;

/** How a stored numeric reads in its currency ("1499.500" → "1499.50"). */
const money = (amount: string | null, currency: string) => (amount === null ? null : normalised(amount, currency));

@Injectable()
export class PaymentsService {
  private readonly logger = new Logger('EventPayments');

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ContactEventsService) private readonly contactEvents: ContactEventsService,
    @Inject(EventMailService) private readonly mail: EventMailService,
    @Inject(CountryPacksService) private readonly packs: CountryPacksService,
    @Inject(IntegrationsService) private readonly integrations: IntegrationsService,
    @Inject(ScoringService) private readonly scoring: ScoringService,
    @Inject(PdfRenderer) private readonly pdf: PdfRenderer,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {
    // Linked: WHIN-Finance says a payment link was paid (it made the invoice).
    this.integrations.onInbound('finance', 'payment_link.paid', this.financePaid);
  }

  /** Real production: the practice (mock) payment services are off. A pilot site keeps them (mocks.ts). */
  private get production(): boolean {
    return !mocksAllowed(this.config);
  }

  /** The company's provider: WHIN-Finance when linked (connected), else the built-in gateway connector. */
  async providerOf(client: pg.PoolClient): Promise<PaymentProviderKind> {
    const finance = (await client.query<{ status: string }>(`SELECT status FROM integrations.connections WHERE system = 'finance'`)).rows[0]?.status === 'connected';
    return finance ? 'finance' : 'mock_gateway';
  }

  private taxOf(country: string): { label: string; rate: string } | null {
    try {
      const tax = this.packs.get(country).tax;
      return tax.eventTickets ? { label: tax.label, rate: tax.eventTickets.rate } : null;
    } catch {
      return null;
    }
  }

  // ------------------------------------------------------------------ ticket types and promo codes

  private ticketView(row: TicketTypeRow, sold: number, timeZone: string, now: Date) {
    return {
      id: row.id,
      name: row.name,
      description: row.description,
      kind: row.kind,
      price: normalised(row.price, row.currency),
      currency: row.currency,
      capacity: row.capacity,
      salesStartLocal: row.sales_start_at ? wallClock(row.sales_start_at, timeZone) : null,
      salesEndLocal: row.sales_end_at ? wallClock(row.sales_end_at, timeZone) : null,
      position: row.position,
      status: row.status,
      sold,
      state: ticketSaleState({ status: row.status, capacity: row.capacity, salesStartAt: row.sales_start_at, salesEndAt: row.sales_end_at }, sold, now),
    };
  }

  /** GET /v1/events/:id/tickets: the types, codes (with uses), the provider and the tax words. */
  async tickets(company: CompanyContext, event: EventRow, client: pg.PoolClient, now = new Date()) {
    const types = (await client.query<TicketTypeRow>(`SELECT ${TICKET_COLUMNS} FROM events.ticket_types WHERE event_id = $1 ORDER BY position, created_at`, [event.id])).rows;
    const items = [];
    for (const row of types) items.push(this.ticketView(row, await ticketTypeSold(client, row.id), event.time_zone, now));
    const promos = (await client.query<PromoRow & { uses: number }>(
      `SELECT ${PROMO_COLUMNS.split(', ').map((column) => `p.${column}`).join(', ')}, (SELECT count(*)::int FROM events.registrations r WHERE r.promo_code_id = p.id AND (r.status = 'confirmed' OR (r.status = 'pending_payment' AND r.hold_expires_at > now()))) AS uses
         FROM events.promo_codes p WHERE p.event_id = $1 ORDER BY p.created_at`,
      [event.id],
    )).rows;
    const company_ = (await client.query<{ currency: string; country: string }>(`SELECT currency, country FROM tenant.companies WHERE id = $1`, [event.tenant_id])).rows[0]!;
    const provider = await this.providerOf(client);
    return {
      currency: company_.currency,
      tax: this.taxOf(company_.country),
      provider,
      providerReady: provider === 'finance' || !this.production,
      ticketTypes: items,
      promoCodes: promos.map((row) => ({
        id: row.id,
        code: row.code,
        kind: row.kind,
        value: row.kind === 'fixed' ? normalised(row.value, company_.currency) : String(Number(row.value)),
        ticketTypeIds: row.ticket_type_ids,
        maxUses: row.max_uses,
        uses: row.uses,
        validFromLocal: row.valid_from ? wallClock(row.valid_from, event.time_zone) : null,
        validUntilLocal: row.valid_until ? wallClock(row.valid_until, event.time_zone) : null,
        active: row.active,
      })),
      can: { edit: can(company, 'events:edit') && event.status !== 'cancelled', refund: can(company, 'events:manage'), seeOrders: can(company, 'contacts:view'), seeRevenue: can(company, 'budget:view') },
    };
  }

  /** POST / PUT a ticket type (events:edit). Price and currency come from the company; a sold type keeps its kind and price. */
  async saveTicketType(company: CompanyContext, client: pg.PoolClient, event: EventRow, typeId: string | null, body: unknown, now: Date) {
    if (event.status === 'cancelled') throw new ApiError(409, 'event_not_editable');
    const currency = (await client.query<{ currency: string }>(`SELECT currency FROM tenant.companies WHERE id = $1`, [event.tenant_id])).rows[0]!.currency;
    const { input, problems } = readTicketType(body, { currency, timeZone: event.time_zone, defaultLanguage: event.default_language });
    if (problems.length) throw ApiError.invalidFields(problems);
    if (input.capacity !== null && event.capacity !== null && input.capacity > event.capacity) throw ApiError.invalidFields([{ field: 'capacity', code: 'event_ticket_capacity_over' }]);
    if (typeId === null) {
      const count = (await client.query<{ n: number }>(`SELECT count(*)::int AS n FROM events.ticket_types WHERE event_id = $1`, [event.id])).rows[0]!.n;
      if (count >= MAX_TICKET_TYPES) throw new ApiError(409, 'event_ticket_types_too_many');
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO events.ticket_types (event_id, name, description, kind, price, currency, capacity, sales_start_at, sales_end_at, position, status, created_by, updated_by, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $12, $13, $13) RETURNING id`,
        [event.id, JSON.stringify(input.name), JSON.stringify(input.description), input.kind, input.price, currency, input.capacity, input.salesStartAt, input.salesEndAt, input.position || count, input.status, company.userId, now],
      );
      await this.audit.record(client, { action: 'create', record: { type: 'event_ticket_type', id: rows[0]!.id, label: event.name }, after: this.ticketAudit(input, currency) });
      return rows[0]!.id;
    }
    if (!isUuid(typeId)) throw ApiError.notFound();
    const before = (await client.query<TicketTypeRow>(`SELECT ${TICKET_COLUMNS} FROM events.ticket_types WHERE id = $1 AND event_id = $2 FOR UPDATE`, [typeId, event.id])).rows[0];
    if (!before) throw ApiError.notFound();
    const sold = (await client.query<{ n: number }>(`SELECT count(*)::int AS n FROM events.registrations WHERE ticket_type_id = $1 AND status <> 'cancelled'`, [typeId])).rows[0]!.n;
    // People bought it at that price: the kind and price stay (hide it and add a new type instead).
    if (sold > 0 && (input.kind !== before.kind || normalised(input.price, currency) !== normalised(before.price, currency))) throw ApiError.invalidFields([{ field: 'price', code: 'event_ticket_price_locked' }]);
    await client.query(
      `UPDATE events.ticket_types SET name = $2, description = $3, kind = $4, price = $5, capacity = $6, sales_start_at = $7, sales_end_at = $8, position = $9, status = $10, updated_by = $11, updated_at = $12 WHERE id = $1`,
      [typeId, JSON.stringify(input.name), JSON.stringify(input.description), input.kind, input.price, input.capacity, input.salesStartAt, input.salesEndAt, input.position, input.status, company.userId, now],
    );
    await this.audit.record(client, {
      action: 'update',
      record: { type: 'event_ticket_type', id: typeId, label: event.name },
      before: this.ticketAudit({ name: before.name, kind: before.kind, price: before.price, capacity: before.capacity, status: before.status, salesStartAt: before.sales_start_at, salesEndAt: before.sales_end_at }, currency),
      after: this.ticketAudit(input, currency),
    });
    return typeId;
  }

  private ticketAudit(input: { name: Record<string, string>; kind: string; price: string; capacity: number | null; status: string; salesStartAt: Date | null; salesEndAt: Date | null }, currency: string) {
    return {
      name: Object.values(input.name)[0] ?? '',
      kind: input.kind,
      price: `${normalised(input.price, currency)} ${currency}`,
      capacity: input.capacity,
      status: input.status,
      salesStart: input.salesStartAt?.toISOString() ?? null,
      salesEnd: input.salesEndAt?.toISOString() ?? null,
    };
  }

  /** POST / PUT a promo code (events:edit). */
  async savePromo(company: CompanyContext, client: pg.PoolClient, event: EventRow, promoId: string | null, body: unknown, now: Date) {
    if (event.status === 'cancelled') throw new ApiError(409, 'event_not_editable');
    const currency = (await client.query<{ currency: string }>(`SELECT currency FROM tenant.companies WHERE id = $1`, [event.tenant_id])).rows[0]!.currency;
    const typeIds = (await client.query<{ id: string }>(`SELECT id FROM events.ticket_types WHERE event_id = $1 AND kind = 'paid'`, [event.id])).rows.map((row) => row.id);
    const { input, problems } = readPromo(body, { currency, timeZone: event.time_zone, ticketTypeIds: typeIds });
    if (problems.length) throw ApiError.invalidFields(problems);
    const clash = await client.query(`SELECT 1 FROM events.promo_codes WHERE event_id = $1 AND code = $2 AND ($3::uuid IS NULL OR id <> $3)`, [event.id, input.code, promoId]);
    if (clash.rowCount) throw ApiError.invalidFields([{ field: 'code', code: 'event_promo_code_taken' }]);
    const after = { code: input.code, kind: input.kind, value: input.kind === 'fixed' ? `${input.value} ${currency}` : `${input.value}%`, ticketTypes: input.ticketTypeIds.length, maxUses: input.maxUses, active: input.active };
    if (promoId === null) {
      const count = (await client.query<{ n: number }>(`SELECT count(*)::int AS n FROM events.promo_codes WHERE event_id = $1`, [event.id])).rows[0]!.n;
      if (count >= MAX_PROMO_CODES) throw new ApiError(409, 'event_promo_codes_too_many');
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO events.promo_codes (event_id, code, kind, value, ticket_type_ids, max_uses, valid_from, valid_until, active, created_by, updated_by, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $10, $11, $11) RETURNING id`,
        [event.id, input.code, input.kind, input.value, input.ticketTypeIds, input.maxUses, input.validFrom, input.validUntil, input.active, company.userId, now],
      );
      await this.audit.record(client, { action: 'create', record: { type: 'event_promo_code', id: rows[0]!.id, label: event.name }, after });
      return rows[0]!.id;
    }
    if (!isUuid(promoId)) throw ApiError.notFound();
    const before = (await client.query<PromoRow>(`SELECT ${PROMO_COLUMNS} FROM events.promo_codes WHERE id = $1 AND event_id = $2 FOR UPDATE`, [promoId, event.id])).rows[0];
    if (!before) throw ApiError.notFound();
    await client.query(
      `UPDATE events.promo_codes SET code = $2, kind = $3, value = $4, ticket_type_ids = $5, max_uses = $6, valid_from = $7, valid_until = $8, active = $9, updated_by = $10, updated_at = $11 WHERE id = $1`,
      [promoId, input.code, input.kind, input.value, input.ticketTypeIds, input.maxUses, input.validFrom, input.validUntil, input.active, company.userId, now],
    );
    await this.audit.record(client, {
      action: 'update',
      record: { type: 'event_promo_code', id: promoId, label: event.name },
      before: { code: before.code, kind: before.kind, value: before.kind === 'fixed' ? `${normalised(before.value, currency)} ${currency}` : `${Number(before.value)}%`, ticketTypes: before.ticket_type_ids.length, maxUses: before.max_uses, active: before.active },
      after,
    });
    return promoId;
  }

  // ------------------------------------------------------------------ payment settings (receipts)

  /** GET /v1/events/payment-settings: the provider in use and the company details on receipts. */
  async settings(company: CompanyContext) {
    const manage = can(company, 'events:manage');
    return this.database.inTenant(company.tenantId, async (client) => {
      const row = (await client.query<{ tax_registration: string | null; address: string | null }>(`SELECT tax_registration, address FROM events.payment_settings`)).rows[0];
      const co = (await client.query<{ legal_name: string; country: string; currency: string }>(`SELECT legal_name, country, currency FROM tenant.companies WHERE id = $1`, [company.tenantId])).rows[0]!;
      const pack = this.packs.get(co.country);
      const provider = await this.providerOf(client);
      return {
        provider,
        providerReady: provider === 'finance' || !this.production,
        legalName: co.legal_name,
        currency: co.currency,
        taxRegistrationLabel: pack.tax.registrationLabel ?? null,
        tax: this.taxOf(co.country),
        taxNote: pack.tax.eventTickets?.note ?? pack.tax.note,
        // CW7 (WD-201): the receipt company details only for events:manage.
        taxRegistration: manage ? (row?.tax_registration ?? '') : null,
        address: manage ? (row?.address ?? '') : null,
        canEdit: manage,
      };
    });
  }

  /** PUT /v1/events/payment-settings (events:manage). */
  async saveSettings(company: CompanyContext, body: unknown) {
    const input = objectWithOnly(body ?? {}, ['taxRegistration', 'address']);
    const text = (value: unknown, max: number, field: string) => {
      if (value === undefined || value === null || value === '') return null;
      if (typeof value !== 'string' || value.trim().length > max) throw ApiError.invalidFields([{ field, code: 'field_too_long' }]);
      return value.trim() || null;
    };
    const taxRegistration = text(input.taxRegistration, 40, 'taxRegistration');
    if (taxRegistration && !/^[A-Za-z0-9 -]{5,40}$/.test(taxRegistration)) throw ApiError.invalidFields([{ field: 'taxRegistration', code: 'field_invalid' }]);
    const address = text(input.address, 500, 'address');
    await this.database.inTenant(company.tenantId, async (client) => {
      const before = (await client.query<{ tax_registration: string | null; address: string | null }>(`SELECT tax_registration, address FROM events.payment_settings`)).rows[0] ?? null;
      await client.query(
        `INSERT INTO events.payment_settings (tax_registration, address, updated_by, updated_at) VALUES ($1, $2, $3, now())
         ON CONFLICT (tenant_id) DO UPDATE SET tax_registration = EXCLUDED.tax_registration, address = EXCLUDED.address, updated_by = EXCLUDED.updated_by, updated_at = now()`,
        [taxRegistration, address, company.userId],
      );
      await this.audit.record(client, { action: 'update', record: { type: 'event_payment_settings', id: company.tenantId, label: 'Receipts' }, before: before ? { taxRegistration: before.tax_registration, address: before.address } : null, after: { taxRegistration, address } });
    });
    return this.settings(company);
  }

  // ------------------------------------------------------------------ checkout

  /**
   * After a registration was put on hold for payment (or "Pay now" on the ticket page): the open
   * order of the registration, or a new one with the provider's checkout. Returns where to send the
   * person. A provider that cannot be reached leaves the hold; "Pay now" tries again.
   */
  async startCheckout(tenantId: string, registrationId: string, now = new Date()): Promise<{ checkoutUrl: string }> {
    const prepared = await this.database.inTenant(tenantId, async (client) => {
      const reg = (await client.query<{ id: string; event_id: string; status: string; hold_expires_at: Date | null; ticket_type_id: string | null; promo_code_id: string | null; promo_kind: 'percent' | 'fixed' | null; promo_value: string | null; display_name: string; email: string | null; contact_id: string | null; language: ContactLanguage }>(
        `SELECT id, event_id, status, hold_expires_at, ticket_type_id, promo_code_id, promo_kind, promo_value::text, display_name, email, contact_id, language FROM events.registrations WHERE id = $1 FOR UPDATE`,
        [registrationId],
      )).rows[0];
      if (!reg || reg.status !== 'pending_payment' || !reg.ticket_type_id) throw new ApiError(409, 'event_payment_not_due');
      if (!reg.hold_expires_at || reg.hold_expires_at.getTime() <= now.getTime()) throw new ApiError(409, 'event_hold_expired');
      const open = (await client.query<OrderRow>(`SELECT ${ORDER_COLUMNS} FROM events.orders o WHERE o.registration_id = $1 AND o.status = 'pending'`, [registrationId])).rows[0];
      if (open?.checkout_url) return { done: open.checkout_url } as const;
      const event = (await loadEvent(client, reg.event_id))!;
      const provider = open?.provider ?? (await this.providerOf(client));
      if (provider === 'mock_gateway' && this.production) throw new ApiError(409, 'payments_mock_not_in_production');
      let order = open;
      if (!order) {
        const type = (await client.query<TicketTypeRow>(`SELECT ${TICKET_COLUMNS} FROM events.ticket_types WHERE id = $1`, [reg.ticket_type_id])).rows[0]!;
        const promo = reg.promo_code_id ? ((await client.query<PromoRow>(`SELECT ${PROMO_COLUMNS} FROM events.promo_codes WHERE id = $1`, [reg.promo_code_id])).rows[0] ?? null) : null;
        // CW6 (WD-202): the code's value as it was when the person registered.
        const price = priceAfter(normalised(type.price, type.currency), type.currency, promo && reg.promo_kind && reg.promo_value !== null ? { kind: reg.promo_kind, value: reg.promo_value } : null);
        // MF1: nothing to pay is never an order (such a place is confirmed when it is given).
        if ((toMinor(price.total, type.currency) ?? 0n) <= 0n) throw new ApiError(409, 'event_payment_not_due');
        const tax = provider === 'mock_gateway' ? this.taxOf(event.company_country) : null;
        const taxAmount = tax ? fromMinor(taxInside(toMinor(price.total, type.currency) ?? 0n, tax.rate), type.currency) : null;
        order = (await client.query<OrderRow>(
          `INSERT INTO events.orders AS o (event_id, registration_id, ticket_type_id, promo_code_id, provider, currency, list_price, discount, total, tax_label, tax_rate, tax_amount, expires_at, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $14) RETURNING ${ORDER_COLUMNS}`,
          [event.id, reg.id, type.id, promo?.id ?? null, provider, type.currency, price.list, price.discount, price.total, tax?.label ?? null, tax?.rate ?? null, taxAmount, reg.hold_expires_at, now],
        )).rows[0]!;
        await this.audit.record(client, { action: 'create', actor: SYSTEM, record: { type: 'event_order', id: order.id, label: event.name }, after: { registrationId: reg.id, provider, total: `${price.total} ${type.currency}`, discount: price.discount, promoCode: promo?.code ?? null } });
      }
      const description = `${textOf(event.title, reg.language, event.default_language) || event.name} · ${event.brand_name}`.slice(0, 300);
      if (provider === 'mock_gateway') {
        const checkout = (await client.query<{ id: string }>(`INSERT INTO events.mock_checkouts (order_id, amount, currency, description) VALUES ($1, $2, $3, $4) RETURNING id`, [order.id, order.total, order.currency, description])).rows[0]!;
        const url = `${this.config.webOrigin}/pay/mock/${linkToken(this.config.authSecret, 'mock-checkout', tenantId, checkout.id)}`;
        await client.query(`UPDATE events.orders SET provider_ref = $2, checkout_url = $3, updated_at = $4 WHERE id = $1`, [order.id, checkout.id, url, now]);
        return { done: url } as const;
      }
      return { finance: { order, description, customerId: reg.contact_id ?? `registration-${reg.id}` } } as const;
    });
    if ('done' in prepared && prepared.done) return { checkoutUrl: prepared.done };
    if (!('finance' in prepared) || !prepared.finance) throw new ApiError(409, 'event_payment_not_due');
    // Linked: WHIN-Finance makes the payment link (idempotent by our order id).
    const { order, description, customerId } = prepared.finance;
    let url: string;
    let ref: string;
    try {
      const link = await this.integrations.finance(tenantId);
      const made = await link.createPaymentLink({ reference: order.id, customerId, description, amount: { amount: normalised(order.total, order.currency), currency: order.currency }, expiresAt: order.expires_at.toISOString() });
      ref = made.id;
      // CW5 (WD-200): the WHIN-Finance mock's payment page is never offered in production.
      if (link.mode === 'mock' && this.production) throw new ApiError(409, 'payments_mock_not_in_production');
      url = link.mode === 'mock' ? `${this.config.webOrigin}/pay/finance/${linkToken(this.config.authSecret, 'mock-finance', tenantId, order.id)}` : made.url;
    } catch (error) {
      if (error instanceof ApiError) throw error;
      this.logger.warn(`Payment link not made (${(error as Error).name})`);
      throw new ApiError(503, 'payments_provider_unavailable');
    }
    await this.database.inTenant(tenantId, (client) => client.query(`UPDATE events.orders SET provider_ref = $2, checkout_url = $3, updated_at = now() WHERE id = $1 AND status = 'pending'`, [order.id, ref, url]));
    return { checkoutUrl: url };
  }

  // ------------------------------------------------------------------ the mock gateway (local only)

  private mockOnly(): void {
    if (this.production) throw new ApiError(404, 'payments_mock_not_in_production');
  }

  /** GET /v1/public/mock-gateway/checkouts/:token: the hosted checkout page's data. */
  async mockCheckout(token: string) {
    this.mockOnly();
    const found = readLinkToken(this.config.authSecret, 'mock-checkout', token);
    if (!found) throw new ApiError(404, 'payments_checkout_unknown');
    return this.database.inTenant(found.tenantId, async (client) => {
      const row = (await client.query<{ status: string; amount: string; currency: string; description: string; order_status: string; registration_id: string; language: ContactLanguage }>(
        `SELECT c.status, c.amount::text, c.currency, c.description, o.status AS order_status, o.registration_id, r.language FROM events.mock_checkouts c JOIN events.orders o ON o.id = c.order_id JOIN events.registrations r ON r.id = o.registration_id WHERE c.id = $1`,
        [found.id],
      )).rows[0];
      if (!row) throw new ApiError(404, 'payments_checkout_unknown');
      return {
        status: row.status,
        orderStatus: row.order_status,
        amount: normalised(row.amount, row.currency),
        currency: row.currency,
        description: row.description,
        language: row.language,
        returnUrl: `/e/ticket/${manageToken(this.config.authSecret, found.tenantId, row.registration_id)}?lang=${row.language}`,
      };
    });
  }

  /**
   * POST /v1/public/mock-gateway/checkouts/:token/complete { outcome: success | fail | pending }:
   * the test payment page's buttons. The mock "gateway" then sends its signed webhook through the
   * same checks a real one goes through (signature, 5-minute window, event id once).
   */
  async completeMockCheckout(token: string, body: unknown, now = new Date()) {
    this.mockOnly();
    const found = readLinkToken(this.config.authSecret, 'mock-checkout', token);
    if (!found) throw new ApiError(404, 'payments_checkout_unknown');
    const outcome = objectWithOnly(body ?? {}, ['outcome']).outcome;
    if (outcome !== 'success' && outcome !== 'fail' && outcome !== 'pending') throw ApiError.invalidFields([{ field: 'outcome', code: 'invalid_choice' }]);
    const checkout = await this.database.inTenant(found.tenantId, async (client) => {
      const row = (await client.query<{ id: string; order_id: string; amount: string; currency: string; status: string }>(`SELECT id, order_id, amount::text, currency, status FROM events.mock_checkouts WHERE id = $1 FOR UPDATE`, [found.id])).rows[0];
      if (!row) throw new ApiError(404, 'payments_checkout_unknown');
      if (row.status === 'succeeded' || row.status === 'failed') throw new ApiError(409, 'payments_checkout_done');
      await client.query(`UPDATE events.mock_checkouts SET status = $2, completed_at = $3 WHERE id = $1`, [row.id, outcome === 'success' ? 'succeeded' : outcome === 'fail' ? 'failed' : 'pending', now]);
      return row;
    });
    const envelope = {
      id: `evt_mockgw_${randomUUID()}`,
      type: outcome === 'success' ? 'payment.succeeded' : outcome === 'fail' ? 'payment.failed' : 'payment.pending',
      apiVersion: 'v1',
      createdAt: now.toISOString(),
      data: { checkoutId: checkout.id, orderId: checkout.order_id, amount: normalised(checkout.amount, checkout.currency), currency: checkout.currency },
    };
    const raw = JSON.stringify(envelope);
    await this.receiveGatewayWebhook(found.tenantId, Buffer.from(raw), signWebhookBody([mockGatewaySecret(this.config.authSecret, found.tenantId)], raw, now), now);
    return (await this.mockCheckout(token)) as Awaited<ReturnType<PaymentsService['mockCheckout']>>;
  }

  /**
   * POST /v1/public/payment-webhooks/mock-gateway/:companyId: the gateway's signed event. A replay
   * (same event id) is answered and changes nothing; a signature older than 5 minutes is refused.
   */
  async receiveGatewayWebhook(tenantId: string, raw: Buffer, signature: string | undefined, now = new Date()): Promise<{ received: true; duplicate: boolean }> {
    this.mockOnly();
    if (!isUuid(tenantId)) throw new ApiError(401, 'webhook_signature_invalid');
    const body = raw.toString('utf8');
    const check = verifyWebhookSignature(signature, body, [mockGatewaySecret(this.config.authSecret, tenantId)], now);
    if (!check.ok) throw new ApiError(401, check.reason === 'too_old' ? 'webhook_signature_expired' : 'webhook_signature_invalid');
    let event: { id?: unknown; type?: unknown; data?: { orderId?: unknown; amount?: unknown; currency?: unknown; checkoutId?: unknown } };
    try {
      event = JSON.parse(body);
    } catch {
      throw new ApiError(400, 'webhook_body_invalid');
    }
    if (!event || typeof event !== 'object' || typeof event.id !== 'string' || !event.id || event.id.length > 200 || typeof event.type !== 'string' || !isUuid(event.data?.orderId)) throw new ApiError(400, 'webhook_body_invalid');
    const orderId = event.data!.orderId as string;
    const result = await this.database.inTenant(tenantId, async (client) => {
      const inserted = await client.query(`INSERT INTO events.payment_webhooks (provider, event_id, type, order_id, outcome) VALUES ('mock_gateway', $1, $2, $3, 'received') ON CONFLICT DO NOTHING`, [event.id, event.type, orderId]);
      if (!inserted.rowCount) return { duplicate: true, mails: [] as Mail[] };
      const order = (await client.query<OrderRow>(`SELECT ${ORDER_COLUMNS} FROM events.orders o WHERE o.id = $1 AND o.provider = 'mock_gateway' FOR UPDATE`, [orderId])).rows[0];
      let outcome = 'unknown_order';
      let mails: Mail[] = [];
      if (order) {
        if (event.type === 'payment.succeeded') {
          const sameMoney = event.data!.currency === order.currency && typeof event.data!.amount === 'string' && toMinor(event.data!.amount, order.currency) === toMinor(normalised(order.total, order.currency), order.currency);
          outcome = sameMoney ? await this.markPaid(client, order, {}, now) : 'amount_mismatch';
        } else if (event.type === 'payment.failed') {
          outcome = await this.markFailed(client, order, now);
          if (outcome === 'failed') mails = [{ registrationId: order.registration_id, kind: 'payment_failed' }];
        } else outcome = 'pending';
      }
      await client.query(`UPDATE events.payment_webhooks SET outcome = $2 WHERE provider = 'mock_gateway' AND event_id = $1`, [event.id, outcome]);
      await this.audit.record(client, { action: 'receive', actor: SYSTEM, record: { type: 'event_order', id: order?.id ?? null, label: 'Payment gateway (mock)' }, after: { eventType: String(event.type), eventId: String(event.id), outcome } });
      return { duplicate: false, mails };
    });
    for (const mail of result.mails) await this.mail.send(tenantId, mail.registrationId, mail.kind, now);
    if (!result.duplicate) await this.afterPayment(tenantId, orderId, now);
    return { received: true, duplicate: result.duplicate };
  }

  // ------------------------------------------------------------------ WHIN-Finance (linked)

  /** Inbound `payment_link.paid` (inside the integrations transaction that stored it once). */
  private readonly financePaid: InboundHandler = async (client, _tenantId, event, now) => {
    const reference = event.data.reference;
    if (!isUuid(reference)) throw new Error('payment_link.paid without our reference');
    const order = (await client.query<OrderRow>(`SELECT ${ORDER_COLUMNS} FROM events.orders o WHERE o.id = $1 AND o.provider = 'finance' FOR UPDATE`, [reference])).rows[0];
    if (!order) throw new Error('payment_link.paid for an unknown order');
    const invoiceId = typeof event.data.invoiceId === 'string' ? event.data.invoiceId.slice(0, 200) : null;
    const invoiceNumber = typeof event.data.invoiceNumber === 'string' ? event.data.invoiceNumber.slice(0, 60) : null;
    await this.markPaid(client, order, { invoiceRef: invoiceId, invoiceNumber }, now);
  };

  /** GET /v1/public/mock-finance/pay/:token: the mock WHIN-Finance payment link page. */
  async mockFinancePage(token: string) {
    this.mockOnly();
    const found = readLinkToken(this.config.authSecret, 'mock-finance', token);
    if (!found) throw new ApiError(404, 'payments_checkout_unknown');
    return this.database.inTenant(found.tenantId, async (client) => {
      const row = (await client.query<OrderRow & { language: ContactLanguage; event_name: string; brand_name: string }>(
        `SELECT ${ORDER_COLUMNS}, r.language, e.name AS event_name, b.name AS brand_name FROM events.orders o JOIN events.registrations r ON r.id = o.registration_id JOIN events.events e ON e.id = o.event_id JOIN tenant.brands b ON b.id = e.brand_id WHERE o.id = $1 AND o.provider = 'finance'`,
        [found.id],
      )).rows[0];
      if (!row) throw new ApiError(404, 'payments_checkout_unknown');
      return {
        status: row.status,
        amount: normalised(row.total, row.currency),
        currency: row.currency,
        description: `${row.event_name} · ${row.brand_name}`,
        invoiceNumber: row.invoice_number,
        language: row.language,
        returnUrl: `/e/ticket/${manageToken(this.config.authSecret, found.tenantId, row.registration_id)}?lang=${row.language}`,
      };
    });
  }

  /**
   * POST /v1/public/mock-finance/pay/:token: "Pay" on the mock WHIN-Finance page. The mock makes the
   * invoice and the payment, then sends its signed `payment_link.paid` through the real webhook path.
   */
  async payMockFinance(token: string, now = new Date()) {
    this.mockOnly();
    const found = readLinkToken(this.config.authSecret, 'mock-finance', token);
    if (!found) throw new ApiError(404, 'payments_checkout_unknown');
    const order = await this.database.inTenant(found.tenantId, async (client) => (await client.query<OrderRow>(`SELECT ${ORDER_COLUMNS} FROM events.orders o WHERE o.id = $1 AND o.provider = 'finance'`, [found.id])).rows[0]);
    if (!order) throw new ApiError(404, 'payments_checkout_unknown');
    if (order.status !== 'pending' || !order.provider_ref) throw new ApiError(409, 'payments_checkout_done');
    const link = await this.integrations.finance(found.tenantId);
    if (!(link instanceof MockFinanceLink)) throw new ApiError(409, 'integration_mock_only');
    const paid = await link.payPaymentLink(order.id, now);
    await this.integrations.sendMockEvent(found.tenantId, 'finance', {
      type: 'payment_link.paid',
      data: { object: 'payment_link', id: paid.link.id, reference: order.id, invoiceId: paid.invoice.id, invoiceNumber: paid.invoice.number, amount: paid.link.amount.amount, currency: paid.link.amount.currency },
    });
    await this.afterPayment(found.tenantId, order.id, now);
    return this.mockFinancePage(token);
  }

  // ------------------------------------------------------------------ order lifecycle

  /**
   * The provider says the order is paid (inside the caller's transaction, the order row locked).
   * The held registration is confirmed; one whose hold already ran out stays cancelled and the
   * system refunds it (afterPayment / the worker). Returns the outcome code.
   */
  async markPaid(client: pg.PoolClient, order: OrderRow, info: { invoiceRef?: string | null; invoiceNumber?: string | null }, now: Date): Promise<string> {
    if (order.status === 'paid' || order.status === 'refunded' || order.status === 'partly_refunded') return 'already_paid';
    const event = (await loadEvent(client, order.event_id, true))!;
    const reg = (await client.query<{ id: string; status: string; hold_expires_at: Date | null; contact_id: string | null; attend_mode: string; display_name: string; ticket_type_id: string | null }>(
      `SELECT id, status, hold_expires_at, contact_id, attend_mode, display_name, ticket_type_id FROM events.registrations WHERE id = $1 FOR UPDATE`,
      [order.registration_id],
    )).rows[0]!;
    const zone = event.company_time_zone;
    const number = receiptNumber(localTime(now, zone).day.slice(0, 4), order.seq);
    await client.query(`UPDATE events.orders SET status = 'paid', paid_at = $2, number = $3, invoice_ref = coalesce($4, invoice_ref), invoice_number = coalesce($5, invoice_number), updated_at = $2 WHERE id = $1`, [order.id, now, number, info.invoiceRef ?? null, info.invoiceNumber ?? null]);
    // MF2 (WD-197): the place is confirmed only while its hold still runs and the event and the
    // ticket type still have room (checked again under the event lock). Otherwise the payment is
    // late: the registration is cancelled by the payment and the system refunds it.
    let confirmed = false;
    if (reg.status === 'pending_payment') {
      const held = reg.hold_expires_at !== null && reg.hold_expires_at.getTime() > now.getTime();
      if (held && (await this.stillFits(client, event, reg))) {
        await client.query(`UPDATE events.registrations SET status = 'confirmed', confirmed_at = $2, hold_expires_at = NULL, updated_at = $2 WHERE id = $1`, [reg.id, now]);
        confirmed = true;
      } else {
        await client.query(`UPDATE events.registrations SET status = 'cancelled', cancelled_at = $2, cancelled_by = 'payment', hold_expires_at = NULL, updated_at = $2 WHERE id = $1`, [reg.id, now]);
        await client.query(`UPDATE events.orders SET status = 'expired', updated_at = $2 WHERE registration_id = $1 AND id <> $3 AND status IN ('pending', 'failed')`, [reg.id, now, order.id]);
        await this.audit.record(client, { action: 'cancel', actor: SYSTEM, record: { type: 'event_registration', id: reg.id, label: event.name }, before: { status: 'pending_payment' }, after: { status: 'cancelled', reason: held ? 'no_room' : 'hold_expired', payment: 'paid_late' } });
        // The seat it held is free again: the waitlist moves up (their emails go from the worker).
        for (const moved of await promoteWaitlist(client, { audit: this.audit, events: this.contactEvents }, event, now)) {
          await client.query(`UPDATE events.registrations SET mail_due = $2 WHERE id = $1`, [moved.registrationId, moved.kind]);
        }
      }
    } else if (reg.status !== 'confirmed') {
      // The hold ran out before the money came (or the event was cancelled): refunded by the system.
      await client.query(`UPDATE events.registrations SET cancelled_by = CASE WHEN cancelled_by = 'event' THEN 'event' ELSE 'payment' END WHERE id = $1 AND status = 'cancelled'`, [reg.id]);
    }
    await this.audit.record(client, {
      action: 'update',
      actor: SYSTEM,
      record: { type: 'event_order', id: order.id, label: event.name },
      before: { status: order.status },
      after: { status: 'paid', number, total: `${normalised(order.total, order.currency)} ${order.currency}`, provider: order.provider, invoice: info.invoiceNumber ?? null, registration: confirmed ? 'confirmed' : 'not_held' },
    });
    if (reg.contact_id && confirmed) {
      await this.contactEvents.record(client, { contactId: reg.contact_id, type: 'event_registered', occurredAt: now, source: 'event', summary: { event: event.name.slice(0, 120), eventId: event.id, brandId: event.brand_id, status: 'confirmed', mode: reg.attend_mode, paid: true } });
      // The ticket is a purchase on the timeline (journeys' purchase trigger, the purchase score rule).
      await this.contactEvents.record(client, {
        contactId: reg.contact_id,
        type: 'purchase',
        occurredAt: now,
        source: 'event',
        summary: { item: `Ticket: ${event.name}`.slice(0, 120), orderNumber: number, eventId: event.id, brandId: event.brand_id, campaignId: event.campaign_id },
        amount: { amount: normalised(order.total, order.currency), currency: order.currency },
      });
      await this.scoring.scoreContact(client, event.tenant_id, reg.contact_id, now, 'activity');
    }
    return confirmed ? 'paid' : 'paid_late';
  }

  /** MF2: the event and the ticket type still have room for this held registration (walk-ins let in above capacity aside). */
  private async stillFits(client: pg.PoolClient, event: EventRow, reg: { id: string; attend_mode: string; ticket_type_id: string | null }): Promise<boolean> {
    if (event.capacity !== null && (event.type === 'online' || reg.attend_mode === 'in_person')) {
      const others = (await client.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM events.registrations WHERE event_id = $1 AND id <> $2 AND ${HOLDS_PLACE} AND NOT overbooked AND ($3 = 'online' OR attend_mode = 'in_person')`,
        [event.id, reg.id, event.type],
      )).rows[0]!.n;
      if (others >= event.capacity) return false;
    }
    if (reg.ticket_type_id) {
      const type = (await client.query<{ capacity: number | null }>(`SELECT capacity FROM events.ticket_types WHERE id = $1`, [reg.ticket_type_id])).rows[0];
      if (type?.capacity != null) {
        const others = (await client.query<{ n: number }>(`SELECT count(*)::int AS n FROM events.registrations WHERE ticket_type_id = $1 AND id <> $2 AND ${HOLDS_PLACE}`, [reg.ticket_type_id, reg.id])).rows[0]!.n;
        if (others >= type.capacity) return false;
      }
    }
    return true;
  }

  /** The provider says the payment failed: the order fails; the seat stays held so the person can try again. */
  async markFailed(client: pg.PoolClient, order: OrderRow, now: Date): Promise<string> {
    if (order.status !== 'pending') return 'ignored';
    await client.query(`UPDATE events.orders SET status = 'failed', failed_at = $2, updated_at = $2 WHERE id = $1`, [order.id, now]);
    await this.audit.record(client, { action: 'update', actor: SYSTEM, record: { type: 'event_order', id: order.id, label: 'Payment failed' }, before: { status: 'pending' }, after: { status: 'failed' } });
    return 'failed';
  }

  /** Right after a payment: the confirmation and receipt emails, or the refund of a late payment. */
  async afterPayment(tenantId: string, orderId: string, now = new Date()): Promise<void> {
    await this.sendReceipt(tenantId, orderId, now);
    const late = await this.database.inTenant(tenantId, async (client) =>
      (await client.query(`SELECT 1 FROM events.orders o JOIN events.registrations r ON r.id = o.registration_id WHERE o.id = $1 AND o.status IN ('paid', 'partly_refunded') AND r.status = 'cancelled' AND r.cancelled_by IN ('payment', 'event')`, [orderId])).rowCount,
    );
    if (late) await this.refundBySystem(tenantId, orderId, now).catch((error: Error) => this.logger.warn(`Automatic refund failed: ${error.message.split('\n')[0]}`));
  }

  /** The receipt (and the ticket confirmation) of a paid order, once (claimed). */
  async sendReceipt(tenantId: string, orderId: string, now = new Date()): Promise<boolean> {
    const claimed = await this.database.inTenant(tenantId, async (client) =>
      (await client.query<{ registration_id: string; status: string }>(
        `UPDATE events.orders o SET receipt_sent_at = $2 FROM events.registrations r WHERE o.id = $1 AND r.id = o.registration_id AND o.status IN ('paid', 'refunded', 'partly_refunded') AND o.receipt_sent_at IS NULL
         RETURNING o.registration_id, r.status`,
        [orderId, now],
      )).rows[0],
    );
    if (!claimed) return false;
    if (claimed.status === 'confirmed') await this.mail.send(tenantId, claimed.registration_id, 'confirmed', now);
    const receipt = await this.receiptData(tenantId, orderId);
    if (receipt) {
      const attachments: NonNullable<MailExtra['attachments']> = [];
      try {
        const pdf = await this.pdf.htmlToPdf(receiptPage(receipt.data, receipt.language));
        attachments.push({ filename: `receipt-${receipt.data.number}.pdf`, contentType: 'application/pdf', content: Buffer.from(pdf) });
      } catch {
        this.logger.warn('Receipt PDF not made; the email links to the receipt page');
      }
      await this.mail.send(tenantId, claimed.registration_id, 'receipt', now, { block: receiptBlock(receipt.data, receipt.language), attachments });
    }
    return true;
  }

  /** The receipt of an order, in the registrant's language. */
  async receiptData(tenantId: string, orderId: string): Promise<{ data: ReceiptData; language: ContactLanguage; registrationId: string } | null> {
    return this.database.inTenant(tenantId, async (client) => {
      const row = (await client.query<OrderRow & { language: ContactLanguage; display_name: string; email: string | null; ticket_name: Record<string, string>; promo: string | null }>(
        `SELECT ${ORDER_COLUMNS}, r.language, r.display_name, r.email, t.name AS ticket_name, p.code AS promo FROM events.orders o
           JOIN events.registrations r ON r.id = o.registration_id JOIN events.ticket_types t ON t.id = o.ticket_type_id LEFT JOIN events.promo_codes p ON p.id = o.promo_code_id WHERE o.id = $1`,
        [orderId],
      )).rows[0];
      if (!row || !row.paid_at || !row.number) return null;
      const event = (await loadEvent(client, row.event_id))!;
      const co = (await client.query<{ legal_name: string; country: string }>(`SELECT legal_name, country FROM tenant.companies WHERE id = $1`, [tenantId])).rows[0]!;
      const settings = (await client.query<{ tax_registration: string | null; address: string | null }>(`SELECT tax_registration, address FROM events.payment_settings`)).rows[0];
      const refunds = (await client.query<{ created_at: Date; amount: string; credit_note_number: string | null }>(`SELECT created_at, amount::text, credit_note_number FROM events.refunds WHERE order_id = $1 AND status = 'succeeded' ORDER BY created_at`, [orderId])).rows;
      const language = (event.languages as string[]).includes(row.language) ? row.language : event.default_language;
      const pack = this.packs.get(co.country);
      return {
        language,
        registrationId: row.registration_id,
        data: {
          number: row.number,
          paidAt: row.paid_at,
          timeZone: event.company_time_zone,
          status: row.status,
          company: { legalName: co.legal_name, address: settings?.address ?? null, taxRegistrationLabel: pack.tax.registrationLabel ?? null, taxRegistration: settings?.tax_registration ?? null },
          brand: event.brand_name,
          event: textOf(event.title, language, event.default_language) || event.name,
          eventWhen: eventTimeText(event.starts_at, event.ends_at, event.time_zone, language),
          ticket: textOf(row.ticket_name, language, event.default_language) || Object.values(row.ticket_name)[0] || '',
          buyer: { name: row.display_name, email: row.email },
          currency: row.currency,
          listPrice: normalised(row.list_price, row.currency),
          discount: normalised(row.discount, row.currency),
          promoCode: row.promo,
          total: normalised(row.total, row.currency),
          tax: row.tax_label && row.tax_rate && row.tax_amount ? { label: row.tax_label, rate: String(Number(row.tax_rate)), amount: normalised(row.tax_amount, row.currency) } : null,
          provider: row.provider,
          invoiceNumber: row.invoice_number,
          refunds: refunds.map((refund) => ({ at: refund.created_at, amount: normalised(refund.amount, row.currency), creditNote: refund.credit_note_number })),
        },
      };
    });
  }

  /** GET /v1/public/event-tickets/:token/receipt.pdf: the registrant's own receipt (latest paid order). */
  async receiptPdf(tenantId: string, registrationId: string): Promise<{ pdf: Uint8Array; number: string }> {
    const orderId = await this.database.inTenant(tenantId, async (client) =>
      (await client.query<{ id: string }>(`SELECT id FROM events.orders WHERE registration_id = $1 AND paid_at IS NOT NULL ORDER BY paid_at DESC LIMIT 1`, [registrationId])).rows[0]?.id,
    );
    const receipt = orderId ? await this.receiptData(tenantId, orderId) : null;
    if (!receipt) throw new ApiError(404, 'payments_receipt_unknown');
    return { pdf: await this.pdf.htmlToPdf(receiptPage(receipt.data, receipt.language)), number: receipt.data.number };
  }

  // ------------------------------------------------------------------ orders and refunds (the team)

  /** GET /v1/events/:id/orders (contacts:view: buyers are people). Totals only with budget:view. */
  async orders(company: CompanyContext, client: pg.PoolClient, event: EventRow) {
    const { rows } = await client.query<OrderRow & { display_name: string; email: string | null; ticket_name: Record<string, string>; promo: string | null; reg_status: string }>(
      `SELECT ${ORDER_COLUMNS}, r.display_name, r.email, r.status AS reg_status, t.name AS ticket_name, p.code AS promo FROM events.orders o
         JOIN events.registrations r ON r.id = o.registration_id JOIN events.ticket_types t ON t.id = o.ticket_type_id LEFT JOIN events.promo_codes p ON p.id = o.promo_code_id
        WHERE o.event_id = $1 ORDER BY o.created_at DESC LIMIT 1000`,
      [event.id],
    );
    const refunds = (await client.query<{ id: string; order_id: string; amount: string; reason: string; status: string; credit_note_number: string | null; ticket_cancelled: boolean; created_by_name: string; created_at: Date }>(
      `SELECT f.id, f.order_id, f.amount::text, f.reason, f.status, f.credit_note_number, f.ticket_cancelled, f.created_by_name, f.created_at FROM events.refunds f JOIN events.orders o ON o.id = f.order_id WHERE o.event_id = $1 ORDER BY f.created_at`,
      [event.id],
    )).rows;
    const sums = new Map<string, { paid: bigint; refunded: bigint }>();
    for (const row of rows) {
      if (!row.paid_at) continue;
      const sum = sums.get(row.currency) ?? { paid: 0n, refunded: 0n };
      sum.paid += toMinor(normalised(row.total, row.currency), row.currency) ?? 0n;
      sum.refunded += toMinor(normalised(row.refunded, row.currency), row.currency) ?? 0n;
      sums.set(row.currency, sum);
    }
    const revenue = can(company, 'budget:view')
      ? [...sums.entries()].map(([currency, sum]) => ({ currency, paid: fromMinor(sum.paid, currency), refunded: fromMinor(sum.refunded, currency), net: fromMinor(sum.paid - sum.refunded, currency) }))
      : null;
    return {
      provider: await this.providerOf(client),
      revenue,
      canRefund: can(company, 'events:manage'),
      items: rows.map((row) => ({
        id: row.id,
        number: row.number,
        status: row.status,
        provider: row.provider,
        registrationId: row.registration_id,
        registrationStatus: row.reg_status,
        buyer: row.display_name,
        email: row.email,
        ticket: textOf(row.ticket_name, event.default_language, event.default_language) || Object.values(row.ticket_name)[0] || '',
        promoCode: row.promo,
        currency: row.currency,
        listPrice: normalised(row.list_price, row.currency),
        discount: normalised(row.discount, row.currency),
        total: normalised(row.total, row.currency),
        refunded: normalised(row.refunded, row.currency),
        invoiceNumber: row.invoice_number,
        createdAt: row.created_at.toISOString(),
        paidAt: row.paid_at?.toISOString() ?? null,
        refunds: refunds
          .filter((refund) => refund.order_id === row.id)
          .map((refund) => ({ id: refund.id, amount: normalised(refund.amount, row.currency), reason: refund.reason, status: refund.status, creditNote: refund.credit_note_number, ticketCancelled: refund.ticket_cancelled, by: refund.created_by_name, at: refund.created_at.toISOString() })),
      })),
    };
  }

  /** POST /v1/events/:id/orders/:order/refund { amount?, reason } (events:manage): through the order's provider. */
  async refund(company: CompanyContext, event: EventRow, orderId: string, body: unknown, now = new Date()) {
    if (!isUuid(orderId)) throw ApiError.notFound();
    const input = objectWithOnly(body ?? {}, ['amount', 'reason']);
    const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
    if (!reason) throw ApiError.invalidFields([{ field: 'reason', code: 'field_required' }]);
    if (reason.length > 300) throw ApiError.invalidFields([{ field: 'reason', code: 'field_too_long' }]);
    return this.doRefund(company.tenantId, { id: company.userId, name: company.userName }, orderId, { amount: input.amount, reason, eventId: event.id }, now);
  }

  /** A full refund by the system (a payment after its hold ran out; a cancelled event). */
  async refundBySystem(tenantId: string, orderId: string, now = new Date()) {
    return this.doRefund(tenantId, null, orderId, { amount: undefined, reason: 'Automatic: the place was no longer held or the event was cancelled' }, now);
  }

  private async doRefund(tenantId: string, by: { id: string; name: string } | null, orderId: string, input: { amount: unknown; reason: string; eventId?: string }, now: Date) {
    const result = await this.database.inTenant(tenantId, async (client) => {
      const order = (await client.query<OrderRow>(`SELECT ${ORDER_COLUMNS} FROM events.orders o WHERE o.id = $1 ${input.eventId ? 'AND o.event_id = $2' : ''} FOR UPDATE`, input.eventId ? [orderId, input.eventId] : [orderId])).rows[0];
      if (!order) throw ApiError.notFound();
      if (order.status !== 'paid' && order.status !== 'partly_refunded') throw new ApiError(409, 'event_order_not_refundable');
      const amount = readRefundAmount(input.amount, { total: normalised(order.total, order.currency), refunded: normalised(order.refunded, order.currency), currency: order.currency });
      if (!amount) throw ApiError.invalidFields([{ field: 'amount', code: 'event_refund_amount_invalid' }]);
      const refundId = randomUUID();
      // Through the provider the order was paid with.
      let providerRef: string | null = null;
      let creditNote: string | null = null;
      let failed = false;
      if (order.provider === 'mock_gateway') {
        if (this.production) throw new ApiError(409, 'payments_mock_not_in_production');
        providerRef = `rf_mock_${refundId.slice(0, 18)}`;
      } else {
        try {
          const reg = (await client.query<{ contact_id: string | null }>(`SELECT contact_id FROM events.registrations WHERE id = $1`, [order.registration_id])).rows[0];
          const link = await this.integrations.finance(tenantId);
          const note = await link.createCreditNote({ reference: refundId, customerId: reg?.contact_id ?? `registration-${order.registration_id}`, invoiceId: order.invoice_ref, reason: input.reason, amount: { amount: amount.amount, currency: order.currency } });
          providerRef = note.id;
          creditNote = note.number;
        } catch (error) {
          this.logger.warn(`Credit note not made (${(error as Error).name})`);
          failed = true;
        }
      }
      const event = (await loadEvent(client, order.event_id, true))!;
      await client.query(
        `INSERT INTO events.refunds (id, order_id, amount, reason, status, provider_ref, credit_note_number, ticket_cancelled, created_by, created_by_name, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [refundId, order.id, amount.amount, input.reason, failed ? 'failed' : 'succeeded', providerRef, creditNote, !failed && amount.full, by?.id ?? null, by?.name ?? 'System', now],
      );
      await this.audit.record(client, {
        action: 'create',
        ...(by ? {} : { actor: SYSTEM }),
        record: { type: 'event_refund', id: refundId, label: event.name },
        after: { orderId: order.id, receipt: order.number, amount: `${amount.amount} ${order.currency}`, full: amount.full, provider: order.provider, status: failed ? 'failed' : 'succeeded', creditNote },
      });
      if (failed) return { failed: true as const, mails: [] as Mail[] };
      const refunded = fromMinor((toMinor(normalised(order.refunded, order.currency), order.currency) ?? 0n) + (toMinor(amount.amount, order.currency) ?? 0n), order.currency);
      await client.query(`UPDATE events.orders SET refunded = $2, status = $3, updated_at = $4 WHERE id = $1`, [order.id, refunded, amount.full ? 'refunded' : 'partly_refunded', now]);
      // M15-01: the money given back is on the timeline (loyalty reverses the ticket's points).
      const buyer = (await client.query<{ contact_id: string | null }>(`SELECT contact_id FROM events.registrations WHERE id = $1`, [order.registration_id])).rows[0]?.contact_id ?? null;
      if (buyer && order.number) {
        await this.contactEvents.record(client, {
          contactId: buyer,
          type: 'purchase_refunded',
          occurredAt: now,
          source: 'event',
          summary: { item: `Ticket: ${event.name}`.slice(0, 120), orderNumber: order.number, eventId: event.id, brandId: event.brand_id, full: amount.full },
          amount: { amount: normalised(amount.amount, order.currency), currency: order.currency },
        });
      }
      const mails: Mail[] = [];
      if (amount.full) {
        // A full refund ends the ticket: the seat is freed and the waitlist moves up.
        const reg = (await client.query<{ id: string; status: string; contact_id: string | null }>(`SELECT id, status, contact_id FROM events.registrations WHERE id = $1 FOR UPDATE`, [order.registration_id])).rows[0]!;
        if (reg.status !== 'cancelled') {
          await client.query(`UPDATE events.registrations SET status = 'cancelled', cancelled_at = $2, cancelled_by = 'refund', hold_expires_at = NULL, updated_at = $2 WHERE id = $1`, [reg.id, now]);
          await this.audit.record(client, { action: 'cancel', ...(by ? {} : { actor: SYSTEM }), record: { type: 'event_registration', id: reg.id, label: event.name }, before: { status: reg.status }, after: { status: 'cancelled', by: 'refund' } });
          if (reg.contact_id) await this.contactEvents.record(client, { contactId: reg.contact_id, type: 'event_cancelled', occurredAt: now, source: 'event', summary: { event: event.name.slice(0, 120), eventId: event.id, brandId: event.brand_id, by: 'refund' } });
          mails.push(...(await promoteWaitlist(client, { audit: this.audit, events: this.contactEvents }, event, now)));
        }
      }
      return { failed: false as const, refundId, full: amount.full, registrationId: order.registration_id, mails };
    });
    if (result.failed) throw new ApiError(502, 'payments_refund_failed');
    const receipt = await this.receiptData(tenantId, orderId);
    await this.mail.send(tenantId, result.registrationId, 'refunded', now, receipt ? { block: receiptBlock(receipt.data, receipt.language) } : {});
    for (const mail of result.mails) await this.mail.send(tenantId, mail.registrationId, mail.kind, now);
    return { refunded: true, full: result.full };
  }

  // ------------------------------------------------------------------ the worker (every 15 s)

  /** One company's due payment work: holds that ran out, receipts not sent, late payments to refund. */
  async runCompany(tenantId: string, now = new Date()): Promise<{ expired: number; receipts: number; refunds: number }> {
    const expired = await this.expireHolds(tenantId, now);
    const due = await this.database.inTenant(tenantId, async (client) => ({
      receipts: (await client.query<{ id: string }>(`SELECT id FROM events.orders WHERE status = 'paid' AND receipt_sent_at IS NULL ORDER BY paid_at LIMIT 100`)).rows.map((row) => row.id),
      // Not again within the hour after a failed try.
      refunds: (await client.query<{ id: string }>(
        `SELECT o.id FROM events.orders o JOIN events.registrations r ON r.id = o.registration_id
          WHERE o.status IN ('paid', 'partly_refunded') AND r.status = 'cancelled' AND r.cancelled_by IN ('payment', 'event')
            AND NOT EXISTS (SELECT 1 FROM events.refunds f WHERE f.order_id = o.id AND f.status = 'failed' AND f.created_at > $1) LIMIT 50`,
        [new Date(now.getTime() - 3_600_000)],
      )).rows.map((row) => row.id),
    }));
    // MF2: "a place opened up" emails of people moved up inside a payment webhook.
    const moved = await this.database.inTenant(tenantId, async (client) =>
      (await client.query<{ id: string; mail_due: 'promoted' | 'promoted_pay' }>(`WITH due AS (SELECT id, mail_due FROM events.registrations WHERE mail_due IN ('promoted', 'promoted_pay') LIMIT 100 FOR UPDATE)
         UPDATE events.registrations r SET mail_due = NULL FROM due WHERE r.id = due.id RETURNING r.id, due.mail_due`)).rows,
    );
    for (const row of moved) await this.mail.send(tenantId, row.id, row.mail_due, now);
    let receipts = 0;
    for (const id of due.receipts) if (await this.sendReceipt(tenantId, id, now)) receipts += 1;
    let refunds = 0;
    for (const id of due.refunds) {
      try {
        await this.refundBySystem(tenantId, id, now);
        refunds += 1;
      } catch (error) {
        this.logger.warn(`Automatic refund failed: ${(error as Error).message.split('\n')[0]}`);
      }
    }
    return { expired, receipts, refunds };
  }

  /** Seats held for payment whose time ran out: released (the waitlist moves up). */
  async expireHolds(tenantId: string, now = new Date()): Promise<number> {
    const due = await this.database.inTenant(tenantId, async (client) =>
      (await client.query<{ id: string; event_id: string }>(`SELECT id, event_id FROM events.registrations WHERE status = 'pending_payment' AND hold_expires_at <= $1 ORDER BY hold_expires_at LIMIT 200`, [now])).rows,
    );
    let count = 0;
    for (const item of due) {
      const mails = await this.database.inTenant(tenantId, async (client) => {
        const event = (await loadEvent(client, item.event_id, true))!;
        const reg = (await client.query<{ id: string; status: string; hold_expires_at: Date | null; promoted_at: Date | null; contact_id: string | null }>(`SELECT id, status, hold_expires_at, promoted_at, contact_id FROM events.registrations WHERE id = $1 FOR UPDATE`, [item.id])).rows[0];
        if (!reg || reg.status !== 'pending_payment' || !reg.hold_expires_at || reg.hold_expires_at.getTime() > now.getTime()) return null;
        await client.query(`UPDATE events.registrations SET status = 'cancelled', cancelled_at = $2, cancelled_by = 'payment', updated_at = $2 WHERE id = $1`, [reg.id, now]);
        await client.query(`UPDATE events.orders SET status = 'expired', updated_at = $2 WHERE registration_id = $1 AND status IN ('pending', 'failed')`, [reg.id, now]);
        await this.audit.record(client, { action: 'cancel', actor: SYSTEM, record: { type: 'event_registration', id: reg.id, label: event.name }, before: { status: 'pending_payment' }, after: { status: 'cancelled', reason: 'hold_expired' } });
        const out: Mail[] = reg.promoted_at ? [{ registrationId: reg.id, kind: 'hold_expired' }] : [];
        out.push(...(await promoteWaitlist(client, { audit: this.audit, events: this.contactEvents }, event, now)));
        return out;
      });
      if (!mails) continue;
      count += 1;
      for (const mail of mails) await this.mail.send(tenantId, mail.registrationId, mail.kind, now);
    }
    return count;
  }
}
