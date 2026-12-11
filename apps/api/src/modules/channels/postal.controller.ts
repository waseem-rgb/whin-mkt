import { Body, Controller, Get, Inject, Param, Put } from '@nestjs/common';
import { type CompanyContext, CurrentCompany, RequirePermission } from '../identity/session-context.js';
import { MailService } from './mail.service.js';

/** M20-10: a person's postal address (contacts:view reads; contacts:edit changes, audited). */
@Controller('contacts')
export class PostalAddressController {
  constructor(@Inject(MailService) private readonly mail: MailService) {}

  @Get(':id/postal-address')
  @RequirePermission('contacts:view')
  read(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.mail.address(company, id);
  }

  @Put(':id/postal-address')
  @RequirePermission('contacts:edit')
  save(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.mail.saveAddress(company, id, body);
  }
}
