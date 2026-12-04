import { Body, Controller, Get, Headers, HttpCode, Inject, Param, Post, Put, Query, Req, Res, StreamableFile } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Database } from '../../database/database.js';
import { languageFrom } from '../../errors/messages.js';
import { CLIENT_IP_HEADER } from '../identity/client-ip.js';
import { checkLimits } from '../identity/request-limits.js';
import { type CompanyContext, CurrentCompany, Public, RequirePermission } from '../identity/session-context.js';
import { SIGNATURE_HEADER } from '../integrations/webhook-signature.js';
import { CheckInService } from './checkin.service.js';
import { PaymentsService } from './payments.service.js';
import { EventsPublicService } from './events-public.service.js';
import { EventsService } from './events.service.js';

function clientIp(request: Request): string | null {
  const address = request.headers[CLIENT_IP_HEADER];
  return typeof address === 'string' ? address : null;
}

/**
 * M14-01 events: events:view reads (registrants need contacts:view too); events:edit creates,
 * changes, publishes, cancels and cancels registrations; events:manage sets the check-in staff.
 * M14-03 check-in: events:checkin and being on the event's staff (events:manage: every event).
 */
@Controller('events')
export class EventsController {
  constructor(
    @Inject(EventsService) private readonly events: EventsService,
    @Inject(CheckInService) private readonly checkIn: CheckInService,
    @Inject(PaymentsService) private readonly payments: PaymentsService,
  ) {}

  @Get()
  @RequirePermission('events:view')
  list(@CurrentCompany() company: CompanyContext) {
    return this.events.list(company);
  }

  @Get('options')
  @RequirePermission('events:edit')
  options(@CurrentCompany() company: CompanyContext) {
    return this.events.options(company);
  }

  // M14-02: the company details on payment receipts (before ':id').
  @Get('payment-settings')
  @RequirePermission('events:view')
  paymentSettings(@CurrentCompany() company: CompanyContext) {
    return this.payments.settings(company);
  }

  @Put('payment-settings')
  @RequirePermission('events:manage')
  savePaymentSettings(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.payments.saveSettings(company, body);
  }

  @Post()
  @RequirePermission('events:edit')
  create(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.events.create(company, body);
  }

  @Get(':id')
  @RequirePermission('events:view')
  get(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.events.get(company, id);
  }

  @Put(':id')
  @RequirePermission('events:edit')
  update(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.events.update(company, id, body);
  }

  @Post(':id/publish')
  @HttpCode(200)
  @RequirePermission('events:edit')
  publish(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.events.publish(company, id);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @RequirePermission('events:edit')
  cancel(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.events.cancel(company, id);
  }

  // Registrants' names and emails: contacts:view (the service also needs events:view).
  @Get(':id/registrations')
  @RequirePermission('contacts:view')
  registrations(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Query() query: Record<string, unknown>) {
    return this.events.registrations(company, id, query);
  }

  @Post(':id/registrations/:registration/cancel')
  @HttpCode(200)
  @RequirePermission('events:edit')
  cancelRegistration(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Param('registration') registration: string) {
    return this.events.cancelRegistration(company, id, registration);
  }

  // M14-02: ticket types and promo codes (events:edit changes them).
  @Get(':id/tickets')
  @RequirePermission('events:view')
  tickets(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.events.tickets(company, id);
  }

  @Post(':id/ticket-types')
  @RequirePermission('events:edit')
  addTicketType(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.events.saveTicketType(company, id, null, body);
  }

  @Put(':id/ticket-types/:type')
  @RequirePermission('events:edit')
  saveTicketType(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Param('type') type: string, @Body() body: unknown) {
    return this.events.saveTicketType(company, id, type, body);
  }

  @Post(':id/promo-codes')
  @RequirePermission('events:edit')
  addPromo(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.events.savePromo(company, id, null, body);
  }

  @Put(':id/promo-codes/:promo')
  @RequirePermission('events:edit')
  savePromo(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Param('promo') promo: string, @Body() body: unknown) {
    return this.events.savePromo(company, id, promo, body);
  }

  // Buyers are people: contacts:view (the service also needs events:view; totals need budget:view).
  @Get(':id/orders')
  @RequirePermission('contacts:view')
  orders(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.events.orders(company, id);
  }

  @Post(':id/orders/:order/refund')
  @HttpCode(200)
  @RequirePermission('events:manage')
  refund(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Param('order') order: string, @Body() body: unknown) {
    return this.events.refund(company, id, order, body);
  }

  // M14-04: follow-up links and emails, the manual run and online attendance.
  @Put(':id/follow-up')
  @RequirePermission('events:edit')
  saveFollowUp(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.events.saveFollowUp(company, id, body);
  }

  @Post(':id/follow-up/run')
  @HttpCode(200)
  @RequirePermission('events:edit')
  followUpNow(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.events.followUpNow(company, id);
  }

  @Put(':id/registrations/:registration/attendance')
  @RequirePermission('events:edit')
  markAttendance(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Param('registration') registration: string, @Body() body: unknown) {
    return this.events.markAttendance(company, id, registration, body);
  }

  @Get(':id/attendance')
  @RequirePermission('events:view')
  attendance(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.events.attendance(company, id);
  }

  @Put(':id/staff')
  @RequirePermission('events:manage')
  staff(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.events.setStaff(company, id, body);
  }

  @Get(':id/checkin/roster')
  @RequirePermission('events:checkin')
  roster(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Headers('accept-language') acceptLanguage?: string) {
    return this.checkIn.roster(company, id, languageFrom(acceptLanguage));
  }

  @Post(':id/checkin/sync')
  @HttpCode(200)
  @RequirePermission('events:checkin')
  sync(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.checkIn.sync(company, id, body);
  }

  @Post(':id/walk-ins')
  @RequirePermission('events:checkin')
  walkIn(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown, @Headers('accept-language') acceptLanguage?: string) {
    return this.checkIn.walkIn(company, id, body, languageFrom(acceptLanguage));
  }
}

/** M14-01: the public event page and registration. No sign-in: the public key names the event. */
@Controller('public/events')
export class PublicEventsController {
  constructor(
    @Inject(EventsPublicService) private readonly events: EventsPublicService,
    @Inject(Database) private readonly database: Database,
  ) {}

  @Get(':key')
  @Public()
  async page(@Req() request: Request, @Param('key') key: string, @Query('lang') lang?: string) {
    await checkLimits(this.database.pool, [{ key: `event-view:ip:${clientIp(request) ?? 'unknown'}`, max: 300, seconds: 10 * 60 }]);
    return this.events.page(key, lang);
  }

  @Post(':key/register')
  @HttpCode(201)
  @Public()
  async register(@Req() request: Request, @Param('key') key: string, @Body() body: unknown, @Headers('user-agent') userAgent?: string) {
    const ip = clientIp(request);
    // Errors come back in the page's language, whatever the browser says.
    const language = (body as { language?: unknown } | null)?.language;
    if (language === 'en' || language === 'ar' || language === 'hi') request.headers['accept-language'] = language;
    // Per address and per event (WD-64, as forms): a person sends a few; a flood stops here.
    await checkLimits(this.database.pool, [
      { key: `event-register:event:${String(key).slice(0, 48)}`, max: 300, seconds: 10 * 60 },
      { key: `event-register:ip:${ip ?? 'unknown'}`, max: 20, seconds: 10 * 60 },
    ]);
    return this.events.register(key, body, { ip, userAgent: userAgent ?? null });
  }
}

/** M14-01, M14-03: the registrant's own links (ticket, calendar file, cancel) and the WD-89 confirmation. */
@Controller('public')
export class PublicEventTicketsController {
  constructor(
    @Inject(EventsPublicService) private readonly events: EventsPublicService,
    @Inject(Database) private readonly database: Database,
  ) {}

  @Post('event-confirm/:token')
  @HttpCode(200)
  @Public()
  async confirm(@Req() request: Request, @Param('token') token: string, @Headers('user-agent') userAgent?: string) {
    const ip = clientIp(request);
    await checkLimits(this.database.pool, [{ key: `event-confirm:ip:${ip ?? 'unknown'}`, max: 30, seconds: 15 * 60 }]);
    return this.events.confirm(token, { ip, userAgent: userAgent ?? null });
  }

  @Get('event-tickets/:token')
  @Public()
  async ticket(@Req() request: Request, @Param('token') token: string, @Query('lang') lang?: string) {
    await checkLimits(this.database.pool, [{ key: `event-ticket:ip:${clientIp(request) ?? 'unknown'}`, max: 120, seconds: 10 * 60 }]);
    return this.events.ticket(token, lang);
  }

  @Get('event-tickets/:token/calendar.ics')
  @Public()
  async ics(@Req() request: Request, @Param('token') token: string, @Res({ passthrough: true }) response: Response): Promise<string> {
    await checkLimits(this.database.pool, [{ key: `event-ticket:ip:${clientIp(request) ?? 'unknown'}`, max: 120, seconds: 10 * 60 }]);
    const ics = await this.events.ics(token);
    response.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    response.setHeader('Content-Disposition', 'attachment; filename="event.ics"');
    response.setHeader('Cache-Control', 'no-store');
    return ics;
  }

  @Post('event-tickets/:token/pay')
  @HttpCode(200)
  @Public()
  async pay(@Req() request: Request, @Param('token') token: string) {
    await checkLimits(this.database.pool, [{ key: `event-pay:ip:${clientIp(request) ?? 'unknown'}`, max: 30, seconds: 15 * 60 }]);
    return this.events.pay(token);
  }

  @Get('event-tickets/:token/receipt.pdf')
  @Public()
  async receipt(@Req() request: Request, @Param('token') token: string, @Res({ passthrough: true }) response: Response): Promise<StreamableFile> {
    await checkLimits(this.database.pool, [{ key: `event-receipt:ip:${clientIp(request) ?? 'unknown'}`, max: 30, seconds: 15 * 60 }]);
    const { pdf, number } = await this.events.receipt(token);
    response.setHeader('Content-Type', 'application/pdf');
    response.setHeader('Content-Disposition', `attachment; filename="receipt-${number.replace(/[^A-Za-z0-9-]/g, '')}.pdf"`);
    response.setHeader('Cache-Control', 'no-store');
    return new StreamableFile(Buffer.from(pdf));
  }

  @Post('event-tickets/:token/cancel')
  @HttpCode(200)
  @Public()
  async cancel(@Req() request: Request, @Param('token') token: string) {
    await checkLimits(this.database.pool, [{ key: `event-cancel:ip:${clientIp(request) ?? 'unknown'}`, max: 20, seconds: 15 * 60 }]);
    return this.events.cancel(token);
  }
}

/**
 * M14-02: the payment providers' public side. The mock gateway's hosted checkout (its page lives in
 * the web app at /pay/mock/<token>) and its signed webhook; the mock WHIN-Finance payment link page
 * (/pay/finance/<token>). All refused in production (the mocks are local only).
 */
@Controller('public')
export class PublicPaymentsController {
  constructor(
    @Inject(PaymentsService) private readonly payments: PaymentsService,
    @Inject(Database) private readonly database: Database,
  ) {}

  @Get('mock-gateway/checkouts/:token')
  @Public()
  async checkout(@Req() request: Request, @Param('token') token: string) {
    await checkLimits(this.database.pool, [{ key: `mock-checkout:ip:${clientIp(request) ?? 'unknown'}`, max: 120, seconds: 10 * 60 }]);
    return this.payments.mockCheckout(token);
  }

  @Post('mock-gateway/checkouts/:token/complete')
  @HttpCode(200)
  @Public()
  async complete(@Req() request: Request, @Param('token') token: string, @Body() body: unknown) {
    await checkLimits(this.database.pool, [{ key: `mock-checkout:ip:${clientIp(request) ?? 'unknown'}`, max: 120, seconds: 10 * 60 }]);
    return this.payments.completeMockCheckout(token, body);
  }

  /** The gateway's signed webhook: no session, no same-origin check (app-setup.ts keeps the raw body). */
  @Post('payment-webhooks/mock-gateway/:companyId')
  @HttpCode(200)
  @Public()
  webhook(@Param('companyId') companyId: string, @Req() request: Request) {
    const raw = Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0);
    const signature = request.headers[SIGNATURE_HEADER];
    return this.payments.receiveGatewayWebhook(companyId, raw, Array.isArray(signature) ? signature[0] : signature);
  }

  @Get('mock-finance/pay/:token')
  @Public()
  async financePage(@Req() request: Request, @Param('token') token: string) {
    await checkLimits(this.database.pool, [{ key: `mock-finance:ip:${clientIp(request) ?? 'unknown'}`, max: 120, seconds: 10 * 60 }]);
    return this.payments.mockFinancePage(token);
  }

  @Post('mock-finance/pay/:token')
  @HttpCode(200)
  @Public()
  async financePay(@Req() request: Request, @Param('token') token: string) {
    await checkLimits(this.database.pool, [{ key: `mock-finance:ip:${clientIp(request) ?? 'unknown'}`, max: 120, seconds: 10 * 60 }]);
    return this.payments.payMockFinance(token);
  }
}
