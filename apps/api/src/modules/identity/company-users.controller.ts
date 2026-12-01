import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { ApiError } from '../../errors/api-error.js';
import { languageFrom } from '../../errors/messages.js';
import { bodyOf } from '../tenant/company-input.js';
import { type Invitation, type InvitationPreview, InvitationsService, type Member, normaliseEmail } from './invitations.service.js';
import { isRoleKey } from './roles.js';
import {
  type CompanyContext,
  CurrentAuth,
  CurrentCompany,
  Public,
  type RequestAuth,
  requireOwner,
} from './session-context.js';

/** The company's people: members, invitations, and the public accept link (M00-04). */
@Controller()
export class CompanyUsersController {
  constructor(@Inject(InvitationsService) private readonly invitations: InvitationsService) {}

  @Get('members')
  async members(@CurrentCompany() company: CompanyContext): Promise<{ items: Member[] }> {
    return { items: await this.invitations.members(company.tenantId) };
  }

  @Get('invitations')
  async pending(@CurrentCompany() company: CompanyContext): Promise<{ items: Invitation[] }> {
    requireOwner(company); // M00-05: replace with permission users:invite
    return { items: await this.invitations.pending(company.tenantId) };
  }

  @Post('invitations')
  invite(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Body() body: unknown): Promise<Invitation> {
    requireOwner(company); // M00-05: replace with permission users:invite
    const input = bodyOf(body);
    const email = normaliseEmail(input.email);
    const problems = [
      ...(email ? [] : [{ field: 'email', code: input.email ? 'invalid_email' : 'field_required' } as const]),
      ...(isRoleKey(input.role) ? [] : [{ field: 'role', code: 'invalid_choice' } as const]),
    ];
    if (problems.length || !email || !isRoleKey(input.role)) throw ApiError.invalidFields(problems);
    return this.invitations.invite(company, email, input.role, auth.user.language);
  }

  @Post('invitations/:id/resend')
  resend(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Param('id') id: string): Promise<Invitation> {
    requireOwner(company); // M00-05: replace with permission users:invite
    return this.invitations.resend(company, id, auth.user.language);
  }

  @Delete('invitations/:id')
  @HttpCode(204)
  cancel(@CurrentCompany() company: CompanyContext, @Param('id') id: string): Promise<void> {
    requireOwner(company); // M00-05: replace with permission users:invite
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
