// M12-01, M13-01: the pieces every local mock OAuth provider shares (social networks, ad platforms).
// No platform is ever called: the mock's consent screen is a page of this app, its authorisation
// code is signed here (HMAC-SHA256 with a key derived from INTEGRATIONS_KEY), bound to the OAuth
// state and valid 10 minutes; the state itself is kept only as a SHA-256 hash. No imports besides
// node:crypto, so seed scripts can load it directly.
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/** Minutes a started connection (its OAuth state) may be finished in. */
export const OAUTH_STATE_MINUTES = 15;
/** Minutes a mock authorisation code is valid. */
export const MOCK_CODE_MINUTES = 10;

const b64 = (value: string) => Buffer.from(value, 'utf8').toString('base64url');
const unb64 = (value: string) => Buffer.from(value, 'base64url').toString('utf8');

/** A new random OAuth state (sent to the browser) — only its hash is stored. */
export function newOAuthState(): string {
  return randomBytes(24).toString('base64url');
}

export function hashOAuthState(state: string): string {
  return createHash('sha256').update(state).digest('hex');
}

/** Whether a state from a request looks like one of ours (before it is looked up). */
export function plausibleOAuthState(state: unknown): state is string {
  return typeof state === 'string' && state.length >= 20 && state.length <= 100;
}

/**
 * One mock provider's code signer. `scope` names the provider (e.g. "instagram", "ads:meta"), so a
 * code of one provider never works for another.
 */
export class MockCodeSigner {
  constructor(
    private readonly key: Buffer,
    private readonly scope: string,
  ) {}

  private sign(payload: string): string {
    return createHmac('sha256', this.key).update(`${this.scope}.${payload}`).digest('base64url');
  }

  /** The consent screen's "Allow": a code carrying `data` for this state. */
  issue(state: string, data: unknown, now: Date): string {
    const payload = b64(JSON.stringify({ s: state, a: data, e: now.getTime() + MOCK_CODE_MINUTES * 60_000 }));
    return `${payload}.${this.sign(payload)}`;
  }

  /** The code's data; null when the signature is wrong, it was made for another state, or it is old. */
  read<T>(code: string, state: string, now: Date): T | null {
    if (typeof code !== 'string') return null;
    const [payload, signature] = code.split('.');
    if (!payload || !signature) return null;
    const expected = Buffer.from(this.sign(payload));
    const given = Buffer.from(signature);
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
    let data: { s?: unknown; a?: unknown; e?: unknown };
    try {
      data = JSON.parse(unb64(payload));
    } catch {
      return null;
    }
    if (data.s !== state || typeof data.e !== 'number' || data.e < now.getTime() || data.a === undefined || data.a === null) return null;
    return data.a as T;
  }
}
