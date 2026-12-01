import { Body, Controller, Get, HttpCode, Inject, Param, Patch, Post } from '@nestjs/common';
import { ApiError } from '../../errors/api-error.js';
import { objectWithOnly } from '../contacts/contact-input.js';
import { type CompanyContext, CurrentAuth, CurrentCompany, RequirePermission, type RequestAuth, SignedInOnly } from '../identity/session-context.js';
import { AiSettingsService } from './ai-settings.service.js';
import { AgentsService } from './agents.service.js';

/**
 * M02-01, M02-04, M02-05: Settings → AI & agents. Every member reads it (what the agents may do is
 * not secret); only Owners change it (agents:configure). The "Run a test agent" button is for
 * Owners and is a dry run unless they untick it. The run log needs agents:use and shows only the
 * runs the person may see (MF-1: AgentsService.visible).
 */
@Controller('ai')
export class AiController {
  constructor(
    @Inject(AiSettingsService) private readonly settings: AiSettingsService,
    @Inject(AgentsService) private readonly agents: AgentsService,
  ) {}

  @Get('settings')
  @SignedInOnly()
  view(@CurrentCompany() company: CompanyContext) {
    return this.settings.view(company);
  }

  @Patch('settings')
  @RequirePermission('agents:configure')
  update(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.settings.updateCompany(company, body);
  }

  @Patch('agents/:agent')
  @RequirePermission('agents:configure')
  updateAgent(@CurrentCompany() company: CompanyContext, @Param('agent') agent: string, @Body() body: unknown) {
    return this.settings.updateAgent(company, agent, body);
  }

  /** { agent, input, dryRun? (default true) } → the run with its steps. */
  @Post('test-run')
  @HttpCode(200)
  @RequirePermission('agents:configure')
  testRun(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Body() body: unknown) {
    const input = objectWithOnly(body, ['agent', 'input', 'dryRun']);
    if (typeof input.agent !== 'string') throw ApiError.invalidFields([{ field: 'agent', code: 'invalid_choice' }]);
    if (typeof input.input !== 'string') throw ApiError.invalidFields([{ field: 'input', code: 'field_invalid' }]);
    if (input.dryRun !== undefined && typeof input.dryRun !== 'boolean') throw ApiError.invalidFields([{ field: 'dryRun', code: 'field_invalid' }]);
    return this.agents.run({ agent: input.agent, company, input: input.input, dryRun: input.dryRun ?? true, language: auth.user.language });
  }

  @Get('runs')
  @RequirePermission('agents:use')
  runs(@CurrentCompany() company: CompanyContext) {
    return this.agents.recent(company);
  }

  @Get('runs/:id')
  @RequirePermission('agents:use')
  run(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.agents.get(company, id);
  }
}
