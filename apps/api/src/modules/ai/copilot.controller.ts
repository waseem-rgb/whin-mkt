import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Query } from '@nestjs/common';
import { ApiError } from '../../errors/api-error.js';
import { type CompanyContext, CurrentAuth, CurrentCompany, RequirePermission, type RequestAuth } from '../identity/session-context.js';
import { ContactTagSuggestions } from './contact-tag-suggestions.js';
import { CopilotService } from './copilot.service.js';
import { SuggestionsService } from './suggestions.service.js';

/** M02-02: the WHIN AI copilot (agents:use). Conversations are the person's own. */
@Controller('ai/copilot')
export class CopilotController {
  constructor(@Inject(CopilotService) private readonly copilot: CopilotService) {}

  /** { question, conversationId?, page? } → the conversation and the two new messages. */
  @Post('ask')
  @HttpCode(200)
  @RequirePermission('agents:use')
  ask(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Body() body: unknown) {
    return this.copilot.ask(company, auth.user.language, body);
  }

  @Get('conversations')
  @RequirePermission('agents:use')
  list(@CurrentCompany() company: CompanyContext) {
    return this.copilot.list(company);
  }

  @Get('conversations/:id')
  @RequirePermission('agents:use')
  get(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Param('id') id: string) {
    return this.copilot.get(company, auth.user.language, id);
  }

  @Delete('conversations/:id')
  @HttpCode(204)
  @RequirePermission('agents:use')
  async remove(@CurrentCompany() company: CompanyContext, @Param('id') id: string): Promise<void> {
    await this.copilot.remove(company, id);
  }
}

/** M02-03: AI suggestions (AI chips). Deciding needs the target's own permission (checked in the service). */
@Controller('ai/suggestions')
export class SuggestionsController {
  constructor(
    @Inject(SuggestionsService) private readonly suggestions: SuggestionsService,
    @Inject(ContactTagSuggestions) private readonly contactTags: ContactTagSuggestions,
  ) {}

  @Get()
  @RequirePermission('agents:use')
  list(@CurrentCompany() company: CompanyContext, @Query() query: Record<string, unknown>) {
    return this.suggestions.list(company, query);
  }

  @Post('contact-tags')
  @HttpCode(200)
  @RequirePermission('agents:use')
  suggestTags(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.contactTags.suggest(company, body);
  }

  @Post(':id/:action')
  @HttpCode(200)
  @RequirePermission('agents:use')
  decide(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Param('action') action: string, @Body() body: unknown) {
    if (action !== 'accept' && action !== 'change' && action !== 'dismiss' && action !== 'undo') throw ApiError.notFound();
    return this.suggestions.decide(company, id, action, body);
  }
}
