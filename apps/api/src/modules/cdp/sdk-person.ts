// The SDK's public endpoints (write key, no session): the body, the data source a write key names
// (with the per-address and per-company limits) and the person it is about. Shared by app push
// tokens (M20-04) and in-app messages (M20-06).
import type pg from 'pg';
import type { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { NO_COMPANY } from '../email/channels.service.js';
import { checkLimits } from '../identity/request-limits.js';
import { companyActive } from '../platform/site-settings.js';
import { anonymousHash, type CdpPlatform, hashWriteKey, isPublicPlatform, keyFrom, WRITE_KEY_FORMAT } from './cdp-rules.js';

export type SdkSource = { id: string; tenant_id: string; name: string; platform: CdpPlatform; brand_id: string | null };
export type SdkMeta = { authorization?: string; clientIp?: string | null; userAgent?: string | null };

export function parseSdkBody(raw: unknown): Record<string, unknown> {
  let body = raw;
  if (typeof raw === 'string' || Buffer.isBuffer(raw)) {
    const text = raw.toString();
    if (text.length > 20_000) throw new ApiError(413, 'payload_too_large');
    try {
      body = JSON.parse(text);
    } catch {
      throw new ApiError(400, 'cdp_event_invalid');
    }
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ApiError(400, 'cdp_event_invalid');
  return body as Record<string, unknown>;
}

/** The source a write key names (401 otherwise), with the per-address and per-company limits. */
export async function sdkSource(database: Database, body: Record<string, unknown>, meta: SdkMeta, name: string, perCompany = 3000): Promise<SdkSource> {
  const key = keyFrom(meta.authorization, typeof body.writeKey === 'string' ? body.writeKey : null);
  if (!key || !WRITE_KEY_FORMAT.test(key)) throw new ApiError(401, 'cdp_key_invalid');
  await checkLimits(database.pool, [{ key: `${name}:ip:${meta.clientIp || 'unknown'}`, max: 120, seconds: 60 }]);
  const found = await database.inTenant(NO_COMPANY, async (client) => (await client.query<{ id: string; tenant_id: string }>('SELECT * FROM cdp.source_by_key($1)', [hashWriteKey(key)])).rows[0]);
  if (!found || !(await companyActive(database.pool, found.tenant_id))) throw new ApiError(401, 'cdp_key_invalid');
  await checkLimits(database.pool, [{ key: `${name}:company:${found.tenant_id}`, max: perCompany, seconds: 60 }]);
  return database.inTenant(found.tenant_id, async (client) => (await client.query<SdkSource>('SELECT id, tenant_id, name, platform, brand_id FROM cdp.sources WHERE id = $1', [found.id])).rows[0]!);
}

async function activeContact(client: pg.PoolClient, id: string | null | undefined, depth = 0): Promise<string | null> {
  if (!id || depth > 3) return null;
  const row = (await client.query<{ id: string; merged_into: string | null; erased_at: Date | null; status: string }>('SELECT id, merged_into, erased_at, status FROM contacts.contacts WHERE id = $1', [id])).rows[0];
  if (!row || row.erased_at) return null;
  if (row.merged_into) return activeContact(client, row.merged_into, depth + 1);
  return row.status === 'active' ? row.id : null;
}

/** The person: a server's user id; else the browser / device a server already joined to someone. */
export async function sdkPerson(client: pg.PoolClient, secret: string, source: SdkSource, ids: { userId: string | null; anonymousId: string | null; deviceId: string | null }): Promise<{ contactId: string | null; device: string | null }> {
  const anonymous = ids.anonymousId ? anonymousHash(secret, source.tenant_id, ids.anonymousId) : null;
  const device = ids.deviceId ? anonymousHash(secret, source.tenant_id, `device:${ids.deviceId}`) : null;
  const { rows } = await client.query<{ kind: string; contact_id: string | null }>(
    `SELECT kind, contact_id FROM cdp.identifiers WHERE (kind = 'user_id' AND value = $1) OR (kind = 'anonymous_id' AND value = $2) OR (kind = 'device_id' AND value = $3)`,
    [ids.userId, anonymous, device],
  );
  const of = (kind: string) => rows.find((row) => row.kind === kind)?.contact_id ?? null;
  const contact = isPublicPlatform(source.platform) ? (of('anonymous_id') ?? of('device_id')) : (of('user_id') ?? of('anonymous_id') ?? of('device_id'));
  return { contactId: await activeContact(client, contact), device: device ?? anonymous };
}
