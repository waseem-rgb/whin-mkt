import { type CanActivate, type ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { fromNodeHeaders } from 'better-auth/node';
import type { Response } from 'express';
import { ApiError } from '../../errors/api-error.js';
import { type Language, LANGUAGES } from '../../errors/messages.js';
import { Database } from '../../database/database.js';
import { AUTH, type Auth, SESSION_MAX_DAYS } from './auth.js';
import { setRequestPerson } from '../audit/request-context.js';
import { MembershipsService } from './memberships.service.js';
import { BRAND_SCOPED_ROLES, type Permission } from './permissions.js';
import {
  companyOf,
  PERMISSION_METADATA,
  PUBLIC_METADATA,
  type RequestWithAuth,
  SIGNED_IN_ONLY_METADATA,
} from './session-context.js';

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
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC_METADATA, [context.getHandler(), context.getClass()])) {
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
    const chosen = (found.session as { activeTenantId?: string | null }).activeTenantId;
    // A company the person has left (or never belonged to) is never used.
    const membership = memberships.find((item) => item.tenantId === chosen) ?? memberships[0] ?? null;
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
      role: membership?.role ?? null,
      brandIds: membership && BRAND_SCOPED_ROLES.includes(membership.role) ? await this.memberships.brandsOf(found.user.id, membership.tenantId) : null,
    };
    if (permission) {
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
