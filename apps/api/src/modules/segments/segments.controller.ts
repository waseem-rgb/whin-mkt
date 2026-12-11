import { Body, Controller, Get, HttpCode, Inject, Param, Patch, Post, Query } from '@nestjs/common';
import { type CompanyContext, CurrentCompany, RequirePermission } from '../identity/session-context.js';
import { type SegmentKind, SegmentsService } from './segments.service.js';

const statusOf = (value: unknown) => (value === 'archived' ? 'archived' : 'active');

/**
 * M01-06: dynamic segments. segments:view reads (counts and rules; sample contacts are masked
 * without contacts:view), segments:edit writes; switching the consent filter off needs
 * segments:include-non-consented (Owner). Agency members see and use only their brands' segments.
 */
@Controller('segments')
export class SegmentsController {
  constructor(@Inject(SegmentsService) private readonly segments: SegmentsService) {}

  @Get()
  @RequirePermission('segments:view')
  list(@CurrentCompany() company: CompanyContext, @Query('status') status?: string) {
    return this.segments.list(company, 'segment', statusOf(status));
  }

  /** The JSON Schema of the rule document (docs/integrations/segments.md). */
  @Get('schema')
  @RequirePermission('segments:view')
  schema() {
    return this.segments.schema();
  }

  /** The lists and segments one contact is in. */
  @Get('of-contact/:contactId')
  @RequirePermission('contacts:view')
  ofContact(@CurrentCompany() company: CompanyContext, @Param('contactId') contactId: string) {
    return this.segments.ofContact(company, contactId);
  }

  /** { rules, marketableFor?, includeNonConsented?, brandId?, segmentId? } → count, excluded, sample. */
  @Post('preview')
  @HttpCode(200)
  @RequirePermission('segments:view')
  preview(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.segments.preview(company, body);
  }

  @Post()
  @RequirePermission('segments:edit')
  create(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.segments.create(company, 'segment', body);
  }

  @Get(':id')
  @RequirePermission('segments:view')
  get(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.segments.get(company, 'segment', id);
  }

  @Patch(':id')
  @RequirePermission('segments:edit')
  update(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.segments.update(company, 'segment', id, body);
  }

  /** M21-06: a real-time segment's figures (members now, joins / leaves in the last hour, latency). */
  @Get(':id/realtime')
  @RequirePermission('segments:view')
  realtime(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.segments.realtimeStats(company, id);
  }

  /** { name } */
  @Post(':id/duplicate')
  @RequirePermission('segments:edit')
  duplicate(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.segments.duplicate(company, 'segment', id, body);
  }

  /** { status: "archived" | "active" } */
  @Post(':id/status')
  @HttpCode(200)
  @RequirePermission('segments:edit')
  setStatus(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.segments.setStatus(company, 'segment', id, body);
  }
}

/** M01-06: static lists (manual membership). Same permissions as segments. */
@Controller('lists')
export class ListsController {
  constructor(@Inject(SegmentsService) private readonly segments: SegmentsService) {}

  private readonly kind: SegmentKind = 'list';

  @Get()
  @RequirePermission('segments:view')
  list(@CurrentCompany() company: CompanyContext, @Query('status') status?: string) {
    return this.segments.list(company, this.kind, statusOf(status));
  }

  @Post()
  @RequirePermission('segments:edit')
  create(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.segments.create(company, this.kind, body);
  }

  @Get(':id')
  @RequirePermission('segments:view')
  get(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.segments.get(company, this.kind, id);
  }

  @Patch(':id')
  @RequirePermission('segments:edit')
  update(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.segments.update(company, this.kind, id, body);
  }

  @Post(':id/duplicate')
  @RequirePermission('segments:edit')
  duplicate(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.segments.duplicate(company, this.kind, id, body);
  }

  @Post(':id/status')
  @HttpCode(200)
  @RequirePermission('segments:edit')
  setStatus(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.segments.setStatus(company, this.kind, id, body);
  }

  /** { contactIds: [...] } or { importId } */
  @Post(':id/members')
  @HttpCode(200)
  @RequirePermission('segments:edit')
  add(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.segments.addListMembers(company, id, body);
  }

  /** { contactIds: [...] } */
  @Post(':id/members/remove')
  @HttpCode(200)
  @RequirePermission('segments:edit')
  remove(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.segments.removeListMembers(company, id, body);
  }
}
