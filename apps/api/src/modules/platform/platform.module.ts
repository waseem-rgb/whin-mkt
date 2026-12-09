import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module.js';
import { PlatformAdminGuard } from './platform-admin.guard.js';
import { PlatformController } from './platform.controller.js';
import { PlatformService } from './platform.service.js';

/** The platform admin portal's API (hosted test site): /v1/platform/*, platform admins only. */
@Module({
  imports: [IdentityModule],
  controllers: [PlatformController],
  providers: [PlatformService, PlatformAdminGuard],
})
export class PlatformModule {}
