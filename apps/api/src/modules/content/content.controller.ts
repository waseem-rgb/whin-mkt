import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { type CompanyContext, CurrentAuth, CurrentCompany, type RequestAuth, RequirePermission } from '../identity/session-context.js';
import { AssetAltText } from './asset-alt-text.js';
import { contentDisposition } from './asset-rules.js';
import { AssetsService } from './assets.service.js';
import { BrandKitsService } from './brand-kits.service.js';
import { ContentApprovalService } from './content-approval.service.js';
import { ContentDraftService } from './content-draft.service.js';
import { TemplatesService } from './templates.service.js';

/** M05-01: brand kits. content:view reads; content:edit saves and restores (Agency: their brands only). */
@Controller('brand-kits')
export class BrandKitsController {
  constructor(@Inject(BrandKitsService) private readonly kits: BrandKitsService) {}

  @Get()
  @RequirePermission('content:view')
  list(@CurrentCompany() company: CompanyContext) {
    return this.kits.list(company);
  }

  @Post('contrast')
  @HttpCode(200)
  @RequirePermission('content:view')
  contrast(@Body() body: unknown) {
    return this.kits.contrast(body);
  }

  @Get(':brandId')
  @RequirePermission('content:view')
  get(@CurrentCompany() company: CompanyContext, @Param('brandId') brandId: string) {
    return this.kits.get(company, brandId);
  }

  @Put(':brandId')
  @RequirePermission('content:edit')
  save(@CurrentCompany() company: CompanyContext, @Param('brandId') brandId: string, @Body() body: unknown) {
    return this.kits.save(company, brandId, body);
  }

  @Get(':brandId/render')
  @RequirePermission('content:view')
  render(@CurrentCompany() company: CompanyContext, @Param('brandId') brandId: string, @Query('language') language?: string) {
    return this.kits.forRendering(company, brandId, language ?? 'en');
  }

  @Get(':brandId/versions')
  @RequirePermission('content:view')
  versions(@CurrentCompany() company: CompanyContext, @Param('brandId') brandId: string) {
    return this.kits.versions(company, brandId);
  }

  @Get(':brandId/versions/:version')
  @RequirePermission('content:view')
  version(@CurrentCompany() company: CompanyContext, @Param('brandId') brandId: string, @Param('version') version: string) {
    return this.kits.version(company, brandId, version);
  }

  @Post(':brandId/versions/:version/restore')
  @HttpCode(200)
  @RequirePermission('content:edit')
  restore(@CurrentCompany() company: CompanyContext, @Param('brandId') brandId: string, @Param('version') version: string) {
    return this.kits.restore(company, brandId, version);
  }
}

/** M05-02: the asset library. content:view reads and downloads; content:edit uploads and changes. */
@Controller('assets')
export class AssetsController {
  constructor(
    @Inject(AssetsService) private readonly assets: AssetsService,
    @Inject(AssetAltText) private readonly altText: AssetAltText,
  ) {}

  @Get()
  @RequirePermission('content:view')
  list(@CurrentCompany() company: CompanyContext, @Query() query: Record<string, unknown>) {
    return this.assets.list(company, query);
  }

  @Post()
  @RequirePermission('content:edit')
  upload(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.assets.upload(company, body);
  }

  @Get(':id')
  @RequirePermission('content:view')
  get(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.assets.get(company, id);
  }

  /**
   * The stored file. Always nosniff and a locked-down policy; shown in the page (inline=1) only for
   * the raster renditions and originals the app draws itself (PNG, JPEG, WebP, GIF). SVG, PDF and
   * video always download (WD-33).
   */
  @Get(':id/file')
  @RequirePermission('content:view')
  async file(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Query('variant') variant: string | undefined, @Query('inline') inline: string | undefined, @Res() response: Response) {
    const file = await this.assets.file(company, id, variant);
    const raster = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(file.contentType);
    response.setHeader('Content-Type', file.contentType);
    response.setHeader('Content-Disposition', contentDisposition(inline === '1' && raster ? 'inline' : 'attachment', file.fileName));
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox");
    response.setHeader('Cache-Control', 'private, no-store');
    response.send(file.data);
  }

  @Patch(':id')
  @RequirePermission('content:edit')
  update(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.assets.update(company, id, body);
  }

  @Post(':id/archive')
  @HttpCode(200)
  @RequirePermission('content:edit')
  archive(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.assets.archive(company, id, true);
  }

  @Post(':id/restore')
  @HttpCode(200)
  @RequirePermission('content:edit')
  restore(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.assets.archive(company, id, false);
  }

  @Delete(':id')
  @RequirePermission('content:edit')
  remove(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.assets.remove(company, id);
  }

  @Post(':id/alt-text/suggest')
  @HttpCode(200)
  @RequirePermission('content:edit')
  suggestAltText(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.altText.suggest(company, id);
  }
}

/** M05-02: folders. Everyone with content:view sees them; Owners, Managers and Marketers change them. */
@Controller('asset-folders')
export class AssetFoldersController {
  constructor(@Inject(AssetsService) private readonly assets: AssetsService) {}

  @Get()
  @RequirePermission('content:view')
  list(@CurrentCompany() company: CompanyContext) {
    return this.assets.folders(company);
  }

  @Post()
  @RequirePermission('content:edit')
  create(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.assets.createFolder(company, body);
  }

  @Patch(':id')
  @RequirePermission('content:edit')
  update(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.assets.updateFolder(company, id, body);
  }

  @Delete(':id')
  @RequirePermission('content:edit')
  remove(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.assets.removeFolder(company, id);
  }
}

/** M05-02: a campaign's Assets tab (M04-01). campaigns:view reads; campaigns:edit attaches and removes. */
@Controller('campaigns/:campaignId/assets')
export class CampaignAssetsController {
  constructor(@Inject(AssetsService) private readonly assets: AssetsService) {}

  @Get()
  @RequirePermission('campaigns:view')
  list(@CurrentCompany() company: CompanyContext, @Param('campaignId') campaignId: string) {
    return this.assets.campaignAssets(company, campaignId);
  }

  @Post()
  @HttpCode(200)
  @RequirePermission('campaigns:edit')
  attach(@CurrentCompany() company: CompanyContext, @Param('campaignId') campaignId: string, @Body() body: unknown) {
    return this.assets.attach(company, campaignId, body);
  }

  @Delete(':assetId')
  @RequirePermission('campaigns:edit')
  detach(@CurrentCompany() company: CompanyContext, @Param('campaignId') campaignId: string, @Param('assetId') assetId: string) {
    return this.assets.detach(company, campaignId, assetId);
  }
}

/**
 * M05-03 templates and M05-04 their approval. content:view reads, previews and reads comments
 * (writing comments: content:edit — every role with content:approve has it too); content:edit creates, saves, duplicates and
 * submits (Agency: their brands); campaigns:edit links a template to an activity or A/B variant.
 * Approving happens in the Inbox (content.approval).
 */
@Controller('templates')
export class TemplatesController {
  constructor(
    @Inject(TemplatesService) private readonly templates: TemplatesService,
    @Inject(ContentApprovalService) private readonly approval: ContentApprovalService,
    @Inject(ContentDraftService) private readonly drafts: ContentDraftService,
  ) {}

  @Get()
  @RequirePermission('content:view')
  list(@CurrentCompany() company: CompanyContext, @Query() query: Record<string, unknown>) {
    return this.templates.list(company, query);
  }

  @Get('variables')
  @RequirePermission('content:view')
  variables() {
    return this.templates.variables();
  }

  @Get('starters')
  @RequirePermission('content:view')
  starters(@CurrentCompany() company: CompanyContext, @Query() query: Record<string, unknown>) {
    return this.templates.starters(company, query);
  }

  @Get('starters/:key')
  @RequirePermission('content:view')
  starter(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Param('key') key: string, @Query('brand') brand?: string) {
    return this.templates.starter(company, auth.user.language, key, brand);
  }

  @Post('starters/:key/duplicate')
  @RequirePermission('content:edit')
  duplicateStarter(@CurrentCompany() company: CompanyContext, @Param('key') key: string, @Body() body: unknown) {
    return this.templates.duplicateStarter(company, key, body);
  }

  @Post('preview')
  @HttpCode(200)
  @RequirePermission('content:view')
  preview(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Body() body: unknown) {
    return this.templates.preview(company, auth.user.language, body);
  }

  @Post()
  @RequirePermission('content:edit')
  create(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.templates.create(company, body);
  }

  /** M05-05: "Draft with AI" (content:edit + agents:use, checked in the service too). */
  @Post('draft')
  @HttpCode(200)
  @RequirePermission('agents:use')
  draft(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Body() body: unknown) {
    return this.drafts.draft(company, auth.user.language, body);
  }

  /** M05-05: the AI chip of an AI draft — Accept or Dismiss. */
  @Post(':id/ai-draft')
  @HttpCode(200)
  @RequirePermission('content:edit')
  decideAiDraft(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.templates.decideAiDraft(company, id, body);
  }

  @Get(':id')
  @RequirePermission('content:view')
  get(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Param('id') id: string) {
    return this.templates.get(company, auth.user.language, id);
  }

  @Put(':id')
  @RequirePermission('content:edit')
  save(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.templates.save(company, id, body);
  }

  @Post(':id/duplicate')
  @RequirePermission('content:edit')
  duplicate(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.templates.duplicate(company, id, body);
  }

  @Get(':id/versions/:version')
  @RequirePermission('content:view')
  version(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Param('id') id: string, @Param('version') version: string) {
    return this.templates.version(company, auth.user.language, id, version);
  }

  @Get(':id/versions/:version/review')
  @RequirePermission('content:view')
  review(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Param('id') id: string, @Param('version') version: string) {
    return this.templates.review(company, auth.user.language, id, version);
  }

  @Post(':id/submit')
  @HttpCode(200)
  @RequirePermission('content:edit')
  submit(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.approval.submit(company, id);
  }

  @Post(':id/withdraw')
  @HttpCode(200)
  @RequirePermission('content:edit')
  withdraw(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.approval.withdraw(company, id);
  }

  @Get(':id/comments')
  @RequirePermission('content:view')
  comments(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Query('version') version?: string) {
    return this.approval.comments(company, id, version);
  }

  @Post(':id/comments')
  @RequirePermission('content:edit')
  addComment(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.approval.addComment(company, id, body);
  }

  @Patch(':id/comments/:commentId')
  @RequirePermission('content:edit')
  editComment(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Param('commentId') commentId: string, @Body() body: unknown) {
    return this.approval.editComment(company, id, commentId, body);
  }

  @Get(':id/usage-options')
  @RequirePermission('campaigns:view')
  usageOptions(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.templates.usageOptions(company, id);
  }

  @Post(':id/usages')
  @HttpCode(200)
  @RequirePermission('campaigns:edit')
  link(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.templates.link(company, id, body);
  }

  @Delete(':id/usages/:usageId')
  @RequirePermission('campaigns:edit')
  unlink(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Param('usageId') usageId: string) {
    return this.templates.unlink(company, id, usageId);
  }
}

/** M05-04: "Only approved content can be scheduled". Everyone reads it; company:edit changes it. */
@Controller('content-settings')
export class ContentSettingsController {
  constructor(@Inject(ContentApprovalService) private readonly approval: ContentApprovalService) {}

  @Get()
  @RequirePermission('content:view')
  get(@CurrentCompany() company: CompanyContext) {
    return this.approval.settings(company);
  }

  @Put()
  @RequirePermission('company:edit')
  set(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.approval.setSettings(company, body);
  }
}
