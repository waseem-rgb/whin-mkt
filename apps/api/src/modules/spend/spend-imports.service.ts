import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { isErrorCode, type Language, messageIn } from '../../errors/messages.js';
import { AuditService } from '../audit/audit.service.js';
import { fold } from '../contacts/imports.service.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { formatOf, MAX_FILE_MB, readSheet } from '../contacts/spreadsheet.js';
import type { CompanyContext } from '../identity/session-context.js';
import { sum } from './spend-rules.js';
import { SpendService } from './spend.service.js';

/** What a column of a spend sheet can be mapped to. */
export const SPEND_IMPORT_TARGETS = ['date', 'amount', 'vendor', 'description', 'channel', 'status', 'budgetLine', 'originalCurrency', 'originalAmount', 'rateNote'] as const;
type Target = (typeof SPEND_IMPORT_TARGETS)[number];

const ALIASES: Record<Target, string[]> = {
  date: ['date', 'spend date', 'bill date', 'التاريخ', 'तारीख़', 'तारीख'],
  amount: ['amount', 'total', 'spend', 'المبلغ', 'राशि'],
  vendor: ['vendor', 'supplier', 'merchant', 'payee', 'المورد', 'विक्रेता'],
  description: ['description', 'details', 'memo', 'الوصف', 'विवरण'],
  channel: ['channel', 'القناة', 'चैनल'],
  status: ['status', 'type', 'الحالة', 'स्थिति'],
  budgetLine: ['budget line', 'line', 'cost centre', 'cost center', 'tag', 'بند الميزانية', 'बजट लाइन'],
  originalCurrency: ['original currency', 'currency', 'العملة الأصلية', 'मूल मुद्रा'],
  originalAmount: ['original amount', 'المبلغ الأصلي', 'मूल राशि'],
  rateNote: ['rate note', 'rate', 'exchange rate', 'ملاحظة السعر', 'दर नोट'],
};

const STATUS_WORDS: Record<string, 'committed' | 'actual'> = { committed: 'committed', commitment: 'committed', po: 'committed', actual: 'actual', paid: 'actual', spent: 'actual', 'ملتزم': 'committed', 'فعلي': 'actual', 'प्रतिबद्ध': 'committed', 'वास्तविक': 'actual' };

type ImportRow = { id: string; file_name: string; format: string; headings: string[]; row_count: number; rows: { row: number; cells: string[] }[]; mapping: Record<string, string>; status: string; created_count: number };

/**
 * M03-04: spend from a CSV or Excel sheet, the M01-02 way: upload → mapping → preview with row
 * errors → all-or-nothing import (one row wrong = nothing imported). Amounts are exact: more
 * decimals than the currency allows are refused, never rounded.
 */
@Injectable()
export class SpendImportsService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(SpendService) private readonly spend: SpendService,
  ) {}

  async upload(company: CompanyContext, body: unknown) {
    const input = objectWithOnly(body, ['fileName', 'content']);
    const fileName = typeof input.fileName === 'string' ? input.fileName.trim().split(/[\\/]/).pop()!.slice(0, 255) : '';
    if (!fileName) throw ApiError.invalidFields([{ field: 'fileName', code: 'field_required' }]);
    if (typeof input.content !== 'string' || !input.content) throw ApiError.invalidFields([{ field: 'content', code: 'field_required' }]);
    const data = Buffer.from(input.content, 'base64');
    if (data.length > MAX_FILE_MB * 1024 * 1024) throw new ApiError(400, 'import_file_too_large');
    if (!data.length) throw new ApiError(400, 'import_no_header');
    const format = formatOf(data, fileName);
    const sheet = await readSheet(data, format);
    if (sheet.rows.length > 5000) throw new ApiError(400, 'import_too_many_rows');
    const suggested: Record<string, string> = {};
    for (const heading of sheet.headings) {
      const target = SPEND_IMPORT_TARGETS.find((key) => ALIASES[key].includes(fold(heading)) && !Object.values(suggested).includes(key));
      if (target) suggested[heading] = target;
    }
    return this.database.inTenant(company.tenantId, async (client) => {
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO spend.imports (file_name, format, headings, row_count, rows, mapping, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
        [fileName, format, sheet.headings, sheet.rows.length, JSON.stringify(sheet.rows), JSON.stringify(suggested), company.userId],
      );
      return { id: rows[0]!.id, fileName, headings: sheet.headings, rowCount: sheet.rows.length, sampleRows: sheet.rows.slice(0, 5).map((row) => sheet.headings.map((_, index) => row.cells[index] ?? '')), suggested, targets: SPEND_IMPORT_TARGETS };
    });
  }

  preview(company: CompanyContext, id: string, body: unknown, language: Language) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const draft = await this.draft(client, id);
      const mapping = this.readMapping(body, draft);
      return { id, ...(await this.check(client, draft, mapping, language)).summary };
    });
  }

  commit(company: CompanyContext, id: string, body: unknown, language: Language) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const draft = await this.draft(client, id, true);
      const mapping = this.readMapping(body, draft);
      const { summary, planned } = await this.check(client, draft, mapping, language);
      if (summary.errors.length) throw new ApiError(400, 'import_has_errors', [], {}, { errors: summary.errors.slice(0, 50), errorCount: summary.errors.length });
      for (const values of planned) await this.spend.insertEntry(client, company, values, id);
      await client.query(`UPDATE spend.imports SET status = 'done', mapping = $2, created_count = $3, committed_at = now() WHERE id = $1`, [id, JSON.stringify(mapping), planned.length]);
      await this.audit.record(client, { action: 'import', record: { type: 'spend_import', id, label: draft.file_name }, after: { entries: planned.length, total: summary.total } });
      return { id, created: planned.length, total: summary.total, currency: summary.currency };
    });
  }

  private async draft(client: pg.PoolClient, id: string, lock = false): Promise<ImportRow> {
    if (!isUuid(id)) throw ApiError.notFound();
    const { rows } = await client.query<ImportRow>(`SELECT * FROM spend.imports WHERE id = $1${lock ? ' FOR UPDATE' : ''}`, [id]);
    if (!rows[0]) throw ApiError.notFound();
    if (rows[0].status !== 'draft') throw new ApiError(409, 'import_not_draft');
    return rows[0];
  }

  private readMapping(body: unknown, draft: ImportRow): Record<string, Target> {
    const input = objectWithOnly(body ?? {}, ['mapping']);
    const raw = input.mapping === undefined ? draft.mapping : input.mapping;
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw ApiError.invalidFields([{ field: 'mapping', code: 'field_invalid' }]);
    const mapping: Record<string, Target> = {};
    const used = new Set<string>();
    for (const [heading, target] of Object.entries(raw)) {
      if (target === '' || target === null) continue;
      if (!draft.headings.includes(heading) || !(SPEND_IMPORT_TARGETS as readonly unknown[]).includes(target) || used.has(target as string)) {
        throw ApiError.invalidFields([{ field: `mapping.${heading}`, code: 'invalid_choice' }]);
      }
      used.add(target as string);
      mapping[heading] = target as Target;
    }
    const missing = (['date', 'amount', 'vendor'] as const).filter((target) => !used.has(target));
    if (missing.length) throw ApiError.invalidFields(missing.map((target) => ({ field: `mapping.${target}`, code: 'field_required' as const })));
    return mapping;
  }

  private async check(client: pg.PoolClient, draft: ImportRow, mapping: Record<string, Target>, language: Language) {
    const info = await this.spend.company(client);
    const targets = await this.spend.targets(client);
    const column = Object.fromEntries(Object.entries(mapping).map(([heading, target]) => [target, draft.headings.indexOf(heading)])) as Partial<Record<Target, number>>;
    const errors: { row: number; column: string | null; code: string; message: string }[] = [];
    const planned: Record<string, unknown>[] = [];
    for (const row of draft.rows) {
      const cell = (target: Target) => (column[target] === undefined ? '' : (row.cells[column[target]!] ?? '').trim());
      const body: Record<string, unknown> = { date: cell('date'), amount: cell('amount'), vendor: cell('vendor'), description: cell('description') || null };
      const channel = cell('channel').toLowerCase();
      if (channel) body.channel = channel;
      const status = cell('status');
      if (status) body.status = STATUS_WORDS[fold(status)] ?? status;
      const line = cell('budgetLine').toLowerCase();
      const target = line ? targets.find((item) => item.code === line) : null;
      body.planId = target?.planId ?? null;
      body.slotId = target?.slotId ?? null;
      if (cell('originalCurrency')) {
        body.originalCurrency = cell('originalCurrency').toUpperCase();
        body.originalAmount = cell('originalAmount') || null;
        body.rateNote = cell('rateNote') || null;
      }
      const { values, problems } = await this.spend.readEntry(client, body, info.currency, false);
      if (line && !target) problems.push({ field: 'budgetLine', code: 'invalid_choice' });
      for (const problem of problems) {
        const heading = Object.entries(mapping).find(([, mapped]) => mapped === (problem.field === 'slotId' ? 'budgetLine' : problem.field))?.[0] ?? null;
        errors.push({ row: row.row, column: heading, code: problem.code, message: isErrorCode(problem.code) ? messageIn(problem.code, language) : problem.code });
      }
      if (!problems.length) planned.push({ ...values, currency: info.currency });
    }
    const total = sum(planned.map((values) => String(values.amount)));
    return {
      summary: { rows: draft.rows.length, valid: planned.length, total, currency: info.currency, untagged: planned.filter((values) => values.plan_id === null).length, errors: errors.slice(0, 200), errorCount: errors.length },
      planned,
    };
  }
}
