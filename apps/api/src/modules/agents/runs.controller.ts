import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put, Query } from '@nestjs/common';
import { actionTypeOf } from '../ai/action-policy.js';
import { AGENTS, type AgentKey } from '../ai/agents.js';
import { ToolRegistry } from '../ai/tool-registry.js';
import { type CompanyContext, CurrentAuth, CurrentCompany, type RequestAuth, RequirePermission } from '../identity/session-context.js';
import { AgentLoopService } from './loop.service.js';

/**
 * M29-08: the typed tool catalogue, agent loop runs (plan → steps → review), undo; M29-09:
 * simulation and "run for real". agents:use for all; who sees whose runs and who may undo is
 * checked in the service.
 */
@Controller('agents')
export class AgentRunsController {
  constructor(
    @Inject(AgentLoopService) private readonly loop: AgentLoopService,
    @Inject(ToolRegistry) private readonly registry: ToolRegistry,
  ) {}

  /** GET /v1/agents/tools: every registered tool, typed. */
  @Get('tools')
  @RequirePermission('agents:use')
  tools() {
    return {
      items: this.registry.all().map((tool) => ({
        name: tool.name,
        description: tool.description,
        kind: tool.kind,
        actionType: actionTypeOf(tool),
        permission: tool.permission,
        agents: tool.agentScope.map((agent: AgentKey) => ({ key: agent, name: AGENTS[agent].name })),
        limits: tool.limits ?? null,
        inputSchema: tool.inputSchema,
        outputSchema: tool.outputSchema ?? null,
        undoable: Boolean(tool.undo),
        preview: Boolean(tool.preview),
      })),
    };
  }

  /** GET /v1/agents/loops: the agents that can run, with their forms (M29-09). */
  @Get('loops')
  @RequirePermission('agents:use')
  loops(@CurrentCompany() company: CompanyContext) {
    return this.loop.loops(company);
  }

  @Get('runs')
  @RequirePermission('agents:use')
  runs(@CurrentCompany() company: CompanyContext, @Query() query: Record<string, unknown>) {
    return this.loop.list(company, query);
  }

  @Get('runs/:id')
  @RequirePermission('agents:use')
  run(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.loop.get(company, id);
  }

  @Post('runs/:id/steps/:seq/undo')
  @HttpCode(200)
  @RequirePermission('agents:use')
  undo(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Param('seq') seq: string) {
    return this.loop.undo(company, id, seq);
  }

  @Post('runs/:id/run-for-real')
  @HttpCode(200)
  @RequirePermission('agents:use')
  forReal(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Param('id') id: string) {
    return this.loop.runForReal(company, id, auth.user.language);
  }

  /** PUT /v1/agents/:agent/schedule { enabled, everyHours } (M29-02; agents:configure, checked in the service). */
  @Put(':agent/schedule')
  @RequirePermission('agents:use')
  schedule(@CurrentCompany() company: CompanyContext, @Param('agent') agent: string, @Body() body: unknown) {
    return this.loop.setSchedule(company, agent, body);
  }

  /** POST /v1/agents/:agent/runs { params, simulation }: a run of one agent of the team. */
  @Post(':agent/runs')
  @HttpCode(200)
  @RequirePermission('agents:use')
  start(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Param('agent') agent: string, @Body() body: unknown) {
    return this.loop.start(company, agent, body, auth.user.language);
  }
}
