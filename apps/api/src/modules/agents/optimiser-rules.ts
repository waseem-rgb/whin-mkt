// M29-02: the Optimisation agent's rules (pure, WD-425). From the company's own figures:
//  - losers: active practice ad campaigns that spent in the last 7 days with no result, or whose
//    cost per result is over twice the median of the campaigns with results (at least 3 of them);
//  - one budget shift from the weakest to the strongest practice ad campaign with results, both
//    with a spend cap (pacing raises a budget only under a cap, and an undo raises the weak one): the
//    smaller of 20 % of the weak one's daily budget and the pacing raise limit of the strong one,
//    in whole units (the total stays the same);
//  - weak subject lines: draft or scheduled emails whose subject shares at least a third of its
//    words with a past subject that was opened by under 15 % of at least 50 people.
import { tokens } from '../studio/studio-memory.js';

export const LOSER_FACTOR = 2;
export const MIN_WITH_RESULTS = 3;
export const SHIFT_SHARE = 0.2;
export const LOW_OPEN_RATE = 0.15;
export const MIN_SENT = 50;
export const SIMILAR = 1 / 3;
export const MAX_PAUSES = 3;
export const MAX_REWRITES = 3;

/** `raisable`: its budget may go up (it has a spend cap: a WHIN campaign with a budget and an end). */
export type AdFigures = { id: string; name: string; dailyCents: number | null; spend7Cents: number; results7: number; raisable?: boolean };
export type Loser = AdFigures & { why: 'no_results' | 'costly'; costPerResultCents: number | null; medianCents: number | null };

const median = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle]! : Math.round((sorted[middle - 1]! + sorted[middle]!) / 2);
};

const cpr = (campaign: AdFigures) => (campaign.results7 > 0 ? Math.round(campaign.spend7Cents / campaign.results7) : null);

/** The losers to pause, worst first (at most MAX_PAUSES). */
export function losers(campaigns: AdFigures[]): Loser[] {
  const withResults = campaigns.filter((campaign) => campaign.results7 > 0 && campaign.spend7Cents > 0);
  const middle = withResults.length >= MIN_WITH_RESULTS ? median(withResults.map((campaign) => cpr(campaign)!)) : null;
  const out: Loser[] = [];
  for (const campaign of campaigns) {
    if (campaign.spend7Cents <= 0) continue;
    if (campaign.results7 === 0) out.push({ ...campaign, why: 'no_results', costPerResultCents: null, medianCents: middle });
    else if (middle !== null && cpr(campaign)! > LOSER_FACTOR * middle) out.push({ ...campaign, why: 'costly', costPerResultCents: cpr(campaign), medianCents: middle });
  }
  return out.sort((a, b) => (a.why === b.why ? (b.costPerResultCents ?? b.spend7Cents) - (a.costPerResultCents ?? a.spend7Cents) : a.why === 'no_results' ? -1 : 1)).slice(0, MAX_PAUSES);
}

export type Shift = { from: AdFigures; to: AdFigures; amountCents: number; fromCpr: number; toCpr: number };

/** One shift from the weakest to the strongest campaign with results and a budget (or null). */
export function budgetShift(campaigns: AdFigures[], maxRaisePercent: number, skip: Set<string> = new Set()): Shift | null {
  const ranked = campaigns
    .filter((campaign) => !skip.has(campaign.id) && campaign.raisable !== false && campaign.dailyCents !== null && campaign.dailyCents > 0 && campaign.results7 > 0 && campaign.spend7Cents > 0)
    .map((campaign) => ({ campaign, cpr: cpr(campaign)! }))
    .sort((a, b) => a.cpr - b.cpr);
  if (ranked.length < 2) return null;
  const strong = ranked[0]!;
  const weak = ranked[ranked.length - 1]!;
  if (weak.cpr <= strong.cpr) return null;
  const amount = Math.floor(Math.min(weak.campaign.dailyCents! * SHIFT_SHARE, (strong.campaign.dailyCents! * maxRaisePercent) / 100) / 100) * 100;
  if (amount < 100 || weak.campaign.dailyCents! - amount < 100) return null;
  return { from: weak.campaign, to: strong.campaign, amountCents: amount, fromCpr: weak.cpr, toCpr: strong.cpr };
}

export type PastSubject = { subject: string; sent: number; opened: number };
export type PlannedEmail = { sendId: string; templateId: string; name: string; subject: string; status: string };
export type WeakSubject = PlannedEmail & { like: string; likeOpenRate: number; rewrite: string };

/** Share of the planned subject's words found in the past subject. */
export function likeness(a: string, b: string): number {
  const mine = new Set(tokens(a));
  if (!mine.size) return 0;
  const theirs = new Set(tokens(b));
  let shared = 0;
  for (const word of mine) if (theirs.has(word)) shared += 1;
  return shared / mine.size;
}

/** A plainer, shorter, personal subject (deterministic). */
export function rewriteSubject(subject: string): string {
  let text = subject.replace(/!{2,}/g, '!').replace(/\s+/g, ' ').trim();
  // Shouting words become plain words.
  text = text.replace(/\b[A-Z]{4,}\b/g, (word) => word.charAt(0) + word.slice(1).toLowerCase());
  if (text.length > 45) {
    const cut = text.slice(0, 45);
    text = (cut.includes(' ') ? cut.slice(0, cut.lastIndexOf(' ')) : cut).replace(/[\s,:;-]+$/, '');
  }
  if (!/\{\{\s*first_name/.test(text)) text = `{{first_name|There}}, ${text.charAt(0).toLowerCase()}${text.slice(1)}`;
  return text === subject ? `${text} – just for you` : text;
}

/** Planned emails whose subject looks like a past low-open subject (at most MAX_REWRITES). */
export function weakSubjects(planned: PlannedEmail[], past: PastSubject[]): WeakSubject[] {
  const low = past.filter((one) => one.sent >= MIN_SENT && one.opened / one.sent < LOW_OPEN_RATE);
  const out: WeakSubject[] = [];
  const seen = new Set<string>();
  for (const email of planned) {
    if (!email.subject.trim() || seen.has(email.templateId)) continue;
    let best: { past: PastSubject; score: number } | null = null;
    for (const one of low) {
      const score = likeness(email.subject, one.subject);
      if (score >= SIMILAR && (!best || score > best.score)) best = { past: one, score };
    }
    if (!best) continue;
    seen.add(email.templateId);
    out.push({ ...email, like: best.past.subject, likeOpenRate: Math.round((best.past.opened / best.past.sent) * 1000) / 1000, rewrite: rewriteSubject(email.subject) });
    if (out.length >= MAX_REWRITES) break;
  }
  return out;
}
