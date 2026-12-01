import { Body, Controller, Get, Headers, HttpCode, Inject, Param, Post, Res } from '@nestjs/common';
import type { Response } from 'express';
import { languageFrom } from '../../errors/messages.js';
import { CountryPacksService, type LocalisedResult, type PackSummary } from './country-packs.service.js';
import type { LoadedPack } from './pack-types.js';
import { parseCheckRequest } from './send-input.js';
import { RequirePermission } from '../identity/session-context.js';

/** M00-07: read the country packs and check an intended send against the rules engine. */
@Controller('country-packs')
export class CountryPacksController {
  constructor(@Inject(CountryPacksService) private readonly service: CountryPacksService) {}

  @Get()
  @RequirePermission('country-packs:view')
  list(): { items: PackSummary[] } {
    return { items: this.service.list() };
  }

  @Post('check')
  @RequirePermission('country-packs:check')
  @HttpCode(200)
  check(
    @Body() body: unknown,
    @Headers('accept-language') acceptLanguage: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): LocalisedResult {
    const { pack, send } = parseCheckRequest(body, this.service.all());
    const language = languageFrom(acceptLanguage);
    response.setHeader('Content-Language', language);
    return this.service.check(pack, send, language);
  }

  @Get(':code')
  @RequirePermission('country-packs:view')
  get(@Param('code') code: string): LoadedPack {
    return this.service.get(code);
  }
}
