// M19-03: the event log. publish() writes one event per customer action (the database triggers
// publish what the contact timeline, leads and provider events record); subscribers register by
// name and get each event of a company at least once and in order. A failing subscriber waits
// (back-off) and tries the same event again, without holding up other subscribers or companies.
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../database/database.js';
import { CountryPacksService } from '../modules/country-packs/country-packs.service.js';
import { privacyOf } from '../modules/country-packs/pack-types.js';
import { backoffMs } from '../background/jobs.js';
import { registerLoop } from '../background/loops.js';

export type LoggedEvent = {
  seq: string;
  tenantId: string;
  name: string;
  contactId: string | null;
  properties: Record<string, unknown>;
  source: string;
  consent: Record<string, string>;
  occurredAt: Date;
  recordedAt: Date;
};

export type PublishInput = {
  name: string;
  contactId?: string | null;
  properties?: Record<string, unknown>;
  source: string;
  occurredAt?: Date;
};

/** M21-06 fix round 1: work to run once the delivery's transaction has committed. */
export type DeliveryHooks = {
  /**
   * Runs after the delivery commits, only if this event's handling was kept (not rolled back), and
   * once: an event retried after a failure queues its work again on the try that succeeds.
   */
  afterCommit(work: () => void | Promise<void>): void;
};

export type Subscriber = {
  /** Lower-case name, e.g. "journeys"; its place is kept per company under this name. */
  name: string;
  /** Runs inside the company's transaction; throwing stops this subscriber for this company until the retry. */
  handle: (event: LoggedEvent, client: pg.PoolClient, hooks: DeliveryHooks) => Promise<void>;
};

const subscribers = new Map<string, Subscriber>();

export function registerSubscriber(subscriber: Subscriber): void {
  if (!/^[a-z][a-z0-9_.-]{1,79}$/.test(subscriber.name)) throw new Error(`Bad subscriber name: ${subscriber.name}`);
  subscribers.set(subscriber.name, subscriber);
}

export function registeredSubscribers(): Subscriber[] {
  return [...subscribers.values()];
}

const NAME = /^[a-z][a-z0-9_.]{1,79}$/;
const BATCH = 200;

type EventRow = {
  seq: string; tenant_id: string; tx: string; name: string; contact_id: string | null; properties: Record<string, unknown>; source: string;
  consent: Record<string, string>; occurred_at: Date; recorded_at: Date;
};

export type DeliveryResult = { delivered: number; failed: number };

@Injectable()
export class EventLogService implements OnModuleInit {
  private readonly logger = new Logger('EventLog');

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(CountryPacksService) private readonly packs: CountryPacksService,
  ) {}

  onModuleInit(): void {
    registerLoop({ name: 'eventlog.deliver', everyMs: 1_000, firstAfterMs: 4_000, run: () => this.deliver() });
    registerLoop({ name: 'eventlog.retention', everyMs: 24 * 60 * 60_000, firstAfterMs: 5 * 60_000, leaseMs: 60 * 60_000, run: () => this.purgeOld() });
  }

  /** Writes one event in the caller's company transaction. Returns its sequence number. */
  async publish(client: pg.PoolClient, tenantId: string, event: PublishInput): Promise<string> {
    if (!NAME.test(event.name)) throw new Error(`Bad event name: ${event.name}`);
    const { rows } = await client.query<{ seq: string }>('SELECT eventlog.publish($1, $2, $3, $4, $5, $6) AS seq', [
      tenantId,
      event.name,
      event.contactId ?? null,
      JSON.stringify(event.properties ?? {}),
      event.source,
      event.occurredAt ?? null,
    ]);
    return rows[0]!.seq;
  }

  /** One round for every company with events for a subscriber (the eventlog.deliver loop). */
  async deliver(only?: string[], now = new Date()): Promise<DeliveryResult> {
    const names = only ?? registeredSubscribers().map((subscriber) => subscriber.name);
    const total: DeliveryResult = { delivered: 0, failed: 0 };
    if (!names.length) return total;
    const { rows } = await this.database.pool.query<{ id: string }>('SELECT eventlog.companies_with_events($1::text[], $2) AS id', [names, now]);
    for (const { id } of rows) {
      for (const name of names) {
        try {
          const result = await this.deliverCompany(id, name, now);
          total.delivered += result.delivered;
          total.failed += result.failed;
        } catch (error) {
          // A company that cannot be read now (e.g. switched off) never stops the others.
          this.logger.warn(`Delivery to ${name} failed: ${(error as Error).message.split('\n')[0]}`);
        }
      }
    }
    return total;
  }

  /** Delivers the next batch of one company's events to one subscriber. */
  async deliverCompany(tenantId: string, name: string, now = new Date()): Promise<DeliveryResult> {
    const subscriber = subscribers.get(name);
    if (!subscriber) return { delivered: 0, failed: 0 };
    // Work queued by handlers whose event was kept; run only after the transaction commits.
    const committed: (() => void | Promise<void>)[] = [];
    const result = await this.database.inTenant(tenantId, async (client) => {
      await client.query('INSERT INTO eventlog.cursors (tenant_id, subscriber) VALUES ($1, $2) ON CONFLICT DO NOTHING', [tenantId, name]);
      const cursor = (
        await client.query<{ last_tx: string; last_seq: string; failures: number; retry_at: Date | null }>(
          'SELECT last_tx::text, last_seq, failures, retry_at FROM eventlog.cursors WHERE subscriber = $1 FOR UPDATE SKIP LOCKED',
          [name],
        )
      ).rows[0];
      // Another process is delivering this company to this subscriber, or it waits to retry.
      if (!cursor || (cursor.retry_at && cursor.retry_at > now)) return { delivered: 0, failed: 0 };
      const { rows } = await client.query<EventRow>(
        `SELECT seq, tenant_id, tx::text, name, contact_id, properties, source, consent, occurred_at, recorded_at FROM eventlog.events
          WHERE (tx, seq) > ($1::xid8, $2::bigint) AND tx < pg_snapshot_xmin(pg_current_snapshot())
          ORDER BY tx, seq LIMIT ${BATCH}`,
        [cursor.last_tx, cursor.last_seq],
      );
      let last: EventRow | null = null;
      let delivered = 0;
      let error: string | null = null;
      for (const row of rows) {
        const queued: (() => void | Promise<void>)[] = [];
        await client.query('SAVEPOINT eventlog_delivery');
        try {
          await subscriber.handle(toEvent(row), client, { afterCommit: (work) => void queued.push(work) });
          await client.query('RELEASE SAVEPOINT eventlog_delivery');
          committed.push(...queued);
        } catch (failure) {
          await client.query('ROLLBACK TO SAVEPOINT eventlog_delivery');
          error = ((failure as Error)?.message ?? String(failure)).split('\n')[0]!.slice(0, 500);
          break;
        }
        last = row;
        delivered += 1;
      }
      if (error !== null) {
        const failures = cursor.failures + 1;
        this.logger.warn(`Subscriber ${name} failed on an event (try ${failures}): ${error}`);
        await client.query(
          `UPDATE eventlog.cursors SET last_tx = coalesce($2::xid8, last_tx), last_seq = coalesce($3::bigint, last_seq), delivered = delivered + $4,
                  failures = $5, last_error = $6, retry_at = $7, updated_at = now() WHERE subscriber = $1`,
          [name, last?.tx ?? null, last?.seq ?? null, delivered, failures, error, new Date(now.getTime() + backoffMs(failures))],
        );
        return { delivered, failed: 1 };
      }
      if (last) {
        await client.query(
          `UPDATE eventlog.cursors SET last_tx = $2::xid8, last_seq = $3, delivered = delivered + $4, failures = 0, last_error = NULL, retry_at = NULL, updated_at = now() WHERE subscriber = $1`,
          [name, last.tx, last.seq, delivered],
        );
      } else if (cursor.retry_at) {
        await client.query('UPDATE eventlog.cursors SET retry_at = NULL, updated_at = now() WHERE subscriber = $1', [name]);
      }
      return { delivered, failed: 0 };
    });
    for (const work of committed) {
      try {
        await work();
      } catch (error) {
        this.logger.warn(`After-commit work of ${name} failed: ${(error as Error).message.split('\n')[0]}`);
      }
    }
    return result;
  }

  /** A company's events after a sequence number (newest last), e.g. for a person's activity. */
  async list(client: pg.PoolClient, options: { contactId?: string; limit?: number } = {}): Promise<LoggedEvent[]> {
    const limit = Math.min(Math.max(options.limit ?? 100, 1), 500);
    const { rows } = await client.query<EventRow>(
      `SELECT seq, tenant_id, tx::text, name, contact_id, properties, source, consent, occurred_at, recorded_at FROM eventlog.events
        WHERE ($1::uuid IS NULL OR contact_id = $1) ORDER BY seq DESC LIMIT ${limit}`,
      [options.contactId ?? null],
    );
    return rows.reverse().map(toEvent);
  }

  /** Platform admins: each subscriber's progress over all companies (counts only). */
  async subscriberHealth() {
    const { rows } = await this.database.pool.query<{ subscriber: string; companies: string; delivered: string | null; failing: string; last_error: string | null; last_delivery: Date | null }>(
      'SELECT * FROM eventlog.subscriber_health()',
    );
    const items = rows.map((row) => ({
      name: row.subscriber,
      companies: Number(row.companies),
      delivered: Number(row.delivered ?? 0),
      failing: Number(row.failing),
      lastError: row.last_error,
      lastDeliveryAt: row.last_delivery?.toISOString() ?? null,
    }));
    for (const subscriber of registeredSubscribers()) {
      if (!items.some((item) => item.name === subscriber.name)) items.push({ name: subscriber.name, companies: 0, delivered: 0, failing: 0, lastError: null, lastDeliveryAt: null });
    }
    return items.sort((a, b) => a.name.localeCompare(b.name));
  }

  /**
   * M19 fix round 1: how long (seconds) the oldest open write transaction in this database has been
   * running (null: none). Delivery waits for it: events written after it started are delivered only
   * once it ends.
   */
  async oldestOpenTransactionSeconds(): Promise<number | null> {
    const { rows } = await this.database.pool.query<{ seconds: number | null }>('SELECT eventlog.oldest_open_transaction_seconds() AS seconds');
    return rows[0]?.seconds ?? null;
  }

  /** Erasure: the person's events keep their name and time only. */
  async erase(client: pg.PoolClient, contactId: string): Promise<number> {
    const { rowCount } = await client.query(
      `UPDATE eventlog.events SET properties = '{"erased": true}'::jsonb, consent = '{}'::jsonb WHERE contact_id = $1 AND properties <> '{"erased": true}'::jsonb`,
      [contactId],
    );
    return rowCount ?? 0;
  }

  /** Retention: each company's events older than its country pack's limit are removed. */
  async purgeOld(): Promise<number> {
    const days: Record<string, number> = {};
    for (const pack of this.packs.all().values()) {
      const limit = privacyOf(pack).eventRetentionDays;
      if (typeof limit === 'number' && limit > 0) days[pack.code] = limit;
    }
    const { rows } = await this.database.pool.query<{ removed: string }>('SELECT eventlog.purge_old($1::jsonb) AS removed', [JSON.stringify(days)]);
    return Number(rows[0]?.removed ?? 0);
  }
}

function toEvent(row: EventRow): LoggedEvent {
  return {
    seq: String(row.seq),
    tenantId: row.tenant_id,
    name: row.name,
    contactId: row.contact_id,
    properties: row.properties,
    source: row.source,
    consent: row.consent,
    occurredAt: row.occurred_at,
    recordedAt: row.recorded_at,
  };
}
