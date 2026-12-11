import { Body, Controller, Delete, Get, Inject, Param, Patch, Post, Query } from '@nestjs/common';
import { type CompanyContext, CurrentCompany, RequirePermission } from '../identity/session-context.js';
import { AccountsService } from './accounts.service.js';

/** M21-05 Audience › Accounts: contacts:view reads; contacts:edit changes (audited). */
@Controller('accounts')
export class AccountsController {
  constructor(@Inject(AccountsService) private readonly accounts: AccountsService) {}

  @Get()
  @RequirePermission('contacts:view')
  list(@CurrentCompany() company: CompanyContext, @Query() query: Record<string, unknown>) {
    return this.accounts.list(company, query);
  }

  @Get('suggestions')
  @RequirePermission('contacts:view')
  suggestions(@CurrentCompany() company: CompanyContext) {
    return this.accounts.suggestions(company);
  }

  @Get('of-contact/:contactId')
  @RequirePermission('contacts:view')
  ofContact(@CurrentCompany() company: CompanyContext, @Param('contactId') contactId: string) {
    return this.accounts.ofContact(company, contactId);
  }

  @Post()
  @RequirePermission('contacts:edit')
  create(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.accounts.create(company, body);
  }

  @Get(':id')
  @RequirePermission('contacts:view')
  get(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.accounts.get(company, id);
  }

  @Patch(':id')
  @RequirePermission('contacts:edit')
  update(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.accounts.update(company, id, body);
  }

  @Delete(':id')
  @RequirePermission('contacts:edit')
  remove(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.accounts.remove(company, id);
  }

  @Post(':id/members')
  @RequirePermission('contacts:edit')
  addMember(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.accounts.addMember(company, id, body);
  }

  @Patch(':id/members/:contactId')
  @RequirePermission('contacts:edit')
  updateMember(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Param('contactId') contactId: string, @Body() body: unknown) {
    return this.accounts.updateMember(company, id, contactId, body);
  }

  @Delete(':id/members/:contactId')
  @RequirePermission('contacts:edit')
  removeMember(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Param('contactId') contactId: string) {
    return this.accounts.removeMember(company, id, contactId);
  }
}
