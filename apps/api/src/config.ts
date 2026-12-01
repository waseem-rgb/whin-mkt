import { checkAiEnv } from './modules/ai/ai-config.js';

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

  // M02-01: the AI provider, its keys, the residency dev flag, time-out and default budget.
  checkAiEnv(env, problems);

  if (problems.length) throw new ConfigError(`Settings problem: ${problems.join('; ')}.`);
  const apiHost = env.API_HOST ?? '127.0.0.1';
  return {
    nodeEnv,
    apiPort,
    apiHost,
    databaseAppUrl,
    webOrigin,
    smtpUrl: env.SMTP_URL ?? 'smtp://127.0.0.1:1026',
    mailFrom: env.MAIL_FROM ?? 'WHIN-MKT <no-reply@whin-mkt.test>',
    authSecret,
    sessionCookiePrefix: env.SESSION_COOKIE_PREFIX || 'whinmkt',
    integrationsKey,
    integrationsAllowPrivateHosts,
    apiPublicUrl,
    signUpEnabled: !/^(false|0|no|off)$/i.test((env.SIGNUP_ENABLED ?? 'true').trim()),
  };
}
