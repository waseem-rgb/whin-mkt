import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Put, Query } from '@nestjs/common';
import { type CompanyContext, CurrentAuth, CurrentCompany, type RequestAuth, RequirePermission } from '../identity/session-context.js';
import { AgentMemoryService } from './memory.service.js';

/** M29-10: the agents' memory — brand facts, goals, learnings — and what a run would be given. */
@Controller('agents/memory')
export class AgentMemoryController {
  constructor(@Inject(AgentMemoryService) private readonly memory: AgentMemoryService) {}

  @Get()
  @RequirePermission('agents:use')
  list(@CurrentCompany() company: CompanyContext, @Query() query: Record<string, unknown>) {
    return this.memory.list(company, query);
  }

  @Get('context')
  @RequirePermission('agents:use')
  context(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Query() query: Record<string, unknown>) {
    return this.memory.preview(company, query, auth.user.language);
  }

  @Post()
  @RequirePermission('plan:edit')
  create(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.memory.create(company, body);
  }

  @Post('erase')
  @HttpCode(200)
  @RequirePermission('agents:configure')
  erase(@CurrentCompany() company: CompanyContext) {
    return this.memory.eraseAll(company);
  }

  @Put(':id')
  @RequirePermission('plan:edit')
  update(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.memory.update(company, id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermission('plan:edit')
  async remove(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    await this.memory.remove(company, id);
  }
}
