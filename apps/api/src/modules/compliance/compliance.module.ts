import { Module } from '@nestjs/common';
import { CountryPacksModule } from '../country-packs/country-packs.module.js';
import { SegmentsModule } from '../segments/segments.module.js';
import { ComplianceGuardService } from './compliance-guard.service.js';
import { ComplianceController } from './compliance.controller.js';
import { DND_REGISTRY, MockDndRegistry } from './dnd-registry.js';

/**
 * M07-08: the Compliance guard every channel calls (email's sending gate, WhatsApp / SMS sends).
 * The DND / DNCR registry is the mock list until a real scrubbing connection is chosen (WD-41).
 */
@Module({
  imports: [CountryPacksModule, SegmentsModule],
  controllers: [ComplianceController],
  providers: [ComplianceGuardService, { provide: DND_REGISTRY, useFactory: () => new MockDndRegistry() }],
  exports: [ComplianceGuardService, DND_REGISTRY],
})
export class ComplianceModule {}
