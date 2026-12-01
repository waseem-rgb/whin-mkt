import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { AuditService } from '../audit/audit.service.js';
import { CountryPacksService } from '../country-packs/country-packs.service.js';
import type { CompanyContext } from '../identity/session-context.js';
import { CONTACT_LANGUAGES, type ContactLanguage, isUuid, objectWithOnly } from './contact-input.js';

export type NoticeVersion = {
  id: string;
  language: ContactLanguage;
  version: number;
  title: string;
  body: string;
  effectiveFrom: string;
  status: 'draft' | 'published';
  publishedAt: string | null;
  /** Published, in force today, and the highest such version of its language. */
  current: boolean;
  createdAt: string;
  updatedAt: string;
};

export type NoticesOverview = {
  items: NoticeVersion[];
  /** From the company's country pack (IN: en, hi; AE: en, ar). */
  requiredLanguages: ContactLanguage[];
  /** Required languages with no current version (publishing warns about them). */
  missingLanguages: ContactLanguage[];
  /** The stable public address per language: forms and pages link it. */
  publicUrls: Record<ContactLanguage, string>;
};

/** The current notice of a language, for forms and pages (M08) and consent records. */
export type CurrentNotice = { id: string; language: ContactLanguage; version: number; effectiveFrom: string; url: string };

export type PublicNotice = {
  companyName: string;
  language: ContactLanguage;
  /** False when the asked language has no current version and another language is shown. */
  requestedLanguageShown: boolean;
  version: number;
  title: string;
  body: string;
  effectiveFrom: string;
  /** Languages that have a current version (for the page's language links). */
  languages: ContactLanguage[];
};

export type OlderConsent = {
  contactId: string;
  displayName: string;
  purpose: string;
  language: ContactLanguage;
  consentedVersion: number;
  currentVersion: number;
  occurredAt: string;
};

type VersionRow = {
  id: string;
  language: ContactLanguage;
  version: number;
  title: string;
  body: string;
  effective_from: string;
  status: 'draft' | 'published';
  published_at: Date | null;
  created_at: Date;
  updated_at: Date;
  is_current: boolean;
};

/** "today" in the company's time zone. */
const TODAY = `(now() AT TIME ZONE (SELECT time_zone FROM tenant.companies WHERE id = current_setting('app.tenant_id')::uuid))::date`;

/** The id of the current version per language (published, effective, highest). */
const CURRENT_IDS = `SELECT DISTINCT ON (language) id, language, version FROM notices.versions
  WHERE status = 'published' AND effective_from <= ${TODAY} ORDER BY language, version DESC`;

const SELECT_VERSIONS = `SELECT v.id, v.language, v.version, v.title, v.body, to_char(v.effective_from, 'YYYY-MM-DD') AS effective_from,
  v.status, v.published_at, v.created_at, v.updated_at, (c.id IS NOT NULL) AS is_current
  FROM notices.versions v LEFT JOIN (${CURRENT_IDS}) c ON c.id = v.id`;

function toVersion(row: VersionRow): NoticeVersion {
  return {
    id: row.id,
    language: row.language,
    version: row.version,
    title: row.title,
    body: row.body,
    effectiveFrom: row.effective_from,
    status: row.status,
    publishedAt: row.published_at?.toISOString() ?? null,
    current: row.is_current,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

/**
 * M01-04: privacy notices per company and language, in numbered versions with an effective date.
 * Drafts may change; publishing makes a version final, and current from its effective date.
 */
@Injectable()
export class NoticesService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(CountryPacksService) private readonly packs: CountryPacksService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** The stable public address of a company's notice in a language (no sign-in). */
  publicUrl(tenantId: string, language: ContactLanguage): string {
    return `${this.config.webOrigin}/privacy/${tenantId}/${language}`;
  }

  private async requiredLanguages(client: pg.PoolClient): Promise<ContactLanguage[]> {
    const { rows } = await client.query<{ country: string }>(`SELECT country FROM tenant.companies WHERE id = current_setting('app.tenant_id')::uuid`);
    try {
      return this.packs.get(rows[0]!.country).languages.filter((language): language is ContactLanguage => (CONTACT_LANGUAGES as readonly string[]).includes(language));
    } catch {
      return ['en'];
    }
  }

  async overview(company: CompanyContext): Promise<NoticesOverview> {
    return this.database.inTenant(company.tenantId, async (client) => {
      const { rows } = await client.query<VersionRow>(`${SELECT_VERSIONS} ORDER BY v.language, v.version DESC`);
      const items = rows.map(toVersion);
      const requiredLanguages = await this.requiredLanguages(client);
      const missingLanguages = requiredLanguages.filter((language) => !items.some((item) => item.language === language && item.current));
      const publicUrls = Object.fromEntries(CONTACT_LANGUAGES.map((language) => [language, this.publicUrl(company.tenantId, language)])) as Record<ContactLanguage, string>;
      return { items, requiredLanguages, missingLanguages, publicUrls };
    });
  }

  /** A new draft: { language, title, body, effectiveFrom }. Its number is the language's next. */
  async createDraft(company: CompanyContext, body: unknown): Promise<NoticeVersion> {
    const input = checkNotice(objectWithOnly(body, ['language', 'title', 'body', 'effectiveFrom']), true);
    return this.database.inTenant(company.tenantId, async (client) => {
      // One writer at a time per company, so two drafts never get the same number.
      await client.query(`SELECT pg_advisory_xact_lock(hashtext('notices:' || current_setting('app.tenant_id')))`);
      const { rows } = await client.query<{ id: string; version: number }>(
        `INSERT INTO notices.versions (language, version, title, body, effective_from, created_by)
         VALUES ($1, (SELECT coalesce(max(version), 0) + 1 FROM notices.versions WHERE language = $1), $2, $3, $4, $5)
         RETURNING id, version`,
        [input.language, input.title, input.body, input.effectiveFrom, company.userId],
      );
      const created = rows[0]!;
      await this.audit.record(client, {
        action: 'create',
        record: { type: 'notice', id: created.id, label: `${input.language} v${created.version}` },
        after: { language: input.language, version: created.version, title: input.title, effectiveFrom: input.effectiveFrom, status: 'draft' },
      });
      return this.one(client, created.id);
    });
  }

  /** Changes a draft (a published version is final: 409 notice_not_draft). */
  async updateDraft(company: CompanyContext, id: string, body: unknown): Promise<NoticeVersion> {
    if (!isUuid(id)) throw ApiError.notFound();
    const input = checkNotice(objectWithOnly(body, ['title', 'body', 'effectiveFrom']), false);
    return this.database.inTenant(company.tenantId, async (client) => {
      const before = await this.one(client, id, true);
      if (before.status !== 'draft') throw new ApiError(409, 'notice_not_draft');
      await client.query(
        `UPDATE notices.versions SET title = coalesce($2, title), body = coalesce($3, body),
           effective_from = coalesce($4::date, effective_from), updated_at = now() WHERE id = $1`,
        [id, input.title ?? null, input.body ?? null, input.effectiveFrom ?? null],
      );
      const after = await this.one(client, id);
      await this.audit.record(client, {
        action: 'update',
        record: { type: 'notice', id, label: `${after.language} v${after.version}` },
        before: { title: before.title, effectiveFrom: before.effectiveFrom, bodyLength: before.body.length },
        after: { title: after.title, effectiveFrom: after.effectiveFrom, bodyLength: after.body.length },
      });
      return after;
    });
  }

  /**
   * Publishes a draft: final from now, current from its effective date. Answers the required
   * languages still without a current version, so the page can warn.
   */
  async publish(company: CompanyContext, id: string): Promise<{ version: NoticeVersion; missingLanguages: ContactLanguage[] }> {
    if (!isUuid(id)) throw ApiError.notFound();
    return this.database.inTenant(company.tenantId, async (client) => {
      const before = await this.one(client, id, true);
      if (before.status !== 'draft') throw new ApiError(409, 'notice_not_draft');
      await client.query(`UPDATE notices.versions SET status = 'published', published_at = now(), published_by = $2, updated_at = now() WHERE id = $1`, [
        id,
        company.userId,
      ]);
      await this.audit.record(client, {
        action: 'publish',
        record: { type: 'notice', id, label: `${before.language} v${before.version}` },
        after: { language: before.language, version: before.version, effectiveFrom: before.effectiveFrom },
      });
      const version = await this.one(client, id);
      const { rows } = await client.query<{ language: ContactLanguage }>(CURRENT_IDS);
      const required = await this.requiredLanguages(client);
      return { version, missingLanguages: required.filter((language) => !rows.some((row) => row.language === language)) };
    });
  }

  private async one(client: pg.PoolClient, id: string, lock = false): Promise<NoticeVersion> {
    if (lock) await client.query('SELECT 1 FROM notices.versions WHERE id = $1 FOR UPDATE', [id]);
    const { rows } = await client.query<VersionRow>(`${SELECT_VERSIONS} WHERE v.id = $1`, [id]);
    if (!rows[0]) throw ApiError.notFound();
    return toVersion(rows[0]);
  }

  /**
   * The helper for forms and pages (M08): the company's current notice in a language, with its
   * stable public address; null when that language has none in force.
   */
  async currentNotice(tenantId: string, language: ContactLanguage, client?: pg.PoolClient): Promise<CurrentNotice | null> {
    const work = async (db: pg.PoolClient) => {
      const { rows } = await db.query<{ id: string; language: ContactLanguage; version: number; effective_from: string }>(
        `SELECT c.id, c.language, c.version, to_char(v.effective_from, 'YYYY-MM-DD') AS effective_from
           FROM (${CURRENT_IDS}) c JOIN notices.versions v ON v.id = c.id WHERE c.language = $1`,
        [language],
      );
      const row = rows[0];
      return row ? { id: row.id, language: row.language, version: row.version, effectiveFrom: row.effective_from, url: this.publicUrl(tenantId, language) } : null;
    };
    return client ? work(client) : this.database.inTenant(tenantId, work);
  }

  /**
   * The public page (no sign-in): the current version in the language asked for; when there is
   * none, English, else any current one. Not found when the company has no current notice at all.
   */
  async publicNotice(companyId: string, language: string): Promise<PublicNotice> {
    if (!isUuid(companyId) || !(CONTACT_LANGUAGES as readonly string[]).includes(language)) throw ApiError.notFound();
    return this.database.inTenant(companyId, async (client) => {
      const company = await client.query<{ display_name: string }>('SELECT display_name FROM tenant.companies WHERE id = $1', [companyId]);
      if (!company.rows[0]) throw ApiError.notFound();
      const { rows } = await client.query<VersionRow>(`${SELECT_VERSIONS} WHERE c.id IS NOT NULL ORDER BY v.language`);
      const shown = rows.find((row) => row.language === language) ?? rows.find((row) => row.language === 'en') ?? rows[0];
      if (!shown) throw ApiError.notFound();
      return {
        companyName: company.rows[0].display_name,
        language: shown.language,
        requestedLanguageShown: shown.language === language,
        version: shown.version,
        title: shown.title,
        body: shown.body,
        effectiveFrom: shown.effective_from,
        languages: rows.map((row) => row.language),
      };
    });
  }

  /**
   * M01-04: contacts whose latest consent (still given) was recorded under an older version of the
   * notice of its language than the current one, so they can be asked again.
   */
  async olderConsents(company: CompanyContext): Promise<{ items: OlderConsent[] }> {
    return this.database.inTenant(company.tenantId, async (client) => {
      const params: unknown[] = [];
      let brandFilter = '';
      if (company.brandIds !== null) {
        params.push(company.brandIds);
        brandFilter = 'AND ct.brand_ids && $1::uuid[]';
      }
      const { rows } = await client.query<{
        contact_id: string;
        display_name: string;
        purpose: string;
        language: ContactLanguage;
        consented_version: number;
        current_version: number;
        occurred_at: Date;
      }>(
        `SELECT cc.contact_id, ct.display_name, cc.purpose, nv.language, nv.version AS consented_version,
                cur.version AS current_version, cc.occurred_at
           FROM contacts.consent_current cc
           JOIN contacts.contacts ct ON ct.id = cc.contact_id AND ct.status = 'active'
           JOIN notices.versions nv ON nv.id = cc.notice_version_id
           JOIN (${CURRENT_IDS}) cur ON cur.language = nv.language
          WHERE cc.status = 'given' AND nv.version < cur.version ${brandFilter}
          ORDER BY ct.display_name, cc.purpose LIMIT 1000`,
        params,
      );
      return {
        items: rows.map((row) => ({
          contactId: row.contact_id,
          displayName: row.display_name,
          purpose: row.purpose,
          language: row.language,
          consentedVersion: row.consented_version,
          currentVersion: row.current_version,
          occurredAt: row.occurred_at.toISOString(),
        })),
      };
    });
  }
}

function checkNotice(input: Record<string, unknown>, create: boolean) {
  const problems: FieldProblem[] = [];
  const out: { language?: ContactLanguage; title?: string; body?: string; effectiveFrom?: string } = {};
  if (create || Object.hasOwn(input, 'language')) {
    if (!(CONTACT_LANGUAGES as readonly unknown[]).includes(input.language)) problems.push({ field: 'language', code: 'invalid_choice' });
    else out.language = input.language as ContactLanguage;
  }
  for (const [field, max] of [
    ['title', 200],
    ['body', 50000],
  ] as const) {
    if (!create && !Object.hasOwn(input, field)) continue;
    const value = input[field];
    if (typeof value !== 'string' || !value.trim()) problems.push({ field, code: 'field_required' });
    else if (value.length > max) problems.push({ field, code: 'field_too_long' });
    else out[field] = field === 'title' ? value.trim() : value;
  }
  if (create || Object.hasOwn(input, 'effectiveFrom')) {
    const value = input.effectiveFrom;
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`))) {
      problems.push({ field: 'effectiveFrom', code: create && !value ? 'field_required' : 'field_invalid' });
    } else out.effectiveFrom = value;
  }
  if (problems.length) throw ApiError.invalidFields(problems);
  return out;
}
