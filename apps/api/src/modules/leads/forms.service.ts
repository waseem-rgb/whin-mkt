// M08-01: the form builder (Forms app). content:view reads forms and their answers (answers masked
// without contacts:view; the CSV unmasked only with contacts:export); content:edit makes, changes,
// publishes and pauses them. Agency members: their brands only. Editing changes the draft; the
// public link shows the latest published version until "Publish" makes a new one.
import { randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { csvCell } from '../../security/csv-cell.js';
import { maskEmail } from '../audit/audit-values.js';
import { AuditService } from '../audit/audit.service.js';
import { isUuid, maskPhone, objectWithOnly } from '../contacts/contact-input.js';
import { NoticesService } from '../contacts/notices.service.js';
import { CountryPacksService } from '../country-packs/country-packs.service.js';
import { can, type CompanyContext } from '../identity/session-context.js';
import { consentWording, noticeLinkText } from './form-consent.js';
import { type Answer, type FormDefinition, publishProblems, readDefinition, textIn } from './form-rules.js';

export type FormStatus = 'draft' | 'live' | 'paused' | 'archived';

type FormRow = {
  id: string;
  brand_id: string;
  brand_name: string;
  name: string;
  public_key: string;
  status: FormStatus;
  draft: FormDefinition;
  draft_changed: boolean;
  published_version: number | null;
  campaign_id: string | null;
  campaign_name: string | null;
  created_by_name: string;
  created_at: Date;
  updated_at: Date;
};

export type FormSummary = {
  id: string;
  name: string;
  brand: { id: string; name: string };
  status: FormStatus;
  publishedVersion: number | null;
  draftChanged: boolean;
  campaign: { id: string; name: string } | null;
  submissions: number;
  leads: number;
  lastSubmissionAt: string | null;
  updatedAt: string;
};

export type FormDetail = FormSummary & {
  publicKey: string;
  draft: FormDefinition;
  hostedUrl: string;
  embed: { iframe: string; script: string };
  /** What the consent boxes and notice link say for this brand (from the country pack), per language. */
  consentPreview: Record<string, Record<string, string>>;
  noticeLink: Record<string, { text: string; url: string | null }>;
  createdBy: string;
  createdAt: string;
};

export type SubmissionView = {
  id: string;
  number: number;
  status: string;
  version: number;
  language: string;
  receivedAt: string;
  answers: Record<string, Answer>;
  utm: Record<string, string>;
  page: string | null;
  referrer: string | null;
  consents: string[];
  consentStatus: string;
  /** WD-89: WhatsApp / SMS / call boxes ticked next to a typed phone: kept here, not recorded. */
  consentsNotRecorded: string[];
  /**
   * WD-89: linked; awaiting_confirmation (the email or phone is a known contact's: waits for the
   * emailed link); not_confirmed (that link ran out); not_linked (a known contact's phone and no email).
   */
  linkStatus: 'linked' | 'awaiting_confirmation' | 'not_confirmed' | 'not_linked';
  contact: { id: string; name: string } | null;
  lead: { id: string; status: string; score: number; mql: boolean } | null;
  campaign: { id: string; name: string } | null;
  masked: boolean;
};

const SELECT = `SELECT f.id, f.brand_id, b.name AS brand_name, f.name, f.public_key, f.status, f.draft, f.draft_changed, f.published_version, f.campaign_id,
  c.name AS campaign_name, f.created_by_name, f.created_at, f.updated_at
  FROM forms.forms f JOIN tenant.brands b ON b.id = f.brand_id LEFT JOIN campaigns.campaigns c ON c.id = f.campaign_id`;

/** A new form: one name field, an email field and the email consent box (WD-63: double opt-in on). */
export function starterDefinition(language: 'en' | 'ar' | 'hi', languages: ('en' | 'ar' | 'hi')[], doubleOptIn: boolean): FormDefinition {
  const words = {
    en: { title: 'Get in touch', name: 'Your name', email: 'Email', phone: 'Mobile number', message: 'How can we help?', submit: 'Send', thanks: 'Thank you! We will get back to you soon.' },
    ar: { title: 'تواصل معنا', name: 'اسمك', email: 'البريد الإلكتروني', phone: 'رقم الجوال', message: 'كيف يمكننا مساعدتك؟', submit: 'إرسال', thanks: 'شكرًا لك! سنعود إليك قريبًا.' },
    hi: { title: 'हमसे संपर्क करें', name: 'आपका नाम', email: 'ईमेल', phone: 'मोबाइल नंबर', message: 'हम आपकी कैसे मदद कर सकते हैं?', submit: 'भेजें', thanks: 'धन्यवाद! हम जल्द ही आपसे संपर्क करेंगे।' },
  };
  const text = (key: keyof (typeof words)['en']) => Object.fromEntries(languages.map((l) => [l, words[l][key]]));
  return {
    languages,
    defaultLanguage: language,
    title: text('title'),
    intro: {},
    submitLabel: text('submit'),
    fields: [
      { key: 'name', type: 'text', label: text('name'), required: true, maps: 'name', maxLength: 120 },
      { key: 'email', type: 'email', label: text('email'), required: true, maps: 'email' },
      { key: 'phone', type: 'phone', label: text('phone'), required: false, maps: 'phone' },
      { key: 'message', type: 'textarea', label: text('message'), required: false, maxLength: 1000 },
    ],
    consents: ['email'],
    thankYou: { kind: 'message', message: text('thanks') },
    spam: { minSeconds: 3, challenge: 'none', captcha: 'none' },
    doubleOptIn,
  };
}

@Injectable()
export class FormsService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(CountryPacksService) private readonly packs: CountryPacksService,
    @Inject(NoticesService) private readonly notices: NoticesService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private scope(company: CompanyContext, params: unknown[]): string {
    if (company.brandIds === null) return 'TRUE';
    params.push(company.brandIds);
    return `f.brand_id = ANY($${params.length}::uuid[])`;
  }

  private async row(client: pg.PoolClient, company: CompanyContext, id: string, lock = false): Promise<FormRow> {
    if (!isUuid(id)) throw ApiError.notFound();
    const params: unknown[] = [id];
    const { rows } = await client.query<FormRow>(`${SELECT} WHERE f.id = $1 AND ${this.scope(company, params)} ${lock ? 'FOR UPDATE OF f' : ''}`, params);
    if (!rows[0]) throw ApiError.notFound();
    return rows[0];
  }

  private async companyCountry(client: pg.PoolClient): Promise<string> {
    return (await client.query<{ country: string }>(`SELECT country FROM tenant.companies WHERE id = current_setting('app.tenant_id')::uuid`)).rows[0]!.country;
  }

  /** GET /v1/forms/options: brands, campaigns and consent purposes for the builder. */
  async options(company: CompanyContext) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const params: unknown[] = [];
      const brandScope = company.brandIds === null ? 'TRUE' : (params.push(company.brandIds), `id = ANY($1::uuid[])`);
      const brands = await client.query<{ id: string; name: string; default_language: string }>(`SELECT id, name, default_language FROM tenant.brands WHERE status = 'active' AND ${brandScope} ORDER BY name`, params);
      const campaigns = await client.query<{ id: string; name: string; brand_id: string | null }>(
        `SELECT id, name, brand_id FROM campaigns.campaigns WHERE status NOT IN ('archived', 'completed') AND (brand_id IS NULL OR ${company.brandIds === null ? 'TRUE' : 'brand_id = ANY($1::uuid[])'}) ORDER BY name LIMIT 200`,
        params,
      );
      const country = await this.companyCountry(client);
      const pack = this.packs.get(country);
      return {
        brands: brands.rows.map((row) => ({ id: row.id, name: row.name, defaultLanguage: row.default_language })),
        campaigns: campaigns.rows.map((row) => ({ id: row.id, name: row.name, brandId: row.brand_id })),
        country,
        languages: pack.languages,
        doubleOptInDefault: pack.forms?.doubleOptInDefault ?? true,
        captchaLive: false,
      };
    });
  }

  async list(company: CompanyContext): Promise<{ items: FormSummary[] }> {
    return this.database.inTenant(company.tenantId, async (client) => {
      const params: unknown[] = [];
      const { rows } = await client.query<FormRow>(`${SELECT} WHERE f.status <> 'archived' AND ${this.scope(company, params)} ORDER BY f.updated_at DESC LIMIT 500`, params);
      const counts = await this.counts(client, rows.map((row) => row.id));
      return { items: rows.map((row) => summary(row, counts.get(row.id))) };
    });
  }

  private async counts(client: pg.PoolClient, ids: string[]) {
    const { rows } = await client.query<{ form_id: string; submissions: number; leads: number; last_at: Date | null }>(
      `SELECT form_id, count(*) FILTER (WHERE status = 'received')::int AS submissions, count(DISTINCT lead_id)::int AS leads, max(received_at) FILTER (WHERE status = 'received') AS last_at
         FROM forms.submissions WHERE form_id = ANY($1::uuid[]) GROUP BY form_id`,
      [ids],
    );
    return new Map(rows.map((row) => [row.form_id, row]));
  }

  async get(company: CompanyContext, id: string): Promise<FormDetail> {
    return this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id);
      const counts = await this.counts(client, [row.id]);
      const pack = this.packs.get(await this.companyCountry(client));
      const consentPreview: FormDetail['consentPreview'] = {};
      const noticeLink: FormDetail['noticeLink'] = {};
      for (const language of ['en', 'ar', 'hi'] as const) {
        consentPreview[language] = Object.fromEntries(['email', 'whatsapp', 'sms', 'calls'].map((purpose) => [purpose, consentWording(pack, purpose, language, row.brand_name)]));
        const notice = await this.notices.currentNotice(company.tenantId, language, client);
        noticeLink[language] = { text: noticeLinkText(pack, language), url: notice?.url ?? null };
      }
      const hostedUrl = `${this.config.webOrigin}/f/${row.public_key}`;
      const title = textIn(row.draft.title, row.draft.defaultLanguage, row.draft.defaultLanguage) || row.name;
      return {
        ...summary(row, counts.get(row.id)),
        publicKey: row.public_key,
        draft: row.draft,
        hostedUrl,
        embed: {
          iframe: `<iframe src="${hostedUrl}?embed=1" title="${escapeAttr(title)}" style="width:100%;max-width:640px;min-height:640px;border:0" loading="lazy"></iframe>`,
          script: `<div data-whin-form="${row.public_key}"></div>\n<script src="${this.config.webOrigin}/f/embed.js" async></script>`,
        },
        consentPreview,
        noticeLink,
        createdBy: row.created_by_name,
        createdAt: row.created_at.toISOString(),
      };
    });
  }

  /** POST /v1/forms { brandId, name }: a draft with the starter fields. */
  async create(company: CompanyContext, body: unknown): Promise<FormDetail> {
    const input = objectWithOnly(body, ['brandId', 'name']);
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    const problems = [];
    if (!name) problems.push({ field: 'name', code: 'field_required' as const });
    else if (name.length > 120) problems.push({ field: 'name', code: 'field_too_long' as const });
    if (!isUuid(input.brandId) || (company.brandIds !== null && !company.brandIds.includes(input.brandId))) problems.push({ field: 'brandId', code: 'invalid_choice' as const });
    if (problems.length) throw ApiError.invalidFields(problems);
    const id = await this.database.inTenant(company.tenantId, async (client) => {
      const brand = await client.query<{ name: string; default_language: 'en' | 'ar' | 'hi' }>(`SELECT name, default_language FROM tenant.brands WHERE id = $1 AND status = 'active'`, [input.brandId]);
      if (!brand.rows[0]) throw ApiError.invalidFields([{ field: 'brandId', code: 'invalid_choice' }]);
      const pack = this.packs.get(await this.companyCountry(client));
      const offered = pack.languages.filter((l): l is 'en' | 'ar' | 'hi' => l === 'en' || l === 'ar' || l === 'hi');
      const language = brand.rows[0].default_language;
      const languages = [...new Set([language, ...offered])];
      const definition = starterDefinition(language, languages, pack.forms?.doubleOptInDefault ?? true);
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO forms.forms (brand_id, name, public_key, draft, created_by, created_by_name, updated_by) VALUES ($1, $2, $3, $4, $5, $6, $5) RETURNING id`,
        [input.brandId, name, newPublicKey(), JSON.stringify(definition), company.userId, company.userName],
      );
      await this.audit.record(client, { action: 'create', record: { type: 'form', id: rows[0]!.id, label: name }, after: { brand: brand.rows[0].name, status: 'draft', fields: definition.fields.length } });
      return rows[0]!.id;
    });
    return this.get(company, id);
  }

  /** PUT /v1/forms/:id { name?, definition?, campaignId? }: changes the draft only. */
  async update(company: CompanyContext, id: string, body: unknown): Promise<FormDetail> {
    const input = objectWithOnly(body, ['name', 'definition', 'campaignId']);
    await this.database.inTenant(company.tenantId, async (client) => {
      const before = await this.row(client, company, id, true);
      if (before.status === 'archived') throw new ApiError(409, 'form_archived');
      const problems = [];
      let name = before.name;
      if (input.name !== undefined) {
        name = typeof input.name === 'string' ? input.name.trim() : '';
        if (!name) problems.push({ field: 'name', code: 'field_required' as const });
        else if (name.length > 120) problems.push({ field: 'name', code: 'field_too_long' as const });
      }
      let definition = before.draft;
      if (input.definition !== undefined) {
        const read = readDefinition(input.definition);
        problems.push(...read.problems);
        definition = read.definition;
      }
      let campaignId = before.campaign_id;
      if (input.campaignId !== undefined) {
        campaignId = input.campaignId === null || input.campaignId === '' ? null : (input.campaignId as string);
        if (campaignId !== null) {
          const found = isUuid(campaignId) ? await client.query(`SELECT 1 FROM campaigns.campaigns WHERE id = $1 AND (brand_id IS NULL OR brand_id = $2)`, [campaignId, before.brand_id]) : { rowCount: 0 };
          if (!found.rowCount) problems.push({ field: 'campaignId', code: 'invalid_choice' as const });
        }
      }
      if (problems.length) throw ApiError.invalidFields(problems);
      const changed = JSON.stringify(definition) !== JSON.stringify(before.draft);
      await client.query(`UPDATE forms.forms SET name = $2, draft = $3, campaign_id = $4, draft_changed = draft_changed OR $5, updated_by = $6, updated_at = now() WHERE id = $1`, [
        id,
        name,
        JSON.stringify(definition),
        campaignId,
        changed,
        company.userId,
      ]);
      await this.audit.record(client, {
        action: 'update',
        record: { type: 'form', id, label: name },
        before: { name: before.name, campaignId: before.campaign_id, fields: before.draft.fields.map((f) => f.key).join(', '), consents: before.draft.consents.join(', ') },
        after: { name, campaignId, fields: definition.fields.map((f) => f.key).join(', '), consents: definition.consents.join(', '), draftChanged: changed },
      });
    });
    return this.get(company, id);
  }

  /** POST /v1/forms/:id/publish: the draft becomes the next version and the link shows it. */
  async publish(company: CompanyContext, id: string): Promise<FormDetail> {
    await this.database.inTenant(company.tenantId, async (client) => {
      const before = await this.row(client, company, id, true);
      if (before.status === 'archived') throw new ApiError(409, 'form_archived');
      const { definition, problems } = readDefinition(before.draft);
      problems.push(...publishProblems(definition));
      if (definition.spam.captcha !== 'none') problems.push({ field: 'definition.spam.captcha', code: 'form_captcha_not_live' });
      if (problems.length) throw ApiError.invalidFields(problems);
      const version = (before.published_version ?? 0) + 1;
      await client.query(`INSERT INTO forms.versions (form_id, version, definition, published_by, published_by_name) VALUES ($1, $2, $3, $4, $5)`, [id, version, JSON.stringify(definition), company.userId, company.userName]);
      await client.query(`UPDATE forms.forms SET published_version = $2, status = CASE WHEN status = 'paused' THEN 'paused' ELSE 'live' END, draft_changed = false, updated_by = $3, updated_at = now() WHERE id = $1`, [id, version, company.userId]);
      await this.audit.record(client, { action: 'publish', record: { type: 'form', id, label: before.name }, after: { version, consents: definition.consents.join(', '), doubleOptIn: definition.doubleOptIn } });
    });
    return this.get(company, id);
  }

  /** POST /v1/forms/:id/status { status: live | paused | archived }. */
  async setStatus(company: CompanyContext, id: string, body: unknown): Promise<FormDetail> {
    const { status } = objectWithOnly(body, ['status']);
    if (status !== 'live' && status !== 'paused' && status !== 'archived') throw ApiError.invalidFields([{ field: 'status', code: 'invalid_choice' }]);
    await this.database.inTenant(company.tenantId, async (client) => {
      const before = await this.row(client, company, id, true);
      if (status === 'live' && !before.published_version) throw new ApiError(409, 'form_not_published');
      if (before.status === status) return;
      await client.query(`UPDATE forms.forms SET status = $2, updated_by = $3, updated_at = now() WHERE id = $1`, [id, status, company.userId]);
      await this.audit.record(client, { action: 'update', record: { type: 'form', id, label: before.name }, before: { status: before.status }, after: { status } });
    });
    return this.get(company, id);
  }

  // ------------------------------------------------------------------ answers

  private async submissionRows(client: pg.PoolClient, formId: string, limit: number, before: string | null) {
    const params: unknown[] = [formId];
    let after = '';
    if (before && /^\d{1,18}$/.test(before)) {
      params.push(before);
      after = `AND s.seq < $2::bigint`;
    }
    params.push(limit + 1);
    return (
      await client.query<{
        id: string;
        seq: string;
        status: string;
        version: number;
        language: string;
        received_at: Date;
        answers: Record<string, Answer>;
        utm: Record<string, string>;
        page: string | null;
        referrer: string | null;
        consents: { purpose: string }[];
        consent_status: string;
        link_status: string;
        confirm_expires_at: Date | null;
        contact_id: string | null;
        contact_name: string | null;
        lead_id: string | null;
        lead_status: string | null;
        lead_score: number | null;
        lead_mql: Date | null;
        campaign_id: string | null;
        campaign_name: string | null;
      }>(
        `SELECT s.id, s.seq, s.status, s.version, s.language, s.received_at, s.answers, s.utm, s.page, s.referrer, s.consents, s.consent_status, s.link_status, s.confirm_expires_at,
                s.contact_id, ct.display_name AS contact_name, s.lead_id, r.status AS lead_status, r.score AS lead_score, r.mql_at AS lead_mql, s.campaign_id, c.name AS campaign_name
           FROM forms.submissions s LEFT JOIN contacts.contacts ct ON ct.id = s.contact_id LEFT JOIN pipeline.records r ON r.id = s.lead_id
           LEFT JOIN campaigns.campaigns c ON c.id = s.campaign_id
          WHERE s.form_id = $1 AND s.status IN ('received', 'held_erased') ${after} ORDER BY s.seq DESC LIMIT $${params.length}`,
        params,
      )
    ).rows;
  }

  /** GET /v1/forms/:id/submissions?cursor=: newest first, 50 at a time; masked without contacts:view. */
  async submissions(company: CompanyContext, id: string, query: { cursor?: unknown }) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const form = await this.row(client, company, id);
      const rows = await this.submissionRows(client, form.id, 50, typeof query.cursor === 'string' ? query.cursor : null);
      const masked = !can(company, 'contacts:view');
      const versions = await this.versionFields(client, form.id);
      const items: SubmissionView[] = rows.slice(0, 50).map((row) => ({
        id: row.id,
        number: Number(row.seq),
        status: row.status,
        version: row.version,
        language: row.language,
        receivedAt: row.received_at.toISOString(),
        answers: masked ? maskAnswers(row.answers, versions.get(row.version)) : row.answers,
        utm: row.utm,
        page: row.page,
        referrer: masked ? null : row.referrer,
        consents: row.consents.map((consent) => consent.purpose),
        consentStatus: row.consent_status,
        consentsNotRecorded: row.consents.map((consent) => consent.purpose).filter((purpose) => purpose !== 'email'),
        linkStatus: linkStatusOf(row),
        contact: row.contact_id && !masked ? { id: row.contact_id, name: row.contact_name ?? '' } : null,
        lead: row.lead_id ? { id: row.lead_id, status: row.lead_status ?? 'new', score: row.lead_score ?? 0, mql: !!row.lead_mql } : null,
        campaign: row.campaign_id ? { id: row.campaign_id, name: row.campaign_name ?? '' } : null,
        masked,
      }));
      const spam = await client.query<{ status: string; count: number }>(`SELECT status, count(*)::int AS count FROM forms.submissions WHERE form_id = $1 AND status IN ('spam', 'duplicate') GROUP BY status`, [form.id]);
      const blocked = Object.fromEntries(spam.rows.map((row) => [row.status, row.count]));
      return {
        items,
        nextCursor: rows.length > 50 ? String(rows[49]!.seq) : null,
        fields: [...versions.values()].at(-1)?.map((field) => ({ key: field.key, type: field.type, label: field.label })) ?? form.draft.fields.map((field) => ({ key: field.key, type: field.type, label: field.label })),
        blocked: { spam: blocked.spam ?? 0, duplicate: blocked.duplicate ?? 0 },
        masked,
      };
    });
  }

  private async versionFields(client: pg.PoolClient, formId: string): Promise<Map<number, FormDefinition['fields']>> {
    const { rows } = await client.query<{ version: number; definition: FormDefinition }>('SELECT version, definition FROM forms.versions WHERE form_id = $1 ORDER BY version', [formId]);
    return new Map(rows.map((row) => [row.version, row.definition.fields]));
  }

  /** GET /v1/forms/:id/submissions.csv: unmasked only with contacts:view and contacts:export (formula-safe cells). */
  async exportCsv(company: CompanyContext, id: string): Promise<{ csv: string; filename: string }> {
    return this.database.inTenant(company.tenantId, async (client) => {
      const form = await this.row(client, company, id);
      const rows = await this.submissionRows(client, form.id, 10_000, null);
      const versions = await this.versionFields(client, form.id);
      const masked = !can(company, 'contacts:view') || !can(company, 'contacts:export');
      const fields = new Map<string, string>();
      for (const list of versions.values()) for (const field of list) if (!fields.has(field.key)) fields.set(field.key, textIn(field.label, 'en', form.draft.defaultLanguage) || field.key);
      const header = ['number', 'received_at', 'status', 'version', 'language', ...[...fields.values()], 'consents', 'consent_status', 'link_status', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'page', 'campaign', 'lead_status', 'lead_score'];
      const lines = [header.map((cell) => csvCell(cell)).join(',')];
      for (const row of rows.slice(0, 10_000)) {
        const answers = masked ? maskAnswers(row.answers, versions.get(row.version)) : row.answers;
        const cells = [
          Number(row.seq),
          row.received_at.toISOString(),
          row.status,
          row.version,
          row.language,
          ...[...fields.keys()].map((key) => {
            const value = answers[key];
            return Array.isArray(value) ? value.join('; ') : typeof value === 'boolean' ? (value ? 'yes' : 'no') : (value ?? '');
          }),
          row.consents.map((consent) => consent.purpose).join('; '),
          row.consent_status,
          linkStatusOf(row),
          row.utm.utm_source ?? '',
          row.utm.utm_medium ?? '',
          row.utm.utm_campaign ?? '',
          row.utm.utm_term ?? '',
          row.utm.utm_content ?? '',
          row.page ?? '',
          row.campaign_name ?? '',
          row.lead_status ?? '',
          row.lead_score ?? '',
        ];
        lines.push(cells.map((cell) => csvCell(cell as string | number)).join(','));
      }
      await this.audit.record(client, { action: 'export', record: { type: 'form', id: form.id, label: form.name }, after: { rows: rows.length, masked } });
      const safeName = form.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'form';
      return { csv: `﻿${lines.join('\r\n')}\r\n`, filename: `${safeName}-answers.csv` };
    });
  }
}

/** WD-89: whether an answer reached a contact, as shown in the answers list. */
function linkStatusOf(row: { link_status: string; confirm_expires_at: Date | null }, now = new Date()): SubmissionView['linkStatus'] {
  if (row.link_status === 'awaiting_confirmation') return row.confirm_expires_at && row.confirm_expires_at.getTime() > now.getTime() ? 'awaiting_confirmation' : 'not_confirmed';
  return row.link_status === 'not_linked' ? 'not_linked' : 'linked';
}

function summary(row: FormRow, counts?: { submissions: number; leads: number; last_at: Date | null }): FormSummary {
  return {
    id: row.id,
    name: row.name,
    brand: { id: row.brand_id, name: row.brand_name },
    status: row.status,
    publishedVersion: row.published_version,
    draftChanged: row.draft_changed,
    campaign: row.campaign_id ? { id: row.campaign_id, name: row.campaign_name ?? '' } : null,
    submissions: counts?.submissions ?? 0,
    leads: counts?.leads ?? 0,
    lastSubmissionAt: counts?.last_at?.toISOString() ?? null,
    updatedAt: row.updated_at.toISOString(),
  };
}

/** Without contacts:view: emails and phones partly hidden, typed text hidden; choices stay. */
export function maskAnswers(answers: Record<string, Answer>, fields: FormDefinition['fields'] | undefined): Record<string, Answer> {
  const out: Record<string, Answer> = {};
  for (const [key, value] of Object.entries(answers)) {
    const type = fields?.find((field) => field.key === key)?.type ?? 'text';
    if (typeof value !== 'string') out[key] = value;
    else if (type === 'email') out[key] = maskEmail(value);
    else if (type === 'phone') out[key] = maskPhone(value) ?? '';
    else if (type === 'select' || type === 'hidden' || type === 'number' || type === 'date') out[key] = value;
    else out[key] = '•••';
  }
  return out;
}

export function newPublicKey(): string {
  return `fm_${randomBytes(15).toString('base64url')}`;
}

function escapeAttr(value: string): string {
  return value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}
