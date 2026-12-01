import { Module } from '@nestjs/common';
import { CountryPacksController } from './country-packs.controller.js';
import { CountryPacksService } from './country-packs.service.js';

/** M00-07: country packs (data) and the rules engine that checks every intended send. */
@Module({
  controllers: [CountryPacksController],
  providers: [CountryPacksService],
  exports: [CountryPacksService],
})
export class CountryPacksModule {}
