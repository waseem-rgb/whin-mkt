import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { type CompanyContext, CurrentAuth, CurrentCompany, type RequestAuth, RequirePermission } from '../identity/session-context.js';
import { contentDisposition } from '../content/asset-rules.js';
import { StudioMediaService } from './studio-media.service.js';
import { StudioPiecesService } from './studio-pieces.service.js';
import { StudioProductsService } from './studio-products.service.js';
import { StudioVideoService } from './studio-video.service.js';
import { StudioMemoryService } from './studio-memory.service.js';
import { StudioScoresService } from './studio-scores.service.js';
import { StudioA11yService } from './studio-a11y.service.js';
import { StudioKitsService } from './studio-kits.service.js';
import { StudioVariantsService } from './studio-variants.service.js';
import { StudioVoiceService } from './studio-voice.service.js';
import { StudioWriterService } from './studio-writer.service.js';

/**
 * M23 AI Content Studio 2. content:view reads; writing with AI needs agents:use (content:edit is
 * checked in the service: every role with agents:use has it); content:edit saves and changes status.
 */
@Controller('studio')
export class StudioController {
  constructor(
    @Inject(StudioPiecesService) private readonly pieces: StudioPiecesService,
    @Inject(StudioWriterService) private readonly writer: StudioWriterService,
    @Inject(StudioProductsService) private readonly products: StudioProductsService,
    @Inject(StudioMediaService) private readonly media: StudioMediaService,
    @Inject(StudioVideoService) private readonly video: StudioVideoService,
    @Inject(StudioVoiceService) private readonly voice: StudioVoiceService,
    @Inject(StudioVariantsService) private readonly variants: StudioVariantsService,
    @Inject(StudioMemoryService) private readonly memory: StudioMemoryService,
    @Inject(StudioScoresService) private readonly scores: StudioScoresService,
    @Inject(StudioA11yService) private readonly a11y: StudioA11yService,
    @Inject(StudioKitsService) private readonly kits: StudioKitsService,
  ) {}

  @Get()
  @RequirePermission('content:view')
  overview(@CurrentCompany() company: CompanyContext) {
    return this.pieces.overview(company);
  }

  // ------------------------------------------------------------ M23-01 pieces

  @Get('pieces')
  @RequirePermission('content:view')
  list(@CurrentCompany() company: CompanyContext, @Query() query: Record<string, unknown>) {
    return this.pieces.list(company, query);
  }

  @Post('pieces/write')
  @HttpCode(200)
  @RequirePermission('agents:use')
  write(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Body() body: unknown) {
    return this.writer.write(company, auth.user.language, body);
  }

  @Get('pieces/:id')
  @RequirePermission('content:view')
  get(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.pieces.get(company, id);
  }

  @Get('pieces/:id/versions/:version')
  @RequirePermission('content:view')
  version(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Param('version') version: string) {
    return this.pieces.version(company, id, version);
  }

  @Put('pieces/:id')
  @RequirePermission('content:edit')
  save(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.pieces.save(company, id, body);
  }

  @Post('pieces/:id/adapt')
  @HttpCode(200)
  @RequirePermission('agents:use')
  adapt(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Param('id') id: string, @Body() body: unknown) {
    return this.writer.adapt(company, auth.user.language, id, body);
  }

  @Post('pieces/:id/ready')
  @HttpCode(200)
  @RequirePermission('content:edit')
  ready(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.pieces.setStatus(company, id, 'ready');
  }

  @Post('pieces/:id/draft')
  @HttpCode(200)
  @RequirePermission('content:edit')
  backToDraft(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.pieces.setStatus(company, id, 'draft');
  }

  @Post('pieces/:id/archive')
  @HttpCode(200)
  @RequirePermission('content:edit')
  archive(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.pieces.setStatus(company, id, 'archive');
  }

  @Post('pieces/:id/restore')
  @HttpCode(200)
  @RequirePermission('content:edit')
  restore(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.pieces.setStatus(company, id, 'restore');
  }

  @Post('pieces/:id/ai')
  @HttpCode(200)
  @RequirePermission('content:edit')
  decideAi(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.pieces.decideAi(company, id, body);
  }

  // ------------------------------------------------------------ M23-02 product descriptions

  @Get('products')
  @RequirePermission('content:view')
  productList(@CurrentCompany() company: CompanyContext, @Query('brandId') brandId: unknown) {
    return this.products.products(company, brandId);
  }

  @Post('products/write')
  @HttpCode(200)
  @RequirePermission('agents:use')
  writeProducts(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Body() body: unknown) {
    return this.products.write(company, auth.user.language, body);
  }

  @Get('products/export.csv')
  @RequirePermission('content:view')
  async exportProducts(@CurrentCompany() company: CompanyContext, @Query('ids') ids: unknown, @Res({ passthrough: true }) response: Response): Promise<string> {
    const { csv, filename } = await this.products.exportCsv(company, ids);
    response.setHeader('Content-Type', 'text/csv; charset=utf-8');
    response.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    return csv;
  }

  // ------------------------------------------------------------ M23-11 campaign kit

  @Get('kits')
  @RequirePermission('content:view')
  kitList(@CurrentCompany() company: CompanyContext) {
    return this.kits.list(company);
  }

  @Post('kits')
  @HttpCode(201)
  @RequirePermission('content:edit')
  kitMake(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Body() body: unknown) {
    return this.kits.make(company, auth.user.language, body);
  }

  @Get('kits/:id')
  @RequirePermission('content:view')
  kitGet(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.kits.get(company, id);
  }

  @Post('kits/:id/items/:key/retry')
  @HttpCode(200)
  @RequirePermission('content:edit')
  kitRetry(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Param('id') id: string, @Param('key') key: string) {
    return this.kits.retry(company, auth.user.language, id, key);
  }

  // ------------------------------------------------------------ M23-10 auto-accessibility

  @Post('media/:id/alt')
  @HttpCode(200)
  @RequirePermission('content:edit')
  mediaAlt(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.a11y.decideAlt(company, id, body);
  }

  @Post('media/:id/fix')
  @HttpCode(200)
  @RequirePermission('content:edit')
  mediaFix(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.a11y.fixMedia(company, id, body);
  }

  @Post('pieces/:id/fix')
  @HttpCode(200)
  @RequirePermission('content:edit')
  pieceFix(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Param('id') id: string, @Body() body: unknown) {
    return this.a11y.fixPiece(company, auth.user.language, id, body);
  }

  // ------------------------------------------------------------ M23-09 predicted performance

  @Get('scores')
  @RequirePermission('content:view')
  scoreModels(@CurrentCompany() company: CompanyContext) {
    return this.scores.models(company);
  }

  @Post('scores/train')
  @HttpCode(200)
  @RequirePermission('scores:train')
  scoresTrain(@CurrentCompany() company: CompanyContext) {
    return this.scores.retrain(company);
  }

  @Post('scores/score')
  @HttpCode(200)
  @RequirePermission('content:view')
  scoreOne(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.scores.score(company, body);
  }

  // ------------------------------------------------------------ M23-08 content memory

  @Get('memory')
  @RequirePermission('content:view')
  memoryView(@CurrentCompany() company: CompanyContext) {
    return this.memory.view(company);
  }

  @Post('memory/refresh')
  @HttpCode(200)
  @RequirePermission('content:edit')
  memoryRefresh(@CurrentCompany() company: CompanyContext) {
    return this.memory.refreshNow(company);
  }

  @Post('memory/:id/exclude')
  @HttpCode(200)
  @RequirePermission('content:edit')
  memoryExclude(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.memory.exclude(company, id, body);
  }

  // ------------------------------------------------------------ M23-06 channel variants

  @Get('variants')
  @RequirePermission('content:view')
  variantList(@CurrentCompany() company: CompanyContext) {
    return this.variants.list(company);
  }

  @Post('variants')
  @HttpCode(200)
  @RequirePermission('agents:use')
  makeVariants(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Body() body: unknown) {
    return this.variants.create(company, auth.user.language, body);
  }

  @Get('variants/:id')
  @RequirePermission('content:view')
  variantSet(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.variants.get(company, id);
  }

  // ------------------------------------------------------------ M23-03 media (images)

  @Get('media/setup')
  @RequirePermission('content:view')
  async mediaSetup(@CurrentCompany() company: CompanyContext) {
    return { ...(await this.media.setup(company)), ...(await this.video.setupPart(company)), ...(await this.voice.setupPart(company)) };
  }

  @Get('media')
  @RequirePermission('content:view')
  mediaList(@CurrentCompany() company: CompanyContext, @Query() query: Record<string, unknown>) {
    return this.media.list(company, query);
  }

  @Post('media/images')
  @HttpCode(200)
  @RequirePermission('agents:use')
  generateImage(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.media.generate(company, body);
  }

  @Post('media/videos')
  @HttpCode(200)
  @RequirePermission('agents:use')
  makeVideo(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.video.create(company, body);
  }

  @Post('media/voices')
  @HttpCode(200)
  @RequirePermission('agents:use')
  makeVoice(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.voice.create(company, body);
  }

  @Post('media/from-asset')
  @HttpCode(200)
  @RequirePermission('content:edit')
  fromAsset(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.media.fromAsset(company, body);
  }

  @Get('media/:id')
  @RequirePermission('content:view')
  mediaGet(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.media.get(company, id);
  }

  @Get('media/:id/file')
  @RequirePermission('content:view')
  async mediaFile(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Query('variant') variant: string | undefined, @Query('inline') inline: string | undefined, @Res() response: Response) {
    const file = await this.media.file(company, id, variant);
    const viewable = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'video/mp4', 'audio/wav', 'audio/mpeg', 'text/vtt'].includes(file.contentType);
    response.setHeader('Content-Type', file.contentType);
    response.setHeader('Content-Disposition', contentDisposition(inline === '1' && viewable ? 'inline' : 'attachment', file.fileName));
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self' data:; media-src 'self'; sandbox");
    response.setHeader('Cache-Control', 'private, no-store');
    response.send(file.data);
  }

  @Post('media/:id/edit')
  @HttpCode(200)
  @RequirePermission('content:edit')
  editMedia(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.media.edit(company, id, body);
  }

  @Post('media/:id/formats')
  @HttpCode(200)
  @RequirePermission('content:edit')
  mediaFormats(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.media.formats(company, id);
  }

  @Post('media/:id/library')
  @HttpCode(200)
  @RequirePermission('content:edit')
  mediaToLibrary(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.media.toLibrary(company, id);
  }

  @Post('media/:id/archive')
  @HttpCode(200)
  @RequirePermission('content:edit')
  archiveMedia(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.media.archive(company, id);
  }
}
