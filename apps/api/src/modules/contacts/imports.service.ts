import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { type ErrorCode, type Language, messageIn } from '../../errors/messages.js';
import { AuditService } from '../audit/audit.service.js';
import type { CompanyContext } from '../identity/session-context.js';
import {
  checkContact,
  type ContactLanguage,
  type ContactValues,
  type CustomFieldDefinition,
  isUuid,
  objectWithOnly,
  PURPOSES,
  type Purpose,
} from './contact-input.js';
import { formatOf, MAX_FILE_MB, readSheet } from './spreadsheet.js';
import { erasedValues } from './tombstones.js';

/** What a column can be mapped to. */
export const IMPORT_TARGETS = [
  'firstName',
  'lastName',
  'displayName',
  'email',
  'phone',
  'whatsapp',
  'language',
  'city',
  'country',
  'companyName',
  'tags',
  'brand',
  ...PURPOSES.map((purpose) => `consent.${purpose}` as const),
] as const;

/** Headings recognised automatically, in English, Arabic and Hindi (compared lower-case, spaces folded). */
const HEADING_ALIASES: Record<string, string[]> = {
  firstName: ['first name', 'firstname', 'given name', 'forename', 'الاسم الأول', 'الاسم الاول', 'पहला नाम'],
  lastName: ['last name', 'lastname', 'surname', 'family name', 'اسم العائلة', 'الكنية', 'उपनाम', 'अंतिम नाम'],
  displayName: ['name', 'full name', 'contact name', 'الاسم', 'الاسم الكامل', 'नाम', 'पूरा नाम'],
  email: ['email', 'e mail', 'email address', 'mail', 'البريد الإلكتروني', 'البريد الالكتروني', 'البريد', 'ईमेल', 'ई मेल', 'ईमेल पता'],
  phone: ['phone', 'mobile', 'phone number', 'mobile number', 'tel', 'telephone', 'contact number', 'الهاتف', 'الجوال', 'رقم الهاتف', 'رقم الجوال', 'फ़ोन', 'फोन', 'मोबाइल', 'मोबाइल नंबर', 'फ़ोन नंबर', 'फोन नंबर'],
  whatsapp: ['whatsapp', 'whatsapp number', 'واتساب', 'رقم واتساب', 'व्हाट्सऐप', 'व्हाट्सएप', 'व्हाट्सऐप नंबर'],
  language: ['language', 'lang', 'preferred language', 'اللغة', 'भाषा'],
  city: ['city', 'town', 'المدينة', 'शहर'],
  country: ['country', 'country code', 'الدولة', 'البلد', 'देश'],
  companyName: ['company', 'company name', 'organisation', 'organization', 'الشركة', 'اسم الشركة', 'कंपनी', 'कंपनी का नाम'],
  tags: ['tags', 'tag', 'labels', 'الوسوم', 'الوسم', 'टैग'],
  brand: ['brand', 'العلامة التجارية', 'العلامة', 'ब्रांड'],
  'consent.email': ['email consent', 'consent email', 'email opt in', 'موافقة البريد', 'موافقة البريد الإلكتروني', 'ईमेल सहमति'],
  'consent.whatsapp': ['whatsapp consent', 'consent whatsapp', 'whatsapp opt in', 'موافقة واتساب', 'व्हाट्सऐप सहमति', 'व्हाट्सएप सहमति'],
  'consent.sms': ['sms consent', 'consent sms', 'sms opt in', 'موافقة الرسائل', 'موافقة الرسائل النصية', 'एसएमएस सहमति'],
  'consent.calls': ['calls consent', 'call consent', 'موافقة المكالمات', 'कॉल सहमति'],
  'consent.profiling': ['profiling consent', 'موافقة التحليل', 'प्रोफ़ाइलिंग सहमति'],
};

const YES = new Set(['yes', 'y', 'true', '1', 'given', 'opt in', 'opted in', 'نعم', 'موافق', 'हाँ', 'हां', 'सहमत']);
const NO = new Set(['no', 'n', 'false', '0', 'withdrawn', 'opt out', 'opted out', 'لا', 'غير موافق', 'नहीं', 'असहमत']);
const LANGUAGE_WORDS: Record<string, ContactLanguage> = {
  en: 'en', english: 'en', 'الإنجليزية': 'en', 'अंग्रेज़ी': 'en', 'अंग्रेजी': 'en',
  ar: 'ar', arabic: 'ar', 'العربية': 'ar', 'अरबी': 'ar',
  hi: 'hi', hindi: 'hi', 'الهندية': 'hi', 'हिंदी': 'hi', 'हिन्दी': 'hi',
};
const COUNTRY_WORDS: Record<string, string> = {
  india: 'IN', 'भारत': 'IN', 'الهند': 'IN',
  uae: 'AE', 'u.a.e.': 'AE', 'united arab emirates': 'AE', 'الإمارات': 'AE', 'الامارات': 'AE', 'संयुक्त अरब अमीरात': 'AE',
};

export const fold = (text: string) => text.normalize('NFC').toLowerCase().replace(/[_\-.]+/g, ' ').replace(/\s+/g, ' ').trim();

/** The automatic mapping: each heading to the field its name says (EN/AR/HI), else "ignore". */
export function suggestMapping(headings: string[], customFields: { key: string; labels: { en: string; ar: string | null; hi: string | null } }[] = []): Record<string, string> {
  const used = new Set<string>();
  const mapping: Record<string, string> = {};
  for (const heading of headings) {
    const name = fold(heading);
    let target = Object.entries(HEADING_ALIASES).find(([, aliases]) => aliases.some((alias) => fold(alias) === name))?.[0];
    if (!target) {
      const field = customFields.find((item) => [item.key, item.labels.en, item.labels.ar, item.labels.hi].some((label) => label && fold(label) === name));
      if (field) target = `custom.${field.key}`;
    }
    if (target && !used.has(target)) {
      used.add(target);
      mapping[heading] = target;
    } else mapping[heading] = 'ignore';
  }
  return mapping;
}

/** The consent step: per purpose none / the whole file / a column; the list's origin; the proof. */
export type ImportConsent = {
  origin: 'own' | 'bought';
  purposes: Record<Purpose, 'none' | 'file' | 'column'>;
  proof: { source: string; collectedOn: string; noticeVersionId: string | null; reference: string | null } | null;
};
export type ImportSettings = { mapping: Record<string, string>; consent: ImportConsent; duplicatePolicy: 'skip' | 'update'; brandId: string | null };

export type RowError = { row: number; column: string | null; code: string; message: string };
export type PlannedRow = {
  row: number;
  action: 'create' | 'update' | 'skip' | 'erased';
  contactId: string | null;
  values: ContactValues;
  /** The fields this row changes on an existing contact (update). */
  changed: string[];
  consents: { purpose: Purpose; status: 'given' | 'withdrawn' }[];
};
export type ImportCounts = { create: number; update: number; skip: number; erased: number; marketable: number; notMarketable: number; consentRecords: number };

export type ImportSummary = {
  id: string;
  fileName: string;
  format: 'csv' | 'xlsx';
  status: 'draft' | 'completed' | 'discarded';
  rowCount: number;
  headings: string[];
  mapping: Record<string, string>;
  consent: Partial<ImportConsent>;
  duplicatePolicy: 'skip' | 'update';
  brandId: string | null;
  counts: Partial<ImportCounts>;
  createdBy: string;
  createdAt: string;
  completedAt: string | null;
};

type DraftRow = { row: number; cells: string[] };
type ImportRow = {
  id: string;
  file_name: string;
  format: 'csv' | 'xlsx';
  status: ImportSummary['status'];
  row_count: number;
  headings: string[];
  rows: DraftRow[] | null;
  mapping: Record<string, string>;
  consent: Partial<ImportConsent>;
  duplicate_policy: 'skip' | 'update';
  brand_id: string | null;
  counts: Partial<ImportCounts>;
  created_by_name: string;
  created_at: Date;
  completed_at: Date | null;
};

const summaryOf = (row: ImportRow): ImportSummary => ({
  id: row.id,
  fileName: row.file_name,
  format: row.format,
  status: row.status,
  rowCount: row.row_count,
  headings: row.headings,
  mapping: row.mapping,
  consent: row.consent,
  duplicatePolicy: row.duplicate_policy,
  brandId: row.brand_id,
  counts: row.counts,
  createdBy: row.created_by_name,
  createdAt: row.created_at.toISOString(),
  completedAt: row.completed_at?.toISOString() ?? null,
});

const ROW_ERROR_CODES = new Set<string>([
  'invalid_email',
  'phone_invalid',
  'field_required',
  'field_invalid',
  'field_too_long',
  'invalid_choice',
  'import_no_identifier',
  'import_consent_value',
  'import_duplicate_in_file',
  'import_brand_unknown',
]);
const MAX_ERRORS_SHOWN = 5000;
const BATCH = 500;

/**
 * M01-02: contact import from CSV or Excel. Upload (parsed rows kept on the draft, never the file)
 * → mapping → consent basis and proof → preview → commit in ONE transaction: every row passes or
 * nothing is saved. Consent records are added only with a declared basis and proof; a bought or
 * scraped list can never carry marketing consent (CHANGE-001, WD-22).
 */
@Injectable()
export class ImportsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Imports');
  private timer: NodeJS.Timeout | null = null;

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  onModuleInit(): void {
    // Hourly (and once shortly after start): drafts older than 7 days are discarded and their rows
    // (personal data) cleared (M01 system test CAN-WAIT 5). Not in tests: they call purgeOldDrafts.
    if (process.env.NODE_ENV !== 'test' && !process.env.VITEST) {
      const run = () => void this.purgeOldDrafts().catch((error: Error) => this.logger.warn(`Draft clean-up failed: ${error.message.split('\n')[0]}`));
      setTimeout(run, 15_000).unref();
      this.timer = setInterval(run, 60 * 60_000);
      this.timer.unref();
    }
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** Discards every company's drafts older than 7 days (only a count comes back). */
  async purgeOldDrafts(): Promise<number> {
    const { rows } = await this.database.pool.query<{ n: number }>('SELECT contacts.purge_old_import_drafts() AS n');
    return rows[0]!.n;
  }

  /** { fileName, content: base64 } → a draft with headings, a few rows and the suggested mapping. */
  async upload(company: CompanyContext, body: unknown): Promise<ImportSummary & { sampleRows: string[][]; suggested: Record<string, string> }> {
    const input = objectWithOnly(body, ['fileName', 'content']);
    const fileName = typeof input.fileName === 'string' ? input.fileName.trim().split(/[\\/]/).pop()!.slice(0, 255) : '';
    if (!fileName) throw ApiError.invalidFields([{ field: 'fileName', code: 'field_required' }]);
    if (typeof input.content !== 'string' || !input.content) throw ApiError.invalidFields([{ field: 'content', code: 'field_required' }]);
    if (input.content.length > Math.ceil((MAX_FILE_MB * 1024 * 1024 * 4) / 3) + 4) throw new ApiError(400, 'import_file_too_large');
    const data = Buffer.from(input.content, 'base64');
    if (data.length > MAX_FILE_MB * 1024 * 1024) throw new ApiError(400, 'import_file_too_large');
    if (!data.length) throw new ApiError(400, 'import_no_header');
    const format = formatOf(data, fileName);
    const sheet = await readSheet(data, format);
    return this.database.inTenant(company.tenantId, async (client) => {
      const fields = await client.query(`SELECT key, label_en, label_ar, label_hi FROM contacts.custom_fields WHERE status = 'active'`);
      const suggested = suggestMapping(
        sheet.headings,
        fields.rows.map((row) => ({ key: row.key, labels: { en: row.label_en, ar: row.label_ar, hi: row.label_hi } })),
      );
      const { rows } = await client.query<ImportRow>(
        `INSERT INTO contacts.imports (file_name, format, headings, row_count, rows, mapping, created_by, created_by_name)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
        [fileName, format, sheet.headings, sheet.rows.length, JSON.stringify(sheet.rows), JSON.stringify(suggested), company.userId, company.userName.slice(0, 200)],
      );
      const created = rows[0]!;
      return { ...summaryOf(created), sampleRows: sheet.rows.slice(0, 5).map((row) => sheet.headings.map((_, index) => row.cells[index] ?? '')), suggested };
    });
  }

  async list(company: CompanyContext): Promise<{ items: ImportSummary[] }> {
    return this.database.inTenant(company.tenantId, async (client) => {
      const { rows } = await client.query<ImportRow>(
        `SELECT id, file_name, format, status, row_count, headings, NULL AS rows, mapping, consent, duplicate_policy, brand_id, counts,
                created_by_name, created_at, completed_at
           FROM contacts.imports WHERE ${this.mine(company)} AND status = 'completed' ORDER BY created_at DESC LIMIT 100`,
        company.brandIds === null ? [] : [company.userId],
      );
      return { items: rows.map(summaryOf) };
    });
  }

  /** Agency members see only their own imports. */
  private mine(company: CompanyContext): string {
    return company.brandIds === null ? 'TRUE' : 'created_by = $1';
  }

  private async draft(client: pg.PoolClient, company: CompanyContext, id: string, lock = false): Promise<ImportRow> {
    if (!isUuid(id)) throw ApiError.notFound();
    const params: unknown[] = [id];
    if (company.brandIds !== null) params.push(company.userId);
    const { rows } = await client.query<ImportRow>(
      `SELECT * FROM contacts.imports WHERE id = $1 ${company.brandIds !== null ? 'AND created_by = $2' : ''}${lock ? ' FOR UPDATE' : ''}`,
      params,
    );
    if (!rows[0]) throw ApiError.notFound();
    return rows[0];
  }

  async get(company: CompanyContext, id: string): Promise<ImportSummary> {
    return this.database.inTenant(company.tenantId, async (client) => summaryOf(await this.draft(client, company, id)));
  }

  async discard(company: CompanyContext, id: string): Promise<ImportSummary> {
    return this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.draft(client, company, id, true);
      if (row.status !== 'draft') throw new ApiError(409, 'import_not_draft');
      const { rows } = await client.query<ImportRow>(`UPDATE contacts.imports SET status = 'discarded', rows = NULL, updated_at = now() WHERE id = $1 RETURNING *`, [id]);
      return summaryOf(rows[0]!);
    });
  }

  /** Checks every row against the settings: the errors, a preview of the first rows, and the counts. */
  async preview(company: CompanyContext, id: string, body: unknown, language: Language) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.draft(client, company, id, true);
      if (row.status !== 'draft') throw new ApiError(409, 'import_not_draft');
      const settings = await this.checkSettings(client, company, row, body);
      await client.query(
        `UPDATE contacts.imports SET mapping = $2, consent = $3, duplicate_policy = $4, brand_id = $5, updated_at = now() WHERE id = $1`,
        [id, JSON.stringify(settings.mapping), JSON.stringify(settings.consent), settings.duplicatePolicy, settings.brandId],
      );
      const plan = await this.plan(client, company, row, settings, language);
      return {
        errors: plan.errors.slice(0, MAX_ERRORS_SHOWN),
        errorCount: plan.errors.length,
        counts: plan.counts,
        preview: plan.rows.slice(0, 10).map((item) => ({
          row: item.row,
          action: item.action,
          displayName: item.action === 'erased' ? null : item.values.displayName,
          email: item.action === 'erased' ? null : item.values.email,
          phone: item.action === 'erased' ? null : item.values.phone,
          whatsapp: item.action === 'erased' ? null : item.values.whatsapp,
          city: item.action === 'erased' ? null : item.values.city,
          country: item.values.country,
          language: item.values.language,
          tags: item.values.tags,
          brandIds: item.values.brandIds,
          consents: item.consents,
        })),
      };
    });
  }

  /** Saves every row in one transaction, or nothing (400 import_has_errors) when any row fails. */
  async commit(company: CompanyContext, id: string, body: unknown, language: Language) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.draft(client, company, id, true);
      if (row.status !== 'draft') throw new ApiError(409, 'import_not_draft');
      const settings = await this.checkSettings(client, company, row, body);
      const plan = await this.plan(client, company, row, settings, language);
      if (plan.errors.length) throw new ApiError(400, 'import_has_errors', [], {}, { errorCount: plan.errors.length });
      const proof = settings.consent.proof;
      const proofText = proof
        ? [`Import "${row.file_name}" (${row.id})`, proof.source, `collected ${proof.collectedOn}`, proof.reference ? `ref ${proof.reference}` : ''].filter(Boolean).join('; ').slice(0, 1000)
        : null;
      // The start of the collection day in the company's time zone, never later than now (MF-2):
      // an imported "given" can never be dated after a withdrawal the person makes today.
      const occurredAt = proof
        ? (
            await client.query<{ at: Date }>(
              `SELECT LEAST(($1::date)::timestamp AT TIME ZONE c.time_zone, now()) AS at FROM tenant.companies c WHERE c.id = current_setting('app.tenant_id')::uuid`,
              [proof.collectedOn],
            )
          ).rows[0]!.at.toISOString()
        : null;
      const creates = plan.rows.filter((item) => item.action === 'create').map((item) => ({ ...item, contactId: randomUUID() }));
      for (let start = 0; start < creates.length; start += BATCH) {
        const batch = creates.slice(start, start + BATCH);
        await client.query(
          `INSERT INTO contacts.contacts (id, first_name, last_name, display_name, email, phone, whatsapp, language, city, country,
             company_name, source, tags, brand_ids, custom, import_id, created_by, updated_by)
           SELECT x.id, x.first_name, x.last_name, x.display_name, x.email, x.phone, x.whatsapp, x.language, x.city, x.country,
                  x.company_name, 'import', x.tags, x.brand_ids, x.custom, $2, $3, $3
             FROM jsonb_to_recordset($1::jsonb) AS x(id uuid, first_name text, last_name text, display_name text, email text, phone text,
                  whatsapp text, language text, city text, country text, company_name text, tags text[], brand_ids uuid[], custom jsonb)`,
          [
            JSON.stringify(
              batch.map(({ contactId, values }) => ({
                id: contactId,
                first_name: values.firstName,
                last_name: values.lastName,
                display_name: values.displayName,
                email: values.email,
                phone: values.phone,
                whatsapp: values.whatsapp,
                language: values.language,
                city: values.city,
                country: values.country,
                company_name: values.companyName,
                tags: values.tags,
                brand_ids: values.brandIds,
                custom: values.custom,
              })),
            ),
            row.id,
            company.userId,
          ],
        );
      }
      const updates = plan.rows.filter((item) => item.action === 'update');
      // QA-17: duplicates are updated in batches, like the creates (was one statement per row).
      for (let start = 0; start < updates.length; start += BATCH) {
        const batch = updates.slice(start, start + BATCH);
        await client.query(
          `UPDATE contacts.contacts c SET first_name = x.first_name, last_name = x.last_name, display_name = x.display_name, email = x.email, phone = x.phone,
             whatsapp = x.whatsapp, language = x.language, city = x.city, country = x.country, company_name = x.company_name, tags = x.tags,
             brand_ids = x.brand_ids, custom = x.custom, import_id = $2, updated_by = $3, updated_at = now()
             FROM jsonb_to_recordset($1::jsonb) AS x(id uuid, first_name text, last_name text, display_name text, email text, phone text,
                  whatsapp text, language text, city text, country text, company_name text, tags text[], brand_ids uuid[], custom jsonb)
            WHERE c.id = x.id`,
          [
            JSON.stringify(
              batch.map(({ contactId, values: v }) => ({
                id: contactId,
                first_name: v.firstName,
                last_name: v.lastName,
                display_name: v.displayName,
                email: v.email,
                phone: v.phone,
                whatsapp: v.whatsapp,
                language: v.language,
                city: v.city,
                country: v.country,
                company_name: v.companyName,
                tags: v.tags,
                brand_ids: v.brandIds,
                custom: v.custom,
              })),
            ),
            row.id,
            company.userId,
          ],
        );
      }
      // The timeline: an "imported" event per contact, and a consent event per consent record.
      const touched = [...creates, ...updates];
      const events: Record<string, unknown>[] = touched.map((item) => ({
        contact_id: item.contactId,
        type: 'imported',
        channel: null,
        summary: { file: row.file_name.slice(0, 200), import: row.id, action: item.action },
        source: 'import',
      }));
      const consents = touched.flatMap((item) =>
        item.consents.map((consent) => ({ contact_id: item.contactId, purpose: consent.purpose, status: consent.status })),
      );
      for (const consent of consents) {
        events.push({ contact_id: consent.contact_id, type: 'consent_changed', channel: consent.purpose, summary: { purpose: consent.purpose, status: consent.status, source: 'import' }, source: 'import' });
      }
      for (let start = 0; start < consents.length; start += BATCH) {
        await client.query(
          `INSERT INTO contacts.consent_records (contact_id, purpose, status, source, occurred_at, notice_version_id, proof, recorded_by, recorded_by_name)
           SELECT x.contact_id, x.purpose, x.status, 'import', $2::timestamptz, $3, $4, $5, $6
             FROM jsonb_to_recordset($1::jsonb) AS x(contact_id uuid, purpose text, status text)`,
          [JSON.stringify(consents.slice(start, start + BATCH)), occurredAt, proof?.noticeVersionId ?? null, proofText, company.userId, company.userName.slice(0, 200)],
        );
      }
      for (let start = 0; start < events.length; start += BATCH) {
        await client.query(
          `INSERT INTO contacts.events (contact_id, type, channel, summary, source, actor_id)
           SELECT x.contact_id, x.type, x.channel, x.summary, x.source, $2 FROM jsonb_to_recordset($1::jsonb) AS x(contact_id uuid, type text, channel text, summary jsonb, source text)`,
          [JSON.stringify(events.slice(start, start + BATCH)), company.userId],
        );
      }
      const counts: ImportCounts = { ...plan.counts, consentRecords: consents.length };
      const { rows: done } = await client.query<ImportRow>(
        `UPDATE contacts.imports SET status = 'completed', rows = NULL, mapping = $2, consent = $3, duplicate_policy = $4, brand_id = $5,
           counts = $6, completed_at = now(), updated_at = now() WHERE id = $1 RETURNING *`,
        [row.id, JSON.stringify(settings.mapping), JSON.stringify(settings.consent), settings.duplicatePolicy, settings.brandId, JSON.stringify(counts)],
      );
      // The audit log keeps the file name, who, the counts and the consent basis: never a person's data.
      await this.audit.record(client, {
        action: 'import',
        record: { type: 'contact_import', id: row.id, label: row.file_name },
        after: {
          fileName: row.file_name,
          rows: row.row_count,
          ...counts,
          duplicatePolicy: settings.duplicatePolicy,
          origin: settings.consent.origin,
          consentBasis: settings.consent.purposes,
          proofSource: proof?.source ?? null,
          collectedOn: proof?.collectedOn ?? null,
          noticeVersionId: proof?.noticeVersionId ?? null,
          mappedFields: [...new Set(Object.values(settings.mapping).filter((target) => target !== 'ignore'))].sort(),
        },
      });
      return summaryOf(done[0]!);
    }).catch((error: unknown) => {
      // Someone saved a contact with the same email or phone while this import ran: nothing was saved.
      if ((error as { code?: string }).code === '23505') throw new ApiError(409, 'contact_duplicate');
      throw error;
    });
  }

  // ------------------------------------------------------------ checking

  private async checkSettings(client: pg.PoolClient, company: CompanyContext, row: ImportRow, body: unknown): Promise<ImportSettings> {
    const input = objectWithOnly(body, ['mapping', 'consent', 'duplicatePolicy', 'brandId']);
    const problems: FieldProblem[] = [];
    const customKeys = new Set(
      (await client.query<{ key: string }>(`SELECT key FROM contacts.custom_fields WHERE status = 'active'`)).rows.map((field) => field.key),
    );
    const mapping: Record<string, string> = {};
    const rawMapping = (input.mapping ?? row.mapping) as Record<string, unknown>;
    if (typeof rawMapping !== 'object' || rawMapping === null) problems.push({ field: 'mapping', code: 'field_invalid' });
    else {
      const used = new Set<string>();
      for (const heading of row.headings) {
        const target = rawMapping[heading] ?? 'ignore';
        const ok =
          typeof target === 'string' &&
          (target === 'ignore' || (IMPORT_TARGETS as readonly string[]).includes(target) || (target.startsWith('custom.') && customKeys.has(target.slice(7))));
        if (!ok || (target !== 'ignore' && used.has(target as string))) problems.push({ field: `mapping.${heading}`, code: 'invalid_choice' });
        else {
          mapping[heading] = target as string;
          used.add(target as string);
        }
      }
      if (!problems.length && !['email', 'phone', 'whatsapp'].some((target) => used.has(target))) throw new ApiError(400, 'import_no_identifier');
    }
    const duplicatePolicy = input.duplicatePolicy ?? 'skip';
    if (duplicatePolicy !== 'skip' && duplicatePolicy !== 'update') problems.push({ field: 'duplicatePolicy', code: 'invalid_choice' });
    let brandId: string | null = null;
    if (input.brandId !== undefined && input.brandId !== null) {
      if (!isUuid(input.brandId) || !(await this.allowedBrands(client, company)).some((brand) => brand.id === input.brandId)) problems.push({ field: 'brandId', code: 'invalid_choice' });
      else brandId = input.brandId;
    }
    // Consent.
    const consentInput = (input.consent ?? {}) as Record<string, unknown>;
    const origin = consentInput.origin ?? 'own';
    if (origin !== 'own' && origin !== 'bought') problems.push({ field: 'consent.origin', code: 'invalid_choice' });
    const purposesInput = (typeof consentInput.purposes === 'object' && consentInput.purposes) || {};
    const purposes = {} as ImportConsent['purposes'];
    for (const purpose of PURPOSES) {
      const basis = (purposesInput as Record<string, unknown>)[purpose] ?? 'none';
      if (basis !== 'none' && basis !== 'file' && basis !== 'column') problems.push({ field: `consent.purposes.${purpose}`, code: 'invalid_choice' });
      else purposes[purpose] = basis;
      if (basis === 'column' && !Object.values(mapping).includes(`consent.${purpose}`)) problems.push({ field: `consent.purposes.${purpose}`, code: 'field_required' });
    }
    if (problems.length) throw ApiError.invalidFields(problems);
    const declares = Object.values(purposes).some((basis) => basis !== 'none');
    // CHANGE-001: a bought or scraped list may not be messaged for marketing.
    if (origin === 'bought' && declares) throw new ApiError(400, 'import_bought_list');
    let proof: ImportConsent['proof'] = null;
    if (declares) {
      const raw = (typeof consentInput.proof === 'object' && consentInput.proof) || {};
      const p = raw as Record<string, unknown>;
      const source = typeof p.source === 'string' ? p.source.trim() : '';
      const collectedOn = typeof p.collectedOn === 'string' ? p.collectedOn : '';
      // "Today" is today in the company's time zone, by the database clock: India and the UAE are
      // ahead of UTC, so comparing with UTC midnight refused today's date after local midnight.
      let validDay = /^\d{4}-\d{2}-\d{2}$/.test(collectedOn) && !Number.isNaN(Date.parse(`${collectedOn}T00:00:00Z`));
      if (validDay) {
        const { rows } = await client.query<{ ok: boolean }>(
          `SELECT $1::date <= (now() AT TIME ZONE c.time_zone)::date AS ok FROM tenant.companies c WHERE c.id = current_setting('app.tenant_id')::uuid`,
          [collectedOn],
        );
        validDay = rows[0]?.ok === true;
      }
      if (!source || source.length > 500 || !validDay) throw new ApiError(400, 'import_proof_required', [...(!source || source.length > 500 ? [{ field: 'consent.proof.source', code: 'field_required' as const }] : []), ...(!validDay ? [{ field: 'consent.proof.collectedOn', code: 'field_invalid' as const }] : [])]);
      let noticeVersionId: string | null = null;
      if (p.noticeVersionId !== undefined && p.noticeVersionId !== null && p.noticeVersionId !== '') {
        const found = isUuid(p.noticeVersionId) && (await client.query(`SELECT 1 FROM notices.versions WHERE id = $1 AND status = 'published'`, [p.noticeVersionId])).rowCount;
        if (!found) throw ApiError.invalidFields([{ field: 'consent.proof.noticeVersionId', code: 'invalid_choice' }]);
        noticeVersionId = p.noticeVersionId as string;
      }
      const reference = typeof p.reference === 'string' && p.reference.trim() ? p.reference.trim().slice(0, 200) : null;
      proof = { source, collectedOn, noticeVersionId, reference };
    }
    return { mapping, consent: { origin: origin as 'own' | 'bought', purposes, proof }, duplicatePolicy: duplicatePolicy as 'skip' | 'update', brandId };
  }

  private async allowedBrands(client: pg.PoolClient, company: CompanyContext): Promise<{ id: string; name: string }[]> {
    const { rows } = await client.query<{ id: string; name: string }>(`SELECT id, name FROM tenant.brands WHERE status = 'active' ORDER BY created_at, name`);
    return company.brandIds === null ? rows : rows.filter((brand) => company.brandIds!.includes(brand.id));
  }

  /** Every row as it would be saved, with every problem (row, column, code, message in `language`). */
  async plan(client: pg.PoolClient, company: CompanyContext, row: ImportRow, settings: ImportSettings, language: Language) {
    const draftRows = row.rows ?? [];
    const { rows: companyRows } = await client.query<{ country: string }>(`SELECT country FROM tenant.companies WHERE id = current_setting('app.tenant_id')::uuid`);
    const companyCountry = companyRows[0]!.country;
    const definitions = (await client.query<CustomFieldDefinition>('SELECT key, type, options, required, status FROM contacts.custom_fields')).rows;
    const brands = await this.allowedBrands(client, company);
    const defaultBrand = settings.brandId ?? brands[0]?.id ?? null;
    const columnOf = new Map<string, number>(row.headings.map((heading, index) => [heading, index]));
    const headingFor = new Map<string, string>(Object.entries(settings.mapping).filter(([, target]) => target !== 'ignore').map(([heading, target]) => [target, heading]));
    const errors: RowError[] = [];
    const error = (rowNumber: number, target: string | null, code: string) => {
      const known = ROW_ERROR_CODES.has(code) ? (code as ErrorCode) : 'field_invalid';
      errors.push({ row: rowNumber, column: target ? (headingFor.get(target) ?? target) : null, code: known, message: messageIn(known, language) });
    };

    // Existing contacts (for duplicates): email, phone and WhatsApp of every active contact.
    const { rows: existing } = await client.query<{ id: string; email: string | null; phone: string | null; whatsapp: string | null; brand_ids: string[] }>(
      `SELECT id, email, phone, whatsapp, brand_ids FROM contacts.contacts WHERE status = 'active'`,
    );
    const byKey = new Map<string, (typeof existing)[number]>();
    for (const contact of existing) {
      if (contact.email) byKey.set(`e:${contact.email}`, contact);
      if (contact.phone) byKey.set(`p:${contact.phone}`, contact);
      if (contact.whatsapp && !byKey.has(`p:${contact.whatsapp}`)) byKey.set(`p:${contact.whatsapp}`, contact);
    }

    type Candidate = { row: number; values: ContactValues; consents: PlannedRow['consents']; given: Set<string> };
    const candidates: Candidate[] = [];
    const seen = new Set<string>();
    for (const draft of draftRows) {
      const cell = (target: string): string => {
        const heading = headingFor.get(target);
        return heading === undefined ? '' : (draft.cells[columnOf.get(heading)!] ?? '').trim();
      };
      const before = errors.length;
      const body: Record<string, unknown> = {};
      const given = new Set<string>();
      for (const target of ['firstName', 'lastName', 'displayName', 'email', 'phone', 'whatsapp', 'city', 'companyName'] as const) {
        const value = cell(target);
        if (value) {
          body[target] = value;
          given.add(target);
        }
      }
      const languageText = fold(cell('language'));
      if (languageText) {
        const code = LANGUAGE_WORDS[languageText];
        if (code) {
          body.language = code;
          given.add('language');
        } else error(draft.row, 'language', 'invalid_choice');
      }
      const countryText = cell('country');
      let rowCountry = companyCountry;
      if (countryText) {
        const code = /^[a-z]{2}$/i.test(countryText) ? countryText.toUpperCase() : COUNTRY_WORDS[fold(countryText)];
        if (code) {
          body.country = code;
          rowCountry = code;
          given.add('country');
        } else error(draft.row, 'country', 'invalid_choice');
      }
      const tagsText = cell('tags');
      if (tagsText) {
        body.tags = [...new Set(tagsText.split(/[,;|،]/).map((tag) => tag.trim().toLowerCase()).filter(Boolean))];
        given.add('tags');
      }
      const custom: Record<string, string> = {};
      for (const [heading, target] of Object.entries(settings.mapping)) {
        if (!target.startsWith('custom.')) continue;
        const value = (draft.cells[columnOf.get(heading)!] ?? '').trim();
        if (value) custom[target.slice(7)] = value;
      }
      if (Object.keys(custom).length) {
        body.custom = custom;
        given.add('custom');
      }
      let brandId = defaultBrand;
      const brandText = cell('brand');
      if (brandText) {
        const found = brands.find((brand) => fold(brand.name) === fold(brandText));
        if (found) brandId = found.id;
        else error(draft.row, 'brand', 'import_brand_unknown');
      }
      body.brandIds = brandId ? [brandId] : [];
      if (!body.email && !body.phone && !body.whatsapp) error(draft.row, null, 'import_no_identifier');
      let values: ContactValues | null = null;
      try {
        values = checkContact(body, { companyCountry: rowCountry, definitions });
        values.source = 'import';
      } catch (caught) {
        if (caught instanceof ApiError) {
          for (const problem of caught.fields) {
            const target = problem.field.startsWith('custom.') ? problem.field : problem.field === 'brandIds' ? 'brand' : problem.field;
            error(draft.row, target, problem.code);
          }
        } else throw caught;
      }
      // Consent per purpose: the whole file, or the row's own column.
      const consents: PlannedRow['consents'] = [];
      for (const purpose of PURPOSES) {
        const basis = settings.consent.purposes[purpose];
        if (basis === 'file') consents.push({ purpose, status: 'given' });
        else if (basis === 'column') {
          const value = fold(cell(`consent.${purpose}`));
          if (!value) continue;
          if (YES.has(value)) consents.push({ purpose, status: 'given' });
          else if (NO.has(value)) consents.push({ purpose, status: 'withdrawn' });
          else error(draft.row, `consent.${purpose}`, 'import_consent_value');
        }
      }
      if (values) {
        const keys = [values.email && `e:${values.email}`, values.phone && `p:${values.phone}`].filter(Boolean) as string[];
        if (keys.some((key) => seen.has(key))) error(draft.row, values.email ? 'email' : 'phone', 'import_duplicate_in_file');
        for (const key of keys) seen.add(key);
      }
      if (errors.length === before && values) candidates.push({ row: draft.row, values, consents, given });
    }

    // Erased people (tombstones) are never re-added.
    const erased = await erasedValues(
      client,
      candidates.flatMap((candidate) => [
        ...(candidate.values.email ? [{ kind: 'email' as const, value: candidate.values.email }] : []),
        ...[candidate.values.phone, candidate.values.whatsapp].filter((phone): phone is string => !!phone).map((value) => ({ kind: 'phone' as const, value })),
      ]),
    );
    const matchOf = (v: ContactValues) => (v.email && byKey.get(`e:${v.email}`)) || (v.phone && byKey.get(`p:${v.phone}`)) || (v.whatsapp && byKey.get(`p:${v.whatsapp}`)) || null;
    const current = await this.currentConsents(client, [...new Set(candidates.map((candidate) => matchOf(candidate.values)?.id).filter((id): id is string => !!id))]);
    const rows: PlannedRow[] = [];
    const counts: ImportCounts = { create: 0, update: 0, skip: 0, erased: 0, marketable: 0, notMarketable: 0, consentRecords: 0 };
    for (const candidate of candidates) {
      const v = candidate.values;
      if ((v.email && erased.has(`email:${v.email}`)) || (v.phone && erased.has(`phone:${v.phone}`)) || (v.whatsapp && erased.has(`phone:${v.whatsapp}`))) {
        counts.erased++;
        rows.push({ row: candidate.row, action: 'erased', contactId: null, values: v, changed: [], consents: [] });
        continue;
      }
      const match = matchOf(v);
      if (match) {
        const visible = company.brandIds === null || match.brand_ids.some((id) => company.brandIds!.includes(id));
        if (settings.duplicatePolicy === 'skip' || !visible) {
          counts.skip++;
          rows.push({ row: candidate.row, action: 'skip', contactId: visible ? match.id : null, values: v, changed: [], consents: [] });
          continue;
        }
        // Update: only the fields the file has; tags and brands added; consent never overwritten
        // (a purpose that already has a status keeps it).
        const { rows: found } = await client.query(
          `SELECT first_name, last_name, display_name, email, phone, whatsapp, language, city, country, company_name, source, owner_id, tags, brand_ids, custom
             FROM contacts.contacts WHERE id = $1`,
          [match.id],
        );
        const old = found[0]!;
        const merged: ContactValues = {
          firstName: candidate.given.has('firstName') ? v.firstName : old.first_name,
          lastName: candidate.given.has('lastName') ? v.lastName : old.last_name,
          displayName: candidate.given.has('displayName') || candidate.given.has('firstName') || candidate.given.has('lastName') ? v.displayName : old.display_name,
          email: old.email ?? v.email,
          phone: old.phone ?? v.phone,
          whatsapp: candidate.given.has('whatsapp') ? v.whatsapp : old.whatsapp,
          language: candidate.given.has('language') ? v.language : old.language,
          city: candidate.given.has('city') ? v.city : old.city,
          country: candidate.given.has('country') ? v.country : old.country,
          companyName: candidate.given.has('companyName') ? v.companyName : old.company_name,
          source: old.source,
          ownerId: old.owner_id,
          tags: [...new Set([...old.tags, ...v.tags])],
          brandIds: [...new Set([...old.brand_ids, ...v.brandIds])],
          custom: { ...old.custom, ...v.custom },
        };
        const have = current.get(match.id) ?? new Set<string>();
        const consents = candidate.consents.filter((consent) => !have.has(consent.purpose));
        counts.update++;
        rows.push({ row: candidate.row, action: 'update', contactId: match.id, values: merged, changed: [...candidate.given], consents });
        if (consents.some((consent) => consent.status === 'given') || [...have].length) counts.marketable++;
        else counts.notMarketable++;
        continue;
      }
      counts.create++;
      rows.push({ row: candidate.row, action: 'create', contactId: null, values: v, changed: [], consents: candidate.consents });
      if (candidate.consents.some((consent) => consent.status === 'given')) counts.marketable++;
      else counts.notMarketable++;
    }
    counts.consentRecords = rows.reduce((sum, item) => sum + item.consents.length, 0);
    errors.sort((a, b) => a.row - b.row);
    return { errors, rows, counts };
  }

  /** The purposes that already have a status, per contact. */
  private async currentConsents(client: pg.PoolClient, contactIds: string[]): Promise<Map<string, Set<string>>> {
    const result = new Map<string, Set<string>>();
    if (!contactIds.length) return result;
    const { rows } = await client.query<{ contact_id: string; purpose: string }>(
      'SELECT contact_id, purpose FROM contacts.consent_current WHERE contact_id = ANY($1::uuid[])',
      [contactIds],
    );
    for (const row of rows) {
      if (!result.has(row.contact_id)) result.set(row.contact_id, new Set());
      result.get(row.contact_id)!.add(row.purpose);
    }
    return result;
  }
}
