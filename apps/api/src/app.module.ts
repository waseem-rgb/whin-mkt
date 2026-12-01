import { Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { ConfigModule } from './config.module.js';
import { DatabaseModule } from './database/database.module.js';
import { ApiErrorFilter } from './errors/api-error.filter.js';
import { HealthModule } from './health/health.module.js';
import { IdentityModule } from './modules/identity/identity.module.js';
import { CountryPacksModule } from './modules/country-packs/country-packs.module.js';

// One modular NestJS app (ADR-0001). Each WHIN-MKT module (contacts, campaigns, journeys…)
// becomes a Nest module under src/modules/<name> and is listed here.
@Module({
  imports: [ConfigModule, DatabaseModule, HealthModule, IdentityModule],
import { CountryPacksModule } from './modules/country-packs/country-packs.module.js';
  providers: [{ provide: APP_FILTER, useClass: ApiErrorFilter }],
})
export class AppModule {}
