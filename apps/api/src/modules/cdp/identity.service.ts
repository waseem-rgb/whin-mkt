// M21-03: the identity graph. Each profile's identifiers (emails, phones, CRM id, the company's user
// ids, browsers and devices, website visitors) with where and when they were first seen; possible
// matches between profiles scored by explainable signals (identity-rules.ts), found when a profile
// gets a new identifier (event log subscriber) and nightly in batches. A person merges or dismisses
// each suggestion (nothing merges automatically, WD-251); dismissed pairs are not suggested again.
// contacts:view reads; contacts:edit decides and sets the threshold (audited).
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type pg from 'pg';
import { registerLoop } from '../../background/loops.js';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { registerSubscriber } from '../../eventlog/eventlog.service.js';
import { maskEmail } from '../audit/audit-values.js';
import { AuditService } from '../audit/audit.service.js';
import { isUuid, maskPhone } from '../contacts/contact-input.js';
import { ContactsService } from '../contacts/contacts.service.js';
import { can, type CompanyContext } from '../identity/session-context.js';
import { onlyActive } from '../platform/site-settings.js';
import { DEFAULT_THRESHOLD, ipNetwork, type MatchProfile, orderedPair, scorePair, type Signal, STORE_FLOOR, validThreshold } from './identity-rules.js';

/** Event log names that mean "this profile may have a new identifier". */
const MATCH_ON = new Set(['cdp.identify', 'contact.created', 'contact.merged', 'contact.crm_synced']);
/** contact.changed counts when one of these fields changed. */
const MATCH_FIELDS = new Set(['display_name', 'email', 'phone', 'whatsapp', 'city', 'crm_id', 'status']);
const REPLAY_MS = 2 * 24 * 60 * 60_000;
/** Profiles per company per night beyond those changed since the last run. */
const NIGHTLY_BATCH = 2000;
const CANDIDATES = 40;
const NO_COMPANY = '00000000-0000-0000-0000-000000000000';

export type MatchPerson = { id: string; displayName: string; email: string | null; phone: string | null; city: string | null; createdAt: string; source: string };
export type MatchSuggestion = { id: string; score: number; signals: Signal[]; status: string; foundBy: string; a: MatchPerson; b: MatchPerson; createdAt: string; updatedAt: string };

export type IdentifierView = {
  kind: 'email' | 'phone' | 'whatsapp' | 'crm_id' | 'user_id' | 'anonymous_id' | 'device_id' | 'website_visitor';
  /** Shown as is for email, phone, CRM and user ids; browsers and devices show a short hash. */
  value: string;
  where: string | null;
  firstSeenAt: string | null;
  lastSeenAt: string | null;
  linkedVia: string | null;
};
export type LinkedProfile = { id: string; displayName: string; email: string | null; phone: string | null; relation: 'merged_into_this' | 'possible_match'; score: number | null; masked: boolean };
export type IdentityCard = { identifiers: IdentifierView[]; linked: LinkedProfile[]; threshold: number };

type ProfileRow = { id: string; display_name: string; email: string | null; phone: string | null; whatsapp: string | null; city: string | null; devices: string[]; ips: { ip: string; at: string }[] };
type SuggestionRow = { id: string; contact_a: string; contact_b: string; score: number; signals: Signal[]; status: string; found_by: string; created_at: Date; updated_at: Date };
type PersonRow = { id: string; display_name: string; email: string | null; phone: string | null; whatsapp: string | null; city: string | null; created_at: Date; source: string; brand_ids: string[] };

const PROFILE_SQL = `SELECT c.id, c.display_name, c.email, c.phone, c.whatsapp, c.city,
    ARRAY(SELECT i.value FROM cdp.identifiers i WHERE i.contact_id = c.id AND i.kind IN ('anonymous_id', 'device_id')
          UNION SELECT e.anonymous_id FROM cdp.events e WHERE e.contact_id = c.id AND e.anonymous_id IS NOT NULL) AS devices,
    coalesce((SELECT jsonb_agg(jsonb_build_object('ip', r.ip, 'at', r.occurred_at)) FROM (
       SELECT r.ip, r.occurred_at FROM contacts.consent_records r WHERE r.contact_id = c.id AND r.ip IS NOT NULL ORDER BY r.occurred_at DESC LIMIT 20) r), '[]'::jsonb) AS ips
  FROM contacts.contacts c WHERE c.id = ANY($1::uuid[]) AND c.status = 'active' AND c.erased_at IS NULL`;

function profile(row: ProfileRow): MatchProfile {
  return {
    id: row.id,
    displayName: row.display_name,
    email: row.email,
    phone: row.phone,
    whatsapp: row.whatsapp,
    city: row.city,
    devices: row.devices ?? [],
    networks: (row.ips ?? []).flatMap((item) => {
      const network = ipNetwork(item.ip);
      return network ? [{ network, at: new Date(item.at) }] : [];
    }),
  };
}

@Injectable()
export class IdentityService implements OnModuleInit {
  private readonly logger = new Logger('IdentityGraph');

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ContactsService) private readonly contacts: ContactsService,
  ) {}

  onModuleInit(): void {
    registerSubscriber({
      name: 'cdp.identity',
      handle: async (event, client) => {
        if (!event.contactId) return;
        const fields = Array.isArray(event.properties.fields) ? (event.properties.fields as unknown[]) : [];
        if (!MATCH_ON.has(event.name) && !(event.name === 'contact.changed' && fields.some((field) => MATCH_FIELDS.has(String(field))))) return;
        // Older events (a first run over the history) are left to the nightly batch.
        if (event.recordedAt.getTime() < Date.now() - REPLAY_MS) return;
        await this.matchContact(client, event.contactId, 'event');
      },
    });
    registerLoop({ name: 'cdp.identity.nightly', everyMs: 24 * 60 * 60_000, firstAfterMs: 15 * 60_000, leaseMs: 2 * 60 * 60_000, run: () => this.nightlyEverywhere() });
  }

  // ------------------------------------------------------------------ matching

  private async profiles(client: pg.PoolClient, ids: string[]): Promise<Map<string, MatchProfile>> {
    if (!ids.length) return new Map();
    const { rows } = await client.query<ProfileRow>(PROFILE_SQL, [ids]);
    return new Map(rows.map((row) => [row.id, profile(row)]));
  }

  /** Profiles that could be the same person: shared phone, mailbox, device, company domain or a similar name. */
  private async candidates(client: pg.PoolClient, me: MatchProfile): Promise<string[]> {
    const phones = [me.phone, me.whatsapp].filter((value): value is string => !!value);
    const domain = me.email ? me.email.slice(me.email.lastIndexOf('@') + 1) : null;
    const { rows } = await client.query<{ id: string }>(
      `WITH found AS (
         SELECT c.id FROM contacts.contacts c WHERE cardinality($2::text[]) > 0 AND (c.phone = ANY($2::text[]) OR c.whatsapp = ANY($2::text[])) AND c.status = 'active'
         UNION
         SELECT c.id FROM contacts.contacts c WHERE $3::text IS NOT NULL AND c.email IS NOT NULL AND c.status = 'active' AND cdp.canonical_email(c.email) = cdp.canonical_email($3::text)
         UNION
         SELECT e.contact_id FROM cdp.events e WHERE cardinality($4::text[]) > 0 AND e.anonymous_id = ANY($4::text[]) AND e.contact_id IS NOT NULL
         UNION
         SELECT i.contact_id FROM cdp.identifiers i WHERE cardinality($4::text[]) > 0 AND i.kind IN ('anonymous_id', 'device_id') AND i.value = ANY($4::text[]) AND i.contact_id IS NOT NULL
         UNION
         (SELECT c.id FROM contacts.contacts c WHERE c.status = 'active' AND lower(c.display_name) % lower($5::text) ORDER BY similarity(lower(c.display_name), lower($5::text)) DESC LIMIT $7)
         UNION
         (SELECT c.id FROM contacts.contacts c WHERE $6::text IS NOT NULL AND c.status = 'active' AND lower(coalesce(c.email, '')) LIKE '%@' || $6::text ORDER BY c.seq DESC LIMIT $7)
         UNION
         SELECT CASE WHEN s.contact_a = $1 THEN s.contact_b ELSE s.contact_a END FROM cdp.match_suggestions s WHERE (s.contact_a = $1 OR s.contact_b = $1) AND s.status IN ('open', 'gone')
       )
       SELECT DISTINCT id FROM found WHERE id IS NOT NULL AND id <> $1`,
      [me.id, phones, me.email, me.devices, me.displayName, domain, CANDIDATES],
    );
    return rows.map((row) => row.id);
  }

  /**
   * Scores one profile against its candidates and keeps the pairs at or above the floor (open), in
   * the caller's company transaction. Dismissed and merged pairs are never reopened.
   */
  async matchContact(client: pg.PoolClient, contactId: string, foundBy: 'event' | 'nightly' | 'scan'): Promise<{ open: number }> {
    const me = (await this.profiles(client, [contactId])).get(contactId);
    if (!me) {
      await client.query(`UPDATE cdp.match_suggestions SET status = 'gone', updated_at = now() WHERE (contact_a = $1 OR contact_b = $1) AND status = 'open'`, [contactId]);
      return { open: 0 };
    }
    const others = await this.profiles(client, await this.candidates(client, me));
    let open = 0;
    const missing = new Set<string>();
    const { rows: existing } = await client.query<{ other: string }>(
      `SELECT CASE WHEN contact_a = $1 THEN contact_b ELSE contact_a END AS other FROM cdp.match_suggestions WHERE (contact_a = $1 OR contact_b = $1) AND status = 'open'`,
      [contactId],
    );
    for (const row of existing) if (!others.has(row.other)) missing.add(row.other);
    for (const other of others.values()) {
      const result = scorePair(me, other);
      const [a, b] = orderedPair(me.id, other.id);
      if (result.score < STORE_FLOOR) {
        await client.query(`UPDATE cdp.match_suggestions SET status = 'gone', score = $3, signals = $4, updated_at = now() WHERE contact_a = $1 AND contact_b = $2 AND status = 'open'`, [a, b, result.score, JSON.stringify(result.signals)]);
        continue;
      }
      const saved = await client.query(
        `INSERT INTO cdp.match_suggestions (contact_a, contact_b, score, signals, found_by) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (tenant_id, contact_a, contact_b) DO UPDATE SET score = EXCLUDED.score, signals = EXCLUDED.signals, status = 'open', updated_at = now()
           WHERE cdp.match_suggestions.status IN ('open', 'gone')`,
        [a, b, result.score, JSON.stringify(result.signals), foundBy],
      );
      if (saved.rowCount) open += 1;
    }
    // Pairs whose other side is archived or erased now.
    if (missing.size) {
      await client.query(
        `UPDATE cdp.match_suggestions SET status = 'gone', updated_at = now() WHERE status = 'open' AND ((contact_a = $1 AND contact_b = ANY($2::uuid[])) OR (contact_b = $1 AND contact_a = ANY($2::uuid[])))`,
        [contactId, [...missing]],
      );
    }
    return { open };
  }

  /** The nightly batch for one company: profiles changed since the last run, then the next slice of all. */
  async nightlyCompany(tenantId: string, now = new Date(), foundBy: 'nightly' | 'scan' = 'nightly'): Promise<{ checked: number; open: number }> {
    return this.database.inTenant(tenantId, async (client) => {
      await client.query(`INSERT INTO cdp.identity_settings (tenant_id) VALUES (current_setting('app.tenant_id')::uuid) ON CONFLICT (tenant_id) DO NOTHING`);
      const settings = (await client.query<{ scan_after: string; last_scan_at: Date | null }>('SELECT scan_after, last_scan_at FROM cdp.identity_settings FOR UPDATE')).rows[0]!;
      const changed = settings.last_scan_at
        ? (await client.query<{ id: string }>(`SELECT id FROM contacts.contacts WHERE status = 'active' AND updated_at >= $1 ORDER BY updated_at LIMIT $2`, [settings.last_scan_at, NIGHTLY_BATCH])).rows
        : [];
      const slice = (await client.query<{ id: string; seq: string }>(`SELECT id, seq FROM contacts.contacts WHERE status = 'active' AND seq > $1 ORDER BY seq LIMIT $2`, [settings.scan_after, NIGHTLY_BATCH])).rows;
      const ids = [...new Set([...changed.map((row) => row.id), ...slice.map((row) => row.id)])];
      let open = 0;
      for (const id of ids) open += (await this.matchContact(client, id, foundBy)).open;
      // Wrap round to the start once the end is reached.
      const nextAfter = slice.length < NIGHTLY_BATCH ? '0' : slice.at(-1)!.seq;
      await client.query('UPDATE cdp.identity_settings SET scan_after = $1, last_scan_at = $2', [nextAfter, now]);
      return { checked: ids.length, open };
    });
  }

  async nightlyEverywhere(now = new Date()): Promise<void> {
    const rows = await onlyActive(this.database.pool, (await this.database.inTenant(NO_COMPANY, (client) => client.query<{ id: string }>('SELECT cdp.companies_with_contacts() AS id'))).rows);
    for (const { id } of rows) {
      try {
        await this.nightlyCompany(id, now);
      } catch (error) {
        this.logger.warn(`Identity matching failed for a company: ${(error as Error).message.split('\n')[0]}`);
      }
    }
  }

  // ------------------------------------------------------------------ Audience › Possible matches

  private async threshold(client: pg.PoolClient): Promise<number> {
    return (await client.query<{ threshold: number }>('SELECT threshold FROM cdp.identity_settings')).rows[0]?.threshold ?? DEFAULT_THRESHOLD;
  }

  private scope(company: CompanyContext, params: unknown[], alias: string): string {
    if (company.brandIds === null) return 'TRUE';
    params.push(company.brandIds);
    return `${alias}.brand_ids && $${params.length}::uuid[]`;
  }

  private person(row: PersonRow): MatchPerson {
    return { id: row.id, displayName: row.display_name, email: row.email, phone: row.phone ?? row.whatsapp, city: row.city, createdAt: row.created_at.toISOString(), source: row.source };
  }

  async list(company: CompanyContext): Promise<{ items: MatchSuggestion[]; threshold: number; canDecide: boolean; lastScanAt: string | null }> {
    return this.database.inTenant(company.tenantId, async (client) => {
      const threshold = await this.threshold(client);
      const params: unknown[] = [threshold];
      const scopeA = this.scope(company, params, 'ca');
      const scopeB = this.scope(company, params, 'cb');
      const { rows } = await client.query<SuggestionRow>(
        `SELECT s.id, s.contact_a, s.contact_b, s.score, s.signals, s.status, s.found_by, s.created_at, s.updated_at
           FROM cdp.match_suggestions s JOIN contacts.contacts ca ON ca.id = s.contact_a JOIN contacts.contacts cb ON cb.id = s.contact_b
          WHERE s.status = 'open' AND s.score >= $1 AND ca.status = 'active' AND cb.status = 'active' AND ${scopeA} AND ${scopeB}
          ORDER BY s.score DESC, s.updated_at DESC LIMIT 200`,
        params,
      );
      const people = await this.people(client, rows.flatMap((row) => [row.contact_a, row.contact_b]));
      const lastScanAt = (await client.query<{ last_scan_at: Date | null }>('SELECT last_scan_at FROM cdp.identity_settings')).rows[0]?.last_scan_at ?? null;
      return {
        items: rows.map((row) => this.suggestionView(row, people)),
        threshold,
        canDecide: can(company, 'contacts:edit'),
        lastScanAt: lastScanAt?.toISOString() ?? null,
      };
    });
  }

  private async people(client: pg.PoolClient, ids: string[]): Promise<Map<string, PersonRow>> {
    if (!ids.length) return new Map();
    const { rows } = await client.query<PersonRow>('SELECT id, display_name, email, phone, whatsapp, city, created_at, source, brand_ids FROM contacts.contacts WHERE id = ANY($1::uuid[])', [[...new Set(ids)]]);
    return new Map(rows.map((row) => [row.id, row]));
  }

  private suggestionView(row: SuggestionRow, people: Map<string, PersonRow>): MatchSuggestion {
    return {
      id: row.id,
      score: row.score,
      signals: row.signals,
      status: row.status,
      foundBy: row.found_by,
      a: this.person(people.get(row.contact_a)!),
      b: this.person(people.get(row.contact_b)!),
      createdAt: row.created_at.toISOString(),
      updatedAt: row.updated_at.toISOString(),
    };
  }

  /** An open suggestion the person may see (both profiles in their brands), locked. */
  private async openSuggestion(client: pg.PoolClient, company: CompanyContext, id: string): Promise<SuggestionRow & { a_name: string; b_name: string }> {
    if (!isUuid(id)) throw ApiError.notFound();
    const params: unknown[] = [id];
    const scopeA = this.scope(company, params, 'ca');
    const scopeB = this.scope(company, params, 'cb');
    const { rows } = await client.query<SuggestionRow & { a_name: string; b_name: string }>(
      `SELECT s.id, s.contact_a, s.contact_b, s.score, s.signals, s.status, s.found_by, s.created_at, s.updated_at, ca.display_name AS a_name, cb.display_name AS b_name
         FROM cdp.match_suggestions s JOIN contacts.contacts ca ON ca.id = s.contact_a JOIN contacts.contacts cb ON cb.id = s.contact_b
        WHERE s.id = $1 AND ${scopeA} AND ${scopeB} FOR UPDATE OF s`,
      params,
    );
    const row = rows[0];
    if (!row) throw ApiError.notFound();
    if (row.status !== 'open') throw new ApiError(409, 'identity_match_closed');
    return row;
  }

  async dismiss(company: CompanyContext, id: string): Promise<{ ok: true }> {
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.openSuggestion(client, company, id);
      await client.query(`UPDATE cdp.match_suggestions SET status = 'dismissed', decided_by = $2, decided_by_name = $3, decided_at = now(), updated_at = now() WHERE id = $1`, [id, company.userId, company.userName]);
      await this.audit.record(client, {
        action: 'update',
        record: { type: 'identity_match', id, label: `${row.a_name} · ${row.b_name}` },
        before: { status: 'open' },
        after: { status: 'dismissed', score: row.score, signals: row.signals.map((signal) => `${signal.code}:${signal.points}`).join(', ') },
      });
    });
    return { ok: true };
  }

  /**
   * Merges the pair (the chosen profile survives) through the contacts merge; the suggestion is
   * closed. Fix round 1: one transaction — the suggestion's lock, the merge, the status and the
   * audit entry commit together or not at all.
   */
  async merge(company: CompanyContext, id: string, body: unknown): Promise<{ survivorId: string }> {
    const survivorId = body && typeof body === 'object' ? (body as { survivorId?: unknown }).survivorId : undefined;
    const result = await this.database.inTenant(company.tenantId, async (client) => {
      const pair = await this.openSuggestion(client, company, id);
      if (survivorId !== pair.contact_a && survivorId !== pair.contact_b) throw ApiError.invalidFields([{ field: 'survivorId', code: 'invalid_choice' }]);
      const mergedId = survivorId === pair.contact_a ? pair.contact_b : pair.contact_a;
      await this.contacts.mergeIn(client, company, { survivorId, mergedId }, { origin: 'match_suggestion', suggestionId: id });
      await client.query(
        `UPDATE cdp.match_suggestions SET status = 'merged', decided_by = $2, decided_by_name = $3, decided_at = now(), updated_at = now() WHERE id = $1 AND status = 'open'`,
        [id, company.userId, company.userName],
      );
      await this.audit.record(client, {
        action: 'update',
        record: { type: 'identity_match', id, label: `${pair.a_name} · ${pair.b_name}` },
        before: { status: 'open' },
        after: { status: 'merged', survivorId, score: pair.score, signals: pair.signals.map((signal) => `${signal.code}:${signal.points}`).join(', ') },
      });
      // The survivor may now match others; the merged profile's other suggestions are gone.
      await this.matchContact(client, mergedId, 'event');
      await this.matchContact(client, survivorId, 'event');
      return { survivorId: survivorId as string };
    });
    this.contacts.afterMerge(company.tenantId, result.survivorId);
    return result;
  }

  async settings(company: CompanyContext): Promise<{ threshold: number; canEdit: boolean }> {
    return this.database.inTenant(company.tenantId, async (client) => ({ threshold: await this.threshold(client), canEdit: can(company, 'contacts:edit') }));
  }

  async updateSettings(company: CompanyContext, body: unknown): Promise<{ threshold: number; canEdit: boolean }> {
    const threshold = body && typeof body === 'object' ? (body as { threshold?: unknown }).threshold : undefined;
    if (!validThreshold(threshold)) throw ApiError.invalidFields([{ field: 'threshold', code: 'field_invalid' }]);
    await this.database.inTenant(company.tenantId, async (client) => {
      const before = await this.threshold(client);
      await client.query(
        `INSERT INTO cdp.identity_settings (tenant_id, threshold, updated_by_name, updated_at) VALUES (current_setting('app.tenant_id')::uuid, $1, $2, now())
         ON CONFLICT (tenant_id) DO UPDATE SET threshold = EXCLUDED.threshold, updated_by_name = EXCLUDED.updated_by_name, updated_at = now()`,
        [threshold, company.userName],
      );
      if (before !== threshold) await this.audit.record(client, { action: 'update', record: { type: 'identity_settings', label: 'threshold' }, before: { threshold: before }, after: { threshold } });
    });
    return this.settings(company);
  }

  /** "Check now": the company's batch at once (contacts:edit). */
  async scanNow(company: CompanyContext): Promise<{ checked: number; open: number }> {
    return this.nightlyCompany(company.tenantId, new Date(), 'scan');
  }

  // ------------------------------------------------------------------ the Identity card

  async card(company: CompanyContext, contactId: string): Promise<IdentityCard> {
    if (!isUuid(contactId)) throw ApiError.notFound();
    return this.database.inTenant(company.tenantId, async (client) => {
      const params: unknown[] = [contactId];
      const scope = this.scope(company, params, 'c');
      const contact = (await client.query<PersonRow & { crm_id: string | null; updated_at: Date }>(
        `SELECT c.id, c.display_name, c.email, c.phone, c.whatsapp, c.city, c.created_at, c.source, c.brand_ids, c.crm_id, c.updated_at FROM contacts.contacts c WHERE c.id = $1 AND ${scope}`,
        params,
      )).rows[0];
      if (!contact) throw ApiError.notFound();
      const created = contact.created_at.toISOString();
      const identifiers: IdentifierView[] = [];
      const own = (kind: IdentifierView['kind'], value: string | null) => {
        if (value) identifiers.push({ kind, value, where: contact.source, firstSeenAt: created, lastSeenAt: null, linkedVia: null });
      };
      own('email', contact.email);
      own('phone', contact.phone);
      if (contact.whatsapp && contact.whatsapp !== contact.phone) own('whatsapp', contact.whatsapp);
      if (contact.crm_id) identifiers.push({ kind: 'crm_id', value: contact.crm_id, where: 'crm', firstSeenAt: null, lastSeenAt: null, linkedVia: null });
      const cdp = await client.query<{ kind: 'user_id' | 'anonymous_id' | 'device_id'; value: string; source_name: string | null; platform: string | null; linked_via: string | null; first_seen_at: Date; last_seen_at: Date }>(
        `SELECT i.kind, i.value, s.name AS source_name, s.platform, i.linked_via, i.first_seen_at, i.last_seen_at
           FROM cdp.identifiers i LEFT JOIN cdp.sources s ON s.id = i.source_id WHERE i.contact_id = $1 ORDER BY i.first_seen_at LIMIT 100`,
        [contactId],
      );
      for (const row of cdp.rows) {
        identifiers.push({
          kind: row.kind,
          value: row.kind === 'user_id' ? row.value : `…${row.value.slice(-8)}`,
          where: row.source_name,
          firstSeenAt: row.first_seen_at.toISOString(),
          lastSeenAt: row.last_seen_at.toISOString(),
          linkedVia: row.linked_via,
        });
      }
      const visitors = await client.query<{ visitor_hash: string; site_name: string | null; identified_via: string | null; first_seen_at: Date; last_seen_at: Date }>(
        `SELECT v.visitor_hash, p.slug AS site_name, v.identified_via, v.first_seen_at, v.last_seen_at FROM tracking.visitors v LEFT JOIN pages.sites p ON p.id = v.site_id
          WHERE v.contact_id = $1 ORDER BY v.first_seen_at LIMIT 50`,
        [contactId],
      );
      for (const row of visitors.rows) {
        identifiers.push({ kind: 'website_visitor', value: `…${row.visitor_hash.slice(-8)}`, where: row.site_name, firstSeenAt: row.first_seen_at.toISOString(), lastSeenAt: row.last_seen_at.toISOString(), linkedVia: row.identified_via });
      }

      const threshold = await this.threshold(client);
      const merged = await client.query<PersonRow>(`SELECT id, display_name, email, phone, whatsapp, city, created_at, source, brand_ids FROM contacts.contacts WHERE merged_into = $1 ORDER BY archived_at DESC LIMIT 50`, [contactId]);
      const matches = await client.query<{ other: string; score: number }>(
        `SELECT CASE WHEN contact_a = $1 THEN contact_b ELSE contact_a END AS other, score FROM cdp.match_suggestions
          WHERE (contact_a = $1 OR contact_b = $1) AND status = 'open' AND score >= $2 ORDER BY score DESC LIMIT 20`,
        [contactId, threshold],
      );
      const others = await this.people(client, matches.rows.map((row) => row.other));
      const linkedView = (row: PersonRow, relation: LinkedProfile['relation'], score: number | null): LinkedProfile => {
        // Another brand's person (Agency): recognisable, not readable (WD-251).
        const masked = company.brandIds !== null && !row.brand_ids.some((brand) => company.brandIds!.includes(brand));
        const phone = row.phone ?? row.whatsapp;
        return {
          id: row.id,
          displayName: row.display_name,
          email: row.email ? (masked ? maskEmail(row.email) : row.email) : null,
          phone: phone ? (masked ? maskPhone(phone) : phone) : null,
          relation,
          score,
          masked,
        };
      };
      const linked = [
        ...merged.rows.map((row) => linkedView(row, 'merged_into_this', null)),
        ...matches.rows.flatMap((row) => (others.get(row.other) ? [linkedView(others.get(row.other)!, 'possible_match', row.score)] : [])),
      ];
      return { identifiers, linked, threshold };
    });
  }
}
