// M07-09: runs what a WhatsApp / SMS adapter built.
// - Mock mode: answered in-process by the mock provider (nothing leaves this computer); the sent
//   requests are kept in memory (tests and the local screens read them).
// - Live mode: only when MESSAGING_PROVIDER_LIVE=on, never in tests and never in a test run of
//   the API; then to the checked address only (integrations URL policy: public addresses, pinned,
//   no redirects). Otherwise the request is not sent and the answer is "live calls switched off".
import { randomUUID } from 'node:crypto';
import { pinnedRequest } from '../email/delivery.js';
import { checkAddress, type UrlPolicyOptions } from '../integrations/url-policy.js';
import { mockAnswer } from './providers/mock.js';
import type { HttpRequestSpec, SendAnswer } from './providers/types.js';

export const MESSAGING_DELIVERY = Symbol('MessagingDelivery');

/** status 0 + body "live_off": the live switch is off (nothing was sent). */
export const LIVE_OFF: SendAnswer = { status: 0, body: 'live_off' };

export interface MessagingDelivery {
  mock(spec: HttpRequestSpec): Promise<SendAnswer>;
  live(spec: HttpRequestSpec): Promise<SendAnswer>;
  /** Whether live calls may be made at all. */
  liveAllowed(): boolean;
}

export type CapturedRequest = HttpRequestSpec & { answer: SendAnswer; at: string };

export class DefaultMessagingDelivery implements MessagingDelivery {
  readonly captured: CapturedRequest[] = [];

  constructor(
    private readonly policy: UrlPolicyOptions,
    private readonly underTests: boolean,
  ) {}

  liveAllowed(): boolean {
    return process.env.MESSAGING_PROVIDER_LIVE === 'on' && !this.underTests;
  }

  async mock(spec: HttpRequestSpec): Promise<SendAnswer> {
    const answer = mockAnswer(spec, () => `mock.${randomUUID()}`);
    this.captured.push({ ...spec, answer, at: new Date().toISOString() });
    if (this.captured.length > 200) this.captured.shift();
    return answer;
  }

  async live(spec: HttpRequestSpec): Promise<SendAnswer> {
    if (!this.liveAllowed()) return LIVE_OFF;
    const target = await checkAddress(spec.url.replace(/\?.*$/, ''), this.policy);
    const url = new URL(spec.url);
    const answer = await pinnedRequest(target, spec.method, `${url.pathname}${url.search}`, spec.headers, spec.body, 15_000);
    return { status: answer.status, body: answer.body };
  }
}
