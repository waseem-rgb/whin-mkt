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
import { attendanceCounts, EVENT_COLUMNS, EVENT_FROM, type EventRow, formOf, promoteWaitlist, seatsUsed, stateOf } from './event-store.js';

const NO_COMPANY = '00000000-0000-0000-0000-000000000000';
const EVENT_KEY = /^ev_[A-Za-z0-9_-]{16,40}$/;
/** How long the WD-89 confirmation link works. */
export const EVENT_CONFIRM_DAYS = 7;

type Proof = { ip: string | null; userAgent: string | null };
type Outcome = { status: 'confirmed' | 'waitlisted' | 'check_email'; token: string | null };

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
  ) {}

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
      return {
        key,
        ...this.details(event, language),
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
    const input = objectWithOnly(body, ['token', 'nonce', 'captcha', HONEYPOT, 'language', 'answers', 'consents', 'tracking']);
    const found = await this.find(key);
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
      const place = placeFor(event, mode!, await seatsUsed(client, event));
      if (place === 'full') throw new ApiError(409, 'event_full');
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
        event: { type: 'event_registered', summary: { event: event.name.slice(0, 120), eventId: event.id, brandId: event.brand_id, status: place, mode: mode! } },
        occurredAt: now,
      };
      const result = await this.intake.intake(client, event.tenant_id, intakeInput);
      if (result.status === 'held_erased' || result.status === 'not_visible') {
        await this.audit.record(client, { action: 'refuse', actor: SYSTEM, record: { type: 'event', id: event.id, label: event.name }, after: { reason: result.status } });
        return { status: 'check_email' as const, token: null, mails: [], system: null };
      }
      const held = result.status === 'held_unverified';
      const status = held ? 'awaiting_email' : place;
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
      });
      await this.audit.record(client, {
        action: 'create',
        actor: SYSTEM,
        record: { type: 'event_registration', id: registrationId, label: event.name },
        after: { eventId: event.id, status, mode: mode!, outcome: result.status, contactCreated: 'contactCreated' in result && result.contactCreated, leadId: result.leadId, consents: ticked.join(', '), consentsNotRecorded: consents.filter((consent) => consent.purpose !== 'email').map((consent) => consent.purpose).join(', '), ...tracking.utm },
      });
      if (held) {
        const token = `${uuidToB64(event.tenant_id)}.${uuidToB64(registrationId)}.${secret}`;
        const url = `${this.config.webOrigin}/e/confirm/${token}?lang=${language}`;
        return { status: 'check_email' as const, token: null, mails: [], system: buildEmail('event_confirm', email, language, { brand: event.brand_name, event: textOf(event.title, language, event.default_language) || event.name }, url) };
      }
      return { status: place as 'confirmed' | 'waitlisted', token: manageToken(this.config.authSecret, event.tenant_id, registrationId), mails: [registrationId], system: null };
    });
    if (outcome.system) await this.mailer.send(outcome.system).catch((error: Error) => this.logger.warn(`Event confirmation email failed: ${error.message.split('\n')[0]}`));
    for (const registrationId of outcome.mails) {
      const kind = outcome.status === 'check_email' ? 'reminder_link' : outcome.status;
      await this.mail.send(found.tenantId, registrationId, kind, now);
    }
    return { status: outcome.status, token: outcome.token };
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
    },
  ): Promise<void> {
    await client.query(
      `INSERT INTO events.registrations (id, event_id, brand_id, contact_id, lead_id, status, attend_mode, source, language, display_name, email, consents, utm, ticket_hash, confirm_hash, confirm_expires_at, held_intake,
          waitlisted_at, confirmed_at, ip, user_agent, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $22)`,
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
      const { rows } = await client.query<{ id: string; status: string; attend_mode: AttendMode; language: ContactLanguage; email: string | null; consents: IntakeConsent[]; held_intake: Omit<IntakeInput, 'occurredAt'> | null; confirm_hash: string | null; confirm_expires_at: Date | null }>(
        `SELECT id, status, attend_mode, language, email, consents, held_intake, confirm_hash, confirm_expires_at FROM events.registrations WHERE id = $1 FOR UPDATE`,
        [registrationId],
      );
      const row = rows[0];
      if (!row || row.status !== 'awaiting_email' || !row.held_intake || !row.email || !row.confirm_hash || !row.confirm_expires_at || row.confirm_expires_at.getTime() <= now.getTime()) throw invalid();
      if (!timingSafeEqual(Buffer.from(row.confirm_hash), Buffer.from(this.confirmHash(row.id, secret)))) throw invalid();
      const state = stateOf(event, await seatsUsed(client, event), now);
      if (state === 'cancelled' || state === 'closed') throw new ApiError(409, state === 'cancelled' ? 'event_cancelled' : 'event_registration_closed');
      const place = placeFor(event, row.attend_mode, await seatsUsed(client, event));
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
      if (result.status === 'held_erased' || place === 'full') {
        await client.query(`UPDATE events.registrations SET status = 'cancelled', cancelled_at = $2, cancelled_by = 'event', held_intake = NULL, confirm_hash = NULL, updated_at = $2 WHERE id = $1`, [row.id, now]);
        await this.audit.record(client, { action: 'update', actor: SYSTEM, record: { type: 'event_registration', id: row.id, label: event.name }, after: { status: 'cancelled', reason: result.status === 'held_erased' ? 'held_erased' : 'event_full' } });
        if (place === 'full') throw new ApiError(409, 'event_full');
        return { status: 'check_email' as const, language: row.language };
      }
      await client.query(
        `UPDATE events.registrations SET status = $2, contact_id = $3, lead_id = $4, held_intake = NULL, confirm_hash = NULL, waitlisted_at = CASE WHEN $2 = 'waitlisted' THEN $5::timestamptz END,
            confirmed_at = CASE WHEN $2 = 'confirmed' THEN $5::timestamptz END, updated_at = $5 WHERE id = $1`,
        [row.id, place, result.contactId, result.leadId, now],
      );
      await this.audit.record(client, { action: 'update', actor: SYSTEM, record: { type: 'event_registration', id: row.id, label: event.name }, before: { status: 'awaiting_email' }, after: { status: place, confirmedBy: 'email', outcome: result.status, leadId: result.leadId } });
      return { status: place as 'confirmed' | 'waitlisted', language: row.language };
    });
    if (outcome.status !== 'check_email') await this.mail.send(tenantId, registrationId, outcome.status, now);
    return { status: outcome.status, token: outcome.status === 'check_email' ? null : this.tokenOf(tenantId, registrationId), language: outcome.language };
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
        canCancel: (row.status === 'confirmed' || row.status === 'waitlisted') && row.event_status === 'published' && now.getTime() < row.starts_at.getTime() && !row.checked_in_at,
        eventUrl: `/e/${row.public_key}`,
      };
    });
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
      const { rows } = await client.query<{ id: string; status: string; contact_id: string | null; checked_in_at: Date | null }>(`SELECT id, status, contact_id, checked_in_at FROM events.registrations WHERE id = $1 FOR UPDATE`, [registrationId]);
      const row = rows[0]!;
      if (!(row.status === 'confirmed' || row.status === 'waitlisted') || event.status !== 'published' || now.getTime() >= event.starts_at.getTime() || row.checked_in_at) throw new ApiError(409, 'event_cannot_cancel');
      await client.query(`UPDATE events.registrations SET status = 'cancelled', cancelled_at = $2, cancelled_by = 'registrant', updated_at = $2 WHERE id = $1`, [row.id, now]);
      await this.audit.record(client, { action: 'cancel', actor: SYSTEM, record: { type: 'event_registration', id: row.id, label: event.name }, before: { status: row.status }, after: { status: 'cancelled', by: 'registrant' } });
      if (row.contact_id) await this.contactEvents.record(client, { contactId: row.contact_id, type: 'event_cancelled', occurredAt: now, source: 'event', summary: { event: event.name.slice(0, 120), eventId: event.id, brandId: event.brand_id, by: 'registrant' } });
      const promoted = await promoteWaitlist(client, { audit: this.audit, events: this.contactEvents }, event, now);
      return [{ registrationId: row.id, kind: 'cancelled' as const }, ...promoted.map((id) => ({ registrationId: id, kind: 'promoted' as const }))];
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
