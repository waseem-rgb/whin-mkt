import { Controller, Get, Inject, Param, Res } from '@nestjs/common';
import type { Response } from 'express';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { ApiError } from '../../errors/api-error.js';
import { Public } from '../identity/session-context.js';
import { AbDeliveryService } from './ab-delivery.service.js';
import { readAbToken } from './ab-links.js';

/** A transparent 1 × 1 GIF. */
const PIXEL = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');

/**
 * M27-01: the open pixel and the click addresses of real A/B messages (the signed token is the key).
 * A bad token on the pixel still answers the picture (nothing is recorded); a click goes only to a
 * link of the message's own variant.
 */
@Controller('public/ab')
export class PublicAbController {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(AbDeliveryService) private readonly delivery: AbDeliveryService,
  ) {}

  @Get('o/:token')
  @Public()
  async open(@Param('token') token: string, @Res() response: Response) {
    const read = readAbToken(this.config.authSecret, String(token).replace(/\.gif$/, ''));
    if (read && read.link === null) await this.delivery.opened(read.tenantId, read.messageId).catch(() => undefined);
    response.setHeader('Content-Type', 'image/gif');
    response.setHeader('Cache-Control', 'no-store, max-age=0');
    response.status(200).end(PIXEL);
  }

  @Get('c/:token')
  @Public()
  async click(@Param('token') token: string, @Res() response: Response) {
    const read = readAbToken(this.config.authSecret, String(token));
    if (!read || read.link === null) throw ApiError.notFound();
    const url = await this.delivery.clicked(read.tenantId, read.messageId, read.link);
    if (!url) throw ApiError.notFound();
    response.setHeader('Cache-Control', 'no-store');
    response.redirect(302, url);
  }
}
