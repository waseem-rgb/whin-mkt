import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { ContactsModule } from '../contacts/contacts.module.js';
import { CountryPacksModule } from '../country-packs/country-packs.module.js';
import { InboxModule } from '../inbox/inbox.module.js';
import { SegmentsModule } from '../segments/segments.module.js';
import { AI_CONFIG, aiConfigFromEnv } from './ai-config.js';
import { AiController } from './ai.controller.js';
import { AiGateway } from './ai-gateway.js';
import { AiProviderHolder } from './ai-provider-holder.js';
import { AiSettingsService } from './ai-settings.service.js';
import { AgentsService } from './agents.service.js';
import { SegmentDraftController, SegmentDraftService } from './segment-draft.service.js';
import { BuiltinTools } from './builtin-tools.js';
import { ToolRegistry } from './tool-registry.js';
import { ContactTagSuggestions } from './contact-tag-suggestions.js';
import { CopilotController, SuggestionsController } from './copilot.controller.js';
import { CopilotService } from './copilot.service.js';
import { SuggestionTargets } from './suggestion-targets.js';
import { SuggestionsService } from './suggestions.service.js';
import { BrandVoiceController, BrandVoiceService } from './brand-voice.service.js';
import { PolicyService } from './policy.service.js';

/**
 * M02-01 AI gateway, M02-04 agent runtime and tools, M02-05 guardrails and autonomy settings.
 * Later modules inject AiGateway (one model call) or AgentsService (an agent run) and register
 * their own tools with ToolRegistry.register (onModuleInit).
 */
@Module({
  imports: [AuditModule, InboxModule, ContactsModule, SegmentsModule, CountryPacksModule],
  // M02-02 copilot, M02-03 AI suggestions (chips).
  controllers: [AiController, CopilotController, SuggestionsController, SegmentDraftController, /* M02-06 */ BrandVoiceController],
  providers: [{ provide: AI_CONFIG, useFactory: () => aiConfigFromEnv() }, AiProviderHolder, AiSettingsService, AiGateway, ToolRegistry, AgentsService, BuiltinTools, CopilotService, SuggestionTargets, SuggestionsService, ContactTagSuggestions, SegmentDraftService, BrandVoiceService, /* M29-07 */ PolicyService],
  exports: [AiGateway, AgentsService, ToolRegistry, AiSettingsService, SuggestionTargets, SuggestionsService, BrandVoiceService, PolicyService],
})
export class AiModule {}
