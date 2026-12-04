// M14-04: event follow-ups.
//  - The event's follow-up settings: the recording link (online and hybrid events), the survey link,
//    and whether the built-in thank-you / missed-you emails go (events:edit).
//  - After the event ends (an hour after its end, inside the country pack's promotional window in
//    the event's own time zone: WD-199), every confirmed registration that was never checked in or
//    marked as attended is marked a no-show. Who came gets "attended" on their timeline, who did not
//    "no-show": these start journeys (the event triggers) and change lead scores (the scoring
//    rules' "came to an event" / "did not come" points). "Follow up now" does the same at once.
//  - The thank-you (attended) and missed-you (no-show) emails in the registrant's language: only the
//    recording link → transactional (about what they registered for); a survey link, or nothing but
//    thanks → marketing: email consent, the unsubscribe link and the Compliance guard (WD-198).
//  - The team marks online attendance by hand (from the webinar tool's list) and corrects marks.
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { AuditService, SYSTEM } from '../audit/audit.service.js';
import { ContactEventsService } from '../contacts/contact-events.service.js';
import { isUuid, objectWithOnly, type ContactLanguage } from '../contacts/contact-input.js';
import { CountryPacksService } from '../country-packs/country-packs.service.js';
import { isOpen, minutesOf } from '../country-packs/local-time.js';
import type { CompanyContext } from '../identity/session-context.js';
import { ScoringService } from '../leads/scoring.service.js';
import { EventMailService, type MailExtra } from './event-mail.service.js';
import { readJoinUrl } from './event-rules.js';
import { type EventRow, loadEvent } from './event-store.js';

/** Follow-ups start this long after the event's end (time for late check-ins to reach us). */
export const FOLLOW_UP_AFTER_MS = 3_600_000;

const LINK_WORDS: Record<ContactLanguage, { recording: string; survey: string; surveyText: string }> = {
  en: { recording: 'Watch the recording', survey: 'Tell us what you thought', surveyText: 'It takes two minutes and helps us plan the next one.' },
  ar: { recording: 'شاهد التسجيل', survey: 'أخبرنا برأيك', surveyText: 'يستغرق دقيقتين ويساعدنا في التخطيط للفعالية القادمة.' },
  hi: { recording: 'रिकॉर्डिंग देखें', survey: 'हमें अपनी राय बताएँ', surveyText: 'इसमें दो मिनट लगते हैं और इससे हमें अगला इवेंट बेहतर बनाने में मदद मिलती है।' },
};

const escape = (value: string) => value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

/** The links block of a follow-up email and whether it is marketing (WD-198). */
export function followUpContent(event: { type: string; recording_url: string | null; survey_url: string | null }, language: ContactLanguage): MailExtra {
  const words = LINK_WORDS[language];
  const recording = event.type !== 'in_person' ? event.recording_url : null;
  const button = (href: string, label: string) => `<p style="margin:12px 0"><a href="${escape(href)}" style="display:inline-block;background:#0b2545;color:#ffffff;text-decoration:none;padding:10px 18px;border-radius:999px;font-weight:bold">${escape(label)}</a></p>`;
  const html = [recording ? button(recording, words.recording) : '', event.survey_url ? `${button(event.survey_url, words.survey)}<p style="color:#5b6472">${escape(words.surveyText)}</p>` : ''].join('');
  const text = [recording ? `${words.recording}: ${recording}` : '', event.survey_url ? `${words.survey}: ${event.survey_url}\n${words.surveyText}` : ''].filter(Boolean).join('\n');
  return { block: html ? { html, text } : undefined, marketing: !recording || Boolean(event.survey_url) };
}

@Injectable()
export class FollowUpsService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ContactEventsService) private readonly contactEvents: ContactEventsService,
    @Inject(EventMailService) private readonly mail: EventMailService,
    @Inject(CountryPacksService) private readonly packs: CountryPacksService,
    @Inject(ScoringService) private readonly scoring: ScoringService,
  ) {}

  /** PUT /v1/events/:id/follow-up { recordingUrl, surveyUrl, followUpEmails } (events:edit). */
  async saveSettings(company: CompanyContext, client: pg.PoolClient, event: EventRow, body: unknown, now: Date): Promise<void> {
    if (event.status === 'cancelled') throw new ApiError(409, 'event_not_editable');
    const input = objectWithOnly(body ?? {}, ['recordingUrl', 'surveyUrl', 'followUpEmails']);
    const link = (value: unknown, field: string) => {
      if (value === undefined || value === null || value === '') return null;
      const url = readJoinUrl(value);
      if (!url) throw ApiError.invalidFields([{ field, code: 'event_link_invalid' }]);
      return url;
    };
    const recordingUrl = link(input.recordingUrl, 'recordingUrl');
    if (recordingUrl && event.type === 'in_person') throw ApiError.invalidFields([{ field: 'recordingUrl', code: 'event_recording_online_only' }]);
    const surveyUrl = link(input.surveyUrl, 'surveyUrl');
    const followUpEmails = input.followUpEmails === undefined ? event.follow_up_emails : input.followUpEmails === true;
    await client.query(`UPDATE events.events SET recording_url = $2, survey_url = $3, follow_up_emails = $4, updated_by = $5, updated_at = $6 WHERE id = $1`, [event.id, recordingUrl, surveyUrl, followUpEmails, company.userId, now]);
    await this.audit.record(client, {
      action: 'update',
      record: { type: 'event', id: event.id, label: event.name },
      before: { recordingLink: event.recording_url ? 'set' : 'none', surveyLink: event.survey_url ? 'set' : 'none', followUpEmails: event.follow_up_emails },
      after: { recordingLink: recordingUrl ? 'set' : 'none', surveyLink: surveyUrl ? 'set' : 'none', followUpEmails },
    });
  }

  /**
   * POST /v1/events/:id/registrations/:rid/attendance { attended } (events:edit): the team marks an
   * online (or forgotten) guest as having come, or takes a mark back. A QR check-in stays.
   */
  async markAttendance(company: CompanyContext, client: pg.PoolClient, event: EventRow, registrationId: string, body: unknown, now: Date): Promise<void> {
    if (!isUuid(registrationId)) throw ApiError.notFound();
    const attended = objectWithOnly(body ?? {}, ['attended']).attended;
    if (typeof attended !== 'boolean') throw ApiError.invalidFields([{ field: 'attended', code: 'field_required' }]);
    if (event.status !== 'published' || now.getTime() < event.starts_at.getTime()) throw new ApiError(409, 'event_attendance_not_yet');
    const reg = (await client.query<{ id: string; status: string; contact_id: string | null; checked_in_at: Date | null; checked_in_device: string | null; no_show_at: Date | null; attend_mode: string }>(
      `SELECT id, status, contact_id, checked_in_at, checked_in_device, no_show_at, attend_mode FROM events.registrations WHERE id = $1 AND event_id = $2 FOR UPDATE`,
      [registrationId, event.id],
    )).rows[0];
    if (!reg) throw ApiError.notFound();
    if (reg.status !== 'confirmed') throw new ApiError(409, 'event_attendance_not_confirmed');
    const ended = event.followups_done_at !== null;
    if (attended) {
      if (reg.checked_in_at) return;
      await client.query(`UPDATE events.registrations SET checked_in_at = $2, checked_in_by = $3, checked_in_by_name = $4, checked_in_device = 'marked', attended_marked_by = $4, no_show_at = NULL, updated_at = $2 WHERE id = $1`, [reg.id, now, company.userId, company.userName]);
    } else {
      if (!reg.checked_in_at) return;
      if (reg.checked_in_device !== 'marked') throw new ApiError(409, 'event_attendance_scanned');
      await client.query(`UPDATE events.registrations SET checked_in_at = NULL, checked_in_by = NULL, checked_in_by_name = NULL, checked_in_device = NULL, attended_marked_by = NULL, no_show_at = CASE WHEN $3 THEN $2::timestamptz END, updated_at = $2 WHERE id = $1`, [reg.id, now, ended]);
    }
    await this.audit.record(client, { action: 'update', record: { type: 'event_registration', id: reg.id, label: event.name }, before: { attended: !attended }, after: { attended, by: 'team' } });
    if (ended) await this.recordCorrection(client, event, reg, attended, now);
  }

  /**
   * CW2 / CW3 (WD-203): once the follow-ups ran, the first correction of a registration's attendance
   * (a mark by the team, or a late offline scan) counts at once: came / did not come on the timeline
   * (journeys) and the score. Later changes of the same registration still change the mark, but are
   * not recorded again (no repeated journey starts, no score swings).
   */
  async recordCorrection(client: pg.PoolClient, event: Pick<EventRow, 'id' | 'name' | 'brand_id' | 'tenant_id'>, reg: { id: string; contact_id: string | null; attend_mode: string }, attended: boolean, now: Date): Promise<boolean> {
    const first = await client.query(`UPDATE events.registrations SET attendance_corrected_at = $2 WHERE id = $1 AND attendance_corrected_at IS NULL`, [reg.id, now]);
    if (!first.rowCount || !reg.contact_id) return false;
    await this.contactEvents.record(client, { contactId: reg.contact_id, type: attended ? 'event_attended' : 'event_no_show', occurredAt: now, source: 'event', summary: { event: event.name.slice(0, 120), eventId: event.id, brandId: event.brand_id, mode: reg.attend_mode, correction: true } });
    await this.scoring.scoreContact(client, event.tenant_id, reg.contact_id, now, 'activity');
    return true;
  }

  /** Whether the automatic follow-up may run now: an hour after the end, inside the promotional window. */
  dueNow(event: Pick<EventRow, 'ends_at' | 'time_zone' | 'company_country'>, now: Date): boolean {
    if (now.getTime() < event.ends_at.getTime() + FOLLOW_UP_AFTER_MS) return false;
    return this.windowOpen(event, now);
  }

  /** Inside the country pack's promotional window in the event's time zone (WD-199). */
  windowOpen(event: Pick<EventRow, 'time_zone' | 'company_country'>, now: Date): boolean {
    const window = this.packs.get(event.company_country).quietHours?.promotional;
    if (!window) return true;
    return isOpen(now, event.time_zone, minutesOf(window.start), minutesOf(window.end));
  }

  /**
   * The follow-up of one ended event: no-shows marked, attended / no-show on each timeline (journeys,
   * scores), then the emails. Once per event. `manual`: "Follow up now" (events:edit), any time after the end.
   */
  async process(tenantId: string, eventId: string, now: Date, by: { id: string; name: string } | null): Promise<{ attended: number; noShows: number; emails: number; queued: number }> {
    const work = await this.database.inTenant(tenantId, async (client) => {
      const event = await loadEvent(client, eventId, true);
      if (!event) throw ApiError.notFound();
      if (event.status !== 'published' || event.followups_done_at) throw new ApiError(409, 'event_followup_done');
      if (now.getTime() < event.ends_at.getTime()) throw new ApiError(409, 'event_not_ended');
      const regs = (await client.query<{ id: string; contact_id: string | null; checked_in_at: Date | null; attend_mode: string; email: string | null }>(
        `SELECT id, contact_id, checked_in_at, attend_mode, email FROM events.registrations WHERE event_id = $1 AND status = 'confirmed' ORDER BY seq FOR UPDATE`,
        [event.id],
      )).rows;
      const attended = regs.filter((reg) => reg.checked_in_at);
      const missed = regs.filter((reg) => !reg.checked_in_at);
      if (missed.length) await client.query(`UPDATE events.registrations SET no_show_at = $2, updated_at = $2 WHERE id = ANY($1::uuid[])`, [missed.map((reg) => reg.id), now]);
      for (const reg of regs) {
        if (!reg.contact_id) continue;
        await this.contactEvents.record(client, { contactId: reg.contact_id, type: reg.checked_in_at ? 'event_attended' : 'event_no_show', occurredAt: now, source: 'event', summary: { event: event.name.slice(0, 120), eventId: event.id, brandId: event.brand_id, mode: reg.attend_mode } });
        await this.scoring.scoreContact(client, tenantId, reg.contact_id, now, 'activity');
      }
      await client.query(`UPDATE events.events SET followups_done_at = $2 WHERE id = $1`, [event.id, now]);
      await this.audit.record(client, {
        action: 'update',
        ...(by ? {} : { actor: SYSTEM }),
        record: { type: 'event', id: event.id, label: event.name },
        after: { followUp: by ? 'started_by_hand' : 'after_event', attended: attended.length, noShows: missed.length, emails: event.follow_up_emails },
      });
      if (!event.follow_up_emails) return { event, mails: [] as { id: string; kind: 'thank_you' | 'missed_you' }[], attended: attended.length, noShows: missed.length, queued: 0 };
      const mails = [...attended.filter((reg) => reg.email).map((reg) => ({ id: reg.id, kind: 'thank_you' as const })), ...missed.filter((reg) => reg.email).map((reg) => ({ id: reg.id, kind: 'missed_you' as const }))];
      // CW4 (WD-199): marketing follow-ups ("Follow up now" outside the promotional window) wait
      // for the window; the worker sends them then.
      if (followUpContent(event, event.default_language).marketing && !this.windowOpen(event, now)) {
        for (const mail of mails) await client.query(`UPDATE events.registrations SET mail_due = $2 WHERE id = $1`, [mail.id, mail.kind]);
        return { event, mails: [], attended: attended.length, noShows: missed.length, queued: mails.length };
      }
      return { event, mails, attended: attended.length, noShows: missed.length, queued: 0 };
    });
    const emails = await this.sendAll(tenantId, work.event, work.mails, now);
    return { attended: work.attended, noShows: work.noShows, emails, queued: work.queued };
  }

  private async sendAll(tenantId: string, event: EventRow, mails: { id: string; kind: 'thank_you' | 'missed_you' }[], now: Date): Promise<number> {
    let emails = 0;
    for (const mail of mails) {
      const language = await this.database.inTenant(tenantId, async (client) => (await client.query<{ language: ContactLanguage }>(`SELECT language FROM events.registrations WHERE id = $1`, [mail.id])).rows[0]?.language ?? 'en');
      const sent = await this.mail.send(tenantId, mail.id, mail.kind, now, followUpContent(event, language));
      if (sent.status === 'sent') emails += 1;
    }
    return emails;
  }

  /** CW4: follow-up emails that waited for the promotional window, sent once it is open. */
  async sendQueued(tenantId: string, now: Date): Promise<number> {
    const work = await this.database.inTenant(tenantId, async (client) => {
      const ids = (await client.query<{ event_id: string }>(`SELECT DISTINCT event_id FROM events.registrations WHERE mail_due IN ('thank_you', 'missed_you') LIMIT 20`)).rows;
      const out: { event: EventRow; mails: { id: string; kind: 'thank_you' | 'missed_you' }[] }[] = [];
      for (const { event_id } of ids) {
        const event = (await loadEvent(client, event_id))!;
        if (!this.windowOpen(event, now)) continue;
        const mails = (await client.query<{ id: string; kind: 'thank_you' | 'missed_you' }>(
          `WITH due AS (SELECT id, mail_due FROM events.registrations WHERE event_id = $1 AND mail_due IN ('thank_you', 'missed_you') FOR UPDATE)
           UPDATE events.registrations r SET mail_due = NULL FROM due WHERE r.id = due.id RETURNING r.id, due.mail_due AS kind`,
          [event_id],
        )).rows;
        // A cancelled event, or emails switched off meanwhile: nothing goes.
        if (event.status === 'published' && event.follow_up_emails) out.push({ event, mails });
      }
      return out;
    });
    let sent = 0;
    for (const item of work) sent += await this.sendAll(tenantId, item.event, item.mails, now);
    return sent;
  }

  /** The worker: ended events of the company whose follow-up is due now. */
  async runCompany(tenantId: string, now = new Date()): Promise<number> {
    const due = await this.database.inTenant(tenantId, async (client) => {
      const { rows } = await client.query<{ id: string }>(
        `SELECT id FROM events.events WHERE status = 'published' AND followups_done_at IS NULL AND ends_at <= $1 ORDER BY ends_at LIMIT 20`,
        [new Date(now.getTime() - FOLLOW_UP_AFTER_MS)],
      );
      const out: string[] = [];
      for (const row of rows) {
        const event = (await loadEvent(client, row.id))!;
        if (this.dueNow(event, now)) out.push(row.id);
      }
      return out;
    });
    await this.sendQueued(tenantId, now);
    let done = 0;
    for (const id of due) {
      try {
        await this.process(tenantId, id, now, null);
        done += 1;
      } catch (error) {
        if (!(error instanceof ApiError)) throw error;
      }
    }
    return done;
  }
}
