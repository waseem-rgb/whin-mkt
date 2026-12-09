// M01-05: erasure tombstones. After an erasure only a keyed hash of the person's email and phone
// numbers is kept (HMAC-SHA256 with a random per-company salt), so a later import or STOP message
// can recognise "erased: do not re-add for marketing" without the address itself being stored.
import { createHmac, randomBytes } from 'node:crypto';
import type pg from 'pg';

export type TombstoneKind = 'email' | 'phone';

/** QA-02: what an erased person's address becomes where a row must keep an address (email provider events). */
export const ERASED_EMAIL = 'erased@erased.invalid';

async function saltOf(client: pg.PoolClient): Promise<string> {
  const found = await client.query<{ salt: string }>('SELECT salt FROM contacts.privacy_salts');
  if (found.rows[0]) return found.rows[0].salt;
  await client.query(
    `INSERT INTO contacts.privacy_salts (tenant_id, salt) VALUES (current_setting('app.tenant_id')::uuid, $1) ON CONFLICT (tenant_id) DO NOTHING`,
    [randomBytes(32).toString('hex')],
  );
  return (await client.query<{ salt: string }>('SELECT salt FROM contacts.privacy_salts')).rows[0]!.salt;
}

const hashWith = (salt: string, kind: TombstoneKind, value: string) => createHmac('sha256', salt).update(`${kind}:${value}`).digest('hex');

/** Adds tombstones for these values (already normalised: lower-case email, E.164 phone). */
export async function addTombstones(client: pg.PoolClient, contactId: string, values: { kind: TombstoneKind; value: string }[]): Promise<number> {
  if (!values.length) return 0;
  const salt = await saltOf(client);
  let added = 0;
  for (const { kind, value } of values) {
    const { rowCount } = await client.query(
      `INSERT INTO contacts.tombstones (kind, hash, contact_id) VALUES ($1, $2, $3) ON CONFLICT (tenant_id, kind, hash) DO NOTHING`,
      [kind, hashWith(salt, kind, value), contactId],
    );
    added += rowCount ?? 0;
  }
  return added;
}

/** Which of these values belong to an erased person ("email:<value>" / "phone:<value>"). */
export async function erasedValues(client: pg.PoolClient, values: { kind: TombstoneKind; value: string }[]): Promise<Set<string>> {
  const found = new Set<string>();
  if (!values.length) return found;
  // QA-24: a cheap "any at all?" first (most companies never erased anyone).
  const any = await client.query<{ any: boolean }>('SELECT EXISTS (SELECT 1 FROM contacts.tombstones) AS any');
  if (!any.rows[0]!.any) return found;
  const salt = await saltOf(client);
  const byHash = new Map(values.map((item) => [`${item.kind}:${hashWith(salt, item.kind, item.value)}`, `${item.kind}:${item.value}`]));
  const { rows } = await client.query<{ kind: TombstoneKind; hash: string }>(
    'SELECT kind, hash FROM contacts.tombstones WHERE hash = ANY($1::text[])',
    [values.map((item) => hashWith(salt, item.kind, item.value))],
  );
  for (const row of rows) {
    const original = byHash.get(`${row.kind}:${row.hash}`);
    if (original) found.add(original);
  }
  return found;
}
