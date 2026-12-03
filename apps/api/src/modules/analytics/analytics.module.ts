import { Module } from '@nestjs/common';
import { LeadsModule } from '../leads/leads.module.js';
import { AnalyticsController } from './analytics.controller.js';
import { AnalyticsService } from './analytics.service.js';

/** M10-02, M10-03, M10-04: funnel, campaign ROI and attribution (reads M08-10's cohort and costs). */
@Module({ imports: [LeadsModule], controllers: [AnalyticsController], providers: [AnalyticsService] })
export class AnalyticsModule {}
