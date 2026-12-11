import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put, Query } from '@nestjs/common';
import { type CompanyContext, CurrentAuth, CurrentCompany, type RequestAuth, RequirePermission } from '../identity/session-context.js';
import { StudioPiecesService } from './studio-pieces.service.js';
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
}
