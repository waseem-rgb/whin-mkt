// M21-02: the SDK core — batching, retry with back-off, the queue cap, consent gating, Global
// Privacy Control, payload limits, server calls, and the served browser file being up to date.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { browserBundle } from '../scripts/browser-bundle.mjs';
import { CdpClient, type ClientOptions, LIMITS, memoryStorage, type SdkError, type TransportRequest } from './core';

const KEY = `whcdp_${'k'.repeat(43)}`;

function harness(options: Partial<ClientOptions> = {}, answers: (number | Error)[] = []) {
  const sent: TransportRequest[] = [];
  const errors: SdkError[] = [];
  let clock = Date.parse('2026-12-11T10:00:00Z');
  let counter = 0;
  const timers: (() => void)[] = [];
  const client = new CdpClient({
    writeKey: KEY,
    endpoint: 'http://api.test/v1/public/cdp/batch',
    storage: memoryStorage(),
    now: () => new Date(clock),
    randomId: () => `id-${(counter += 1).toString().padStart(8, '0')}`,
    setTimer: (run) => {
      timers.push(run);
      return timers.length;
    },
    clearTimer: () => {},
    onError: (error) => errors.push(error),
    transport: async (request) => {
      sent.push(request);
      const answer = answers.shift() ?? 200;
      if (answer instanceof Error) throw answer;
      return { status: answer };
    },
    ...options,
  });
  const events = (index: number) => (JSON.parse(sent[index]!.body) as { batch: Record<string, unknown>[] }).batch;
  return { client, sent, errors, events, timers, tick: (ms: number) => (clock += ms), runTimers: () => timers.splice(0).forEach((run) => run()) };
}

describe('M21-02 SDK core: batching and sending', () => {
  it('sends in batches when flushAt is reached, and on the timer otherwise', async () => {
    const h = harness({ flushAt: 3 });
    await h.client.track('A');
    await h.client.track('B');
    expect(h.sent).toHaveLength(0);
    expect(h.timers).toHaveLength(1);
    await h.client.track('C');
    await h.client.flush();
    expect(h.sent).toHaveLength(1);
    expect(h.events(0).map((event) => event.event)).toEqual(['A', 'B', 'C']);
    await h.client.page('Pricing', { path: '/pricing' });
    h.runTimers();
    await h.client.flush();
    expect(h.sent).toHaveLength(2);
    expect(h.events(1)[0]).toMatchObject({ type: 'page', name: 'Pricing', properties: { path: '/pricing' } });
  });

  it('a browser sends the key in a text/plain body (no preflight); a server in the Authorization header', async () => {
    const browser = harness({ platform: 'javascript', flushAt: 1 });
    await browser.client.track('A');
    await browser.client.flush();
    expect(browser.sent[0]!.headers).toEqual({ 'Content-Type': 'text/plain;charset=UTF-8' });
    expect(JSON.parse(browser.sent[0]!.body).writeKey).toBe(KEY);
    const server = harness({ platform: 'server', flushAt: 1 });
    await server.client.track('Order Completed', { total: 10 }, { userId: 'u-1' });
    await server.client.flush();
    expect(server.sent[0]!.headers).toEqual({ 'Content-Type': 'application/json', Authorization: `Bearer ${KEY}` });
    const body = JSON.parse(server.sent[0]!.body);
    expect(body.writeKey).toBeUndefined();
    // A server call without consent sends no flags: WHIN-MKT uses the person's own records.
    expect(body.batch[0]).toMatchObject({ type: 'track', userId: 'u-1', context: { library: { name: 'whin-cdp' } } });
    expect(body.batch[0].context.consent).toBeUndefined();
    expect(body.batch[0].anonymousId).toBeUndefined();
  });

  it('splits more than 100 events into several requests', async () => {
    const h = harness({ flushAt: 100, maxQueue: 1000 });
    for (let index = 0; index < 250; index += 1) await h.client.track(`E${index}`);
    await h.client.flush();
    expect(h.sent.map((_, index) => h.events(index).length)).toEqual([100, 100, 50]);
  });
});

describe('M21-02 SDK core: retry, back-off and never silent drops', () => {
  it('retries network errors, 429 and 5xx with back-off, then sends', async () => {
    const h = harness({ flushAt: 1 }, [new Error('offline'), 503, 429, 200]);
    await h.client.track('A');
    await h.client.flush();
    expect(h.sent).toHaveLength(1);
    expect(h.client.pending).toBe(1);
    expect(h.errors).toEqual([{ type: 'network', message: 'offline', attempt: 1 }]);
    h.tick(1000);
    await h.client.flush();
    expect(h.sent).toHaveLength(2);
    h.tick(1999);
    await h.client.flush();
    expect(h.sent).toHaveLength(2); // the 2 s back-off has not passed
    h.tick(1);
    await h.client.flush();
    h.tick(4000);
    await h.client.flush();
    expect(h.sent).toHaveLength(4);
    expect(h.client.pending).toBe(0);
    // Every try carries the same messageId (the API accepts it once).
    expect(new Set(h.sent.map((request) => JSON.parse(request.body).batch[0].messageId)).size).toBe(1);
  });

  it('drops a refused batch (4xx) and one past its retries, reporting both', async () => {
    const refused = harness({ flushAt: 1 }, [401]);
    await refused.client.track('A');
    await refused.client.flush();
    expect(refused.errors).toEqual([{ type: 'dropped', reason: 'rejected', count: 1, status: 401 }]);
    const failing = harness({ flushAt: 1, maxRetries: 2 }, [500, 500, 500]);
    await failing.client.track('A');
    for (let round = 0; round < 3; round += 1) {
      await failing.client.flush();
      failing.tick(60_000);
    }
    expect(failing.errors).toEqual([{ type: 'dropped', reason: 'retries_exhausted', count: 1, status: 500 }]);
    expect(failing.client.pending).toBe(0);
  });

  it('keeps at most maxQueue events (the oldest go, reported) and refuses an event over 32 KB', async () => {
    const h = harness({ flushAt: 100, maxQueue: 5 });
    for (let index = 0; index < 7; index += 1) await h.client.track(`E${index}`);
    expect(h.client.pending).toBe(5);
    expect(h.errors).toEqual([
      { type: 'dropped', reason: 'queue_full', count: 1 },
      { type: 'dropped', reason: 'queue_full', count: 1 },
    ]);
    await h.client.track('Big', { text: 'x'.repeat(LIMITS.eventBytes) });
    expect(h.errors.at(-1)).toEqual({ type: 'dropped', reason: 'too_large', count: 1 });
  });
});

describe('M21-02 SDK core: consent by default', () => {
  it('before consent: a one-off id per event, no user id or traits, nothing stored', async () => {
    const storage = memoryStorage();
    const h = harness({ flushAt: 100, storage, platform: 'javascript' });
    await h.client.identify('u-1', { email: 'asha@example.test' });
    await h.client.track('A');
    await h.client.track('B');
    await h.client.flush();
    const [identify, a, b] = h.events(0);
    expect(identify).not.toHaveProperty('userId');
    expect(identify).not.toHaveProperty('traits');
    expect(String(a!.anonymousId)).toMatch(/^once-/);
    expect(a!.anonymousId).not.toBe(b!.anonymousId);
    expect(a!.context).toMatchObject({ consent: { analytics: false, marketing: false } });
    expect(await storage.get('whin_cdp_anonymous_id')).toBeNull();
  });

  it('analytics consent: one anonymous id, kept; marketing consent: the user id and traits are sent', async () => {
    const storage = memoryStorage();
    const h = harness({ flushAt: 100, storage, platform: 'javascript', deviceId: 'device-1234567' });
    await h.client.consent({ analytics: true });
    await h.client.track('A');
    await h.client.identify('u-1', { email: 'asha@example.test' });
    await h.client.consent({ marketing: true });
    await h.client.identify('u-1', { email: 'asha@example.test' });
    await h.client.track('B');
    await h.client.flush();
    const [a, identifyNoMarketing, identify, b] = h.events(0);
    const anonymous = await storage.get('whin_cdp_anonymous_id');
    expect(anonymous).toMatch(/^a-/);
    expect(a).toMatchObject({ anonymousId: anonymous, context: { consent: { analytics: true, marketing: false }, device: { id: 'device-1234567' } } });
    expect(identifyNoMarketing).not.toHaveProperty('userId');
    expect(identify).toMatchObject({ userId: 'u-1', traits: { email: 'asha@example.test' }, context: { consent: { analytics: true, marketing: true } } });
    expect(b).toMatchObject({ anonymousId: anonymous, userId: 'u-1' });
    // A new client on the same storage remembers the choice and ids.
    const again = harness({ flushAt: 1, storage, platform: 'javascript' });
    await again.client.track('C');
    await again.client.flush();
    expect(again.events(0)[0]).toMatchObject({ anonymousId: anonymous, userId: 'u-1' });
  });

  it('withdrawing consent forgets the ids and the waiting events that carry them; reset starts a new id', async () => {
    const storage = memoryStorage();
    const h = harness({ flushAt: 100, storage, platform: 'javascript' });
    await h.client.consent({ analytics: true, marketing: true });
    const first = await storage.get('whin_cdp_anonymous_id');
    await h.client.reset();
    expect(await storage.get('whin_cdp_anonymous_id')).not.toBe(first);
    await h.client.track('A');
    await h.client.consent({ analytics: false });
    expect(h.client.pending).toBe(0);
    expect(await storage.get('whin_cdp_anonymous_id')).toBeNull();
    expect(await storage.get('whin_cdp_consent')).toBeNull();
  });

  it('Global Privacy Control: nothing is queued or sent', async () => {
    const h = harness({ flushAt: 1, privacySignal: () => true });
    await h.client.consent({ analytics: true, marketing: true });
    await h.client.track('A');
    await h.client.flush();
    expect(h.sent).toHaveLength(0);
    expect(h.errors).toEqual([{ type: 'dropped', reason: 'privacy_signal', count: 1 }]);
  });
});

describe('M21-02 the browser file', () => {
  it('apps/web/public/sdk/whin-cdp.js is up to date with src/core.ts (pnpm --filter @whin-mkt/cdp-sdk build:browser)', () => {
    const source = readFileSync(new URL('./core.ts', import.meta.url), 'utf8');
    const served = readFileSync(new URL('../../../apps/web/public/sdk/whin-cdp.js', import.meta.url), 'utf8');
    expect(served).toBe(browserBundle(source));
    expect(served).not.toMatch(/\bimport\b.*from/);
  });
});

describe('M20-04 SDK core: app push tokens', () => {
  it('registerPushToken posts the token beside the batch address, only after marketing consent; pushOpened reports the delivery', async () => {
    const { client, sent } = harness({ deviceId: 'pixel-7' });
    expect(await client.registerPushToken('fcm-token-1234567890abcdef', 'android')).toBe(false);
    expect(sent).toHaveLength(0);
    await client.consent({ analytics: true, marketing: true });
    await client.identify('u-42');
    expect(await client.registerPushToken('fcm-token-1234567890abcdef', 'android', { language: 'ar' })).toBe(true);
    const call = sent.find((item) => item.url.endsWith('/push-token'))!;
    expect(call.url).toBe('http://api.test/v1/public/cdp/push-token');
    expect(JSON.parse(call.body)).toMatchObject({ writeKey: KEY, token: 'fcm-token-1234567890abcdef', platform: 'android', consent: { push: true }, userId: 'u-42', deviceId: 'pixel-7', language: 'ar' });
    expect(await client.pushOpened('6f9e1c6a-2d0e-4c55-9d43-0d6a3b1f7a10')).toBe(true);
    expect(sent.at(-1)!.url).toBe('http://api.test/v1/public/cdp/push-opened');
  });

  it('a server sends the key in the header and names the user', async () => {
    const { client, sent } = harness({ platform: 'server', keyInHeader: true });
    expect(await client.registerPushToken('a'.repeat(64), 'ios', { userId: 'u-9' })).toBe(true);
    expect(sent[0]!.headers.Authorization).toBe(`Bearer ${KEY}`);
    expect(JSON.parse(sent[0]!.body)).toMatchObject({ token: 'a'.repeat(64), platform: 'ios', userId: 'u-9' });
    expect(JSON.parse(sent[0]!.body).writeKey).toBeUndefined();
  });
});

describe('M20-06 SDK core: in-app messages', () => {
  it('a browser asks only after analytics consent; the messages come back in the person\'s language; events are reported', async () => {
    const message = { deliveryId: 'd-1', placement: 'modal', language: 'ar', dir: 'rtl', title: 'عرض', text: 'خصم', button: null, buttonUrl: null, imageUrl: null };
    const sent: TransportRequest[] = [];
    const client = new CdpClient({
      writeKey: KEY,
      endpoint: 'http://api.test/v1/public/cdp/batch',
      storage: memoryStorage(),
      setTimer: () => 0,
      clearTimer: () => {},
      transport: async (request) => {
        sent.push(request);
        return request.url.endsWith('/in-app') ? { status: 200, body: JSON.stringify({ messages: [message] }) } : { status: 200 };
      },
    });
    expect(await client.inAppMessages()).toEqual([]);
    expect(sent).toHaveLength(0);
    await client.consent({ analytics: true, marketing: false });
    expect(await client.inAppMessages({ language: 'ar' })).toEqual([message]);
    const asked = sent.find((item) => item.url.endsWith('/in-app'))!;
    expect(asked.url).toBe('http://api.test/v1/public/cdp/in-app');
    expect(JSON.parse(asked.body)).toMatchObject({ writeKey: KEY, language: 'ar', anonymousId: expect.any(String) });
    expect(await client.inAppEvent('d-1', 'shown')).toBe(true);
    expect(sent.at(-1)!.url).toBe('http://api.test/v1/public/cdp/in-app-event');
    expect(JSON.parse(sent.at(-1)!.body)).toMatchObject({ deliveryId: 'd-1', event: 'shown' });
    expect(await client.inAppEvent('d-1', 'opened' as never)).toBe(false);
  });

  it('a server passes the user id with the key in the header; a bad answer gives no messages', async () => {
    const client = new CdpClient({ writeKey: KEY, endpoint: 'http://api.test/v1/public/cdp/batch', platform: 'server', storage: memoryStorage(), setTimer: () => 0, clearTimer: () => {}, transport: async () => ({ status: 200, body: 'not json' }) });
    expect(await client.inAppMessages({ userId: 'u-1' })).toEqual([]);
  });
});

describe('M26-04 SDK core: personalise a page', () => {
  const answer = { decisionIds: ['d-1'], banners: [{ placementId: 'p1', language: 'ar', dir: 'rtl', title: 'مرحبا', text: 'نص', button: null, url: null, imageUrl: null }], products: ['Pan', 'Sold'], popup: null };

  it('a browser asks only after analytics consent; the page answer comes back; without consent the site order', async () => {
    const sent: TransportRequest[] = [];
    const client = new CdpClient({
      writeKey: KEY,
      endpoint: 'http://api.test/v1/public/cdp/batch',
      storage: memoryStorage(),
      setTimer: () => 0,
      clearTimer: () => {},
      transport: async (request) => {
        sent.push(request);
        return request.url.endsWith('/personalise') ? { status: 200, body: JSON.stringify(answer) } : { status: 200 };
      },
    });
    expect(await client.personalise('/shop', { products: ['Sold', 'Pan'] })).toEqual({ banners: [], products: ['Sold', 'Pan'], popup: null, decisionIds: [] });
    expect(sent).toHaveLength(0);
    await client.consent({ analytics: true, marketing: false });
    expect(await client.personalise('/shop', { products: ['Sold', 'Pan'], language: 'ar' })).toEqual(answer);
    const asked = sent.find((item) => item.url.endsWith('/personalise'))!;
    expect(asked.url).toBe('http://api.test/v1/public/cdp/personalise');
    expect(JSON.parse(asked.body)).toMatchObject({ writeKey: KEY, page: '/shop', products: ['Sold', 'Pan'], language: 'ar', anonymousId: expect.any(String) });
  });

  it('a server passes the user id; a failed or bad answer keeps the site order', async () => {
    const sent: TransportRequest[] = [];
    const client = new CdpClient({ writeKey: KEY, endpoint: 'http://api.test/v1/public/cdp/batch', platform: 'server', storage: memoryStorage(), setTimer: () => 0, clearTimer: () => {}, transport: async (request) => (sent.push(request), { status: 500 }) });
    expect(await client.personalise('/', { products: ['A'], userId: 'u-1' })).toEqual({ banners: [], products: ['A'], popup: null, decisionIds: [] });
    expect(JSON.parse(sent[0]!.body)).toMatchObject({ page: '/', userId: 'u-1' });
    expect(sent[0]!.headers.Authorization).toBe(`Bearer ${KEY}`);
  });
});
