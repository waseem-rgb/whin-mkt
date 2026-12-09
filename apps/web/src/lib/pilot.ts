// Hosted test site (pilot mode). Server only: the web server reads PILOT_MODE at run time from the
// same settings as the API, so one switch turns on the banner and the practice tools together.

/** PILOT_MODE=true: a test site where nothing is sent to real people. */
export function pilotMode(env: Record<string, string | undefined> = process.env): boolean {
  return /^(true|on|1|yes)$/i.test((env.PILOT_MODE ?? '').trim());
}

/** The practice tools (mock buttons) are shown outside production, and on a pilot site. */
export function mocksAllowed(env: Record<string, string | undefined> = process.env): boolean {
  return env.NODE_ENV !== 'production' || pilotMode(env);
}
