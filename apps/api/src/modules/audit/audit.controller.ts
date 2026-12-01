import { Controller, Get, Inject, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { type CompanyContext, CurrentAuth, CurrentCompany, type RequestAuth, RequirePermission } from '../identity/session-context.js';
import { auditCsv } from './audit-csv.js';
import { type AuditFilter, type AuditPage, AuditService, MAX_PAGE } from './audit.service.js';

type FilterQuery = Partial<Record<keyof AuditFilter | 'limit' | 'cursor', string>>;

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CODE = /^[a-z][a-z_]{0,39}$/;

/** Settings → Audit log (M00-09): read-only, the open company's entries only. */
@Controller('audit')
export class AuditController {
  constructor(@Inject(AuditService) private readonly audit: AuditService) {}

  /** GET /v1/audit?actorId=…&recordType=brand&recordId=…&action=update&from=2026-12-01&to=2026-12-31&cursor=…&limit=50 */
  @Get()
  @RequirePermission('audit:view')
  list(@CurrentCompany() company: CompanyContext, @Query() query: FilterQuery): Promise<AuditPage> {
    const limit = query.limit === undefined ? undefined : Number(query.limit);
    if (limit !== undefined && !(Number.isInteger(limit) && limit >= 1 && limit <= MAX_PAGE)) {
      throw ApiError.invalidFields([{ field: 'limit', code: 'field_invalid' }]);
    }
    return this.audit.list(company.tenantId, parseFilter(query), { limit, cursor: query.cursor || undefined });
  }

  /** The people who appear in the log, for the "Who" filter. */
  @Get('actors')
  @RequirePermission('audit:view')
  async actors(@CurrentCompany() company: CompanyContext): Promise<{ items: { id: string; name: string }[] }> {
    return { items: await this.audit.actors(company.tenantId) };
  }

  /**
   * GET /v1/audit/export.csv?…the same filters…: UTF-8 with a byte order mark, headers in the
   * person's own app language. At most MAX_EXPORT_ROWS rows: when there were more, the answer
   * carries `X-Audit-Truncated: true`. The export is logged.
   */
  @Get('export.csv')
  @RequirePermission('audit:view')
  async export(
    @CurrentCompany() company: CompanyContext,
    @CurrentAuth() auth: RequestAuth,
    @Query() query: FilterQuery,
    @Res({ passthrough: true }) response: Response,
  ): Promise<string> {
    const { entries, timeZone, today, truncated } = await this.audit.export(company.tenantId, parseFilter(query));
    response.setHeader('Content-Type', 'text/csv; charset=utf-8');
    response.setHeader('Content-Disposition', `attachment; filename="audit-log-${today}.csv"`);
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Audit-Truncated', String(truncated));
    return auditCsv(entries, auth.user.language, timeZone);
  }
}

/** A real day: "2026-02-30" is refused (it must come back from the calendar unchanged). */
function isCalendarDate(value: string): boolean {
  if (!DATE.test(value)) return false;
  const time = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === value;
}

export function parseFilter(query: FilterQuery): AuditFilter {
  const problems: FieldProblem[] = [];
  const filter: AuditFilter = {};
  for (const field of ['from', 'to'] as const) {
    const value = query[field];
    if (!value) continue;
    if (!isCalendarDate(value)) problems.push({ field, code: 'field_invalid' });
    else filter[field] = value;
  }
  if (filter.from && filter.to && filter.from > filter.to) problems.push({ field: 'to', code: 'date_range_reversed' });
  if (query.actorId) {
    if (UUID.test(query.actorId)) filter.actorId = query.actorId;
    else problems.push({ field: 'actorId', code: 'field_invalid' });
  }
  for (const field of ['action', 'recordType'] as const) {
    const value = query[field];
    if (!value) continue;
    if (CODE.test(value)) filter[field] = value;
    else problems.push({ field, code: 'invalid_choice' });
  }
  if (query.recordId) {
    if (query.recordId.length <= 100) filter.recordId = query.recordId;
    else problems.push({ field: 'recordId', code: 'field_too_long' });
  }
  if (problems.length) throw ApiError.invalidFields(problems);
  return filter;
}
