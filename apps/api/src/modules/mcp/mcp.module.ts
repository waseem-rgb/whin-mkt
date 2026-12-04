import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module.js';
import { AuditModule } from '../audit/audit.module.js';
import { CampaignsModule } from '../campaigns/campaigns.module.js';
import { SegmentsModule } from '../segments/segments.module.js';
import { AssistantTokensService } from './assistant-tokens.service.js';
import { AssistantTokensController, McpController } from './mcp.controller.js';
import { McpService } from './mcp.service.js';
import { McpTools } from './mcp-tools.js';

/**
 * M17-04 MCP server: per-person assistant tokens (Settings → Assistants) and the MCP endpoint, whose
 * tools are the agent runtime's registered tools for the "Assistant (via MCP)" agent.
 */
@Module({
  imports: [AiModule, AuditModule, CampaignsModule, SegmentsModule],
  controllers: [AssistantTokensController, McpController],
  providers: [AssistantTokensService, McpService, McpTools],
})
export class McpModule {}
