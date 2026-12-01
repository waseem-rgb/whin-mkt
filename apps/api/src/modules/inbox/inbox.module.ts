import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module.js';
import { InboxController } from './inbox.controller.js';
import { InboxService } from './inbox.service.js';
import { SampleAgentProposalType } from './sample-agent-proposal.js';

/**
 * The Inbox (M00-08). Other modules import InboxModule, register their request types with
 * InboxService.registerType (onModuleInit) and raise requests with InboxService.raise.
 */
@Module({
  imports: [IdentityModule],
  controllers: [InboxController],
  providers: [InboxService, SampleAgentProposalType],
  exports: [InboxService],
})
export class InboxModule {}
