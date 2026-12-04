// M14-03: QR check-in for event staff (the check-in app, /checkin/<event>). Who: events:checkin and
// the event's brand, and on the event's staff list (events:manage: every event).
//   GET  /v1/events/:id/checkin/roster   what a device keeps for working offline (WD-192): per
//                                        ticket only the SHA-256 of its code, a short name (first
//                                        name, last initial), the mode and whether already checked
//                                        in; no email, phone or full name. Downloading it is audited.
//   POST /v1/events/:id/checkin/sync     scans (one now, or many queued while offline): each has its
//                                        own id, so a scan sent twice counts once and gets the same
//                                        answer. The first scan of a ticket to reach us checks the
//                                        guest in; any later one (another device) is "already
//                                        checked in", with when and on which device (WD-193).
//   POST /v1/events/:id/walk-ins         a guest without registration: the quick form (name, email
//                                        or phone, consent boxes), checked in at once; while there
//                                        are places, or above capacity by a manager (events:manage).
import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { AuditService } from '../audit/audit.service.js';
import { ContactEventsService } from '../contacts/contact-events.service.js';
import { isUuid, normaliseEmail, objectWithOnly, toE164 } from '../contacts/contact-input.js';
import { NoticesService } from '../contacts/notices.service.js';
import { CountryPacksService } from '../country-packs/country-packs.service.js';
import { can, type CompanyContext } from '../identity/session-context.js';
import { consentWording } from '../leads/form-consent.js';
import { type IntakeConsent, LeadIntakeService } from '../leads/lead-intake.service.js';
import { displayNameOf, modeFor, shortName, takesSeat, walkInAllowed } from './event-rules.js';
import { attendanceCounts, type EventRow, seatsUsed } from './event-store.js';
import { EventsPublicService } from './events-public.service.js';
import { EventsService } from './events.service.js';
import { FollowUpsService } from './followups.service.js';

export const MAX_SYNC_OPS = 500;
const HASH = /^[0-9a-f]{64}$/;
const DEVICE = /^[A-Za-z0-9 _.-]{1,60}$/;

export type ScanOutcome = 'checked_in' | 'already' | 'unknown' | 'not_confirmed';

@Injectable()
export class CheckInService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ContactEventsService) private readonly contactEvents: ContactEventsService,
    @Inject(EventsService) private readonly eventsService: EventsService,
    @Inject(EventsPublicService) private readonly publicService: EventsPublicService,
    @Inject(LeadIntakeService) private readonly intake: LeadIntakeService,
    @Inject(CountryPacksService) private readonly packs: CountryPacksService,
    @Inject(NoticesService) private readonly notices: NoticesService,
    @Inject(FollowUpsService) private readonly followUps: FollowUpsService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** The event, if this person may check guests in there (else not found / forbidden). */
  private async staffEvent(client: pg.PoolClient, company: CompanyContext, id: string, lock = false): Promise<EventRow> {
    const event = await this.eventsService.visible(client, company, id, lock);
    const staff = (await client.query<{ user_id: string }>(`SELECT user_id FROM events.staff WHERE event_id = $1`, [event.id])).rows.map((row) => row.user_id);
    if (!EventsService.mayCheckIn(company, event, staff)) throw new ApiError(403, 'event_not_staff');
    return event;
  }

  /** GET /v1/events/:id/checkin/roster */
  async roster(company: CompanyContext, id: string, language: 'en' | 'ar' | 'hi' = 'en') {
    return this.database.inTenant(company.tenantId, async (client) => {
      const event = await this.staffEvent(client, company, id);
      const { rows } = await client.query<{ ticket_hash: string; display_name: string; attend_mode: string; status: string; checked_in_at: Date | null }>(
        `SELECT ticket_hash, display_name, attend_mode, status, checked_in_at FROM events.registrations
          WHERE event_id = $1 AND status IN ('confirmed', 'waitlisted') AND ($2 = 'online' OR attend_mode = 'in_person') ORDER BY seq`,
        [event.id, event.type],
      );
      await this.audit.record(client, { action: 'export', record: { type: 'event', id: event.id, label: event.name }, after: { what: 'check-in roster', tickets: rows.length } });
      return {
        event: {
          id: event.id,
          name: event.name,
          title: event.title[event.default_language] ?? event.name,
          type: event.type,
          status: event.status,
          startsAt: event.starts_at.toISOString(),
          endsAt: event.ends_at.toISOString(),
          timeZone: event.time_zone,
          brand: event.brand_name,
          consents: event.consents,
          // The walk-in form shows the very words the ledger records (country pack, staff's language).
          consentTexts: Object.fromEntries(event.consents.map((purpose) => [purpose, consentWording(this.packs.get(event.company_country), purpose, language, event.brand_name)])),
        },
        tickets: rows.map((row) => ({ h: row.ticket_hash, n: shortName(row.display_name), m: row.attend_mode, s: row.status === 'confirmed' ? 'c' : 'w', at: row.checked_in_at?.toISOString() ?? null })),
        counts: await attendanceCounts(client, event),
        can: { walkIn: event.status === 'published', overbook: can(company, 'events:manage') },
        at: new Date().toISOString(),
      };
    });
  }

  /** POST /v1/events/:id/checkin/sync { device, ops: [{ id, hash, at }] } */
  async sync(company: CompanyContext, id: string, body: unknown, now = new Date()) {
    const input = objectWithOnly(body ?? {}, ['device', 'ops']);
    const device = typeof input.device === 'string' && DEVICE.test(input.device) ? input.device : null;
    if (!device) throw ApiError.invalidFields([{ field: 'device', code: 'field_invalid' }]);
    if (!Array.isArray(input.ops) || input.ops.length === 0) throw ApiError.invalidFields([{ field: 'ops', code: 'field_required' }]);
    if (input.ops.length > MAX_SYNC_OPS) throw new ApiError(400, 'event_sync_too_large');
    const ops = input.ops.map((raw, index) => {
      const op = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
      if (!isUuid(op.id) || typeof op.hash !== 'string' || !HASH.test(op.hash)) throw ApiError.invalidFields([{ field: `ops.${index}`, code: 'field_invalid' }]);
      const at = typeof op.at === 'string' ? new Date(op.at) : now;
      // The device's clock: never later than now, never more than two days back.
      const scannedAt = Number.isNaN(at.getTime()) || at.getTime() > now.getTime() || at.getTime() < now.getTime() - 2 * 86_400_000 ? now : at;
      return { id: (op.id as string).toLowerCase(), hash: op.hash, scannedAt };
    });
    return this.database.inTenant(company.tenantId, async (client) => {
      const event = await this.staffEvent(client, company, id, true);
      if (event.status !== 'published') throw new ApiError(409, 'event_not_published');
      const results: { id: string; outcome: ScanOutcome; name: string | null; at: string | null; device: string | null; mode: string | null }[] = [];
      for (const op of ops) {
        const seen = await client.query<{ outcome: ScanOutcome; registration_id: string | null }>(`SELECT outcome, registration_id FROM events.checkin_ops WHERE event_id = $1 AND op_id = $2`, [event.id, op.id]);
        const registration = await client.query<{ id: string; status: string; display_name: string; contact_id: string | null; attend_mode: string; checked_in_at: Date | null; checked_in_device: string | null }>(
          `SELECT id, status, display_name, contact_id, attend_mode, checked_in_at, checked_in_device FROM events.registrations WHERE event_id = $1 AND ticket_hash = $2 FOR UPDATE`,
          [event.id, op.hash],
        );
        const row = registration.rows[0];
        // Sent again (the answer was lost): the same answer.
        if (seen.rows[0]) {
          results.push({ id: op.id, outcome: seen.rows[0].outcome, name: row ? shortName(row.display_name) : null, at: row?.checked_in_at?.toISOString() ?? null, device: row?.checked_in_device ?? null, mode: row?.attend_mode ?? null });
          continue;
        }
        let outcome: ScanOutcome;
        if (!row || row.status === 'cancelled') outcome = 'unknown';
        else if (row.status !== 'confirmed') outcome = 'not_confirmed';
        else if (row.checked_in_at) outcome = 'already';
        else {
          outcome = 'checked_in';
          const at = op.scannedAt;
          await client.query(`UPDATE events.registrations SET checked_in_at = $2, checked_in_by = $3, checked_in_by_name = $4, checked_in_device = $5, no_show_at = NULL, updated_at = $6 WHERE id = $1`, [row.id, at, company.userId, company.userName, device, now]);
          row.checked_in_at = at;
          row.checked_in_device = device;
          await this.audit.record(client, { action: 'update', record: { type: 'event_registration', id: row.id, label: event.name }, after: { checkedInAt: at.toISOString(), device, offline: at.getTime() < now.getTime() - 60_000 } });
          if (row.contact_id) await this.contactEvents.record(client, { contactId: row.contact_id, type: 'event_checked_in', occurredAt: at, source: 'event', summary: { event: event.name.slice(0, 120), eventId: event.id, brandId: event.brand_id } });
          // CW2 (WD-203): a scan that reaches us after the follow-up ran is a correction (no longer a no-show; came, once).
          if (event.followups_done_at) await this.followUps.recordCorrection(client, event, row, true, now);
        }
        await client.query(`INSERT INTO events.checkin_ops (event_id, op_id, registration_id, outcome, device, scanned_at, user_id) VALUES ($1, $2, $3, $4, $5, $6, $7)`, [event.id, op.id, row?.id ?? null, outcome, device, op.scannedAt, company.userId]);
        results.push({ id: op.id, outcome, name: row && outcome !== 'unknown' ? shortName(row.display_name) : null, at: row?.checked_in_at?.toISOString() ?? null, device: row?.checked_in_device ?? null, mode: row?.attend_mode ?? null });
      }
      return { results, counts: await attendanceCounts(client, event), at: now.toISOString() };
    });
  }

  /** POST /v1/events/:id/walk-ins { firstName, lastName?, email?, phone?, consents?, mode?, overbook? } */
  async walkIn(company: CompanyContext, id: string, body: unknown, language: 'en' | 'ar' | 'hi', now = new Date()) {
    const input = objectWithOnly(body ?? {}, ['firstName', 'lastName', 'email', 'phone', 'consents', 'mode', 'overbook']);
    return this.database.inTenant(company.tenantId, async (client) => {
      const event = await this.staffEvent(client, company, id, true);
      if (event.status !== 'published') throw new ApiError(409, 'event_not_published');
      const problems: FieldProblem[] = [];
      const text = (value: unknown, max: number) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
      const firstName = text(input.firstName, 100);
      const lastName = text(input.lastName, 100) || null;
      if (!firstName) problems.push({ field: 'firstName', code: 'field_required' });
      const rawEmail = text(input.email, 254);
      const email = rawEmail ? normaliseEmail(rawEmail) : null;
      if (rawEmail && !email) problems.push({ field: 'email', code: 'invalid_email' });
      const rawPhone = text(input.phone, 40);
      const phone = rawPhone ? toE164(rawPhone, event.company_country) : null;
      if (rawPhone && !phone) problems.push({ field: 'phone', code: 'phone_invalid' });
      if (!rawEmail && !rawPhone) problems.push({ field: 'email', code: 'event_walk_in_contact_required' });
      const ticked = Array.isArray(input.consents) ? [...new Set(input.consents)] : [];
      if (input.consents !== undefined && (!Array.isArray(input.consents) || ticked.some((purpose) => !(event.consents as unknown[]).includes(purpose)))) problems.push({ field: 'consents', code: 'invalid_choice' });
      if (ticked.some((purpose) => purpose !== 'email') && !phone) problems.push({ field: 'consents', code: 'form_consent_needs_phone' });
      if (ticked.includes('email') && !email) problems.push({ field: 'consents', code: 'invalid_choice' });
      const mode = modeFor(event.type, input.mode ?? 'in_person');
      if (!mode) problems.push({ field: 'mode', code: 'invalid_choice' });
      if (problems.length) throw ApiError.invalidFields(problems);
      if (email) {
        const existing = await client.query(`SELECT 1 FROM events.registrations WHERE event_id = $1 AND email = $2 AND status <> 'cancelled'`, [event.id, email]);
        if (existing.rowCount) throw new ApiError(409, 'event_walk_in_registered');
      }
      const used = await seatsUsed(client, event);
      const allowed = takesSeat(event.type, mode!) ? walkInAllowed(event.capacity, used, input.overbook === true, can(company, 'events:manage')) : 'ok';
      if (allowed === 'full') throw new ApiError(409, 'event_walk_in_full');
      if (allowed === 'not_allowed') throw new ApiError(403, 'event_overbook_not_allowed');
      const pack = this.packs.get(event.company_country);
      const notice = await this.notices.currentNotice(event.tenant_id, language, client);
      const consents: IntakeConsent[] = (ticked as string[]).map((purpose) => ({ purpose: purpose as IntakeConsent['purpose'], wording: consentWording(pack, purpose, language, event.brand_name), noticeVersionId: notice?.id ?? null }));
      const person = { firstName, lastName, name: null, email, phone, whatsapp: null, companyName: null, city: null, language };
      const result = await this.intake.intake(client, event.tenant_id, {
        brandId: event.brand_id,
        source: 'event',
        title: event.name.slice(0, 200),
        person,
        utm: {},
        consents,
        consentPending: false,
        proof: `Walk-in at the event "${event.name}" (${event.id}), entered by ${company.userName}`.slice(0, 500),
        ledgerSource: 'manual',
        identity: 'trusted',
        visibleBrandIds: company.brandIds,
        campaignId: event.campaign_id,
        ip: null,
        userAgent: null,
        event: { type: 'event_checked_in', summary: { event: event.name.slice(0, 120), eventId: event.id, brandId: event.brand_id, walkIn: true } },
        occurredAt: now,
      });
      if (result.status === 'held_erased') throw new ApiError(409, 'event_walk_in_erased');
      if (result.status !== 'created' && result.status !== 'updated' && result.status !== 'repeat') throw new ApiError(409, 'contact_not_visible');
      const registrationId = randomUUID();
      await this.publicService.insertWalkIn(client, event, {
        id: registrationId,
        status: 'confirmed',
        mode: mode!,
        source: 'walk_in',
        language,
        name: displayNameOf(person),
        email,
        consents,
        utm: {},
        result,
        held: null,
        confirmHash: null,
        confirmExpiresAt: null,
        proof: { ip: null, userAgent: null },
        now,
      });
      await client.query(`UPDATE events.registrations SET checked_in_at = $2, checked_in_by = $3, checked_in_by_name = $4, checked_in_device = 'walk-in', overbooked = $5 WHERE id = $1`, [registrationId, now, company.userId, company.userName, allowed === 'overbooked']);
      await this.audit.record(client, {
        action: 'create',
        record: { type: 'event_registration', id: registrationId, label: event.name },
        after: { eventId: event.id, source: 'walk_in', status: 'confirmed', checkedIn: true, overbooked: allowed === 'overbooked', contactCreated: result.contactCreated, leadId: result.leadId, consents: ticked.join(', ') },
      });
      return { id: registrationId, name: shortName(displayNameOf(person)), overbooked: allowed === 'overbooked', counts: await attendanceCounts(client, event) };
    });
  }
}
