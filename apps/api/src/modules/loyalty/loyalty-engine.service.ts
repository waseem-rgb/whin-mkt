// M15-01, M15-02, M15-03: what the loyalty worker does for one company (and what "Run now" does).
//  1. WHIN-MKT purchases on the timeline (contacts.events "purchase" and "purchase_refunded", in
//     order, from the programme's cursor): points by the earn rules and the member's tier; a refund
//     takes back the points of that order (in proportion). Only while the source is WHIN-MKT and for
//     purchases on or after the cut-over (WD-206). Refunds are always applied. An order number is
//     the contact's own: every key names the contact (two shops may both have an order "1001"), and
//     a refund only ever touches the points of the contact it was recorded for.
//  2. Whenever WHIN-Finance is connected: void invoices and credit notes take points back (whichever
//     source is active, WD-206); only while the source is WHIN-Finance do its paid invoices (by the
//     contact's email or our contact reference, dated from the cut-over) earn.
//  3. Referrals: the friend's first paid purchase (by the active source) rewards both sides, or
//     holds the reward for review when the friend's sign-up was flagged or the referrer's yearly cap
//     is reached; a refund within the programme's days takes both rewards back.
//  4. Once per company-local day: expiry (fixed: first in, first out; rolling: after months without
//     activity) with warnings, tiers again (points leave the period), unused codes past their date.
//  5. Redemptions waiting for their WHIN-Finance credit note.
// Messages go after the company transaction commits.
import { Inject, Injectable, Logger } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { AuditService, SYSTEM } from '../audit/audit.service.js';
import { ContactEventsService } from '../contacts/contact-events.service.js';
import { IntegrationsService } from '../integrations/integrations.service.js';
import type { CreditNote, Invoice } from '../integrations/link-types.js';
import { LoyaltyMailService, type LoyaltyMailKind, type MailFacts } from './loyalty-mail.service.js';
import { dueToExpire, localDate, pointsFor, pointsToReverse, textIn } from './loyalty-rules.js';
import { balanceOf, creditExpiry, ensureMember, financeConnected, loadProgramme, loadRules, loadTiers, type ProgrammeRow, post, refreshTier, type TierChange, type TierRow } from './loyalty-store.js';

export type Mail = { memberId: string; kind: LoyaltyMailKind; key: string; facts: MailFacts };
type EventRow = { id: string; seq: string; contact_id: string; type: string; occurred_at: Date; summary: Record<string, unknown>; amount: string | null; currency: string | null };

const BATCH = 500;

/** Whether this earn key was handled before (a purchase or invoice seen again is not new). */
const earnedBefore = async (client: pg.PoolClient, idemKey: string) => Boolean((await client.query('SELECT 1 FROM loyalty.ledger WHERE idem_key = $1', [idemKey])).rowCount);
const str = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim().slice(0, 120) : null);

@Injectable()
export class LoyaltyEngine {
  private readonly logger = new Logger('LoyaltyEngine');

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ContactEventsService) private readonly contactEvents: ContactEventsService,
    @Inject(IntegrationsService) private readonly integrations: IntegrationsService,
    @Inject(LoyaltyMailService) private readonly mail: LoyaltyMailService,
  ) {}

  async sendAll(tenantId: string, mails: Mail[], now: Date): Promise<void> {
    for (const mail of mails) await this.mail.send(tenantId, mail.memberId, mail.kind, mail.key, mail.facts, now);
  }

  async runCompany(tenantId: string, now = new Date()) {
    const result = { purchases: 0, invoices: 0, expired: 0, creditNotes: 0 };
    const mails: Mail[] = [];
    const active = await this.database.inTenant(tenantId, async (client) => (await loadProgramme(client))?.status === 'active');
    if (!active) return result;
    result.purchases = await this.database.inTenant(tenantId, (client) => this.processMkt(client, now, mails));
    result.invoices = await this.processFinance(tenantId, now, mails).catch((error: Error) => {
      this.logger.warn(`Finance invoices not read: ${error.message.split('\n')[0]}`);
      return 0;
    });
    result.creditNotes = await this.pendingCreditNotes(tenantId, mails);
    result.expired = await this.database.inTenant(tenantId, (client) => this.daily(client, now, mails));
    await this.sendAll(tenantId, mails, now);
    return result;
  }

  // ------------------------------------------------------------------ tiers and their messages

  tierMail(change: TierChange | null, at: Date, mails: Mail[]): void {
    if (!change?.to || (change.from && change.from.minPoints >= change.to.minPoints)) return; // only moves up are announced
    mails.push({ memberId: change.memberId, kind: 'tier_changed', key: `tier:${change.memberId}:${change.to.id}:${at.toISOString().slice(0, 10)}`, facts: { tier: change.to.name, benefits: change.to.benefits } });
  }

  /** After points change: the member's tier again (timeline, audit; a move up is announced). */
  async afterPoints(client: pg.PoolClient, programme: ProgrammeRow, tiers: TierRow[], memberId: string, now: Date, mails: Mail[]): Promise<void> {
    const change = await refreshTier(client, programme, tiers, memberId, now);
    if (change) {
      await this.contactEvents.record(client, { contactId: change.contactId, type: 'loyalty_tier_changed', occurredAt: now, source: 'loyalty', summary: { tier: textIn(change.to?.name, 'en') || '—', from: textIn(change.from?.name, 'en') || null } });
      await this.audit.record(client, { action: 'update', actor: SYSTEM, record: { type: 'loyalty_member', id: memberId }, before: { tierId: change.from?.id ?? null }, after: { tierId: change.to?.id ?? null } });
      this.tierMail(change, now, mails);
    }
  }

  // ------------------------------------------------------------------ 1. WHIN-MKT purchases

  async processMkt(client: pg.PoolClient, now: Date, mails: Mail[]): Promise<number> {
    const programme = await loadProgramme(client, true);
    if (!programme || programme.status !== 'active') return 0;
    const events = (
      await client.query<EventRow>(
        `SELECT id, seq::text, contact_id, type, occurred_at, summary, amount::text, currency FROM contacts.events
          WHERE seq > $1::bigint AND type IN ('purchase', 'purchase_refunded') ORDER BY seq LIMIT ${BATCH}`,
        [programme.mkt_cursor],
      )
    ).rows;
    if (!events.length) return 0;
    const rules = await loadRules(client);
    const tiers = await loadTiers(client);
    let counted = 0;
    for (const event of events) {
      const order = str(event.summary.orderNumber) ?? str(event.summary.order);
      // The contact's own order (ref "<contact>:order:<n>", earn key "mkt:<contact>:order:<n>:earn").
      const ref = order ? `${event.contact_id}:order:${order}` : `event:${event.id}`;
      const earnKey = `mkt:${ref}:earn`;
      if (!event.amount || event.currency !== programme.currency) continue;
      if (event.type === 'purchase') {
        if (programme.source !== 'mkt' || event.occurred_at.getTime() < programme.source_since.getTime()) continue;
        const member = await ensureMember(client, event.contact_id, 'purchase', event.occurred_at);
        if (!member || member.status !== 'active') continue;
        if (await earnedBefore(client, earnKey)) continue; // the same order of this contact again
        const tier = tiers.find((one) => one.id === member.tier_id);
        const { points } = pointsFor({ amount: event.amount, item: str(event.summary.item) ?? str(event.summary.product), category: str(event.summary.category) }, rules, tier?.multiplier ?? '1');
        const posted = await post(client, { memberId: member.id, kind: 'earn', points, source: 'mkt_purchase', sourceRef: ref, idemKey: earnKey, amount: { amount: event.amount, currency: event.currency }, expiresAt: creditExpiry(programme, now), multiplier: tier?.multiplier ?? '1', at: now });
        if (posted) counted++;
        await this.onPaidPurchase(client, programme, tiers, event.contact_id, ref, { amount: event.amount, currency: event.currency }, event.occurred_at, now, mails);
        if (posted) await this.afterPoints(client, programme, tiers, member.id, now, mails);
      } else {
        await this.reverseFor(client, programme, tiers, { earnKey, ref, contactId: event.contact_id }, event.amount, `mkt:refund:${event.id}`, 'refund', event.occurred_at, now, mails);
      }
    }
    await client.query(`UPDATE loyalty.programmes SET mkt_cursor = $1 WHERE id = $2`, [events.at(-1)!.seq, programme.id]);
    return counted;
  }

  /**
   * Takes back the points of an earn (in proportion to the refund), and a referral rewarded on it;
   * then the tiers of whoever lost points. `contactId`: a WHIN-MKT refund touches only the points
   * and referral of the contact it was recorded for (null for WHIN-Finance: invoice ids are unique).
   */
  async reverseFor(client: pg.PoolClient, programme: ProgrammeRow, tiers: TierRow[], target: { earnKey: string; ref: string; contactId: string | null }, refunded: string | null, idemKey: string, source: 'refund' | 'credit_note', refundedAt: Date, now: Date, mails: Mail[]): Promise<void> {
    const touched = new Set<string>();
    const earn = (
      await client.query<{ member_id: string; points: number; amount: string | null; source_ref: string }>(
        `SELECT l.member_id, l.points, l.amount::text, l.source_ref FROM loyalty.ledger l JOIN loyalty.members m ON m.id = l.member_id
          WHERE l.idem_key = $1 AND l.kind = 'earn' AND ($2::uuid IS NULL OR m.contact_id = $2::uuid)`,
        [target.earnKey, target.contactId],
      )
    ).rows[0];
    if (earn) {
      const reversed = (await client.query<{ n: number }>(`SELECT coalesce(-sum(points), 0)::int AS n FROM loyalty.ledger WHERE kind = 'reverse' AND member_id = $1 AND source_ref = $2 AND source IN ('refund', 'credit_note')`, [earn.member_id, earn.source_ref])).rows[0]!.n;
      const points = refunded === null || !earn.amount ? Math.max(0, earn.points - reversed) : pointsToReverse(earn.points, reversed, earn.amount, refunded);
      if (points > 0 && (await post(client, { memberId: earn.member_id, kind: 'reverse', points: -points, source, sourceRef: earn.source_ref, idemKey, at: now }))) touched.add(earn.member_id);
    }
    // M15-03: a friend's first purchase refunded within the programme's days takes both rewards back.
    const referral = (
      await client.query<{ id: string; status: string; purchase_at: Date | null }>(
        `SELECT id, status, purchase_at FROM loyalty.referrals WHERE purchase_ref = $1 AND ($2::uuid IS NULL OR friend_contact_id = $2::uuid) FOR UPDATE`,
        [target.ref, target.contactId],
      )
    ).rows[0];
    const inTime = referral?.purchase_at && refundedAt.getTime() - referral.purchase_at.getTime() <= programme.referral_refund_days * 86_400_000;
    if (referral && inTime && ['rewarded', 'flagged'].includes(referral.status)) {
      for (const side of ['referrer', 'friend']) {
        const given = (await client.query<{ member_id: string; points: number }>(`SELECT member_id, points FROM loyalty.ledger WHERE idem_key = $1`, [`referral:${referral.id}:${side}`])).rows[0];
        if (given && (await post(client, { memberId: given.member_id, kind: 'reverse', points: -given.points, source: 'referral', sourceRef: `referral:${referral.id}`, idemKey: `referral:${referral.id}:${side}:reverse`, at: now }))) touched.add(given.member_id);
      }
      await client.query(`UPDATE loyalty.referrals SET status = 'reversed', reversed_at = $2, updated_at = $2 WHERE id = $1`, [referral.id, now]);
      await this.audit.record(client, { action: 'update', actor: SYSTEM, record: { type: 'loyalty_referral', id: referral.id }, before: { status: referral.status }, after: { status: 'reversed', reason: 'refunded_in_time' } });
    }
    for (const memberId of touched) await this.afterPoints(client, programme, tiers, memberId, now, mails);
  }

  // ------------------------------------------------------------------ 3. referrals

  /** A paid purchase by `contactId`: when they were referred and this is their first, both are rewarded (or it waits for review). */
  async onPaidPurchase(client: pg.PoolClient, programme: ProgrammeRow, tiers: TierRow[], contactId: string, ref: string, money: { amount: string; currency: string }, at: Date, now: Date, mails: Mail[]): Promise<void> {
    const referral = (await client.query<{ id: string; flags: string[]; referrer_member_id: string; created_at: Date }>(`SELECT id, flags, referrer_member_id, created_at FROM loyalty.referrals WHERE friend_contact_id = $1 AND status = 'signed_up' FOR UPDATE`, [contactId])).rows[0];
    if (!referral || at.getTime() < referral.created_at.getTime() - 60_000) return;
    const flags = [...referral.flags];
    const rewarded = (await client.query<{ n: number }>(`SELECT count(*)::int AS n FROM loyalty.referrals WHERE referrer_member_id = $1 AND status = 'rewarded' AND rewarded_at > $2::timestamptz - interval '365 days'`, [referral.referrer_member_id, now])).rows[0]!.n;
    if (rewarded >= programme.referral_yearly_cap && !flags.includes('cap_reached')) flags.push('cap_reached');
    await client.query(`UPDATE loyalty.referrals SET purchase_ref = $2, purchase_amount = $3, purchase_currency = $4, purchase_at = $5, flags = $6, updated_at = $7 WHERE id = $1`, [referral.id, ref, money.amount, money.currency, at, flags, now]);
    if (flags.length) {
      await client.query(`UPDATE loyalty.referrals SET status = 'flagged' WHERE id = $1`, [referral.id]);
      await this.audit.record(client, { action: 'update', actor: SYSTEM, record: { type: 'loyalty_referral', id: referral.id }, before: { status: 'signed_up' }, after: { status: 'flagged', flags: flags.join(', ') } });
      return;
    }
    await this.reward(client, programme, tiers, referral.id, now, mails, null);
  }

  /** Both sides get their points (once); the referral is rewarded. */
  async reward(client: pg.PoolClient, programme: ProgrammeRow, tiers: TierRow[], referralId: string, now: Date, mails: Mail[], by: { id: string } | null): Promise<void> {
    const referral = (await client.query<{ referrer_member_id: string; friend_contact_id: string; status: string }>(`SELECT referrer_member_id, friend_contact_id, status FROM loyalty.referrals WHERE id = $1`, [referralId])).rows[0]!;
    const referrer = (await client.query<{ id: string; status: string }>(`SELECT id, status FROM loyalty.members WHERE id = $1`, [referral.referrer_member_id])).rows[0];
    const friend = await ensureMember(client, referral.friend_contact_id, 'referral', now);
    const expiresAt = creditExpiry(programme, now);
    const given: { memberId: string; points: number }[] = [];
    if (referrer?.status === 'active' && programme.referrer_points > 0 && (await post(client, { memberId: referrer.id, kind: 'referral', points: programme.referrer_points, source: 'referral', sourceRef: `referral:${referralId}`, idemKey: `referral:${referralId}:referrer`, expiresAt, createdBy: by?.id ?? null, at: now }))) {
      given.push({ memberId: referrer.id, points: programme.referrer_points });
    }
    if (friend?.status === 'active' && programme.friend_points > 0 && (await post(client, { memberId: friend.id, kind: 'referral', points: programme.friend_points, source: 'referral', sourceRef: `referral:${referralId}`, idemKey: `referral:${referralId}:friend`, expiresAt, createdBy: by?.id ?? null, at: now }))) {
      given.push({ memberId: friend.id, points: programme.friend_points });
    }
    await client.query(`UPDATE loyalty.referrals SET status = 'rewarded', rewarded_at = $2, updated_at = $2 WHERE id = $1`, [referralId, now]);
    await this.audit.record(client, { action: 'update', ...(by ? {} : { actor: SYSTEM }), record: { type: 'loyalty_referral', id: referralId }, before: { status: referral.status }, after: { status: 'rewarded', referrerPoints: programme.referrer_points, friendPoints: programme.friend_points } });
    for (const one of given) {
      mails.push({ memberId: one.memberId, kind: 'referral_rewarded', key: `referral:${referralId}:${one.memberId}`, facts: { points: one.points } });
      await this.afterPoints(client, programme, tiers, one.memberId, now, mails);
    }
  }

  // ------------------------------------------------------------------ 2. WHIN-Finance

  async processFinance(tenantId: string, now: Date, mails: Mail[]): Promise<number> {
    // Read whenever WHIN-Finance is connected: credit notes and void invoices take points back
    // whichever source is active (WD-206); only paid invoices depend on the source.
    const state = await this.database.inTenant(tenantId, async (client) => {
      const programme = await loadProgramme(client);
      return programme && (await financeConnected(client)) ? programme.finance_cursors : null;
    });
    if (!state) return 0;
    const link = await this.integrations.finance(tenantId);
    const invoices: Invoice[] = [];
    let invoiceCursor = state.invoices ?? null;
    for (let page = 0; page < 10; page++) {
      const result = await link.listInvoices(invoiceCursor, 100);
      invoices.push(...result.items);
      invoiceCursor = result.nextCursor;
      if (!result.hasMore) break;
    }
    const notes: CreditNote[] = [];
    let noteCursor = state.creditNotes ?? null;
    for (let page = 0; page < 10; page++) {
      const result = await link.listCreditNotes(noteCursor, 100);
      notes.push(...result.items);
      noteCursor = result.nextCursor;
      if (!result.hasMore) break;
    }
    return this.database.inTenant(tenantId, async (client) => {
      const programme = (await loadProgramme(client, true))!;
      const rules = await loadRules(client);
      const tiers = await loadTiers(client);
      const since = localDate(programme.source_since, programme.time_zone);
      let counted = 0;
      for (const invoice of invoices) {
        const earnKey = `fin:inv:${invoice.id}:earn`;
        const ref = `invoice:${invoice.id}`;
        if (['void', 'cancelled', 'written_off'].includes(invoice.status)) {
          await this.reverseFor(client, programme, tiers, { earnKey, ref, contactId: null }, null, `fin:inv:${invoice.id}:void`, 'credit_note', new Date(invoice.updatedAt || now), now, mails);
          continue;
        }
        if (programme.source !== 'finance' || invoice.status !== 'paid' || invoice.date < since || invoice.total.currency !== programme.currency) continue;
        const contactId = await this.contactOfInvoice(client, invoice);
        if (!contactId) continue;
        const member = await ensureMember(client, contactId, 'invoice', now);
        if (!member || member.status !== 'active') continue;
        if (await earnedBefore(client, earnKey)) continue;
        const tier = tiers.find((one) => one.id === member.tier_id);
        const { points } = pointsFor({ amount: invoice.total.amount }, rules, tier?.multiplier ?? '1');
        const posted = await post(client, { memberId: member.id, kind: 'earn', points, source: 'finance_invoice', sourceRef: ref, idemKey: earnKey, amount: invoice.total, expiresAt: creditExpiry(programme, now), multiplier: tier?.multiplier ?? '1', note: invoice.number, at: now });
        if (posted) counted++;
        await this.onPaidPurchase(client, programme, tiers, contactId, ref, invoice.total, new Date(`${invoice.date}T12:00:00Z`), now, mails);
        if (posted) await this.afterPoints(client, programme, tiers, member.id, now, mails);
      }
      for (const note of notes) {
        // A credit note with no invoice is not a refund (a loyalty reward's own credit note, M15-02).
        if (!note.invoiceId) continue;
        await this.reverseFor(client, programme, tiers, { earnKey: `fin:inv:${note.invoiceId}:earn`, ref: `invoice:${note.invoiceId}`, contactId: null }, note.amount.amount, `fin:cn:${note.id}`, 'credit_note', new Date(note.createdAt || now), now, mails);
      }
      await client.query(`UPDATE loyalty.programmes SET finance_cursors = $1 WHERE id = $2`, [JSON.stringify({ invoices: invoiceCursor, creditNotes: noteCursor }), programme.id]);
      return counted;
    });
  }

  private async contactOfInvoice(client: pg.PoolClient, invoice: Invoice): Promise<string | null> {
    const reference = invoice.marketingReference?.match(/^contact:([0-9a-f-]{36})$/)?.[1];
    const { rows } = await client.query<{ id: string }>(
      `SELECT id FROM contacts.contacts WHERE status = 'active' AND erased_at IS NULL AND (id::text = $1 OR ($2::text IS NOT NULL AND lower(email) = lower($2))) ORDER BY (id::text = $1) DESC, created_at LIMIT 1`,
      [reference ?? '', invoice.contactEmail],
    );
    return rows[0]?.id ?? null;
  }

  // ------------------------------------------------------------------ 5. credit notes for rewards

  async pendingCreditNotes(tenantId: string, mails: Mail[]): Promise<number> {
    const pending = await this.database.inTenant(tenantId, async (client) =>
      (await client.query<{ id: string; member_id: string; contact_id: string; value: string; currency: string; name: Record<string, string> }>(
        `SELECT r.id, r.member_id, m.contact_id, r.value::text, r.currency, w.name FROM loyalty.redemptions r JOIN loyalty.members m ON m.id = r.member_id JOIN loyalty.rewards w ON w.id = r.reward_id WHERE r.status = 'pending_credit_note' LIMIT 50`,
      )).rows,
    );
    let made = 0;
    for (const row of pending) {
      try {
        const link = await this.integrations.finance(tenantId);
        // The redemption stays locked while Finance is asked, so staff cannot cancel it (points back)
        // while its credit note is being made; a cancelled one is skipped.
        const number = await this.database.inTenant(tenantId, async (client) => {
          if (!(await client.query(`SELECT 1 FROM loyalty.redemptions WHERE id = $1 AND status = 'pending_credit_note' FOR UPDATE SKIP LOCKED`, [row.id])).rowCount) return null;
          const note = await link.createCreditNote({ reference: `loyalty-redemption:${row.id}`, customerId: row.contact_id, invoiceId: null, reason: `Loyalty reward: ${textIn(row.name, 'en')}`.slice(0, 200), amount: { amount: row.value, currency: row.currency } });
          await client.query(`UPDATE loyalty.redemptions SET status = 'issued', credit_note_number = $2, updated_at = now() WHERE id = $1`, [row.id, note.number]);
          await this.audit.record(client, { action: 'update', actor: SYSTEM, record: { type: 'loyalty_redemption', id: row.id }, before: { status: 'pending_credit_note' }, after: { status: 'issued', creditNote: note.number } });
          return note.number;
        });
        if (!number) continue;
        mails.push({ memberId: row.member_id, kind: 'reward_issued', key: `reward:${row.id}`, facts: { reward: row.name, code: number, creditNote: true } });
        made++;
      } catch (error) {
        this.logger.warn(`Reward credit note not made (${(error as Error).name})`);
      }
    }
    return made;
  }

  // ------------------------------------------------------------------ 4. once a day

  async daily(client: pg.PoolClient, now: Date, mails: Mail[], force = false): Promise<number> {
    const programme = await loadProgramme(client, true);
    if (!programme || programme.status !== 'active') return 0;
    const today = localDate(now, programme.time_zone);
    if (!force && programme.daily_run_on === today) return 0;
    const tiers = await loadTiers(client);
    const members = (await client.query<{ id: string }>(`SELECT id FROM loyalty.members WHERE status = 'active' ORDER BY id`)).rows;
    let expired = 0;
    const warnAt = new Date(now.getTime() + programme.warn_days * 86_400_000);
    for (const { id } of members) {
      // The member is locked before their ledger is read (a redemption cannot spend what expires now).
      if (!(await client.query(`SELECT 1 FROM loyalty.members WHERE id = $1 AND status = 'active' FOR UPDATE`, [id])).rowCount) continue;
      const entries = (await client.query<{ kind: string; points: number; expires_at: Date | null; created_at: Date }>(`SELECT kind, points, expires_at, created_at FROM loyalty.ledger WHERE member_id = $1 ORDER BY seq`, [id])).rows;
      if (!entries.length) continue;
      const balance = entries.reduce((sum, entry) => sum + entry.points, 0);
      if (programme.expiry_kind === 'fixed') {
        const lots = entries.map((entry) => ({ points: entry.points, expiresAt: entry.expires_at }));
        const due = dueToExpire(lots, now);
        if (due > 0 && (await post(client, { memberId: id, kind: 'expire', points: -due, source: 'expiry', idemKey: `expire:${id}:${today}`, at: now }))) {
          expired += due;
          lots.push({ points: -due, expiresAt: null });
        }
        const soon = dueToExpire(lots, warnAt);
        if (soon > 0 && programme.warn_days > 0) {
          const next = entries.filter((entry) => entry.expires_at && entry.expires_at > now && entry.expires_at <= warnAt).map((entry) => entry.expires_at!).sort((a, b) => a.getTime() - b.getTime())[0];
          if (next) {
            const date = localDate(new Date(next.getTime() - 1), programme.time_zone);
            mails.push({ memberId: id, kind: 'points_expiring', key: `expiring:${id}:${date}`, facts: { points: soon, date } });
          }
        }
      } else if (programme.expiry_kind === 'rolling' && balance > 0) {
        const last = entries.filter((entry) => entry.kind !== 'expire' && entry.kind !== 'reverse').reduce((max, entry) => Math.max(max, entry.created_at.getTime()), 0);
        const ends = new Date(last);
        ends.setUTCMonth(ends.getUTCMonth() + programme.expiry_months);
        if (ends.getTime() <= now.getTime()) {
          if (await post(client, { memberId: id, kind: 'expire', points: -balance, source: 'expiry', idemKey: `expire:${id}:${today}`, at: now })) expired += balance;
        } else if (programme.warn_days > 0 && ends.getTime() <= warnAt.getTime()) {
          const date = localDate(ends, programme.time_zone);
          mails.push({ memberId: id, kind: 'points_expiring', key: `expiring:${id}:${date}`, facts: { points: balance, date } });
        }
      }
      await this.afterPoints(client, programme, tiers, id, now, mails); // a drop is on the timeline and in the audit log too
    }
    await client.query(`UPDATE loyalty.redemptions SET status = 'expired', updated_at = $1 WHERE status = 'issued' AND delivery = 'code' AND expires_at <= $1`, [now]);
    await client.query(`UPDATE loyalty.programmes SET daily_run_on = $1 WHERE id = $2`, [today, programme.id]);
    if (expired > 0) await this.audit.record(client, { action: 'update', actor: SYSTEM, record: { type: 'loyalty_points' }, after: { expired, date: today } });
    return expired;
  }

  /** The member's balance (for answers). */
  balance(client: pg.PoolClient, memberId: string) {
    return balanceOf(client, memberId);
  }
}
