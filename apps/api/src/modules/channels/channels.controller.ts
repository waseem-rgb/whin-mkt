import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { CLIENT_IP_HEADER } from '../identity/client-ip.js';
import { type CompanyContext, CurrentAuth, CurrentCompany, Public, type RequestAuth, RequirePermission } from '../identity/session-context.js';
import { ChannelMessagesService } from './channel-messages.service.js';
import { ChannelProvidersService, channelOf } from './channel-providers.service.js';
import { RcsService } from './rcs.service.js';
import { VoiceService } from './voice.service.js';
import { MailService } from './mail.service.js';

/**
 * M20-05 (and M20-09, M20-10): the channels kept in channels.* — RCS, voice, direct mail.
 * channels:view reads each brand's set-up (never a key) and its last messages; integrations:manage
 * saves and tests a set-up; sends:send sends a test and (practice only) simulates what the
 * provider would report. The providers' webhooks are public, signed per set-up.
 */
@Controller('channels')
export class ChannelsController {
  constructor(
    @Inject(ChannelProvidersService) private readonly providers: ChannelProvidersService,
    @Inject(ChannelMessagesService) private readonly messages: ChannelMessagesService,
    @Inject(RcsService) private readonly rcs: RcsService,
    @Inject(VoiceService) private readonly voice: VoiceService,
    @Inject(MailService) private readonly mail: MailService,
  ) {}

  @Get(':channel/setup')
  @RequirePermission('channels:view')
  list(@CurrentCompany() company: CompanyContext, @Param('channel') channel: string) {
    return this.providers.list(company, channelOf(channel));
  }

  @Put(':channel/setup/:brandId')
  @RequirePermission('integrations:manage')
  save(@CurrentCompany() company: CompanyContext, @Param('channel') channel: string, @Param('brandId') brandId: string, @Body() body: unknown) {
    return this.providers.save(company, channelOf(channel), brandId, body);
  }

  @Post(':channel/setup/:brandId/test')
  @HttpCode(200)
  @RequirePermission('integrations:manage')
  test(@CurrentCompany() company: CompanyContext, @Param('channel') channel: string, @Param('brandId') brandId: string) {
    return this.providers.test(company, channelOf(channel), brandId);
  }

  @Get(':channel/messages')
  @RequirePermission('channels:view')
  recent(@CurrentCompany() company: CompanyContext, @Param('channel') channel: string, @Query('brandId') brandId?: string) {
    return this.messages.recent(company, channelOf(channel), brandId ?? '');
  }

  @Post('rcs/send-test')
  @RequirePermission('sends:send')
  sendRcs(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Body() body: unknown) {
    return this.rcs.sendTest(company, body, auth.user.language);
  }

  /** M20-09: a test call to one contact (spoken text or a recording, then the menu). */
  @Post('voice/test-call')
  @RequirePermission('sends:send')
  testCall(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Body() body: unknown) {
    return this.voice.testCall(company, body, auth.user.language);
  }

  /** M20-10: a mail piece with this person's merge fields filled in. */
  @Post('mail/preview')
  @HttpCode(200)
  @RequirePermission('sends:send')
  previewMail(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.mail.preview(company, body);
  }

  /** M20-10: a test piece to one contact (address check, guard, Governor, the partner). */
  @Post('mail/send-test')
  @RequirePermission('sends:send')
  sendMail(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Body() body: unknown) {
    return this.mail.sendTest(company, body, auth.user.language);
  }

  /** This computer and the test site only: what the provider would report (delivered, read, a reply…). */
  @Post('messages/:id/simulate')
  @HttpCode(200)
  @RequirePermission('sends:send')
  simulate(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.messages.simulate(company, id, body);
  }
}

/** The providers' webhooks (raw body, any content type: Twilio and Exotel post forms). */
@Controller('channels/webhooks')
export class ChannelWebhooksController {
  constructor(@Inject(ChannelMessagesService) private readonly messages: ChannelMessagesService) {}

  @Public()
  @Post(':providerId')
  @HttpCode(200)
  async receive(@Param('providerId') providerId: string, @Req() request: Request, @Res({ passthrough: true }) response: Response) {
    const raw = Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0);
    const headers: Record<string, string | undefined> = {};
    for (const [name, value] of Object.entries(request.headers)) headers[name] = Array.isArray(value) ? value[0] : value;
    if (typeof request.query.token === 'string' && !headers['x-whin-token']) headers['x-whin-token'] = request.query.token.slice(0, 64);
    // The query string as sent (Twilio signs the full address it called).
    const at = request.originalUrl.indexOf('?');
    headers['x-whin-query'] = at >= 0 ? request.originalUrl.slice(at + 1, at + 1 + 500) : undefined;
    const answer: Record<string, unknown> = await this.messages.receive(providerId, raw, headers, headers[CLIENT_IP_HEADER] ?? null);
    // M20-09: a voice provider asking what to say next gets TwiML.
    if (typeof answer.twiml === 'string') {
      response.type('text/xml');
      return answer.twiml;
    }
    return answer;
  }
}
