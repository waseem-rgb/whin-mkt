import { Body, Controller, HttpCode, Inject, Post } from '@nestjs/common';
import { type CompanyContext, CurrentAuth, CurrentCompany, type RequestAuth, RequirePermission } from '../identity/session-context.js';
import { TestIdeasService } from './ideas.service.js';

/** M27-06: AI test ideas (campaigns:edit; suggestions only — nothing is created or started). */
@Controller('experiments/ideas')
export class ExperimentsIdeasController {
  constructor(@Inject(TestIdeasService) private readonly ideas: TestIdeasService) {}

  @Post()
  @HttpCode(200)
  @RequirePermission('campaigns:edit')
  suggest(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Body() body: unknown) {
    return this.ideas.suggest(company, body, auth.user.language);
  }
}
