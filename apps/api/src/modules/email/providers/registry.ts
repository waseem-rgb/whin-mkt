// M06-06: every email provider adapter, by kind.
import { brevoAdapter } from './brevo.js';
import { mailgunAdapter } from './mailgun.js';
import { sendgridAdapter } from './sendgrid.js';
import { sesAdapter } from './ses.js';
import { resendAdapter } from './resend.js';
import { mockAdapter, smtpAdapter } from './smtp.js';
import type { EmailProviderAdapter, ProviderKind } from './types.js';

export const ADAPTERS: Record<ProviderKind, EmailProviderAdapter> = {
  mock: mockAdapter,
  ses: sesAdapter,
  sendgrid: sendgridAdapter,
  brevo: brevoAdapter,
  mailgun: mailgunAdapter,
  smtp: smtpAdapter,
  resend: resendAdapter,
};

export function adapterFor(kind: ProviderKind): EmailProviderAdapter {
  return ADAPTERS[kind];
}

/** Starting limits per provider (sending limits are the owner's to change). */
export const DEFAULT_LIMITS: Record<ProviderKind, { perSecond: number; perDay: number }> = {
  mock: { perSecond: 10, perDay: 10_000 },
  // A new SES account starts in the SES sandbox: 1 per second, 200 per day.
  ses: { perSecond: 1, perDay: 200 },
  sendgrid: { perSecond: 10, perDay: 100_000 },
  brevo: { perSecond: 10, perDay: 100_000 },
  mailgun: { perSecond: 10, perDay: 100_000 },
  smtp: { perSecond: 2, perDay: 2_000 },
  // M20-01: a new Resend account's sending is limited (2 per second on the API).
  resend: { perSecond: 2, perDay: 3_000 },
};
