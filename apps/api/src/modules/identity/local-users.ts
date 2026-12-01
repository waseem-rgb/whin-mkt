// Creating a person who signs in locally (email + password + emailed code): one row in users and
// one "credential" account holding the password hash, in the shape Better Auth reads.
// Used by invitations and by the seed script, so it has no relative imports.
import type pg from 'pg';

export type NewLocalUser = {
  email: string;
  name: string;
  passwordHash: string;
  language: 'en' | 'ar' | 'hi';
};

/** The new person's id. The email must be lower case and not taken. */
export async function insertLocalUser(client: pg.ClientBase, user: NewLocalUser): Promise<string> {
  const { rows } = await client.query<{ id: string }>(
    `INSERT INTO identity.users (name, email, email_verified, two_factor_enabled, auth_provider, preferred_language)
     VALUES ($1, $2, true, true, 'local', $3) RETURNING id`,
    [user.name, user.email, user.language],
  );
  const id = rows[0]!.id;
  await client.query(
    `INSERT INTO identity.accounts (account_id, provider_id, user_id, password, updated_at)
     VALUES ($1::text, 'credential', $1::uuid, $2, now())`,
    [id, user.passwordHash],
  );
  return id;
}
