// M15-01, M15-02, M15-03: the loyalty programme as the API sends it, and small display helpers.
import type { Tone } from '@whinora/whin-ui';

export type Texts = Partial<Record<'en' | 'ar' | 'hi', string>>;
export const LANGS = ['en', 'ar', 'hi'] as const;

export type Programme = {
  id: string;
  name: Texts;
  status: 'active' | 'paused';
  brand: { id: string; name: string };
  source: 'mkt' | 'finance';
  sourceSince: string;
  expiryKind: 'none' | 'rolling' | 'fixed';
  expiryMonths: number;
  warnDays: number;
  tierPeriodMonths: number;
  referral: { enabled: boolean; referrerPoints: number; friendPoints: number; refundDays: number; dailyLimit: number; yearlyCap: number };
  currency: string;
  timeZone: string;
  lastDailyRun: string | null;
};

export type Tier = { id: string; name: Texts; minPoints: number; multiplier: string; benefits: Texts; members: number };
export type EarnRule = { id: string; name: string; kind: 'amount' | 'product'; points: number; perAmount: string | null; minAmount: string | null; maxAmount: string | null; matchField: 'item' | 'category' | null; matchText: string | null; multiplier: string; active: boolean };
export type RewardState = 'active' | 'scheduled' | 'ended' | 'out_of_stock' | 'archived';
export type Reward = { id: string; name: Texts; description: Texts; pointsCost: number; kind: 'percent' | 'fixed'; value: string; currency: string; stock: number | null; stockLeft: number | null; validFrom: string | null; validUntil: string | null; codeValidDays: number; minTierId: string | null; status: 'active' | 'archived'; state: RewardState; redeemed: number };

export type LoyaltyOverview = {
  programme: Programme | null;
  financeConnected: boolean;
  brands: { id: string; name: string; defaultLanguage: string }[];
  can: { edit: boolean; manage: boolean; seeMembers: boolean; seeMoney: boolean };
  kpis: { members: number; active: number; outstanding: number; issued: number; redeemed: number; rewarded: number; flagged: number } | null;
  tiers: Tier[];
  rules: EarnRule[];
  rewards: Reward[];
};

export type MemberRow = { id: string; contactId: string; name: string; email: string | null; status: 'active' | 'closed'; tierId: string | null; joinedAt: string; balance: number; expiringSoon: number | null; lastActivityAt: string | null };

export type MemberDetail = {
  id: string;
  contact: { id: string; name: string; email: string | null };
  status: 'active' | 'closed';
  joinedAt: string;
  joinedVia: string;
  balance: number;
  tier: { id: string; name: Texts; multiplier: string; benefits: Texts } | null;
  tierPoints: number;
  nextTier: { id: string; name: Texts; pointsNeeded: number } | null;
  referral: { code: string | null; pageUrl: string | null; shortUrl: string | null };
  referredBy: { memberId: string; name: string; status: string } | null;
  ledger: { id: string; kind: string; points: number; source: string; sourceRef: string | null; note: string | null; amount: { amount: string; currency: string } | null; expiresAt: string | null; at: string }[];
  redemptions: { id: string; reward: Texts; points: number; kind: string; value: string; currency: string; delivery: 'code' | 'credit_note'; code: string | null; creditNote: string | null; status: string; expiresAt: string | null; usedAt: string | null; at: string; by: string }[];
  messages: { id: string; kind: string; status: 'sent' | 'blocked' | 'failed' | 'pending'; reasons: string[]; at: string }[];
  referrals: { id: string; status: string; flags: string[]; via: string; friend: string; at: string }[];
  rewards: Reward[];
};

export type ReferralStatus = 'signed_up' | 'rewarded' | 'flagged' | 'rejected' | 'reversed';
export type ReferralReport = {
  totals: { all: number; signedUp: number; purchased: number; rewarded: number; flagged: number; rejected: number; reversed: number; pointsGiven: number; conversion: number };
  revenue: { currency: string; amount: string }[] | null;
  topReferrers: { memberId: string; name: string | null; rewarded: number; total: number }[];
  items: { id: string; status: ReferralStatus; flags: string[]; via: string; referrer: { memberId: string; name: string | null }; friend: { contactId: string; name: string | null }; signedUpAt: string; purchaseAt: string | null; purchase: { amount: string; currency: string } | null; rewardedAt: string | null; reviewedBy: string | null }[];
  can: { review: boolean; record: boolean };
};

export type ContactLoyalty = {
  programme: { name: Texts } | null;
  member: { id: string; status: string; balance: number; tier: { id: string; name: Texts } | null; referralCode: string | null; joinedAt: string } | null;
  canEnrol?: boolean;
};

export type PublicReferralPage = { language: 'en' | 'ar' | 'hi'; brand: string; programme: string; friendPoints: number; consentText: string; token: string };

/** Text in the language asked for, else English, else any. */
export function textIn(value: Texts | null | undefined, language: string): string {
  if (!value) return '';
  return value[language as keyof Texts] || value.en || Object.values(value).find(Boolean) || '';
}

/** Translation key part: underscores become hyphens. */
export const keyOf = (code: string) => code.replaceAll('_', '-');

export const REWARD_TONE: Record<RewardState, Tone> = { active: 'success', scheduled: 'info', ended: 'neutral', out_of_stock: 'warning', archived: 'neutral' };
export const REFERRAL_TONE: Record<ReferralStatus, Tone> = { signed_up: 'info', rewarded: 'success', flagged: 'warning', rejected: 'error', reversed: 'neutral' };
export const REDEMPTION_TONE: Record<string, Tone> = { issued: 'info', used: 'success', expired: 'neutral', cancelled: 'neutral', pending_credit_note: 'warning' };
export const MESSAGE_TONE: Record<string, Tone> = { sent: 'success', blocked: 'warning', failed: 'error', pending: 'info' };

/** "+120" / "−40" (a real minus sign). */
export function signedPoints(points: number): string {
  return points > 0 ? `+${points}` : `−${Math.abs(points)}`;
}

/** A stable random id for this browser (the referral page's device check; never personal). */
export function deviceId(storage: Pick<Storage, 'getItem' | 'setItem'> | null): string | null {
  try {
    if (!storage) return null;
    const existing = storage.getItem('whin-ref-device');
    if (existing && /^[A-Za-z0-9_-]{8,100}$/.test(existing)) return existing;
    const made = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('');
    storage.setItem('whin-ref-device', made);
    return made;
  } catch {
    return null;
  }
}
