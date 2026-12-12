import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Put } from '@nestjs/common';
import { PolicyService } from '../ai/policy.service.js';
import { type CompanyContext, CurrentCompany, RequirePermission } from '../identity/session-context.js';

/**
 * M29 Agents 2. M29-07: the policy per action type (auto / ask / never, spend line) and the kill
 * switch — agents:use reads, agents:configure (company-wide) changes, checked in the service.
 */
@Controller('agents')
export class AgentPoliciesController {
  constructor(@Inject(PolicyService) private readonly policies: PolicyService) {}

  @Get('policies')
  @RequirePermission('agents:use')
  view(@CurrentCompany() company: CompanyContext) {
    return this.policies.view(company);
  }

  @Put('policies/:type')
  @RequirePermission('agents:configure')
  update(@CurrentCompany() company: CompanyContext, @Param('type') type: string, @Body() body: unknown) {
    return this.policies.update(company, type, body);
  }

  @Delete('policies/:type')
  @RequirePermission('agents:configure')
  reset(@CurrentCompany() company: CompanyContext, @Param('type') type: string) {
    return this.policies.reset(company, type);
  }

  @Post('stop')
  @HttpCode(200)
  @RequirePermission('agents:configure')
  stop(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.policies.setStopped(company, body);
  }
}
