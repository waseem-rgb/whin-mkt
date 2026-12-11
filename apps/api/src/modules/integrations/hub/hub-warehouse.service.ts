// M22-07: data warehouses (Snowflake, BigQuery, Databricks).
// - Export: people changed since the last run (an erased person as an erasure marker only) and
//   timeline events since the last run go to the warehouse's WHIN-MKT tables.
// - Reverse ETL models: a warehouse table and an optional filter (column, operator, value); each row
//   finds a person by email, phone or user id and sets the mapped custom fields (computed traits
//   such as lifetime value) or fills empty standard fields. Rows never make people.
// - Warehouse-native audiences: a table plus filter whose rows name people; a static list is kept
//   in step with it (added / removed). Sending to the list still needs each person's consent.
// There is no free query text (review fix round 1): WHIN-MKT builds `SELECT * FROM "<table>"
// [WHERE "<column>" <op> ?]` with quoted names and the value bound as a parameter, never pasted in.
// The practice warehouse reads its own tables; live it runs in the company's warehouse (WD-259).
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../../database/database.js';
import { ApiError, type FieldProblem } from '../../../errors/api-error.js';
import { AuditService, type AuditActor, SYSTEM } from '../../audit/audit.service.js';
import { isUuid, normaliseEmail, toE164 } from '../../contacts/contact-input.js';
import type { CompanyContext } from '../../identity/session-context.js';
import { PERSON_TARGETS, type ProviderDef } from './catalogue.js';
import type { ConnectorClient, RemoteRecord } from './connector-client.js';
import type { ApplyContext, Counts } from './hub-records.service.js';
import { HubSyncService } from './hub-sync.service.js';
import { HubService } from './hub.service.js';

const EXPORT_LIMIT = 1000;
const ROW_LIMIT = 5000;
const MATCH_ON = ['email', 'phone', 'user_id'] as const;
const EVERY = [60, 360, 1440] as const;
const COLUMN = /^[a-z_][a-z0-9_]{0,62}$/;
const TABLE = /^[a-z_][a-z0-9_]{0,62}(\.[a-z_][a-z0-9_]{0,62}){0,2}$/;
export const FILTER_OPERATORS = ['=', '!=', '>', '>=', '<', '<='] as const;
// INTO: SELECT … INTO makes a table in some warehouses (review fix round 1).
const WRITES = /\b(insert|update|delete|merge|upsert|drop|alter|create|grant|revoke|truncate|call|copy|put|get|use|set|exec|execute|attach|detach|vacuum|optimize|refresh|comment|undrop|replace|into)\b/i;

type MatchOn = (typeof MATCH_ON)[number];
export type Filter = { column: string; operator: (typeof FILTER_OPERATORS)[number]; value: string | number | boolean };
export type Source = { table: string; filter: Filter | null };
type ModelRow = { id: string; connection_id: string; name: string; query: string; source_table: string | null; filter: Filter | null; match_on: MatchOn; key_column: string; field_map: Record<string, string>; every_minutes: number | null; status: 'active' | 'paused'; last_run_at: Date | null; last_counts: Counts; last_error: string | null; created_by_name: string | null; created_at: Date };
type AudienceRow = Omit<ModelRow, 'field_map'> & { list_id: string | null; list_name?: string | null };
type Row = Record<string, unknown>;

/** One read-only statement: SELECT or WITH … SELECT, no second statement, no writes (nor SELECT … INTO). */
export function checkQuery(text: unknown): string | null {
  if (typeof text !== 'string') return null;
  const query = text.trim().replace(/;\s*$/, '');
  if (!query || query.length > 4000 || query.includes(';')) return null;
  if (!/^(select|with)\b/i.test(query)) return null;
  // Comments could hide a second statement in some warehouses' parsers.
  if (/--|\/\*/.test(query)) return null;
  if (WRITES.test(query.replace(/'[^']*'/g, "''"))) return null;
  return query;
}

/** The statement a live warehouse runs: names quoted, the filter's value bound as the one parameter (?). */
export function statementOf(source: Source): string {
  const quote = (name: string) => name.split('.').map((part) => `"${part}"`).join('.');
  return `SELECT * FROM ${quote(source.table)}${source.filter ? ` WHERE ${quote(source.filter.column)} ${source.filter.operator} ?` : ''}`;
}

/** The local mock's warehouse: the table's rows that pass the filter (compared as typed), at most 5,000. */
export function runMockQuery(source: Source, tables: Map<string, Row[]>): Row[] {
  const rows = tables.get(source.table.toLowerCase().split('.').pop()!);
  if (!rows) throw new ApiError(400, 'hub_warehouse_table_unknown');
  const filter = source.filter;
  const keep = (row: Row) => {
    if (!filter) return true;
    const cell = row[filter.column];
    const a = typeof filter.value === 'number' ? Number(cell) : cell;
    const value = filter.value;
    switch (filter.operator) {
      case '=':
        return a === value;
      case '!=':
        return a !== value;
      case '>':
        return (a as number) > (value as number);
      case '<':
        return (a as number) < (value as number);
      case '>=':
        return (a as number) >= (value as number);
      default:
        return (a as number) <= (value as number);
    }
  };
  return rows.filter(keep).slice(0, ROW_LIMIT);
}

/** A table and filter from a request body (problems are added for what is wrong). */
export function readSource(input: Record<string, unknown>, problems: FieldProblem[]): Source | null {
  const table = typeof input.table === 'string' ? input.table.trim().toLowerCase() : '';
  if (!table) problems.push({ field: 'table', code: 'field_required' });
  else if (!TABLE.test(table)) problems.push({ field: 'table', code: 'field_invalid' });
  let filter: Filter | null = null;
  if (input.filter !== null && input.filter !== undefined) {
    const raw = (typeof input.filter === 'object' && !Array.isArray(input.filter) ? input.filter : {}) as Record<string, unknown>;
    const column = typeof raw.column === 'string' ? raw.column.trim().toLowerCase() : '';
    const operator = FILTER_OPERATORS.find((one) => one === raw.operator);
    const value = raw.value;
    const okValue = (typeof value === 'string' && value.length <= 200) || (typeof value === 'number' && Number.isFinite(value)) || typeof value === 'boolean';
    if (!COLUMN.test(column)) problems.push({ field: 'filter.column', code: 'field_invalid' });
    if (!operator) problems.push({ field: 'filter.operator', code: 'invalid_choice' });
    else if (typeof value !== 'number' && !['=', '!='].includes(operator)) problems.push({ field: 'filter.value', code: 'field_invalid' });
    if (!okValue) problems.push({ field: 'filter.value', code: 'field_invalid' });
    if (COLUMN.test(column) && operator && okValue) filter = { column, operator, value: value as Filter['value'] };
  }
  return table && TABLE.test(table) ? { table, filter } : null;
}

@Injectable()
export class HubWarehouseService implements OnModuleInit {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(HubService) private readonly hub: HubService,
    @Inject(HubSyncService) private readonly sync: HubSyncService,
  ) {}

  onModuleInit(): void {
    this.sync.registerOut('warehouse_export', (context, remote, cursor) => this.exportAndRun(context, remote, cursor));
  }

  // ------------------------------------------------------------------ export (and scheduled runs)

  private async exportAndRun(context: ApplyContext, remote: ConnectorClient, cursor: string | null): Promise<{ counts: Counts; cursor: string | null }> {
    const { client } = context;
    const [afterTime, afterSeq] = cursor && /^[^|]+\|\d+$/.test(cursor) ? cursor.split('|') : ['1970-01-01T00:00:00Z', '0'];
    const people = await client.query<{ id: string; email: string | null; phone: string | null; first_name: string | null; last_name: string | null; city: string | null; country: string | null; source: string; status: string; erased_at: Date | null; created_at: Date; updated_at: Date; consent: Record<string, string> | null }>(
      `SELECT c.id, c.email, c.phone, c.first_name, c.last_name, c.city, c.country, c.source, c.status, c.erased_at, c.created_at, c.updated_at,
              (SELECT jsonb_object_agg(purpose, status) FROM (SELECT DISTINCT ON (r.purpose) r.purpose, r.status FROM contacts.consent_records r WHERE r.contact_id = c.id ORDER BY r.purpose, r.occurred_at DESC, r.seq DESC) x) AS consent
         FROM contacts.contacts c WHERE c.updated_at > $1::timestamptz ORDER BY c.updated_at, c.id LIMIT $2`,
      [afterTime, EXPORT_LIMIT],
    );
    const contactRecords: RemoteRecord[] = people.rows.map((row) => ({
      id: row.id,
      // An erased person leaves only a marker that says so (the warehouse removes its copy).
      data: row.erased_at
        ? { id: row.id, erased: true, updated_at: row.updated_at.toISOString() }
        : { id: row.id, email: row.email, phone: row.phone, first_name: row.first_name, last_name: row.last_name, city: row.city, country: row.country, source: row.source, status: row.status, consent: row.consent ?? {}, created_at: row.created_at.toISOString(), updated_at: row.updated_at.toISOString() },
      updatedAt: row.updated_at.toISOString(),
    }));
    const events = await client.query<{ seq: string; id: string; contact_id: string; type: string; occurred_at: Date; amount: string | null; currency: string | null; source: string | null }>(
      `SELECT seq::text, id, contact_id, type, occurred_at, amount::text, currency, source FROM contacts.events WHERE seq > $1::bigint ORDER BY seq LIMIT $2`,
      [afterSeq, EXPORT_LIMIT],
    );
    const eventRecords: RemoteRecord[] = events.rows.map((row) => ({ id: row.id, data: { id: row.id, contact_id: row.contact_id, type: row.type, occurred_at: row.occurred_at.toISOString(), amount: row.amount, currency: row.currency, source: row.source }, updatedAt: row.occurred_at.toISOString() }));
    const sentPeople = contactRecords.length ? await remote.push('export.contacts', contactRecords) : 0;
    const sentEvents = eventRecords.length ? await remote.push('export.events', eventRecords) : 0;
    const nextTime = people.rows.length ? people.rows[people.rows.length - 1]!.updated_at.toISOString() : afterTime;
    const nextSeq = events.rows.length ? events.rows[events.rows.length - 1]!.seq : afterSeq;

    // Models and audiences that are due (their own schedule) run with the export.
    let ran = 0;
    const due = await client.query<{ id: string; kind: 'model' | 'audience' }>(
      `SELECT id, 'model' AS kind FROM integrations.warehouse_models WHERE connection_id = $1 AND status = 'active' AND every_minutes IS NOT NULL AND (last_run_at IS NULL OR last_run_at + make_interval(mins => every_minutes) <= $2)
       UNION ALL
       SELECT id, 'audience' FROM integrations.warehouse_audiences WHERE connection_id = $1 AND status = 'active' AND every_minutes IS NOT NULL AND (last_run_at IS NULL OR last_run_at + make_interval(mins => every_minutes) <= $2)`,
      [context.connectionId, context.now],
    );
    for (const item of due.rows) {
      await client.query('SAVEPOINT hub_warehouse_run');
      try {
        if (item.kind === 'model') await this.runModelIn(client, context.connectionId, context.provider, item.id, SYSTEM, context.now);
        else await this.runAudienceIn(client, context.connectionId, context.provider, item.id, SYSTEM, context.now);
        await client.query('RELEASE SAVEPOINT hub_warehouse_run');
        ran += 1;
      } catch (error) {
        await client.query('ROLLBACK TO SAVEPOINT hub_warehouse_run');
        const code = error instanceof ApiError ? error.code : 'temporary_failure';
        await client.query(`UPDATE integrations.warehouse_${item.kind}s SET last_error = $2, last_run_at = $3 WHERE id = $1`, [item.id, code.slice(0, 60), context.now]);
      }
    }
    return { counts: { sent: sentPeople + sentEvents, ...(ran && { recorded: ran }) }, cursor: `${nextTime}|${nextSeq}` };
  }

  // ------------------------------------------------------------------ the warehouse's rows

  private async tables(client: pg.PoolClient, provider: ProviderDef): Promise<Map<string, Row[]>> {
    const { rows } = await client.query<{ object: string; data: Row }>(`SELECT object, data FROM integrations.hub_mock_objects WHERE provider = $1 AND object LIKE 'table:%' ORDER BY seq`, [provider.id]);
    const tables = new Map<string, Row[]>();
    for (const row of rows) {
      const name = row.object.slice(6);
      tables.set(name, [...(tables.get(name) ?? []), row.data]);
    }
    return tables;
  }

  private async rowsOf(client: pg.PoolClient, connectionId: string, provider: ProviderDef, item: { source_table: string | null; filter: Filter | null }): Promise<Row[]> {
    const connection = (await client.query<{ mode: string; status: string }>('SELECT mode, status FROM integrations.hub_connections WHERE id = $1', [connectionId])).rows[0];
    if (!connection || connection.status === 'not_connected') throw new ApiError(409, 'hub_not_connected');
    // Saved before tables and filters (free query text that could not be read back): save it again.
    if (!item.source_table) throw new ApiError(400, 'hub_warehouse_table_unknown');
    if (connection.mode !== 'mock') throw new ApiError(501, 'integration_live_not_ready');
    return runMockQuery({ table: item.source_table, filter: item.filter }, await this.tables(client, provider));
  }

  /** The WHIN-MKT person a row's key names (never made). */
  private async personOf(client: pg.PoolClient, matchOn: MatchOn, value: unknown, country: string): Promise<string | null> {
    if (typeof value !== 'string' && typeof value !== 'number') return null;
    const text = String(value).trim();
    if (!text) return null;
    if (matchOn === 'user_id') {
      const found = await client.query<{ contact_id: string }>(
        `SELECT i.contact_id FROM cdp.identifiers i JOIN contacts.contacts c ON c.id = i.contact_id WHERE i.kind = 'user_id' AND i.value = $1 AND c.status = 'active' AND c.erased_at IS NULL AND c.merged_into IS NULL`,
        [text.slice(0, 200)],
      );
      return found.rows[0]?.contact_id ?? null;
    }
    const key = matchOn === 'email' ? normaliseEmail(text) : toE164(text, country);
    if (!key) return null;
    const found = await client.query<{ id: string }>(`SELECT id FROM contacts.contacts WHERE ${matchOn} = $1 AND status = 'active' AND erased_at IS NULL AND merged_into IS NULL ORDER BY seq LIMIT 1`, [key]);
    return found.rows[0]?.id ?? null;
  }

  private async country(client: pg.PoolClient): Promise<string> {
    return (await client.query<{ country: string }>(`SELECT country FROM tenant.companies WHERE id = app.current_tenant_id()`)).rows[0]?.country ?? 'IN';
  }

  // ------------------------------------------------------------------ models (reverse ETL)

  private async runModelIn(client: pg.PoolClient, connectionId: string, provider: ProviderDef, id: string, actor: AuditActor | typeof SYSTEM, now: Date): Promise<Counts> {
    const model = (await client.query<ModelRow>('SELECT * FROM integrations.warehouse_models WHERE id = $1 AND connection_id = $2', [id, connectionId])).rows[0];
    if (!model) throw ApiError.notFound();
    const rows = await this.rowsOf(client, connectionId, provider, model);
    const country = await this.country(client);
    const customKeys = new Set((await client.query<{ key: string }>(`SELECT key FROM contacts.custom_fields WHERE status = 'active'`)).rows.map((row) => row.key));
    const counts: Counts = { received: rows.length, updated: 0, unchanged: 0, unmatched: 0 };
    for (const row of rows) {
      const contactId = await this.personOf(client, model.match_on, row[model.key_column], country);
      if (!contactId) {
        counts.unmatched! += 1;
        continue;
      }
      const custom: Record<string, string | number> = {};
      const standard: Record<string, string> = {};
      for (const [column, target] of Object.entries(model.field_map)) {
        const cell = row[column];
        if (cell === null || cell === undefined || (typeof cell !== 'string' && typeof cell !== 'number' && typeof cell !== 'boolean')) continue;
        if (target.startsWith('custom:')) {
          if (customKeys.has(target.slice(7))) custom[target.slice(7)] = typeof cell === 'number' ? cell : String(cell).slice(0, 500);
        } else if (['first_name', 'last_name', 'city', 'company_name'].includes(target)) standard[target] = String(cell).slice(0, 200);
      }
      const result = await client.query(
        `UPDATE contacts.contacts SET custom = custom || $2::jsonb,
            first_name = coalesce(first_name, $3), last_name = coalesce(last_name, $4), city = coalesce(city, $5), company_name = coalesce(company_name, $6), updated_at = now()
          WHERE id = $1 AND (NOT (custom @> $2::jsonb) OR (first_name IS NULL AND $3::text IS NOT NULL) OR (last_name IS NULL AND $4::text IS NOT NULL) OR (city IS NULL AND $5::text IS NOT NULL) OR (company_name IS NULL AND $6::text IS NOT NULL))`,
        [contactId, JSON.stringify(custom), standard.first_name ?? null, standard.last_name ?? null, standard.city ?? null, standard.company_name ?? null],
      );
      if (result.rowCount) counts.updated! += 1;
      else counts.unchanged! += 1;
    }
    await client.query('UPDATE integrations.warehouse_models SET last_run_at = $2, last_counts = $3, last_error = NULL, updated_at = now() WHERE id = $1', [id, now, JSON.stringify(counts)]);
    await this.audit.record(client, { action: 'sync', ...(actor === SYSTEM ? { actor: SYSTEM } : {}), record: { type: 'warehouse_model', id, label: model.name }, after: { provider: provider.id, ...counts } });
    return counts;
  }

  // ------------------------------------------------------------------ audiences

  private async runAudienceIn(client: pg.PoolClient, connectionId: string, provider: ProviderDef, id: string, actor: AuditActor | typeof SYSTEM, now: Date): Promise<Counts> {
    const audience = (await client.query<AudienceRow>('SELECT * FROM integrations.warehouse_audiences WHERE id = $1 AND connection_id = $2', [id, connectionId])).rows[0];
    if (!audience) throw ApiError.notFound();
    const rows = await this.rowsOf(client, connectionId, provider, audience);
    const country = await this.country(client);
    const members = new Set<string>();
    let unmatched = 0;
    for (const row of rows) {
      const contactId = await this.personOf(client, audience.match_on, row[audience.key_column], country);
      if (contactId) members.add(contactId);
      else unmatched += 1;
    }
    let listId = audience.list_id;
    const listActive = listId ? (await client.query(`SELECT 1 FROM segments.segments WHERE id = $1 AND kind = 'list' AND status = 'active'`, [listId])).rowCount : 0;
    if (!listId || !listActive) {
      const taken = (await client.query(`SELECT 1 FROM segments.segments WHERE kind = 'list' AND status = 'active' AND lower(name) = lower($1)`, [audience.name])).rowCount;
      const name = (taken ? `${audience.name} · ${provider.name}` : audience.name).slice(0, 120);
      listId = (
        await client.query<{ id: string }>(`INSERT INTO segments.segments (kind, name, description) VALUES ('list', $1, $2) RETURNING id`, [name, `${provider.name} warehouse audience`.slice(0, 500)])
      ).rows[0]!.id;
      await client.query('UPDATE integrations.warehouse_audiences SET list_id = $2 WHERE id = $1', [id, listId]);
    }
    const ids = [...members];
    const removed = await client.query(`DELETE FROM segments.list_members WHERE list_id = $1 AND NOT (contact_id = ANY($2::uuid[]))`, [listId, ids]);
    const added = await client.query(`INSERT INTO segments.list_members (list_id, contact_id) SELECT $1, x FROM unnest($2::uuid[]) x ON CONFLICT DO NOTHING`, [listId, ids]);
    const total = (await client.query<{ n: number }>(`SELECT count(*)::int AS n FROM segments.list_members WHERE list_id = $1`, [listId])).rows[0]!.n;
    await client.query('UPDATE segments.segments SET member_count = $2, refreshed_at = $3, updated_at = now() WHERE id = $1', [listId, total, now]);
    const counts: Counts = { received: rows.length, matched: ids.length, unmatched, added: added.rowCount ?? 0, removed: removed.rowCount ?? 0 };
    await client.query('UPDATE integrations.warehouse_audiences SET last_run_at = $2, last_counts = $3, last_error = NULL, updated_at = now() WHERE id = $1', [id, now, JSON.stringify(counts)]);
    await this.audit.record(client, { action: 'sync', ...(actor === SYSTEM ? { actor: SYSTEM } : {}), record: { type: 'warehouse_audience', id, label: audience.name }, after: { provider: provider.id, ...counts } });
    return counts;
  }

  // ------------------------------------------------------------------ the screens' API

  private async connection(client: pg.PoolClient, providerId: string): Promise<{ id: string; provider: ProviderDef }> {
    const provider = this.hub.provider(providerId);
    if (provider.category !== 'warehouse') throw ApiError.notFound();
    const row = await this.hub.row(client, provider.id);
    if (!row || row.status === 'not_connected' || row.status === 'connecting') throw new ApiError(409, 'hub_not_connected');
    return { id: row.id, provider };
  }

  async overview(company: CompanyContext, providerId: string) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const { id, provider } = await this.connection(client, providerId);
      const tables = [...(await this.tables(client, provider)).entries()].map(([name, rows]) => ({ name, columns: Object.keys(rows[0] ?? {}), rows: rows.length }));
      const models = (await client.query<ModelRow>('SELECT * FROM integrations.warehouse_models WHERE connection_id = $1 ORDER BY created_at', [id])).rows.map(modelView);
      const audiences = (
        await client.query<AudienceRow>(`SELECT a.*, s.name AS list_name FROM integrations.warehouse_audiences a LEFT JOIN segments.segments s ON s.id = a.list_id WHERE a.connection_id = $1 ORDER BY a.created_at`, [id])
      ).rows.map(audienceView);
      return { tables, models, audiences };
    });
  }

  private readCommon(body: unknown, problems: FieldProblem[]) {
    const input = (body && typeof body === 'object' && !Array.isArray(body) ? body : {}) as Record<string, unknown>;
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    if (!name) problems.push({ field: 'name', code: 'field_required' });
    else if (name.length > 120) problems.push({ field: 'name', code: 'field_too_long' });
    const source = readSource(input, problems);
    // Defence in depth: the statement WHIN-MKT builds must itself be one read-only SELECT.
    if (source && !checkQuery(statementOf(source))) problems.push({ field: 'table', code: 'field_invalid' });
    const matchOn = MATCH_ON.includes(input.matchOn as MatchOn) ? (input.matchOn as MatchOn) : null;
    if (!matchOn) problems.push({ field: 'matchOn', code: 'invalid_choice' });
    const keyColumn = typeof input.keyColumn === 'string' && COLUMN.test(input.keyColumn) ? input.keyColumn : null;
    if (!keyColumn) problems.push({ field: 'keyColumn', code: 'field_invalid' });
    const every = input.everyMinutes === null || input.everyMinutes === undefined ? null : EVERY.includes(input.everyMinutes as (typeof EVERY)[number]) ? (input.everyMinutes as number) : undefined;
    if (every === undefined) problems.push({ field: 'everyMinutes', code: 'invalid_choice' });
    const status = input.status === undefined ? 'active' : input.status === 'active' || input.status === 'paused' ? input.status : null;
    if (!status) problems.push({ field: 'status', code: 'invalid_choice' });
    return { input, name, source, query: source ? statementOf(source) : '', matchOn: matchOn ?? 'email', keyColumn: keyColumn ?? '', every: every ?? null, status: status ?? 'active' };
  }

  async saveModel(company: CompanyContext, providerId: string, modelId: string | null, body: unknown) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const { id: connectionId } = await this.connection(client, providerId);
      const problems: FieldProblem[] = [];
      const common = this.readCommon(body, problems);
      const raw = common.input.fieldMap;
      const fieldMap: Record<string, string> = {};
      const customKeys = new Set((await client.query<{ key: string }>(`SELECT key FROM contacts.custom_fields WHERE status = 'active'`)).rows.map((row) => `custom:${row.key}`));
      const allowed = new Set<string>(['first_name', 'last_name', 'city', 'company_name', ...customKeys]);
      if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !Object.keys(raw).length || Object.keys(raw).length > 30) problems.push({ field: 'fieldMap', code: 'field_required' });
      else {
        const used = new Set<string>();
        for (const [column, target] of Object.entries(raw as Record<string, unknown>)) {
          if (!COLUMN.test(column) || typeof target !== 'string' || !allowed.has(target)) problems.push({ field: `fieldMap.${column.slice(0, 40)}`, code: 'invalid_choice' });
          else if (used.has(target)) problems.push({ field: `fieldMap.${column}`, code: 'hub_mapping_duplicate' });
          else {
            used.add(target);
            fieldMap[column] = target;
          }
        }
      }
      if (problems.length) throw ApiError.invalidFields(problems);
      const before = modelId ? (await client.query<ModelRow>('SELECT * FROM integrations.warehouse_models WHERE id = $1 AND connection_id = $2', [isUuid(modelId) ? modelId : null, connectionId])).rows[0] : undefined;
      if (modelId && !before) throw ApiError.notFound();
      const values = [common.name, common.query, common.matchOn, common.keyColumn, JSON.stringify(fieldMap), common.every, common.status, common.source!.table, common.source!.filter ? JSON.stringify(common.source!.filter) : null];
      let saved: ModelRow;
      try {
        saved = before
          ? (await client.query<ModelRow>(`UPDATE integrations.warehouse_models SET name = $2, query = $3, match_on = $4, key_column = $5, field_map = $6, every_minutes = $7, status = $8, source_table = $9, filter = $10, updated_at = now() WHERE id = $1 RETURNING *`, [before.id, ...values])).rows[0]!
          : (await client.query<ModelRow>(`INSERT INTO integrations.warehouse_models (connection_id, name, query, match_on, key_column, field_map, every_minutes, status, source_table, filter, created_by, created_by_name) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING *`, [connectionId, ...values, company.userId, company.userName])).rows[0]!;
      } catch (error) {
        if ((error as { code?: string }).code === '23505') throw ApiError.invalidFields([{ field: 'name', code: 'hub_warehouse_name_taken' }]);
        throw error;
      }
      const shape = (row: ModelRow) => ({ name: row.name, table: row.source_table, filter: row.filter ? `${row.filter.column} ${row.filter.operator} ${String(row.filter.value)}` : null, matchOn: row.match_on, keyColumn: row.key_column, fieldMap: row.field_map, everyMinutes: row.every_minutes, status: row.status });
      await this.audit.record(client, { action: before ? 'update' : 'create', record: { type: 'warehouse_model', id: saved.id, label: saved.name }, ...(before && { before: shape(before) }), after: shape(saved) });
      return modelView(saved);
    });
  }

  async saveAudience(company: CompanyContext, providerId: string, audienceId: string | null, body: unknown) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const { id: connectionId } = await this.connection(client, providerId);
      const problems: FieldProblem[] = [];
      const common = this.readCommon(body, problems);
      if (problems.length) throw ApiError.invalidFields(problems);
      const before = audienceId ? (await client.query<AudienceRow>('SELECT * FROM integrations.warehouse_audiences WHERE id = $1 AND connection_id = $2', [isUuid(audienceId) ? audienceId : null, connectionId])).rows[0] : undefined;
      if (audienceId && !before) throw ApiError.notFound();
      const values = [common.name, common.query, common.matchOn, common.keyColumn, common.every, common.status, common.source!.table, common.source!.filter ? JSON.stringify(common.source!.filter) : null];
      let saved: AudienceRow;
      try {
        saved = before
          ? (await client.query<AudienceRow>(`UPDATE integrations.warehouse_audiences SET name = $2, query = $3, match_on = $4, key_column = $5, every_minutes = $6, status = $7, source_table = $8, filter = $9, updated_at = now() WHERE id = $1 RETURNING *`, [before.id, ...values])).rows[0]!
          : (await client.query<AudienceRow>(`INSERT INTO integrations.warehouse_audiences (connection_id, name, query, match_on, key_column, every_minutes, status, source_table, filter, created_by, created_by_name) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING *`, [connectionId, ...values, company.userId, company.userName])).rows[0]!;
      } catch (error) {
        if ((error as { code?: string }).code === '23505') throw ApiError.invalidFields([{ field: 'name', code: 'hub_warehouse_name_taken' }]);
        throw error;
      }
      const shape = (row: AudienceRow) => ({ name: row.name, table: row.source_table, filter: row.filter ? `${row.filter.column} ${row.filter.operator} ${String(row.filter.value)}` : null, matchOn: row.match_on, keyColumn: row.key_column, everyMinutes: row.every_minutes, status: row.status });
      await this.audit.record(client, { action: before ? 'update' : 'create', record: { type: 'warehouse_audience', id: saved.id, label: saved.name }, ...(before && { before: shape(before) }), after: shape(saved) });
      return audienceView(saved);
    });
  }

  async remove(company: CompanyContext, providerId: string, kind: 'model' | 'audience', id: string) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const { id: connectionId } = await this.connection(client, providerId);
      if (!isUuid(id)) throw ApiError.notFound();
      const { rows } = await client.query<{ id: string; name: string }>(`DELETE FROM integrations.warehouse_${kind}s WHERE id = $1 AND connection_id = $2 RETURNING id, name`, [id, connectionId]);
      if (!rows[0]) throw ApiError.notFound();
      // An audience's list stays (with its members as of the last run): people may be using it.
      await this.audit.record(client, { action: 'delete', record: { type: kind === 'model' ? 'warehouse_model' : 'warehouse_audience', id, label: rows[0].name } });
      return { deleted: true };
    });
  }

  async runNow(company: CompanyContext, providerId: string, kind: 'model' | 'audience', id: string, now = new Date()) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const { id: connectionId, provider } = await this.connection(client, providerId);
      if (!isUuid(id)) throw ApiError.notFound();
      const actor = { id: company.userId, name: company.userName } as unknown as AuditActor;
      const counts = kind === 'model' ? await this.runModelIn(client, connectionId, provider, id, actor, now) : await this.runAudienceIn(client, connectionId, provider, id, actor, now);
      return { counts };
    });
  }
}

function modelView(row: ModelRow) {
  return { id: row.id, name: row.name, query: row.query, table: row.source_table, filter: row.filter, matchOn: row.match_on, keyColumn: row.key_column, fieldMap: row.field_map, everyMinutes: row.every_minutes, status: row.status, lastRunAt: row.last_run_at?.toISOString() ?? null, lastCounts: row.last_counts, lastError: row.last_error, createdByName: row.created_by_name };
}

function audienceView(row: AudienceRow) {
  return { id: row.id, name: row.name, query: row.query, table: row.source_table, filter: row.filter, matchOn: row.match_on, keyColumn: row.key_column, listId: row.list_id, listName: row.list_name ?? null, everyMinutes: row.every_minutes, status: row.status, lastRunAt: row.last_run_at?.toISOString() ?? null, lastCounts: row.last_counts, lastError: row.last_error, createdByName: row.created_by_name };
}

export const WAREHOUSE_TARGETS = PERSON_TARGETS;
