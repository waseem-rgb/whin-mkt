// M07-07: where a push goes.
// - Mock (every brand on this computer): answered in-process; the pushes are kept in memory (the
//   tests and the "Simulate delivered / clicked" buttons read them). Nothing leaves this computer.
// - Live web push: only when PUSH_PROVIDER_LIVE=on, never in tests and never in a test run of the
//   API; then the encrypted, VAPID-signed request goes to the subscription's push service through the
//   URL policy (public addresses only, pinned, no redirects).
// - M20-04: live Android pushes go to FCM HTTP v1 (an access token from the brand's service account,
//   kept in memory until it runs out) and iOS pushes to APNs over HTTP/2; same switch.
import { randomUUID } from 'node:crypto';
import { connect } from 'node:http2';
import { type AppMessage, apnsOutcome, type BuiltRequest, fcmOutcome, fcmSendRequest, fcmTokenAnswer, fcmTokenRequest, practiceGone, type ServiceAccount } from './app-push.js';
import { pinnedRequest } from '../email/delivery.js';
import { checkAddress, type UrlPolicyOptions } from '../integrations/url-policy.js';

export const PUSH_DELIVERY = Symbol('PushDelivery');

export type PushMessage = { title: string; body: string; url: string | null; icon: string | null; tag: string };
export type PushTarget = { platform: 'web' | 'android' | 'ios'; endpoint: string; p256dh: string | null; auth: string | null };
export type PushOutcome = { ok: true; id: string } | { ok: false; failure: 'live_calls_off' | 'live_sending_off' | 'platform_not_built' | 'subscription_gone' | 'provider_rejected' | 'provider_unreachable' | 'region_not_allowed' };
export type LiveRequest = { method: 'POST'; url: string; headers: Record<string, string>; body: Buffer };

export interface PushDelivery {
  mock(target: PushTarget, message: PushMessage): Promise<PushOutcome>;
  live(request: LiveRequest): Promise<PushOutcome>;
  liveAllowed(): boolean;
  /** M20-04: an FCM access token for the service account (null when it cannot be had). */
  fcmAccessToken(account: ServiceAccount, now: Date): Promise<string | null>;
  liveFcm(account: ServiceAccount, deviceToken: string, message: AppMessage, now: Date): Promise<PushOutcome>;
  liveApns(request: BuiltRequest): Promise<PushOutcome>;
}

export type CapturedPush = { id: string; target: PushTarget; message: PushMessage; at: string };

export class DefaultPushDelivery implements PushDelivery {
  readonly captured: CapturedPush[] = [];

  constructor(
    private readonly policy: UrlPolicyOptions,
    private readonly underTests: boolean,
  ) {}

  liveAllowed(): boolean {
    return process.env.PUSH_PROVIDER_LIVE === 'on' && !this.underTests;
  }

  async mock(target: PushTarget, message: PushMessage): Promise<PushOutcome> {
    // The mock push service: an endpoint on "gone.push.mock.example" answers 410 (the browser unsubscribed).
    // M20-04: an app token "gone…" (Android) or 00000000… (iOS) answers "app removed".
    if (practiceGone(target.endpoint) || (target.endpoint.startsWith('https://') && new URL(target.endpoint).hostname.startsWith('gone.'))) return { ok: false, failure: 'subscription_gone' };
    const id = `mockpush.${randomUUID()}`;
    this.captured.push({ id, target, message, at: new Date().toISOString() });
    if (this.captured.length > 200) this.captured.shift();
    return { ok: true, id };
  }

  private readonly fcmTokens = new Map<string, { token: string; expiresAt: Date }>();

  private async post(request: BuiltRequest) {
    const target = await checkAddress(request.url.replace(/\?.*$/, ''), this.policy);
    const url = new URL(request.url);
    return pinnedRequest(target, request.method, `${url.pathname}${url.search}`, request.headers, request.body, 15_000);
  }

  async fcmAccessToken(account: ServiceAccount, now: Date): Promise<string | null> {
    if (!this.liveAllowed()) return null;
    const cached = this.fcmTokens.get(account.clientEmail);
    if (cached && cached.expiresAt.getTime() > now.getTime()) return cached.token;
    try {
      const answer = await this.post(fcmTokenRequest(account, now));
      const token = fcmTokenAnswer(answer.status, answer.body, now);
      if (token) this.fcmTokens.set(account.clientEmail, token);
      return token?.token ?? null;
    } catch {
      return null;
    }
  }

  async liveFcm(account: ServiceAccount, deviceToken: string, message: AppMessage, now: Date): Promise<PushOutcome> {
    if (!this.liveAllowed()) return { ok: false, failure: 'live_calls_off' };
    const token = await this.fcmAccessToken(account, now);
    if (!token) return { ok: false, failure: 'provider_unreachable' };
    try {
      const answer = await this.post(fcmSendRequest(account.projectId, token, deviceToken, message));
      if (answer.status === 401) this.fcmTokens.delete(account.clientEmail);
      return fcmOutcome(answer.status, answer.body);
    } catch {
      return { ok: false, failure: 'provider_unreachable' };
    }
  }

  /** APNs speaks HTTP/2 only; its two hosts are fixed (production and sandbox). */
  async liveApns(request: BuiltRequest): Promise<PushOutcome> {
    if (!this.liveAllowed()) return { ok: false, failure: 'live_calls_off' };
    const url = new URL(request.url);
    if (url.hostname !== 'api.push.apple.com' && url.hostname !== 'api.sandbox.push.apple.com') return { ok: false, failure: 'provider_rejected' };
    return new Promise((resolve) => {
      const session = connect(url.origin);
      const done = (outcome: PushOutcome) => {
        session.close();
        resolve(outcome);
      };
      session.on('error', () => done({ ok: false, failure: 'provider_unreachable' }));
      session.setTimeout(15_000, () => done({ ok: false, failure: 'provider_unreachable' }));
      const stream = session.request({ ':method': 'POST', ':path': url.pathname, ...request.headers });
      let status = 0;
      let apnsId: string | undefined;
      let text = '';
      stream.on('response', (headers) => {
        status = Number(headers[':status'] ?? 0);
        apnsId = typeof headers['apns-id'] === 'string' ? headers['apns-id'] : undefined;
      });
      stream.setEncoding('utf8');
      stream.on('data', (chunk: string) => {
        if (text.length < 4000) text += chunk;
      });
      stream.on('end', () => done(apnsOutcome(status, apnsId, text)));
      stream.on('error', () => done({ ok: false, failure: 'provider_unreachable' }));
      stream.end(request.body);
    });
  }

  async live(request: LiveRequest): Promise<PushOutcome> {
    if (!this.liveAllowed()) return { ok: false, failure: 'live_calls_off' };
    try {
      const target = await checkAddress(request.url.replace(/\?.*$/, ''), this.policy);
      const url = new URL(request.url);
      const answer = await pinnedRequest(target, request.method, `${url.pathname}${url.search}`, request.headers, request.body, 15_000);
      if (answer.status === 404 || answer.status === 410) return { ok: false, failure: 'subscription_gone' };
      if (answer.status >= 200 && answer.status < 300) return { ok: true, id: answer.headers.location?.toString().slice(0, 200) || `push.${randomUUID()}` };
      return { ok: false, failure: 'provider_rejected' };
    } catch {
      return { ok: false, failure: 'provider_unreachable' };
    }
  }
}
