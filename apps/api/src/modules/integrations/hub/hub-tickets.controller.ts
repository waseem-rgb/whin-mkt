import { Controller, Get, Inject, Param } from '@nestjs/common';
import { type CompanyContext, CurrentCompany, RequirePermission } from '../../identity/session-context.js';
import { HubSupportService } from './hub-support.service.js';

/** M22-05: a person's open support tickets on the contact page (contacts:view, the person's brands). */
@Controller('contacts')
export class HubTicketsController {
  constructor(@Inject(HubSupportService) private readonly support: HubSupportService) {}

  @Get(':id/tickets')
  @RequirePermission('contacts:view')
  tickets(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.support.openTickets(company, id);
  }
}
