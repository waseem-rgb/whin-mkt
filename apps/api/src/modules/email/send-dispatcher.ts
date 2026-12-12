// M06-03: the dispatcher. Runs inside the API every few seconds (not under tests: they call
// runEverywhere). For each company with a send due:
// 1. a message left "sending" by a stopped process is marked failed (interrupted): it may have
//    gone out, so it is never sent again (a restart never sends twice);
// 2. a scheduled send whose time has come lists its recipients once (email consent filter, the
//    brand's contacts with an address; idempotent per send and address), each due at the send time
//    or, with send-time optimisation, at their planned time (M17-02, WD-220);
// 3. due messages go out in batches of the provider's per-second limit, within the day's limit
//    (configured, lowered by the warm-up step), engaged contacts first; every batch passes the
//    sending gate and the Compliance guard again, per recipient; refused people are "skipped"
//    with the reason. Each email gets List-Unsubscribe + List-Unsubscribe-Post (RFC 8058) with a
//    link made for that message; its https links go through signed click addresses (M06-05);
//    A send in a campaign goes only while the campaign is Scheduled or Running (WD-39), checked
//    again for every send at every run: otherwise its people wait (held, never failed) and go when
//    the campaign runs again. A provider answer of 429 (throttled) puts the message back with a
//    back-off (not counted as an attempt) and stops the brand's sending for this run;
// 4. a send with nothing left to do is Sent (audited by the system).
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { AuditService, SYSTEM } from '../audit/audit.service.js';
import { ContactEventsService } from '../contacts/contact-events.service.js';
import { PreferencesService } from '../privacy/preferences.service.js';
import { ChannelsService, NO_COMPANY } from './channels.service.js';
import { EmailReportsService } from './reports.service.js';
import { type RenderKit, renderFor, unsubscribeToken, valuesFor, type Recipient } from './send-render.js';
import { type Audience, type SendRow, SendsService } from './sends.service.js';
import type { StoredGuardResult } from '../compliance/compliance-guard.service.js';
import { SendingGateService } from './sending-gate.service.js';
import { SendTimesService } from '../autopilot/send-times.service.js';
import { onlyActive } from '../platform/site-settings.js';
import { registerLoop } from '../../background/loops.js';
import { GovernorService } from '../channels/governor.service.js';
import { windowMove } from '../messaging/broadcast-rules.js';
import { finishLive } from '../personal/live-rules.js';
import { personalNamesIn, PersonalSendService } from '../personal/personal-send.service.js';

/** How often the dispatcher runs, and how many seconds of sending one run may do. */
export const TICK_SECONDS = 5;
/** A message claimed longer ago than this was interrupted. */
const INTERRUPTED_AFTER_MS = 10 * 60_000;
/** A message the provider throttled (429) is tried again after this long. */
export const THROTTLE_BACKOFF_SECONDS = 60;

type MessageRow = { id: string; send_id: string; contact_id: string | null; email: string; due_at: Date; attempts: number; sent_at: Date | null };
export type DispatchOptions = { now?: Date; sleep?: (ms: number) => Promise<void> };

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

@Injectable()
export class SendDispatcher implements OnModuleInit {
  private readonly logger = new Logger('EmailSends');

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(SendsService) private readonly sends: SendsService,
    @Inject(SendingGateService) private readonly gate: SendingGateService,
    @Inject(ChannelsService) private readonly channels: ChannelsService,
    @Inject(PreferencesService) private readonly preferences: PreferencesService,
    @Inject(ContactEventsService) private readonly contactEvents: ContactEventsService,
    @Inject(EmailReportsService) private readonly reports: EmailReportsService,
    @Inject(SendTimesService) private readonly sendTimes: SendTimesService,
    @Inject(GovernorService) private readonly governor: GovernorService,
    @Inject(PersonalSendService) private readonly personal: PersonalSendService,
  ) {}

  onModuleInit(): void {
    registerLoop({ name: 'email.dispatch', everyMs: TICK_SECONDS * 1000, firstAfterMs: 5_000, run: () => this.runEverywhere() });
  }

  /** One run for every company with a send due. Returns how many emails went out. */
  async runEverywhere(options: DispatchOptions = {}): Promise<number> {
    const now = options.now ?? new Date();
    const rows = await onlyActive(this.database.pool, (await this.database.inTenant(NO_COMPANY, (client) => client.query<{ id: string }>('SELECT email.companies_with_due_sends($1) AS id', [now]))).rows);
    let sent = 0;
    for (const { id } of rows) sent += await this.runCompany(id, options);
    return sent;
  }

  async runCompany(tenantId: string, options: DispatchOptions = {}): Promise<number> {
    const now = options.now ?? new Date();
    const sleep = options.sleep ?? wait;
    // 1. Interrupted messages: never sent again.
    await this.database.inTenant(tenantId, (client) =>
      client.query(`UPDATE email.send_messages SET status = 'failed', reason = 'interrupted', updated_at = now() WHERE status = 'sending' AND claimed_at < $1`, [new Date(now.getTime() - INTERRUPTED_AFTER_MS)]),
    );
    // 2. Start what is due.
    const due = await this.database.inTenant(tenantId, (client) => client.query<SendRow>(`SELECT * FROM email.sends WHERE status = 'scheduled' AND scheduled_at <= $1 ORDER BY scheduled_at`, [now]));
    for (const send of due.rows) await this.start(tenantId, send, now);
    // 3. Send, brand by brand, within the limits.
    const sending = await this.database.inTenant(tenantId, (client) => client.query<SendRow>(`SELECT * FROM email.sends WHERE status = 'sending' ORDER BY started_at, id`));
    let total = 0;
    const brands = [...new Set(sending.rows.map((send) => send.brand_id))];
    for (const brandId of brands) total += await this.sendForBrand(tenantId, brandId, sending.rows.filter((send) => send.brand_id === brandId), now, sleep);
    // 4. Finish.
    for (const send of sending.rows) await this.finishIfDone(tenantId, send);
    return total;
  }

  /** Lists the recipients (once) and moves the send to Sending; a campaign not approved holds it. */
  private async start(tenantId: string, send: SendRow, now: Date): Promise<void> {
    try {
      await this.sends.campaignReady(tenantId, send);
    } catch {
      return; // waits: the campaign is paused or waiting for approval again
    }
    const ids = await this.sends.consentedIds(tenantId, send.segment_id);
    const audience: Audience = await this.sends.audience(tenantId, send);
    // M17-02 (WD-220, replaces WD-39's own-hour rule): with send-time optimisation each person's
    // time comes from their send-time profile, else the audience's best hour, else the chosen time;
    // a control group keeps the chosen time so the lift can be measured.
    const planned = send.sto ? await this.sendTimes.plan(tenantId, { sendId: send.id, channel: 'email', category: 'promotional', contactIds: ids, at: send.scheduled_at!, now }) : null;
    await this.database.inTenant(tenantId, async (client) => {
      const locked = await client.query<{ status: string }>('SELECT status FROM email.sends WHERE id = $1 FOR UPDATE', [send.id]);
      if (locked.rows[0]?.status !== 'scheduled') return;
      for (let index = 0; index < ids.length; index += 1000) {
        const chunk = ids.slice(index, index + 1000);
        await client.query(
          `INSERT INTO email.send_messages (send_id, brand_id, contact_id, email, due_at, engaged, sto_group)
           SELECT $1, $2, c.id, c.email, coalesce(u.due_at, $3::timestamptz),
                  EXISTS (SELECT 1 FROM email.provider_events e WHERE e.email = c.email AND e.type IN ('opened', 'clicked') AND e.received_at > now() - interval '90 days'),
                  u.grp
             FROM contacts.contacts c
             LEFT JOIN unnest($4::uuid[], $5::timestamptz[], $6::text[]) AS u(id, due_at, grp) ON u.id = c.id
            WHERE c.id = ANY($4::uuid[]) AND c.email IS NOT NULL AND $2::uuid = ANY(c.brand_ids) AND c.status = 'active' AND c.erased_at IS NULL AND c.merged_into IS NULL
           ON CONFLICT (tenant_id, send_id, email) DO NOTHING`,
          [
            send.id,
            send.brand_id,
            send.scheduled_at,
            chunk,
            chunk.map((id) => planned?.get(id)?.due ?? send.scheduled_at),
            chunk.map((id) => planned?.get(id)?.group ?? null),
          ],
        );
      }
      await client.query(`UPDATE email.sends SET status = 'sending', started_at = $2, audience = $3, updated_at = now() WHERE id = $1`, [send.id, now, JSON.stringify(audience)]);
      const listed = await client.query<{ count: number }>('SELECT count(*)::int AS count FROM email.send_messages WHERE send_id = $1', [send.id]);
      await this.audit.record(client, { action: 'send', actor: SYSTEM, record: { type: 'email_send', id: send.id, label: send.name }, before: { status: 'scheduled' }, after: { status: 'sending', recipients: listed.rows[0]!.count, sendTimeOptimisation: send.sto } });
    });
  }

  private async sendForBrand(tenantId: string, brandId: string, sends: SendRow[], now: Date, sleep: (ms: number) => Promise<void>): Promise<number> {
    const state = await this.database.inTenant(tenantId, async (client) => {
      const config = await this.channels.configRow(client, brandId);
      const domains = await client.query('SELECT * FROM email.sending_domains WHERE brand_id = $1', [brandId]);
      const sentToday = await client.query<{ count: number }>(`SELECT count(*)::int AS count FROM email.send_messages WHERE brand_id = $1 AND sent_at > $2`, [brandId, new Date(now.getTime() - 86_400_000)]);
      return { config, limits: config ? this.channels.limitsOf(config, domains.rows, now) : null, sentToday: sentToday.rows[0]!.count };
    });
    if (!state.config || !state.limits) return 0;
    const config = state.config;
    // The day's limit (warm-up included) and this run's share of the per-second limit.
    let budget = Math.min(state.limits.perDay - state.sentToday, state.limits.perSecond * TICK_SECONDS);
    let sent = 0;
    for (const send of sends) {
      if (budget <= 0) break;
      // The campaign may have been paused (or sent back for approval) since the send started: hold.
      try {
        await this.sends.campaignReady(tenantId, send);
      } catch {
        continue;
      }
      let kit: RenderKit;
      try {
        kit = await this.sends.renderKit(tenantId, send);
      } catch (error) {
        const code = error instanceof ApiError ? error.code : 'render_failed';
        await this.fail(tenantId, send, code);
        continue;
      }
      const domain = await this.database.inTenant(tenantId, async (client) => (await client.query<{ domain: string }>('SELECT domain FROM email.sending_domains WHERE id = $1', [send.domain_id])).rows[0]?.domain ?? '');
      const from = `${send.from_local}@${domain}`;
      while (budget > 0) {
        const batch = await this.claim(tenantId, send.id, Math.min(budget, state.limits.perSecond), now);
        if (!batch.length) break;
        budget -= batch.length;
        const result = await this.sendBatch(tenantId, send, config, kit, from, batch, now);
        sent += result.sent;
        // The provider asked us to slow down: nothing more for this brand in this run.
        if (result.throttled) return sent;
        if (budget > 0) await sleep(1000);
      }
    }
    return sent;
  }

  /** Claims due messages (engaged contacts first): queued → sending, one more attempt. */
  private claim(tenantId: string, sendId: string, limit: number, now: Date): Promise<MessageRow[]> {
    return this.database.inTenant(tenantId, async (client) => {
      const { rows } = await client.query<MessageRow>(
        // A CTE: the picked rows are fixed once (an IN (… LIMIT) sub-select may be run again and pick more).
        `WITH picked AS MATERIALIZED (
           SELECT id FROM email.send_messages WHERE send_id = $1 AND status = 'queued' AND due_at <= $2 ORDER BY engaged DESC, due_at, id LIMIT $3 FOR UPDATE SKIP LOCKED)
         UPDATE email.send_messages m SET status = 'sending', attempts = m.attempts + 1, claimed_at = now(), updated_at = now()
           FROM picked WHERE m.id = picked.id
         RETURNING m.id, m.send_id, m.contact_id, m.email, m.due_at, m.attempts, m.sent_at`,
        [sendId, now, limit],
      );
      return rows;
    });
  }

  private async sendBatch(tenantId: string, send: SendRow, config: NonNullable<Awaited<ReturnType<ChannelsService['configRow']>>>, kit: RenderKit, from: string, batch: MessageRow[], now: Date): Promise<{ sent: number; throttled: boolean }> {
    const decision = await this.gate.check(
      tenantId,
      { brandId: send.brand_id, from, recipients: batch.map((message) => ({ email: message.email, contactId: message.contact_id, ref: `email:${message.id}`, dedupKey: `email-send:${send.id}` })), category: send.category, hasUnsubscribeLink: true, scheduledAt: now.toISOString() },
      'en',
      now,
    );
    const people = await this.database.inTenant(tenantId, (client) =>
      client.query<Recipient & { id: string }>(`SELECT id, first_name, last_name, display_name, company_name, city FROM contacts.contacts WHERE id = ANY($1::uuid[])`, [batch.map((message) => message.contact_id).filter(Boolean)]),
    );
    // M26: the personal variables ({{block_hero}}…) of the recipients the guard and the Governor
    // passed, chosen per person now; if that fails the email goes with each variable's fallback.
    let personal: Map<string, Record<string, string>> | null = null;
    const personalNames = personalNamesIn(kit.body, kit.document);
    if (personalNames.length && decision.allowed) {
      try {
        const passed = batch.filter((_, index) => decision.recipients[index]!.allowed).map((message) => ({ contactId: message.contact_id, ref: message.id }));
        personal = await this.personal.valuesFor(tenantId, { brandId: send.brand_id, names: personalNames, recipients: passed, language: kit.language }, now);
      } catch (error) {
        this.logger.warn(`Personal variables failed; sending with fallbacks: ${(error as Error).message.split('\n')[0]}`);
      }
    }
    let sent = 0;
    for (const [index, message] of batch.entries()) {
      const verdict = decision.recipients[index]!;
      if (!decision.allowed || !verdict.allowed) {
        // M20-11: only the person's quiet hours stand in the way: the message waits for them to end.
        const wait = !message.sent_at && decision.allowed ? quietUntil(verdict) : null;
        if (wait) {
          await this.database.inTenant(tenantId, (client) =>
            client.query(`UPDATE email.send_messages SET status = 'queued', reason = 'governor_quiet_hours', attempts = greatest(attempts - 1, 0), claimed_at = NULL, due_at = $2, updated_at = now() WHERE id = $1`, [message.id, wait]),
          );
          continue;
        }
        const reasons = [...decision.reasons, ...verdict.reasons].map((reason) => reason.code).join(', ') || 'refused';
        if (message.sent_at) {
          // A retry (after a soft bounce) of an email that did go out: only the retry is cancelled.
          await this.finishMessage(tenantId, message.id, 'sent', `retry_cancelled, ${reasons}`.slice(0, 200), null, verdict.compliance);
        } else {
          await this.finishMessage(tenantId, message.id, 'skipped', reasons.slice(0, 200), null, verdict.compliance);
        }
        continue;
      }
      const token = unsubscribeToken(this.config.authSecret, tenantId, message.id);
      const oneClick = `${this.config.webOrigin}/eu/${token}`;
      let preferences = `${this.config.webOrigin}/eu/${token}`;
      if (message.contact_id) {
        try {
          preferences = (await this.preferences.headersFor(tenantId, message.contact_id, send.brand_id)).preferencesUrl;
        } catch {
          // Not this brand's contact any more: the unsubscribe page also links to the preferences.
        }
      }
      const links = { unsubscribe: oneClick, preferences };
      const person = people.rows.find((row) => row.id === message.contact_id) ?? null;
      // M26-06: {{live_<key>}} markers become this message's signed live pictures.
      const email = finishLive(renderFor(kit, { ...valuesFor(kit, person ?? {}, send.offer_values, links), ...personal?.get(message.id) }, links), this.config.apiPublicUrl);
      // M06-05: every https link goes through this message's signed click address (not ours).
      email.html = await this.database.inTenant(tenantId, (client) => this.reports.trackLinks(client, tenantId, send.id, message.id, email.html, [oneClick, preferences]));
      const answer = await this.sends.deliver(config, {
        from: { email: from, name: send.from_name },
        to: { email: message.email, ...(person?.display_name ? { name: person.display_name } : {}) },
        ...(send.reply_to ? { replyTo: send.reply_to } : {}),
        subject: email.subject,
        html: email.html,
        text: email.text,
        headers: { 'List-Unsubscribe': `<${oneClick}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
        metadata: { whin_message_id: message.id, whin_send_id: send.id },
      });
      if (answer.failure === 'provider_throttled') {
        // 429: not sent, safe to try again. This message and the rest of the batch go back to the
        // queue (the attempt is not counted); the brand's run stops here.
        await this.requeueThrottled(tenantId, batch.slice(index), now);
        await this.governor.release(tenantId, decision.recipients.slice(index).map((item) => item.governorRef).filter((ref): ref is string => Boolean(ref)));
        return { sent, throttled: true };
      }
      if (answer.failure) {
        if (verdict.governorRef) await this.governor.release(tenantId, [verdict.governorRef]);
        await this.finishMessage(tenantId, message.id, 'failed', answer.failure, null, verdict.compliance);
        continue;
      }
      sent += 1;
      await this.database.inTenant(tenantId, async (client) => {
        await client.query(
          `UPDATE email.send_messages SET status = 'sent', reason = NULL, provider_message_id = $2, sent_at = now(), first_sent_at = coalesce(first_sent_at, now()), compliance = coalesce($3, compliance), updated_at = now() WHERE id = $1`,
          [message.id, answer.messageId, verdict.compliance ? JSON.stringify(verdict.compliance) : null],
        );
        if (message.contact_id) {
          await this.contactEvents.record(client, { contactId: message.contact_id, type: 'message_sent', channel: 'email', summary: { subject: email.subject.slice(0, 200), send: send.name.slice(0, 120) }, source: 'email' });
        }
      });
    }
    return { sent, throttled: false };
  }

  /** Throttled (429) messages back to the queue, due after the back-off, their attempt not counted. */
  private requeueThrottled(tenantId: string, messages: MessageRow[], now: Date) {
    return this.database.inTenant(tenantId, (client) =>
      client.query(
        `UPDATE email.send_messages SET status = 'queued', reason = 'provider_throttled', attempts = greatest(attempts - 1, 0), claimed_at = NULL,
                due_at = $2::timestamptz + make_interval(secs => $3::int), updated_at = now()
          WHERE id = ANY($1::uuid[]) AND status = 'sending'`,
        [messages.map((message) => message.id), now, THROTTLE_BACKOFF_SECONDS],
      ),
    );
  }

  private finishMessage(tenantId: string, id: string, status: 'sent' | 'skipped' | 'failed', reason: string, messageId: string | null, compliance: StoredGuardResult | null = null) {
    // M07-08: the Compliance guard's answer at send time is kept with the message.
    return this.database.inTenant(tenantId, (client) =>
      client.query(`UPDATE email.send_messages SET status = $2, reason = $3, provider_message_id = coalesce($4, provider_message_id), compliance = coalesce($5, compliance), updated_at = now() WHERE id = $1`, [
        id,
        status,
        reason,
        messageId,
        compliance ? JSON.stringify(compliance) : null,
      ]),
    );
  }

  /** The send cannot render any more (e.g. the footer address was removed): it stops, nothing else goes. */
  private async fail(tenantId: string, send: SendRow, code: string): Promise<void> {
    await this.database.inTenant(tenantId, async (client) => {
      const stopped = await client.query(`UPDATE email.send_messages SET status = 'cancelled', reason = $2, updated_at = now() WHERE send_id = $1 AND status = 'queued'`, [send.id, code]);
      await client.query(`UPDATE email.sends SET status = 'failed', failure = $2, finished_at = now(), updated_at = now() WHERE id = $1`, [send.id, code]);
      await this.audit.record(client, { action: 'send', actor: SYSTEM, record: { type: 'email_send', id: send.id, label: send.name }, before: { status: 'sending' }, after: { status: 'failed', failure: code, notSent: stopped.rowCount ?? 0 } });
    });
  }

  private async finishIfDone(tenantId: string, send: SendRow): Promise<void> {
    await this.database.inTenant(tenantId, async (client) => {
      const locked = await client.query<{ status: string }>('SELECT status FROM email.sends WHERE id = $1 FOR UPDATE', [send.id]);
      const { rows } = await client.query<{ open: number; sent: number; skipped: number; failed: number }>(
        `SELECT count(*) FILTER (WHERE status IN ('queued', 'sending'))::int AS open, count(*) FILTER (WHERE status = 'sent')::int AS sent,
                count(*) FILTER (WHERE status = 'skipped')::int AS skipped, count(*) FILTER (WHERE status = 'failed')::int AS failed
           FROM email.send_messages WHERE send_id = $1`,
        [send.id],
      );
      const state = rows[0]!;
      if (locked.rows[0]?.status !== 'sending' || state.open > 0) return;
      await client.query(`UPDATE email.sends SET status = 'sent', finished_at = now(), updated_at = now() WHERE id = $1`, [send.id]);
      await this.audit.record(client, { action: 'send', actor: SYSTEM, record: { type: 'email_send', id: send.id, label: send.name }, before: { status: 'sending' }, after: { status: 'sent', sent: state.sent, skipped: state.skipped, failed: state.failed } });
    });
  }
}

/** M20-11: when the person's quiet hours are the only thing refusing an email, the time they end. */
function quietUntil(verdict: { reasons: { code: string }[]; compliance: StoredGuardResult | null }): Date | null {
  if (!verdict.compliance || verdict.reasons.some((reason) => !reason.code.startsWith('compliance:'))) return null;
  if (!verdict.compliance.reasons.some((reason) => reason.code === 'governor_quiet_hours')) return null;
  const move = windowMove(verdict.compliance);
  return move.next && !move.blocked ? move.next : null;
}
