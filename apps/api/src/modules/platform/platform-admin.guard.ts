import { type CanActivate, type ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { fromNodeHeaders } from 'better-auth/node';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { ApiError } from '../../errors/api-error.js';
import { setRequestPerson } from '../audit/request-context.js';
import { AUTH, type Auth, SESSION_MAX_DAYS } from '../identity/auth.js';
import { isPlatformAdmin } from './site-settings.js';
import type { Request } from 'express';

export type PlatformAdmin = { id: string; name: string; email: string };
export type RequestWithPlatformAdmin = Request & { platformAdmin?: PlatformAdmin };

/**
 * The /v1/platform API: only a signed-in platform admin (PLATFORM_ADMIN_EMAILS, normal sign-in with
 * the emailed code). Everyone else, signed in or not, gets 404 (the API does not reveal it exists).
 * The routes are @Public() for the session guard, so a platform admin whose own company is
 * disabled still gets here.
 */
@Injectable()
export class PlatformAdminGuard implements CanActivate {
  constructor(
    @Inject(AUTH) private readonly auth: Auth,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<RequestWithPlatformAdmin>();
    if (this.config.platformAdminEmails.length === 0) throw ApiError.notFound();
    const found = await this.auth.api.getSession({ headers: fromNodeHeaders(request.headers) }).catch(() => null);
    if (!found || !isPlatformAdmin(this.config, found.user.email)) throw ApiError.notFound();
    if (Date.now() - new Date(found.session.createdAt).getTime() > SESSION_MAX_DAYS * 24 * 60 * 60 * 1000) throw ApiError.notFound();
    request.platformAdmin = { id: found.user.id, name: found.user.name, email: found.user.email.toLowerCase() };
    setRequestPerson({ id: found.user.id, name: found.user.name });
    return true;
  }
}
