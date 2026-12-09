// The work behind `pnpm --filter @whin-mkt/api platform:create-admin` (platform-create-admin.ts),
// apart from reading the password, so tests can run it. No relative imports outside src's
// Node-importable files (the CLI runs with plain Node).
import type pg from 'pg';
import { insertLocalUser } from '../src/modules/identity/local-users.ts';
import { hashPassword, MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from '../src/modules/identity/password.ts';

export type CreateAdminInput = {
  email: string;
  /** PLATFORM_ADMIN_EMAILS (the email must be one of them). */
  adminEmails: string[];
  /** Needed to create the account or with resetPassword. */
  password?: string;
  name?: string;
  /** The account exists: set this new password (every session of it ends). */
  resetPassword?: boolean;
  /** Forget the authenticator app: it is set up again at the next /platform visit. */
  resetAuthenticator?: boolean;
};

export type CreateAdminResult = { userId: string; created: boolean; passwordReset: boolean; authenticatorReset: boolean };

export class AdminCliError extends Error {
  override name = 'AdminCliError';
}

export function adminEmailsFrom(value: string | undefined): string[] {
  return (value ?? '').split(',').map((entry) => entry.trim().toLowerCase()).filter(Boolean);
}

export function checkPassword(password: string | undefined): string {
  if (!password) throw new AdminCliError('A password is needed.');
  if (password.length < MIN_PASSWORD_LENGTH) throw new AdminCliError(`The password must be at least ${MIN_PASSWORD_LENGTH} characters.`);
  if (password.length > MAX_PASSWORD_LENGTH) throw new AdminCliError(`The password must be at most ${MAX_PASSWORD_LENGTH} characters.`);
  return password;
}

/** Creates the platform admin's account (no company), or resets its password / authenticator. */
export async function createPlatformAdmin(client: pg.ClientBase, input: CreateAdminInput): Promise<CreateAdminResult> {
  const email = input.email.trim().toLowerCase();
  if (!/^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/.test(email)) throw new AdminCliError('Give the admin email address.');
  if (!input.adminEmails.includes(email)) throw new AdminCliError('That email is not in PLATFORM_ADMIN_EMAILS: add it there first (and restart the API).');
  await client.query('BEGIN');
  try {
    const { rows } = await client.query<{ id: string }>('SELECT id FROM identity.users WHERE email = $1 FOR UPDATE', [email]);
    let userId = rows[0]?.id;
    const created = !userId;
    let passwordReset = false;
    if (!userId) {
      const passwordHash = await hashPassword(checkPassword(input.password));
      userId = await insertLocalUser(client, { email, name: input.name?.trim() || 'Platform admin', passwordHash, language: 'en' });
    } else if (input.resetPassword) {
      const passwordHash = await hashPassword(checkPassword(input.password));
      const { rowCount } = await client.query(`UPDATE identity.accounts SET password = $2, updated_at = now() WHERE user_id = $1 AND provider_id = 'credential'`, [userId, passwordHash]);
      if (!rowCount) throw new AdminCliError('This account does not sign in with a password.');
      await client.query('DELETE FROM identity.sessions WHERE user_id = $1', [userId]);
      await client.query('DELETE FROM identity.password_resets WHERE user_id = $1', [userId]);
      await client.query('DELETE FROM identity.sign_in_failures WHERE email = $1', [email]);
      passwordReset = true;
    } else if (!input.resetAuthenticator) {
      throw new AdminCliError('This account already exists. Use --reset-password or --reset-authenticator.');
    }
    let authenticatorReset = false;
    if (input.resetAuthenticator && !created) {
      await client.query('DELETE FROM platform.admin_totp WHERE user_id = $1', [userId]);
      await client.query('DELETE FROM platform.session_totp WHERE user_id = $1', [userId]);
      authenticatorReset = true;
    }
    await client.query(
      'INSERT INTO platform.audit_log (actor_id, actor_email, action, target_type, target_id, target_label, details) VALUES (NULL, $1, $2, $3, $4, $5, $6)',
      ['server (platform:create-admin)', created ? 'admin.created' : 'admin.reset', 'user', userId, email, JSON.stringify({ passwordReset, authenticatorReset })],
    );
    await client.query('COMMIT');
    return { userId, created, passwordReset, authenticatorReset };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  }
}
