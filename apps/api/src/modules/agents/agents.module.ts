import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module.js';
import { AgentPoliciesController } from './agents.controller.js';
import { AgentLoopService } from './loop.service.js';
import { AgentRunsController } from './runs.controller.js';

/**
 * M29 Agents 2: the agent platform (policy engine, typed tools, planner → executor → reviewer
 * loop, simulation, memory) and the Campaign, Optimisation, Research, Data hygiene and
 * Support-to-marketing agents. The policy engine itself lives in AiModule (PolicyService), because
 * the agent runtime checks it on every tool call.
 */
@Module({
  imports: [AiModule],
  controllers: [AgentPoliciesController, AgentRunsController],
  providers: [AgentLoopService],
  exports: [AgentLoopService],
})
export class AgentsModule {}
