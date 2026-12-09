// M07-03, M07-05, M07-06: the broadcast dispatcher, the email dispatcher's twin (M06-03). Runs inside
// the API every few seconds (not under tests: they call runEverywhere / runCompany with a clock).
// For each company with a broadcast due:
// 1. a recipient left "sending" by a stopped process is failed (interrupted): it may have gone out,
//    so it is never sent again (idempotent per broadcast and contact);
// 2. a scheduled broadcast whose time has come lists its recipients once (channel consent, the
//    brand's active contacts), each due at the requested time or — outside the country pack's
//    promotional window — at the window's next opening (moved, WD-15 for the UAE);
// 3. due recipients go out in batches within the provider's limits (WhatsApp: 20 a second and the
//    number's daily tier; SMS: 10 a second); each message passes the Compliance guard again and the
//    primary → failover providers (WD-42) through MessagingSendService; its answer is stored. A
//    broadcast of a campaign goes only while the campaign is Scheduled or Running (held, never
//    failed). The window closing while it waits moves the person to the next opening again. A
//    provider asking us to slow down (429) puts the message back with a back-off;
// 4. the actual cost is posted as the campaign's spend (one entry per broadcast, kept in step);
//    a broadcast with nothing left to do is Sent.
import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { Database } from '../../database/database.js';
import { AuditService, SYSTEM } from '../audit/audit.service.js';
import { NO_COMPANY } from '../email/channels.service.js';
import { PER_SECOND, smsParts, TIER_LIMITS } from './broadcast-rules.js';
import { type BroadcastRow, BroadcastsService, type Context } from './broadcasts.service.js';
import { MessagingSendService } from './messaging-send.service.js';
import type { MessagingLimit } from './providers/types.js';
import { onlyActive } from '../platform/site-settings.js';

export const BROADCAST_TICK_SECONDS = 5;
const INTERRUPTED_AFTER_MS = 10 * 60_000;
export const BROADCAST_THROTTLE_BACKOFF_SECONDS = 60;

type RecipientRow = { id: string; broadcast_id: string; contact_id: string; due_at: Date; attempts: number };
/** `only`: restrict a run to these broadcasts (tests, so seeded broadcasts are never sent by an injected clock). */
export type BroadcastDispatchOptions = { now?: Date; sleep?: (ms: number) => Promise<void>; only?: string[] };

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

@Injectable()
export class BroadcastDispatcher implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Broadcasts');
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<unknown> | null = null;

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(BroadcastsService) private readonly broadcasts: BroadcastsService,
    @Inject(MessagingSendService) private readonly sender: MessagingSendService,
  ) {}

  onModuleInit(): void {
    if (process.env.NODE_ENV !== 'test' && !process.env.VITEST) {
      const run = () => {
        if (this.running) return;
        this.running = this.runEverywhere()
          .catch((error: Error) => this.logger.warn(`Broadcast dispatch failed: ${error.message.split('\n')[0]}`))
          .finally(() => (this.running = null));
      };
      setTimeout(run, 6_000).unref();
      this.timer = setInterval(run, BROADCAST_TICK_SECONDS * 1000);
      this.timer.unref();
    }
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** One run for every company with a broadcast due. Returns how many messages went out. */
  async runEverywhere(options: BroadcastDispatchOptions = {}): Promise<number> {
    const now = options.now ?? new Date();
    const rows = await onlyActive(this.database.pool, (await this.database.inTenant(NO_COMPANY, (client) => client.query<{ id: string }>('SELECT messaging.companies_with_due_broadcasts($1) AS id', [now]))).rows);
    let sent = 0;
    for (const { id } of rows) sent += await this.runCompany(id, options);
    return sent;
  }

  async runCompany(tenantId: string, options: BroadcastDispatchOptions = {}): Promise<number> {
    const now = options.now ?? new Date();
    const sleep = options.sleep ?? wait;
    await this.database.inTenant(tenantId, (client) =>
      client.query(`UPDATE messaging.broadcast_recipients SET status = 'failed', reason = 'interrupted', updated_at = now() WHERE status = 'sending' AND claimed_at < $1 AND ($2::uuid[] IS NULL OR broadcast_id = ANY($2))`, [new Date(now.getTime() - INTERRUPTED_AFTER_MS), options.only ?? null]),
    );
    const due = await this.database.inTenant(tenantId, (client) => client.query<BroadcastRow>(`SELECT * FROM messaging.broadcasts WHERE status = 'scheduled' AND scheduled_at <= $1 AND ($2::uuid[] IS NULL OR id = ANY($2)) ORDER BY scheduled_at`, [now, options.only ?? null]));
    for (const row of due.rows) await this.start(tenantId, row, now);
    const sending = await this.database.inTenant(tenantId, (client) => client.query<BroadcastRow>(`SELECT * FROM messaging.broadcasts WHERE status = 'sending' AND ($1::uuid[] IS NULL OR id = ANY($1)) ORDER BY started_at, id`, [options.only ?? null]));
    let total = 0;
    const groups = new Map<string, BroadcastRow[]>();
    for (const row of sending.rows) (groups.get(`${row.brand_id}:${row.channel}`) ?? groups.set(`${row.brand_id}:${row.channel}`, []).get(`${row.brand_id}:${row.channel}`)!).push(row);
    for (const rows of groups.values()) total += await this.sendFor(tenantId, rows, now, sleep);
    for (const row of sending.rows) {
      await this.broadcasts.postSpend(tenantId, row.id, now);
      await this.finishIfDone(tenantId, row);
    }
    return total;
  }

  /** Lists the recipients (once) with their send time and moves the broadcast to Sending. */
  private async start(tenantId: string, row: BroadcastRow, now: Date): Promise<void> {
    if (!(await this.broadcasts.campaignReady(tenantId, row))) return; // waits for the campaign
    const ctx = await this.broadcasts.context(tenantId, row);
    const requested = row.requested_at ?? row.scheduled_at ?? now;
    const preview = await this.broadcasts.preview(tenantId, ctx, requested, 'en', now);
    const ids = await this.broadcasts.consentedIds(tenantId, row.segment_id, row.channel);
    const facts = await this.broadcasts.facts(tenantId, ids);
    await this.database.inTenant(tenantId, async (client) => {
      const locked = await client.query<{ status: string }>('SELECT status FROM messaging.broadcasts WHERE id = $1 FOR UPDATE', [row.id]);
      if (locked.rows[0]?.status !== 'scheduled') return;
      const people = ids.map((id) => facts.get(id)).filter((person) => person && person.active && person.brand_ids.includes(row.brand_id));
      for (let index = 0; index < people.length; index += 1000) {
        const chunk = people.slice(index, index + 1000);
        const due = chunk.map((person) => preview.due.get(person!.id));
        await client.query(
          `INSERT INTO messaging.broadcast_recipients (broadcast_id, brand_id, contact_id, phone, country, due_at, moved)
           SELECT $1, $2, u.contact_id, u.phone, u.country, u.due_at, u.moved
             FROM unnest($3::uuid[], $4::text[], $5::text[], $6::timestamptz[], $7::boolean[]) AS u(contact_id, phone, country, due_at, moved)
           ON CONFLICT (tenant_id, broadcast_id, contact_id) DO NOTHING`,
          [
            row.id,
            row.brand_id,
            chunk.map((person) => person!.id),
            chunk.map((person) => this.broadcasts.addressOf(row.channel, person!)),
            chunk.map((person) => {
              const phone = this.broadcasts.addressOf(row.channel, person!);
              return phone || person!.country ? this.broadcasts.countryOf(person!, phone, ctx.company.country) : null;
            }),
            due.map((item) => item?.at ?? requested),
            due.map((item) => item?.moved ?? false),
          ],
        );
      }
      await client.query(`UPDATE messaging.broadcasts SET status = 'sending', started_at = $2, audience = $3, updated_at = now() WHERE id = $1`, [row.id, now, JSON.stringify(preview.breakdown)]);
      const listed = await client.query<{ count: number; moved: number }>('SELECT count(*)::int AS count, count(*) FILTER (WHERE moved)::int AS moved FROM messaging.broadcast_recipients WHERE broadcast_id = $1', [row.id]);
      await this.audit.record(client, {
        action: 'send',
        actor: SYSTEM,
        record: { type: 'messaging_broadcast', id: row.id, label: row.name },
        before: { status: 'scheduled' },
        after: { status: 'sending', recipients: listed.rows[0]!.count, movedToWindow: listed.rows[0]!.moved },
      });
    });
  }

  /** One brand's broadcasts on one channel, within the provider's limits. */
  private async sendFor(tenantId: string, rows: BroadcastRow[], now: Date, sleep: (ms: number) => Promise<void>): Promise<number> {
    const first = rows[0]!;
    const perSecond = PER_SECOND[first.channel];
    let budget = perSecond * BROADCAST_TICK_SECONDS;
    let sent = 0;
    for (const row of rows) {
      if (budget <= 0) break;
      if (!(await this.broadcasts.campaignReady(tenantId, row))) continue; // held while the campaign is paused
      const ctx = await this.broadcasts.context(tenantId, row);
      if (row.channel === 'whatsapp' && ctx.number) {
        // The number's messaging tier: business-initiated messages per 24 hours.
        const today = await this.database.inTenant(tenantId, async (client) =>
          (await client.query<{ count: number }>(`SELECT count(*)::int AS count FROM messaging.broadcast_recipients r JOIN messaging.broadcasts b ON b.id = r.broadcast_id WHERE b.number_id = $1 AND r.sent_at > $2`, [ctx.number!.id, new Date(now.getTime() - 86_400_000)])).rows[0]!.count,
        );
        budget = Math.min(budget, (TIER_LIMITS[ctx.number.limit as MessagingLimit] ?? 250) - today);
        if (budget <= 0) continue;
      }
      const link = this.broadcasts.tracksLinks(ctx) && row.offer_values.store_link ? await this.database.inTenant(tenantId, (client) => this.broadcasts.linkId(client, row.id, row.offer_values.store_link!)) : null;
      while (budget > 0) {
        const batch = await this.claim(tenantId, row.id, Math.min(budget, perSecond), now);
        if (!batch.length) break;
        budget -= batch.length;
        const result = await this.sendBatch(tenantId, ctx, link, batch, now);
        sent += result.sent;
        if (result.throttled) return sent;
        if (budget > 0) await sleep(1000);
      }
    }
    return sent;
  }

  private claim(tenantId: string, broadcastId: string, limit: number, now: Date): Promise<RecipientRow[]> {
    return this.database.inTenant(tenantId, async (client) => {
      const { rows } = await client.query<RecipientRow>(
        `WITH picked AS MATERIALIZED (
           SELECT id FROM messaging.broadcast_recipients WHERE broadcast_id = $1 AND status = 'queued' AND due_at <= $2 ORDER BY due_at, id LIMIT $3 FOR UPDATE SKIP LOCKED)
         UPDATE messaging.broadcast_recipients r SET status = 'sending', attempts = r.attempts + 1, claimed_at = now(), updated_at = now()
           FROM picked WHERE r.id = picked.id
         RETURNING r.id, r.broadcast_id, r.contact_id, r.due_at, r.attempts`,
        [broadcastId, now, limit],
      );
      return rows;
    });
  }

  private async sendBatch(tenantId: string, ctx: Context, linkId: string | null, batch: RecipientRow[], now: Date): Promise<{ sent: number; throttled: boolean }> {
    const { row } = ctx;
    const facts = await this.broadcasts.facts(tenantId, batch.map((item) => item.contact_id));
    let sent = 0;
    for (const [index, recipient] of batch.entries()) {
      const person = facts.get(recipient.contact_id) ?? null;
      const rendered = this.broadcasts.render(ctx, person, linkId ? this.broadcasts.trackedLink(tenantId, recipient.id, linkId) : null);
      const guard = this.broadcasts.guardContext(ctx, 'send', now, rendered.text);
      const result = await this.sender.send(
        tenantId,
        {
          brandId: row.brand_id,
          channel: row.channel,
          category: row.category,
          kind: 'campaign',
          contactId: recipient.contact_id,
          phone: null,
          text: row.channel === 'sms' ? rendered.text : null,
          language: row.language,
          template:
            row.channel === 'whatsapp'
              ? { ...guard.template!, name: ctx.meta?.name ?? '', parameters: rendered.parameters }
              : { ...guard.template!, parameters: [] },
          dltTemplateId: null,
          campaignId: row.campaign_id,
          broadcastId: row.id,
          fromPhoneNumberId: ctx.number?.phoneNumberId ?? null,
          deferOutsideWindow: true,
          ...(row.channel === 'sms' && row.sender ? { smsSender: { senderId: row.sender, ...(ctx.header?.dltHeaderId ? { dltHeaderId: ctx.header.dltHeaderId } : {}) } } : {}),
        },
        null,
        'en',
        now,
      );
      if (result.status === 'deferred') {
        // The window closed while it waited (e.g. a paused campaign): the next opening, not a skip.
        await this.update(tenantId, recipient.id, `status = 'queued', due_at = $2::timestamptz, moved = true, attempts = greatest(attempts - 1, 0), claimed_at = NULL`, [result.nextAllowedAt]);
        continue;
      }
      if (result.status === 'failed' && result.failure === 'provider_throttled') {
        await this.requeue(tenantId, batch.slice(index), now);
        return { sent, throttled: true };
      }
      if (result.status === 'sent') {
        sent += 1;
        await this.update(tenantId, recipient.id, `status = 'sent', reason = NULL, sent_at = $2, message_id = $3, parts = $4, cost = $5::numeric, currency = $6`, [
          now,
          result.messageId,
          row.channel === 'sms' ? smsParts(rendered.text) : null,
          result.cost?.amount ?? null,
          result.cost?.currency ?? null,
        ]);
        continue;
      }
      const reason = result.status === 'blocked' ? result.compliance.reasons.filter((item) => item.outcome === 'block').map((item) => item.code).join(', ') || 'blocked' : (result.failure ?? 'failed');
      await this.update(tenantId, recipient.id, `status = $2, reason = $3, message_id = $4`, [result.status === 'blocked' ? 'skipped' : 'failed', reason.slice(0, 300), result.messageId || null]);
    }
    return { sent, throttled: false };
  }

  private update(tenantId: string, id: string, set: string, values: unknown[]) {
    return this.database.inTenant(tenantId, (client) => client.query(`UPDATE messaging.broadcast_recipients SET ${set}, updated_at = now() WHERE id = $1`, [id, ...values]));
  }

  private requeue(tenantId: string, rows: RecipientRow[], now: Date) {
    return this.database.inTenant(tenantId, (client) =>
      client.query(
        `UPDATE messaging.broadcast_recipients SET status = 'queued', reason = 'provider_throttled', attempts = greatest(attempts - 1, 0), claimed_at = NULL,
                due_at = $2::timestamptz + make_interval(secs => $3::int), updated_at = now()
          WHERE id = ANY($1::uuid[]) AND status = 'sending'`,
        [rows.map((item) => item.id), now, BROADCAST_THROTTLE_BACKOFF_SECONDS],
      ),
    );
  }

  private async finishIfDone(tenantId: string, row: BroadcastRow): Promise<void> {
    await this.database.inTenant(tenantId, async (client) => {
      const locked = await client.query<{ status: string }>('SELECT status FROM messaging.broadcasts WHERE id = $1 FOR UPDATE', [row.id]);
      const { rows } = await client.query<{ open: number; sent: number; skipped: number; failed: number }>(
        `SELECT count(*) FILTER (WHERE status IN ('queued', 'sending'))::int AS open, count(*) FILTER (WHERE status = 'sent')::int AS sent,
                count(*) FILTER (WHERE status = 'skipped')::int AS skipped, count(*) FILTER (WHERE status = 'failed')::int AS failed
           FROM messaging.broadcast_recipients WHERE broadcast_id = $1`,
        [row.id],
      );
      const state = rows[0]!;
      if (locked.rows[0]?.status !== 'sending' || state.open > 0) return;
      await client.query(`UPDATE messaging.broadcasts SET status = 'sent', finished_at = now(), updated_at = now() WHERE id = $1`, [row.id]);
      const cost = await client.query<{ currency: string; amount: string }>(`SELECT currency, sum(cost)::text AS amount FROM messaging.broadcast_recipients WHERE broadcast_id = $1 AND cost IS NOT NULL GROUP BY currency ORDER BY currency`, [row.id]);
      await this.audit.record(client, {
        action: 'send',
        actor: SYSTEM,
        record: { type: 'messaging_broadcast', id: row.id, label: row.name },
        before: { status: 'sending' },
        after: { status: 'sent', sent: state.sent, skipped: state.skipped, failed: state.failed, cost: cost.rows.map((line) => `${line.amount} ${line.currency}`).join(', ') || null },
      });
    });
  }
}
