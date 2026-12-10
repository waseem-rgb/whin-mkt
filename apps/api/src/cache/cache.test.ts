// M19-04: the cache in front of profile reads (consent is never cached, fix round 1): same answers with or without it,
// cleared at once by a change, keys per company, and reads go to the database when it fails.
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Database } from '../database/database.js';
import { asAdmin, createTestApp, RecordingMailer, signedIn } from '../../test/test-app.js';
import { DESERT_BLOOM_ID, DESERT_OWNER, LOTUS_ID, LOTUS_OWNER } from '../../test/sample-data.js';
import { ConsentService } from '../modules/contacts/consent.service.js';
import { ContactProfileService } from '../modules/contacts/contact-profile.service.js';
import { CacheService, type CacheStore, keyOf, MemoryStore } from './cache.service.js';
import { parse, RedisClient } from './redis-client.js';

class BrokenStore implements CacheStore {
  async get(): Promise<string | null> {
    throw new Error('connection refused');
  }
  async set(): Promise<void> {
    throw new Error('connection refused');
  }
  async del(): Promise<void> {
    throw new Error('connection refused');
  }
}

/** Waits (up to 3 s) until the check passes: the clear arrives when the change commits. */
async function eventually(check: () => boolean | Promise<boolean>) {
  for (let i = 0; i < 60; i++) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('timed out');
}

describe('cache for profiles and consent (M19-04)', () => {
  const mailer = new RecordingMailer();
  let app: INestApplication;
  let cache: CacheService;
  let profiles: ContactProfileService;
  let database: Database;
  let store: MemoryStore;
  let contact: string;

  beforeAll(async () => {
    app = await createTestApp(mailer);
    cache = app.get(CacheService);
    profiles = app.get(ContactProfileService);
    database = app.get(Database);
  });
  afterAll(async () => {
    await cache.use(null);
    await app.close();
  });
  beforeEach(async () => {
    store = new MemoryStore();
    await cache.use(store);
    contact = (
      await asAdmin((db) =>
        db.query<{ id: string }>(
          `INSERT INTO contacts.contacts (tenant_id, display_name, email, city, brand_ids) VALUES ($1, 'Cache Test', $2, 'Pune', (SELECT coalesce(array_agg(id), '{}') FROM tenant.brands WHERE tenant_id = $1)) RETURNING id`,
          [LOTUS_ID, `cache-${randomUUID().slice(0, 8)}@example.test`],
        ),
      )
    ).rows[0]!.id;
  });

  it('keys always carry the company; a key without one is refused', () => {
    expect(keyOf(LOTUS_ID, 'contact:x:profile')).toBe(`mkt:${LOTUS_ID}:contact:x:profile`);
    expect(() => keyOf('', 'contact:x:profile')).toThrow();
  });

  it('the profile is read once, then from the cache; a change to the contact clears it at once', async () => {
    const first = await profiles.summary(LOTUS_ID, contact);
    expect(first).toMatchObject({ id: contact, displayName: 'Cache Test', erased: false });
    expect(store.entries.has(keyOf(LOTUS_ID, `contact:${contact}:profile`))).toBe(true);
    const hits = cache.stats.hits;
    expect(await profiles.summary(LOTUS_ID, contact)).toEqual(first);
    expect(cache.stats.hits).toBe(hits + 1);

    await database.inTenant(LOTUS_ID, (client) => client.query(`UPDATE contacts.contacts SET display_name = 'Cache Renamed' WHERE id = $1`, [contact]));
    await eventually(() => !store.entries.has(keyOf(LOTUS_ID, `contact:${contact}:profile`)));
    expect((await profiles.summary(LOTUS_ID, contact))?.displayName).toBe('Cache Renamed');
  });

  it('fix 3: consent for the Compliance guard is never cached; a new consent record is seen at once', async () => {
    const consent = app.get(ConsentService);
    const before = await consent.forCompliance(LOTUS_ID, contact, 'email');
    expect(before.consents.find((item) => item.purpose === 'email')).toBeUndefined();
    expect(store.entries.has(keyOf(LOTUS_ID, `contact:${contact}:consent`))).toBe(false);
    await asAdmin((db) => db.query(`INSERT INTO contacts.consent_records (tenant_id, contact_id, purpose, status, source, occurred_at) VALUES ($1, $2, 'email', 'given', 'form', now())`, [LOTUS_ID, contact]));
    // No wait for the clear: the very next read sees it.
    const after = await consent.forCompliance(LOTUS_ID, contact, 'email');
    expect(after.consents).toEqual(expect.arrayContaining([{ purpose: 'email', status: 'given' }, { purpose: 'marketing', status: 'given' }]));
    // The profile shows the same consent (once its cached copy is cleared).
    await eventually(async () => (await profiles.summary(LOTUS_ID, contact))?.consent.email === 'given');
  });

  it('fix 3: a clear that arrives while a value is being read stops that value from being stored', async () => {
    const key = `contact:${contact}:profile`;
    let finish!: (value: string) => void;
    const reading = cache.wrap(LOTUS_ID, key, 60_000, () => new Promise<string>((resolve) => (finish = resolve)));
    await new Promise((resolve) => setTimeout(resolve, 20));
    await cache.clearContact(LOTUS_ID, contact);
    finish('old value');
    expect(await reading).toBe('old value');
    expect(store.entries.has(keyOf(LOTUS_ID, key))).toBe(false);
    // Without a clear in between, the value is stored.
    expect(await cache.wrap(LOTUS_ID, key, 60_000, async () => 'new value')).toBe('new value');
    expect(store.entries.has(keyOf(LOTUS_ID, key))).toBe(true);
  });

  it('fix 3: when a clear fails, the cache is not read again until the old value has run out', async () => {
    const key = `contact:${contact}:profile`;
    expect(await cache.wrap(LOTUS_ID, key, 60_000, async () => 'old')).toBe('old');
    const failingDel = Object.assign(store, { del: async () => { throw new Error('connection reset'); } });
    await cache.clearContact(LOTUS_ID, contact);
    // The store still holds "old", but reads go to the database for the whole time-to-live.
    expect(await cache.wrap(LOTUS_ID, key, 60_000, async () => 'fresh')).toBe('fresh');
    const realNow = Date.now;
    try {
      Date.now = () => realNow() + 30_000;
      expect(await cache.wrap(LOTUS_ID, key, 60_000, async () => 'fresh')).toBe('fresh');
      Date.now = () => realNow() + 61_000;
      expect(cache.enabled && (cache as unknown as { available(): unknown }).available()).toBe(failingDel);
    } finally {
      Date.now = realNow;
    }
  });

  it('a cached answer is never served to another company', async () => {
    expect(await profiles.summary(LOTUS_ID, contact)).not.toBeNull();
    expect(await profiles.summary(DESERT_BLOOM_ID, contact)).toBeNull();
    expect(store.entries.has(keyOf(DESERT_BLOOM_ID, `contact:${contact}:profile`))).toBe(true);
    expect(await profiles.summary(DESERT_BLOOM_ID, contact)).toBeNull();
  });

  it('with no cache, or a cache that fails, the answers are the same (read from the database)', async () => {
    const cached = await profiles.summary(LOTUS_ID, contact);
    await cache.use(null);
    expect(await profiles.summary(LOTUS_ID, contact)).toEqual(cached);
    await cache.use(new BrokenStore());
    const errors = cache.stats.errors;
    expect(await profiles.summary(LOTUS_ID, contact)).toEqual(cached);
    expect(cache.stats.errors).toBeGreaterThan(errors);
  });

  it('GET /v1/contacts/:id/profile: the company’s own people only', async () => {
    const owner = await signedIn(app, mailer, LOTUS_OWNER);
    expect((await owner.get(`/v1/contacts/${contact}/profile`).expect(200)).body).toMatchObject({ id: contact, displayName: 'Cache Test' });
    const desert = await signedIn(app, mailer, DESERT_OWNER);
    await desert.get(`/v1/contacts/${contact}/profile`).expect(404);
    await request(app.getHttpServer()).get(`/v1/contacts/${contact}/profile`).expect(401);
  });

  it('the Redis client reads answers in pieces and talks to a real Redis when one is running', async (context) => {
    expect(parse(Buffer.from('$5\r\nhel'), 0)).toBeNull();
    expect(parse(Buffer.from('$5\r\nhello\r\n'), 0)).toEqual({ value: 'hello', end: 11 });
    expect(parse(Buffer.from('$-1\r\n'), 0)).toEqual({ value: null, end: 5 });
    expect(parse(Buffer.from('*2\r\n:1\r\n+OK\r\n'), 0)).toEqual({ value: [1, 'OK'], end: 13 });
    const url = process.env.REDIS_URL;
    if (!url) return context.skip();
    const client = new RedisClient(url);
    try {
      if ((await client.command('PING').catch(() => null)) !== 'PONG') return context.skip();
      const key = `mkt:test:${randomUUID()}`;
      await client.command('SET', key, 'value', 'PX', 5000);
      expect(await client.command('GET', key)).toBe('value');
      await client.command('DEL', key);
      expect(await client.command('GET', key)).toBeNull();
    } finally {
      client.close();
    }
  });
});
