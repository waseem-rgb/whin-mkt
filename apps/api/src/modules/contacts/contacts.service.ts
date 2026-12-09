import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { maskEmail } from '../audit/audit-values.js';
import { asUser, AuditService } from '../audit/audit.service.js';
import { can, type CompanyContext } from '../identity/session-context.js';
import { IntegrationsService } from '../integrations/integrations.service.js';
import type { CrmContact } from '../integrations/link-types.js';
import { ContactEventsService, EVENT_TYPES, type EventType } from './contact-events.service.js';
import {
  checkContact,
  CONSENT_STATES,
  type ContactLanguage,
  type ContactValues,
  type CustomFieldDefinition,
  type CustomFieldType,
  isUuid,
  maskPhone,
  normaliseEmail,
  objectWithOnly,
  PURPOSES,
  type Purpose,
  toE164,
} from './contact-input.js';
import { checkConsentBody, type ConsentRecord, ConsentService, type ConsentSummary } from './consent.service.js';
import { NoticesService } from './notices.service.js';
import { erasedValues } from './tombstones.js';

export type CustomField = {
  id: string;
  key: string;
  labels: { en: string; ar: string | null; hi: string | null };
  type: CustomFieldType;
  options: string[];
  required: boolean;
  status: 'active' | 'archived';
};

export type Contact = ContactValues & {
  id: string;
  owner: { id: string; name: string } | null;
  status: 'active' | 'archived';
  mergedInto: string | null;
  consents: ConsentSummary;
  crm: { status: 'not_linked' | 'pending' | 'synced' | 'failed'; id: string | null; syncedAt: string | null };
  sample: boolean;
  createdAt: string;
  updatedAt: string;
  /** M01-05: when the person's data was erased (the record is an archived shell). */
  erasedAt: string | null;
};

export type ContactQuery = {
  q?: string;
  tag?: string;
  brand?: string;
  owner?: string;
  source?: string;
  country?: string;
  status?: 'active' | 'archived';
  /** Consent status per purpose: given | withdrawn | objected | none. */
  consent?: Partial<Record<Purpose, string>>;
  /** M01-06: members of a list or segment ("View members"). */
  segment?: string;
  sort?: 'name' | 'created' | 'updated';
  direction?: 'asc' | 'desc';
  cursor?: string;
  limit?: number;
};

export type DuplicatePair = { reason: 'email' | 'phone' | 'whatsapp' | 'name_city'; a: Contact; b: Contact };

type ContactRow = {
  id: string;
  first_name: string | null;
  last_name: string | null;
  display_name: string;
  email: string | null;
  phone: string | null;
  whatsapp: string | null;
  language: ContactLanguage;
  city: string | null;
  country: string | null;
  company_name: string | null;
  source: string;
  owner_id: string | null;
  owner_name: string | null;
  tags: string[];
  brand_ids: string[];
  custom: Record<string, string>;
  status: 'active' | 'archived';
  merged_into: string | null;
  crm_status: Contact['crm']['status'];
  crm_id: string | null;
  crm_synced_at: Date | null;
  sample: boolean;
  created_at: Date;
  updated_at: Date;
  erased_at: Date | null;
};

const SELECT = `SELECT c.id, c.first_name, c.last_name, c.display_name, c.email, c.phone, c.whatsapp, c.language, c.city,
  c.country, c.company_name, c.source, c.owner_id, (SELECT u.name FROM identity.users u WHERE u.id = c.owner_id) AS owner_name,
  c.tags, c.brand_ids, c.custom, c.status, c.merged_into, c.crm_status, c.crm_id, c.crm_synced_at, c.sample, c.created_at, c.updated_at, c.erased_at
  FROM contacts.contacts c`;

const SORTS = { name: 'lower(c.display_name)', created: 'c.created_at', updated: 'c.updated_at' } as const;

function valuesOf(row: ContactRow): ContactValues {
  return {
    firstName: row.first_name,
    lastName: row.last_name,
    displayName: row.display_name,
    email: row.email,
    phone: row.phone,
    whatsapp: row.whatsapp,
    language: row.language,
    city: row.city,
    country: row.country,
    companyName: row.company_name,
    source: row.source,
    ownerId: row.owner_id,
    tags: row.tags,
    brandIds: row.brand_ids,
    custom: row.custom,
  };
}

/** What the audit log keeps of a contact (WD-17): emails and phones masked, custom values hidden. */
function auditValues(values: ContactValues) {
  return {
    displayName: values.displayName,
    email: values.email && maskEmail(values.email),
    phone: maskPhone(values.phone),
    whatsapp: maskPhone(values.whatsapp),
    language: values.language,
    country: values.country,
    source: values.source,
    ownerId: values.ownerId,
    tags: values.tags,
    brandIds: values.brandIds,
    customFields: Object.keys(values.custom).sort(),
  };
}

/**
 * M01-01: the contact store. Works on its own (ADR-0002); when the company's CRM link is connected,
 * every save is pushed to it after the save is committed (a CRM failure never blocks a save), and
 * the Integrations card's "Sync now" pulls CRM contacts in.
 */
@Injectable()
export class ContactsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Contacts');
  private readonly pending = new Set<Promise<void>>();

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ContactEventsService) private readonly events: ContactEventsService,
    @Inject(ConsentService) private readonly consent: ConsentService,
    @Inject(NoticesService) private readonly notices: NoticesService,
    @Inject(IntegrationsService) private readonly integrations: IntegrationsService,
  ) {}

  onModuleInit(): void {
    // "Sync now" on the CRM card: the pulled contacts are stored here.
    this.integrations.onSynced('crm', 'contacts', (tenantId, items) => this.pullFromCrm(tenantId, items as CrmContact[]));
  }

  async onModuleDestroy(): Promise<void> {
    await this.idle();
  }

  /** Waits for CRM pushes still running (tests, shutdown). */
  async idle(): Promise<void> {
    while (this.pending.size) await Promise.all([...this.pending]);
  }

  // ------------------------------------------------------------ custom fields

  async customFields(tenantId: string, client?: pg.PoolClient): Promise<CustomField[]> {
    const work = async (db: pg.PoolClient) => {
      const { rows } = await db.query(
        'SELECT id, key, label_en, label_ar, label_hi, type, options, required, status FROM contacts.custom_fields ORDER BY status, position, created_at',
      );
      return rows.map((row) => ({
        id: row.id,
        key: row.key,
        labels: { en: row.label_en, ar: row.label_ar, hi: row.label_hi },
        type: row.type,
        options: row.options,
        required: row.required,
        status: row.status,
      }));
    };
    return client ? work(client) : this.database.inTenant(tenantId, work);
  }

  /** { key, labels: { en, ar?, hi? }, type, options?, required? } (create) — key and type never change. */
  async saveCustomField(company: CompanyContext, id: string | null, body: unknown): Promise<CustomField> {
    const input = objectWithOnly(body, id ? ['labels', 'options', 'required', 'status'] : ['key', 'labels', 'type', 'options', 'required']);
    const problems: FieldProblem[] = [];
    if (!id && (typeof input.key !== 'string' || !/^[a-z][a-z0-9_]{0,39}$/.test(input.key))) problems.push({ field: 'key', code: 'field_invalid' });
    if (!id && !['text', 'number', 'date', 'select'].includes(input.type as string)) problems.push({ field: 'type', code: 'invalid_choice' });
    const labels = input.labels as Record<string, unknown> | undefined;
    if (!id || labels !== undefined) {
      if (typeof labels !== 'object' || labels === null || typeof labels.en !== 'string' || !labels.en.trim()) problems.push({ field: 'labels.en', code: 'field_required' });
      else
        for (const language of ['en', 'ar', 'hi'] as const) {
          const value = labels[language];
          if (value !== undefined && value !== null && (typeof value !== 'string' || value.length > 80)) problems.push({ field: `labels.${language}`, code: 'field_too_long' });
        }
    }
    const options = input.options;
    if (options !== undefined && (!Array.isArray(options) || options.length > 50 || options.some((item) => typeof item !== 'string' || !item.trim() || item.length > 80))) {
      problems.push({ field: 'options', code: 'field_invalid' });
    }
    if (input.required !== undefined && typeof input.required !== 'boolean') problems.push({ field: 'required', code: 'field_invalid' });
    if (input.status !== undefined && !['active', 'archived'].includes(input.status as string)) problems.push({ field: 'status', code: 'invalid_choice' });
    if (!id && input.type === 'select' && (!Array.isArray(options) || !options.length)) problems.push({ field: 'options', code: 'field_required' });
    if (problems.length) throw ApiError.invalidFields(problems);
    const label = (language: string) => (labels && typeof labels[language] === 'string' && (labels[language] as string).trim()) || null;
    return this.database.inTenant(company.tenantId, async (client) => {
      let fieldId = id;
      if (!id) {
        const taken = await client.query('SELECT 1 FROM contacts.custom_fields WHERE key = $1', [input.key]);
        if (taken.rowCount) throw new ApiError(409, 'custom_field_taken', [{ field: 'key', code: 'custom_field_taken' }]);
        const { rows } = await client.query<{ id: string }>(
          `INSERT INTO contacts.custom_fields (key, label_en, label_ar, label_hi, type, options, required, position)
           VALUES ($1, $2, $3, $4, $5, $6, $7, (SELECT count(*) FROM contacts.custom_fields)) RETURNING id`,
          [input.key, label('en'), label('ar'), label('hi'), input.type, (options as string[] | undefined)?.map((item) => item.trim()) ?? [], input.required === true],
        );
        fieldId = rows[0]!.id;
      } else {
        if (!isUuid(id)) throw ApiError.notFound();
        const found = await client.query('SELECT 1 FROM contacts.custom_fields WHERE id = $1 FOR UPDATE', [id]);
        if (!found.rowCount) throw ApiError.notFound();
        await client.query(
          `UPDATE contacts.custom_fields SET
             label_en = CASE WHEN $2 THEN $3 ELSE label_en END, label_ar = CASE WHEN $2 THEN $4 ELSE label_ar END,
             label_hi = CASE WHEN $2 THEN $5 ELSE label_hi END, options = coalesce($6, options), required = coalesce($7, required),
             status = coalesce($8, status), updated_at = now()
           WHERE id = $1`,
          [id, labels !== undefined, label('en'), label('ar'), label('hi'), (options as string[] | undefined) ?? null, input.required ?? null, input.status ?? null],
        );
      }
      const after = (await this.customFields(company.tenantId, client)).find((field) => field.id === fieldId)!;
      await this.audit.record(client, {
        action: id ? 'update' : 'create',
        record: { type: 'custom_field', id: fieldId, label: after.key },
        after: { key: after.key, type: after.type, required: after.required, status: after.status, options: after.options },
      });
      return after;
    });
  }

  private async definitions(client: pg.PoolClient): Promise<CustomFieldDefinition[]> {
    const { rows } = await client.query<CustomFieldDefinition>('SELECT key, type, options, required, status FROM contacts.custom_fields');
    return rows;
  }

  // ------------------------------------------------------------ reading

  /** Agency members see only contacts of their brands. */
  private scope(company: CompanyContext, params: unknown[]): string {
    if (company.brandIds === null) return 'TRUE';
    params.push(company.brandIds);
    return `c.brand_ids && $${params.length}::uuid[]`;
  }

  private async views(client: pg.PoolClient, rows: ContactRow[]): Promise<Contact[]> {
    const consents = await this.consent.summaries(
      client,
      rows.map((row) => row.id),
    );
    return rows.map((row) => ({
      id: row.id,
      ...valuesOf(row),
      owner: row.owner_id ? { id: row.owner_id, name: row.owner_name ?? '' } : null,
      status: row.status,
      mergedInto: row.merged_into,
      consents: consents.get(row.id)!,
      crm: { status: row.crm_status, id: row.crm_id, syncedAt: row.crm_synced_at?.toISOString() ?? null },
      sample: row.sample,
      createdAt: row.created_at.toISOString(),
      updatedAt: row.updated_at.toISOString(),
      erasedAt: row.erased_at?.toISOString() ?? null,
    }));
  }

  /** Finds a contact the caller may see (else 404), optionally locked for a change. */
  private async row(client: pg.PoolClient, company: CompanyContext, id: string, lock = false): Promise<ContactRow> {
    if (!isUuid(id)) throw ApiError.notFound();
    const params: unknown[] = [id];
    const scope = this.scope(company, params);
    const { rows } = await client.query<ContactRow>(`${SELECT} WHERE c.id = $1 AND ${scope}${lock ? ' FOR UPDATE OF c' : ''}`, params);
    if (!rows[0]) throw ApiError.notFound();
    return rows[0];
  }

  async get(company: CompanyContext, id: string): Promise<Contact> {
    return this.database.inTenant(company.tenantId, async (client) => (await this.views(client, [await this.row(client, company, id)]))[0]!);
  }

  async list(company: CompanyContext, query: ContactQuery): Promise<{ items: Contact[]; total: number; nextCursor: string | null }> {
    const params: unknown[] = [];
    const where = [this.scope(company, params)];
    const add = (sql: (n: number) => string, value: unknown) => {
      params.push(value);
      where.push(sql(params.length));
    };
    add((n) => `c.status = $${n}`, query.status ?? 'active');
    if (query.q) {
      const q = query.q.trim();
      const phone = q.replace(/[^\d+]/g, '');
      add(
        (n) =>
          `(lower(c.display_name) LIKE $${n} OR lower(coalesce(c.email, '')) LIKE $${n} OR lower(coalesce(c.company_name, '')) LIKE $${n}` +
          (phone.replace('+', '').length >= 4 ? ` OR c.phone LIKE '%' || $${n + 1} || '%' OR c.whatsapp LIKE '%' || $${n + 1} || '%')` : ')'),
        `%${q.toLowerCase().replace(/[%_\\]/g, (char) => `\\${char}`)}%`,
      );
      if (phone.replace('+', '').length >= 4) params.push(phone.replace(/^\+/, ''));
    }
    if (query.tag) add((n) => `$${n} = ANY(c.tags)`, query.tag.toLowerCase());
    if (query.brand) add((n) => `$${n}::uuid = ANY(c.brand_ids)`, query.brand);
    if (query.owner) add((n) => `c.owner_id = $${n}::uuid`, query.owner);
    if (query.source) add((n) => `c.source = $${n}`, query.source);
    if (query.country) add((n) => `c.country = $${n}`, query.country.toUpperCase());
    // M01-06: in a segment (its kept membership) or a static list.
    if (query.segment)
      add(
        (n) => `(EXISTS (SELECT 1 FROM segments.memberships m WHERE m.segment_id = $${n}::uuid AND m.contact_id = c.id) OR EXISTS (SELECT 1 FROM segments.list_members l WHERE l.list_id = $${n}::uuid AND l.contact_id = c.id))`,
        query.segment,
      );
    for (const [purpose, state] of Object.entries(query.consent ?? {})) {
      params.push(purpose);
      const p = params.length;
      if (state === 'none') where.push(`NOT EXISTS (SELECT 1 FROM contacts.consent_current cc WHERE cc.contact_id = c.id AND cc.purpose = $${p})`);
      else add((n) => `EXISTS (SELECT 1 FROM contacts.consent_current cc WHERE cc.contact_id = c.id AND cc.purpose = $${p} AND cc.status = $${n})`, state);
    }
    const sort = SORTS[query.sort ?? 'name'];
    const direction = (query.direction ?? (query.sort && query.sort !== 'name' ? 'desc' : 'asc')) === 'desc' ? 'DESC' : 'ASC';
    const limit = Math.min(Math.max(query.limit ?? 50, 1), 200);
    const offset = query.cursor && /^\d{1,7}$/.test(query.cursor) ? Number(query.cursor) : 0;
    return this.database.inTenant(company.tenantId, async (client) => {
      const total = await client.query<{ count: number }>(`SELECT count(*)::int AS count FROM contacts.contacts c WHERE ${where.join(' AND ')}`, params);
      const { rows } = await client.query<ContactRow>(
        `${SELECT} WHERE ${where.join(' AND ')} ORDER BY ${sort} ${direction}, c.id LIMIT ${limit + 1} OFFSET ${offset}`,
        params,
      );
      const shown = rows.slice(0, limit);
      return { items: await this.views(client, shown), total: total.rows[0]!.count, nextCursor: rows.length > limit ? String(offset + limit) : null };
    });
  }

  // ------------------------------------------------------------ writing

  private async companyCountry(client: pg.PoolClient): Promise<string> {
    const { rows } = await client.query<{ country: string }>(`SELECT country FROM tenant.companies WHERE id = current_setting('app.tenant_id')::uuid`);
    return rows[0]!.country;
  }

  /** Brands must be the company's active ones (and, for Agency, theirs); at least one. */
  private async checkBrands(client: pg.PoolClient, company: CompanyContext, values: ContactValues, previous?: string[]): Promise<void> {
    if (!values.brandIds.length) {
      if (company.brandIds !== null) values.brandIds = [...company.brandIds];
      else {
        const { rows } = await client.query<{ id: string }>(`SELECT id FROM tenant.brands WHERE status = 'active' ORDER BY created_at LIMIT 1`);
        values.brandIds = rows.map((row) => row.id);
      }
    }
    const { rows } = await client.query<{ id: string }>(`SELECT id FROM tenant.brands WHERE id = ANY($1::uuid[])`, [values.brandIds]);
    const allowed = (id: string) => rows.some((row) => row.id === id) && (company.brandIds === null || company.brandIds.includes(id) || previous?.includes(id));
    if (!values.brandIds.length || !values.brandIds.every(allowed)) throw ApiError.invalidFields([{ field: 'brandIds', code: 'invalid_choice' }]);
    // Agency: a contact may keep brands they cannot see, but never lose all of theirs.
    if (company.brandIds !== null && !values.brandIds.some((id) => company.brandIds!.includes(id))) {
      throw ApiError.invalidFields([{ field: 'brandIds', code: 'invalid_choice' }]);
    }
  }

  private async checkOwner(client: pg.PoolClient, ownerId: string | null): Promise<void> {
    if (!ownerId) return;
    const { rowCount } = await client.query('SELECT 1 FROM identity.memberships WHERE user_id = $1', [ownerId]);
    if (!rowCount) throw ApiError.invalidFields([{ field: 'ownerId', code: 'invalid_choice' }]);
  }

  /** 409 contact_duplicate naming the active contact with the same email or phone. */
  private async refuseDuplicate(client: pg.PoolClient, values: ContactValues, exceptId?: string): Promise<void> {
    const { rows } = await client.query<{ id: string; display_name: string; field: string }>(
      `SELECT id, display_name, CASE WHEN email = $1 THEN 'email' ELSE 'phone' END AS field FROM contacts.contacts
        WHERE status = 'active' AND id IS DISTINCT FROM $3::uuid AND ((email = $1) OR (phone = $2)) LIMIT 1`,
      [values.email, values.phone, exceptId ?? null],
    );
    const found = rows[0];
    if (found) {
      throw new ApiError(409, 'contact_duplicate', [{ field: found.field, code: 'contact_duplicate' }], {}, { existingContactId: found.id, existingName: found.display_name });
    }
  }

  /** Live duplicate warning for the Add sheet: contacts with this email, phone or WhatsApp. */
  async check(company: CompanyContext, input: { email?: string; phone?: string; exceptId?: string }): Promise<{ matches: { id: string; displayName: string; field: string; visible: boolean }[] }> {
    return this.database.inTenant(company.tenantId, async (client) => {
      const country = await this.companyCountry(client);
      const email = input.email ? normaliseEmail(input.email) : null;
      const phone = input.phone ? toE164(input.phone, country) : null;
      if (!email && !phone) return { matches: [] };
      const params: unknown[] = [email, phone, input.exceptId && isUuid(input.exceptId) ? input.exceptId : null];
      const { rows } = await client.query<{ id: string; display_name: string; field: string; brand_ids: string[] }>(
        `SELECT id, display_name, brand_ids, CASE WHEN email = $1 THEN 'email' WHEN phone = $2 THEN 'phone' ELSE 'whatsapp' END AS field
           FROM contacts.contacts WHERE status = 'active' AND id IS DISTINCT FROM $3::uuid AND (email = $1 OR phone = $2 OR whatsapp = $2) LIMIT 5`,
        params,
      );
      // An Agency member learns a duplicate exists, not who it is, outside their brands.
      return {
        matches: rows.map((row) => {
          const visible = company.brandIds === null || row.brand_ids.some((id) => company.brandIds!.includes(id));
          return { id: visible ? row.id : '', displayName: visible ? row.display_name : '', field: row.field, visible };
        }),
      };
    });
  }

  /**
   * MF-3 (WD-24): an email or phone of an erased person is not added again by mistake. 409
   * contact_previously_erased, unless the body carries `confirmErased: true` from a person with
   * privacy:manage (e.g. the person came back and asked to be added); that is written to the audit log.
   */
  private async checkErased(client: pg.PoolClient, company: CompanyContext, values: ContactValues, confirmed: boolean, before?: ContactValues): Promise<string[]> {
    const wanted = [
      ...(values.email && values.email !== before?.email ? [{ kind: 'email' as const, value: values.email }] : []),
      ...[values.phone, values.whatsapp]
        .filter((phone): phone is string => !!phone && phone !== before?.phone && phone !== before?.whatsapp)
        .map((value) => ({ kind: 'phone' as const, value })),
    ];
    const erased = await erasedValues(client, wanted);
    if (!erased.size) return [];
    const fields = [...new Set([...erased].map((item) => (item.startsWith('email:') ? 'email' : values.phone && item === `phone:${values.phone}` ? 'phone' : 'whatsapp')))];
    if (!confirmed || !can(company, 'privacy:manage')) {
      throw new ApiError(409, 'contact_previously_erased', fields.map((field) => ({ field, code: 'contact_previously_erased' })), {}, { canConfirm: can(company, 'privacy:manage') });
    }
    return fields;
  }

  /** `confirmErased` is not a contact field: taken off the body before the fields are checked. */
  private static confirmFlag(body: unknown): { body: unknown; confirmed: boolean } {
    if (typeof body !== 'object' || body === null || Array.isArray(body) || !('confirmErased' in body)) return { body, confirmed: false };
    const { confirmErased, ...rest } = body as Record<string, unknown>;
    return { body: rest, confirmed: confirmErased === true };
  }

  async create(company: CompanyContext, rawBody: unknown): Promise<Contact> {
    const { body, confirmed } = ContactsService.confirmFlag(rawBody);
    const id = await this.database.inTenant(company.tenantId, async (client) => {
      const values = checkContact(body, { companyCountry: await this.companyCountry(client), definitions: await this.definitions(client) });
      await this.checkBrands(client, company, values);
      await this.checkOwner(client, values.ownerId);
      await this.refuseDuplicate(client, values);
      const reAdded = await this.checkErased(client, company, values, confirmed);
      const linked = await this.crmLinked(client);
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO contacts.contacts (first_name, last_name, display_name, email, phone, whatsapp, language, city, country,
           company_name, source, owner_id, tags, brand_ids, custom, crm_status, created_by, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $17) RETURNING id`,
        [...this.columns(values), linked ? 'pending' : 'not_linked', company.userId],
      );
      const created = rows[0]!.id;
      await this.events.record(client, { contactId: created, type: 'created', source: values.source, actorId: company.userId, summary: {} });
      await this.audit.record(client, {
        action: 'create',
        record: { type: 'contact', id: created, label: values.displayName },
        after: { ...auditValues(values), ...(reAdded.length && { reAddedAfterErasure: reAdded }) },
      });
      return created;
    }).catch(duplicateFromIndex);
    this.pushLater(company.tenantId, id);
    return this.get(company, id);
  }

  async update(company: CompanyContext, id: string, rawBody: unknown): Promise<Contact> {
    const { body, confirmed } = ContactsService.confirmFlag(rawBody);
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id, true);
      if (row.status !== 'active') throw new ApiError(409, 'contact_archived');
      const before = valuesOf(row);
      const values = checkContact(body, { companyCountry: await this.companyCountry(client), definitions: await this.definitions(client), current: before });
      if (values.brandIds.join() !== before.brandIds.join()) await this.checkBrands(client, company, values, before.brandIds);
      if (values.ownerId !== before.ownerId) await this.checkOwner(client, values.ownerId);
      await this.refuseDuplicate(client, values, id);
      const reAdded = await this.checkErased(client, company, values, confirmed, before);
      const linked = await this.crmLinked(client);
      await client.query(
        `UPDATE contacts.contacts SET first_name = $1, last_name = $2, display_name = $3, email = $4, phone = $5, whatsapp = $6,
           language = $7, city = $8, country = $9, company_name = $10, source = $11, owner_id = $12, tags = $13, brand_ids = $14,
           custom = $15, crm_status = CASE WHEN $16 THEN 'pending' ELSE crm_status END, updated_by = $17, updated_at = now()
         WHERE id = $18`,
        [...this.columns(values), linked, company.userId, id],
      );
      await this.audit.record(client, {
        action: 'update',
        record: { type: 'contact', id, label: values.displayName },
        before: auditValues(before),
        after: { ...auditValues(values), ...(reAdded.length && { reAddedAfterErasure: reAdded }) },
      });
    }).catch(duplicateFromIndex);
    this.pushLater(company.tenantId, id);
    return this.get(company, id);
  }

  /**
   * M02-03: adds and removes tags in the caller's transaction (an accepted AI suggestion and its
   * Undo). Returns exactly what changed: tags already there are not "added", tags not there are not
   * "removed", so an Undo reverts only what the Accept did. Audited as the person, with `note`
   * (e.g. which agent suggested it). The CRM push is queued by `queueCrmPush` after the caller commits.
   */
  async changeTags(client: pg.PoolClient, company: CompanyContext, id: string, change: { add?: string[]; remove?: string[] }, note: Record<string, string> = {}): Promise<{ added: string[]; removed: string[] }> {
    const row = await this.row(client, company, id, true);
    if (row.status !== 'active') throw new ApiError(409, 'contact_archived');
    const before = row.tags;
    const add = (change.add ?? []).map((tag) => tag.trim().toLowerCase()).filter((tag) => tag && !before.includes(tag));
    const remove = (change.remove ?? []).filter((tag) => before.includes(tag));
    const added = [...new Set(add)];
    const removed = [...new Set(remove)];
    if (!added.length && !removed.length) return { added, removed };
    const tags = [...before.filter((tag) => !removed.includes(tag)), ...added];
    const linked = await this.crmLinked(client);
    await client.query(
      `UPDATE contacts.contacts SET tags = $1, crm_status = CASE WHEN $2 THEN 'pending' ELSE crm_status END, updated_by = $3, updated_at = now() WHERE id = $4`,
      [tags, linked, company.userId, id],
    );
    await this.audit.record(client, { action: 'update', record: { type: 'contact', id, label: row.display_name }, before: { tags: before.join(', ') }, after: { tags: tags.join(', '), ...note }, actor: asUser({ id: company.userId, name: company.userName }) });
    return { added, removed };
  }

  queueCrmPush(tenantId: string, contactId: string): void {
    this.pushLater(tenantId, contactId);
  }

  /** Archive (no hard delete: erasure is M01-05) or restore: { status }. */
  async setStatus(company: CompanyContext, id: string, body: unknown): Promise<Contact> {
    const { status } = objectWithOnly(body, ['status']);
    if (status !== 'active' && status !== 'archived') throw ApiError.invalidFields([{ field: 'status', code: 'invalid_choice' }]);
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id, true);
      if (row.status === status) return;
      if (status === 'active') {
        // M01-05: an erased person stays erased.
        if (row.erased_at) throw new ApiError(409, 'contact_erased');
        if (row.merged_into) throw new ApiError(409, 'contact_archived');
        await this.refuseDuplicate(client, valuesOf(row), id);
      }
      await client.query(`UPDATE contacts.contacts SET status = $2, archived_at = CASE WHEN $2 = 'archived' THEN now() END, updated_by = $3, updated_at = now() WHERE id = $1`, [
        id,
        status,
        company.userId,
      ]);
      await this.audit.record(client, { action: status === 'archived' ? 'archive' : 'restore', record: { type: 'contact', id, label: row.display_name } });
    });
    return this.get(company, id);
  }

  private columns(values: ContactValues): unknown[] {
    return [
      values.firstName,
      values.lastName,
      values.displayName,
      values.email,
      values.phone,
      values.whatsapp,
      values.language,
      values.city,
      values.country,
      values.companyName,
      values.source,
      values.ownerId,
      values.tags,
      values.brandIds,
      JSON.stringify(values.custom),
    ];
  }

  // ------------------------------------------------------------ duplicates and merge

  /** Possible duplicates: same email, phone or WhatsApp across fields, or the same name in the same city. */
  async duplicates(company: CompanyContext): Promise<{ items: DuplicatePair[] }> {
    return this.database.inTenant(company.tenantId, async (client) => {
      const params: unknown[] = [];
      const scopeA = this.scope(company, params).replaceAll('c.', 'a.');
      const scopeB = scopeA.replaceAll('a.', 'b.');
      const name = (t: string) => `regexp_replace(lower(${t}.display_name), '[^[:alpha:]]', '', 'g')`;
      const { rows } = await client.query<{ a: string; b: string; reason: DuplicatePair['reason'] }>(
        `SELECT a.id AS a, b.id AS b,
                CASE WHEN a.email = b.email THEN 'email'
                     WHEN a.phone = b.phone OR a.phone = b.whatsapp OR a.whatsapp = b.phone THEN 'phone'
                     WHEN a.whatsapp = b.whatsapp THEN 'whatsapp' ELSE 'name_city' END AS reason
           FROM contacts.contacts a JOIN contacts.contacts b ON a.id < b.id
          WHERE a.status = 'active' AND b.status = 'active' AND ${scopeA} AND ${scopeB}
            AND (a.email = b.email OR a.phone = b.phone OR a.phone = b.whatsapp OR a.whatsapp = b.phone OR a.whatsapp = b.whatsapp
                 OR (${name('a')} = ${name('b')} AND length(${name('a')}) >= 4 AND lower(coalesce(a.city, '')) = lower(coalesce(b.city, ''))))
          LIMIT 100`,
        params,
      );
      const ids = [...new Set(rows.flatMap((row) => [row.a, row.b]))];
      const found = ids.length ? (await client.query<ContactRow>(`${SELECT} WHERE c.id = ANY($1::uuid[])`, [ids])).rows : [];
      const views = new Map((await this.views(client, found)).map((view) => [view.id, view]));
      return { items: rows.map((row) => ({ reason: row.reason, a: views.get(row.a)!, b: views.get(row.b)! })) };
    });
  }

  /**
   * Merges `mergedId` into `survivorId`: the survivor keeps its values and takes the other's where
   * it has none (tags and brands combined); the timeline moves over; consent records are copied to
   * the survivor as new records referring to the originals (which are never changed); the merged
   * contact is archived with merged_into.
   */
  async merge(company: CompanyContext, body: unknown): Promise<Contact> {
    const { survivorId, mergedId } = objectWithOnly(body, ['survivorId', 'mergedId']);
    if (!isUuid(survivorId) || !isUuid(mergedId)) throw ApiError.invalidFields([{ field: 'mergedId', code: 'invalid_choice' }]);
    if (survivorId.toLowerCase() === mergedId.toLowerCase()) throw new ApiError(400, 'merge_same_contact');
    await this.database.inTenant(company.tenantId, async (client) => {
      const survivor = await this.row(client, company, survivorId, true);
      const merged = await this.row(client, company, mergedId, true);
      if (survivor.status !== 'active' || merged.status !== 'active') throw new ApiError(409, 'contact_archived');
      await client.query(`UPDATE contacts.contacts SET status = 'archived', merged_into = $2, archived_at = now(), updated_by = $3, updated_at = now() WHERE id = $1`, [
        mergedId,
        survivorId,
        company.userId,
      ]);
      const before = valuesOf(survivor);
      const other = valuesOf(merged);
      const values: ContactValues = { ...before };
      for (const field of ['firstName', 'lastName', 'email', 'phone', 'whatsapp', 'city', 'country', 'companyName', 'ownerId'] as const) {
        if (!values[field] && other[field]) (values as Record<string, unknown>)[field] = other[field];
      }
      values.tags = [...new Set([...before.tags, ...other.tags])];
      values.brandIds = [...new Set([...before.brandIds, ...other.brandIds])];
      values.custom = { ...other.custom, ...before.custom };
      await client.query(
        `UPDATE contacts.contacts SET first_name = $1, last_name = $2, display_name = $3, email = $4, phone = $5, whatsapp = $6,
           language = $7, city = $8, country = $9, company_name = $10, source = $11, owner_id = $12, tags = $13, brand_ids = $14,
           custom = $15, updated_by = $16, updated_at = now() WHERE id = $17`,
        [...this.columns(values), company.userId, survivorId],
      );
      const moved = await client.query('UPDATE contacts.events SET contact_id = $1 WHERE contact_id = $2', [survivorId, mergedId]);
      // M11: the merged contact's website visitors (and their banner proofs) go with them, so new
      // visits land on the surviving contact and erasing it deletes them too (M11 system test CW2).
      await client.query('UPDATE tracking.visitors SET contact_id = $1 WHERE contact_id = $2', [survivorId, mergedId]);
      await client.query('UPDATE tracking.consent_proofs SET contact_id = $1 WHERE contact_id = $2', [survivorId, mergedId]);
      // Each side's current choice per purpose, before the merged contact's records are copied.
      const beforeCopy = await this.consent.summaries(client, [survivorId, mergedId]);
      const copied = await client.query(
        `INSERT INTO contacts.consent_records (contact_id, purpose, status, source, occurred_at, notice_version_id, language, ip,
           user_agent, proof, recorded_by, recorded_by_name, copied_from, sample)
         SELECT $1, purpose, status, source, occurred_at, notice_version_id, language, ip, user_agent, proof, $3, $4, id, sample
           FROM contacts.consent_records WHERE contact_id = $2 ORDER BY seq`,
        [survivorId, mergedId, company.userId, company.userName],
      );
      // A copied older "given" must never undo either side's withdrawal or objection (M01 system
      // test CAN-WAIT 4): when the survivor's current status would now be "given", the stricter
      // choice is recorded again on the survivor, as of now.
      const afterCopy = (await this.consent.summaries(client, [survivorId])).get(survivorId)!;
      let reapplied = 0;
      for (const purpose of PURPOSES) {
        const sides = [beforeCopy.get(survivorId)![purpose], beforeCopy.get(mergedId)![purpose]];
        const stricter = sides.includes('objected') ? 'objected' : sides.includes('withdrawn') ? 'withdrawn' : null;
        if (!stricter || afterCopy[purpose] === 'withdrawn' || afterCopy[purpose] === 'objected') continue;
        await this.consent.record(
          client,
          { contactId: survivorId, purpose, status: stricter, source: 'manual', proof: `Merge: one of the merged contacts had ${stricter} this consent`, recordedBy: { id: company.userId, name: company.userName } },
          survivor.display_name,
        );
        reapplied += 1;
      }
      await this.events.record(client, {
        contactId: survivorId,
        type: 'merged',
        actorId: company.userId,
        summary: { mergedContactId: mergedId, mergedName: merged.display_name, events: moved.rowCount ?? 0, consentRecords: copied.rowCount ?? 0 },
      });
      await this.audit.record(client, {
        action: 'merge',
        record: { type: 'contact', id: survivorId, label: survivor.display_name },
        before: { ...auditValues(before), mergedContactId: null },
        after: { ...auditValues(values), mergedContactId: mergedId, eventsMoved: moved.rowCount ?? 0, consentRecordsCopied: copied.rowCount ?? 0, withdrawalsReapplied: reapplied },
      });
    });
    this.pushLater(company.tenantId, survivorId);
    return this.get(company, survivorId);
  }

  // ------------------------------------------------------------ consent and timeline

  async consentHistory(company: CompanyContext, id: string): Promise<{ current: ConsentSummary; items: ConsentRecord[] }> {
    return this.database.inTenant(company.tenantId, async (client) => {
      await this.row(client, company, id);
      return { current: (await this.consent.summaries(client, [id])).get(id)!, items: await this.consent.history(client, id) };
    });
  }

  /** One give / withdraw / object for one purpose. A "given" with no notice named uses the current one. */
  async recordConsent(company: CompanyContext, id: string, body: unknown): Promise<{ current: ConsentSummary; items: ConsentRecord[] }> {
    const input = checkConsentBody(body);
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id, true);
      if (row.status !== 'active') throw new ApiError(409, 'contact_archived');
      const language = input.language ?? row.language;
      const notice = input.noticeVersionId ?? (input.status === 'given' ? ((await this.notices.currentNotice(company.tenantId, language, client))?.id ?? null) : null);
      await this.consent.record(client, { ...input, language, noticeVersionId: notice, contactId: id, recordedBy: { id: company.userId, name: company.userName } }, row.display_name);
    });
    return this.consentHistory(company, id);
  }

  async timeline(company: CompanyContext, id: string, cursor?: string) {
    return this.database.inTenant(company.tenantId, async (client) => {
      await this.row(client, company, id);
      return this.events.list(client, id, { cursor });
    });
  }

  /** POST …/events: a note, or a purchase / visit / form from another system (source api). */
  async addEvent(company: CompanyContext, id: string, body: unknown) {
    const input = objectWithOnly(body, ['type', 'occurredAt', 'channel', 'summary', 'amount', 'source']);
    // M15-01: a refund of a purchase (purchase_refunded) carries its amount like a purchase.
    const allowed: EventType[] = ['note', 'purchase', 'purchase_refunded', 'page_visit', 'form_submitted', /* M16-01 */ 'order_delivered'];
    const problems: FieldProblem[] = [];
    if (!allowed.includes(input.type as EventType) || !(EVENT_TYPES as readonly unknown[]).includes(input.type)) problems.push({ field: 'type', code: 'invalid_choice' });
    const summary = input.summary ?? {};
    if (typeof summary !== 'object' || summary === null || Array.isArray(summary) || JSON.stringify(summary).length > 1500 || Object.values(summary).some((value) => typeof value === 'object' && value !== null)) {
      problems.push({ field: 'summary', code: 'field_invalid' });
    }
    const amount = input.amount as { amount?: unknown; currency?: unknown } | undefined | null;
    const money = input.type === 'purchase' || input.type === 'purchase_refunded';
    if (money && (!amount || typeof amount.amount !== 'string' || !/^\d{1,14}(\.\d{1,4})?$/.test(amount.amount) || typeof amount.currency !== 'string' || !/^[A-Z]{3}$/.test(amount.currency))) {
      problems.push({ field: 'amount', code: 'field_invalid' });
    }
    if (!money && amount) problems.push({ field: 'amount', code: 'field_invalid' });
    if (input.occurredAt !== undefined && (typeof input.occurredAt !== 'string' || Number.isNaN(Date.parse(input.occurredAt)))) problems.push({ field: 'occurredAt', code: 'field_invalid' });
    if (input.channel !== undefined && input.channel !== null && (typeof input.channel !== 'string' || !/^[a-z][a-z_]{0,19}$/.test(input.channel))) problems.push({ field: 'channel', code: 'invalid_choice' });
    if (input.source !== undefined && (typeof input.source !== 'string' || !/^[a-z][a-z0-9_]{0,39}$/.test(input.source))) problems.push({ field: 'source', code: 'invalid_choice' });
    if (problems.length) throw ApiError.invalidFields(problems);
    return this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id);
      const eventId = await this.events.record(client, {
        contactId: id,
        type: input.type as EventType,
        occurredAt: input.occurredAt as string | undefined,
        channel: (input.channel as string | undefined) ?? null,
        summary: summary as Record<string, string>,
        source: (input.source as string | undefined) ?? (input.type === 'note' ? 'manual' : 'api'),
        amount: amount ? { amount: amount.amount as string, currency: amount.currency as string } : null,
        actorId: company.userId,
      });
      await this.audit.record(client, { action: 'create', record: { type: 'contact', id, label: row.display_name }, after: { event: input.type, eventId } });
      return { id: eventId };
    });
  }

  // ------------------------------------------------------------ CRM (optional link)

  /** The company's CRM link is connected (mock or live). */
  private async crmLinked(client: pg.PoolClient): Promise<boolean> {
    const { rows } = await client.query<{ status: string }>(`SELECT status FROM integrations.connections WHERE system = 'crm'`);
    return rows[0]?.status === 'connected';
  }

  /** "Retry" on the contact's CRM tab. */
  async retryCrm(company: CompanyContext, id: string): Promise<Contact> {
    await this.database.inTenant(company.tenantId, async (client) => {
      await this.row(client, company, id);
      if (!(await this.crmLinked(client))) throw new ApiError(409, 'crm_not_connected');
    });
    await this.push(company.tenantId, id);
    return this.get(company, id);
  }

  /** After the save is committed: push to the CRM when linked. Failures are logged, never thrown. */
  private pushLater(tenantId: string, contactId: string): void {
    const running: Promise<void> = this.push(tenantId, contactId).finally(() => this.pending.delete(running));
    this.pending.add(running);
  }

  private async push(tenantId: string, contactId: string): Promise<void> {
    try {
      const row = await this.database.inTenant(tenantId, async (client) => {
        if (!(await this.crmLinked(client))) return null;
        return (await client.query<ContactRow>(`${SELECT} WHERE c.id = $1`, [contactId])).rows[0] ?? null;
      });
      if (!row) return;
      let outcome: { ok: true; crmId: string } | { ok: false };
      try {
        const link = await this.integrations.crm(tenantId);
        const saved = await link.upsertContact({
          marketingContactId: row.id,
          firstName: row.first_name ?? row.display_name,
          lastName: row.last_name ?? '',
          email: row.email,
          phone: row.phone,
          companyId: null,
          country: row.country ?? '',
        });
        outcome = { ok: true, crmId: saved.id };
      } catch (error) {
        // No personal data in the log: the contact id and the error's code only.
        this.logger.warn(`CRM push failed for contact ${contactId}: ${(error as Error).name}`);
        outcome = { ok: false };
      }
      await this.database.inTenant(tenantId, async (client) => {
        if (outcome.ok) {
          await client.query(`UPDATE contacts.contacts SET crm_status = 'synced', crm_id = $2, crm_synced_at = now() WHERE id = $1`, [contactId, outcome.crmId]);
          await this.events.record(client, { contactId, type: 'crm_synced', source: 'crm', summary: { direction: 'push' } });
        } else {
          await client.query(`UPDATE contacts.contacts SET crm_status = 'failed' WHERE id = $1`, [contactId]);
        }
      });
    } catch (error) {
      this.logger.error(`CRM push bookkeeping failed for contact ${contactId}: ${(error as Error).name}`);
    }
  }

  /**
   * "Sync now" pulled these CRM contacts: each is matched by email, then phone; a match gets the
   * CRM id and its empty fields filled; a new one is created (source crm, the first brand). No
   * consent is taken from the CRM (it sends none).
   */
  async pullFromCrm(tenantId: string, items: CrmContact[]): Promise<{ skippedErased: number }> {
    let skippedErased = 0;
    if (!items.length) return { skippedErased };
    await this.database.inTenant(tenantId, async (client) => {
      const country = await this.companyCountry(client);
      const brand = (await client.query<{ id: string }>(`SELECT id FROM tenant.brands WHERE status = 'active' ORDER BY created_at LIMIT 1`)).rows[0]?.id;
      for (const item of items) {
        const email = item.email ? normaliseEmail(item.email) : null;
        const phone = item.phone ? toE164(item.phone, item.country || country) : null;
        if (!email && !phone) continue;
        const { rows } = await client.query<{ id: string }>(
          // QA-17: id compared as a uuid (an index can serve each part); unknowns sort last, not first.
          `SELECT id FROM contacts.contacts WHERE status = 'active' AND (id = $3::uuid OR email = $1 OR phone = $2)
            ORDER BY coalesce(id = $3::uuid, false) DESC, coalesce(email = $1, false) DESC LIMIT 1`,
          [email, phone, item.marketingContactId && isUuid(item.marketingContactId) ? item.marketingContactId : null],
        );
        if (rows[0]) {
          await client.query(
            `UPDATE contacts.contacts SET crm_id = $2, crm_status = 'synced', crm_synced_at = now(),
               first_name = coalesce(first_name, $3), last_name = coalesce(last_name, $4)
             WHERE id = $1`,
            [rows[0].id, item.id, item.firstName || null, item.lastName || null],
          );
          await this.events.record(client, { contactId: rows[0].id, type: 'crm_synced', source: 'crm', summary: { direction: 'pull' } });
          continue;
        }
        if (!brand) continue;
        // MF-3 (WD-24): an erased person is never brought back by a CRM pull.
        const erased = await erasedValues(client, [...(email ? [{ kind: 'email' as const, value: email }] : []), ...(phone ? [{ kind: 'phone' as const, value: phone }] : [])]);
        if (erased.size) {
          skippedErased += 1;
          continue;
        }
        const displayName = [item.firstName, item.lastName].filter(Boolean).join(' ') || email || phone!;
        const created = await client.query<{ id: string }>(
          `INSERT INTO contacts.contacts (first_name, last_name, display_name, email, phone, country, source, brand_ids, crm_id, crm_status, crm_synced_at, language)
           VALUES ($1, $2, $3, $4, $5, $6, 'crm', ARRAY[$7]::uuid[], $8, 'synced', now(), 'en') RETURNING id`,
          [item.firstName || null, item.lastName || null, displayName, email, phone, /^[A-Z]{2}$/.test(item.country) ? item.country : country, brand, item.id],
        );
        const id = created.rows[0]!.id;
        await this.events.record(client, { contactId: id, type: 'crm_synced', source: 'crm', summary: { direction: 'pull' } });
        await this.audit.record(client, {
          action: 'create',
          record: { type: 'contact', id, label: displayName },
          after: { displayName, email: email && maskEmail(email), phone: maskPhone(phone), source: 'crm' },
        });
      }
    });
    return { skippedErased };
  }
}

/** A race past refuseDuplicate ends at the unique index: the same 409. */
function duplicateFromIndex(error: unknown): never {
  const code = (error as { code?: string; constraint?: string }).code;
  const constraint = (error as { constraint?: string }).constraint ?? '';
  if (code === '23505' && constraint.startsWith('contacts_')) {
    throw new ApiError(409, 'contact_duplicate', [{ field: constraint.includes('email') ? 'email' : 'phone', code: 'contact_duplicate' }]);
  }
  throw error;
}

export const CONSENT_FILTER_VALUES = [...CONSENT_STATES, 'none'] as const;
export { PURPOSES };
