import { betterAuth } from 'better-auth';
import { APIError, createAuthEndpoint, createAuthMiddleware, getSessionFromCtx } from 'better-auth/api';
import { setSessionCookie } from 'better-auth/cookies';
import { twoFactor } from 'better-auth/plugins';
import type pg from 'pg';
import type { Language } from '../../errors/messages.js';
import { currentRequestContext, type RequestPerson } from '../audit/request-context.js';
import { CLIENT_IP_HEADER } from './client-ip.js';
import { buildEmail, type Mailer } from './mailer.js';
import { passwordFailures } from './password-failures.js';
import { userBlocked } from '../platform/site-settings.js';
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
  /**
   * M00-09: sign-ins, failed sign-ins and sign-outs, for the audit log (never a password or code).
   * Called without waiting: the answer to the visitor never depends on it (no timing difference
   * between known and unknown emails). `person` finds who it is about (null: nobody known).
   */
  onSecurityEvent?: (event: SecurityEvent, person: () => Promise<RequestPerson | null>) => void;
  /** Hosted test site: platform admins sign in even when every company of theirs is disabled. */
  platformAdminEmails?: string[];
};

/** Which step failed: the password, the emailed code, or the email was locked after too many tries. */
export type SecurityEvent = {
  kind: 'sign_in' | 'sign_in_failed' | 'sign_out';
  step?: 'password' | 'code' | 'locked';
};

/** A sign-in code works for 10 minutes, once, with at most 5 tries (brief M00-04). */
export const CODE_MINUTES = 10;
export const CODE_ATTEMPTS = 5;
/** Wrong codes in a row for one person, across codes and sign-ins, before a 15-minute lock. */
export const CODE_FAILURE_LIMIT = 10;
const CODE_LOCK_MINUTES = 15;
/** A session lasts 7 days and is extended once a day while it is used… */
const SESSION_DAYS = 7;
/** …but never beyond 30 days from signing in (ASVS L2): then sign in again (session.guard.ts). */
export const SESSION_MAX_DAYS = 30;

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

/**
 * Local-mode sign-in (M00-04) on the Better Auth library, as in WHIN-Finance: email + password
 * (Argon2id), then a 6-digit code sent by email (the two-step add-on, always on for every local
 * user). Sessions live in the database behind an httpOnly cookie; repeated attempts are limited per
 * address, per email and per code. Better Auth's own sign-up stays closed: companies sign up through /v1/sign-up (M00-11).
 * WHINERP's shared sign-in plugs in later (docs/integrations/whinerp-sso.md).
 */
export function createAuth(settings: AuthSettings) {
  const { pool, mailer, webOrigin } = settings;
  const secure = webOrigin.startsWith('https://');
  const failures = passwordFailures(pool);
  const report = (event: SecurityEvent, person: RequestPerson | null | undefined | (() => Promise<RequestPerson | null>)) => {
    settings.onSecurityEvent?.(event, typeof person === 'function' ? person : async () => person ?? null);
  };

  /** The person with this email, if there is one (failed sign-ins are recorded for them). */
  async function personByEmail(email: string | null): Promise<RequestPerson | null> {
    if (!email) return null;
    const { rows } = await pool.query<{ id: string; name: string }>('SELECT id, name FROM users WHERE email = $1', [email]);
    return rows[0] ?? null;
  }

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
      // Security review (M00-04): nothing else of the library is reachable.
      '/verify-password',
      '/account-info',
      '/get-access-token',
      '/refresh-token',
      '/sign-in/social',
      '/update-session',
      '/delete-user/callback',
    ],

    plugins: [
      signedUpSession(),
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
        // 10 wrong codes in a row, across codes and sign-ins, lock two-step sign-in for 15 minutes.
        // It counts in identity.two_factors, so every local user has a row there (local-users.ts).
        accountLockout: { enabled: true, maxFailedAttempts: CODE_FAILURE_LIMIT, durationSeconds: CODE_LOCK_MINUTES * MINUTE },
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
        if (ctx.path === '/sign-out') {
          // M00-09: who is signing out, read before the session is gone.
          const found = await getSessionFromCtx(ctx).catch(() => null);
          currentRequestContext().signingIn = found ? { id: found.user.id, name: found.user.name } : null;
          return;
        }
        if (ctx.path === '/two-factor/verify-otp') {
          // M00-09: who is entering the code (from the signed two-step cookie), for the log.
          const cookie = ctx.context.createAuthCookie('two_factor');
          const challenge = await ctx.getSignedCookie(cookie.name, ctx.context.secret);
          const verification = challenge ? await ctx.context.internalAdapter.findVerificationValue(challenge) : null;
          if (verification) {
            const { rows } = await pool.query<{ id: string; name: string; email: string }>('SELECT id, name, email FROM users WHERE id = $1', [verification.value]);
            currentRequestContext().signingIn = rows[0] ? { id: rows[0].id, name: rows[0].name } : null;
            // Hosted test site: every company of this person is disabled by the platform team (the
            // password was right, so saying so reveals nothing to a stranger).
            const person = rows[0];
            if (person && !(settings.platformAdminEmails ?? []).includes(person.email.toLowerCase()) && (await userBlocked(pool, person.id))) {
              throw new APIError('FORBIDDEN', { code: 'COMPANY_DISABLED', message: 'This company is switched off on this site.' });
            }
          }
          // No "trust this device": every sign-in asks for a code.
          const body = (ctx.body ?? {}) as Record<string, unknown>;
          return { context: { body: { ...body, trustDevice: false } } };
        }
        if (ctx.path !== '/sign-in/email') return;
        const email = emailOf(ctx.body);
        if (email && (await failures.isLocked(email))) {
          report({ kind: 'sign_in_failed', step: 'locked' }, () => personByEmail(email));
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
          if (email && returned instanceof APIError && returned.statusCode === 401) {
            await failures.record(email);
            report({ kind: 'sign_in_failed', step: 'password' }, () => personByEmail(email));
          } else if (email && !(returned instanceof APIError)) await failures.clear(email);
          // A right password is not a sign-in yet: that is the code step below.
        }
        if (ctx.path === '/two-factor/verify-otp') {
          const signingIn = currentRequestContext().signingIn;
          if (returned instanceof APIError) report({ kind: 'sign_in_failed', step: 'code' }, signingIn);
          else {
            const user = ctx.context.newSession?.user;
            report({ kind: 'sign_in' }, user ? { id: user.id, name: user.name } : signingIn);
          }
        }
        if (ctx.path === '/sign-out' && !(returned instanceof APIError)) {
          report({ kind: 'sign_out' }, currentRequestContext().signingIn);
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

/**
 * M00-11: right after a new company's owner confirmed their email with the emailed code, they are
 * signed in without a second code (the code they just entered proved the mailbox). Only the API
 * itself can call this (SERVER_ONLY: it has no web address); account.controller.ts calls it after
 * the company was created, and copies the session cookie onto its answer.
 */
function signedUpSession() {
  return {
    id: 'whin-signed-up-session',
    endpoints: {
      startSignedUpSession: createAuthEndpoint(
        '/whin/signed-up-session',
        { method: 'POST', metadata: { SERVER_ONLY: true } },
        async (ctx) => {
          const { userId, tenantId } = (ctx.body ?? {}) as { userId?: string; tenantId?: string };
          const user = userId ? await ctx.context.internalAdapter.findUserById(userId) : null;
          if (!user || !tenantId) throw new APIError('NOT_FOUND');
          const session = await ctx.context.internalAdapter.createSession(user.id, false, { activeTenantId: tenantId });
          await setSessionCookie(ctx, { session, user });
          return ctx.json({ ok: true });
        },
      ),
    },
  } as const;
}

export type Auth = ReturnType<typeof createAuth>;
export const AUTH = Symbol('Auth');
