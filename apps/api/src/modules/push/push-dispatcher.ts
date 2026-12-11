// M07-07: the push dispatcher, the broadcast dispatcher's twin. Runs inside the API every few
// seconds (not under tests: they call runCompany with a clock and `only` their own sends).
// 1. a delivery left "sending" by a stopped process is failed (interrupted), never sent twice;
// 2. a scheduled push whose time has come lists its deliveries once (one per active subscription
//    of a consented person in the list or segment), each due at the time asked or — outside the
//    promotional window — at its next opening (moved);
// 3. due deliveries go out in batches: the Compliance guard again for each person, then the push
//    service (the mock here; web push live only with PUSH_PROVIDER_LIVE=on). A subscription the
//    push service says is gone (404 / 410) is marked expired;
// 4. a push with nothing left to do is Sent.
import { LiveSendingService } from '../channels/live-sending.service.js';
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { Database } from '../../database/database.js';
import { AuditService, SYSTEM } from '../audit/audit.service.js';
import { ComplianceGuardService, storedResult } from '../compliance/compliance-guard.service.js';
import { NO_COMPANY } from '../email/channels.service.js';
import { windowMove } from '../messaging/broadcast-rules.js';
import { webPushRequest } from './push-crypto.js';
import { type AppMessage, apnsProviderToken, apnsRequest, tokenOf } from './app-push.js';
import { PUSH_DELIVERY, type PushDelivery, type PushOutcome } from './push-delivery.js';
import { pushPayload } from './push-rules.js';
import { type SendRow, PushSendsService } from './push-sends.service.js';
import { PushSettingsService, type SettingsRow } from './push-settings.service.js';
import { onlyActive } from '../platform/site-settings.js';
import { registerLoop } from '../../background/loops.js';
import { processingAllowed, pushProviderLocation, REGION_REFUSED, regionSettings } from '../tenant/data-region.js';

export const PUSH_TICK_SECONDS = 5;
const INTERRUPTED_AFTER_MS = 10 * 60_000;
const BATCH = 500;

export type PushDispatchOptions = { now?: Date; only?: string[] };

/** M20 fix round 1: the Send Governor's reference of one push to one person (all their devices, every batch). */
export const pushGovernorRef = (sendId: string, contactId: string): string => `push:${sendId}:${contactId}`;

type DeliveryRow = { id: string; send_id: string; subscription_id: string; contact_id: string; platform: 'web' | 'android' | 'ios'; endpoint: string; p256dh: string | null; auth: string | null };

@Injectable()
export class PushDispatcher implements OnModuleInit {
  private readonly logger = new Logger('Push');

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ComplianceGuardService) private readonly guard: ComplianceGuardService,
    @Inject(PushSendsService) private readonly sends: PushSendsService,
    @Inject(PushSettingsService) private readonly settings: PushSettingsService,
    @Inject(PUSH_DELIVERY) private readonly delivery: PushDelivery,
    @Inject(LiveSendingService) private readonly live: LiveSendingService,
  ) {}

  onModuleInit(): void {
    registerLoop({ name: 'push.dispatch', everyMs: PUSH_TICK_SECONDS * 1000, firstAfterMs: 7_000, run: () => this.runEverywhere() });
  }

  async runEverywhere(options: PushDispatchOptions = {}): Promise<number> {
    const now = options.now ?? new Date();
    const rows = await onlyActive(this.database.pool, (await this.database.inTenant(NO_COMPANY, (client) => client.query<{ id: string }>('SELECT push.companies_with_due_sends($1) AS id', [now]))).rows);
    let sent = 0;
    for (const { id } of rows) sent += await this.runCompany(id, options);
    return sent;
  }

  /** One run for a company: start what is due, send what is due, finish what is done. Returns pushes sent. */
  async runCompany(tenantId: string, options: PushDispatchOptions = {}): Promise<number> {
    const now = options.now ?? new Date();
    const only = options.only ?? null;
    await this.database.inTenant(tenantId, (client) =>
      client.query(`UPDATE push.deliveries SET status = 'failed', reason = 'interrupted', updated_at = now() WHERE status = 'sending' AND claimed_at < $1 AND ($2::uuid[] IS NULL OR send_id = ANY($2))`, [new Date(now.getTime() - INTERRUPTED_AFTER_MS), only]),
    );
    const due = await this.database.inTenant(tenantId, (client) => client.query<SendRow>(`SELECT * FROM push.sends WHERE status = 'scheduled' AND scheduled_at <= $1 AND ($2::uuid[] IS NULL OR id = ANY($2)) ORDER BY scheduled_at`, [now, only]));
    for (const row of due.rows) await this.start(tenantId, row, now);
    const sending = await this.database.inTenant(tenantId, (client) => client.query<SendRow>(`SELECT * FROM push.sends WHERE status = 'sending' AND ($1::uuid[] IS NULL OR id = ANY($1)) ORDER BY started_at, id`, [only]));
    let total = 0;
    for (const row of sending.rows) {
      total += await this.sendDue(tenantId, row, now);
      await this.finishIfDone(tenantId, row, now);
    }
    return total;
  }

  private async start(tenantId: string, row: SendRow, now: Date): Promise<void> {
    const requested = row.requested_at ?? row.scheduled_at ?? now;
    const audience = await this.sends.audience(tenantId, row, requested, 'en', now);
    await this.database.inTenant(tenantId, async (client) => {
      const locked = await client.query<{ status: string }>('SELECT status FROM push.sends WHERE id = $1 FOR UPDATE', [row.id]);
      if (locked.rows[0]?.status !== 'scheduled') return;
      for (let index = 0; index < audience.targets.length; index += 1000) {
        const chunk = audience.targets.slice(index, index + 1000);
        await client.query(
          `INSERT INTO push.deliveries (send_id, subscription_id, contact_id, due_at, moved)
           SELECT $1, u.subscription_id, u.contact_id, u.due_at, u.moved FROM unnest($2::uuid[], $3::uuid[], $4::timestamptz[], $5::boolean[]) AS u(subscription_id, contact_id, due_at, moved)
           ON CONFLICT (tenant_id, send_id, subscription_id) DO NOTHING`,
          [row.id, chunk.map((item) => item.subscriptionId), chunk.map((item) => item.contactId), chunk.map((item) => item.dueAt), chunk.map((item) => item.moved)],
        );
      }
      await client.query(`UPDATE push.sends SET status = 'sending', started_at = $2, audience = $3, compliance_summary = $4, updated_at = now() WHERE id = $1`, [row.id, now, JSON.stringify(audience.breakdown), JSON.stringify(audience.summary)]);
      await this.audit.record(client, { action: 'send', actor: SYSTEM, record: { type: 'push_send', id: row.id, label: row.name }, after: { status: 'sending', recipients: audience.targets.length, moved: audience.breakdown.moved } });
    });
  }

  private async sendDue(tenantId: string, row: SendRow, now: Date): Promise<number> {
    const claimed = await this.database.inTenant(tenantId, async (client) => {
      // CW-2: a subscription that stopped (unsubscribed, expired by "Make new keys") after the push
      // was queued is never tried: its deliveries are skipped.
      await client.query(
        `UPDATE push.deliveries d SET status = 'skipped', reason = 'subscription_not_active', updated_at = now()
           FROM push.subscriptions s
          WHERE d.send_id = $1 AND d.status = 'queued' AND d.due_at <= $2 AND s.id = d.subscription_id AND s.status <> 'active'`,
        [row.id, now],
      );
      const { rows } = await client.query<DeliveryRow>(
        // QA-09: a MATERIALIZED CTE fixes the picked rows once (an IN (… LIMIT) sub-select may be run
        // again and pick more), as the email dispatcher does.
        `WITH picked AS MATERIALIZED (
           SELECT id FROM push.deliveries WHERE send_id = $1 AND status = 'queued' AND due_at <= $3 ORDER BY due_at, id LIMIT $2 FOR UPDATE SKIP LOCKED)
         UPDATE push.deliveries d SET status = 'sending', claimed_at = $3, updated_at = now()
           FROM push.subscriptions s, picked
          WHERE d.id = picked.id AND s.id = d.subscription_id AND s.status = 'active'
        RETURNING d.id, d.send_id, d.subscription_id, d.contact_id, s.platform, s.endpoint, s.p256dh, s.auth`,
        [row.id, BATCH, now],
      );
      return rows;
    });
    if (!claimed.length) return 0;
    const settings = await this.database.inTenant(tenantId, (client) => this.settings.row(client, row.brand_id));
    // M20-04: one push to a person is one touch, however many devices (browser, Android, iOS) they
    // have: the guard and the Send Governor are asked once per person, and the answer is shared.
    // M20 fix round 1: the Governor's reference is per send and person (not per device), so a device
    // of theirs claimed in a later batch is the same admitted message, never a duplicate.
    const firstOf = new Map<string, number>();
    const people: DeliveryRow[] = [];
    for (const item of claimed) if (!firstOf.has(item.contact_id)) { firstOf.set(item.contact_id, people.length); people.push(item); }
    const checked = await this.guard.checkMany(tenantId, this.sends.guardContext(row, 'send', now), people.map((item) => ({ contactId: item.contact_id, governorRef: pushGovernorRef(row.id, item.contact_id), dedupKey: `push-send:${row.id}` })), 'en', now);
    const reached = new Set<string>();
    const released = new Set<string>();
    let sent = 0;
    for (const item of claimed) {
      const result = checked[firstOf.get(item.contact_id)!]!;
      const move = windowMove(result);
      if (result.decision === 'block') {
        // The window closed while it waited: to the next opening again. Anything else: skipped.
        await this.database.inTenant(tenantId, (client) =>
          move.next && !move.blocked
            ? client.query(`UPDATE push.deliveries SET status = 'queued', due_at = $2, moved = true, claimed_at = NULL, updated_at = now() WHERE id = $1`, [item.id, move.next])
            : client.query(`UPDATE push.deliveries SET status = 'skipped', reason = $2, compliance = $3, updated_at = now() WHERE id = $1`, [item.id, result.reasons.filter((reason) => reason.outcome === 'block').map((reason) => reason.code).join(', ').slice(0, 300), JSON.stringify(storedResult(result))]),
        );
        continue;
      }
      const outcome = await this.push(tenantId, row, item, settings, now);
      await this.database.inTenant(tenantId, async (client) => {
        if (outcome.ok) {
          await client.query(`UPDATE push.deliveries SET status = 'sent', sent_at = $2, provider = $3, provider_message_id = $4, compliance = $5, updated_at = now() WHERE id = $1`, [item.id, now, settings?.mode === 'live' ? ({ web: 'web_push', android: 'fcm', ios: 'apns' } as const)[item.platform] : 'mock', outcome.id, JSON.stringify(storedResult(result))]);
        } else {
          // M20-11: not delivered: the Send Governor does not count it (unless another of the person's devices got it; checked below).
          if (result.governor?.ref) released.add(item.contact_id);
          await client.query(`UPDATE push.deliveries SET status = 'failed', reason = $2, compliance = $3, updated_at = now() WHERE id = $1`, [item.id, outcome.failure, JSON.stringify(storedResult(result))]);
          if (outcome.failure === 'subscription_gone') await client.query(`UPDATE push.subscriptions SET status = 'expired', unsubscribed_at = now() WHERE id = $1 AND status = 'active'`, [item.subscription_id]);
        }
      });
      if (outcome.ok) { sent += 1; reached.add(item.contact_id); }
    }
    // A person none of whose devices got it — in this batch or an earlier one of the same send — is not
    // counted by the Send Governor (a device still queued for a later batch is admitted again then).
    const notReached = [...released].filter((contact) => !reached.has(contact));
    if (notReached.length) {
      await this.database.inTenant(tenantId, async (client) => {
        const earlier = new Set((await client.query<{ contact_id: string }>(`SELECT DISTINCT contact_id FROM push.deliveries WHERE send_id = $1 AND contact_id = ANY($2::uuid[]) AND status = 'sent'`, [row.id, notReached])).rows.map((item) => item.contact_id));
        const refs = notReached.filter((contact) => !earlier.has(contact)).map((contact) => checked[firstOf.get(contact)!]!.governor?.ref).filter((ref): ref is string => Boolean(ref));
        if (refs.length) await client.query(`DELETE FROM channels.governor_ledger WHERE decision = 'allow' AND ref = ANY($1::text[])`, [refs]);
      });
    }
    return sent;
  }

  private async push(tenantId: string, row: SendRow, item: DeliveryRow, settings: SettingsRow | null, now: Date): Promise<PushOutcome> {
    const url = row.link ? this.sends.trackedLink(tenantId, item.id, row.id) : null;
    const message = { title: row.title, body: row.body, url, icon: row.icon, tag: row.id };
    const target = { platform: item.platform, endpoint: item.endpoint, p256dh: item.p256dh, auth: item.auth };
    if (!settings || settings.mode !== 'live') return this.delivery.mock(target, message);
    // M20-01: no live provider is called while the company's Live sending switch is off.
    if (!(await this.live.allowed(tenantId))) return { ok: false, failure: 'live_sending_off' };
    // M19 fix round 1: the push service must be allowed by the company's data region (WD-237).
    const region = await this.database.inTenant(tenantId, (client) => regionSettings(client, tenantId));
    if (!processingAllowed(pushProviderLocation(item.platform, settings.mode), region)) return { ok: false, failure: REGION_REFUSED };
    if (item.platform !== 'web') return this.appPush(settings, item, { title: message.title, body: message.body, url, tag: row.id, deliveryId: item.id }, now);
    if (!this.delivery.liveAllowed()) return { ok: false, failure: 'live_calls_off' };
    const vapid = this.settings.vapidOf(settings);
    if (!vapid || !item.p256dh || !item.auth) return { ok: false, failure: 'provider_rejected' };
    return this.delivery.live(webPushRequest({ endpoint: item.endpoint, p256dh: item.p256dh, auth: item.auth }, pushPayload({ ...message, language: row.language }), vapid, now));
  }

  /** M20-04: Android (FCM HTTP v1) and iOS (APNs) live sending with the brand's sealed keys. */
  private async appPush(settings: SettingsRow, item: DeliveryRow, message: AppMessage, now: Date): Promise<PushOutcome> {
    if (!this.delivery.liveAllowed()) return { ok: false, failure: 'live_calls_off' };
    const keys = this.settings.appKeysOf(settings);
    const token = tokenOf(item.endpoint);
    if (item.platform === 'android') return keys.fcm ? this.delivery.liveFcm(keys.fcm, token, message, now) : { ok: false, failure: 'provider_rejected' };
    if (!keys.apns) return { ok: false, failure: 'provider_rejected' };
    const providerToken = apnsProviderToken(keys.apns.keyId, keys.apns.teamId, keys.apns.key, now);
    return this.delivery.liveApns(apnsRequest({ environment: keys.apns.environment, bundleId: keys.apns.bundleId, deviceToken: token, providerToken, message }));
  }

  private async finishIfDone(tenantId: string, row: SendRow, now: Date): Promise<void> {
    await this.database.inTenant(tenantId, async (client) => {
      const left = await client.query<{ count: number }>(`SELECT count(*)::int AS count FROM push.deliveries WHERE send_id = $1 AND status IN ('queued', 'sending')`, [row.id]);
      if (left.rows[0]!.count > 0) return;
      const { rowCount } = await client.query(`UPDATE push.sends SET status = 'sent', finished_at = $2, updated_at = now() WHERE id = $1 AND status = 'sending'`, [row.id, now]);
      if (rowCount) await this.audit.record(client, { action: 'send', actor: SYSTEM, record: { type: 'push_send', id: row.id, label: row.name }, after: { status: 'sent' } });
    });
  }
}
