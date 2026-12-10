import { Global, Module } from '@nestjs/common';
import { CountryPacksModule } from '../modules/country-packs/country-packs.module.js';
import { EventLogService } from './eventlog.service.js';

/** M19-03: the event log (publish, subscribers, delivery loop, erasure and retention). */
@Global()
@Module({ imports: [CountryPacksModule], providers: [EventLogService], exports: [EventLogService] })
export class EventLogModule {}
