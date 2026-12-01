import { Module } from '@nestjs/common';
import { ListsController, SegmentsController } from './segments.controller.js';
import { SegmentsService } from './segments.service.js';

/**
 * M01-06: static lists and dynamic segments. Later modules (campaigns, sends, journeys, ads,
 * predictive audiences) import it for SegmentsService.members() / count() / onJoin().
 */
@Module({
  controllers: [SegmentsController, ListsController],
  providers: [SegmentsService],
  exports: [SegmentsService],
})
export class SegmentsModule {}
