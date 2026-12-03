// M07-07: web push without a new dependency (WD-57), on Node's own crypto:
// - VAPID (RFC 8292): a P-256 key pair per brand; each request carries a short ES256-signed JWT
//   ({aud: the push service's origin, exp, sub: mailto: or https: contact}) and the public key;
// - the message body encrypted for the browser (RFC 8291, "aes128gcm" of RFC 8188): an ephemeral
//   ECDH key, the subscription's p256dh key and auth secret, HKDF (HMAC-SHA-256), AES-128-GCM.
// Pure functions, tested with a round trip (the test decrypts as a browser would) and a signature check.
import { createCipheriv, createDecipheriv, createECDH, createHmac, createPrivateKey, createPublicKey, randomBytes, sign, verify } from 'node:crypto';

export const b64u = (value: Buffer | string): string => Buffer.from(value).toString('base64url');
export const fromB64u = (value: string): Buffer => Buffer.from(value, 'base64url');

/** A new VAPID key pair: the public key as the uncompressed point (65 bytes), the private scalar (32 bytes), base64url. */
export function generateVapidKeys(): { publicKey: string; privateKey: string } {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  return { publicKey: b64u(ecdh.getPublicKey()), privateKey: b64u(ecdh.getPrivateKey()) };
}

/** Whether a base64url text is an uncompressed P-256 point (a VAPID public key or a p256dh key). */
export function isP256Point(value: unknown): value is string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{86,88}$/.test(value)) return false;
  const bytes = fromB64u(value);
  return bytes.length === 65 && bytes[0] === 0x04;
}

function jwkOf(publicKey: string, privateKey?: string) {
  const point = fromB64u(publicKey);
  return { kty: 'EC', crv: 'P-256', x: b64u(point.subarray(1, 33)), y: b64u(point.subarray(33, 65)), ...(privateKey ? { d: privateKey } : {}) };
}

/** The Authorization header for one push service: "vapid t=<ES256 JWT>, k=<public key>". */
export function vapidAuthorization(endpoint: string, subject: string, keys: { publicKey: string; privateKey: string }, now: Date, ttlSeconds = 12 * 3600): string {
  const audience = new URL(endpoint).origin;
  const header = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const claims = b64u(JSON.stringify({ aud: audience, exp: Math.floor(now.getTime() / 1000) + ttlSeconds, sub: subject }));
  const key = createPrivateKey({ key: jwkOf(keys.publicKey, keys.privateKey), format: 'jwk' });
  const signature = sign('sha256', Buffer.from(`${header}.${claims}`), { key, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${header}.${claims}.${b64u(signature)}, k=${keys.publicKey}`;
}

/** Tests: whether a VAPID JWT is signed by this public key; its claims. */
export function readVapidJwt(token: string, publicKey: string): { valid: boolean; claims: { aud?: string; exp?: number; sub?: string } } {
  const [header, claims, signature] = token.split('.');
  if (!header || !claims || !signature) return { valid: false, claims: {} };
  const key = createPublicKey({ key: jwkOf(publicKey), format: 'jwk' });
  const valid = verify('sha256', Buffer.from(`${header}.${claims}`), { key, dsaEncoding: 'ieee-p1363' }, fromB64u(signature));
  return { valid, claims: JSON.parse(fromB64u(claims).toString('utf8')) as { aud?: string; exp?: number; sub?: string } };
}

const hmac = (key: Buffer, data: Buffer) => createHmac('sha256', key).update(data).digest();
const RECORD_SIZE = 4096;

function keysFor(sharedSecret: Buffer, authSecret: Buffer, receiverPublic: Buffer, senderPublic: Buffer, salt: Buffer): { key: Buffer; nonce: Buffer } {
  const prkKey = hmac(authSecret, sharedSecret);
  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0'), receiverPublic, senderPublic]);
  const ikm = hmac(prkKey, Buffer.concat([keyInfo, Buffer.from([1])]));
  const prk = hmac(salt, ikm);
  const key = hmac(prk, Buffer.from('Content-Encoding: aes128gcm\0\x01')).subarray(0, 16);
  const nonce = hmac(prk, Buffer.from('Content-Encoding: nonce\0\x01')).subarray(0, 12);
  return { key, nonce };
}

/** The encrypted body for one subscription (one record, "aes128gcm"). `fixed` only for tests. */
export function encryptPayload(payload: string, subscription: { p256dh: string; auth: string }, fixed?: { salt: Buffer; senderPrivateKey: Buffer }): Buffer {
  const receiverPublic = fromB64u(subscription.p256dh);
  const authSecret = fromB64u(subscription.auth);
  const sender = createECDH('prime256v1');
  if (fixed) sender.setPrivateKey(fixed.senderPrivateKey);
  else sender.generateKeys();
  const senderPublic = sender.getPublicKey();
  const salt = fixed?.salt ?? randomBytes(16);
  const { key, nonce } = keysFor(sender.computeSecret(receiverPublic), authSecret, receiverPublic, senderPublic, salt);
  const cipher = createCipheriv('aes-128-gcm', key, nonce);
  const encrypted = Buffer.concat([cipher.update(Buffer.concat([Buffer.from(payload, 'utf8'), Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const header = Buffer.alloc(21);
  salt.copy(header, 0);
  header.writeUInt32BE(RECORD_SIZE, 16);
  header.writeUInt8(senderPublic.length, 20);
  return Buffer.concat([header, senderPublic, encrypted]);
}

/** Tests (as the browser): decrypts a body with the subscription's private key and auth secret. */
export function decryptPayload(body: Buffer, receiver: { privateKey: Buffer; auth: string }): string {
  const salt = body.subarray(0, 16);
  const idLength = body.readUInt8(20);
  const senderPublic = body.subarray(21, 21 + idLength);
  const ciphertext = body.subarray(21 + idLength);
  const ecdh = createECDH('prime256v1');
  ecdh.setPrivateKey(receiver.privateKey);
  const { key, nonce } = keysFor(ecdh.computeSecret(senderPublic), fromB64u(receiver.auth), ecdh.getPublicKey(), senderPublic, salt);
  const decipher = createDecipheriv('aes-128-gcm', key, nonce);
  decipher.setAuthTag(ciphertext.subarray(ciphertext.length - 16));
  const plain = Buffer.concat([decipher.update(ciphertext.subarray(0, ciphertext.length - 16)), decipher.final()]);
  let end = plain.length - 1;
  while (end >= 0 && plain[end] === 0) end -= 1;
  return plain.subarray(0, end).toString('utf8');
}

/** The web push request for one subscription (sent only when live calls are on). */
export function webPushRequest(
  subscription: { endpoint: string; p256dh: string; auth: string },
  payload: string,
  vapid: { publicKey: string; privateKey: string; subject: string },
  now: Date,
  ttlSeconds = 24 * 3600,
): { method: 'POST'; url: string; headers: Record<string, string>; body: Buffer } {
  return {
    method: 'POST',
    url: subscription.endpoint,
    headers: {
      TTL: String(ttlSeconds),
      Urgency: 'normal',
      'Content-Type': 'application/octet-stream',
      'Content-Encoding': 'aes128gcm',
      Authorization: vapidAuthorization(subscription.endpoint, vapid.subject, vapid, now),
    },
    body: encryptPayload(payload, subscription),
  };
}
