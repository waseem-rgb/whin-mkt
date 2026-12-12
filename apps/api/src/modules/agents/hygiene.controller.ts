import { Body, Controller, Get, Inject, Put } from '@nestjs/common';
import { type CompanyContext, CurrentCompany, RequirePermission } from '../identity/session-context.js';
import { HygieneAgentService } from './hygiene-agent.service.js';

/** M29-05: the Data hygiene agent's counts and the company's stale-consent age. */
@Controller('agents/hygiene')
export class HygieneController {
  constructor(@Inject(HygieneAgentService) private readonly hygiene: HygieneAgentService) {}

  @Get()
  @RequirePermission('agents:use')
  overview(@CurrentCompany() company: CompanyContext) {
    return this.hygiene.overview(company);
  }

  @Put('settings')
  @RequirePermission('agents:configure')
  save(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.hygiene.saveSettings(company, body);
  }
}
