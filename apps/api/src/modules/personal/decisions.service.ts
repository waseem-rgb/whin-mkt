// M26: the decision log. Every choice the engine makes is written with its arm (personal, control,
// default), what was chosen and how long it took; the personal.outcomes loop then records, once per
// decision and after its 7-day window, the person's first purchase in that window (WD-351). The
// bandits, the discount ladders and the uplift reports read only these measured outcomes.
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type pg from 'pg';
import { registerLoop } from '../../background/loops.js';
import { Database } from '../../database/database.js';
import { OUTCOME_DAYS } from './personal-rules.js';

export type DecisionKind = 'block' | 'offer' | 'recommendation' | 'page' | 'discount';
export type DecisionInput = {
  brandId: string | null;
  kind: DecisionKind;
  subjectId: string | null;
  contactId: string | null;
  arm: 'personal' | 'control' | 'default';
  choice: string;
  channel: 'email' | 'sdk' | 'preview' | 'speed_test';
  context?: Record<string, unknown>;
  latencyMs: number;
};

const DAY_MS = 86_400_000;
const BATCH = 5000;

/** Milliseconds since a performance.now() start, rounded to microseconds. */
export const since = (start: number) => Math.round((performance.now() - start) * 1000) / 1000;

@Injectable()
export class DecisionsService implements OnModuleInit {
  private readonly logger = new Logger('Personalisation');

  constructor(@Inject(Database) private readonly database: Database) {}

  onModuleInit(): void {
    registerLoop({ name: 'personal.outcomes', everyMs: 10 * 60_000, firstAfterMs: 5 * 60_000, run: () => this.evaluateDue() });
  }

  /** Writes decisions (inside the caller's company transaction); their ids in order. */
  async log(client: pg.PoolClient, inputs: DecisionInput[], now = new Date()): Promise<string[]> {
    if (!inputs.length) return [];
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO personal.decisions (brand_id, kind, subject_id, contact_id, arm, choice, channel, context, latency_ms, decided_at)
       SELECT * FROM unnest($1::uuid[], $2::text[], $3::uuid[], $4::uuid[], $5::text[], $6::text[], $7::text[], $8::jsonb[], $9::numeric[], $10::timestamptz[])
       RETURNING id`,
      [
        inputs.map((item) => item.brandId),
        inputs.map((item) => item.kind),
        inputs.map((item) => item.subjectId),
        inputs.map((item) => item.contactId || null),
        inputs.map((item) => item.arm),
        inputs.map((item) => item.choice.slice(0, 200)),
        inputs.map((item) => item.channel),
        inputs.map((item) => JSON.stringify(item.context ?? {})),
        inputs.map((item) => item.latencyMs),
        inputs.map(() => now),
      ],
    );
    return rows.map((row) => row.id);
  }

  /** The loop: every company with decisions whose 7-day window has closed. */
  async evaluateDue(now = new Date()): Promise<number> {
    const cutoff = new Date(now.getTime() - OUTCOME_DAYS * DAY_MS);
    const { rows } = await this.database.pool.query<{ id: string }>('SELECT personal.companies_due($1) AS id', [cutoff]);
    let done = 0;
    for (const { id } of rows) {
      try {
        done += await this.evaluate(id, now);
      } catch (error) {
        this.logger.warn(`Recording decision outcomes failed: ${(error as Error).message.split('\n')[0]}`);
      }
    }
    return done;
  }

  /**
   * Records the outcome of a company's decisions whose window has closed (in batches): the first
   * purchase within 7 days after the decision, and its amount when it is in the company's currency.
   */
  async evaluate(tenantId: string, now = new Date()): Promise<number> {
    const cutoff = new Date(now.getTime() - OUTCOME_DAYS * DAY_MS);
    let total = 0;
    for (;;) {
      const changed = await this.database.inTenant(tenantId, async (client) => {
        const result = await client.query(
          `WITH due AS (
             SELECT id, contact_id, decided_at FROM personal.decisions
              WHERE evaluated_at IS NULL AND contact_id IS NOT NULL AND decided_at <= $1
              ORDER BY decided_at LIMIT ${BATCH} FOR UPDATE SKIP LOCKED),
           firsts AS (
             SELECT due.id, p.occurred_at, p.amount FROM due LEFT JOIN LATERAL (
               SELECT e.occurred_at, CASE WHEN e.currency = (SELECT currency FROM tenant.companies) THEN e.amount END AS amount
                 FROM contacts.events e
                WHERE e.contact_id = due.contact_id AND e.type = 'purchase' AND e.occurred_at > due.decided_at
                  AND e.occurred_at <= due.decided_at + make_interval(days => ${OUTCOME_DAYS})
                ORDER BY e.occurred_at LIMIT 1) p ON true)
           UPDATE personal.decisions d SET evaluated_at = $2, converted_at = f.occurred_at, revenue = CASE WHEN f.amount >= 0 THEN f.amount END
             FROM firsts f WHERE d.id = f.id`,
          [cutoff, now],
        );
        return result.rowCount ?? 0;
      });
      total += changed;
      if (changed < BATCH) return total;
    }
  }
}
