import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { ApiError } from '../../errors/api-error.js';
import { languageFrom } from '../../errors/messages.js';
import { bodyOf } from '../tenant/company-input.js';
import { type Invitation, type InvitationPreview, InvitationsService, type Member, normaliseEmail } from './invitations.service.js';
import { isRoleKey } from './roles.js';
import { type CompanyContext, CurrentAuth, CurrentCompany, Public, type RequestAuth, RequirePermission } from './session-context.js';

/** `brandIds` when given: a list of ids (checked against the company's brands by the service). */
function brandIdsOf(input: Record<string, unknown>): string[] | undefined {
  const value = input.brandIds;
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > 200 || !value.every((id) => typeof id === 'string')) {
    throw ApiError.invalidFields([{ field: 'brandIds', code: 'invalid_choice' }]);
  }
  return value as string[];
}

/**
 * The company's people: members, invitations, and the public accept link (M00-04). M00-05: who
 * may see them (users:view), invite (users:invite) and change or remove members (users:manage).
 */
@Controller()
export class CompanyUsersController {
  constructor(@Inject(InvitationsService) private readonly invitations: InvitationsService) {}

  @Get('members')
  @RequirePermission('users:view')
  async members(@CurrentCompany() company: CompanyContext): Promise<{ items: Member[] }> {
    return { items: await this.invitations.members(company.tenantId) };
  }

  /** PATCH /v1/members/:userId { role, brandIds? }: brandIds only for Agency (at least one). */
  @Patch('members/:userId')
  @RequirePermission('users:manage')
  changeMember(@CurrentCompany() company: CompanyContext, @Param('userId') userId: string, @Body() body: unknown): Promise<Member> {
    const input = bodyOf(body);
    if (!isRoleKey(input.role)) throw ApiError.invalidFields([{ field: 'role', code: input.role === undefined ? 'field_required' : 'invalid_choice' }]);
    return this.invitations.changeMember(company, userId, input.role, brandIdsOf(input));
  }

  @Delete('members/:userId')
  @RequirePermission('users:manage')
  @HttpCode(204)
  removeMember(@CurrentCompany() company: CompanyContext, @Param('userId') userId: string): Promise<void> {
    return this.invitations.removeMember(company, userId);
  }

  @Get('invitations')
  @RequirePermission('users:invite')
  async pending(@CurrentCompany() company: CompanyContext): Promise<{ items: Invitation[] }> {
    return { items: await this.invitations.pending(company.tenantId) };
  }

  @Post('invitations')
  @RequirePermission('users:invite')
  invite(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Body() body: unknown): Promise<Invitation> {
    const input = bodyOf(body);
    const email = normaliseEmail(input.email);
    const problems = [
      ...(email ? [] : [{ field: 'email', code: input.email ? 'invalid_email' : 'field_required' } as const]),
      ...(isRoleKey(input.role) ? [] : [{ field: 'role', code: 'invalid_choice' } as const]),
    ];
    if (problems.length || !email || !isRoleKey(input.role)) throw ApiError.invalidFields(problems);
    return this.invitations.invite(company, email, input.role, brandIdsOf(input), auth.user.language);
  }

  @Post('invitations/:id/resend')
  @RequirePermission('users:invite')
  resend(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Param('id') id: string): Promise<Invitation> {
    return this.invitations.resend(company, id, auth.user.language);
  }

  @Delete('invitations/:id')
  @RequirePermission('users:invite')
  @HttpCode(204)
  cancel(@CurrentCompany() company: CompanyContext, @Param('id') id: string): Promise<void> {
    return this.invitations.cancel(company.tenantId, id);
  }

  /** Opened from the emailed link, before signing in. */
  @Public()
  @Get('invitation')
  preview(@Query('token') token: string): Promise<InvitationPreview> {
    return this.invitations.preview(token);
  }

  @Public()
  @Post('invitation/accept')
  @HttpCode(200)
  accept(@Body() body: unknown, @Req() request: Request): Promise<{ email: string }> {
    // The new person's language is the one they read the accept page in.
    return this.invitations.accept(bodyOf(body), languageFrom(request.headers['accept-language']));
  }
}
