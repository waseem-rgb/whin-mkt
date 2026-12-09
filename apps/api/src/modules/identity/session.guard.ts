import { type CanActivate, type ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { fromNodeHeaders } from 'better-auth/node';
import type { Response } from 'express';
import { ApiError } from '../../errors/api-error.js';
import { type Language, LANGUAGES } from '../../errors/messages.js';
import { Database } from '../../database/database.js';
import { AUTH, type Auth, SESSION_MAX_DAYS } from './auth.js';
import { markPublicRoute, setRequestPerson } from '../audit/request-context.js';
import { MembershipsService } from './memberships.service.js';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { isPlatformAdmin, userBlocked } from '../platform/site-settings.js';
import { BRAND_SCOPED_ROLES, type Permission } from './permissions.js';
import {
  companyOf,
  PERMISSION_METADATA,
  PUBLIC_METADATA,
  type RequestWithAuth,
  SIGNED_IN_ONLY_METADATA,
} from './session-context.js';

/** R1 CW-1: the web app names the company its page was loaded for on every change. */
export const COMPANY_HEADER = 'x-company-id';
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Runs before every /v1 endpoint. Without a valid session cookie the answer is 401, except for
 * endpoints marked @Public(). The company comes from the session and is checked against the
 * person's memberships on every request, so leaving a company takes effect at once.
 *
 * M00-05 (R-ROLE-1): then the endpoint's @RequirePermission is checked against the role in that
 * company (403 forbidden without it). An endpoint with neither @RequirePermission, @SignedInOnly
 * nor @Public is refused, so a forgotten check fails closed.
 */
@Injectable()
export class SessionGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(AUTH) private readonly auth: Auth,
    @Inject(MembershipsService) private readonly memberships: MembershipsService,
    @Inject(Database) private readonly database: Database,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC_METADATA, [context.getHandler(), context.getClass()])) {
      // A disabled or deleted company's public pages, forms, tracking and webhooks answer 404.
      markPublicRoute();
      return true;
    }
    const targets = [context.getHandler(), context.getClass()];
    const permission = this.reflector.getAllAndOverride<Permission | undefined>(PERMISSION_METADATA, targets);
    const signedInOnly = this.reflector.getAllAndOverride<boolean | undefined>(SIGNED_IN_ONLY_METADATA, targets);
    const http = context.switchToHttp();
    const request = http.getRequest<RequestWithAuth>();
    const { headers, response: found } = await this.auth.api.getSession({
      headers: fromNodeHeaders(request.headers),
      returnHeaders: true,
    });
    if (!found) throw new ApiError(401, 'unauthorized');
    // However active, a session ends 30 days after signing in (ASVS L2): sign in again.
    if (Date.now() - new Date(found.session.createdAt).getTime() > SESSION_MAX_DAYS * 24 * 60 * 60 * 1000) {
      await this.database.pool.query('DELETE FROM identity.sessions WHERE id = $1', [found.session.id]);
      throw new ApiError(401, 'unauthorized');
    }
    // A session that was extended sends its refreshed cookie back.
    const refreshed = headers.getSetCookie();
    if (refreshed.length > 0) http.getResponse<Response>().append('Set-Cookie', refreshed);

    const memberships = await this.memberships.of(found.user.id);
    // Hosted test site: every company of this person is disabled (or deleted) by the platform team:
    // nothing works until it is switched on again. A platform admin keeps the platform portal and
    // their session (with no company).
    if (memberships.length === 0 && !isPlatformAdmin(this.config, found.user.email) && (await userBlocked(this.database.pool, found.user.id))) {
      throw new ApiError(403, 'company_disabled');
    }
    const chosen = (found.session as { activeTenantId?: string | null }).activeTenantId;
    // A company the person has left (or never belonged to) is never used. R1 CW-1: nor is another
    // one taken silently in its place: company work is refused (409 company_left) until the web
    // switches company explicitly. Only a session that never chose one starts in the first.
    const left = Boolean(chosen) && !memberships.some((item) => item.tenantId === chosen);
    const membership = left ? null : (memberships.find((item) => item.tenantId === chosen) ?? memberships[0] ?? null);
    // M00-09: the audit log names this person for everything this request changes.
    setRequestPerson({ id: found.user.id, name: found.user.name });
    request.auth = {
      user: {
        id: found.user.id,
        name: found.user.name,
        email: found.user.email,
        language: await this.languageOf(found.user.id),
      },
      sessionId: found.session.id,
      tenantId: membership?.tenantId ?? null,
      companyLeft: left,
      role: membership?.role ?? null,
      brandIds: membership && BRAND_SCOPED_ROLES.includes(membership.role) ? await this.memberships.brandsOf(found.user.id, membership.tenantId) : null,
    };
    if (permission) {
      // R1 CW-1: a change sent from a page that was loaded for another company (another tab
      // switched company since) is refused; the web reloads the page.
      const pageCompany = request.headers[COMPANY_HEADER];
      if (!SAFE_METHODS.has(request.method) && typeof pageCompany === 'string' && pageCompany !== request.auth.tenantId) {
        throw new ApiError(409, 'company_changed');
      }
      // No company: 403 no_company. A role without the permission: 403 forbidden.
      if (!companyOf(request.auth).permissions.includes(permission)) throw ApiError.forbidden();
    } else if (!signedInOnly) {
      throw ApiError.forbidden();
    }
    return true;
  }

  private async languageOf(userId: string): Promise<Language> {
    const { rows } = await this.database.pool.query<{ preferred_language: string }>(
      'SELECT preferred_language FROM identity.users WHERE id = $1',
      [userId],
    );
    const language = rows[0]?.preferred_language;
    return (LANGUAGES as readonly string[]).includes(language ?? '') ? (language as Language) : 'en';
  }
}
