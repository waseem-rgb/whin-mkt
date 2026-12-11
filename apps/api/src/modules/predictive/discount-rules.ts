// M24-02: discount sensitivity, the pure part (WD-274).
//  - A purchase used a discount when its record says so (a discount amount above zero or a coupon /
//    discount code, from store connectors or a manual purchase). Once the company has recorded at
//    least MIN_DISCOUNTED discounted purchases, a purchase without one counts as full price.
//  - Per person (at least 2 purchases): discounted / purchases, shrunk towards the company's share
//    with weight SHRINK (beta-binomial), as High (≥ 50%), Medium (≥ 20%) or Low.
//  - Holdout: the share at a cut-off HOLDOUT_DAYS ago ranks the purchases made after it; the AUC
//    says how well it tells discounted purchases from full-price ones (0.5 = no better than chance,
//    which is what one company-wide share gives).
import { HOLDOUT_DAYS } from './clv-rules.js';
import { auc, round } from './numeric.js';

export const SHRINK = 4;
export const MIN_DISCOUNTED = 10;
export const MIN_PURCHASES = 2;
export const MIN_JUDGED = 20;
export const HIGH = 0.5;
export const MEDIUM = 0.2;

export type DealPurchase = { day: number; discounted: boolean };
export type DealHistory = { id: string; purchases: DealPurchase[] };
export type DiscountParams = { companyShare: number };
export type DiscountMetrics = { purchases: number; discounted: number; companyShare: number; holdout: { cutoff: number; days: number; judged: number; auc: number | null } };
export type DiscountRefusal = { code: 'too_few_discounted_purchases' | 'too_few_to_check'; have: number; need: number };
export type Sensitivity = { share: number; band: 'high' | 'medium' | 'low'; purchases: number; discounted: number };

/** Whether a purchase summary records a discount. */
export function usedDiscount(summary: Record<string, unknown> | null | undefined): boolean {
  if (!summary) return false;
  const amount = summary.discount ?? summary.discountAmount ?? summary.discount_total;
  if ((typeof amount === 'number' && amount > 0) || (typeof amount === 'string' && Number(amount) > 0)) return true;
  const code = summary.coupon ?? summary.discountCode ?? summary.couponCode;
  return typeof code === 'string' && code.trim().length > 0;
}

export const bandOfShare = (share: number): Sensitivity['band'] => (share >= HIGH ? 'high' : share >= MEDIUM ? 'medium' : 'low');

export function sensitivityOf(params: DiscountParams, history: DealHistory, endDay: number): Sensitivity | null {
  const purchases = history.purchases.filter((purchase) => purchase.day <= endDay);
  if (purchases.length < MIN_PURCHASES) return null;
  const discounted = purchases.filter((purchase) => purchase.discounted).length;
  const share = (discounted + SHRINK * params.companyShare) / (purchases.length + SHRINK);
  return { share: round(share, 3), band: bandOfShare(share), purchases: purchases.length, discounted };
}

const shareAt = (histories: DealHistory[], endDay: number) => {
  let total = 0;
  let discounted = 0;
  for (const history of histories) for (const purchase of history.purchases) if (purchase.day <= endDay) {
    total += 1;
    if (purchase.discounted) discounted += 1;
  }
  return { total, discounted, share: total ? discounted / total : 0 };
};

export function fitDiscount(histories: DealHistory[], endDay: number): { outcome: 'fitted'; params: DiscountParams; metrics: DiscountMetrics } | { outcome: 'refused'; refusal: DiscountRefusal } {
  const now = shareAt(histories, endDay);
  if (now.discounted < MIN_DISCOUNTED) return { outcome: 'refused', refusal: { code: 'too_few_discounted_purchases', have: now.discounted, need: MIN_DISCOUNTED } };
  const cutoff = endDay - HOLDOUT_DAYS;
  const before = shareAt(histories, cutoff);
  const pairs: { p: number; label: 0 | 1 }[] = [];
  for (const history of histories) {
    const at = sensitivityOf({ companyShare: before.share }, history, cutoff);
    if (!at) continue;
    for (const purchase of history.purchases) if (purchase.day > cutoff && purchase.day <= endDay) pairs.push({ p: at.share, label: purchase.discounted ? 1 : 0 });
  }
  const area = auc(pairs);
  if (pairs.length < MIN_JUDGED || area === null) return { outcome: 'refused', refusal: { code: 'too_few_to_check', have: pairs.length, need: MIN_JUDGED } };
  return {
    outcome: 'fitted',
    params: { companyShare: now.share },
    metrics: { purchases: now.total, discounted: now.discounted, companyShare: round(now.share, 3), holdout: { cutoff, days: HOLDOUT_DAYS, judged: pairs.length, auc: round(area, 2) } },
  };
}
