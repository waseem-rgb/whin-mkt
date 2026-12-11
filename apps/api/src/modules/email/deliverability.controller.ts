import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put } from '@nestjs/common';
import { type CompanyContext, CurrentCompany, RequirePermission } from '../identity/session-context.js';
import { DeliverabilityService } from './deliverability.service.js';

/**
 * Settings › Sending › Deliverability (M20-14): rates, warm-up, reputation and the promotional
 * pause per brand. channels:view reads it; integrations:manage resumes, sets the IP pool, checks now
 * and (practice only) simulates provider events.
 */
@Controller('sending/deliverability')
export class DeliverabilityController {
  constructor(@Inject(DeliverabilityService) private readonly deliverability: DeliverabilityService) {}

  @Get()
  @RequirePermission('channels:view')
  overview(@CurrentCompany() company: CompanyContext) {
    return this.deliverability.overview(company);
  }

  @Post('check')
  @HttpCode(200)
  @RequirePermission('integrations:manage')
  async check(@CurrentCompany() company: CompanyContext) {
    await this.deliverability.check(company.tenantId);
    return this.deliverability.overview(company);
  }

  @Post(':configId/resume')
  @HttpCode(200)
  @RequirePermission('integrations:manage')
  resume(@CurrentCompany() company: CompanyContext, @Param('configId') configId: string) {
    return this.deliverability.resume(company, configId);
  }

  @Put(':configId/ip')
  @RequirePermission('integrations:manage')
  setIp(@CurrentCompany() company: CompanyContext, @Param('configId') configId: string, @Body() body: unknown) {
    return this.deliverability.setIpPool(company, configId, body);
  }

  @Post(':configId/simulate')
  @HttpCode(200)
  @RequirePermission('integrations:manage')
  simulate(@CurrentCompany() company: CompanyContext, @Param('configId') configId: string, @Body() body: unknown) {
    return this.deliverability.simulate(company, configId, body);
  }
}
