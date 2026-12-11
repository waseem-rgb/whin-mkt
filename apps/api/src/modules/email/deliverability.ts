// M20-14: deliverability rules, with no database (unit-tested in deliverability-rules.test.ts).
// - Rates over the last 7 days per email set-up (a brand's provider): sent = delivered + bounced
//   messages the provider reported; the complaint and hard-bounce rates are of sent (WD-314).
// - Thresholds: complaints 0.1 % warning, 0.3 % pause; hard bounces 2 % warning, 5 % pause. A pause
//   needs at least MIN_VOLUME sent in the window (a handful of messages proves nothing).
// - Mailbox-provider reputation: Google Postmaster Tools (high, medium, low, bad) and Microsoft
//   SNDS (green, yellow, red). The practice feed is steady per domain and day and follows the
//   brand's own rates (a brand over the pause line reads "bad" / "red").
import { createHash } from 'node:crypto';

export const THRESHOLDS = {
  complaints: { warn: 0.001, pause: 0.003 },
  hardBounces: { warn: 0.02, pause: 0.05 },
} as const;
/** Fewer messages than this in the window: the rates are shown but never pause sending. */
export const MIN_VOLUME = 200;
export const WINDOW_DAYS = 7;

export type Level = 'ok' | 'warn' | 'pause';
export type Counts = { sent: number; delivered: number; hardBounces: number; softBounces: number; complaints: number };
export type Assessment = {
  counts: Counts;
  deliveredRate: number | null;
  hardBounceRate: number | null;
  complaintRate: number | null;
  hardBounceLevel: Level;
  complaintLevel: Level;
  enoughVolume: boolean;
  /** Why promotional email should pause now, or null. Complaints win when both are over. */
  pauseFor: 'complaints' | 'hard_bounces' | null;
};

const levelOf = (rate: number | null, limits: { warn: number; pause: number }): Level => (rate === null ? 'ok' : rate >= limits.pause ? 'pause' : rate >= limits.warn ? 'warn' : 'ok');
const ratio = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100_000) / 100_000 : null);

export function assess(counts: Counts): Assessment {
  const complaintRate = ratio(counts.complaints, counts.sent);
  const hardBounceRate = ratio(counts.hardBounces, counts.sent);
  const complaintLevel = levelOf(complaintRate, THRESHOLDS.complaints);
  const hardBounceLevel = levelOf(hardBounceRate, THRESHOLDS.hardBounces);
  const enoughVolume = counts.sent >= MIN_VOLUME;
  const pauseFor = !enoughVolume ? null : complaintLevel === 'pause' ? 'complaints' : hardBounceLevel === 'pause' ? 'hard_bounces' : null;
  return { counts, deliveredRate: ratio(counts.delivered, counts.sent), hardBounceRate, complaintRate, hardBounceLevel, complaintLevel, enoughVolume, pauseFor };
}

export type GoogleReputation = 'high' | 'medium' | 'low' | 'bad';
export type MicrosoftReputation = 'green' | 'yellow' | 'red';
export type Reputation = { source: 'practice'; google: GoogleReputation; microsoft: MicrosoftReputation };

/** The practice reputation feed for a sending domain on a day. */
export function practiceReputation(domain: string, day: string, assessment: Pick<Assessment, 'complaintLevel' | 'hardBounceLevel'>): Reputation {
  const worst: Level = [assessment.complaintLevel, assessment.hardBounceLevel].includes('pause') ? 'pause' : [assessment.complaintLevel, assessment.hardBounceLevel].includes('warn') ? 'warn' : 'ok';
  if (worst === 'pause') return { source: 'practice', google: 'bad', microsoft: 'red' };
  if (worst === 'warn') return { source: 'practice', google: 'low', microsoft: 'yellow' };
  const seed = createHash('sha256').update(`${domain.toLowerCase()}:${day}`).digest();
  return { source: 'practice', google: seed[0]! % 4 === 0 ? 'medium' : 'high', microsoft: 'green' };
}

/** The window's start: 7 days back, or the last resume when that is later (a resume starts afresh). */
export function windowStart(now: Date, resumedAt: Date | null): Date {
  const start = new Date(now.getTime() - WINDOW_DAYS * 86_400_000);
  return resumedAt && resumedAt.getTime() > start.getTime() ? resumedAt : start;
}

/** Only promotional email pauses; transactional and service email keep going. */
export function pausesCategory(category: string): boolean {
  return category === 'promotional' || category === 'marketing';
}
