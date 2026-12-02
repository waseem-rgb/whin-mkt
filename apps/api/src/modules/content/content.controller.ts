import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { type CompanyContext, CurrentCompany, RequirePermission } from '../identity/session-context.js';
import { AssetAltText } from './asset-alt-text.js';
import { contentDisposition } from './asset-rules.js';
import { AssetsService } from './assets.service.js';
import { BrandKitsService } from './brand-kits.service.js';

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
