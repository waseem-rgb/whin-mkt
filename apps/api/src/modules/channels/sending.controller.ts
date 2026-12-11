import { Body, Controller, Get, Inject, Put } from '@nestjs/common';
import { type CompanyContext, CurrentCompany, RequirePermission, SignedInOnly } from '../identity/session-context.js';
import { LiveSendingService, type LiveSendingView } from './live-sending.service.js';

/**
 * Settings › Sending (M20): the company's Live sending switch (M20-01). Every member reads it; only
 * channels:live (Owners) changes it.
 */
@Controller('sending')
export class SendingController {
  constructor(@Inject(LiveSendingService) private readonly live: LiveSendingService) {}

  @Get('live')
  @SignedInOnly()
  liveView(@CurrentCompany() company: CompanyContext): Promise<LiveSendingView> {
    return this.live.view(company);
  }

  /** { on: boolean, confirm?: the company name (to switch on) }. Audited. */
  @Put('live')
  @RequirePermission('channels:live')
  setLive(@CurrentCompany() company: CompanyContext, @Body() body: unknown): Promise<LiveSendingView> {
    return this.live.set(company, body);
  }
}
