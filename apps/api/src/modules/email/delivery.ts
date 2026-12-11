// M06-06: runs what an adapter built.
// - Mock mode: every email goes over SMTP to this copy's Mailpit (SMTP_URL); under tests to an
//   in-memory transport (nothing leaves the process).
// - Live mode: HTTP requests go only to the checked address (integrations URL policy: public
//   addresses, pinned, no redirects); SMTP set-ups use nodemailer with the stored host and login.
//   Live calls are never made in tests (KNOWN_GAPS: real provider calls untested locally).
import http from 'node:http';
import https from 'node:https';
import { isIP, type LookupFunction } from 'node:net';
import nodemailer, { type Transporter } from 'nodemailer';
import { checkAddress, type CheckedTarget, type UrlPolicyOptions } from '../integrations/url-policy.js';
import type { HttpRequestSpec, ProviderCredentials, SmtpMessageSpec } from './providers/types.js';

export const EMAIL_DELIVERY = Symbol('EmailDelivery');

export type DeliveryResult = { ok: boolean; status: number; headers: Record<string, string>; body: string };

export interface EmailDelivery {
  /** Mock mode: deliver to the local Mailpit (or memory under tests). */
  mock(spec: SmtpMessageSpec): Promise<{ messageId: string }>;
  /** Live HTTP request to a provider API. */
  http(spec: HttpRequestSpec): Promise<DeliveryResult>;
  /** Live SMTP: send, or only log in when `spec.recipients` is 0 (credential test). */
  smtp(spec: SmtpMessageSpec, credentials: ProviderCredentials): Promise<DeliveryResult>;
}

/** What the in-memory transport kept (tests read it). */
export type CapturedEmail = SmtpMessageSpec & { messageId: string };

/**
 * M20 fix round 1 (WD-300): the server-wide switch for live email providers, as the other channels
 * have (MESSAGING_PROVIDER_LIVE, PUSH_PROVIDER_LIVE, CHANNELS_PROVIDER_LIVE): off unless
 * EMAIL_PROVIDER_LIVE=on, never under tests. Only marketing email through a brand's provider set-up
 * is behind it; the sign-in email (IDENTITY_EMAIL_PROVIDER) is not.
 */
export function emailLiveCallsAllowed(): boolean {
  return process.env.EMAIL_PROVIDER_LIVE === 'on' && process.env.NODE_ENV !== 'test' && !process.env.VITEST;
}
export const EMAIL_LIVE_CALLS_OFF = 'email_live_calls_off' as const;

/** A pilot site never calls a real email provider. */
const PILOT_REFUSED: DeliveryResult = { ok: false, status: 0, headers: {}, body: 'pilot mode: real providers are off' };

export class DefaultEmailDelivery implements EmailDelivery {
  private readonly mockTransport: Transporter;
  readonly captured: CapturedEmail[] = [];
  private readonly inMemory: boolean;

  constructor(
    smtpUrl: string,
    private readonly policy: UrlPolicyOptions,
    inMemory: boolean,
    /** Pilot (test) site: real providers are never called; every email goes to SMTP_URL (the test mailbox). */
    private readonly pilot = false,
  ) {
    this.inMemory = inMemory;
    this.mockTransport = inMemory ? nodemailer.createTransport({ jsonTransport: true }) : nodemailer.createTransport(smtpUrl);
  }

  async mock(spec: SmtpMessageSpec): Promise<{ messageId: string }> {
    const info = await this.mockTransport.sendMail({ ...spec.message, envelope: spec.envelope });
    const messageId = String(info.messageId ?? '').replace(/^<|>$/g, '');
    if (this.inMemory) {
      this.captured.push({ ...spec, messageId });
      if (this.captured.length > 200) this.captured.shift();
    }
    return { messageId };
  }

  async http(spec: HttpRequestSpec): Promise<DeliveryResult> {
    if (this.pilot) return PILOT_REFUSED;
    const target = await checkAddress(spec.url.replace(/\?.*$/, ''), this.policy);
    const url = new URL(spec.url);
    return pinnedRequest(target, spec.method, `${url.pathname}${url.search}`, spec.headers, spec.body, 15_000);
  }

  async smtp(spec: SmtpMessageSpec, credentials: ProviderCredentials): Promise<DeliveryResult> {
    if (this.pilot) return PILOT_REFUSED;
    const { host, port, secure } = credentials.settings;
    if (!host) return { ok: false, status: 0, headers: {}, body: 'no host' };
    // The SMTP host must be a public address too (no internal hosts). QA-05: connect to the address
    // that was checked (pinned), never to a second lookup of the name (DNS rebinding); the name is
    // kept for TLS (certificate check and SNI).
    const target = await checkAddress(`https://${host}`, this.policy);
    const transport = nodemailer.createTransport({
      host: target.address,
      port: port ?? 587,
      secure: secure ?? port === 465,
      tls: isIP(host) ? undefined : { servername: host },
      auth: credentials.secrets.username || credentials.secrets.password ? { user: credentials.secrets.username ?? '', pass: credentials.secrets.password ?? '' } : undefined,
      connectionTimeout: 10_000,
    });
    try {
      if (spec.recipients === 0) {
        await transport.verify();
        return { ok: true, status: 250, headers: {}, body: '' };
      }
      const info = await transport.sendMail({ ...spec.message, envelope: spec.envelope });
      return { ok: true, status: 250, headers: { 'message-id': String(info.messageId ?? '').replace(/^<|>$/g, '') }, body: '' };
    } finally {
      transport.close();
    }
  }
}

/** A request to the checked address only (the approach of url-policy.ts's pinnedGet, with a body). */
export function pinnedRequest(target: CheckedTarget, method: string, path: string, headers: Record<string, string>, body: string | Buffer | null, timeoutMs: number): Promise<DeliveryResult> {
  const pinned: LookupFunction = (_hostname, options, callback) => {
    if ((options as { all?: boolean }).all) (callback as (e: null, a: { address: string; family: number }[]) => void)(null, [{ address: target.address, family: target.family }]);
    else callback(null, target.address, target.family);
  };
  const secure = target.url.protocol === 'https:';
  const host = target.url.hostname.replace(/^\[|\]$/g, '');
  return new Promise((resolve, reject) => {
    const request = (secure ? https : http).request(
      {
        protocol: target.url.protocol,
        hostname: host,
        port: target.url.port || (secure ? 443 : 80),
        path,
        method,
        headers: { ...headers, host: target.url.host, ...(body !== null ? { 'content-length': String(Buffer.byteLength(body)) } : {}) },
        lookup: pinned,
        agent: false,
        ...(secure && !isIP(host) ? { servername: host } : {}),
      },
      (response) => {
        const chunks: Buffer[] = [];
        let size = 0;
        response.on('data', (part: Buffer) => {
          size += part.length;
          if (size > 64 * 1024) return void request.destroy(new Error('answer too large'));
          chunks.push(part);
        });
        response.on('end', () => {
          clearTimeout(timer);
          const status = response.statusCode ?? 0;
          const out: Record<string, string> = {};
          for (const [name, value] of Object.entries(response.headers)) if (typeof value === 'string') out[name] = value;
          resolve({ ok: status >= 200 && status < 300, status, headers: out, body: Buffer.concat(chunks).toString('utf8') });
        });
      },
    );
    const timer = setTimeout(() => request.destroy(Object.assign(new Error('timeout'), { name: 'TimeoutError' })), timeoutMs);
    request.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    if (body !== null) request.write(body);
    request.end();
  });
}
