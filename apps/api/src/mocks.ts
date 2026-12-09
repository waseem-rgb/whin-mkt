import type { AppConfig } from './config.js';

/**
 * Whether the practice services (mocks) may be used: everywhere outside production, and in
 * production only on a pilot (test) site (PILOT_MODE=true). Every "mock refused in production"
 * check asks this one function, so pilot mode switches them all on together.
 */
export function mocksAllowed(config: Pick<AppConfig, 'nodeEnv' | 'pilotMode'>): boolean {
  return config.nodeEnv !== 'production' || config.pilotMode === true;
}

/** The shared test mailbox's address (Mailpit) for "open the test mailbox" links; null in real production. */
export function mailboxUrl(config: Pick<AppConfig, 'nodeEnv' | 'pilotMode' | 'mailboxUrl'>): string | null {
  if (!mocksAllowed(config)) return null;
  return config.mailboxUrl ?? `http://localhost:${process.env.MAILPIT_WEB_PORT ?? '8026'}`;
}
