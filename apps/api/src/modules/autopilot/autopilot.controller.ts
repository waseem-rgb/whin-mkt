import { Body, Controller, Get, HttpCode, Inject, Param, Patch, Post, Put } from '@nestjs/common';
import { type CompanyContext, CurrentAuth, CurrentCompany, type RequestAuth, RequirePermission, SignedInOnly } from '../identity/session-context.js';
import { AutopilotService } from './autopilot.service.js';
import { ScoresService } from './scores.service.js';
import { SendTimesService } from './send-times.service.js';

/**
 * M17-01 Autopilot: everyone sets their own mode; autopilot:view reads the weekly plan and its
 * outcome; autopilot:decide (with approvals:decide, checked by the Inbox) approves, edits, skips
 * and undoes; autopilot:configure sets the company default, the plan day and the kill switch.
 */
@Controller('autopilot')
export class AutopilotController {
  constructor(@Inject(AutopilotService) private readonly autopilot: AutopilotService) {}

  @Get('mode')
  @SignedInOnly()
  mode(@CurrentCompany() company: CompanyContext) {
    return this.autopilot.mode(company);
  }

  @Put('mode')
  @SignedInOnly()
  setMode(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.autopilot.setMode(company, body);
  }

  @Get()
  @RequirePermission('autopilot:view')
  view(@CurrentCompany() company: CompanyContext) {
    return this.autopilot.view(company);
  }

  @Patch('settings')
  @RequirePermission('autopilot:configure')
  settings(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.autopilot.updateSettings(company, body);
  }

  @Post('pause')
  @HttpCode(200)
  @RequirePermission('autopilot:configure')
  pause(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.autopilot.setPaused(company, body);
  }

  @Post('plan')
  @HttpCode(200)
  @RequirePermission('autopilot:configure')
  prepare(@CurrentCompany() company: CompanyContext) {
    return this.autopilot.prepareNow(company);
  }

  @Post('plans/:id/outcome')
  @HttpCode(200)
  @RequirePermission('autopilot:configure')
  outcome(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.autopilot.outcomeNow(company, id);
  }

  @Put('proposals/:id')
  @RequirePermission('autopilot:decide')
  edit(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.autopilot.edit(company, id, body);
  }

  @Post('proposals/:id/approve')
  @HttpCode(200)
  @RequirePermission('autopilot:decide')
  approve(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Param('id') id: string) {
    return this.autopilot.approve(company, id, auth.user.language);
  }

  @Post('proposals/:id/skip')
  @HttpCode(200)
  @RequirePermission('autopilot:decide')
  skip(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Param('id') id: string, @Body() body: unknown) {
    return this.autopilot.skip(company, id, body, auth.user.language);
  }

  @Post('proposals/:id/undo')
  @HttpCode(200)
  @RequirePermission('autopilot:decide')
  undo(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.autopilot.undo(company, id);
  }
}

/** M17-02: send-time optimisation — figures for analytics:view, one person's best time for contacts:view. */
@Controller('send-times')
export class SendTimesController {
  constructor(@Inject(SendTimesService) private readonly sendTimes: SendTimesService) {}

  @Get()
  @RequirePermission('analytics:view')
  overview(@CurrentCompany() company: CompanyContext) {
    return this.sendTimes.overview(company);
  }

  @Patch('settings')
  @RequirePermission('autopilot:configure')
  settings(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.sendTimes.updateSettings(company, body);
  }

  @Get('contacts/:id')
  @RequirePermission('contacts:view')
  ofContact(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.sendTimes.ofContact(company, id);
  }
}

/** M17-03: predicted scores — scores:view reads (names with contacts:view), scores:train retrains. */
@Controller('scores')
export class ScoresController {
  constructor(@Inject(ScoresService) private readonly scores: ScoresService) {}

  @Get()
  @RequirePermission('scores:view')
  overview(@CurrentCompany() company: CompanyContext) {
    return this.scores.overview(company);
  }

  @Post('train')
  @HttpCode(200)
  @RequirePermission('scores:train')
  train(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.scores.trainNow(company, body);
  }

  @Post('segments')
  @RequirePermission('scores:view')
  segments(@CurrentCompany() company: CompanyContext) {
    return this.scores.makeSegments(company);
  }

  @Get('contacts/:id')
  @RequirePermission('scores:view')
  ofContact(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.scores.ofContact(company, id);
  }
}
