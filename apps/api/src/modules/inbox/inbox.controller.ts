import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query } from '@nestjs/common';
import { ApiError } from '../../errors/api-error.js';
import { type CompanyContext, CurrentAuth, CurrentCompany, type RequestAuth, RequirePermission, SignedInOnly } from '../identity/session-context.js';
import { REQUEST_STATUSES, type RequestStatus, TYPE_CODE } from './inbox-types.js';
import { type InboxDetail, type InboxPage, type InboxQuery, InboxService, type InboxView } from './inbox.service.js';

const VIEWS: InboxView[] = ['waiting', 'raised', 'all'];

/**
 * The Inbox (M00-08). Any member opens it and sees what waits for them and what they raised;
 * deciding needs `approvals:decide` (and, in the service, the type's permission, limits and
 * "not your own request"); a notice addressed to one person is acknowledged by that person. Withdraw and Resubmit are checked against the requester.
 */
@Controller('inbox')
export class InboxController {
  constructor(@Inject(InboxService) private readonly inbox: InboxService) {}

  /** GET /v1/inbox?view=waiting|raised|all&status=&type=&sort=newest|oldest&limit= */
  @Get()
  @SignedInOnly()
  list(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Query() query: Record<string, string | undefined>): Promise<InboxPage> {
    return this.inbox.list(company, auth.user.language, parseQuery(query));
  }

  /** How many requests wait for my decision (the header and phone tab bar count). */
  @Get('count')
  @SignedInOnly()
  async count(@CurrentCompany() company: CompanyContext): Promise<{ count: number }> {
    return { count: await this.inbox.count(company) };
  }

  /** GET /v1/inbox/last-decision?recordType=&recordId=: the newest request about a record and its last decision (WF review). */
  @Get('last-decision')
  @SignedInOnly()
  lastDecision(@CurrentCompany() company: CompanyContext, @Query('recordType') recordType: string | undefined, @Query('recordId') recordId: string | undefined) {
    return this.inbox.lastDecision(company, recordType, recordId);
  }

  /** "Approve selected": { ids: [...] }, low-risk requests only; the others come back refused. */
  @Post('bulk-approve')
  @HttpCode(200)
  @RequirePermission('approvals:decide')
  bulkApprove(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Body() body: unknown) {
    return this.inbox.bulkApprove(company, auth.user.language, objectWithOnly(body, ['ids']).ids);
  }

  @Get(':id')
  @SignedInOnly()
  get(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Param('id') id: string): Promise<InboxDetail> {
    return this.inbox.get(company, auth.user.language, id);
  }

  /** { comment? } Needs approvals:decide, except a notice addressed to the reader (checked in the service). */
  @Post(':id/approve')
  @HttpCode(200)
  @SignedInOnly()
  approve(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Param('id') id: string, @Body() body: unknown): Promise<InboxDetail> {
    return this.inbox.approve(company, auth.user.language, id, comment(body));
  }

  /** { comment } (required: what to change). */
  @Post(':id/send-back')
  @HttpCode(200)
  @RequirePermission('approvals:decide')
  sendBack(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Param('id') id: string, @Body() body: unknown): Promise<InboxDetail> {
    return this.inbox.sendBack(company, auth.user.language, id, comment(body));
  }

  /** { comment? } */
  @Post(':id/reject')
  @HttpCode(200)
  @RequirePermission('approvals:decide')
  reject(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Param('id') id: string, @Body() body: unknown): Promise<InboxDetail> {
    return this.inbox.reject(company, auth.user.language, id, comment(body));
  }

  /** The requester submits a sent-back request again: { comment? } */
  @Post(':id/resubmit')
  @HttpCode(200)
  @SignedInOnly()
  resubmit(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Param('id') id: string, @Body() body: unknown): Promise<InboxDetail> {
    return this.inbox.resubmit(company, auth.user.language, id, comment(body));
  }

  /** The requester withdraws it: { comment? } */
  @Post(':id/withdraw')
  @HttpCode(200)
  @SignedInOnly()
  withdraw(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Param('id') id: string, @Body() body: unknown): Promise<InboxDetail> {
    return this.inbox.withdraw(company, auth.user.language, id, comment(body));
  }
}

function parseQuery(query: Record<string, string | undefined>): InboxQuery {
  const { view, status, type, sort, limit } = query;
  const problems: { field: string; code: 'invalid_choice' | 'field_invalid' }[] = [];
  if (view && !VIEWS.includes(view as InboxView)) problems.push({ field: 'view', code: 'invalid_choice' });
  if (status && !(REQUEST_STATUSES as readonly string[]).includes(status)) problems.push({ field: 'status', code: 'invalid_choice' });
  if (type && (!TYPE_CODE.test(type) || type.length > 60)) problems.push({ field: 'type', code: 'invalid_choice' });
  if (sort && sort !== 'newest' && sort !== 'oldest') problems.push({ field: 'sort', code: 'invalid_choice' });
  const size = limit ? Number(limit) : undefined;
  if (size !== undefined && !(Number.isInteger(size) && size >= 1 && size <= 200)) problems.push({ field: 'limit', code: 'field_invalid' });
  if (problems.length) throw ApiError.invalidFields(problems);
  return {
    view: (view || undefined) as InboxView | undefined,
    status: (status || undefined) as RequestStatus | undefined,
    type: type || undefined,
    sort: (sort || undefined) as InboxQuery['sort'],
    limit: size,
  };
}

function comment(body: unknown): unknown {
  return objectWithOnly(body ?? {}, ['comment']).comment;
}

/** The body as an object, refusing fields the caller may not set. */
function objectWithOnly(body: unknown, allowed: string[]): Record<string, unknown> {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new ApiError(400, 'bad_request');
  const unknown = Object.keys(body).filter((field) => !allowed.includes(field));
  if (unknown.length) throw ApiError.invalidFields(unknown.map((field) => ({ field, code: 'field_invalid' as const })));
  return body as Record<string, unknown>;
}
