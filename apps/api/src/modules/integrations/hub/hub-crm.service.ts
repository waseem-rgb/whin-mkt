// M22-02: what CRM connectors (Salesforce, HubSpot, Zoho CRM) do beyond people: their companies
// become B2B accounts (M21-05) when they have a work domain, their deal stage changes go on the
// person's timeline once per change, and WHIN-MKT's contacts changed since the last run are sent
// back to the CRM through the contacts mapping read the other way. Consent is never sent or taken.
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import type pg from 'pg';
import { defaultMapping } from './catalogue.js';
import type { ConnectorClient, RemoteRecord } from './connector-client.js';
import { type ApplyContext, type Counts, decimal, HubRecordsService, pathValue, timeOf } from './hub-records.service.js';
import { HubSyncService } from './hub-sync.service.js';

/** Free mail domains never make a company account (as in M21-05). */
const FREE_DOMAINS = new Set(['gmail.com', 'yahoo.com', 'outlook.com', 'hotmail.com', 'icloud.com', 'live.com', 'aol.com', 'proton.me', 'protonmail.com', 'rediffmail.com', 'ymail.com', 'msn.com']);
const PUSH_LIMIT = 200;

type ContactRow = { id: string; email: string | null; phone: string | null; first_name: string | null; last_name: string | null; display_name: string; company_name: string | null; city: string | null; country: string | null; custom: Record<string, unknown>; updated_at: Date };

@Injectable()
export class HubCrmService implements OnModuleInit {
  constructor(
    @Inject(HubRecordsService) private readonly records: HubRecordsService,
    @Inject(HubSyncService) private readonly sync: HubSyncService,
  ) {}

  onModuleInit(): void {
    this.records.register('company', (context, items) => this.companies(context, items));
    this.records.register('deal_stage', (context, items) => this.dealStages(context, items));
    this.sync.registerOut('contact_out', (context, remote, cursor) => this.pushContacts(context, remote, cursor));
  }

  private async companies(context: ApplyContext, items: RemoteRecord[]): Promise<Counts> {
    const counts: Counts = { received: items.length, created: 0, matched: 0, recorded: 0 };
    for (const item of items) {
      const name = pathValue(item.data, 'name') ?? pathValue(item.data, 'Name') ?? pathValue(item.data, 'Account_Name');
      const rawDomain = (pathValue(item.data, 'domain') ?? pathValue(item.data, 'Website') ?? '').toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0] ?? '';
      const domain = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(rawDomain) && !FREE_DOMAINS.has(rawDomain) ? rawDomain : null;
      if (!name) continue;
      await this.records.keep(context, context.object.key, item.id, null, { name: name.slice(0, 200), domain });
      counts.recorded! += 1;
      if (!domain) continue;
      const found = await context.client.query<{ id: string }>(`SELECT id FROM cdp.accounts WHERE lower(domain) = $1 LIMIT 1`, [domain]);
      if (found.rows[0]) {
        counts.matched! += 1;
        continue;
      }
      await context.client.query('SAVEPOINT hub_account');
      try {
        await context.client.query(`INSERT INTO cdp.accounts (name, domain, created_by_name) VALUES ($1, $2, $3)`, [name.slice(0, 200), domain, context.provider.name]);
        await context.client.query('RELEASE SAVEPOINT hub_account');
        counts.created! += 1;
      } catch (error) {
        await context.client.query('ROLLBACK TO SAVEPOINT hub_account');
        if ((error as { code?: string }).code !== '23505') throw error;
        counts.matched! += 1;
      }
    }
    return counts;
  }

  /** A deal's stage: on the person's timeline when it is new or changed (once per change). */
  private async dealStages(context: ApplyContext, items: RemoteRecord[]): Promise<Counts> {
    const counts: Counts = { received: items.length, recorded: 0, unmatched: 0 };
    for (const item of items) {
      const stage = pathValue(item.data, 'stage');
      if (!stage) continue;
      const personId = pathValue(item.data, 'contactId');
      const email = pathValue(item.data, 'contactEmail');
      const person = await this.records.person(context, personId, { email }, false);
      const amount = decimal(pathValue(item.data, 'amount'));
      const kept = await this.records.keep(context, context.object.key, item.id, person.contactId, { stage, amount, deal: pathValue(item.data, 'dealName') });
      if (!person.contactId) {
        counts.unmatched! += 1;
        continue;
      }
      if (kept.before && kept.before.stage === stage) continue;
      await this.records.timeline(context, person.contactId, 'deal_stage_changed', { deal: (pathValue(item.data, 'dealName') ?? '').slice(0, 120), stage: stage.slice(0, 60), from: typeof kept.before?.stage === 'string' ? kept.before.stage : null }, timeOf(item.data.changedAt, context.now), amount ? { amount, currency: context.currency } : null);
      counts.recorded! += 1;
    }
    return counts;
  }

  /**
   * WHIN-MKT contacts changed since the cursor (oldest first, at most 200 a run) go to the CRM, with
   * the contacts mapping read the other way. A person the CRM already knows keeps its CRM id.
   */
  private async pushContacts(context: ApplyContext, remote: ConnectorClient, cursor: string | null): Promise<{ counts: Counts; cursor: string | null }> {
    const { client } = context;
    const mapping = { ...defaultMapping(context.provider), ...((await client.query<{ mapping: Record<string, Record<string, string | null>> }>('SELECT mapping FROM integrations.hub_connections WHERE id = $1', [context.connectionId])).rows[0]?.mapping ?? {}) }.contacts ?? {};
    const after = cursor && !Number.isNaN(Date.parse(cursor)) ? cursor : '1970-01-01T00:00:00Z';
    const { rows } = await client.query<ContactRow & { identifier: string | null }>(
      `SELECT c.id, c.email, c.phone, c.first_name, c.last_name, c.display_name, c.company_name, c.city, c.country, c.custom, c.updated_at,
              (SELECT i.value FROM cdp.identifiers i WHERE i.kind = 'user_id' AND i.contact_id = c.id AND i.value LIKE $3 ORDER BY i.first_seen_at LIMIT 1) AS identifier
         FROM contacts.contacts c
        WHERE c.status = 'active' AND c.erased_at IS NULL AND c.merged_into IS NULL AND c.updated_at > $1::timestamptz AND (c.email IS NOT NULL OR c.phone IS NOT NULL)
        ORDER BY c.updated_at, c.id LIMIT $2`,
      [after, PUSH_LIMIT, `${context.provider.id}:%`],
    );
    if (!rows.length) return { counts: { sent: 0 }, cursor };
    const records: RemoteRecord[] = [];
    for (const row of rows) {
      const data: Record<string, unknown> = {};
      for (const [field, target] of Object.entries(mapping)) {
        if (!target) continue;
        const value = valueOf(row, target);
        if (value === null) continue;
        setPath(data, field, value);
      }
      const id = row.identifier ? row.identifier.slice(context.provider.id.length + 1) : `whin_${row.id}`;
      data.whinMktId = row.id;
      records.push({ id, data, updatedAt: row.updated_at.toISOString() });
      if (!row.identifier) {
        await client.query(
          `INSERT INTO cdp.identifiers (kind, value, contact_id, source_id, linked_via, first_seen_at, last_seen_at) VALUES ('user_id', $1, $2, $3, 'connector', $4, $4) ON CONFLICT (tenant_id, kind, value) DO NOTHING`,
          [`${context.provider.id}:${id}`, row.id, context.cdpSourceId, context.now],
        );
      }
    }
    const sent = await remote.push('contacts', records);
    return { counts: { sent }, cursor: rows[rows.length - 1]!.updated_at.toISOString() };
  }
}

function valueOf(row: ContactRow, target: string): string | null {
  if (target.startsWith('custom:')) {
    const value = row.custom?.[target.slice(7)];
    return typeof value === 'string' || typeof value === 'number' ? String(value) : null;
  }
  switch (target) {
    case 'full_name':
      return row.display_name;
    case 'email':
    case 'phone':
    case 'first_name':
    case 'last_name':
    case 'company_name':
    case 'city':
    case 'country':
      return row[target];
    default:
      return null;
  }
}

function setPath(data: Record<string, unknown>, path: string, value: string): void {
  const parts = path.split('.');
  let node = data;
  for (const part of parts.slice(0, -1)) node = (node[part] ??= {}) as Record<string, unknown>;
  node[parts[parts.length - 1]!] = value;
}

export type { pg };
