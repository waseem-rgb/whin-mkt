import { Body, Controller, Get, Inject, Put } from '@nestjs/common';
import { ApiError } from '../../errors/api-error.js';
import { type Language, LANGUAGES } from '../../errors/messages.js';
import { Database } from '../../database/database.js';
import { bodyOf, Checker } from '../tenant/company-input.js';
import { type Company, CompanyService } from '../tenant/company.service.js';
import { MembershipsService } from './memberships.service.js';
import type { RoleKey } from './roles.js';
import { type Permission, permissionsOf } from './permissions.js';
import { CurrentAuth, type RequestAuth, SignedInOnly } from './session-context.js';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { isPlatformAdmin } from '../platform/site-settings.js';

export const THEMES = ['light', 'dark', 'system'] as const;
export type Theme = (typeof THEMES)[number];

export type Preferences = { language: Language; theme: Theme; favourites: string[] | null };

export type SessionInfo = {
  user: { id: string; name: string; email: string } & Preferences;
  /** The open company, or null for someone with no membership. */
  company: Company | null;
  role: RoleKey | null;
  /** M00-05: what the role may do in the open company (the web hides what is not allowed). */
  permissions: Permission[];
  /** M00-05: an Agency member's assigned brands; null = every brand. */
  brandIds: string[] | null;
  /** Every company the person belongs to (for the company switch). */
  companies: { id: string; displayName: string; role: RoleKey }[];
  /** Hosted test site: a platform admin (PLATFORM_ADMIN_EMAILS) sees the platform portal link. */
  platformAdmin: boolean;
};

const MAX_FAVOURITES = 50;
const APP_ID = /^[a-z0-9-]{1,40}$/;

/**
 * Who is signed in (GET /v1/session), switching company, and the person's own preferences —
 * language, theme and Favourites, the same on every device (M00-04).
 */
@Controller()
export class SessionController {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(MembershipsService) private readonly memberships: MembershipsService,
    @Inject(CompanyService) private readonly companies: CompanyService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  @Get('session')
  @SignedInOnly()
  session(@CurrentAuth() auth: RequestAuth): Promise<SessionInfo> {
    return this.sessionInfo(auth);
  }

  /** Work in another of your companies. A company you don't belong to is "not found". */
  @Put('session/company')
  @SignedInOnly()
  async switchCompany(@CurrentAuth() auth: RequestAuth, @Body() body: unknown): Promise<SessionInfo> {
    const companyId = bodyOf(body).companyId;
    const membership = (await this.memberships.of(auth.user.id)).find((item) => item.tenantId === companyId);
    if (!membership) throw ApiError.notFound();
    await this.database.pool.query('UPDATE identity.sessions SET active_tenant_id = $1 WHERE id = $2', [
      membership.tenantId,
      auth.sessionId,
    ]);
    const brandIds = membership.role === 'agency' ? await this.memberships.brandsOf(auth.user.id, membership.tenantId) : null;
    return this.sessionInfo({ ...auth, tenantId: membership.tenantId, role: membership.role, brandIds });
  }

  @Get('me/preferences')
  @SignedInOnly()
  preferences(@CurrentAuth() auth: RequestAuth): Promise<Preferences> {
    return this.preferencesOf(auth.user.id);
  }

  @Put('me/preferences')
  @SignedInOnly()
  async savePreferences(@CurrentAuth() auth: RequestAuth, @Body() body: unknown): Promise<Preferences> {
    const input = bodyOf(body);
    const check = new Checker();
    const language = check.choice(input, 'language', LANGUAGES);
    const theme = check.choice(input, 'theme', THEMES);
    let favourites: string[] | null | undefined;
    if (input.favourites !== undefined) {
      const value = input.favourites;
      const valid =
        value === null ||
        (Array.isArray(value) && value.length <= MAX_FAVOURITES && value.every((id) => typeof id === 'string' && APP_ID.test(id)));
      if (valid) favourites = value === null ? null : [...new Set(value as string[])];
      else check.problems.push({ field: 'favourites', code: 'invalid_choice' });
    }
    check.done();
    const { rows } = await this.database.pool.query<{ preferred_language: Language; theme: Theme; favourites: string[] | null }>(
      `UPDATE identity.users
          SET preferred_language = coalesce($2, preferred_language),
              theme = coalesce($3, theme),
              favourites = CASE WHEN $4 THEN $5::jsonb ELSE favourites END,
              updated_at = now()
        WHERE id = $1
        RETURNING preferred_language, theme, favourites`,
      [auth.user.id, language ?? null, theme ?? null, favourites !== undefined, favourites ? JSON.stringify(favourites) : null],
    );
    const row = rows[0]!;
    return { language: row.preferred_language, theme: row.theme, favourites: row.favourites };
  }

  private async preferencesOf(userId: string): Promise<Preferences> {
    const { rows } = await this.database.pool.query<{ preferred_language: Language; theme: Theme; favourites: string[] | null }>(
      'SELECT preferred_language, theme, favourites FROM identity.users WHERE id = $1',
      [userId],
    );
    const row = rows[0];
    if (!row) throw new ApiError(401, 'unauthorized');
    return { language: row.preferred_language, theme: row.theme, favourites: row.favourites };
  }

  private async sessionInfo(auth: RequestAuth): Promise<SessionInfo> {
    const memberships = await this.memberships.of(auth.user.id);
    // Each company's name is read inside that company (row-level security), one at a time.
    const companies = await Promise.all(
      memberships.map(async (membership) => {
        const company = await this.companies.get(membership.tenantId);
        return { company, role: membership.role };
      }),
    );
    return {
      user: { id: auth.user.id, name: auth.user.name, email: auth.user.email, ...(await this.preferencesOf(auth.user.id)) },
      company: companies.find((item) => item.company.id === auth.tenantId)?.company ?? null,
      role: auth.role,
      permissions: auth.role ? permissionsOf(auth.role) : [],
      brandIds: auth.role === 'agency' ? (auth.brandIds ?? []) : null,
      companies: companies.map(({ company, role }) => ({ id: company.id, displayName: company.displayName, role })),
      platformAdmin: isPlatformAdmin(this.config, auth.user.email),
    };
  }
}
