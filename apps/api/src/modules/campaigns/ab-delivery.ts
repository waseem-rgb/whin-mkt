// M27-01: how a REAL A/B test reaches people. The experiments module (M27) provides it and plugs it
// into AbTestsService at start-up (useRealDelivery), so the campaigns module does not depend on the
// sending modules. Every call runs inside the A/B scheduler's company transaction.
import type pg from 'pg';
import type { VariantResult } from './ab-results.js';
import type { AbChannel, Variant } from './ab-rules.js';

/** The facts of a test the delivery needs. */
export type RealTest = {
  id: string;
  campaignId: string;
  name: string;
  channel: AbChannel;
  testPercent: string;
  waitHours: number;
  variants: Variant[];
  /** The test group's send moment (send-time tests: each variant's own, in variants[].sendAt as UTC). */
  startsAt: Date;
  /** UTC send moment per variant label (send-time tests); otherwise every variant goes at startsAt. */
  sendAtUtc: Record<string, Date>;
};

export type MeasuredResult = VariantResult & { queued: number; skipped: number; failed: number; unsubscribes: number };

export interface AbRealDelivery {
  /** Why this campaign cannot really send on this channel (no brand, channel not set up), or null. */
  refusal(client: pg.PoolClient, brandId: string | null, channel: AbChannel): Promise<string | null>;
  /** Lists the audience once and queues the test group's messages; returns the people listed and per variant. */
  start(client: pg.PoolClient, test: RealTest & { brandId: string; segmentIds: string[] }, now: Date): Promise<{ audience: number; perVariant: number[]; rest: number }>;
  /** The measured figures per variant of the test group. */
  measured(client: pg.PoolClient, test: Pick<RealTest, 'id' | 'channel' | 'waitHours' | 'variants'>): Promise<MeasuredResult[]>;
  /**
   * Queues the winner for the rest: the campaign's reachable audience listed again now (people who
   * withdrew consent meanwhile drop out) minus everyone already messaged in this test; returns how many.
   */
  queueRest(client: pg.PoolClient, test: Pick<RealTest, 'id' | 'channel'> & { brandId: string; segmentIds: string[] }, winner: string, at: Date): Promise<number>;
  /** The rest's progress (queued, sent, skipped, failed). */
  restProgress(client: pg.PoolClient, testId: string): Promise<{ queued: number; sent: number; skipped: number; failed: number } | null>;
  /** Stops what has not gone yet (the test or its campaign ended). */
  cancel(client: pg.PoolClient, testId: string, why: string): Promise<number>;
}
