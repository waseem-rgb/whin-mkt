// M07-07: web push on Node's own crypto (WD-57) — VAPID keys, the ES256 JWT a push service checks,
// and the RFC 8291 "aes128gcm" payload a browser decrypts.
import { createECDH, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { b64u, decryptPayload, encryptPayload, fromB64u, generateVapidKeys, isP256Point, readVapidJwt, vapidAuthorization, webPushRequest } from './push-crypto.js';
import { pushPayload } from './push-rules.js';

/** A browser's subscription keys (and its private key, which only the browser has). */
function browserKeys() {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  return { p256dh: b64u(ecdh.getPublicKey()), auth: b64u(randomBytes(16)), privateKey: ecdh.getPrivateKey() };
}

describe('push crypto (M07-07)', () => {
  it('makes VAPID key pairs: a 65-byte P-256 point and a 32-byte private scalar, different each time', () => {
    const one = generateVapidKeys();
    const two = generateVapidKeys();
    expect(isP256Point(one.publicKey)).toBe(true);
    expect(fromB64u(one.privateKey)).toHaveLength(32);
    expect(one.publicKey).not.toBe(two.publicKey);
    expect(isP256Point('abc')).toBe(false);
    expect(isP256Point(b64u(Buffer.alloc(65, 1)))).toBe(false);
  });

  it('signs the VAPID JWT with the private key: the push service origin, expiry and subject; another key does not verify it', () => {
    const keys = generateVapidKeys();
    const now = new Date('2027-01-01T00:00:00Z');
    const header = vapidAuthorization('https://push.mock.example/send/abc?x=1', 'mailto:push@lotus.example', keys, now);
    const match = /^vapid t=([^,]+), k=(.+)$/.exec(header);
    expect(match?.[2]).toBe(keys.publicKey);
    const read = readVapidJwt(match![1]!, keys.publicKey);
    expect(read.valid).toBe(true);
    expect(read.claims).toEqual({ aud: 'https://push.mock.example', exp: now.getTime() / 1000 + 12 * 3600, sub: 'mailto:push@lotus.example' });
    expect(readVapidJwt(match![1]!, generateVapidKeys().publicKey).valid).toBe(false);
  });

  it('encrypts the payload so only the subscribed browser can read it (aes128gcm)', () => {
    const browser = browserKeys();
    const payload = pushPayload({ title: 'دیوالی', body: 'Lamps 20% off', url: 'https://lotus.example/r/x', icon: null, tag: 'send-1', language: 'ar' });
    const body = encryptPayload(payload, browser);
    expect(body.readUInt32BE(16)).toBe(4096);
    expect(body.readUInt8(20)).toBe(65);
    expect(decryptPayload(body, browser)).toBe(payload);
    expect(JSON.parse(decryptPayload(body, browser))).toMatchObject({ title: 'دیوالی', body: 'Lamps 20% off' });
    // Another browser's keys fail.
    const other = browserKeys();
    expect(() => decryptPayload(body, { privateKey: other.privateKey, auth: browser.auth })).toThrow();
    // Fresh salt and sender key each time.
    expect(encryptPayload(payload, browser).equals(body)).toBe(false);
  });

  it('builds the whole web push request: TTL, urgency, aes128gcm, VAPID authorization', () => {
    const browser = browserKeys();
    const vapid = { ...generateVapidKeys(), subject: 'https://lotus.example' };
    const sent = webPushRequest({ endpoint: 'https://push.mock.example/abc', p256dh: browser.p256dh, auth: browser.auth }, '{"title":"Hi"}', vapid, new Date('2027-01-01T00:00:00Z'));
    expect(sent).toMatchObject({ method: 'POST', url: 'https://push.mock.example/abc', headers: { TTL: '86400', Urgency: 'normal', 'Content-Encoding': 'aes128gcm' } });
    expect(sent.headers.Authorization).toMatch(/^vapid t=/);
    expect(decryptPayload(sent.body, browser)).toBe('{"title":"Hi"}');
  });
});
