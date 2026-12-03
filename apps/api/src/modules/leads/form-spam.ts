// M08-01: spam protection of public forms, without any third-party call (WD-64):
//   - a honeypot field ("website") people never see: a bot that fills it is quietly dropped;
//   - a signed start token handed out with the form: an answer faster than the form's minimum fill
//     time, older than a day or with a forged token is dropped;
//   - optional proof of work: the browser finds a number whose SHA-256 with the token starts with
//     POW_BITS zero bits (about a second for a person, costly for a bot sending thousands);
//   - per-address and per-form limits (the controller), and duplicate suppression (fingerprint);
//   - hCaptcha / Turnstile behind an interface: on this computer a mock check; live checks need the
//     live switch and keys (KNOWN_GAPS).
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const POW_BITS = 14;
/** A start token is good for a day. */
export const TOKEN_MAX_AGE_MS = 24 * 3_600_000;
/** The same answers to the same form within this time count once. */
export const DUPLICATE_WINDOW_MS = 10 * 60_000;
export const HONEYPOT = 'website';

export function startToken(secret: string, formKey: string, now: Date): string {
  const issued = now.getTime().toString(36);
  const salt = randomBytes(9).toString('base64url');
  return `${issued}.${salt}.${sign(secret, formKey, issued, salt)}`;
}

function sign(secret: string, formKey: string, issued: string, salt: string): string {
  return createHmac('sha256', secret).update(`form-start:${formKey}:${issued}:${salt}`).digest('base64url').slice(0, 32);
}

/** The time the token was handed out, or null when it is not ours, not for this form or too old. */
export function readStartToken(secret: string, formKey: string, token: unknown, now: Date): Date | null {
  if (typeof token !== 'string' || token.length > 100) return null;
  const [issued, salt, mac, extra] = token.split('.');
  if (extra !== undefined || !issued || !salt || !mac || !/^[a-z0-9]{1,12}$/.test(issued) || !/^[A-Za-z0-9_-]{12}$/.test(salt)) return null;
  const expected = Buffer.from(sign(secret, formKey, issued, salt));
  const given = Buffer.from(mac);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  const at = parseInt(issued, 36);
  if (!Number.isFinite(at) || at > now.getTime() + 60_000 || now.getTime() - at > TOKEN_MAX_AGE_MS) return null;
  return new Date(at);
}

/** Leading zero bits of a hash. */
function zeroBits(hash: Buffer): number {
  let bits = 0;
  for (const byte of hash) {
    if (byte === 0) {
      bits += 8;
      continue;
    }
    bits += Math.clz32(byte) - 24;
    break;
  }
  return bits;
}

export function powHash(token: string, nonce: string): Buffer {
  return createHash('sha256').update(`${token}:${nonce}`).digest();
}

export function checkProofOfWork(token: string, nonce: unknown, bits = POW_BITS): boolean {
  return typeof nonce === 'string' && /^\d{1,12}$/.test(nonce) && zeroBits(powHash(token, nonce)) >= bits;
}

/** Finds a nonce (tests and the sample data; the browser does the same with SubtleCrypto). */
export function solveProofOfWork(token: string, bits = POW_BITS): string {
  for (let nonce = 0; ; nonce++) if (zeroBits(powHash(token, String(nonce))) >= bits) return String(nonce);
}

/** Same form + same answers → the same fingerprint (a keyed hash: answers are not readable from it). */
export function fingerprint(secret: string, formId: string, answers: Record<string, unknown>): string {
  const sorted = Object.keys(answers)
    .sort()
    .map((key) => [key, answers[key]]);
  return createHmac('sha256', secret).update(`form-fp:${formId}:${JSON.stringify(sorted)}`).digest('base64url').slice(0, 43);
}

/** hCaptcha / Turnstile behind one interface. */
export interface CaptchaVerifier {
  verify(kind: 'hcaptcha' | 'turnstile', token: unknown, ip: string | null): Promise<boolean>;
}
export const CAPTCHA_VERIFIER = Symbol('CAPTCHA_VERIFIER');
/** The mock check on this computer: the hosted page's test box sends this token. */
export const MOCK_CAPTCHA_PASS = 'mock-captcha-pass';

export class MockCaptchaVerifier implements CaptchaVerifier {
  async verify(_kind: 'hcaptcha' | 'turnstile', token: unknown): Promise<boolean> {
    return token === MOCK_CAPTCHA_PASS;
  }
}
