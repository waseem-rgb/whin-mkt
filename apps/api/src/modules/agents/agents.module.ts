import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module.js';
import { AdsModule } from '../ads/ads.module.js';
import { ContentModule } from '../content/content.module.js';
import { JourneysModule } from '../journeys/journeys.module.js';
import { StudioModule } from '../studio/studio.module.js';
import { CampaignAgentService } from './campaign-agent.service.js';
import { OptimiserAgentService } from './optimiser-agent.service.js';
import { ResearchBriefsController } from './research.controller.js';
import { ResearchAgentService } from './research-agent.service.js';
import { HygieneController } from './hygiene.controller.js';
import { HygieneAgentService } from './hygiene-agent.service.js';
import { SupportAgentService } from './support-agent.service.js';
import { ContactsModule } from '../contacts/contacts.module.js';
import { AgentPoliciesController } from './agents.controller.js';
import { AgentLoopService } from './loop.service.js';
import { AgentMemoryController } from './memory.controller.js';
import { AgentMemoryService } from './memory.service.js';
import { AgentRunsController } from './runs.controller.js';

/**
 * M29 Agents 2: the agent platform (policy engine, typed tools, planner → executor → reviewer
 * loop, simulation, memory) and the Campaign, Optimisation, Research, Data hygiene and
 * Support-to-marketing agents. The policy engine itself lives in AiModule (PolicyService), because
 * the agent runtime checks it on every tool call.
 */
@Module({
  imports: [AiModule, StudioModule, ContentModule, JourneysModule, AdsModule, ContactsModule],
  controllers: [AgentPoliciesController, AgentRunsController, AgentMemoryController, ResearchBriefsController, HygieneController],
  providers: [AgentLoopService, AgentMemoryService, /* M29-01 */ CampaignAgentService, /* M29-02 */ OptimiserAgentService, /* M29-03 */ ResearchAgentService, /* M29-05 */ HygieneAgentService, /* M29-06 */ SupportAgentService],
  exports: [AgentLoopService, AgentMemoryService],
})
export class AgentsModule {}
