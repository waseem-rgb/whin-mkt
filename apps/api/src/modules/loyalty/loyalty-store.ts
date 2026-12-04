// M15: the loyalty rows and the postings to the points ledger, inside the caller's company
// transaction. The ledger is append-only (the API role may only insert); every posting names an
// idempotency key, so the same source document never counts twice.
import type pg from 'pg';
import { type EarnRule, localDate, newReferralCode, tierFor } from './loyalty-rules.js';

export type ProgrammeRow = {
  id: string;
  tenant_id: string;
  name: Record<string, string>;
  status: 'active' | 'paused';
  brand_id: string;
  brand_name: string;
  source: 'mkt' | 'finance';
  source_since: Date;
  expiry_kind: 'none' | 'rolling' | 'fixed';
  expiry_months: number;
  warn_days: number;
  tier_period_months: number;
  referral_enabled: boolean;
  referrer_points: number;
  friend_points: number;
  referral_refund_days: number;
  referral_daily_limit: number;
  referral_yearly_cap: number;
  mkt_cursor: string;
  finance_cursors: Record<string, string>;
  daily_run_on: string | null;
  currency: string;
  time_zone: string;
  country: string;
  updated_at: Date;
};

export async function loadProgramme(client: pg.PoolClient, lock = false): Promise<ProgrammeRow | null> {
  return (
    (
      await client.query<ProgrammeRow>(
        `SELECT p.id, p.tenant_id, p.name, p.status, p.brand_id, b.name AS brand_name, p.source, p.source_since, p.expiry_kind, p.expiry_months, p.warn_days,
                p.tier_period_months, p.referral_enabled, p.referrer_points, p.friend_points, p.referral_refund_days, p.referral_daily_limit, p.referral_yearly_cap,
                p.mkt_cursor::text, p.finance_cursors, p.daily_run_on::text, c.currency, c.time_zone, c.country, p.updated_at
           FROM loyalty.programmes p JOIN tenant.brands b ON b.id = p.brand_id JOIN tenant.companies c ON c.id = p.tenant_id ${lock ? 'FOR UPDATE OF p' : ''}`,
      )
    ).rows[0] ?? null
  );
}

export type TierRow = { id: string; name: Record<string, string>; minPoints: number; multiplier: string; benefits: Record<string, string> };

export async function loadTiers(client: pg.PoolClient): Promise<TierRow[]> {
  return (
    await client.query<{ id: string; name: Record<string, string>; min_points: number; multiplier: string; benefits: Record<string, string> }>(
      `SELECT id, name, min_points, multiplier::text, benefits FROM loyalty.tiers WHERE status = 'active' ORDER BY min_points`,
    )
  ).rows.map((row) => ({ id: row.id, name: row.name, minPoints: row.min_points, multiplier: row.multiplier, benefits: row.benefits }));
}

export async function loadRules(client: pg.PoolClient): Promise<EarnRule[]> {
  return (
    await client.query<{ id: string; kind: 'amount' | 'product'; points: number; per_amount: string | null; min_amount: string | null; max_amount: string | null; match_field: 'item' | 'category' | null; match_text: string | null; multiplier: string; active: boolean }>(
      `SELECT id, kind, points, per_amount::text, min_amount::text, max_amount::text, match_field, match_text, multiplier::text, active FROM loyalty.earn_rules ORDER BY position, created_at`,
    )
  ).rows.map((row) => ({ id: row.id, kind: row.kind, points: row.points, perAmount: row.per_amount, minAmount: row.min_amount, maxAmount: row.max_amount, matchField: row.match_field, matchText: row.match_text, multiplier: row.multiplier, active: row.active }));
}

export type MemberRow = { id: string; contact_id: string; status: 'active' | 'closed'; tier_id: string | null; referral_code: string | null };

/** The contact's membership, made when missing (with a fresh referral code). Null for an erased or archived contact. */
export async function ensureMember(client: pg.PoolClient, contactId: string, via: 'purchase' | 'manual' | 'referral' | 'invoice', now: Date): Promise<MemberRow | null> {
  const existing = (await client.query<MemberRow>(`SELECT id, contact_id, status, tier_id, referral_code FROM loyalty.members WHERE contact_id = $1 FOR UPDATE`, [contactId])).rows[0];
  if (existing) return existing;
  const contact = (await client.query<{ status: string; erased_at: Date | null }>(`SELECT status, erased_at FROM contacts.contacts WHERE id = $1`, [contactId])).rows[0];
  if (!contact || contact.erased_at || contact.status !== 'active') return null;
  for (let attempt = 0; attempt < 6; attempt++) {
    const made = await client.query<MemberRow>(
      `INSERT INTO loyalty.members (contact_id, joined_via, joined_at, referral_code) VALUES ($1, $2, $3, $4)
       ON CONFLICT DO NOTHING RETURNING id, contact_id, status, tier_id, referral_code`,
      [contactId, via, now, newReferralCode()],
    );
    if (made.rows[0]) return made.rows[0];
    const again = (await client.query<MemberRow>(`SELECT id, contact_id, status, tier_id, referral_code FROM loyalty.members WHERE contact_id = $1 FOR UPDATE`, [contactId])).rows[0];
    if (again) return again;
  }
  throw new Error('No free referral code');
}

export async function balanceOf(client: pg.PoolClient, memberId: string): Promise<number> {
  return (await client.query<{ n: number }>(`SELECT coalesce(sum(points), 0)::int AS n FROM loyalty.ledger WHERE member_id = $1`, [memberId])).rows[0]!.n;
}

export type Posting = {
  memberId: string;
  kind: 'earn' | 'redeem' | 'expire' | 'adjust' | 'reverse' | 'referral';
  points: number;
  source: 'mkt_purchase' | 'finance_invoice' | 'redemption' | 'expiry' | 'manual' | 'referral' | 'refund' | 'credit_note' | 'redemption_cancelled';
  sourceRef?: string | null;
  idemKey: string;
  amount?: { amount: string; currency: string } | null;
  expiresAt?: Date | null;
  multiplier?: string | null;
  note?: string | null;
  createdBy?: string | null;
  at: Date;
};

/** Posts one entry; false when that key was posted before (nothing changes). */
export async function post(client: pg.PoolClient, entry: Posting): Promise<boolean> {
  if (!Number.isInteger(entry.points) || entry.points === 0) return false;
  const { rowCount } = await client.query(
    `INSERT INTO loyalty.ledger (member_id, kind, points, source, source_ref, idem_key, amount, currency, expires_at, multiplier, note, created_by, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) ON CONFLICT (tenant_id, idem_key) DO NOTHING`,
    [
      entry.memberId,
      entry.kind,
      entry.points,
      entry.source,
      entry.sourceRef ?? null,
      entry.idemKey.slice(0, 300),
      entry.amount?.amount ?? null,
      entry.amount?.currency ?? null,
      entry.points > 0 ? (entry.expiresAt ?? null) : null,
      entry.multiplier ?? null,
      entry.note ?? null,
      entry.createdBy ?? null,
      entry.at,
    ],
  );
  return (rowCount ?? 0) > 0;
}

/** The end of the company-local day `months` after `at` (fixed expiry); null otherwise. */
export function creditExpiry(programme: Pick<ProgrammeRow, 'expiry_kind' | 'expiry_months' | 'time_zone'>, at: Date): Date | null {
  if (programme.expiry_kind !== 'fixed') return null;
  const [y, m, d] = localDate(at, programme.time_zone).split('-').map(Number) as [number, number, number];
  const target = new Date(Date.UTC(y, m - 1 + programme.expiry_months, d + 1));
  // Midnight local time: shift by the zone's offset on that day.
  const offset = zoneOffsetMinutes(target, programme.time_zone);
  return new Date(target.getTime() - offset * 60_000);
}

/** Minutes the zone is ahead of UTC at that moment. */
export function zoneOffsetMinutes(at: Date, timeZone: string): number {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(at).map((part) => [part.type, part.value]));
  const local = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute));
  return Math.round((local - at.getTime()) / 60_000);
}

/** Points that count for tiers: earned and referral credits, less reversals, in the period. */
export async function tierPoints(client: pg.PoolClient, memberId: string, months: number, now: Date): Promise<number> {
  return (
    await client.query<{ n: number }>(
      `SELECT coalesce(sum(points), 0)::int AS n FROM loyalty.ledger
        WHERE member_id = $1 AND kind IN ('earn', 'referral', 'reverse') AND created_at > $2::timestamptz - make_interval(months => $3) AND created_at <= $2`,
      [memberId, now, months],
    )
  ).rows[0]!.n;
}

export type TierChange = { memberId: string; contactId: string; from: TierRow | null; to: TierRow | null };

/** Sets the member's tier from their points in the period; the change (if any). */
export async function refreshTier(client: pg.PoolClient, programme: ProgrammeRow, tiers: TierRow[], memberId: string, now: Date): Promise<TierChange | null> {
  const member = (await client.query<{ tier_id: string | null; contact_id: string; status: string }>(`SELECT tier_id, contact_id, status FROM loyalty.members WHERE id = $1`, [memberId])).rows[0];
  if (!member || member.status !== 'active') return null;
  const tier = tierFor(tiers, await tierPoints(client, memberId, programme.tier_period_months, now));
  if ((tier?.id ?? null) === member.tier_id) return null;
  await client.query(`UPDATE loyalty.members SET tier_id = $2, tier_changed_at = $3, updated_at = $3 WHERE id = $1`, [memberId, tier?.id ?? null, now]);
  return { memberId, contactId: member.contact_id, from: tiers.find((one) => one.id === member.tier_id) ?? null, to: tier };
}

export async function financeConnected(client: pg.PoolClient): Promise<boolean> {
  return (await client.query<{ status: string }>(`SELECT status FROM integrations.connections WHERE system = 'finance'`)).rows[0]?.status === 'connected';
}
