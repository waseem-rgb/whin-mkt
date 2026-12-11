// M22: what the engine does with the records a connector brings in, per object kind. Shared rules:
// - a person is found through the identity graph first (`<provider>:<id>`, M21-03), then by email,
//   then by phone; a new person is made in the company's first brand with the provider as source;
//   an erased person is never brought back (tombstones); consent is never taken from a provider;
// - WHIN-MKT's own values win: a connector only fills fields that are empty (WD-260);
// - every record is kept once per provider id (hub_records), so a webhook and a sync of the same
//   order or ticket count once;
// - what happened goes on the person's timeline (so the event log, segments, scoring, loyalty and
//   journeys see it) and into the CDP as a kept event of the connector's own server source.
import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { AuditService, SYSTEM } from '../../audit/audit.service.js';
import { maskEmail } from '../../audit/audit-values.js';
import { maskPhone, normaliseEmail, toE164 } from '../../contacts/contact-input.js';
import { erasedValues } from '../../contacts/tombstones.js';
import type { ObjectDef, ObjectKind, ProviderDef } from './catalogue.js';
import type { RemoteRecord } from './connector-client.js';

export type ApplyContext = {
  client: pg.PoolClient;
  tenantId: string;
  connectionId: string;
  provider: ProviderDef;
  object: ObjectDef;
  /** The object's field mapping (person objects): provider field → WHIN-MKT field. */
  mapping: Record<string, string | null>;
  cdpSourceId: string;
  country: string;
  currency: string;
  now: Date;
};
export type Counts = Record<string, number>;
export type KindHandler = (context: ApplyContext, records: RemoteRecord[]) => Promise<Counts>;

/** The person values a record gives (after the mapping). */
export type PersonValues = {
  email?: string | null;
  phone?: string | null;
  first_name?: string | null;
  last_name?: string | null;
  full_name?: string | null;
  company_name?: string | null;
  city?: string | null;
  country?: string | null;
  custom?: Record<string, string>;
};
export type PersonOutcome = 'matched' | 'linked' | 'created' | 'erased' | 'no_identifier' | 'no_brand';

/** The value at a dotted path ("default_address.city") as short text, or null. */
export function pathValue(data: Record<string, unknown>, path: string): string | null {
  let value: unknown = data;
  for (const part of path.split('.')) {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
    value = (value as Record<string, unknown>)[part];
  }
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, 200) : null;
}

/** A record's person values through the mapping. */
export function mapPerson(data: Record<string, unknown>, mapping: Record<string, string | null>): PersonValues {
  const out: PersonValues = {};
  for (const [field, target] of Object.entries(mapping)) {
    if (!target) continue;
    const value = pathValue(data, field);
    if (value === null) continue;
    if (target.startsWith('custom:')) (out.custom ??= {})[target.slice(7)] = value;
    else (out as Record<string, unknown>)[target] = value;
  }
  return out;
}

const COUNTRY_NAMES: Record<string, string> = { india: 'IN', 'united arab emirates': 'AE', uae: 'AE', 'saudi arabia': 'SA', oman: 'OM', qatar: 'QA', bahrain: 'BH', kuwait: 'KW' };
export function countryCode(value: string | null | undefined, fallback: string): string {
  if (!value) return fallback;
  const text = value.trim();
  if (/^[A-Za-z]{2}$/.test(text)) return text.toUpperCase();
  return COUNTRY_NAMES[text.toLowerCase()] ?? fallback;
}

/** "12999" paise → "129.99"; exact, no floats. */
export function minorToDecimal(minor: unknown, digits = 2): string | null {
  const text = typeof minor === 'number' && Number.isSafeInteger(minor) ? String(minor) : typeof minor === 'string' && /^\d{1,16}$/.test(minor) ? minor : null;
  if (text === null || BigInt(text) < 0n) return null;
  const padded = text.padStart(digits + 1, '0');
  return `${padded.slice(0, -digits)}.${padded.slice(-digits)}`;
}

/** A decimal amount as text ("1499.5" → "1499.50"), or null. */
export function decimal(value: unknown): string | null {
  const text = typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value.toFixed(2) : typeof value === 'string' ? value.trim() : null;
  if (!text || !/^\d{1,14}(\.\d{1,4})?$/.test(text)) return null;
  return text.includes('.') ? (text.split('.')[1]!.length === 1 ? `${text}0` : text) : `${text}.00`;
}

export function currencyOf(value: unknown, fallback: string): string {
  return typeof value === 'string' && /^[A-Za-z]{3}$/.test(value) ? value.toUpperCase() : fallback;
}

export function timeOf(value: unknown, fallback: Date): Date {
  if (typeof value === 'number' && Number.isFinite(value)) return new Date(value > 1e12 ? value : value * 1000);
  if (typeof value === 'string' && !Number.isNaN(Date.parse(value))) return new Date(value);
  return fallback;
}

@Injectable()
export class HubRecordsService {
  private readonly handlers = new Map<ObjectKind, KindHandler>();

  constructor(@Inject(AuditService) private readonly audit: AuditService) {
    this.handlers.set('person', (context, records) => this.people(context, records));
  }

  /** A story adds what its object kind does with records (orders, tickets…). */
  register(kind: ObjectKind, handler: KindHandler): void {
    this.handlers.set(kind, handler);
  }

  handles(kind: ObjectKind): boolean {
    return this.handlers.has(kind);
  }

  async apply(context: ApplyContext, records: RemoteRecord[]): Promise<Counts> {
    const handler = this.handlers.get(context.object.kind);
    if (!handler) return { received: records.length, skipped: records.length };
    return handler(context, records);
  }

  /** The connector's own CDP server source (made once): its events are kept under it. */
  async ensureCdpSource(client: pg.PoolClient, connectionId: string, provider: ProviderDef): Promise<string> {
    const existing = (await client.query<{ cdp_source_id: string | null }>('SELECT cdp_source_id FROM integrations.hub_connections WHERE id = $1', [connectionId])).rows[0]?.cdp_source_id;
    if (existing) return existing;
    const brand = (await client.query<{ id: string }>(`SELECT id FROM tenant.brands WHERE status = 'active' ORDER BY created_at LIMIT 1`)).rows[0]?.id ?? null;
    // No one ever holds this source's key: connectors write their events directly (WD-260).
    const key = randomBytes(32).toString('base64url');
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO cdp.sources (name, platform, brand_id, prefix, key_hash, created_by_name) VALUES ($1, 'server', $2, $3, $4, $5) RETURNING id`,
      [`${provider.name} connector`.slice(0, 80), brand, `whcdp_${key.slice(0, 4)}`, createHash('sha256').update(`whcdp_${key}`).digest('hex'), provider.name.slice(0, 200)],
    );
    await client.query('UPDATE integrations.hub_connections SET cdp_source_id = $2 WHERE id = $1', [connectionId, rows[0]!.id]);
    return rows[0]!.id;
  }

  // ------------------------------------------------------------------ people

  private async people(context: ApplyContext, records: RemoteRecord[]): Promise<Counts> {
    const counts: Counts = { received: records.length, created: 0, matched: 0, skipped: 0, erased: 0 };
    for (const record of records) {
      const values = mapPerson(record.data, context.mapping);
      const outcome = await this.person(context, record.id, values, true);
      if (outcome.outcome === 'created') counts.created! += 1;
      else if (outcome.outcome === 'matched' || outcome.outcome === 'linked') counts.matched! += 1;
      else if (outcome.outcome === 'erased') counts.erased! += 1;
      else counts.skipped! += 1;
      if (outcome.contactId) await this.keep(context, context.object.key, record.id, outcome.contactId, { updatedAt: record.updatedAt });
    }
    return counts;
  }

  /**
   * The WHIN-MKT person for a provider's person id and values: the identity graph, then email, then
   * phone; made when `create` and an email or phone is given. Fills only empty fields.
   */
  async person(context: ApplyContext, externalId: string | null, values: PersonValues, create: boolean): Promise<{ contactId: string | null; outcome: PersonOutcome }> {
    const { client } = context;
    const email = values.email ? normaliseEmail(values.email) : null;
    const country = countryCode(values.country, context.country);
    const phone = values.phone ? toE164(values.phone, country) : null;
    const identifier = externalId ? `${context.provider.id}:${externalId}`.slice(0, 200) : null;
    let contactId: string | null = null;
    let linkedBefore = false;
    if (identifier) {
      const known = await client.query<{ contact_id: string | null }>(
        `SELECT i.contact_id FROM cdp.identifiers i JOIN contacts.contacts c ON c.id = i.contact_id
          WHERE i.kind = 'user_id' AND i.value = $1 AND c.status = 'active' AND c.erased_at IS NULL AND c.merged_into IS NULL`,
        [identifier],
      );
      contactId = known.rows[0]?.contact_id ?? null;
      linkedBefore = contactId !== null;
    }
    if (!contactId && (email || phone)) {
      const { rows } = await client.query<{ id: string }>(
        `SELECT id FROM contacts.contacts WHERE status = 'active' AND erased_at IS NULL AND merged_into IS NULL
            AND (($1::text IS NOT NULL AND email = $1) OR ($2::text IS NOT NULL AND (phone = $2 OR whatsapp = $2)))
          ORDER BY coalesce(email = $1, false) DESC, seq LIMIT 1`,
        [email, phone],
      );
      contactId = rows[0]?.id ?? null;
    }
    let outcome: PersonOutcome = linkedBefore ? 'matched' : 'linked';
    if (!contactId) {
      if (!email && !phone) return { contactId: null, outcome: 'no_identifier' };
      const erased = await erasedValues(client, [...(email ? [{ kind: 'email' as const, value: email }] : []), ...(phone ? [{ kind: 'phone' as const, value: phone }] : [])]);
      if (erased.size) return { contactId: null, outcome: 'erased' };
      if (!create) return { contactId: null, outcome: 'no_identifier' };
      const brand = (await client.query<{ id: string }>(`SELECT id FROM tenant.brands WHERE status = 'active' ORDER BY created_at LIMIT 1`)).rows[0]?.id;
      if (!brand) return { contactId: null, outcome: 'no_brand' };
      contactId = await this.createPerson(context, values, email, phone, country, brand);
      if (!contactId) return { contactId: null, outcome: 'no_identifier' };
      outcome = 'created';
    } else {
      await this.fillBlanks(context, contactId, values, email, phone);
    }
    if (identifier) {
      await client.query(
        `INSERT INTO cdp.identifiers (kind, value, contact_id, source_id, linked_via, first_seen_at, last_seen_at) VALUES ('user_id', $1, $2, $3, 'connector', $4, $4)
         ON CONFLICT (tenant_id, kind, value) DO UPDATE SET contact_id = EXCLUDED.contact_id, linked_via = 'connector', last_seen_at = greatest(cdp.identifiers.last_seen_at, EXCLUDED.last_seen_at)`,
        [identifier, contactId, context.cdpSourceId, context.now],
      );
    }
    if (outcome === 'linked') {
      await client.query(`INSERT INTO contacts.events (contact_id, type, occurred_at, summary, source) VALUES ($1, 'connector_linked', $2, $3, $4)`, [
        contactId,
        context.now,
        JSON.stringify({ via: context.provider.name }),
        context.provider.id,
      ]);
    }
    return { contactId, outcome };
  }

  private async createPerson(context: ApplyContext, values: PersonValues, email: string | null, phone: string | null, country: string, brand: string): Promise<string | null> {
    const { client } = context;
    let first = values.first_name ?? null;
    let last = values.last_name ?? null;
    if (!first && !last && values.full_name) {
      const [head, ...rest] = values.full_name.split(/\s+/);
      first = head ?? null;
      last = rest.join(' ') || null;
    }
    const display = ([first, last].filter(Boolean).join(' ') || values.full_name || email?.split('@')[0] || phone || context.provider.name).slice(0, 200);
    await client.query('SAVEPOINT hub_person');
    try {
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO contacts.contacts (first_name, last_name, display_name, email, phone, city, country, company_name, source, brand_ids, custom, language)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, ARRAY[$10]::uuid[], $11, 'en') RETURNING id`,
        [first, last, display, email, phone, values.city ?? null, country, values.company_name ?? null, context.provider.id, brand, JSON.stringify(values.custom ?? {})],
      );
      await client.query('RELEASE SAVEPOINT hub_person');
      const id = rows[0]!.id;
      await client.query(`INSERT INTO contacts.events (contact_id, type, occurred_at, summary, source) VALUES ($1, 'created', $2, $3, $4)`, [id, context.now, JSON.stringify({ via: context.provider.name }), context.provider.id]);
      await this.audit.record(client, {
        action: 'create',
        actor: SYSTEM,
        record: { type: 'contact', id, label: display },
        after: { displayName: display, email: email && maskEmail(email), phone: maskPhone(phone), source: context.provider.id },
      });
      return id;
    } catch (error) {
      await client.query('ROLLBACK TO SAVEPOINT hub_person');
      // Made at the same moment by another sync or webhook: that one is used next time.
      if ((error as { code?: string }).code === '23505') return null;
      throw error;
    }
  }

  /**
   * WHIN-MKT's values win: only empty fields are filled (a clash on email / phone leaves it empty).
   * An email or phone that belonged to an erased person (tombstone) is never filled in (WD-260).
   */
  private async fillBlanks(context: ApplyContext, contactId: string, values: PersonValues, email: string | null, phone: string | null): Promise<void> {
    const { client } = context;
    if (email || phone) {
      const erased = await erasedValues(client, [...(email ? [{ kind: 'email' as const, value: email }] : []), ...(phone ? [{ kind: 'phone' as const, value: phone }] : [])]);
      if (email && erased.has(`email:${email}`)) email = null;
      if (phone && erased.has(`phone:${phone}`)) phone = null;
    }
    await client.query('SAVEPOINT hub_fill');
    try {
      await client.query(
        `UPDATE contacts.contacts SET first_name = coalesce(first_name, $2), last_name = coalesce(last_name, $3), company_name = coalesce(company_name, $4),
            city = coalesce(city, $5), email = coalesce(email, $6), phone = coalesce(phone, $7),
            custom = $8::jsonb || custom
          WHERE id = $1 AND (first_name IS NULL AND $2::text IS NOT NULL OR last_name IS NULL AND $3::text IS NOT NULL OR company_name IS NULL AND $4::text IS NOT NULL
             OR city IS NULL AND $5::text IS NOT NULL OR email IS NULL AND $6::text IS NOT NULL OR phone IS NULL AND $7::text IS NOT NULL
             OR NOT (custom ?& (SELECT coalesce(array_agg(k), '{}') FROM jsonb_object_keys($8::jsonb) k)))`,
        [contactId, values.first_name ?? null, values.last_name ?? null, values.company_name ?? null, values.city ?? null, email, phone, JSON.stringify(values.custom ?? {})],
      );
      await client.query('RELEASE SAVEPOINT hub_fill');
    } catch (error) {
      await client.query('ROLLBACK TO SAVEPOINT hub_fill');
      if ((error as { code?: string }).code !== '23505') throw error;
    }
  }

  // ------------------------------------------------------------------ shared by the other kinds

  /**
   * Keeps a provider record once (its person and small state). Returns whether it is new, and the
   * state it had before (so a status change, e.g. a ticket solved, is noticed once).
   */
  async keep(context: ApplyContext, object: string, externalId: string, contactId: string | null, state: Record<string, unknown>): Promise<{ created: boolean; before: Record<string, unknown> | null }> {
    const { rows } = await context.client.query<{ before: Record<string, unknown> | null; created: boolean }>(
      `WITH old AS (SELECT state FROM integrations.hub_records WHERE connection_id = $1 AND object = $2 AND external_id = $3)
       INSERT INTO integrations.hub_records (connection_id, object, external_id, contact_id, state, updated_at) VALUES ($1, $2, $3, $4, $5, now())
       ON CONFLICT (connection_id, object, external_id) DO UPDATE SET contact_id = coalesce(EXCLUDED.contact_id, integrations.hub_records.contact_id),
         -- What was claimed (recorded once) stays claimed, whatever the record says later.
         state = EXCLUDED.state || CASE WHEN integrations.hub_records.state ? 'claimed' THEN jsonb_build_object('claimed', integrations.hub_records.state->'claimed') ELSE '{}'::jsonb END,
         updated_at = now()
       RETURNING (SELECT state FROM old) AS before, (xmax = 0) AS created`,
      [context.connectionId, object, externalId.slice(0, 200), contactId, JSON.stringify(state)],
    );
    return { created: rows[0]!.created, before: rows[0]!.before };
  }

  /**
   * Claims a happening of a kept record once (e.g. "purchase"): true only the first time, ever, even
   * when the record later goes cancelled and back, or two webhooks race (the row lock decides).
   * With `unlessClaimed`, nothing is claimed when that other happening already was.
   */
  async claim(context: ApplyContext, object: string, externalId: string, what: string, unlessClaimed: string | null = null): Promise<boolean> {
    const { rowCount } = await context.client.query(
      `UPDATE integrations.hub_records SET state = jsonb_set(state, '{claimed}', coalesce(state->'claimed', '{}'::jsonb) || jsonb_build_object($4::text, true))
        WHERE connection_id = $1 AND object = $2 AND external_id = $3 AND NOT coalesce((state->'claimed'->>$4)::boolean, false)
          AND ($5::text IS NULL OR NOT coalesce((state->'claimed'->>$5)::boolean, false))`,
      [context.connectionId, object, externalId.slice(0, 200), what, unlessClaimed],
    );
    return rowCount === 1;
  }

  /** A timeline entry (with an amount for purchases and refunds); the event log trigger publishes it. */
  async timeline(context: ApplyContext, contactId: string, type: string, summary: Record<string, string | number | boolean | null>, occurredAt: Date, amount: { amount: string; currency: string } | null = null): Promise<void> {
    await context.client.query(
      `INSERT INTO contacts.events (contact_id, type, occurred_at, channel, summary, source, amount, currency) VALUES ($1, $2, $3, NULL, $4, $5, $6, $7)`,
      [contactId, type, occurredAt, JSON.stringify({ via: context.provider.name, ...summary }), context.provider.id, amount?.amount ?? null, amount?.currency ?? null],
    );
  }

  /** The same happening as a kept CDP event of the connector's server source (once per message id). */
  async cdpEvent(context: ApplyContext, messageId: string, name: string, contactId: string | null, properties: Record<string, unknown>, occurredAt: Date): Promise<boolean> {
    const result = await context.client.query(
      `INSERT INTO cdp.events (source_id, message_id, type, name, user_id, contact_id, properties, context, consent, on_timeline, occurred_at, received_at)
       VALUES ($1, $2, 'track', $3, NULL, $4, $5, $6, '{"analytics": true, "marketing": false}', $7, $8, $9)
       ON CONFLICT (tenant_id, source_id, message_id) DO NOTHING`,
      [context.cdpSourceId, messageId.slice(0, 100), name.slice(0, 80), contactId, JSON.stringify(properties), JSON.stringify({ library: { name: `connector:${context.provider.id}` } }), contactId !== null, occurredAt, context.now],
    );
    if (result.rowCount) await context.client.query('UPDATE cdp.sources SET last_event_at = greatest(coalesce(last_event_at, $2), $2) WHERE id = $1', [context.cdpSourceId, context.now]);
    return (result.rowCount ?? 0) > 0;
  }
}

/** Erasure (M01-05): what connectors brought in about the person goes. */
export async function eraseHubData(client: pg.PoolClient, contactId: string): Promise<void> {
  await client.query('DELETE FROM integrations.hub_records WHERE contact_id = $1', [contactId]);
}
