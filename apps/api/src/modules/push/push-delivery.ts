// M07-07: where a push goes.
// - Mock (every brand on this computer): answered in-process; the pushes are kept in memory (the
//   tests and the "Simulate delivered / clicked" buttons read them). Nothing leaves this computer.
// - Live web push: only when PUSH_PROVIDER_LIVE=on, never in tests and never in a test run of the
//   API; then the encrypted, VAPID-signed request goes to the subscription's push service through the
//   URL policy (public addresses only, pinned, no redirects). FCM (Android) and APNs (iOS) live
//   sending is not built: refused with "platform_not_built" (KNOWN_GAPS).
import { randomUUID } from 'node:crypto';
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
    if (new URL(target.endpoint).hostname.startsWith('gone.')) return { ok: false, failure: 'subscription_gone' };
    const id = `mockpush.${randomUUID()}`;
    this.captured.push({ id, target, message, at: new Date().toISOString() });
    if (this.captured.length > 200) this.captured.shift();
    return { ok: true, id };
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
