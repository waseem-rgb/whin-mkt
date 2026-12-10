// M14-01, M14-03: the public side of an event (no sign-in):
//   GET  /v1/public/events/:key?lang=           the event page: details, what registration offers
//                                               now (open, waitlist, full, closed) and the form
//   POST /v1/public/events/:key/register         a registration: the M08 form checks (honeypot, start
//                                               token, too fast, the answers, consent boxes), then
//                                               the lead intake (contact, consent ledger, lead), then
//                                               a place or the waitlist (the event row is locked)
//   POST /v1/public/event-confirm/:token         WD-89: an address we already know confirmed the
//                                               emailed link: the registration goes through now
//   GET  /v1/public/event-tickets/:token          the registrant's own page: status, QR, join link
//   GET  /v1/public/event-tickets/:token/calendar.ics   the calendar file
//   POST /v1/public/event-tickets/:token/cancel   the registrant cancels (the waitlist moves up)
//   POST /v1/public/event-tickets/:token/pay      M14-02: (again) to the payment checkout of a held seat
//   GET  /v1/public/event-tickets/:token/receipt.pdf   M14-02: the payment receipt
// M14-02: an event with ticket types asks for one; a paid one holds the seat while the person pays
// (CHECKOUT_HOLD_MINUTES) and is confirmed only by the payment provider's webhook. A promo code
// lowers the price. The same idempotency key sent twice gives the first answer again.
// The join link is shown only to confirmed registrants (ticket page and email), never on the page.
import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type pg from 'pg';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { AuditService, SYSTEM } from '../audit/audit.service.js';
import { ContactEventsService } from '../contacts/contact-events.service.js';
import { CONTACT_LANGUAGES, type ContactLanguage, objectWithOnly } from '../contacts/contact-input.js';
import { NoticesService } from '../contacts/notices.service.js';
import { CountryPacksService } from '../country-packs/country-packs.service.js';
import { buildEmail, type EmailMessage, MAILER, type Mailer } from '../identity/mailer.js';
import { consentWording, noticeLinkText } from '../leads/form-consent.js';
import { checkAnswers, readTracking } from '../leads/form-rules.js';
import { HONEYPOT, readStartToken, startToken } from '../leads/form-spam.js';
import { type IntakeConsent, type IntakeInput, type IntakeResult, LeadIntakeService } from '../leads/lead-intake.service.js';
import { b64ToUuid, uuidToB64 } from '../privacy/preferences.service.js';
import { qrSvg } from '../tracking/qr-svg.js';
import { EventMailService, eventTimeText, MAIL_COLUMNS, type MailRegistration } from './event-mail.service.js';
import { type AttendMode, calendarLinks, codeGroups, displayNameOf, manageToken, modeFor, placeFor, qrPayload, readManageToken, type RegistrationState, textOf, ticketCode, ticketHash } from './event-rules.js';
import { attendanceCounts, EVENT_COLUMNS, EVENT_FROM, type EventRow, formOf, freeAfterPromo, keepPromo, promoteWaitlist, seatsUsed, stateOf, ticketTypeSold } from './event-store.js';
import { CHECKOUT_HOLD_MINUTES, cleanCode, normalised, promoRefusal, ticketSaleState } from './payment-rules.js';
import { PaymentsService, TICKET_COLUMNS, type TicketTypeRow } from './payments.service.js';

const NO_COMPANY = '00000000-0000-0000-0000-000000000000';
const EVENT_KEY = /^ev_[A-Za-z0-9_-]{16,40}$/;
/** How long the WD-89 confirmation link works. */
export const EVENT_CONFIRM_DAYS = 7;

type Proof = { ip: string | null; userAgent: string | null };
type Outcome = { status: 'confirmed' | 'waitlisted' | 'pending_payment' | 'check_email'; token: string | null; checkoutUrl?: string | null };
const IDEMPOTENCY_KEY = /^[A-Za-z0-9_-]{16,64}$/;

@Injectable()
export class EventsPublicService {
  private readonly logger = new Logger('EventsPublic');

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ContactEventsService) private readonly contactEvents: ContactEventsService,
    @Inject(CountryPacksService) private readonly packs: CountryPacksService,
    @Inject(NoticesService) private readonly notices: NoticesService,
    @Inject(LeadIntakeService) private readonly intake: LeadIntakeService,
    @Inject(EventMailService) private readonly mail: EventMailService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(MAILER) private readonly mailer: Mailer,
    @Inject(PaymentsService) private readonly payments: PaymentsService,
  ) {}

  /** M14-02: the event's ticket types (shown in position order). */
  private async ticketTypes(client: pg.PoolClient, eventId: string): Promise<TicketTypeRow[]> {
    return (await client.query<TicketTypeRow>(`SELECT ${TICKET_COLUMNS} FROM events.ticket_types WHERE event_id = $1 AND status = 'active' ORDER BY position, created_at`, [eventId])).rows;
  }

  /** A published (or cancelled) event by its public key; drafts are "not found". */
  private async find(key: string): Promise<{ tenantId: string; id: string }> {
    if (typeof key !== 'string' || !EVENT_KEY.test(key)) throw new ApiError(404, 'event_unknown');
    const found = await this.database.inTenant(NO_COMPANY, async (client) => {
      await client.query(`SELECT set_config('app.event_key', $1, true)`, [key]);
      return (await client.query<{ id: string; tenant_id: string }>(`SELECT id, tenant_id FROM events.events WHERE public_key = $1 AND status IN ('published', 'cancelled')`, [key])).rows[0] ?? null;
    });
    if (!found) throw new ApiError(404, 'event_unknown');
    return { tenantId: found.tenant_id, id: found.id };
  }

  private async load(client: pg.PoolClient, id: string, lock = false): Promise<EventRow> {
    if (lock) await client.query('SELECT 1 FROM events.events WHERE id = $1 FOR UPDATE', [id]);
    const { rows } = await client.query<EventRow>(`SELECT ${EVENT_COLUMNS} FROM ${EVENT_FROM} WHERE e.id = $1 AND b.status = 'active'`, [id]);
    if (!rows[0]) throw new ApiError(404, 'event_unknown');
    return rows[0];
  }

  private languageOf(event: EventRow, lang: unknown): ContactLanguage {
    return (event.languages as unknown[]).includes(lang) ? (lang as ContactLanguage) : event.default_language;
  }

  private details(event: EventRow, language: ContactLanguage) {
    return {
      title: textOf(event.title, language, event.default_language) || event.name,
      description: textOf(event.description, language, event.default_language),
      type: event.type,
      startsAt: event.starts_at.toISOString(),
      endsAt: event.ends_at.toISOString(),
      timeZone: event.time_zone,
      when: eventTimeText(event.starts_at, event.ends_at, event.time_zone, language),
      venueName: event.type === 'online' ? null : event.venue_name,
      venueAddress: event.type === 'online' ? null : event.venue_address,
      brand: event.brand_name,
    };
  }

  /** GET /v1/public/events/:key?lang= */
  async page(key: string, lang: unknown, now = new Date()) {
    const found = await this.find(key);
    return this.database.inTenant(found.tenantId, async (client) => {
      const event = await this.load(client, found.id);
      const language = this.languageOf(event, lang);
      const counts = await attendanceCounts(client, event);
      const state = stateOf(event, counts.seatsUsed, now);
      const definition = formOf(event, state);
      const pack = this.packs.get(event.company_country);
      const notice = await this.notices.currentNotice(event.tenant_id, language, client);
      const fallback = event.default_language;
      const types = await this.ticketTypes(client, event.id);
      const ticketTypes = [];
      for (const type of types) {
        ticketTypes.push({
          id: type.id,
          name: textOf(type.name, language, fallback),
          description: textOf(type.description, language, fallback),
          kind: type.kind,
          price: normalised(type.price, type.currency),
          currency: type.currency,
          state: ticketSaleState({ status: type.status, capacity: type.capacity, salesStartAt: type.sales_start_at, salesEndAt: type.sales_end_at }, await ticketTypeSold(client, type.id), now),
        });
      }
      const hasPromo = types.some((type) => type.kind === 'paid') && (await client.query(`SELECT 1 FROM events.promo_codes WHERE event_id = $1 AND active LIMIT 1`, [event.id])).rows.length > 0;
      return {
        key,
        ...this.details(event, language),
        ticketTypes,
        hasPromo,
        language,
        languages: event.languages,
        direction: language === 'ar' ? 'rtl' : 'ltr',
        state,
        // A few places left is worth saying; exact numbers are not.
        placesLeft: counts.placesLeft !== null && counts.placesLeft <= 10 && state === 'open' ? counts.placesLeft : null,
        // The same shape as an M08 public form, so the page uses the same form component.
        form: {
          key,
          brand: event.brand_name,
          language,
          languages: event.languages,
          direction: language === 'ar' ? 'rtl' : 'ltr',
          closed: !(state === 'open' || state === 'waitlist'),
          title: '',
          intro: '',
          submitLabel: textOf(definition.submitLabel, language, fallback),
          fields: definition.fields.map((field) => ({
            key: field.key,
            type: field.type,
            label: textOf(field.label, language, fallback),
            help: '',
            required: field.required,
            options: (field.options ?? []).map((option) => ({ value: option.value, label: textOf(option.label, language, fallback) || option.value })),
            minLength: null,
            maxLength: field.maxLength ?? null,
            min: null,
            max: null,
            defaultCountry: field.type === 'phone' ? event.company_country : null,
          })),
          consents: definition.consents.map((purpose) => ({ purpose, text: consentWording(pack, purpose, language, event.brand_name) })),
          notice: { text: noticeLinkText(pack, language), url: notice?.url ?? null },
          token: startToken(this.config.authSecret, key, now),
          challenge: { kind: 'none', bits: 0 },
          captcha: 'none',
          minSeconds: definition.spam.minSeconds,
        },
      };
    });
  }

  /** POST /v1/public/events/:key/register { token, website?, language, answers, consents, tracking } */
  async register(key: string, body: unknown, proof: Proof, now = new Date()): Promise<Outcome> {
    const input = objectWithOnly(body, ['token', 'nonce', 'captcha', HONEYPOT, 'language', 'answers', 'consents', 'tracking', 'ticketTypeId', 'promoCode', 'idempotencyKey']);
    const found = await this.find(key);
    const idempotencyKey = typeof input.idempotencyKey === 'string' && IDEMPOTENCY_KEY.test(input.idempotencyKey) ? input.idempotencyKey : null;
    if (input.idempotencyKey !== undefined && input.idempotencyKey !== null && !idempotencyKey) throw ApiError.invalidFields([{ field: 'idempotencyKey', code: 'field_invalid' }]);
    // M14-02: the same request again (a double click, a retry) gets the first answer, nothing new.
    if (idempotencyKey) {
      const again = await this.replay(found.tenantId, found.id, idempotencyKey);
      if (again) return again;
    }
    // 1. The honeypot: answered as if all went well (a bot learns nothing).
    if (typeof input[HONEYPOT] === 'string' && input[HONEYPOT].trim() !== '') return { status: 'check_email', token: null };
    // 2. The start token: ours, for this event, not older than a day, and not too fast.
    const started = readStartToken(this.config.authSecret, key, input.token, now);
    if (!started) throw new ApiError(409, 'form_token_expired');
    const outcome = await this.database.inTenant(found.tenantId, async (client) => {
      const event = await this.load(client, found.id, true);
      const language = this.languageOf(event, input.language);
      const state = stateOf(event, await seatsUsed(client, event), now);
      if (now.getTime() - started.getTime() < formOf(event, state).spam.minSeconds * 1000) throw new ApiError(429, 'form_too_fast');
      if (state === 'cancelled') throw new ApiError(409, 'event_cancelled');
      if (state === 'not_open_yet') throw new ApiError(409, 'event_registration_not_open');
      if (state === 'closed' || state === 'draft') throw new ApiError(409, 'event_registration_closed');
      // 3. The answers against the form (M08 rules), the consent boxes and the mode.
      const definition = formOf(event, state);
      const checked = checkAnswers(definition, input.answers, event.company_country);
      const ticked = Array.isArray(input.consents) ? [...new Set(input.consents)] : [];
      if (input.consents !== undefined && (!Array.isArray(input.consents) || ticked.some((purpose) => !(definition.consents as unknown[]).includes(purpose)))) checked.problems.push({ field: 'consents', code: 'invalid_choice' });
      const mode = modeFor(event.type, checked.answers.attend);
      if (!mode && !checked.problems.some((problem) => problem.field === 'answers.attend')) checked.problems.push({ field: 'answers.attend', code: 'field_required' });
      if (checked.problems.length) throw ApiError.invalidFields(checked.problems);
      // M14-02: the ticket type (asked for when the event has any) and the promo code.
      const types = await this.ticketTypes(client, event.id);
      let ticket: TicketTypeRow | null = null;
      if (types.length > 0) {
        ticket = types.find((type) => type.id === input.ticketTypeId) ?? null;
        if (!ticket) throw ApiError.invalidFields([{ field: 'ticketTypeId', code: input.ticketTypeId ? 'invalid_choice' : 'field_required' }]);
        await client.query('SELECT 1 FROM events.ticket_types WHERE id = $1 FOR UPDATE', [ticket.id]);
        const sale = ticketSaleState({ status: ticket.status, capacity: ticket.capacity, salesStartAt: ticket.sales_start_at, salesEndAt: ticket.sales_end_at }, await ticketTypeSold(client, ticket.id), now);
        if (sale === 'sold_out') throw new ApiError(409, 'event_ticket_sold_out');
        if (sale !== 'on_sale') throw new ApiError(409, 'event_ticket_unavailable');
      }
      let promoId: string | null = null;
      let promoSnapshot: { kind: 'percent' | 'fixed' | null; value: string | null } = { kind: null, value: null };
      const promoText = typeof input.promoCode === 'string' ? input.promoCode.trim() : '';
      if (promoText && ticket) {
        const code = cleanCode(promoText);
        const promo = code
          ? (await client.query<{ id: string; kind: 'percent' | 'fixed'; value: string; ticket_type_ids: string[]; max_uses: number | null; valid_from: Date | null; valid_until: Date | null; active: boolean }>(
              `SELECT id, kind, value::text, ticket_type_ids, max_uses, valid_from, valid_until, active FROM events.promo_codes WHERE event_id = $1 AND code = $2 FOR UPDATE`,
              [event.id, code],
            )).rows[0]
          : undefined;
        if (!promo) throw ApiError.invalidFields([{ field: 'promoCode', code: 'event_promo_not_valid' }]);
        const uses = (await client.query<{ n: number }>(`SELECT count(*)::int AS n FROM events.registrations WHERE promo_code_id = $1 AND (status = 'confirmed' OR (status = 'pending_payment' AND hold_expires_at > now()))`, [promo.id])).rows[0]!.n;
        const refusal = promoRefusal({ kind: promo.kind, value: promo.value, ticketTypeIds: promo.ticket_type_ids, maxUses: promo.max_uses, validFrom: promo.valid_from, validUntil: promo.valid_until, active: promo.active }, { id: ticket.id, kind: ticket.kind }, uses, now);
        if (refusal) throw ApiError.invalidFields([{ field: 'promoCode', code: refusal }]);
        promoId = promo.id;
        promoSnapshot = { kind: promo.kind, value: promo.value };
      }
      const place = placeFor(event, mode!, await seatsUsed(client, event));
      if (place === 'full') throw new ApiError(409, 'event_full');
      // A paid ticket with a place: the seat is held while the person pays. MF1 (WD-202): one that
      // costs nothing after the promo code is confirmed at once (no order, no payment step).
      const toPay = ticket?.kind === 'paid' && !freeAfterPromo(ticket, promoSnapshot);
      const taken: 'confirmed' | 'waitlisted' | 'pending_payment' = place === 'confirmed' && toPay ? 'pending_payment' : place;
      const email = checked.person.email!;
      // 4. The same address again: nothing new; their registration is emailed to them again.
      const existing = await client.query<{ id: string; status: string }>(`SELECT id, status FROM events.registrations WHERE event_id = $1 AND email = $2 AND status <> 'cancelled'`, [event.id, email]);
      if (existing.rows[0]) {
        const row = existing.rows[0];
        await this.audit.record(client, { action: 'refuse', actor: SYSTEM, record: { type: 'event_registration', id: row.id, label: event.name }, after: { reason: 'already_registered' } });
        return { status: 'check_email' as const, token: null, mails: row.status === 'awaiting_email' ? [] : [row.id], system: null as EmailMessage | null };
      }
      const tracking = readTracking(input.tracking);
      const pack = this.packs.get(event.company_country);
      const notice = await this.notices.currentNotice(event.tenant_id, language, client);
      const consents: IntakeConsent[] = (ticked as string[]).map((purpose) => ({ purpose: purpose as IntakeConsent['purpose'], wording: consentWording(pack, purpose, language, event.brand_name), noticeVersionId: notice?.id ?? null }));
      // WD-89: only the email address can be confirmed; WhatsApp / SMS consent typed next to a phone is kept on the registration, not in the ledger.
      const emailConsents = consents.filter((consent) => consent.purpose === 'email');
      const registrationId = randomUUID();
      const intakeInput: IntakeInput = {
        brandId: event.brand_id,
        source: 'event',
        title: `${event.name}`.slice(0, 200),
        person: { ...checked.person, language },
        utm: tracking.utm,
        clickIds: tracking.clickIds,
        consents: emailConsents,
        consentPending: false,
        proof: `Event registration "${event.name}" (${event.id})${tracking.page ? ` on ${tracking.page}` : ''}`.slice(0, 500),
        ledgerSource: 'form',
        identity: 'unverified',
        campaignId: event.campaign_id,
        ip: proof.ip,
        userAgent: proof.userAgent,
        event: { type: 'event_registered', summary: { event: event.name.slice(0, 120), eventId: event.id, brandId: event.brand_id, status: taken, mode: mode! } },
        occurredAt: now,
      };
      const result = await this.intake.intake(client, event.tenant_id, intakeInput);
      // The ticket email is the reply: no lead "thanks for your enquiry" on top of it.
      if (result.status === 'created' && result.leadCreated) await client.query('UPDATE pipeline.records SET auto_reply_due_at = NULL WHERE id = $1 AND auto_reply IS NULL', [result.leadId]);
      if (result.status === 'held_erased' || result.status === 'not_visible') {
        await this.audit.record(client, { action: 'refuse', actor: SYSTEM, record: { type: 'event', id: event.id, label: event.name }, after: { reason: result.status } });
        return { status: 'check_email' as const, token: null, mails: [], system: null };
      }
      const held = result.status === 'held_unverified';
      const status = held ? 'awaiting_email' : taken;
      const secret = held ? randomBytes(24).toString('base64url') : null;
      await this.insertRegistration(client, event, {
        id: registrationId,
        status,
        mode: mode!,
        source: 'form',
        language,
        name: displayNameOf(checked.person),
        email,
        consents,
        utm: tracking.utm,
        result: held ? null : result,
        held: held ? { ...intakeInput, occurredAt: undefined } : null,
        confirmHash: secret ? this.confirmHash(registrationId, secret) : null,
        confirmExpiresAt: secret ? new Date(now.getTime() + EVENT_CONFIRM_DAYS * 86_400_000) : null,
        proof,
        now,
        ticketTypeId: ticket?.id ?? null,
        promoCodeId: promoId,
        promo: promoSnapshot,
        holdExpiresAt: status === 'pending_payment' ? new Date(now.getTime() + CHECKOUT_HOLD_MINUTES * 60_000) : null,
        idempotencyKey,
      });
      await this.audit.record(client, {
        action: 'create',
        actor: SYSTEM,
        record: { type: 'event_registration', id: registrationId, label: event.name },
        after: { eventId: event.id, status, mode: mode!, ticketTypeId: ticket?.id ?? null, promoCodeId: promoId, outcome: result.status, contactCreated: 'contactCreated' in result && result.contactCreated, leadId: result.leadId, consents: ticked.join(', '), consentsNotRecorded: consents.filter((consent) => consent.purpose !== 'email').map((consent) => consent.purpose).join(', '), ...tracking.utm },
      });
      if (held) {
        const token = `${uuidToB64(event.tenant_id)}.${uuidToB64(registrationId)}.${secret}`;
        const url = `${this.config.webOrigin}/e/confirm/${token}?lang=${language}`;
        return { status: 'check_email' as const, token: null, mails: [], system: buildEmail('event_confirm', email, language, { brand: event.brand_name, event: textOf(event.title, language, event.default_language) || event.name }, url) };
      }
      return { status: taken, token: manageToken(this.config.authSecret, event.tenant_id, registrationId), mails: taken === 'pending_payment' ? [] : [registrationId], system: null, registrationId };
    });
    if (outcome.system) await this.mailer.send(outcome.system).catch((error: Error) => this.logger.warn(`Event confirmation email failed: ${error.message.split('\n')[0]}`));
    for (const registrationId of outcome.mails) {
      const kind = outcome.status === 'check_email' ? 'reminder_link' : outcome.status === 'pending_payment' ? 'confirmed' : outcome.status;
      await this.mail.send(found.tenantId, registrationId, kind, now);
    }
    if (outcome.status === 'pending_payment' && 'registrationId' in outcome && outcome.registrationId) {
      // To the provider's checkout. When it cannot be reached the seat stays held: "Pay now" on the ticket page tries again.
      const checkoutUrl = await this.payments
        .startCheckout(found.tenantId, outcome.registrationId, now)
        .then((made) => made.checkoutUrl)
        .catch((error: ApiError) => {
          this.logger.warn(`Checkout not started: ${error.message.split('\n')[0]}`);
          return null;
        });
      return { status: outcome.status, token: outcome.token, checkoutUrl };
    }
    return { status: outcome.status, token: outcome.token };
  }

  /** M14-02: the answer a registration sent with this idempotency key got (null: none yet). */
  private async replay(tenantId: string, eventId: string, idempotencyKey: string): Promise<Outcome | null> {
    const row = await this.database.inTenant(tenantId, async (client) =>
      (await client.query<{ id: string; status: string; event_id: string; checkout_url: string | null }>(
        `SELECT r.id, r.status, r.event_id, (SELECT o.checkout_url FROM events.orders o WHERE o.registration_id = r.id AND o.status = 'pending' LIMIT 1) AS checkout_url
           FROM events.registrations r WHERE r.idempotency_key = $1`,
        [idempotencyKey],
      )).rows[0] ?? null,
    );
    if (!row || row.event_id !== eventId) return null;
    if (row.status === 'awaiting_email' || row.status === 'cancelled') return { status: 'check_email', token: null };
    const token = this.tokenOf(tenantId, row.id);
    if (row.status === 'pending_payment') return { status: 'pending_payment', token, checkoutUrl: row.checkout_url };
    return { status: row.status as 'confirmed' | 'waitlisted', token };
  }

  private confirmHash(registrationId: string, secret: string): string {
    return createHmac('sha256', this.config.authSecret).update(`event-confirm:${registrationId}:${secret}`).digest('hex');
  }

  private async insertRegistration(
    client: pg.PoolClient,
    event: EventRow,
    values: {
      id: string;
      status: string;
      mode: AttendMode;
      source: 'form' | 'walk_in';
      language: ContactLanguage;
      name: string;
      email: string | null;
      consents: IntakeConsent[];
      utm: Record<string, string>;
      result: IntakeResult | null;
      held: unknown;
      confirmHash: string | null;
      confirmExpiresAt: Date | null;
      proof: Proof;
      now: Date;
      ticketTypeId?: string | null;
      promoCodeId?: string | null;
      promo?: { kind: 'percent' | 'fixed' | null; value: string | null };
      holdExpiresAt?: Date | null;
      idempotencyKey?: string | null;
    },
  ): Promise<void> {
    await client.query(
      `INSERT INTO events.registrations (id, event_id, brand_id, contact_id, lead_id, status, attend_mode, source, language, display_name, email, consents, utm, ticket_hash, confirm_hash, confirm_expires_at, held_intake,
          waitlisted_at, confirmed_at, ip, user_agent, created_at, updated_at, ticket_type_id, promo_code_id, hold_expires_at, idempotency_key, promo_kind, promo_value)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $22, $23, $24, $25, $26, $27, $28)`,
      [
        values.id,
        event.id,
        event.brand_id,
        values.result?.contactId ?? null,
        values.result?.leadId ?? null,
        values.status,
        values.mode,
        values.source,
        values.language,
        values.name,
        values.email,
        JSON.stringify(values.consents),
        JSON.stringify(values.utm),
        ticketHash(ticketCode(this.config.authSecret, event.tenant_id, values.id, 1)),
        values.confirmHash,
        values.confirmExpiresAt,
        values.held ? JSON.stringify(values.held) : null,
        values.status === 'waitlisted' ? values.now : null,
        values.status === 'confirmed' ? values.now : null,
        values.proof.ip?.slice(0, 100) ?? null,
        values.proof.userAgent?.slice(0, 500) ?? null,
        values.now,
        values.ticketTypeId ?? null,
        values.promoCodeId ?? null,
        values.holdExpiresAt ?? null,
        values.idempotencyKey ?? null,
        values.promo?.kind ?? null,
        values.promo?.value ?? null,
      ],
    );
  }

  /**
   * POST /v1/public/event-confirm/:token: WD-89 — the person pressed "Confirm" on the emailed link's
   * page (opening it changes nothing). The registration goes through the lead intake now, matched by
   * the confirmed email only, and gets a place or the waitlist as things are now.
   */
  async confirm(token: string, proof: Proof, now = new Date()) {
    const invalid = () => new ApiError(404, 'event_confirm_invalid');
    if (typeof token !== 'string' || token.length > 120) throw invalid();
    const [tenant, registration, secret, extra] = token.split('.');
    const tenantId = tenant ? b64ToUuid(tenant) : null;
    const registrationId = registration ? b64ToUuid(registration) : null;
    if (extra !== undefined || !tenantId || !registrationId || !secret || !/^[A-Za-z0-9_-]{32}$/.test(secret)) throw invalid();
    const outcome = await this.database.inTenant(tenantId, async (client) => {
      const eventId = (await client.query<{ event_id: string }>(`SELECT event_id FROM events.registrations WHERE id = $1`, [registrationId])).rows[0]?.event_id;
      if (!eventId) throw invalid();
      const event = await this.load(client, eventId, true);
      const { rows } = await client.query<{ id: string; status: string; attend_mode: AttendMode; language: ContactLanguage; email: string | null; consents: IntakeConsent[]; held_intake: Omit<IntakeInput, 'occurredAt'> | null; confirm_hash: string | null; confirm_expires_at: Date | null; ticket_kind: string | null; price: string | null; currency: string | null; promo_code_id: string | null; promo_kind: 'percent' | 'fixed' | null; promo_value: string | null }>(
        `SELECT r.id, r.status, r.attend_mode, r.language, r.email, r.consents, r.held_intake, r.confirm_hash, r.confirm_expires_at, t.kind AS ticket_kind,
                t.price::text, t.currency, r.promo_code_id, r.promo_kind, r.promo_value::text
           FROM events.registrations r LEFT JOIN events.ticket_types t ON t.id = r.ticket_type_id WHERE r.id = $1 FOR UPDATE OF r`,
        [registrationId],
      );
      const row = rows[0];
      if (!row || row.status !== 'awaiting_email' || !row.held_intake || !row.email || !row.confirm_hash || !row.confirm_expires_at || row.confirm_expires_at.getTime() <= now.getTime()) throw invalid();
      if (!timingSafeEqual(Buffer.from(row.confirm_hash), Buffer.from(this.confirmHash(row.id, secret)))) throw invalid();
      const state = stateOf(event, await seatsUsed(client, event), now);
      if (state === 'cancelled' || state === 'closed') throw new ApiError(409, state === 'cancelled' ? 'event_cancelled' : 'event_registration_closed');
      const seat = placeFor(event, row.attend_mode, await seatsUsed(client, event));
      // M14-02: a paid ticket's place is held while the person pays. CW6: the promo code's use limit
      // again; MF1: a ticket that costs nothing after the code is confirmed at once.
      const kept = row.ticket_kind === 'paid' && seat === 'confirmed' && (await keepPromo(client, row.id, row.promo_code_id));
      const free = kept && freeAfterPromo({ price: row.price!, currency: row.currency! }, { kind: row.promo_kind, value: row.promo_value });
      const place: 'confirmed' | 'waitlisted' | 'pending_payment' | 'full' = seat === 'confirmed' && row.ticket_kind === 'paid' && !free ? 'pending_payment' : seat;
      const held = row.held_intake;
      const emailConsents = row.consents.filter((consent) => consent.purpose === 'email');
      const result = await this.intake.intake(client, tenantId, {
        ...held,
        person: { ...held.person, email: row.email },
        consents: emailConsents,
        consentPending: false,
        identity: 'confirmed_email',
        ledgerSource: 'form_double_opt_in',
        proof: `${held.proof} Confirmed by the link emailed to this address.`.slice(0, 600),
        event: { type: 'event_registered', summary: { event: event.name.slice(0, 120), eventId: event.id, brandId: event.brand_id, status: place, mode: row.attend_mode } },
        ip: proof.ip ?? held.ip,
        userAgent: proof.userAgent ?? held.userAgent,
        occurredAt: now,
      });
      if (result.status === 'held_unverified' || result.status === 'not_visible') throw invalid();
      if (result.status === 'created' && result.leadCreated) await client.query('UPDATE pipeline.records SET auto_reply_due_at = NULL WHERE id = $1 AND auto_reply IS NULL', [result.leadId]);
      if (result.status === 'held_erased' || place === 'full') {
        await client.query(`UPDATE events.registrations SET status = 'cancelled', cancelled_at = $2, cancelled_by = 'event', held_intake = NULL, confirm_hash = NULL, updated_at = $2 WHERE id = $1`, [row.id, now]);
        await this.audit.record(client, { action: 'update', actor: SYSTEM, record: { type: 'event_registration', id: row.id, label: event.name }, after: { status: 'cancelled', reason: result.status === 'held_erased' ? 'held_erased' : 'event_full' } });
        if (place === 'full') throw new ApiError(409, 'event_full');
        return { status: 'check_email' as const, language: row.language };
      }
      await client.query(
        `UPDATE events.registrations SET status = $2, contact_id = $3, lead_id = $4, held_intake = NULL, confirm_hash = NULL, waitlisted_at = CASE WHEN $2 = 'waitlisted' THEN $5::timestamptz END,
            confirmed_at = CASE WHEN $2 = 'confirmed' THEN $5::timestamptz END, hold_expires_at = CASE WHEN $2 = 'pending_payment' THEN $6::timestamptz END, updated_at = $5 WHERE id = $1`,
        [row.id, place, result.contactId, result.leadId, now, new Date(now.getTime() + CHECKOUT_HOLD_MINUTES * 60_000)],
      );
      await this.audit.record(client, { action: 'update', actor: SYSTEM, record: { type: 'event_registration', id: row.id, label: event.name }, before: { status: 'awaiting_email' }, after: { status: place, confirmedBy: 'email', outcome: result.status, leadId: result.leadId } });
      return { status: place, language: row.language };
    });
    if (outcome.status === 'confirmed' || outcome.status === 'waitlisted') await this.mail.send(tenantId, registrationId, outcome.status, now);
    let checkoutUrl: string | null = null;
    if (outcome.status === 'pending_payment') checkoutUrl = await this.payments.startCheckout(tenantId, registrationId, now).then((made) => made.checkoutUrl, () => null);
    return { status: outcome.status, token: outcome.status === 'check_email' ? null : this.tokenOf(tenantId, registrationId), language: outcome.language, checkoutUrl };
  }

  private tokenOf(tenantId: string, registrationId: string): string {
    return manageToken(this.config.authSecret, tenantId, registrationId);
  }

  private async registrationOf(client: pg.PoolClient, registrationId: string): Promise<MailRegistration & { checked_in_at: Date | null; cancelled_by: string | null; ends: Date; event_status: string; public_key: string; languages: ContactLanguage[] }> {
    const { rows } = await client.query<MailRegistration & { checked_in_at: Date | null; cancelled_by: string | null; ends: Date; event_status: string; public_key: string; languages: ContactLanguage[] }>(
      `SELECT ${MAIL_COLUMNS}, r.checked_in_at, r.cancelled_by, e.ends_at AS ends, e.status AS event_status, e.public_key, e.languages
         FROM events.registrations r JOIN events.events e ON e.id = r.event_id JOIN tenant.brands b ON b.id = r.brand_id WHERE r.id = $1`,
      [registrationId],
    );
    if (!rows[0] || rows[0].status === 'awaiting_email') throw new ApiError(404, 'event_ticket_invalid');
    return rows[0];
  }

  private readToken(token: string): { tenantId: string; registrationId: string } {
    const read = readManageToken(this.config.authSecret, token);
    if (!read) throw new ApiError(404, 'event_ticket_invalid');
    return read;
  }

  /** GET /v1/public/event-tickets/:token?lang= */
  async ticket(token: string, lang: unknown, now = new Date()) {
    const { tenantId, registrationId } = this.readToken(token);
    return this.database.inTenant(tenantId, async (client) => {
      const row = await this.registrationOf(client, registrationId);
      const language = (row.languages as unknown[]).includes(lang) ? (lang as ContactLanguage) : (CONTACT_LANGUAGES as readonly string[]).includes(row.language) ? row.language : row.default_language;
      const title = textOf(row.title, language, row.default_language);
      const confirmed = row.status === 'confirmed' && row.event_status === 'published';
      const code = ticketCode(this.config.authSecret, tenantId, row.id, row.ticket_version);
      const payment = await this.paymentOf(client, row.id, language, row.default_language);
      const location = row.attend_mode === 'online' ? null : [row.venue_name, row.venue_address].filter(Boolean).join(', ') || null;
      const links = calendarLinks({ summary: title, description: row.brand_name, location, start: row.starts_at, end: row.ends_at });
      return {
        language,
        languages: row.languages,
        direction: language === 'ar' ? 'rtl' : 'ltr',
        brand: row.brand_name,
        title,
        type: row.event_type,
        when: eventTimeText(row.starts_at, row.ends_at, row.time_zone, language),
        startsAt: row.starts_at.toISOString(),
        endsAt: row.ends_at.toISOString(),
        timeZone: row.time_zone,
        venueName: row.event_type === 'online' ? null : row.venue_name,
        venueAddress: row.event_type === 'online' ? null : row.venue_address,
        eventCancelled: row.event_status === 'cancelled',
        status: row.status,
        mode: row.attend_mode,
        firstName: row.display_name.split(' ')[0] ?? '',
        // The QR and the code: confirmed in-person places only. No personal data in it (WD-191).
        qr: confirmed && row.attend_mode === 'in_person' ? { svg: qrSvg(qrPayload(code), 'QR'), code: codeGroups(code) } : null,
        joinUrl: confirmed && row.attend_mode === 'online' ? row.join_url : null,
        checkedInAt: row.checked_in_at?.toISOString() ?? null,
        calendar: confirmed ? { google: links.google, outlook: links.outlook, ics: `/api/v1/public/event-tickets/${token}/calendar.ics` } : null,
        // WD-197: a paid ticket is not cancelled here (the team refunds it); a held seat can be let go.
        canCancel: (row.status === 'confirmed' || row.status === 'waitlisted' || row.status === 'pending_payment') && !payment.paid && row.event_status === 'published' && now.getTime() < row.starts_at.getTime() && !row.checked_in_at,
        ticket: payment.ticket,
        holdExpiresAt: row.status === 'pending_payment' ? payment.holdExpiresAt : null,
        canPay: row.status === 'pending_payment' && row.event_status === 'published' && !!payment.holdExpiresAt && new Date(payment.holdExpiresAt).getTime() > now.getTime(),
        order: payment.order,
        receiptUrl: payment.paid ? `/api/v1/public/event-tickets/${token}/receipt.pdf` : null,
        eventUrl: `/e/${row.public_key}`,
      };
    });
  }

  /** M14-02: the ticket, the latest order and whether it was paid (for the registrant's page). */
  private async paymentOf(client: pg.PoolClient, registrationId: string, language: ContactLanguage, fallback: ContactLanguage) {
    const { rows } = await client.query<{ name: Record<string, string> | null; kind: string | null; hold_expires_at: Date | null; status: string | null; total: string | null; currency: string | null; refunded: string | null; paid_at: Date | null }>(
      `SELECT t.name, t.kind, r.hold_expires_at, o.status, o.total::text, o.currency, o.refunded::text, o.paid_at
         FROM events.registrations r LEFT JOIN events.ticket_types t ON t.id = r.ticket_type_id
         LEFT JOIN LATERAL (SELECT * FROM events.orders WHERE registration_id = r.id ORDER BY created_at DESC LIMIT 1) o ON true WHERE r.id = $1`,
      [registrationId],
    );
    const row = rows[0];
    const paid = !!row?.paid_at;
    return {
      paid,
      holdExpiresAt: row?.hold_expires_at?.toISOString() ?? null,
      ticket: row?.name ? { name: textOf(row.name, language, fallback), kind: row.kind } : null,
      order: row?.status && row.currency ? { status: row.status, total: normalised(row.total!, row.currency), refunded: normalised(row.refunded!, row.currency), currency: row.currency } : null,
    };
  }

  /** POST /v1/public/event-tickets/:token/pay: to the checkout of a seat held for payment. */
  async pay(token: string, now = new Date()): Promise<{ checkoutUrl: string }> {
    const { tenantId, registrationId } = this.readToken(token);
    return this.payments.startCheckout(tenantId, registrationId, now);
  }

  /** GET /v1/public/event-tickets/:token/receipt.pdf */
  async receipt(token: string): Promise<{ pdf: Uint8Array; number: string }> {
    const { tenantId, registrationId } = this.readToken(token);
    return this.payments.receiptPdf(tenantId, registrationId);
  }

  /** GET /v1/public/event-tickets/:token/calendar.ics */
  async ics(token: string): Promise<string> {
    const { tenantId, registrationId } = this.readToken(token);
    return this.database.inTenant(tenantId, async (client) => {
      const row = await this.registrationOf(client, registrationId);
      const from = (await client.query<{ domain: string }>(`SELECT domain FROM email.sending_domains WHERE brand_id = $1 ORDER BY (status = 'verified') DESC, domain LIMIT 1`, [row.brand_id])).rows[0]?.domain;
      const cancelled = row.status === 'cancelled' || row.event_status === 'cancelled';
      return this.mail.invite(row, cancelled ? 'CANCEL' : 'PUBLISH', from ? `events@${from}` : null);
    });
  }

  /** POST /v1/public/event-tickets/:token/cancel: before the event starts; the waitlist moves up. */
  async cancel(token: string, now = new Date()) {
    const { tenantId, registrationId } = this.readToken(token);
    const mails = await this.database.inTenant(tenantId, async (client) => {
      const eventId = (await client.query<{ event_id: string }>(`SELECT event_id FROM events.registrations WHERE id = $1`, [registrationId])).rows[0]?.event_id;
      if (!eventId) throw new ApiError(404, 'event_ticket_invalid');
      const event = await this.load(client, eventId, true);
      const { rows } = await client.query<{ id: string; status: string; contact_id: string | null; checked_in_at: Date | null; paid: boolean }>(
        `SELECT id, status, contact_id, checked_in_at, EXISTS (SELECT 1 FROM events.orders o WHERE o.registration_id = r.id AND o.paid_at IS NOT NULL) AS paid FROM events.registrations r WHERE id = $1 FOR UPDATE`,
        [registrationId],
      );
      const row = rows[0]!;
      if (!(row.status === 'confirmed' || row.status === 'waitlisted' || row.status === 'pending_payment') || event.status !== 'published' || now.getTime() >= event.starts_at.getTime() || row.checked_in_at) throw new ApiError(409, 'event_cannot_cancel');
      // WD-197: a paid ticket is refunded by the team (who decide how much), not cancelled here.
      if (row.paid) throw new ApiError(409, 'event_paid_use_refund');
      await client.query(`UPDATE events.registrations SET status = 'cancelled', cancelled_at = $2, cancelled_by = 'registrant', hold_expires_at = NULL, updated_at = $2 WHERE id = $1`, [row.id, now]);
      await client.query(`UPDATE events.orders SET status = 'expired', updated_at = $2 WHERE registration_id = $1 AND status = 'pending'`, [row.id, now]);
      await this.audit.record(client, { action: 'cancel', actor: SYSTEM, record: { type: 'event_registration', id: row.id, label: event.name }, before: { status: row.status }, after: { status: 'cancelled', by: 'registrant' } });
      if (row.contact_id && row.status !== 'pending_payment') await this.contactEvents.record(client, { contactId: row.contact_id, type: 'event_cancelled', occurredAt: now, source: 'event', summary: { event: event.name.slice(0, 120), eventId: event.id, brandId: event.brand_id, by: 'registrant' } });
      const promoted = await promoteWaitlist(client, { audit: this.audit, events: this.contactEvents }, event, now);
      return [...(row.status === 'pending_payment' ? [] : [{ registrationId: row.id, kind: 'cancelled' as const }]), ...promoted];
    });
    for (const mail of mails) await this.mail.send(tenantId, mail.registrationId, mail.kind, now);
    return { cancelled: true };
  }

  /** M14-03: a walk-in is registered by staff through the same insert (exposed for CheckInService). */
  insertWalkIn(client: pg.PoolClient, event: EventRow, values: Parameters<EventsPublicService['insertRegistration']>[2]): Promise<void> {
    return this.insertRegistration(client, event, values);
  }

  /** The stage a public page shows (for the web's own wording). */
  static readonly STATES: RegistrationState[] = ['draft', 'cancelled', 'not_open_yet', 'closed', 'open', 'waitlist', 'full'];
}
