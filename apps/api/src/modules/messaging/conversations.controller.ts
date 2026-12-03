import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put, Query } from '@nestjs/common';
import { type CompanyContext, CurrentAuth, CurrentCompany, type RequestAuth, RequirePermission } from '../identity/session-context.js';
import { ConversationsService } from './conversations.service.js';

/**
 * M07-04: the shared inbox for WhatsApp and SMS replies. channels:view lists and reads conversations
 * (the words, full numbers and names only with contacts:view; Viewers read only; Agency: their brands
 * only); contacts:edit assigns, notes, tags, closes / reopens and makes leads and tasks; sends:send
 * replies; agents:use asks the Content agent for a draft (the service also needs sends:send).
 */
@Controller('messaging/conversations')
export class ConversationsController {
  constructor(@Inject(ConversationsService) private readonly conversations: ConversationsService) {}

  @Get()
  @RequirePermission('channels:view')
  list(@CurrentCompany() company: CompanyContext, @Query() query: Record<string, unknown>) {
    return this.conversations.list(company, query);
  }

  @Get('team')
  @RequirePermission('contacts:edit')
  team(@CurrentCompany() company: CompanyContext) {
    return this.conversations.team(company);
  }

  @Get(':id')
  @RequirePermission('channels:view')
  get(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.conversations.get(company, id);
  }

  @Post(':id/assign')
  @HttpCode(200)
  @RequirePermission('contacts:edit')
  assign(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.conversations.assign(company, id, body);
  }

  @Post(':id/notes')
  @HttpCode(201)
  @RequirePermission('contacts:edit')
  note(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.conversations.addNote(company, id, body);
  }

  @Put(':id/tags')
  @RequirePermission('contacts:edit')
  tags(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.conversations.setTags(company, id, body);
  }

  @Post(':id/close')
  @HttpCode(200)
  @RequirePermission('contacts:edit')
  close(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.conversations.setStatus(company, id, 'closed');
  }

  @Post(':id/reopen')
  @HttpCode(200)
  @RequirePermission('contacts:edit')
  reopen(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.conversations.setStatus(company, id, 'open');
  }

  @Get(':id/reply-options')
  @RequirePermission('sends:send')
  replyOptions(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.conversations.replyOptions(company, id);
  }

  @Post(':id/reply')
  @HttpCode(200)
  @RequirePermission('sends:send')
  reply(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Param('id') id: string, @Body() body: unknown) {
    return this.conversations.reply(company, id, body, auth.user.language);
  }

  @Post(':id/draft')
  @HttpCode(200)
  @RequirePermission('agents:use')
  draft(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Param('id') id: string, @Body() body: unknown) {
    return this.conversations.draft(company, id, body, auth.user.language);
  }

  @Post(':id/records')
  @HttpCode(201)
  @RequirePermission('contacts:edit')
  record(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.conversations.createRecord(company, id, body);
  }
}
