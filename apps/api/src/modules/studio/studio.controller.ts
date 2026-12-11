import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { type CompanyContext, CurrentAuth, CurrentCompany, type RequestAuth, RequirePermission } from '../identity/session-context.js';
import { StudioPiecesService } from './studio-pieces.service.js';
import { StudioProductsService } from './studio-products.service.js';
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
}
