import { Body, Controller, Get, Inject, Param, Put } from '@nestjs/common';
import { type CompanyContext, CurrentCompany, RequirePermission, SignedInOnly } from '../identity/session-context.js';
import { GovernorService, type PersonView } from './governor.service.js';
import { LiveSendingService, type LiveSendingView } from './live-sending.service.js';

/**
 * Settings › Sending (M20): the company's Live sending switch (M20-01) and the Send Governor's
 * rules (M20-11). Every member reads them; channels:live (Owners) flips the switch, company:edit
 * changes the rules. A contact's line on their profile: contacts:view; their time zone: contacts:edit.
 */
@Controller('sending')
export class SendingController {
  constructor(
    @Inject(LiveSendingService) private readonly live: LiveSendingService,
    @Inject(GovernorService) private readonly governor: GovernorService,
  ) {}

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

  /** M20-11: the send rules and the last 7 days of the Governor's decisions. */
  @Get('rules')
  @SignedInOnly()
  rules(@CurrentCompany() company: CompanyContext) {
    return this.governor.view(company);
  }

  /** { enabled, perDay, perWeek, channelPerDay, quietHours: { start, end } | null, dedupHours }. Audited. */
  @Put('rules')
  @RequirePermission('company:edit')
  saveRules(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.governor.save(company, body);
  }

  /** The person's marketing messages in the last 24 hours / 7 days against the caps, and their time zone. */
  @Get('people/:contactId')
  @RequirePermission('contacts:view')
  person(@CurrentCompany() company: CompanyContext, @Param('contactId') contactId: string): Promise<PersonView> {
    return this.governor.person(company, contactId);
  }

  /** { timeZone: IANA name | null }. Audited as a contact change. */
  @Put('people/:contactId/time-zone')
  @RequirePermission('contacts:edit')
  setTimeZone(@CurrentCompany() company: CompanyContext, @Param('contactId') contactId: string, @Body() body: unknown): Promise<PersonView> {
    return this.governor.setTimeZone(company, contactId, body);
  }
}
