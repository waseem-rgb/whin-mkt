import { Module } from '@nestjs/common';
import { IntegrationsModule } from '../integrations/integrations.module.js';
import { PlanningModule } from '../planning/planning.module.js';
import { FinanceSpendService } from './finance-spend.service.js';
import { SpendImportsService } from './spend-imports.service.js';
import { SpendController } from './spend.controller.js';
import { SpendService } from './spend.service.js';

/**
 * M03-04, M03-03: spend actuals (built in or from WHIN-Finance) and budget lines sent to Finance.
 * Later stories (pacing alerts) use SpendService.totalsByLine(planId, tenantId).
 */
@Module({
  imports: [PlanningModule, IntegrationsModule],
  controllers: [SpendController],
  providers: [SpendService, FinanceSpendService, SpendImportsService],
  exports: [SpendService, FinanceSpendService],
})
export class SpendModule {}
