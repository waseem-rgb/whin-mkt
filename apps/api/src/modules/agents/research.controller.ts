import { Controller, Delete, Get, HttpCode, Inject, Param } from '@nestjs/common';
import { type CompanyContext, CurrentCompany, RequirePermission } from '../identity/session-context.js';
import { ResearchAgentService } from './research-agent.service.js';

/** M29-03: the research briefs the Research agent saved (practice data). */
@Controller('agents/research/briefs')
export class ResearchBriefsController {
  constructor(@Inject(ResearchAgentService) private readonly research: ResearchAgentService) {}

  @Get()
  @RequirePermission('agents:use')
  list(@CurrentCompany() company: CompanyContext) {
    return this.research.list(company);
  }

  @Get(':id')
  @RequirePermission('agents:use')
  get(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.research.get(company, id);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermission('plan:edit')
  async remove(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    await this.research.remove(company, id);
  }
}
