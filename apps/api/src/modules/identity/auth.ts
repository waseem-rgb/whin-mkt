import { betterAuth } from 'better-auth';
import { APIError, createAuthMiddleware } from 'better-auth/api';
import { twoFactor } from 'better-auth/plugins';
import type pg from 'pg';
import type { Language } from '../../errors/messages.js';
import { CLIENT_IP_HEADER } from './client-ip.js';
import { buildEmail, type Mailer } from './mailer.js';
import { hashPassword, MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH, verifyPassword } from './password.js';

export type AuthSettings = {
  /** Connections as whinmkt_app, working inside the identity schema. */
  pool: pg.Pool;
  mailer: Mailer;
  /** Where people open the app, e.g. http://localhost:3200 (the only trusted origin). */
  webOrigin: string;
  /** Signs the sign-in cookies. */
  secret: string;
  cookiePrefix: string;
};

/** A sign-in code works for 10 minutes, once, with at most 5 tries (brief M00-04). */
export const CODE_MINUTES = 10;
export const CODE_ATTEMPTS = 5;
/** Wrong passwords for one email, from any address, before that email waits 15 minutes. */
export const PASSWORD_FAILURE_LIMIT = 10;
const PASSWORD_FAILURE_WINDOW = '15 minutes';
/** A session lasts 7 days and is extended once a day while it is used. */
const SESSION_DAYS = 7;

/** The sign-in endpoints: /api/auth/… in the browser, /auth/… on the API (the proxy strips /api). */
export const AUTH_BASE_PATH = '/auth';

const MINUTE = 60;
const DAY = 24 * 60 * MINUTE;

/** snake_case column names for Better Auth's camelCase fields, e.g. createdAt → created_at. */
function columns<const K extends string>(fields: K[]): Record<K, string> {
  return Object.fromEntries(
    fields.map((field) => [field, field.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)]),
  ) as Record<K, string>;
}

export function emailOf(body: unknown): string | null {
  const email = (body as { email?: unknown } | undefined)?.email;
  return typeof email === 'string' && email.trim() ? email.trim().toLowerCase() : null;
}

/** Counts wrong passwords per email (identity.sign_in_failures), across all addresses. */
function passwordFailures(pool: pg.Pool) {
  return {
    async isLocked(email: string): Promise<boolean> {
      const { rows } = await pool.query(
        `SELECT 1 FROM sign_in_failures
          WHERE email = $1 AND failures >= $2 AND first_failure_at > now() - $3::interval`,
        [email, PASSWORD_FAILURE_LIMIT, PASSWORD_FAILURE_WINDOW],
      );
      return rows.length > 0;
    },
    async record(email: string): Promise<void> {
      await pool.query(
        `INSERT INTO sign_in_failures (email, failures) VALUES ($1, 1)
         ON CONFLICT (email) DO UPDATE SET
           failures = CASE WHEN sign_in_failures.first_failure_at <= now() - $2::interval
                           THEN 1 ELSE sign_in_failures.failures + 1 END,
           first_failure_at = CASE WHEN sign_in_failures.first_failure_at <= now() - $2::interval
                                   THEN now() ELSE sign_in_failures.first_failure_at END`,
        [email, PASSWORD_FAILURE_WINDOW],
      );
    },
    async clear(email: string): Promise<void> {
      await pool.query('DELETE FROM sign_in_failures WHERE email = $1', [email]);
    },
  };
}

/**
 * Local-mode sign-in (M00-04) on the Better Auth library, as in WHIN-Finance: email + password
 * (Argon2id), then a 6-digit code sent by email (the two-step add-on, always on for every local
 * user). Sessions live in the database behind an httpOnly cookie; repeated attempts are limited per
 * address, per email and per code. No public sign-up: people join by invitation (or the seed).
 * WHINERP's shared sign-in plugs in later (docs/integrations/whinerp-sso.md).
 */
export function createAuth(settings: AuthSettings) {
  const { pool, mailer, webOrigin } = settings;
  const secure = webOrigin.startsWith('https://');
  const failures = passwordFailures(pool);

  async function sendCode(user: { id: string; email: string; name: string }, code: string) {
    const { rows } = await pool.query<{ preferred_language: Language }>(
      'SELECT preferred_language FROM users WHERE id = $1',
      [user.id],
    );
    await mailer.send(buildEmail('code', user.email, rows[0]?.preferred_language ?? 'en', { name: user.name, code }));
  }

  return betterAuth({
    appName: 'WHIN-MKT',
    baseURL: webOrigin,
    basePath: AUTH_BASE_PATH,
    secret: settings.secret,
    database: pool,
    trustedOrigins: [webOrigin],
    telemetry: { enabled: false },

    emailAndPassword: {
      enabled: true,
      // People join by invitation (or the seed); there is no public sign-up page.
      disableSignUp: true,
      minPasswordLength: MIN_PASSWORD_LENGTH,
      maxPasswordLength: MAX_PASSWORD_LENGTH,
      password: { hash: hashPassword, verify: ({ hash, password }) => verifyPassword(hash, password) },
    },

    user: {
      modelName: 'users',
      fields: columns(['emailVerified', 'createdAt', 'updatedAt']),
    },
    session: {
      modelName: 'sessions',
      fields: columns(['expiresAt', 'createdAt', 'updatedAt', 'ipAddress', 'userAgent', 'userId']),
      expiresIn: SESSION_DAYS * DAY,
      updateAge: DAY,
      // Every request reads the session from the database, so a sign-out takes effect at once.
      cookieCache: { enabled: false },
      additionalFields: {
        // Set only by the API after checking membership (PUT /v1/session/company).
        activeTenantId: { type: 'string', required: false, input: false, fieldName: 'active_tenant_id' },
      },
    },
    account: {
      modelName: 'accounts',
      fields: columns([
        'accountId',
        'providerId',
        'userId',
        'accessToken',
        'refreshToken',
        'idToken',
        'accessTokenExpiresAt',
        'refreshTokenExpiresAt',
        'createdAt',
        'updatedAt',
      ]),
    },
    verification: { modelName: 'verifications', fields: columns(['expiresAt', 'createdAt', 'updatedAt']) },

    rateLimit: {
      // Better Auth only limits in production by default; we always do.
      enabled: true,
      storage: 'database',
      modelName: 'rate_limits',
      fields: columns(['lastRequest']),
      window: MINUTE,
      max: 100,
      customRules: {
        // Per address. Behind the web proxy every visitor shares its address (see client-ip.ts),
        // so these are ceilings; wrong passwords and codes are also limited per email and per code.
        '/sign-in/email': { window: 5 * MINUTE, max: 30 },
        '/two-factor/*': { window: MINUTE, max: 30 },
      },
    },

    // Only sign-in, the code step, sign-out and the session are used. Everything else the library
    // offers (sign-up, profile and email changes, password reset, authenticator apps, backup
    // codes, turning two-step off) is closed until a story asks for it.
    disabledPaths: [
      '/sign-up/email',
      '/update-user',
      '/delete-user',
      '/change-email',
      '/change-password',
      '/set-password',
      '/request-password-reset',
      '/reset-password',
      '/send-verification-email',
      '/verify-email',
      '/list-sessions',
      '/revoke-session',
      '/revoke-sessions',
      '/revoke-other-sessions',
      '/list-accounts',
      '/link-social',
      '/unlink-account',
      '/two-factor/enable',
      '/two-factor/disable',
      '/two-factor/get-totp-uri',
      '/two-factor/verify-totp',
      '/two-factor/generate-backup-codes',
      '/two-factor/verify-backup-code',
      '/two-factor/view-backup-codes',
    ],

    plugins: [
      twoFactor({
        issuer: 'WHIN-MKT',
        totpOptions: { disable: true },
        otpOptions: {
          period: CODE_MINUTES,
          digits: 6,
          allowedAttempts: CODE_ATTEMPTS,
          storeOTP: 'hashed',
          sendOTP: ({ user, otp }) => sendCode(user, otp),
        },
        // The code step must be finished within the code's own lifetime.
        twoFactorCookieMaxAge: CODE_MINUTES * MINUTE,
        schema: {
          user: { fields: { twoFactorEnabled: 'two_factor_enabled' } },
          twoFactor: {
            modelName: 'two_factors',
            fields: columns(['backupCodes', 'userId', 'failedVerificationCount', 'lockedUntil']),
          },
        },
      }),
    ],

    hooks: {
      // Too many wrong passwords for this email: refuse before even checking the password.
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path !== '/sign-in/email') return;
        const email = emailOf(ctx.body);
        if (email && (await failures.isLocked(email))) {
          throw new APIError('TOO_MANY_REQUESTS', {
            code: 'TOO_MANY_ATTEMPTS',
            message: 'Too many attempts. Please try again later.',
          });
        }
      }),
      after: createAuthMiddleware(async (ctx) => {
        const returned = ctx.context.returned;
        if (ctx.path === '/sign-in/email') {
          const email = emailOf(ctx.body);
          if (email && returned instanceof APIError && returned.statusCode === 401) await failures.record(email);
          else if (email && !(returned instanceof APIError)) await failures.clear(email);
          // M00-09: audit sign-in and failed sign-in
        }
        // The session lives only in the httpOnly cookie: the token the library also puts in the
        // answer is removed, so page scripts can never read it.
        if (returned && typeof returned === 'object' && 'token' in returned) {
          return ctx.json({ ...returned, token: null });
        }
      }),
    },

    advanced: {
      database: { generateId: 'uuid' },
      cookiePrefix: settings.cookiePrefix,
      // httpOnly and SameSite=Lax always; Secure whenever the app runs on https.
      useSecureCookies: secure,
      defaultCookieAttributes: { httpOnly: true, sameSite: 'lax', secure },
      // Set by the API from the connection only (client-ip.ts), never by the caller.
      ipAddress: { ipAddressHeaders: [CLIENT_IP_HEADER] },
    },
  });
}

export type Auth = ReturnType<typeof createAuth>;
export const AUTH = Symbol('Auth');
