// M14-01: events on the Events screen. events:view reads (registrants' names and emails only with
// contacts:view); events:edit makes, changes, publishes and cancels events and cancels a
// registration; events:manage chooses each event's check-in staff. Agency: their brands only
// (another brand's event is "not found", like another company's).
// A change to the time, place or join link of a published event raises its SEQUENCE and sends every
// confirmed registrant the updated invite; more capacity moves people up from the waitlist;
// cancelling the event cancels every registration and sends the calendar cancellation.
import { randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { AuditService } from '../audit/audit.service.js';
import { ContactEventsService } from '../contacts/contact-events.service.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { can, type CompanyContext, mayUseBrand } from '../identity/session-context.js';
import { EventMailService, type EventMailKind } from './event-mail.service.js';
import { type EventInput, publishProblems, readEventInput, shortName, wallClock } from './event-rules.js';
import { attendanceCounts, EVENT_COLUMNS, EVENT_FROM, type EventRow, loadEvent, promoteWaitlist, stateOf } from './event-store.js';

type Mail = { registrationId: string; kind: EventMailKind };

const REGISTRATION_STATUSES = ['awaiting_email', 'confirmed', 'waitlisted', 'cancelled'];

@Injectable()
export class EventsService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ContactEventsService) private readonly contactEvents: ContactEventsService,
    @Inject(EventMailService) private readonly mail: EventMailService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** May this person check guests in at this event (staff of the event, or events:manage)? */
  static mayCheckIn(company: CompanyContext, event: { brand_id: string }, staff: string[]): boolean {
    return can(company, 'events:checkin') && mayUseBrand(company, event.brand_id) && (can(company, 'events:manage') || staff.includes(company.userId));
  }

  /** The event, if this person may see it (else "not found"). */
  async visible(client: pg.PoolClient, company: CompanyContext, id: string, lock = false): Promise<EventRow> {
    if (!isUuid(id)) throw ApiError.notFound();
    const event = await loadEvent(client, id, lock);
    if (!event || !mayUseBrand(company, event.brand_id)) throw ApiError.notFound();
    return event;
  }

  private async sendAll(tenantId: string, mails: Mail[]): Promise<void> {
    for (const mail of mails) await this.mail.send(tenantId, mail.registrationId, mail.kind);
  }

  publicUrl(event: Pick<EventRow, 'public_key'>): string {
    return `${this.config.webOrigin}/e/${event.public_key}`;
  }

  private view(company: CompanyContext, event: EventRow, counts: Awaited<ReturnType<typeof attendanceCounts>>, now: Date) {
    const state = stateOf(event, counts.seatsUsed, now);
    return {
      id: event.id,
      name: event.name,
      type: event.type,
      status: event.status,
      state,
      brand: { id: event.brand_id, name: event.brand_name },
      campaign: event.campaign_id ? { id: event.campaign_id, name: event.campaign_name ?? '' } : null,
      languages: event.languages,
      defaultLanguage: event.default_language,
      title: event.title,
      description: event.description,
      startsAt: event.starts_at.toISOString(),
      endsAt: event.ends_at.toISOString(),
      startsLocal: wallClock(event.starts_at, event.time_zone),
      endsLocal: wallClock(event.ends_at, event.time_zone),
      timeZone: event.time_zone,
      companyTimeZone: event.company_time_zone,
      venueName: event.venue_name,
      venueAddress: event.venue_address,
      // The join link is for the team and confirmed registrants only (never on the public page).
      joinUrl: can(company, 'events:edit') ? event.join_url : event.join_url ? 'hidden' : null,
      capacity: event.capacity,
      waitlist: event.waitlist,
      registrationOpensLocal: event.registration_opens_at ? wallClock(event.registration_opens_at, event.time_zone) : null,
      registrationClosesLocal: event.registration_closes_at ? wallClock(event.registration_closes_at, event.time_zone) : null,
      consents: event.consents,
      askPhone: event.ask_phone,
      askCompany: event.ask_company,
      publicUrl: event.status === 'draft' ? null : this.publicUrl(event),
      publicKey: event.public_key,
      counts,
      sample: event.sample,
      createdByName: event.created_by_name,
      updatedAt: event.updated_at.toISOString(),
    };
  }

  /** GET /v1/events: the person's brands' events (newest first), with counts and the KPIs. */
  async list(company: CompanyContext, now = new Date()) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const params: unknown[] = [];
      const where = company.brandIds === null ? '' : `WHERE e.brand_id = ANY($${params.push(company.brandIds)}::uuid[])`;
      const { rows } = await client.query<EventRow>(`SELECT ${EVENT_COLUMNS} FROM ${EVENT_FROM} ${where} ORDER BY e.starts_at DESC LIMIT 500`, params);
      const items = [];
      for (const event of rows) items.push(this.view(company, event, await attendanceCounts(client, event), now));
      const upcoming = items.filter((item) => item.status === 'published' && Date.parse(item.startsAt) > now.getTime() && Date.parse(item.startsAt) <= now.getTime() + 30 * 86_400_000);
      const last = items.filter((item) => item.status === 'published' && Date.parse(item.startsAt) <= now.getTime()).sort((a, b) => b.startsAt.localeCompare(a.startsAt))[0];
      const lastInPerson = last ? (last.type === 'online' ? null : last.counts.inPerson) : null;
      return {
        items,
        kpis: {
          upcoming: upcoming.length,
          registrations: items.filter((item) => item.status === 'published' && Date.parse(item.endsAt) > now.getTime()).reduce((sum, item) => sum + item.counts.confirmed + item.counts.waitlisted, 0),
          waitlisted: items.filter((item) => item.status === 'published' && Date.parse(item.endsAt) > now.getTime()).reduce((sum, item) => sum + item.counts.waitlisted, 0),
          lastCheckInRate: last && lastInPerson ? { event: last.name, rate: Math.round((last.counts.inPersonCheckedIn / lastInPerson) * 100) } : null,
        },
        canCreate: can(company, 'events:edit'),
      };
    });
  }

  /** GET /v1/events/options: the brands, campaigns and time zone the event form offers. */
  async options(company: CompanyContext) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const brands = await client.query<{ id: string; name: string; default_language: string }>(`SELECT id, name, default_language FROM tenant.brands WHERE status = 'active' ORDER BY name`);
      const campaigns = await client.query<{ id: string; name: string; brand_id: string | null }>(`SELECT id, name, brand_id FROM campaigns.campaigns WHERE status NOT IN ('archived', 'cancelled') ORDER BY name LIMIT 500`);
      const company_ = (await client.query<{ time_zone: string; country: string }>(`SELECT time_zone, country FROM tenant.companies WHERE id = $1`, [company.tenantId])).rows[0]!;
      return {
        brands: brands.rows.filter((brand) => mayUseBrand(company, brand.id)).map((brand) => ({ id: brand.id, name: brand.name, defaultLanguage: brand.default_language })),
        campaigns: campaigns.rows.filter((campaign) => campaign.brand_id === null || mayUseBrand(company, campaign.brand_id)).map((campaign) => ({ id: campaign.id, name: campaign.name, brandId: campaign.brand_id })),
        timeZone: company_.time_zone,
        country: company_.country,
      };
    });
  }

  private async checkLinks(client: pg.PoolClient, company: CompanyContext, input: EventInput) {
    const brand = await client.query(`SELECT 1 FROM tenant.brands WHERE id = $1 AND status = 'active'`, [input.brandId]);
    if (!brand.rowCount || !mayUseBrand(company, input.brandId)) throw ApiError.invalidFields([{ field: 'brandId', code: 'invalid_choice' }]);
    if (input.campaignId) {
      const campaign = await client.query<{ brand_id: string | null }>(`SELECT brand_id FROM campaigns.campaigns WHERE id = $1`, [input.campaignId]);
      const row = campaign.rows[0];
      if (!row || (row.brand_id !== null && row.brand_id !== input.brandId)) throw ApiError.invalidFields([{ field: 'campaignId', code: 'event_campaign_unknown' }]);
    }
  }

  private async companyZone(client: pg.PoolClient, tenantId: string): Promise<string> {
    return (await client.query<{ time_zone: string }>(`SELECT time_zone FROM tenant.companies WHERE id = $1`, [tenantId])).rows[0]!.time_zone;
  }

  /** POST /v1/events: a new draft. */
  async create(company: CompanyContext, body: unknown, now = new Date()) {
    const id = await this.database.inTenant(company.tenantId, async (client) => {
      const { input, problems } = readEventInput(body, await this.companyZone(client, company.tenantId));
      if (problems.length) throw ApiError.invalidFields(problems);
      await this.checkLinks(client, company, input);
      const key = `ev_${randomBytes(15).toString('base64url')}`;
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO events.events (brand_id, campaign_id, public_key, name, type, languages, default_language, title, description, starts_at, ends_at, time_zone, venue_name, venue_address, join_url,
            capacity, waitlist, registration_opens_at, registration_closes_at, consents, ask_phone, ask_company, created_by, created_by_name, updated_by, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $23, $25, $25) RETURNING id`,
        [
          input.brandId,
          input.campaignId,
          key,
          input.name,
          input.type,
          input.languages,
          input.defaultLanguage,
          JSON.stringify(input.title),
          JSON.stringify(input.description),
          input.startsAt,
          input.endsAt,
          input.timeZone,
          input.venueName,
          input.venueAddress,
          input.joinUrl,
          input.capacity,
          input.waitlist,
          input.registrationOpensAt,
          input.registrationClosesAt,
          input.consents,
          input.askPhone,
          input.askCompany,
          company.userId,
          company.userName,
          now,
        ],
      );
      const eventId = rows[0]!.id;
      await this.audit.record(client, { action: 'create', record: { type: 'event', id: eventId, label: input.name }, after: this.auditValues(input) });
      return eventId;
    });
    return this.get(company, id, now);
  }

  private auditValues(input: EventInput) {
    return {
      brandId: input.brandId,
      campaignId: input.campaignId,
      name: input.name,
      type: input.type,
      startsAt: input.startsAt.toISOString(),
      endsAt: input.endsAt.toISOString(),
      timeZone: input.timeZone,
      venue: [input.venueName, input.venueAddress].filter(Boolean).join(', ') || null,
      joinLink: input.joinUrl ? 'set' : 'none',
      capacity: input.capacity,
      waitlist: input.waitlist,
      registrationOpensAt: input.registrationOpensAt?.toISOString() ?? null,
      registrationClosesAt: input.registrationClosesAt?.toISOString() ?? null,
      consents: input.consents.join(', '),
      languages: input.languages.join(', '),
    };
  }

  private inputOf(event: EventRow): EventInput {
    return {
      brandId: event.brand_id,
      campaignId: event.campaign_id,
      name: event.name,
      type: event.type,
      languages: event.languages,
      defaultLanguage: event.default_language,
      title: event.title,
      description: event.description,
      startsAt: event.starts_at,
      endsAt: event.ends_at,
      timeZone: event.time_zone,
      venueName: event.venue_name,
      venueAddress: event.venue_address,
      joinUrl: event.join_url,
      capacity: event.capacity,
      waitlist: event.waitlist,
      registrationOpensAt: event.registration_opens_at,
      registrationClosesAt: event.registration_closes_at,
      consents: event.consents,
      askPhone: event.ask_phone,
      askCompany: event.ask_company,
    };
  }

  /** GET /v1/events/:id */
  async get(company: CompanyContext, id: string, now = new Date()) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const event = await this.visible(client, company, id);
      const counts = await attendanceCounts(client, event);
      const staff = await client.query<{ user_id: string; name: string }>(`SELECT s.user_id, u.name FROM events.staff s JOIN identity.users u ON u.id = s.user_id WHERE s.event_id = $1 ORDER BY u.name`, [event.id]);
      const staffIds = staff.rows.map((row) => row.user_id);
      let staffOptions: { id: string; name: string; role: string }[] = [];
      if (can(company, 'events:manage')) {
        const members = await client.query<{ id: string; name: string; role: string }>(
          `SELECT u.id, u.name, m.role FROM identity.memberships m JOIN identity.users u ON u.id = m.user_id
            WHERE m.tenant_id = $1 AND m.role IN ('owner', 'marketing_manager', 'marketer', 'agency')
              AND (m.role <> 'agency' OR EXISTS (SELECT 1 FROM identity.membership_brands mb WHERE mb.user_id = m.user_id AND mb.tenant_id = m.tenant_id AND mb.brand_id = $2))
            ORDER BY u.name`,
          [company.tenantId, event.brand_id],
        );
        staffOptions = members.rows;
      }
      return {
        ...this.view(company, event, counts, now),
        staff: staff.rows.map((row) => ({ id: row.user_id, name: row.name })),
        staffOptions,
        can: {
          edit: can(company, 'events:edit') && event.status !== 'cancelled',
          publish: can(company, 'events:edit') && event.status === 'draft',
          cancel: can(company, 'events:edit') && event.status !== 'cancelled',
          manageStaff: can(company, 'events:manage'),
          checkIn: EventsService.mayCheckIn(company, event, staffIds) && event.status === 'published',
          seeRegistrants: can(company, 'contacts:view'),
          overbook: can(company, 'events:manage'),
        },
      };
    });
  }

  /** PUT /v1/events/:id: the whole event again (a cancelled one cannot change). */
  async update(company: CompanyContext, id: string, body: unknown, now = new Date()) {
    const mails = await this.database.inTenant(company.tenantId, async (client) => {
      const event = await this.visible(client, company, id, true);
      if (event.status === 'cancelled') throw new ApiError(409, 'event_not_editable');
      const { input, problems } = readEventInput(body, event.company_time_zone);
      if (problems.length) throw ApiError.invalidFields(problems);
      if (event.status === 'published') {
        const more = publishProblems(input);
        if (more.length) throw ApiError.invalidFields(more);
        // Registrants keep their mode: a published event's type does not change.
        if (input.type !== event.type) throw ApiError.invalidFields([{ field: 'type', code: 'event_type_locked' }]);
      }
      await this.checkLinks(client, company, input);
      const before = this.inputOf(event);
      const moved =
        before.startsAt.getTime() !== input.startsAt.getTime() ||
        before.endsAt.getTime() !== input.endsAt.getTime() ||
        before.venueName !== input.venueName ||
        before.venueAddress !== input.venueAddress ||
        before.joinUrl !== input.joinUrl;
      const sequence = event.status === 'published' && moved ? event.sequence + 1 : event.sequence;
      await client.query(
        `UPDATE events.events SET brand_id = $2, campaign_id = $3, name = $4, type = $5, languages = $6, default_language = $7, title = $8, description = $9, starts_at = $10, ends_at = $11, time_zone = $12,
            venue_name = $13, venue_address = $14, join_url = $15, capacity = $16, waitlist = $17, registration_opens_at = $18, registration_closes_at = $19, consents = $20, ask_phone = $21, ask_company = $22,
            sequence = $23, updated_by = $24, updated_at = $25 WHERE id = $1`,
        [
          event.id,
          event.status === 'draft' ? input.brandId : event.brand_id,
          input.campaignId,
          input.name,
          input.type,
          input.languages,
          input.defaultLanguage,
          JSON.stringify(input.title),
          JSON.stringify(input.description),
          input.startsAt,
          input.endsAt,
          input.timeZone,
          input.venueName,
          input.venueAddress,
          input.joinUrl,
          input.capacity,
          input.waitlist,
          input.registrationOpensAt,
          input.registrationClosesAt,
          input.consents,
          input.askPhone,
          input.askCompany,
          sequence,
          company.userId,
          now,
        ],
      );
      await this.audit.record(client, { action: 'update', record: { type: 'event', id: event.id, label: input.name }, before: this.auditValues(before), after: { ...this.auditValues(input), ...(sequence !== event.sequence ? { invitesSentAgain: true } : {}) } });
      const out: Mail[] = [];
      if (sequence !== event.sequence) {
        const confirmed = await client.query<{ id: string }>(`SELECT id FROM events.registrations WHERE event_id = $1 AND status = 'confirmed' AND email IS NOT NULL`, [event.id]);
        out.push(...confirmed.rows.map((row) => ({ registrationId: row.id, kind: 'updated' as const })));
      }
      // More places (or no limit any more): people move up from the waitlist.
      const fresh = (await loadEvent(client, event.id))!;
      const promoted = await promoteWaitlist(client, { audit: this.audit, events: this.contactEvents }, fresh, now);
      out.push(...promoted.map((registrationId) => ({ registrationId, kind: 'promoted' as const })));
      return out;
    });
    await this.sendAll(company.tenantId, mails);
    return this.get(company, id, now);
  }

  /** POST /v1/events/:id/publish: the page goes live (needs a title, a venue and / or a join link). */
  async publish(company: CompanyContext, id: string, now = new Date()) {
    await this.database.inTenant(company.tenantId, async (client) => {
      const event = await this.visible(client, company, id, true);
      if (event.status !== 'draft') throw new ApiError(409, 'event_not_draft');
      const problems = publishProblems(this.inputOf(event));
      if (problems.length) throw ApiError.invalidFields(problems);
      await client.query(`UPDATE events.events SET status = 'published', published_at = $2, updated_by = $3, updated_at = $2 WHERE id = $1`, [event.id, now, company.userId]);
      await this.audit.record(client, { action: 'update', record: { type: 'event', id: event.id, label: event.name }, before: { status: 'draft' }, after: { status: 'published' } });
    });
    return this.get(company, id, now);
  }

  /** POST /v1/events/:id/cancel: every registration is cancelled and gets the calendar cancellation. */
  async cancel(company: CompanyContext, id: string, now = new Date()) {
    const mails = await this.database.inTenant(company.tenantId, async (client) => {
      const event = await this.visible(client, company, id, true);
      if (event.status === 'cancelled') throw new ApiError(409, 'event_not_editable');
      await client.query(`UPDATE events.events SET status = 'cancelled', cancelled_at = $2, sequence = sequence + 1, updated_by = $3, updated_at = $2 WHERE id = $1`, [event.id, now, company.userId]);
      const open = await client.query<{ id: string; status: string; email: string | null }>(`SELECT id, status, email FROM events.registrations WHERE event_id = $1 AND status <> 'cancelled' FOR UPDATE`, [event.id]);
      await client.query(`UPDATE events.registrations SET status = 'cancelled', cancelled_at = $2, cancelled_by = 'event', updated_at = $2 WHERE event_id = $1 AND status <> 'cancelled'`, [event.id, now]);
      await this.audit.record(client, { action: 'cancel', record: { type: 'event', id: event.id, label: event.name }, before: { status: event.status }, after: { status: 'cancelled', registrationsCancelled: open.rowCount ?? 0 } });
      return event.status === 'published' ? open.rows.filter((row) => row.email && row.status !== 'awaiting_email').map((row) => ({ registrationId: row.id, kind: 'event_cancelled' as const })) : [];
    });
    await this.sendAll(company.tenantId, mails);
    return this.get(company, id, now);
  }

  /** GET /v1/events/:id/registrations?status=&q= (contacts:view: names and emails are personal data). */
  async registrations(company: CompanyContext, id: string, query: Record<string, unknown>) {
    if (!can(company, 'contacts:view')) throw ApiError.forbidden();
    return this.database.inTenant(company.tenantId, async (client) => {
      const event = await this.visible(client, company, id);
      const params: unknown[] = [event.id];
      const where = ['r.event_id = $1'];
      if (typeof query.status === 'string' && REGISTRATION_STATUSES.includes(query.status)) where.push(`r.status = $${params.push(query.status)}`);
      if (query.checkedIn === 'yes') where.push('r.checked_in_at IS NOT NULL');
      if (typeof query.q === 'string' && query.q.trim()) where.push(`(r.display_name ILIKE $${params.push(`%${query.q.trim().slice(0, 100).replace(/[%_\\]/g, '\\$&')}%`)} OR r.email ILIKE $${params.length})`);
      const { rows } = await client.query<{
        id: string;
        seq: string;
        status: string;
        attend_mode: string;
        source: string;
        language: string;
        display_name: string;
        email: string | null;
        contact_id: string | null;
        created_at: Date;
        waitlisted_at: Date | null;
        promoted_at: Date | null;
        cancelled_at: Date | null;
        cancelled_by: string | null;
        checked_in_at: Date | null;
        checked_in_by_name: string | null;
        checked_in_device: string | null;
        overbooked: boolean;
        consents: { purpose: string }[];
        last_email: { kind: string; status: string; reasons: { code: string; message?: string }[]; at: string } | null;
      }>(
        `SELECT r.id, r.seq, r.status, r.attend_mode, r.source, r.language, r.display_name, r.email, r.contact_id, r.created_at, r.waitlisted_at, r.promoted_at, r.cancelled_at, r.cancelled_by,
                r.checked_in_at, r.checked_in_by_name, r.checked_in_device, r.overbooked, r.consents,
                (SELECT jsonb_build_object('kind', m.kind, 'status', m.status, 'reasons', m.reasons, 'at', m.created_at) FROM events.messages m WHERE m.registration_id = r.id ORDER BY m.created_at DESC LIMIT 1) AS last_email
           FROM events.registrations r WHERE ${where.join(' AND ')}
          ORDER BY CASE r.status WHEN 'confirmed' THEN 0 WHEN 'waitlisted' THEN 1 WHEN 'awaiting_email' THEN 2 ELSE 3 END, coalesce(r.waitlisted_at, r.created_at), r.seq LIMIT 2000`,
        params,
      );
      return {
        items: rows.map((row) => ({
          id: row.id,
          number: Number(row.seq),
          status: row.status,
          mode: row.attend_mode,
          source: row.source,
          language: row.language,
          name: row.display_name,
          email: row.email,
          contactId: row.contact_id,
          registeredAt: row.created_at.toISOString(),
          waitlistedAt: row.waitlisted_at?.toISOString() ?? null,
          promotedAt: row.promoted_at?.toISOString() ?? null,
          cancelledAt: row.cancelled_at?.toISOString() ?? null,
          cancelledBy: row.cancelled_by,
          checkedInAt: row.checked_in_at?.toISOString() ?? null,
          checkedInBy: row.checked_in_by_name,
          checkedInDevice: row.checked_in_device,
          overbooked: row.overbooked,
          consents: row.consents.map((consent) => consent.purpose),
          lastEmail: row.last_email,
        })),
        canCancel: can(company, 'events:edit') && event.status !== 'cancelled',
      };
    });
  }

  /** POST /v1/events/:id/registrations/:rid/cancel: the team cancels a place (the waitlist moves up). */
  async cancelRegistration(company: CompanyContext, id: string, registrationId: string, now = new Date()) {
    if (!isUuid(registrationId)) throw ApiError.notFound();
    const mails = await this.database.inTenant(company.tenantId, async (client) => {
      const event = await this.visible(client, company, id, true);
      const { rows } = await client.query<{ id: string; status: string; email: string | null; contact_id: string | null }>(
        `SELECT id, status, email, contact_id FROM events.registrations WHERE id = $1 AND event_id = $2 FOR UPDATE`,
        [registrationId, event.id],
      );
      const row = rows[0];
      if (!row) throw ApiError.notFound();
      if (row.status === 'cancelled') throw new ApiError(409, 'event_registration_cancelled');
      await client.query(`UPDATE events.registrations SET status = 'cancelled', cancelled_at = $2, cancelled_by = 'staff', updated_at = $2 WHERE id = $1`, [row.id, now]);
      await this.audit.record(client, { action: 'cancel', record: { type: 'event_registration', id: row.id, label: event.name }, before: { status: row.status }, after: { status: 'cancelled', by: 'staff' } });
      if (row.contact_id) await this.contactEvents.record(client, { contactId: row.contact_id, type: 'event_cancelled', occurredAt: now, source: 'event', summary: { event: event.name.slice(0, 120), eventId: event.id, brandId: event.brand_id, by: 'staff' } });
      const out: Mail[] = row.email && row.status !== 'awaiting_email' && event.status === 'published' ? [{ registrationId: row.id, kind: 'cancelled' }] : [];
      const promoted = await promoteWaitlist(client, { audit: this.audit, events: this.contactEvents }, event, now);
      return [...out, ...promoted.map((rid) => ({ registrationId: rid, kind: 'promoted' as const }))];
    });
    await this.sendAll(company.tenantId, mails);
    return { cancelled: true };
  }

  /** GET /v1/events/:id/attendance: live counts (polled by the event screen and the check-in app). */
  async attendance(company: CompanyContext, id: string) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const event = await this.visible(client, company, id);
      const counts = await attendanceCounts(client, event);
      // The latest check-ins: a short name (first name, last initial) only with contacts:view or as staff.
      const staff = (await client.query<{ user_id: string }>(`SELECT user_id FROM events.staff WHERE event_id = $1`, [event.id])).rows.map((row) => row.user_id);
      const showNames = can(company, 'contacts:view') || EventsService.mayCheckIn(company, event, staff);
      const recent = await client.query<{ display_name: string; checked_in_at: Date; source: string; checked_in_device: string | null }>(
        `SELECT display_name, checked_in_at, source, checked_in_device FROM events.registrations WHERE event_id = $1 AND checked_in_at IS NOT NULL ORDER BY checked_in_at DESC LIMIT 10`,
        [event.id],
      );
      // Check-ins per 15 minutes over the event (for the arrivals bar).
      const buckets = await client.query<{ at: Date; n: number }>(
        `SELECT date_bin('15 minutes', checked_in_at, $2::timestamptz) AS at, count(*)::int AS n FROM events.registrations WHERE event_id = $1 AND checked_in_at IS NOT NULL GROUP BY 1 ORDER BY 1`,
        [event.id, event.starts_at],
      );
      return {
        eventId: event.id,
        counts,
        recent: recent.rows.map((row) => ({ name: showNames ? shortName(row.display_name) : null, at: row.checked_in_at.toISOString(), walkIn: row.source === 'walk_in', device: row.checked_in_device })),
        arrivals: buckets.rows.map((row) => ({ at: row.at.toISOString(), count: row.n })),
        at: new Date().toISOString(),
      };
    });
  }

  /** PUT /v1/events/:id/staff { userIds }: who may check guests in at this event (events:manage). */
  async setStaff(company: CompanyContext, id: string, body: unknown) {
    const input = objectWithOnly(body ?? {}, ['userIds']);
    const ids = Array.isArray(input.userIds) ? [...new Set(input.userIds)] : null;
    if (!ids || ids.length > 100 || ids.some((value) => !isUuid(value))) throw ApiError.invalidFields([{ field: 'userIds', code: 'field_invalid' }]);
    await this.database.inTenant(company.tenantId, async (client) => {
      const event = await this.visible(client, company, id, true);
      const allowed = await client.query<{ id: string }>(
        `SELECT u.id FROM identity.memberships m JOIN identity.users u ON u.id = m.user_id
          WHERE m.tenant_id = $1 AND u.id = ANY($2::uuid[]) AND m.role IN ('owner', 'marketing_manager', 'marketer', 'agency')
            AND (m.role <> 'agency' OR EXISTS (SELECT 1 FROM identity.membership_brands mb WHERE mb.user_id = m.user_id AND mb.tenant_id = m.tenant_id AND mb.brand_id = $3))`,
        [company.tenantId, ids, event.brand_id],
      );
      if (allowed.rowCount !== ids.length) throw ApiError.invalidFields([{ field: 'userIds', code: 'event_staff_invalid' }]);
      const before = (await client.query<{ user_id: string }>(`SELECT user_id FROM events.staff WHERE event_id = $1 ORDER BY user_id`, [event.id])).rows.map((row) => row.user_id);
      await client.query(`DELETE FROM events.staff WHERE event_id = $1`, [event.id]);
      for (const userId of ids) await client.query(`INSERT INTO events.staff (event_id, user_id, added_by) VALUES ($1, $2, $3)`, [event.id, userId, company.userId]);
      await this.audit.record(client, { action: 'update', record: { type: 'event_staff', id: event.id, label: event.name }, before: { staff: before.join(', ') }, after: { staff: [...(ids as string[])].sort().join(', ') } });
    });
    return this.get(company, id);
  }
}
