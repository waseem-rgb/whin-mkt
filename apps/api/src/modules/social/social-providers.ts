// M12-01, M12-02: one provider interface per social network (OAuth, token refresh, publishing), with
// a mock for each that runs on this computer only. No social network is ever called (WD-147): the
// mock's consent screen is a page of this app (/social-mock/<network>/authorize), its authorisation
// code is signed here (HMAC, 10 minutes, bound to the state), and its tokens are random strings that
// look like the network's. A live provider is not built; connecting live is refused.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { mockExternalIds, mockKey, slugOf } from './social-mock-ids.js';
import { NETWORK_RULES, NETWORKS, type Network } from './social-networks.js';

export type ProviderAccount = { externalId: string; handle: string; displayName: string };
export type TokenSet = { accessToken: string; refreshToken: string | null; expiresAt: Date; scopes: string[] };
export type PublishInput = { accessToken: string; account: ProviderAccount; text: string; title: string | null; media: { name: string; contentType: string }[] };
export type PublishResult =
  | { ok: true; externalId: string; url: string; metrics: { reach: number; engagement: number } }
  | { ok: false; code: 'token_expired' | 'rate_limited' | 'temporary' | 'rejected'; retry: boolean };
/** M12-03: an answer to a comment, a direct message or a mention, sent back through the network. */
export type ReplyInput = { accessToken: string; account: ProviderAccount; kind: 'comment' | 'dm' | 'mention'; inReplyTo: string; authorId: string; text: string };
export type ReplyResult = { ok: true; externalId: string; url: string | null } | { ok: false; code: 'token_expired' | 'rate_limited' | 'temporary' | 'rejected'; retry: boolean };

export interface SocialProvider {
  readonly network: Network;
  /** Where the person is sent to agree (the mock's consent page on this app). */
  authorizeUrl(input: { state: string; redirectUri: string; hint: string }): string;
  /** The accounts the mock consent screen offers for a brand (fake handles). */
  sampleAccounts(hint: string): ProviderAccount[];
  /** The consent screen's "Allow": an authorisation code for the chosen account. */
  issueCode(state: string, account: ProviderAccount, now: Date): string;
  /** Code → tokens and the account; null when the code is wrong, used for another state, or old. */
  exchangeCode(code: string, state: string, now: Date): { tokens: TokenSet; account: ProviderAccount } | null;
  /** A new access token from the refresh token (networks that have one); null when refused. */
  refresh(refreshToken: string, now: Date): TokenSet | null;
  publish(input: PublishInput, now: Date): PublishResult;
  /** M12-03: answers a comment (a public reply), a mention (a public reply) or a direct message. */
  reply(input: ReplyInput, now: Date): ReplyResult;
}

const b64 = (value: string) => Buffer.from(value, 'utf8').toString('base64url');
const unb64 = (value: string) => Buffer.from(value, 'base64url').toString('utf8');
const TOKEN_PREFIX: Record<Network, string> = { facebook: 'EAAG', instagram: 'IGQV', linkedin: 'AQV', x: 'xoxm', youtube: 'ya29.' };
const POST_URL: Record<Network, (handle: string, id: string) => string> = {
  facebook: (handle, id) => `https://facebook.mock.example/${handle}/posts/${id}`,
  instagram: (_handle, id) => `https://instagram.mock.example/p/${id}`,
  linkedin: (_handle, id) => `https://linkedin.mock.example/feed/update/${id}`,
  x: (handle, id) => `https://x.mock.example/${handle}/status/${id}`,
  youtube: (_handle, id) => `https://youtube.mock.example/watch?v=${id}`,
};

/** Text that makes the mock network refuse a post for a while (hand tests: retry, then the Inbox alert). */
export const MOCK_FAIL_TAG = '#mockfail';
/** A refresh token with this word is refused by the mock (an access the person took back). */
export const MOCK_REVOKED = 'revoked';

class MockProvider implements SocialProvider {
  constructor(
    readonly network: Network,
    private readonly key: Buffer,
    private readonly webOrigin: string,
  ) {}

  private sign(payload: string): string {
    return createHmac('sha256', this.key).update(`${this.network}.${payload}`).digest('base64url');
  }

  authorizeUrl(input: { state: string; redirectUri: string; hint: string }): string {
    const params = new URLSearchParams({ client_id: 'whin-mkt-mock', response_type: 'code', redirect_uri: input.redirectUri, state: input.state, scope: NETWORK_RULES[this.network].scopes.join(' '), hint: input.hint.slice(0, 80) });
    return `${this.webOrigin}/social-mock/${this.network}/authorize?${params.toString()}`;
  }

  sampleAccounts(hint: string): ProviderAccount[] {
    const slug = slugOf(hint);
    const name = hint.trim().slice(0, 60) || 'Brand';
    const [first, second] = mockExternalIds(this.key, this.network, hint);
    if (this.network === 'linkedin' || this.network === 'youtube') return [{ externalId: first, handle: this.network === 'youtube' ? `@${slug}` : slug, displayName: name }];
    return [
      { externalId: first, handle: this.network === 'facebook' ? slug : `@${slug}`, displayName: name },
      { externalId: second, handle: this.network === 'facebook' ? `${slug}offers` : `@${slug}.offers`, displayName: `${name} Offers` },
    ];
  }

  issueCode(state: string, account: ProviderAccount, now: Date): string {
    const payload = b64(JSON.stringify({ s: state, a: account, e: now.getTime() + 10 * 60_000 }));
    return `${payload}.${this.sign(payload)}`;
  }

  private tokens(now: Date): TokenSet {
    const rules = NETWORK_RULES[this.network];
    const expiresAt = rules.token.refresh ? new Date(now.getTime() + rules.token.minutes * 60_000) : new Date(now.getTime() + rules.token.days * 86_400_000);
    return {
      accessToken: `${TOKEN_PREFIX[this.network]}mock${randomBytes(24).toString('base64url')}`,
      refreshToken: rules.token.refresh ? `mockrefresh${randomBytes(24).toString('base64url')}` : null,
      expiresAt,
      scopes: [...rules.scopes],
    };
  }

  exchangeCode(code: string, state: string, now: Date) {
    const [payload, signature] = code.split('.');
    if (!payload || !signature) return null;
    const expected = Buffer.from(this.sign(payload));
    const given = Buffer.from(signature);
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
    let data: { s?: unknown; a?: ProviderAccount; e?: unknown };
    try {
      data = JSON.parse(unb64(payload));
    } catch {
      return null;
    }
    if (data.s !== state || typeof data.e !== 'number' || data.e < now.getTime() || !data.a?.externalId) return null;
    return { tokens: this.tokens(now), account: { externalId: String(data.a.externalId).slice(0, 100), handle: String(data.a.handle).slice(0, 100), displayName: String(data.a.displayName).slice(0, 120) } };
  }

  refresh(refreshToken: string, now: Date): TokenSet | null {
    if (!NETWORK_RULES[this.network].token.refresh || refreshToken.includes(MOCK_REVOKED)) return null;
    return this.tokens(now);
  }

  publish(input: PublishInput, now: Date): PublishResult {
    if (!input.accessToken.startsWith(TOKEN_PREFIX[this.network])) return { ok: false, code: 'token_expired', retry: false };
    if (input.text.toLowerCase().includes(MOCK_FAIL_TAG)) return { ok: false, code: 'temporary', retry: true };
    const id = `${now.getTime().toString(36)}${randomBytes(4).toString('hex')}`;
    // The mock's insights: steady numbers from the text, so the same post always does the same.
    const seed = createHmac('sha256', this.key).update(input.text).digest();
    const reach = 400 + (seed.readUInt16BE(0) % 4000);
    return { ok: true, externalId: id, url: POST_URL[this.network](input.account.handle.replace(/^@/, ''), id), metrics: { reach, engagement: Math.round(reach * (0.01 + (seed[2]! % 60) / 1000)) } };
  }

  reply(input: ReplyInput, now: Date): ReplyResult {
    if (!input.accessToken.startsWith(TOKEN_PREFIX[this.network])) return { ok: false, code: 'token_expired', retry: false };
    if (input.text.toLowerCase().includes(MOCK_FAIL_TAG)) return { ok: false, code: 'temporary', retry: true };
    const id = `r${now.getTime().toString(36)}${randomBytes(4).toString('hex')}`;
    // A direct message has no public address; a public reply does.
    return { ok: true, externalId: id, url: input.kind === 'dm' ? null : POST_URL[this.network](input.account.handle.replace(/^@/, ''), id) };
  }
}

/** The mock provider of every network. `integrationsKey` signs the mock's codes (never a network secret). */
export function mockProviders(integrationsKey: string, webOrigin: string): Record<Network, SocialProvider> {
  const key = mockKey(integrationsKey);
  return Object.fromEntries(NETWORKS.map((network) => [network, new MockProvider(network, key, webOrigin)])) as unknown as Record<Network, SocialProvider>;
}
