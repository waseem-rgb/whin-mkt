import { Body, Controller, Get, HttpCode, Inject, Options, Param, Post, Put, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { ApiError } from '../../errors/api-error.js';
import { CLIENT_IP_HEADER } from '../identity/client-ip.js';
import { type CompanyContext, CurrentCompany, Public, RequirePermission } from '../identity/session-context.js';
import { BlocksService } from './blocks.service.js';
import { LaddersService } from './ladders.service.js';
import { LIVE_TOKEN_LENGTH } from './live-rules.js';
import { LiveService } from './live.service.js';
import { ResultsService } from './results.service.js';
import { OffersService } from './offers.service.js';
import { PageService } from './page.service.js';
import { RecoService } from './reco.service.js';

/** M26 Personalise (campaigns:view reads; content:edit changes, audited; previews need contacts:view too). */
@Controller('personal')
export class PersonalController {
  constructor(
    @Inject(BlocksService) private readonly blocks: BlocksService,
    @Inject(OffersService) private readonly offers: OffersService,
    @Inject(RecoService) private readonly reco: RecoService,
    @Inject(PageService) private readonly pages: PageService,
    @Inject(LaddersService) private readonly ladders: LaddersService,
    @Inject(LiveService) private readonly live: LiveService,
    @Inject(ResultsService) private readonly results: ResultsService,
  ) {}

  @Get('options')
  @RequirePermission('campaigns:view')
  options(@CurrentCompany() company: CompanyContext) {
    return this.blocks.options(company);
  }

  // M26-01 content blocks.
  @Get('blocks')
  @RequirePermission('campaigns:view')
  listBlocks(@CurrentCompany() company: CompanyContext, @Query('brandId') brandId?: string) {
    return this.blocks.list(company, brandId);
  }

  @Post('blocks')
  @RequirePermission('content:edit')
  createBlock(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.blocks.create(company, body);
  }

  @Get('blocks/:id')
  @RequirePermission('campaigns:view')
  getBlock(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.blocks.get(company, id);
  }

  @Put('blocks/:id')
  @RequirePermission('content:edit')
  updateBlock(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.blocks.update(company, id, body);
  }

  @Post('blocks/:id/status')
  @HttpCode(200)
  @RequirePermission('content:edit')
  blockStatus(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.blocks.setStatus(company, id, body);
  }

  // Who a person would get needs their data: contacts:view here, campaigns:view in the service.
  @Get('blocks/:id/preview')
  @RequirePermission('contacts:view')
  previewBlock(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Query('contact') contact?: string) {
    return this.blocks.preview(company, id, contact);
  }

  // M26-02 offers and their slots.
  @Get('offers')
  @RequirePermission('campaigns:view')
  listOffers(@CurrentCompany() company: CompanyContext, @Query('brandId') brandId?: string) {
    return this.offers.list(company, brandId);
  }

  @Post('offers')
  @RequirePermission('content:edit')
  createOffer(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.offers.create(company, body);
  }

  @Put('offers/:id')
  @RequirePermission('content:edit')
  updateOffer(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.offers.update(company, id, body);
  }

  @Post('offers/:id/status')
  @HttpCode(200)
  @RequirePermission('content:edit')
  offerStatus(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.offers.setStatus(company, id, body);
  }

  @Put('slots/:id')
  @RequirePermission('content:edit')
  updateSlot(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.offers.updateSlot(company, id, body);
  }

  @Get('slots/:id/learning')
  @RequirePermission('campaigns:view')
  slotLearning(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.offers.learning(company, id);
  }

  @Get('slots/:id/try')
  @RequirePermission('contacts:view')
  trySlot(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Query('contact') contact?: string) {
    return this.offers.tryFor(company, id, contact);
  }

  // M26-03 products and recommendations.
  @Get('products')
  @RequirePermission('campaigns:view')
  products(@CurrentCompany() company: CompanyContext) {
    return this.reco.overview(company);
  }

  @Post('products/sync')
  @HttpCode(200)
  @RequirePermission('content:edit')
  syncProducts(@CurrentCompany() company: CompanyContext) {
    return this.reco.sync(company);
  }

  @Post('products/practice')
  @HttpCode(200)
  @RequirePermission('content:edit')
  practiceProducts(@CurrentCompany() company: CompanyContext) {
    return this.reco.practice(company);
  }

  @Put('products/:id')
  @RequirePermission('content:edit')
  updateProduct(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.reco.updateProduct(company, id, body);
  }

  @Put('recommendations/settings')
  @RequirePermission('content:edit')
  recoSettings(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.reco.updateSettings(company, body);
  }

  @Post('recommendations/recompute')
  @HttpCode(200)
  @RequirePermission('scores:train')
  recompute(@CurrentCompany() company: CompanyContext) {
    return this.reco.recompute(company);
  }

  @Get('recommendations/person')
  @RequirePermission('contacts:view')
  recoForPerson(@CurrentCompany() company: CompanyContext, @Query('contact') contact?: string) {
    return this.reco.forContact(company, contact);
  }

  // M26-04 placements on websites and apps.
  @Get('placements')
  @RequirePermission('campaigns:view')
  placements(@CurrentCompany() company: CompanyContext) {
    return this.pages.list(company);
  }

  @Post('placements')
  @RequirePermission('content:edit')
  createPlacement(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.pages.create(company, body);
  }

  @Put('placements/:id')
  @RequirePermission('content:edit')
  updatePlacement(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.pages.update(company, id, body);
  }

  @Post('placements/:id/status')
  @HttpCode(200)
  @RequirePermission('content:edit')
  placementStatus(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.pages.setStatus(company, id, body);
  }

  // M26-05 discount ladders.
  @Get('ladders')
  @RequirePermission('campaigns:view')
  ladderList(@CurrentCompany() company: CompanyContext) {
    return this.ladders.list(company);
  }

  @Post('ladders')
  @RequirePermission('content:edit')
  createLadder(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.ladders.create(company, body);
  }

  @Put('ladders/:id')
  @RequirePermission('content:edit')
  updateLadder(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.ladders.update(company, id, body);
  }

  @Post('ladders/:id/status')
  @HttpCode(200)
  @RequirePermission('content:edit')
  ladderStatus(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.ladders.setStatus(company, id, body);
  }

  @Get('ladders/:id/results')
  @RequirePermission('campaigns:view')
  ladderResults(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.ladders.resultsFor(company, id);
  }

  @Get('ladders/:id/try')
  @RequirePermission('contacts:view')
  tryLadder(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Query('contact') contact?: string) {
    return this.ladders.tryFor(company, id, contact);
  }

  // M26-07 decision speed and uplift against control (measured only).
  @Get('results')
  @RequirePermission('campaigns:view')
  resultsOverview(@CurrentCompany() company: CompanyContext) {
    return this.results.overview(company);
  }

  // M26-06 live email content.
  @Get('live')
  @RequirePermission('campaigns:view')
  liveList(@CurrentCompany() company: CompanyContext) {
    return this.live.list(company);
  }

  @Post('live')
  @RequirePermission('content:edit')
  createLive(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.live.create(company, body);
  }

  @Put('live/:id')
  @RequirePermission('content:edit')
  updateLive(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.live.update(company, id, body);
  }

  @Post('live/:id/status')
  @HttpCode(200)
  @RequirePermission('content:edit')
  liveStatus(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.live.setStatus(company, id, body);
  }

  @Get('live/:id/picture')
  @RequirePermission('campaigns:view')
  async livePicture(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Res() response: Response) {
    const png = await this.live.preview(company, id);
    response.setHeader('Content-Type', 'image/png');
    response.setHeader('Cache-Control', 'no-store');
    response.status(200).end(png);
  }
}

/** M26: the SDK's personalisation endpoints (brand write key; any site or app may call them). */
@Controller('public/cdp')
export class PublicPersonalController {
  constructor(
    @Inject(BlocksService) private readonly blocks: BlocksService,
    @Inject(OffersService) private readonly offers: OffersService,
    @Inject(RecoService) private readonly reco: RecoService,
    @Inject(PageService) private readonly pages: PageService,
    @Inject(LaddersService) private readonly ladders: LaddersService,
  ) {}

  static cors(response: Response): void {
    response.setHeader('Access-Control-Allow-Origin', '*');
    response.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    response.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    response.setHeader('Access-Control-Max-Age', '600');
  }

  static meta(request: Request) {
    const ip = request.headers[CLIENT_IP_HEADER];
    const auth = request.headers.authorization;
    const agent = request.headers['user-agent'];
    return { authorization: typeof auth === 'string' ? auth : undefined, clientIp: typeof ip === 'string' ? ip : null, userAgent: typeof agent === 'string' ? agent : null };
  }

  @Options(['block', 'offer', 'recommendations', 'personalise', 'discount'])
  @Public()
  preflight(@Res() response: Response) {
    PublicPersonalController.cors(response);
    response.status(204).end();
  }

  @Post('block')
  @Public()
  @HttpCode(200)
  block(@Req() request: Request, @Res({ passthrough: true }) response: Response, @Body() body: unknown) {
    PublicPersonalController.cors(response);
    return this.blocks.fetch(body, PublicPersonalController.meta(request));
  }

  @Post('offer')
  @Public()
  @HttpCode(200)
  offer(@Req() request: Request, @Res({ passthrough: true }) response: Response, @Body() body: unknown) {
    PublicPersonalController.cors(response);
    return this.offers.fetch(body, PublicPersonalController.meta(request));
  }

  @Post('recommendations')
  @Public()
  @HttpCode(200)
  recommendations(@Req() request: Request, @Res({ passthrough: true }) response: Response, @Body() body: unknown) {
    PublicPersonalController.cors(response);
    return this.reco.fetch(body, PublicPersonalController.meta(request));
  }

  @Post('personalise')
  @Public()
  @HttpCode(200)
  personalise(@Req() request: Request, @Res({ passthrough: true }) response: Response, @Body() body: unknown) {
    PublicPersonalController.cors(response);
    return this.pages.personalise(body, PublicPersonalController.meta(request));
  }

  @Post('discount')
  @Public()
  @HttpCode(200)
  discount(@Req() request: Request, @Res({ passthrough: true }) response: Response, @Body() body: unknown) {
    PublicPersonalController.cors(response);
    return this.ladders.fetch(body, PublicPersonalController.meta(request));
  }
}

const LIVE_FILE = new RegExp(`^([A-Za-z0-9_-]{${LIVE_TOKEN_LENGTH}})\\.png$`);

/** M26-06: the live picture an email asks for when it is opened (the signed token is the key). */
@Controller('public/live')
export class PublicLiveController {
  constructor(@Inject(LiveService) private readonly live: LiveService) {}

  @Get(':file')
  @Public()
  async picture(@Req() request: Request, @Param('file') file: string, @Res() response: Response) {
    const token = LIVE_FILE.exec(file)?.[1];
    if (!token) throw ApiError.notFound();
    const png = await this.live.picture(token, PublicPersonalController.meta(request).clientIp);
    response.setHeader('Content-Type', 'image/png');
    response.setHeader('Cache-Control', 'no-store, max-age=0');
    response.status(200).end(png);
  }
}
