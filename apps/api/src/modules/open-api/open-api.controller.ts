import { Body, Controller, Delete, Get, Header, HttpCode, Inject, Param, Post, Put, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { connectionAddress } from '../identity/client-ip.js';
import { type CompanyContext, CurrentCompany, Public, RequirePermission } from '../identity/session-context.js';
import { ApiKeysService } from './api-keys.service.js';
import { schemaSdl } from './open-graphql.js';
import { OpenApiService } from './open-api.service.js';

/** M22-09 Settings › API keys (integrations:manage): make, list and revoke keys. */
@Controller('api-keys')
export class ApiKeysController {
  constructor(@Inject(ApiKeysService) private readonly keys: ApiKeysService) {}

  @Get()
  @RequirePermission('integrations:manage')
  list(@CurrentCompany() company: CompanyContext) {
    return this.keys.list(company);
  }

  @Post()
  @RequirePermission('integrations:manage')
  create(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.keys.create(company, body);
  }

  @Delete(':id')
  @RequirePermission('integrations:manage')
  revoke(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.keys.revoke(company, id);
  }
}

/**
 * M22-09 the public API v1. No session: the key in "Authorization: Bearer whapi_…" is the only proof
 * (a cookie is never read here); the service checks the key, its limits and its scope on every call.
 */
@Controller('open')
export class OpenApiController {
  constructor(@Inject(OpenApiService) private readonly open: OpenApiService) {}

  private caller(request: Request) {
    return this.open.caller(request.headers.authorization, connectionAddress(request));
  }

  @Public()
  @Get('contacts')
  async contacts(@Req() request: Request, @Query() query: Record<string, unknown>) {
    return this.open.listContacts(await this.caller(request), query);
  }

  @Public()
  @Put('contacts')
  async upsert(@Req() request: Request, @Res({ passthrough: true }) response: Response, @Body() body: unknown) {
    const result = await this.open.upsertContact(await this.caller(request), body);
    response.status(result.created ? 201 : 200);
    return result;
  }

  @Public()
  @Get('contacts/:id')
  async contact(@Req() request: Request, @Param('id') id: string) {
    return this.open.getContact(await this.caller(request), id);
  }

  @Public()
  @Post('contacts/:id/events')
  async event(@Req() request: Request, @Param('id') id: string, @Body() body: unknown) {
    return this.open.addEvent(await this.caller(request), id, body);
  }

  @Public()
  @Get('segments')
  async segments(@Req() request: Request, @Query() query: Record<string, unknown>) {
    return this.open.listSegments(await this.caller(request), query);
  }

  @Public()
  @Get('campaigns')
  async campaigns(@Req() request: Request, @Query() query: Record<string, unknown>) {
    return this.open.listCampaigns(await this.caller(request), query);
  }

  @Public()
  @Post('graphql')
  @HttpCode(200)
  async graphql(@Req() request: Request, @Res({ passthrough: true }) response: Response, @Body() body: unknown) {
    const { status, answer } = await this.open.graphql(await this.caller(request), body);
    response.status(status);
    return answer;
  }

  /** The schema as SDL: public, it holds no company data. */
  @Public()
  @Get('graphql/schema')
  @Header('Content-Type', 'text/plain; charset=utf-8')
  schema() {
    return schemaSdl();
  }
}
