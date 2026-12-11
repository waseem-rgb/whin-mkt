// M21-01: the public Events API. A source's write key (Authorization header or the body) names the
// company; each event is checked (cdp-rules), the country pack's consent rule decides what may be
// kept (WD-248), messageIds are accepted once, and a known person's events go on the timeline (so
// segments, scoring and journeys see them); other kept events go to the event log as cdp.<type>.
// Public (client) keys never reach an existing contact by email or phone: only a server source
// joins a user id to a person (WD-247).
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type pg from 'pg';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { EventLogService } from '../../eventlog/eventlog.service.js';
import { registerLoop } from '../../background/loops.js';
import { AuditService, SYSTEM } from '../audit/audit.service.js';
import { normaliseEmail, toE164 } from '../contacts/contact-input.js';
import { CountryPacksService } from '../country-packs/country-packs.service.js';
import { checkLimits } from '../identity/request-limits.js';
import { companyActive, onlyActive } from '../platform/site-settings.js';
import { anonymousHash, CDP_LIMITS, type CdpPlatform, type CleanEvent, consentDecision, hashWriteKey, isPublicPlatform, keyFrom, type LedgerStatus, MemoryWindow, readBody, readEvent, WRITE_KEY_FORMAT } from './cdp-rules.js';

const NO_COMPANY = '00000000-0000-0000-0000-000000000000';
const DAY = 86_400_000;

/** clientIp: the visitor's address (the client-IP middleware's); left out by in-process callers (load test). */
export type IngestMeta = { authorization?: string; origin?: string; privacySignal: boolean; clientIp?: string };
export type RefusalReason = 'invalid' | 'privacy_signal' | 'too_old';
export type IngestResult = { received: number; kept: number; counted: number; duplicates: number; refused: { index: number; reason: RefusalReason }[] };

type Source = { id: string; tenant_id: string; name: string; platform: CdpPlatform; brand_id: string | null; allowed_origins: string[] };

@Injectable()
export class CdpIngestService implements OnModuleInit {
  private readonly logger = new Logger('CdpIngest');
  /** Requests per address before the key lookup (fix round 1). */
  readonly addressWindow = new MemoryWindow(CDP_LIMITS.ipRequestsPerMinute, 60_000);

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(CountryPacksService) private readonly packs: CountryPacksService,
    @Inject(EventLogService) private readonly eventLog: EventLogService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  onModuleInit(): void {
    registerLoop({ name: 'cdp.retention', everyMs: 60 * 60_000, firstAfterMs: 10 * 60_000, run: () => this.purgeEverywhere() });
  }

  hashAnonymous(tenantId: string, raw: string): string {
    return anonymousHash(this.config.authSecret, tenantId, raw);
  }

  /** POST /v1/public/cdp/events and /batch. The body is the raw text (JSON, also sent as text/plain). */
  async ingest(rawBody: unknown, meta: IngestMeta, now = new Date()): Promise<IngestResult> {
    let body: unknown = rawBody;
    if (typeof rawBody === 'string' || Buffer.isBuffer(rawBody)) {
      const text = rawBody.toString();
      if (Buffer.byteLength(text) > CDP_LIMITS.bodyBytes) throw new ApiError(413, 'payload_too_large');
      try {
        body = JSON.parse(text);
      } catch {
        throw new ApiError(400, 'cdp_event_invalid');
      }
    }
    const read = readBody(body);
    if (!read.ok) throw new ApiError(read.code === 'cdp_batch_too_large' ? 413 : 400, read.code);
    const key = keyFrom(meta.authorization, read.writeKey);
    if (!key || !WRITE_KEY_FORMAT.test(key)) throw new ApiError(401, 'cdp_key_invalid');
    // Fix round 1: a cheap per-address limit (memory only) before the key is looked up.
    const address = meta.clientIp !== undefined ? meta.clientIp || 'unknown' : null;
    if (address !== null && !this.addressWindow.hit(address)) throw new ApiError(429, 'too_many_requests');
    const found = await this.database.inTenant(NO_COMPANY, async (client) => (await client.query<{ id: string; tenant_id: string }>('SELECT * FROM cdp.source_by_key($1)', [hashWriteKey(key)])).rows[0]);
    if (!found || !(await companyActive(this.database.pool, found.tenant_id))) throw new ApiError(401, 'cdp_key_invalid');
    const source = await this.database.inTenant(found.tenant_id, async (client) => (await client.query<Source>('SELECT id, tenant_id, name, platform, brand_id, allowed_origins FROM cdp.sources WHERE id = $1', [found.id])).rows[0]!);
    const publicKey = isPublicPlatform(source.platform);
    // Requests per key; EVENTS per company, public and server keys each with a budget of their own;
    // events per visitor address for public keys (WD-246).
    const events = read.events.length;
    await checkLimits(this.database.pool, [
      { key: `cdp:key:${found.id}`, max: CDP_LIMITS.keyPerMinute, seconds: 60 },
      publicKey
        ? { key: `cdp:company:${found.tenant_id}:public`, max: CDP_LIMITS.companyPublicEventsPerMinute, seconds: 60, cost: events }
        : { key: `cdp:company:${found.tenant_id}:server`, max: CDP_LIMITS.companyServerEventsPerMinute, seconds: 60, cost: events },
      ...(publicKey && address !== null ? [{ key: `cdp:ip:${found.tenant_id}:${address}`, max: CDP_LIMITS.publicIpEventsPerMinute, seconds: 60, cost: events }] : []),
    ]);
    return this.database.inTenant(found.tenant_id, (client) => this.forSource(client, found.id, read.events, meta, now));
  }

  /**
   * M22-06: events a connector forwards (Segment), under the connector's own server source, in the
   * company's transaction: the same checks, consent rule, once-per-messageId and identity as the API.
   */
  ingestFromConnector(client: pg.PoolClient, sourceId: string, events: unknown[], now = new Date()): Promise<IngestResult> {
    return this.forSource(client, sourceId, events, { privacySignal: false }, now);
  }

  private async forSource(client: pg.PoolClient, sourceId: string, events: unknown[], meta: IngestMeta, now: Date): Promise<IngestResult> {
    const read = { events };
    const source = (await client.query<Source>('SELECT id, tenant_id, name, platform, brand_id, allowed_origins FROM cdp.sources WHERE id = $1', [sourceId])).rows[0]!;
    if (source.allowed_origins.length && meta.origin !== undefined && !source.allowed_origins.includes(meta.origin.toLowerCase())) throw new ApiError(403, 'cdp_origin_not_allowed');
    const company = (await client.query<{ country: string }>(`SELECT country FROM tenant.companies WHERE id = current_setting('app.tenant_id')::uuid`)).rows[0]!;
    const pack = this.packs.get(company.country);
    const rules = { required: pack.tracking?.analyticsConsentRequired ?? true, retentionDays: pack.tracking?.retentionDays ?? 180, country: company.country };
    const result: IngestResult = { received: read.events.length, kept: 0, counted: 0, duplicates: 0, refused: [] };
    for (const [index, raw] of read.events.entries()) {
      const outcome = await this.one(client, source, rules, raw, meta, now);
      if (outcome === 'kept') result.kept += 1;
      else if (outcome === 'counted') result.counted += 1;
      else if (outcome === 'duplicate') result.duplicates += 1;
      else result.refused.push({ index, reason: outcome });
    }
    const refused: Record<string, number> = {};
    for (const item of result.refused) refused[item.reason] = (refused[item.reason] ?? 0) + 1;
    await client.query(
      `INSERT INTO cdp.daily_stats (source_id, day, received, kept, counted, duplicates, refused) VALUES ($1, $2::date, $3, $4, $5, $6, $7::jsonb)
       ON CONFLICT (source_id, day) DO UPDATE SET received = cdp.daily_stats.received + EXCLUDED.received, kept = cdp.daily_stats.kept + EXCLUDED.kept,
         counted = cdp.daily_stats.counted + EXCLUDED.counted, duplicates = cdp.daily_stats.duplicates + EXCLUDED.duplicates,
         refused = (SELECT coalesce(jsonb_object_agg(k, v), '{}'::jsonb) FROM (
           SELECT k, sum(v::int) AS v FROM (SELECT * FROM jsonb_each_text(cdp.daily_stats.refused) UNION ALL SELECT * FROM jsonb_each_text(EXCLUDED.refused)) x(k, v) GROUP BY k) y)`,
      [source.id, now.toISOString().slice(0, 10), result.received, result.kept, result.counted, result.duplicates, JSON.stringify(refused)],
    );
    if (result.kept) await client.query('UPDATE cdp.sources SET last_event_at = $2 WHERE id = $1 AND (last_event_at IS NULL OR last_event_at < $2)', [source.id, now]);
    return result;
  }

  private async ledger(client: pg.PoolClient, contactId: string): Promise<{ analytics: LedgerStatus; marketing: LedgerStatus }> {
    const { rows } = await client.query<{ purpose: string; status: LedgerStatus }>(
      `SELECT DISTINCT ON (purpose) purpose, status FROM contacts.consent_records WHERE contact_id = $1 AND purpose IN ('site_analytics', 'site_marketing') ORDER BY purpose, occurred_at DESC, seq DESC`,
      [contactId],
    );
    const of = (purpose: string) => rows.find((row) => row.purpose === purpose)?.status;
    return { analytics: of('site_analytics'), marketing: of('site_marketing') };
  }

  private async activeContact(client: pg.PoolClient, id: string | null | undefined): Promise<string | null> {
    if (!id) return null;
    // A merged contact's events go to the one it was merged into.
    const { rows } = await client.query<{ id: string; merged_into: string | null; erased_at: Date | null; status: string }>('SELECT id, merged_into, erased_at, status FROM contacts.contacts WHERE id = $1', [id]);
    const row = rows[0];
    if (!row || row.erased_at) return null;
    if (row.merged_into) return this.activeContact(client, row.merged_into === id ? null : row.merged_into);
    return row.status === 'active' ? row.id : null;
  }

  /** The person a server identify's traits name: same email, else the same phone / WhatsApp. */
  private async byTraits(client: pg.PoolClient, event: CleanEvent, country: string): Promise<{ id: string | null; email: string | null; phone: string | null }> {
    const email = event.traits.email ? normaliseEmail(event.traits.email) : null;
    const phone = event.traits.phone ? toE164(event.traits.phone, country) : null;
    return { id: await this.findByValues(client, email, phone), email, phone };
  }

  private async findByValues(client: pg.PoolClient, email: string | null, phone: string | null): Promise<string | null> {
    if (!email && !phone) return null;
    const { rows } = await client.query<{ id: string }>(
      `SELECT id FROM contacts.contacts WHERE status = 'active' AND erased_at IS NULL AND merged_into IS NULL
          AND (($1::text IS NOT NULL AND email = $1) OR ($2::text IS NOT NULL AND (phone = $2 OR whatsapp = $2)))
        ORDER BY (email = $1) DESC NULLS LAST, seq LIMIT 1`,
      [email, phone],
    );
    return rows[0]?.id ?? null;
  }

  private async one(client: pg.PoolClient, source: Source, rules: { required: boolean; retentionDays: number; country: string }, raw: unknown, meta: IngestMeta, now: Date): Promise<'kept' | 'counted' | 'duplicate' | RefusalReason> {
    const read = readEvent(raw, now);
    if (!read.ok) return 'invalid';
    const event = read.event;
    const publicKey = isPublicPlatform(source.platform);
    // A browser's Global Privacy Control / Do-Not-Track (sent by the browser itself) drops the event.
    if (publicKey && meta.privacySignal) return 'privacy_signal';
    const occurredAt = event.timestamp ?? now;
    if (occurredAt.getTime() < now.getTime() - rules.retentionDays * DAY) return 'too_old';
    const anonymous = event.anonymousId ? this.hashAnonymous(source.tenant_id, event.anonymousId) : null;

    // Who it is, as far as the graph knows: the user id's person, else the browser / device's.
    const known = await client.query<{ kind: string; contact_id: string | null }>(
      `SELECT kind, contact_id FROM cdp.identifiers WHERE (kind = 'user_id' AND value = $1) OR (kind = 'anonymous_id' AND value = $2)`,
      [event.userId, anonymous],
    );
    const userOwner = known.rows.find((row) => row.kind === 'user_id')?.contact_id ?? null;
    const browserOwner = known.rows.find((row) => row.kind === 'anonymous_id')?.contact_id ?? null;
    let contactId: string | null;
    if (!publicKey) contactId = await this.activeContact(client, userOwner ?? browserOwner);
    else if (userOwner && userOwner !== browserOwner) {
      // Fix round 1 (WD-247): anyone can send a known user id with a public key. Only a browser /
      // device a server already joined to that same person reaches them; otherwise the event waits
      // (no person, no ledger lookup, so the caller's own consent flags never unlock anyone).
      contactId = null;
    } else contactId = await this.activeContact(client, browserOwner);
    let traitsMatch: { id: string | null; email: string | null; phone: string | null } | null = null;
    if (!contactId && event.type === 'identify' && !publicKey) {
      traitsMatch = await this.byTraits(client, event, rules.country);
      contactId = traitsMatch.id;
    }
    const decision = consentDecision({ required: rules.required, flags: event.consent, ledger: contactId ? await this.ledger(client, contactId) : undefined, privacySignal: false });
    if (!decision.keep) return 'counted';
    if (!decision.link) {
      // Kept for the browser / device only: no user id, no person.
      if (!anonymous) return 'counted';
      contactId = null;
    } else if (!contactId && traitsMatch && (traitsMatch.email || traitsMatch.phone)) {
      contactId = await this.createContact(client, source, event, traitsMatch, occurredAt);
    }
    const userId = decision.link ? event.userId : null;
    const consent = { analytics: decision.keep, marketing: decision.link };
    // M21-03: a device id is kept only as a keyed hash, like an anonymous id.
    const device = event.context.deviceId ? this.hashAnonymous(source.tenant_id, `device:${event.context.deviceId}`) : null;
    if (device) event.context = { ...event.context, deviceId: device };
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO cdp.events (source_id, message_id, type, name, anonymous_id, user_id, contact_id, properties, context, consent, on_timeline, occurred_at, received_at)
       VALUES ($1, coalesce($2, gen_random_uuid()::text), $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
       ON CONFLICT (tenant_id, source_id, message_id) DO NOTHING RETURNING id`,
      [source.id, event.messageId, event.type, event.name, anonymous, userId, contactId, JSON.stringify(event.properties), JSON.stringify(event.context), JSON.stringify(consent), contactId !== null && event.type !== 'identify', occurredAt, now],
    );
    if (!inserted.rowCount) return 'duplicate';

    // The identifiers seen with this event. A public key never links or re-points a browser / device
    // (its contact is only ever the one a server gave it), and never changes the user id hint of one
    // already linked (so a later server identify of that user id cannot pull it away, WD-247).
    if (anonymous) {
      const linkTo = publicKey ? null : contactId;
      await client.query(
        `INSERT INTO cdp.identifiers (kind, value, contact_id, user_hint, source_id, linked_via, first_seen_at, last_seen_at) VALUES ('anonymous_id', $1, $2, $3, $4, $5, $6, $6)
         ON CONFLICT (tenant_id, kind, value) DO UPDATE SET contact_id = coalesce(EXCLUDED.contact_id, cdp.identifiers.contact_id),
           user_hint = CASE WHEN $7 AND cdp.identifiers.contact_id IS NOT NULL THEN cdp.identifiers.user_hint ELSE coalesce(EXCLUDED.user_hint, cdp.identifiers.user_hint) END,
           linked_via = CASE WHEN EXCLUDED.contact_id IS NOT NULL AND EXCLUDED.contact_id IS DISTINCT FROM cdp.identifiers.contact_id THEN EXCLUDED.linked_via ELSE cdp.identifiers.linked_via END,
           last_seen_at = greatest(cdp.identifiers.last_seen_at, EXCLUDED.last_seen_at)`,
        [anonymous, linkTo, userId, source.id, linkTo ? (userId ? 'user_id' : 'identify') : null, occurredAt, publicKey],
      );
    }
    if (device) {
      await client.query(
        `INSERT INTO cdp.identifiers (kind, value, contact_id, source_id, linked_via, first_seen_at, last_seen_at) VALUES ('device_id', $1, $2, $3, $4, $5, $5)
         ON CONFLICT (tenant_id, kind, value) DO UPDATE SET
           contact_id = CASE WHEN $6 THEN coalesce(cdp.identifiers.contact_id, EXCLUDED.contact_id) ELSE coalesce(EXCLUDED.contact_id, cdp.identifiers.contact_id) END,
           linked_via = coalesce(cdp.identifiers.linked_via, EXCLUDED.linked_via), last_seen_at = greatest(cdp.identifiers.last_seen_at, EXCLUDED.last_seen_at)`,
        [device, contactId, source.id, contactId ? 'device' : null, occurredAt, publicKey],
      );
    }
    if (userId) {
      // Only a server source may join a user id to a person (WD-247); a public key's user id waits.
      const owner = !publicKey && contactId ? contactId : null;
      await client.query(
        `INSERT INTO cdp.identifiers (kind, value, contact_id, source_id, linked_via, first_seen_at, last_seen_at) VALUES ('user_id', $1, $2, $3, $4, $5, $5)
         ON CONFLICT (tenant_id, kind, value) DO UPDATE SET contact_id = coalesce(EXCLUDED.contact_id, cdp.identifiers.contact_id),
           linked_via = coalesce(EXCLUDED.linked_via, cdp.identifiers.linked_via), last_seen_at = greatest(cdp.identifiers.last_seen_at, EXCLUDED.last_seen_at)`,
        [userId, owner, source.id, owner ? 'server_identify' : null, occurredAt],
      );
      if (owner) await this.linkUser(client, userId, owner);
    }
    if (contactId && event.type !== 'identify') await this.toTimeline(client, contactId, source.platform, [{ ...event, occurredAt }]);
    else await this.eventLog.publish(client, source.tenant_id, { name: `cdp.${event.type}`, contactId, source: 'events_api', occurredAt, properties: this.logProperties(event) });
    return 'kept';
  }

  /** What the event log keeps of an event that is not on a timeline (no ids, no traits). */
  private logProperties(event: CleanEvent): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    if (event.name) out.event = event.name;
    if (event.context.page) out.page = event.context.page.path;
    if (Object.keys(event.properties).length && JSON.stringify(event.properties).length <= 2000) out.properties = event.properties;
    return out;
  }

  /**
   * A server source named this user id's person: every browser / device seen with the user id joins
   * them, and their kept events that were given marketing consent go on the person's timeline.
   */
  async linkUser(client: pg.PoolClient, userId: string, contactId: string): Promise<number> {
    const ids = await client.query<{ value: string }>(
      `UPDATE cdp.identifiers SET contact_id = $2, linked_via = 'user_id' WHERE kind = 'anonymous_id' AND user_hint = $1 AND contact_id IS DISTINCT FROM $2 RETURNING value`,
      [userId, contactId],
    );
    return this.moveAnonymous(client, contactId, ids.rows.map((row) => row.value), userId);
  }

  /** The person's waiting events (marketing consent given when they were sent) go on the timeline. */
  async moveAnonymous(client: pg.PoolClient, contactId: string, anonymousHashes: string[], userId: string | null = null): Promise<number> {
    const { rows } = await client.query<{ type: CleanEvent['type']; name: string | null; properties: Record<string, unknown>; context: CleanEvent['context']; occurred_at: Date; platform: CdpPlatform }>(
      `UPDATE cdp.events e SET contact_id = $1, on_timeline = (e.type <> 'identify') FROM cdp.sources s
        WHERE s.id = e.source_id AND e.contact_id IS NULL AND (e.anonymous_id = ANY($2::text[]) OR ($3::text IS NOT NULL AND e.user_id = $3)) AND e.consent->>'marketing' = 'true'
        RETURNING e.type, e.name, e.properties, e.context, e.occurred_at, s.platform`,
      [contactId, anonymousHashes, userId],
    );
    const byPlatform = new Map<CdpPlatform, (Pick<CleanEvent, 'type' | 'name' | 'properties' | 'context'> & { occurredAt: Date })[]>();
    for (const row of rows) {
      if (row.type === 'identify') continue;
      const list = byPlatform.get(row.platform) ?? [];
      list.push({ type: row.type, name: row.name, properties: row.properties, context: row.context, occurredAt: row.occurred_at });
      byPlatform.set(row.platform, list);
    }
    for (const [platform, list] of byPlatform) await this.toTimeline(client, contactId, platform, list);
    return rows.length;
  }

  /** page → page_view; track and screen → site_event (channel web or app), source events_api. */
  private async toTimeline(client: pg.PoolClient, contactId: string, platform: CdpPlatform, events: (Pick<CleanEvent, 'type' | 'name' | 'properties' | 'context'> & { occurredAt: Date })[]): Promise<void> {
    const channel = platform === 'server' || platform === 'javascript' ? 'web' : 'app';
    const rows = events.map((event) => {
      const summary: Record<string, unknown> = { via: 'events_api' };
      if (event.type === 'page') {
        summary.page = event.context.page?.path ?? '/';
        if (event.name) summary.title = event.name;
      } else if (event.type === 'screen') {
        summary.event = 'screen';
        summary.screen = event.name;
      } else summary.event = event.name;
      const props = JSON.stringify(event.properties);
      if (props !== '{}' && props.length <= 1500) summary.props = event.properties;
      return { type: event.type === 'page' ? 'page_view' : 'site_event', summary, at: event.occurredAt.toISOString() };
    });
    if (!rows.length) return;
    await client.query(
      `INSERT INTO contacts.events (contact_id, type, occurred_at, channel, summary, source)
       SELECT $1, x.type, x.at::timestamptz, $2, x.summary, 'events_api' FROM jsonb_to_recordset($3::jsonb) AS x(type text, at text, summary jsonb)`,
      [contactId, channel, JSON.stringify(rows)],
    );
  }

  /** A server identify with an email or phone nobody has yet: a new contact (source events_api). */
  private async createContact(client: pg.PoolClient, source: Source, event: CleanEvent, match: { email: string | null; phone: string | null }, occurredAt: Date): Promise<string | null> {
    // Every contact belongs to a brand: a source without one only finds existing people.
    if (!source.brand_id) return null;
    const traits = event.traits;
    const display = (traits.name || [traits.firstName, traits.lastName].filter(Boolean).join(' ') || match.email?.split('@')[0] || match.phone || 'Events API').slice(0, 200);
    await client.query('SAVEPOINT cdp_contact');
    try {
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO contacts.contacts (first_name, last_name, display_name, email, phone, city, company_name, source, brand_ids)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'events_api', $8) RETURNING id`,
        [traits.firstName ?? null, traits.lastName ?? null, display, match.email, match.phone, traits.city ?? null, traits.company ?? null, [source.brand_id]],
      );
      await client.query('RELEASE SAVEPOINT cdp_contact');
      const id = rows[0]!.id;
      await client.query(`INSERT INTO contacts.events (contact_id, type, occurred_at, summary, source) VALUES ($1, 'created', $2, $3, 'events_api')`, [id, occurredAt, JSON.stringify({ via: source.name.slice(0, 120) })]);
      await this.audit.record(client, { action: 'create', actor: SYSTEM, record: { type: 'contact', id, label: 'events_api' }, after: { source: 'events_api', via: source.name, brandIds: source.brand_id } });
      return id;
    } catch (error) {
      await client.query('ROLLBACK TO SAVEPOINT cdp_contact');
      // Made at the same moment by another request: use that one.
      if ((error as { code?: string }).code !== '23505') throw error;
      return this.findByValues(client, match.email, match.phone);
    }
  }

  // ------------------------------------------------------------------ retention and erasure

  /** Events past the pack's tracking retention days go; so do unlinked ids not seen since. */
  async purgeCompany(tenantId: string, now = new Date()): Promise<{ events: number; identifiers: number }> {
    return this.database.inTenant(tenantId, async (client) => {
      const country = (await client.query<{ country: string }>(`SELECT country FROM tenant.companies WHERE id = current_setting('app.tenant_id')::uuid`)).rows[0]!.country;
      const cutoff = new Date(now.getTime() - (this.packs.get(country).tracking?.retentionDays ?? 180) * DAY);
      const events = await client.query('DELETE FROM cdp.events WHERE occurred_at < $1', [cutoff]);
      const identifiers = await client.query('DELETE FROM cdp.identifiers WHERE contact_id IS NULL AND last_seen_at < $1', [cutoff]);
      await client.query(`DELETE FROM cdp.daily_stats WHERE day < $1::date - 400`, [now.toISOString().slice(0, 10)]);
      return { events: events.rowCount ?? 0, identifiers: identifiers.rowCount ?? 0 };
    });
  }

  async purgeEverywhere(now = new Date()): Promise<void> {
    const rows = await onlyActive(this.database.pool, (await this.database.inTenant(NO_COMPANY, (client) => client.query<{ id: string }>('SELECT cdp.companies_with_data() AS id'))).rows);
    for (const { id } of rows) {
      try {
        await this.purgeCompany(id, now);
      } catch (error) {
        this.logger.warn(`CDP retention failed for a company: ${(error as Error).message.split('\n')[0]}`);
      }
    }
    await this.database.pool.query(`DELETE FROM identity.rate_limits WHERE key LIKE 'v1:cdp:%' AND last_request < $1`, [now.getTime() - 10 * 60_000]);
  }
}

/** Erasure (M01-05 rights requests): the person's CDP events and identifiers go, with their devices' events. */
export async function eraseCdpData(client: pg.PoolClient, contactId: string): Promise<number> {
  const ids = await client.query<{ kind: string; value: string }>(`DELETE FROM cdp.identifiers WHERE contact_id = $1 RETURNING kind, value`, [contactId]);
  const userIds = ids.rows.filter((row) => row.kind === 'user_id').map((row) => row.value);
  // Fix round 1: browsers / devices still waiting under the person's user ids (seen with a public
  // key, never joined) go too; a browser joined to someone else only loses the user id hint.
  const waiting = userIds.length
    ? await client.query<{ value: string }>(`DELETE FROM cdp.identifiers WHERE kind = 'anonymous_id' AND contact_id IS NULL AND user_hint = ANY($1::text[]) RETURNING value`, [userIds])
    : { rows: [] };
  if (userIds.length) await client.query('UPDATE cdp.identifiers SET user_hint = NULL WHERE user_hint = ANY($1::text[])', [userIds]);
  const hashes = [...ids.rows.filter((row) => row.kind === 'anonymous_id').map((row) => row.value), ...waiting.rows.map((row) => row.value)];
  // Their events, their browsers' / devices' events, and events still waiting under their user ids.
  const events = await client.query('DELETE FROM cdp.events WHERE contact_id = $1 OR anonymous_id = ANY($2::text[]) OR user_id = ANY($3::text[])', [contactId, hashes, userIds]);
  await client.query('DELETE FROM cdp.match_suggestions WHERE contact_a = $1 OR contact_b = $1', [contactId]);
  await client.query('DELETE FROM cdp.account_members WHERE contact_id = $1', [contactId]);
  await client.query('DELETE FROM cdp.profile_summaries WHERE contact_id = $1', [contactId]);
  return events.rowCount ?? 0;
}
