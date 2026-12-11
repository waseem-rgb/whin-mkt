import { checkAiEnv } from './modules/ai/ai-config.js';
import { checkMediaEnv } from './modules/studio/media-config.js';

// The API's settings, read once from the environment and checked before the server starts.
// Local development fills the environment from the repository's .env (see main.ts).

export type AppConfig = {
  /** development, test or production */
  nodeEnv: 'development' | 'test' | 'production';
  apiPort: number;
  /** 127.0.0.1 locally (only this Mac); a container sets API_HOST=0.0.0.0. */
  apiHost: string;
  /** The API's own login (whinmkt_app); migrations use DATABASE_URL instead. */
  databaseAppUrl: string;
  /** M19-04: Redis for the cache (null: no cache, reads go to the database). */
  redisUrl: string | null;
  /** Where people open the web app (links in emails, sign-in origin check). */
  webOrigin: string;
  /** Outgoing email (locally the Mailpit test mailbox). */
  smtpUrl: string;
  /** The sender of every email. */
  mailFrom: string;
  /** Signs sign-in cookies: at least 32 characters, never in git. */
  authSecret: string;
  /** Start of the sign-in cookie names, so copies on one Mac don't share a sign-in. */
  sessionCookiePrefix: string;
  /** M00-10: encrypts the Finance/CRM API keys and webhook secrets at rest (AES-256-GCM). */
  integrationsKey: string;
  /**
   * M00-10: local mode only, "host:port" addresses on this machine or a private network that a
   * live link may call (e.g. a local WHIN-Finance on localhost:4000). Production refuses it.
   */
  integrationsAllowPrivateHosts: string[];
  /** M00-10: where other systems reach this API (webhook addresses); https in production. */
  apiPublicUrl: string;
  /**
   * M00-11: companies may sign up on their own (/sign-up). Off (SIGNUP_ENABLED=false) for installs
   * where people come through WHINERP single sign-on: the page and the API answer "not found".
   */
  signUpEnabled: boolean;
  /**
   * Pilot mode (PILOT_MODE=true): a hosted TEST site. With NODE_ENV=production the practice
   * services (mock email DNS, practice Meta sign-up, mock social and ad platforms, the test payment
   * gateway, practice Finance/CRM links…) stay on (mocksAllowed in mocks.ts); real email, SMS,
   * WhatsApp and push providers are refused, so nothing reaches real people. Every other production
   * safeguard stays. Allowed in any NODE_ENV (outside production the practice services are on anyway).
   */
  pilotMode: boolean;
  /** Platform admins (PLATFORM_ADMIN_EMAILS, comma list, lower case): the /v1/platform API. */
  platformAdminEmails: string[];
  /**
   * TRUST_PROXY_CLIENT_IP=on: the visitor's address comes from the header the web app's /api proxy
   * sets (from the hosting proxy's X-Forwarded-For). Only when the API is reachable through the web
   * app alone (API_HOST on a private network); off by default (client-ip.ts).
   */
  trustProxyClientIp: boolean;
  /**
   * INTERNAL_PROXY_SECRET: shared by the web app's /api proxy and the API. The visitor address
   * header is believed only when the request carries it (and TRUST_PROXY_CLIENT_IP=on). Required
   * when TRUST_PROXY_CLIENT_IP=on; '' otherwise.
   */
  internalProxySecret: string;
  /**
   * Identity emails (sign-up and sign-in codes, password reset, invitations, email change and other
   * account emails): IDENTITY_EMAIL_PROVIDER=smtp (default, through SMTP_URL) or resend (Resend's
   * HTTP API, so on the hosted test site they reach the person's real inbox). Every other email
   * stays on SMTP_URL (the shared test mailbox in pilot mode).
   */
  identityEmail: { provider: 'smtp' } | { provider: 'resend'; apiKey: string; from: string };
  /** MAILBOX_URL: where testers open the shared test mailbox (Mailpit); null = the local one. */
  mailboxUrl: string | null;
};

/** The secret in .env.example: fine on this Mac, refused in production. */
export const LOCAL_EXAMPLE_SECRET = 'local-only-whin-mkt-secret-change-me-0001';

/** M00-10: the INTEGRATIONS_KEY in .env.example: fine on this Mac, refused in production. */
export const LOCAL_EXAMPLE_INTEGRATIONS_KEY = 'local-only-whin-mkt-integrations-key-change-me-0001';

export class ConfigError extends Error {
  override name = 'ConfigError';
}

/** Reads and checks the settings; throws a ConfigError naming every problem at once. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const problems: string[] = [];

  const nodeEnv = (env.NODE_ENV ?? 'development') as AppConfig['nodeEnv'];
  if (!['development', 'test', 'production'].includes(nodeEnv)) {
    problems.push(`NODE_ENV must be development, test or production (got "${nodeEnv}")`);
  }

  const apiPort = Number(env.API_PORT ?? 4200);
  if (!Number.isInteger(apiPort) || apiPort < 1 || apiPort > 65535) {
    problems.push(`API_PORT must be a port number (got "${env.API_PORT}")`);
  }

  const databaseAppUrl = env.DATABASE_APP_URL ?? '';
  if (!databaseAppUrl) problems.push('DATABASE_APP_URL is not set (copy .env.example to .env)');
  else if (!/^postgres(ql)?:\/\//.test(databaseAppUrl)) {
    problems.push('DATABASE_APP_URL must start with postgres://');
  }

  const authSecret = env.BETTER_AUTH_SECRET ?? '';
  if (authSecret.length < 32) problems.push('BETTER_AUTH_SECRET must be at least 32 characters (copy it from .env.example)');
  // Production never runs with the local example secret (security review, M00-04).
  if (nodeEnv === 'production' && (authSecret === LOCAL_EXAMPLE_SECRET || /change-me/i.test(authSecret))) {
    problems.push('BETTER_AUTH_SECRET is the local example value: set a real random secret in production');
  }

  // M00-10: the key that encrypts integration credentials. Like the sign-in secret, production
  // never runs with the example value.
  const integrationsKey = env.INTEGRATIONS_KEY ?? '';
  if (integrationsKey.length < 32) problems.push('INTEGRATIONS_KEY must be at least 32 characters (copy it from .env.example)');
  if (nodeEnv === 'production' && (integrationsKey === LOCAL_EXAMPLE_INTEGRATIONS_KEY || /change-me/i.test(integrationsKey))) {
    problems.push('INTEGRATIONS_KEY is the local example value: set a real random key in production');
  }

  const integrationsAllowPrivateHosts = (env.INTEGRATIONS_ALLOW_PRIVATE_HOSTS ?? '')
    .split(',')
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
  if (integrationsAllowPrivateHosts.some((entry) => !/^(\[[0-9a-f:.]+\]|[a-z0-9.-]+):\d{1,5}$/.test(entry))) {
    problems.push('INTEGRATIONS_ALLOW_PRIVATE_HOSTS must be a comma list of host:port (e.g. localhost:4000)');
  }
  if (nodeEnv === 'production' && integrationsAllowPrivateHosts.length > 0) {
    problems.push('INTEGRATIONS_ALLOW_PRIVATE_HOSTS is for local mode only: leave it empty in production');
  }

  const apiPublicUrl = (env.API_PUBLIC_URL || `http://localhost:${env.API_PORT ?? 4200}`).replace(/\/+$/, '');
  if (!/^https?:\/\/[^/?#]+(\/[^?#]*)?$/.test(apiPublicUrl)) problems.push('API_PUBLIC_URL must look like https://api.example.com');
  else if (nodeEnv === 'production' && !apiPublicUrl.startsWith('https://')) {
    problems.push('API_PUBLIC_URL must start with https:// in production');
  }

  const webOrigin = (env.WEB_ORIGIN ?? `http://localhost:${env.WEB_PORT ?? 3200}`).replace(/\/+$/, '');
  if (!/^https?:\/\/[^/]+$/.test(webOrigin)) problems.push('WEB_ORIGIN must look like http://localhost:3200');
  else if (nodeEnv === 'production' && !webOrigin.startsWith('https://')) {
    problems.push('WEB_ORIGIN must start with https:// in production (secure sign-in cookies)');
  }

  // Pilot mode: a hosted test site. Real providers stay off, whatever else is set (nothing reaches
  // real people); the practice services are on (mocks.ts).
  const pilotMode = on(env.PILOT_MODE);
  if (env.PILOT_MODE !== undefined && env.PILOT_MODE.trim() !== '' && !/^(true|false|on|off|1|0|yes|no)$/i.test(env.PILOT_MODE.trim())) {
    problems.push('PILOT_MODE must be true or false');
  }
  if (pilotMode) {
    // M20 fix round 1: every server-wide live switch (the identity sign-in email, IDENTITY_EMAIL_PROVIDER, is separate and allowed).
    for (const name of ['MESSAGING_PROVIDER_LIVE', 'PUSH_PROVIDER_LIVE', 'EMAIL_PROVIDER_LIVE', 'EMAIL_PROVIDER_LIVE_TESTS', 'JOURNEY_WEBHOOKS_LIVE', 'CHANNELS_PROVIDER_LIVE', 'SOCIAL_PROVIDER_LIVE', 'ADS_PROVIDER_LIVE'] as const) {
      if (on(env[name])) problems.push(`${name} must be off in pilot mode (PILOT_MODE=true): nothing may reach real people`);
    }
    if (nodeEnv === 'production') {
      if (!env.SMTP_URL) problems.push('SMTP_URL must be set in pilot mode (the shared test mailbox)');
      // The operator confirms SMTP_URL is the shared test mailbox (Mailpit), never a real relay.
      if (!on(env.PILOT_SMTP_IS_SINK)) problems.push('PILOT_SMTP_IS_SINK must be on in pilot mode: confirm that SMTP_URL points at the shared test mailbox');
      if (!on(env.TRUST_PROXY_CLIENT_IP)) problems.push('TRUST_PROXY_CLIENT_IP must be on in pilot mode (sign-up limits per visitor address)');
    }
  }

  // The shared web-to-API secret: the visitor address header is believed only with it.
  const trustProxyClientIp = on(env.TRUST_PROXY_CLIENT_IP);
  const internalProxySecret = (env.INTERNAL_PROXY_SECRET ?? '').trim();
  if (trustProxyClientIp) {
    if (internalProxySecret.length < 32) problems.push('INTERNAL_PROXY_SECRET must be at least 32 characters when TRUST_PROXY_CLIENT_IP=on (the same value for the web app and the API)');
    else if (nodeEnv === 'production' && /change-me/i.test(internalProxySecret)) problems.push('INTERNAL_PROXY_SECRET is the example value: set a real random secret in production');
  }

  // Identity emails: SMTP (default) or Resend's HTTP API.
  const identityProvider = (env.IDENTITY_EMAIL_PROVIDER ?? '').trim().toLowerCase() || 'smtp';
  let identityEmail: AppConfig['identityEmail'] = { provider: 'smtp' };
  if (identityProvider === 'resend') {
    const apiKey = (env.RESEND_API_KEY ?? '').trim();
    const from = (env.IDENTITY_MAIL_FROM ?? '').trim();
    if (!apiKey) problems.push('RESEND_API_KEY must be set when IDENTITY_EMAIL_PROVIDER=resend');
    else if (nodeEnv === 'production' && /change-me/i.test(apiKey)) problems.push('RESEND_API_KEY is the example value: set the real key in production');
    if (!from) problems.push('IDENTITY_MAIL_FROM must be set when IDENTITY_EMAIL_PROVIDER=resend (e.g. WHIN-MKT <noreply@mkt.whinerp.com>)');
    else if (!/^([^<>]*<[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+>|[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+)$/.test(from)) problems.push('IDENTITY_MAIL_FROM must be an email address, e.g. WHIN-MKT <noreply@mkt.whinerp.com>');
    identityEmail = { provider: 'resend', apiKey, from };
  } else if (identityProvider !== 'smtp') {
    problems.push('IDENTITY_EMAIL_PROVIDER must be smtp or resend');
  }

  const platformAdminEmails = (env.PLATFORM_ADMIN_EMAILS ?? '')
    .split(',')
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
  if (platformAdminEmails.some((entry) => !/^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/.test(entry))) {
    problems.push('PLATFORM_ADMIN_EMAILS must be a comma list of email addresses');
  }

  const mailboxUrl = (env.MAILBOX_URL ?? '').trim().replace(/\/+$/, '') || null;
  if (mailboxUrl && !/^https?:\/\/[^/?#]+$/.test(mailboxUrl)) problems.push('MAILBOX_URL must look like https://mailbox.example.com');

  // M02-01: the AI provider, its keys, the residency dev flag, time-out and default budget.
  checkAiEnv(env, problems);
  // M23-03: the image, video and voice providers (off, practice or a live adapter with its key).
  checkMediaEnv(env, problems);

  if (problems.length) throw new ConfigError(`Settings problem: ${problems.join('; ')}.`);
  const apiHost = env.API_HOST ?? '127.0.0.1';
  const redisUrl = env.REDIS_URL?.trim() || null;
  return {
    nodeEnv,
    apiPort,
    apiHost,
    databaseAppUrl,
    redisUrl,
    webOrigin,
    smtpUrl: env.SMTP_URL ?? 'smtp://127.0.0.1:1026',
    mailFrom: env.MAIL_FROM ?? 'WHIN-MKT <no-reply@whin-mkt.test>',
    authSecret,
    sessionCookiePrefix: env.SESSION_COOKIE_PREFIX || 'whinmkt',
    integrationsKey,
    integrationsAllowPrivateHosts,
    apiPublicUrl,
    signUpEnabled: !/^(false|0|no|off)$/i.test((env.SIGNUP_ENABLED ?? 'true').trim()),
    pilotMode,
    platformAdminEmails,
    trustProxyClientIp,
    internalProxySecret: trustProxyClientIp ? internalProxySecret : '',
    identityEmail,
    mailboxUrl,
  };
}

/** true / on / 1 / yes (any case). */
function on(value: string | undefined): boolean {
  return /^(true|on|1|yes)$/i.test((value ?? '').trim());
}
