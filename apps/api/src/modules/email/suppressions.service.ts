// M06-04: the suppression list on screen. Everyone with channels:view reads it (addresses masked
// without contacts:view; Agency: their brands' rows only); contacts:edit adds an address by hand;
// Owners and Marketing managers (company:edit) lift one with a reason — a complaint needs an extra
// confirmation. Lifting keeps the row (history) and changes no consent: someone who withdrew or
// objected stays out of marketing email until they give consent again. CSV export (contacts:export)
// uses the shared formula-safe cell writer.
import { Inject, Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { AuditService } from '../audit/audit.service.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { can, type CompanyContext, mayUseBrand } from '../identity/session-context.js';
import { csvCell } from '../../security/csv-cell.js';
import { EmailEventsService, lockAddress, maskEmail, SUPPRESSION_REASONS } from './events.service.js';
import { emailOf } from './providers/types.js';
import { readUnsubscribeToken } from './send-render.js';
import type { AppConfig } from '../../config.js';
import { APP_CONFIG } from '../../config.module.js';

type Row = {
  id: string;
  email: string;
  reason: string;
  source: string;
  provider: string | null;
  brand_id: string | null;
  brand_name: string | null;
  note: string | null;
  created_at: Date;
  lifted_at: Date | null;
  lifted_by_name: string | null;
  lift_reason: string | null;
  contact_id: string | null;
};

const PAGE = 100;

/**
 * What the export audit keeps of the filters: the choices, and only whether a search was used —
 * never the search text (a search by full address would put the address in the audit log).
 */
export function exportFilters(query: Record<string, unknown>): Record<string, string | boolean> {
  const out: Record<string, string | boolean> = {};
  for (const key of ['reason', 'brandId', 'state'] as const) {
    if (typeof query[key] === 'string') out[key] = (query[key] as string).slice(0, 40);
  }
  out.search = typeof query.q === 'string' && query.q.trim() !== '';
  return out;
}

@Injectable()
export class SuppressionsService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(EmailEventsService) private readonly events: EmailEventsService,
  ) {}

  private async rows(company: CompanyContext, query: Record<string, unknown>, limit: number): Promise<Row[]> {
    const reason = typeof query.reason === 'string' && (SUPPRESSION_REASONS as readonly string[]).includes(query.reason) ? query.reason : null;
    const brandId = typeof query.brandId === 'string' && isUuid(query.brandId) ? query.brandId : null;
    // Searching by address is looking people up: only for those who may see contacts.
    const q = can(company, 'contacts:view') && typeof query.q === 'string' ? query.q.trim().toLowerCase().slice(0, 100) : '';
    const state = query.state === 'lifted' ? 'lifted' : query.state === 'all' ? 'all' : 'active';
    const before = typeof query.before === 'string' && !Number.isNaN(Date.parse(query.before)) ? new Date(query.before) : null;
    return this.database.inTenant(company.tenantId, async (client) =>
      (
        await client.query<Row>(
          `SELECT s.id, s.email, s.reason, s.source, s.provider, s.brand_id, b.name AS brand_name, s.note, s.created_at, s.lifted_at, s.lifted_by_name, s.lift_reason,
                  (SELECT c.id FROM contacts.contacts c WHERE c.email = s.email AND c.erased_at IS NULL AND c.merged_into IS NULL LIMIT 1) AS contact_id
             FROM email.suppressions s LEFT JOIN tenant.brands b ON b.id = s.brand_id
            WHERE ($1::uuid[] IS NULL OR s.brand_id = ANY($1::uuid[]))
              AND ($2::text IS NULL OR s.reason = $2) AND ($3::uuid IS NULL OR s.brand_id = $3)
              AND ($4 = '' OR s.email LIKE '%' || $4 || '%')
              AND (CASE $5 WHEN 'active' THEN s.lifted_at IS NULL WHEN 'lifted' THEN s.lifted_at IS NOT NULL ELSE true END)
              AND ($6::timestamptz IS NULL OR s.created_at < $6)
            ORDER BY s.created_at DESC, s.id LIMIT $7`,
          [company.brandIds, reason, brandId, q.replace(/[%_\\]/g, ''), state, before, limit],
        )
      ).rows,
    );
  }

  /** GET /v1/email/suppressions?q=&reason=&brandId=&state=&before= */
  async list(company: CompanyContext, query: Record<string, unknown>) {
    const rows = await this.rows(company, query, PAGE + 1);
    const counts = await this.database.inTenant(company.tenantId, (client) =>
      client.query<{ reason: string; count: number }>(
        `SELECT reason, count(*)::int AS count FROM email.suppressions WHERE lifted_at IS NULL AND ($1::uuid[] IS NULL OR brand_id = ANY($1::uuid[])) GROUP BY reason`,
        [company.brandIds],
      ),
    );
    const page = rows.slice(0, PAGE);
    return {
      items: page.map((row) => this.view(company, row)),
      next: rows.length > PAGE ? page[page.length - 1]!.created_at.toISOString() : null,
      counts: Object.fromEntries(counts.rows.map((row) => [row.reason, row.count])),
      can: { add: can(company, 'contacts:edit'), lift: can(company, 'company:edit'), export: can(company, 'contacts:export'), search: can(company, 'contacts:view') },
    };
  }

  private view(company: CompanyContext, row: Row) {
    const unmasked = can(company, 'contacts:view');
    return {
      id: row.id,
      email: unmasked ? row.email : maskEmail(row.email),
      reason: row.reason,
      source: row.source,
      provider: row.provider,
      brand: row.brand_id ? { id: row.brand_id, name: row.brand_name } : null,
      note: row.note,
      createdAt: row.created_at.toISOString(),
      liftedAt: row.lifted_at?.toISOString() ?? null,
      liftedBy: row.lifted_by_name,
      liftReason: row.lift_reason,
      contactId: unmasked ? row.contact_id : null,
    };
  }

  /** POST /v1/email/suppressions { email, brandId?, note? } — by hand (audited, on the contact's timeline). */
  async add(company: CompanyContext, body: unknown) {
    const input = objectWithOnly(body ?? {}, ['email', 'brandId', 'note']);
    const email = emailOf(input.email);
    const problems = [];
    if (!email || typeof input.email !== 'string' || input.email.includes('<')) problems.push({ field: 'email', code: 'field_invalid' as const });
    let brandId: string | null = null;
    if (input.brandId !== undefined && input.brandId !== null && input.brandId !== '') {
      if (!isUuid(input.brandId) || !mayUseBrand(company, input.brandId)) problems.push({ field: 'brandId', code: 'invalid_choice' as const });
      else brandId = input.brandId;
    } else if (company.brandIds !== null) problems.push({ field: 'brandId', code: 'field_required' as const });
    const note = typeof input.note === 'string' ? input.note.trim() : '';
    if (input.note !== undefined && typeof input.note !== 'string') problems.push({ field: 'note', code: 'field_invalid' as const });
    if (note.length > 300) problems.push({ field: 'note', code: 'field_too_long' as const });
    if (problems.length) throw ApiError.invalidFields(problems);
    const result = await this.database.inTenant(company.tenantId, async (client) => {
      let brandName: string | null = null;
      if (brandId) {
        const brand = await client.query<{ name: string }>(`SELECT name FROM tenant.brands WHERE id = $1 AND status = 'active'`, [brandId]);
        if (!brand.rowCount) throw ApiError.invalidFields([{ field: 'brandId', code: 'invalid_choice' }]);
        brandName = brand.rows[0]!.name;
      }
      await lockAddress(client, company.tenantId, email!);
      const created = await this.events.suppress(client, { email: email!, reason: 'manual', source: 'manual', brandId, note: note || null, by: { id: company.userId } });
      if (created) return { id: created, neutral: null };
      // Already suppressed. Someone limited to some brands (Agency) must not learn that an address is
      // suppressed company-wide or for a brand they cannot see: the answer is a neutral "added" (the
      // address is not sent to either way). Their own brands' rows are visible to them: 409 as usual.
      const existing = await client.query<{ brand_id: string | null }>('SELECT brand_id FROM email.suppressions WHERE email = $1 AND lifted_at IS NULL', [email]);
      const owner = existing.rows[0]?.brand_id ?? null;
      if (company.brandIds !== null && (owner === null || !company.brandIds.includes(owner))) return { id: null, neutral: { brandId, brandName } };
      throw new ApiError(409, 'suppression_exists');
    });
    if (!result.neutral) return this.one(company, result.id as string);
    return {
      id: null,
      email: can(company, 'contacts:view') ? email! : maskEmail(email!),
      reason: 'manual',
      source: 'manual',
      provider: null,
      brand: result.neutral.brandId ? { id: result.neutral.brandId, name: result.neutral.brandName } : null,
      note: note || null,
      createdAt: new Date().toISOString(),
      liftedAt: null,
      liftedBy: null,
      liftReason: null,
      contactId: null,
    };
  }

  private async one(company: CompanyContext, id: string) {
    const row = await this.database.inTenant(company.tenantId, async (client) => {
      const { rows } = await client.query<Row>(
        `SELECT s.id, s.email, s.reason, s.source, s.provider, s.brand_id, b.name AS brand_name, s.note, s.created_at, s.lifted_at, s.lifted_by_name, s.lift_reason,
                (SELECT c.id FROM contacts.contacts c WHERE c.email = s.email AND c.erased_at IS NULL AND c.merged_into IS NULL LIMIT 1) AS contact_id
           FROM email.suppressions s LEFT JOIN tenant.brands b ON b.id = s.brand_id WHERE s.id = $1`,
        [id],
      );
      return rows[0];
    });
    if (!row) throw ApiError.notFound();
    return this.view(company, row);
  }

  /**
   * POST /v1/email/suppressions/:id/lift { reason, confirmComplaint? } — Owners and Marketing
   * managers. A complaint (spam report) needs confirmComplaint: true. Consent is not changed.
   */
  async lift(company: CompanyContext, id: string, body: unknown) {
    const input = objectWithOnly(body ?? {}, ['reason', 'confirmComplaint']);
    const reason = typeof input.reason === 'string' ? input.reason.replace(/\s+/g, ' ').trim() : '';
    if (reason.length < 5) throw ApiError.invalidFields([{ field: 'reason', code: 'field_required' }]);
    if (reason.length > 300) throw ApiError.invalidFields([{ field: 'reason', code: 'field_too_long' }]);
    if (!isUuid(id)) throw ApiError.notFound();
    await this.database.inTenant(company.tenantId, async (client) => {
      const { rows } = await client.query<{ id: string; email: string; reason: string; brand_id: string | null; lifted_at: Date | null }>(
        'SELECT id, email, reason, brand_id, lifted_at FROM email.suppressions WHERE id = $1 FOR UPDATE',
        [id],
      );
      const row = rows[0];
      if (!row || (company.brandIds !== null && (row.brand_id === null || !company.brandIds.includes(row.brand_id)))) throw ApiError.notFound();
      if (row.lifted_at) throw new ApiError(409, 'suppression_already_lifted');
      if (row.reason === 'complaint' && input.confirmComplaint !== true) throw new ApiError(409, 'suppression_complaint_confirm', [{ field: 'confirmComplaint', code: 'suppression_complaint_confirm' }]);
      await client.query(`UPDATE email.suppressions SET lifted_at = now(), lifted_by = $2, lifted_by_name = $3, lift_reason = $4 WHERE id = $1`, [row.id, company.userId, company.userName, reason]);
      await this.audit.record(client, {
        action: 'lift',
        record: { type: 'email_suppression', id: row.id, label: maskEmail(row.email) },
        before: { reason: row.reason, lifted: false },
        after: { lifted: true, liftReason: reason, ...(row.reason === 'complaint' ? { complaintConfirmed: true } : {}) },
      });
    });
    return this.one(company, id);
  }

  /** GET /v1/email/suppressions/export.csv — the filtered list (up to 50,000 rows), audited. */
  async exportCsv(company: CompanyContext, query: Record<string, unknown>): Promise<string> {
    const rows = await this.rows(company, query, 50_000);
    const header = ['email', 'reason', 'source', 'brand', 'note', 'added_at', 'lifted_at', 'lift_reason'];
    const lines = [header, ...rows.map((row) => [row.email, row.reason, row.source, row.brand_name ?? '', row.note ?? '', row.created_at.toISOString(), row.lifted_at?.toISOString() ?? '', row.lift_reason ?? ''])];
    await this.database.inTenant(company.tenantId, (client) =>
      this.audit.record(client, { action: 'export', record: { type: 'email_suppression', id: null, label: 'suppression list' }, after: { rows: rows.length, filters: exportFilters(query) } }),
    );
    return `﻿${lines.map((line) => line.map((cell) => csvCell(cell, true)).join(',')).join('\r\n')}\r\n`;
  }

  // ------------------------------------------------------------ one-click unsubscribe (public)

  /** GET /v1/public/email/unsubscribe/:token — what the confirm page shows (masked address, brand). */
  async unsubscribePage(token: string) {
    const parts = readUnsubscribeToken(this.config.authSecret, token);
    if (!parts) throw new ApiError(404, 'email_unsubscribe_link_invalid');
    return this.database.inTenant(parts.tenantId, async (client) => {
      const { rows } = await client.query<{ email: string; brand: string; language: string; unsubscribed: boolean }>(
        `SELECT m.email, b.name AS brand, s.language,
                EXISTS (SELECT 1 FROM email.suppressions x WHERE x.email = m.email AND x.lifted_at IS NULL) AS unsubscribed
           FROM email.send_messages m JOIN email.sends s ON s.id = m.send_id JOIN tenant.brands b ON b.id = m.brand_id WHERE m.id = $1`,
        [parts.messageId],
      );
      const row = rows[0];
      if (!row) throw new ApiError(404, 'email_unsubscribe_link_invalid');
      return { brand: row.brand, maskedEmail: maskEmail(row.email), language: row.language, unsubscribed: row.unsubscribed };
    });
  }

  /** POST /v1/public/email/unsubscribe/:token — RFC 8058 one-click (or the confirm page's button). */
  async unsubscribe(token: string): Promise<{ unsubscribed: true }> {
    const parts = readUnsubscribeToken(this.config.authSecret, token);
    if (!parts) throw new ApiError(404, 'email_unsubscribe_link_invalid');
    await this.database.inTenant(parts.tenantId, async (client) => {
      const { rows } = await client.query<{ email: string; brand_id: string; send_id: string }>('SELECT email, brand_id, send_id FROM email.send_messages WHERE id = $1', [parts.messageId]);
      const row = rows[0];
      if (!row) throw new ApiError(404, 'email_unsubscribe_link_invalid');
      await this.events.unsubscribeByLink(client, { tenantId: parts.tenantId, email: row.email, brandId: row.brand_id, sendId: row.send_id, messageId: parts.messageId });
    });
    return { unsubscribed: true };
  }

  /** The counter key of a link (the link itself is never stored). */
  static tokenKey(token: string): string {
    return createHash('sha256').update(String(token)).digest('hex').slice(0, 32);
  }
}
