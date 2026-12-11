// M22-09: the public API v1 (/v1/open/…). Every call: the key from the Authorization header (never
// a cookie), limits per address and per key (429 with Retry-After), the scope, then the same
// services as the app, as the key's maker with their role today, inside the company's row-level
// security. Writes are audited by those services as the maker, and once more on the key.
import { Inject, Injectable } from '@nestjs/common';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { AuditService } from '../audit/audit.service.js';
import { setRequestPerson } from '../audit/request-context.js';
import { CampaignsService } from '../campaigns/campaigns.service.js';
import type { Contact } from '../contacts/contacts.service.js';
import { ContactsService } from '../contacts/contacts.service.js';
import { countCall } from '../integrations/webhook-limits.js';
import { SegmentsService } from '../segments/segments.service.js';
import { type ApiScope, ApiKeysService, type KeyCaller } from './api-keys.service.js';
import { GraphqlError, pageSize, parseQuery, type Selection, shape, TYPES, validate } from './open-graphql.js';

/** Calls per minute from one address, whatever the key. */
export const OPEN_LIMITS = { perAddress: 1200 };

export type OpenContact = {
  id: string;
  firstName: string | null;
  lastName: string | null;
  displayName: string;
  email: string | null;
  phone: string | null;
  city: string | null;
  country: string | null;
  companyName: string | null;
  source: string;
  status: string;
  tags: string[];
  custom: Record<string, string>;
  consents: { purpose: string; status: string }[];
  createdAt: string;
  updatedAt: string;
};

/** The public shape of a contact: no owner, CRM state or internal flags. */
export function openContact(contact: Contact): OpenContact {
  return {
    id: contact.id,
    firstName: contact.firstName,
    lastName: contact.lastName,
    displayName: contact.displayName,
    email: contact.email,
    phone: contact.phone,
    city: contact.city,
    country: contact.country,
    companyName: contact.companyName,
    source: contact.source,
    status: contact.status,
    tags: contact.tags,
    custom: contact.custom,
    consents: Object.entries(contact.consents ?? {})
      .filter(([, state]) => state)
      .map(([purpose, state]) => ({ purpose, status: String((state as { status?: string }).status ?? state) })),
    createdAt: contact.createdAt,
    updatedAt: contact.updatedAt,
  };
}

const ROOT_SCOPES: Record<string, ApiScope> = { contacts: 'contacts:read', contact: 'contacts:read', segments: 'segments:read', campaigns: 'campaigns:read' };

@Injectable()
export class OpenApiService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ApiKeysService) private readonly keys: ApiKeysService,
    @Inject(ContactsService) private readonly contacts: ContactsService,
    @Inject(SegmentsService) private readonly segments: SegmentsService,
    @Inject(CampaignsService) private readonly campaigns: CampaignsService,
  ) {}

  /** The caller of this request; 401 without a working key, 429 over a limit. */
  async caller(authorization: string | undefined, address: string | null): Promise<KeyCaller> {
    const ip = await countCall(this.database.pool, `open-ip:${address ?? 'unknown'}`, OPEN_LIMITS.perAddress);
    if (!ip.allowed) throw new ApiError(429, 'too_many_requests', [], { 'Retry-After': String(ip.retryAfterSeconds) });
    const header = authorization ?? '';
    const key = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    const caller = key ? await this.keys.authenticate(key) : null;
    if (!caller) throw new ApiError(401, 'api_key_invalid', [], { 'WWW-Authenticate': 'Bearer realm="whin-mkt-api"' });
    const check = await countCall(this.database.pool, `api-key:${caller.keyId}`, caller.perMinute);
    if (!check.allowed) throw new ApiError(429, 'too_many_requests', [], { 'Retry-After': String(check.retryAfterSeconds) });
    // The audit log names the key's maker for whatever this call changes.
    setRequestPerson({ id: caller.company.userId, name: caller.company.userName });
    return caller;
  }

  need(caller: KeyCaller, scope: ApiScope): void {
    if (!caller.scopes.includes(scope)) throw new ApiError(403, 'api_scope_missing');
  }

  // ------------------------------------------------------------------ REST

  async listContacts(caller: KeyCaller, query: Record<string, unknown>) {
    this.need(caller, 'contacts:read');
    const limit = typeof query.limit === 'string' && /^\d{1,3}$/.test(query.limit) ? pageSize(Number(query.limit)) : 50;
    const page = await this.contacts.list(caller.company, {
      q: typeof query.q === 'string' ? query.q.slice(0, 200) : undefined,
      cursor: typeof query.cursor === 'string' ? query.cursor : undefined,
      limit,
      sort: 'created',
      direction: 'asc',
    });
    return { items: page.items.map(openContact), nextCursor: page.nextCursor, total: page.total };
  }

  async getContact(caller: KeyCaller, id: string) {
    this.need(caller, 'contacts:read');
    return openContact(await this.contacts.get(caller.company, id));
  }

  /** PUT /v1/open/contacts: create, or update the visible contact with this email. */
  async upsertContact(caller: KeyCaller, body: unknown): Promise<{ created: boolean; contact: OpenContact }> {
    this.need(caller, 'contacts:write');
    const input = (body && typeof body === 'object' && !Array.isArray(body) ? body : {}) as Record<string, unknown>;
    if (typeof input.email !== 'string' || !input.email.trim()) throw ApiError.invalidFields([{ field: 'email', code: 'field_required' }]);
    const found = (await this.contacts.check(caller.company, { email: input.email })).matches.find((match) => match.field === 'email');
    if (found && !found.visible) throw new ApiError(409, 'api_contact_not_visible');
    // The source is always "api": a key holder may not pass a contact off as a connector's (fix round 1).
    const { source: _ignored, ...fields } = input;
    const contact = found ? await this.contacts.update(caller.company, found.id, fields) : await this.contacts.create(caller.company, { ...fields, source: 'api' });
    await this.onKey(caller, found ? 'PUT /v1/open/contacts (update)' : 'PUT /v1/open/contacts (create)', contact.id);
    return { created: !found, contact: openContact(contact) };
  }

  /** POST /v1/open/contacts/:id/events: a purchase, refund, page visit, form or note. */
  async addEvent(caller: KeyCaller, id: string, body: unknown): Promise<{ id: string }> {
    this.need(caller, 'events:write');
    const input = (body && typeof body === 'object' && !Array.isArray(body) ? body : {}) as Record<string, unknown>;
    const made = await this.contacts.addEvent(caller.company, id, { ...input, source: 'api' });
    await this.onKey(caller, 'POST /v1/open/contacts/:id/events', id);
    return made;
  }

  async listSegments(caller: KeyCaller, query: Record<string, unknown>) {
    this.need(caller, 'segments:read');
    const kind = query.kind === 'list' ? 'list' : 'segment';
    const found = await this.segments.list(caller.company, kind);
    return { items: found.items.map((item) => ({ id: item.id, kind: item.kind, name: item.name, description: item.description, memberCount: item.memberCount, status: item.status, refreshedAt: item.refreshedAt })) };
  }

  async listCampaigns(caller: KeyCaller, query: Record<string, unknown>) {
    this.need(caller, 'campaigns:read');
    const found = await this.campaigns.list(caller.company, { q: typeof query.q === 'string' ? query.q.slice(0, 200) : undefined, status: typeof query.status === 'string' ? query.status : undefined });
    return {
      items: found.items.map((item) => ({ id: item.id, name: item.name, status: item.status, channels: item.channels, startsOn: item.startsOn, endsOn: item.endsOn, brandName: item.brandName, updatedAt: item.updatedAt })),
    };
  }

  // ------------------------------------------------------------------ GraphQL

  /** { data } or { errors } (400 for a query that cannot run, 403 for a missing scope). */
  async graphql(caller: KeyCaller, body: unknown): Promise<{ status: number; answer: Record<string, unknown> }> {
    const input = (body && typeof body === 'object' && !Array.isArray(body) ? body : {}) as Record<string, unknown>;
    let selections: Selection[];
    try {
      selections = parseQuery(input.query, input.variables);
      validate(selections);
    } catch (error) {
      if (!(error instanceof GraphqlError)) throw error;
      return { status: 400, answer: { errors: [{ message: error.message, extensions: { code: error.code } }] } };
    }
    const missing = selections.filter((selection) => ROOT_SCOPES[selection.name] && !caller.scopes.includes(ROOT_SCOPES[selection.name]!));
    if (missing.length) return { status: 403, answer: { errors: missing.map((selection) => ({ message: `This key needs the ${ROOT_SCOPES[selection.name]} scope`, path: [selection.alias], extensions: { code: 'api_scope_missing' } })) } };
    const data: Record<string, unknown> = {};
    const errors: { message: string; path: string[]; extensions: { code: string } }[] = [];
    for (const selection of selections) {
      if (selection.name === '__typename') {
        data[selection.alias] = 'Query';
        continue;
      }
      const field = TYPES.Query![selection.name]!;
      try {
        const value = await this.resolve(caller, selection);
        data[selection.alias] = field.list ? (value as unknown[]).map((item) => shape(item, selection.selections!, field.type)) : shape(value, selection.selections!, field.type);
      } catch (error) {
        if (!(error instanceof ApiError)) throw error;
        data[selection.alias] = null;
        errors.push({ message: error.code === 'not_found' ? 'Not found' : error.code, path: [selection.alias], extensions: { code: error.code } });
      }
    }
    return { status: 200, answer: errors.length ? { data, errors } : { data } };
  }

  private async resolve(caller: KeyCaller, selection: Selection): Promise<unknown> {
    const args = selection.args;
    switch (selection.name) {
      case 'contacts': {
        const page = await this.contacts.list(caller.company, { q: typeof args.q === 'string' ? args.q.slice(0, 200) : undefined, cursor: typeof args.after === 'string' ? args.after : undefined, limit: pageSize(args.first), sort: 'created', direction: 'asc' });
        return { items: page.items.map(openContact), nextCursor: page.nextCursor, total: page.total };
      }
      case 'contact':
        return openContact(await this.contacts.get(caller.company, String(args.id)));
      case 'segments':
        return (await this.listSegments(caller, { kind: args.kind })).items;
      default:
        return (await this.listCampaigns(caller, { q: args.q, status: args.status })).items;
    }
  }

  /** The write, once more under the key (which key did it, not only whose role). */
  private async onKey(caller: KeyCaller, call: string, contactId: string): Promise<void> {
    await this.database.inTenant(caller.company.tenantId, (client) =>
      this.audit.record(client, { action: 'receive', record: { type: 'api_key', id: caller.keyId, label: caller.keyName }, after: { call, contactId, prefix: caller.prefix } }),
    );
  }
}
