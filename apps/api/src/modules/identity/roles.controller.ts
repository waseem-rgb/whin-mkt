import { Body, Controller, Get, Inject, Param, Put } from '@nestjs/common';
import { ApiError } from '../../errors/api-error.js';
import { bodyOf } from '../tenant/company-input.js';
import { ApprovalLimitsService, type RoleLimits } from './approval-limits.service.js';
import { ALL_ROLE_KEYS, type AnyRoleKey, type Permission, PERMISSIONS, permissionsOf } from './permissions.js';
import { type CompanyContext, CurrentCompany, RequirePermission } from './session-context.js';

export type RoleView = { key: AnyRoleKey; permissions: Permission[]; limits: RoleLimits; brandScoped: boolean };

/** Settings → Roles & limits (M00-05): the built-in roles (read-only) and their approval limits. */
@Controller('roles')
export class RolesController {
  constructor(@Inject(ApprovalLimitsService) private readonly limits: ApprovalLimitsService) {}

  @Get()
  @RequirePermission('users:view')
  async list(@CurrentCompany() company: CompanyContext): Promise<{ permissions: Permission[]; items: RoleView[] }> {
    return { permissions: PERMISSIONS, items: this.view(await this.limits.list(company.tenantId)) };
  }

  /** PUT /v1/roles/:key/limits { maxAudience: 5000 | null, maxSpend: "10000.00" | null }. */
  @Put(':key/limits')
  @RequirePermission('limits:edit')
  async setLimits(@CurrentCompany() company: CompanyContext, @Param('key') key: string, @Body() body: unknown): Promise<{ permissions: Permission[]; items: RoleView[] }> {
    if (!(ALL_ROLE_KEYS as readonly string[]).includes(key)) throw ApiError.notFound();
    const limits = await this.limits.set(company.tenantId, company.userId, key as AnyRoleKey, bodyOf(body));
    return { permissions: PERMISSIONS, items: this.view(limits) };
  }

  private view(limits: RoleLimits[]): RoleView[] {
    return limits.map((limit) => ({ key: limit.role, permissions: permissionsOf(limit.role), limits: limit, brandScoped: limit.role === 'agency' }));
  }
}
