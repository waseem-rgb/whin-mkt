// M19-04: a shared cache in front of the hottest read (a person's profile summary). Consent for the
// Compliance guard is never cached (fix round 1): it is always read from the database.
// Redis when REDIS_URL is set; otherwise (tests, local without Redis, or Redis down) every read goes
// to the database, so the answers are the same with or without it. Keys always start with the
// company id. A change to a contact or its consent clears that person's keys at once: the database
// announces it (NOTIFY mkt_cache, sent when the change commits) and every process clears the keys.
import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import pg from 'pg';
import { APP_CONFIG } from '../config.module.js';
import type { AppConfig } from '../config.js';
import { RedisClient } from './redis-client.js';

/** The store behind the cache (Redis, or an in-memory one in tests). */
export interface CacheStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlMs: number): Promise<void>;
  del(keys: string[]): Promise<void>;
}

export class RedisStore implements CacheStore {
  constructor(private readonly client: RedisClient) {}
  async get(key: string) {
    return (await this.client.command('GET', key)) as string | null;
  }
  async set(key: string, value: string, ttlMs: number) {
    await this.client.command('SET', key, value, 'PX', Math.max(1, Math.round(ttlMs)));
  }
  async del(keys: string[]) {
    if (keys.length) await this.client.command('DEL', ...keys);
  }
}

/** Tests: the same behaviour as Redis, in this process. */
export class MemoryStore implements CacheStore {
  readonly entries = new Map<string, { value: string; until: number }>();
  async get(key: string) {
    const entry = this.entries.get(key);
    if (!entry || entry.until < Date.now()) return null;
    return entry.value;
  }
  async set(key: string, value: string, ttlMs: number) {
    this.entries.set(key, { value, until: Date.now() + ttlMs });
  }
  async del(keys: string[]) {
    for (const key of keys) this.entries.delete(key);
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DOWN_FOR_MS = 5_000;
export const CACHE_CHANNEL = 'mkt_cache';

/**
 * The keys of one person (cleared together when the person or their consent changes). "consent" is
 * no longer written (fix round 1) but is still cleared, for keys an older release left behind.
 */
export const CONTACT_KEYS = ['profile', 'consent'] as const;

@Injectable()
export class CacheService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Cache');
  private store: CacheStore | null = null;
  private redis: RedisClient | null = null;
  private downUntil = 0;
  /** The longest time-to-live asked for: after a failed clear the cache stays off this long. */
  private longestTtlMs = DOWN_FOR_MS;
  /** Fills in progress per key; a clear marks them stale so they do not store an old value. */
  private readonly filling = new Map<string, Set<{ stale: boolean }>>();
  private listener: pg.Client | null = null;
  private stopped = false;
  readonly stats = { hits: 0, misses: 0, errors: 0 };

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  async onModuleInit(): Promise<void> {
    const url = this.config.redisUrl;
    if (!url || process.env.NODE_ENV === 'test' || process.env.VITEST) return;
    this.redis = new RedisClient(url);
    await this.use(new RedisStore(this.redis));
  }

  async onModuleDestroy(): Promise<void> {
    this.stopped = true;
    this.redis?.close();
    await this.listener?.end().catch(() => undefined);
  }

  /** Puts a store in place (Redis at start; tests give an in-memory one) and listens for changes. */
  async use(store: CacheStore | null): Promise<void> {
    this.store = store;
    this.downUntil = 0;
    if (store && !this.listener) await this.listen();
  }

  get enabled(): boolean {
    return this.store !== null;
  }

  /** The cached value, or `load()` (stored for `ttlMs`). Any cache failure falls back to `load()`. */
  async wrap<T>(tenantId: string, key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
    const store = this.available();
    if (!store) return load();
    const full = keyOf(tenantId, key);
    try {
      const cached = await store.get(full);
      if (cached !== null) {
        this.stats.hits += 1;
        return JSON.parse(cached) as T;
      }
    } catch (error) {
      this.failed(error);
      return load();
    }
    this.stats.misses += 1;
    this.longestTtlMs = Math.max(this.longestTtlMs, ttlMs);
    // M19 fix round 1: a clear that arrives while this value is read from the database means the
    // value may already be old: it is returned but not stored.
    const fill = { stale: false };
    const fills = this.filling.get(full) ?? new Set();
    fills.add(fill);
    this.filling.set(full, fills);
    try {
      const value = await load();
      if (!fill.stale && this.available() === store) {
        try {
          await store.set(full, JSON.stringify(value), ttlMs);
        } catch (error) {
          this.failed(error);
        }
      }
      return value;
    } finally {
      fills.delete(fill);
      if (!fills.size) this.filling.delete(full);
    }
  }

  /** M24-04: clears a company's cached reads by key (e.g. a forecast after a new fit). */
  async clear(tenantId: string, keys: string[]): Promise<void> {
    const full = keys.map((key) => keyOf(tenantId, key));
    for (const key of full) for (const fill of this.filling.get(key) ?? []) fill.stale = true;
    const store = this.store;
    if (!store || !full.length) return;
    try {
      await store.del(full);
    } catch (error) {
      this.failed(error, this.longestTtlMs);
    }
  }

  /** Clears a person's cached reads (profile, consent) in that company. */
  async clearContact(tenantId: string, contactId: string): Promise<void> {
    const keys = CONTACT_KEYS.map((kind) => keyOf(tenantId, `contact:${contactId}:${kind}`));
    for (const key of keys) for (const fill of this.filling.get(key) ?? []) fill.stale = true;
    const store = this.store;
    if (!store) return;
    try {
      await store.del(keys);
    } catch (error) {
      // The old value may still be in the store: do not read from it until it has run out.
      this.failed(error, this.longestTtlMs);
    }
  }

  private available(): CacheStore | null {
    if (!this.store || Date.now() < this.downUntil) return null;
    return this.store;
  }

  private failed(error: unknown, offForMs = DOWN_FOR_MS): void {
    this.stats.errors += 1;
    if (Date.now() >= this.downUntil) this.logger.warn(`Cache not reachable, reading from the database: ${(error as Error).message}`);
    this.downUntil = Math.max(this.downUntil, Date.now() + offForMs);
  }

  /** LISTEN for "<company>:<contact>" from the database triggers; reconnects after a drop. */
  private async listen(): Promise<void> {
    const client = new pg.Client({ connectionString: this.config.databaseAppUrl });
    client.on('notification', (message) => {
      const [tenant, contact] = (message.payload ?? '').split(':');
      if (tenant && contact && UUID.test(tenant) && UUID.test(contact)) void this.clearContact(tenant, contact);
    });
    client.on('error', () => undefined);
    client.on('end', () => {
      this.listener = null;
      if (this.stopped) return;
      // Changes may have been missed while not listening: skip the cache until anything stored
      // before the drop has run out.
      this.downUntil = Math.max(this.downUntil, Date.now() + this.longestTtlMs);
      setTimeout(() => void this.listen().catch(() => undefined), 1_000).unref();
    });
    await client.connect();
    await client.query(`LISTEN ${CACHE_CHANNEL}`);
    this.listener = client;
  }
}

export function keyOf(tenantId: string, key: string): string {
  if (!UUID.test(tenantId)) throw new Error('A cache key needs the company id');
  return `mkt:${tenantId}:${key}`;
}
