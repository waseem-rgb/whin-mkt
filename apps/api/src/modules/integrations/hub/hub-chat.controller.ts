import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Put } from '@nestjs/common';
import { type CompanyContext, CurrentCompany, RequirePermission, SignedInOnly } from '../../identity/session-context.js';
import { HubChatService } from './hub-chat.service.js';

/**
 * M22-08 Slack and Teams. The channel and alerts need integrations:manage; any member of the
 * company may link (and unlink) their own chat account; seeing who is linked needs integrations:view
 * (checked in the service: without it, a person sees only their own link).
 */
@Controller('connectors')
export class HubChatController {
  constructor(@Inject(HubChatService) private readonly chat: HubChatService) {}

  @Get(':provider/chat')
  @SignedInOnly()
  view(@CurrentCompany() company: CompanyContext, @Param('provider') provider: string) {
    return this.chat.view(company, provider);
  }

  @Put(':provider/chat/settings')
  @RequirePermission('integrations:manage')
  settings(@CurrentCompany() company: CompanyContext, @Param('provider') provider: string, @Body() body: unknown) {
    return this.chat.saveSettings(company, provider, body);
  }

  @Post(':provider/chat/link-code')
  @SignedInOnly()
  @HttpCode(200)
  linkCode(@CurrentCompany() company: CompanyContext, @Param('provider') provider: string) {
    return this.chat.linkCode(company, provider);
  }

  @Delete(':provider/chat/links/:id')
  @SignedInOnly()
  unlink(@CurrentCompany() company: CompanyContext, @Param('provider') provider: string, @Param('id') id: string) {
    return this.chat.unlink(company, provider, id);
  }

  @Post(':provider/chat/alerts-now')
  @RequirePermission('integrations:manage')
  @HttpCode(200)
  alertsNow(@CurrentCompany() company: CompanyContext, @Param('provider') provider: string) {
    return this.chat.deliverNow(company, provider);
  }

  /** Mock only: a chat user types or clicks in the practice workspace. */
  @Post(':provider/mock/chat')
  @RequirePermission('integrations:manage')
  @HttpCode(200)
  simulate(@CurrentCompany() company: CompanyContext, @Param('provider') provider: string, @Body() body: unknown) {
    return this.chat.simulate(company, provider, body);
  }
}
