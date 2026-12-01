import { createParamDecorator, type ExecutionContext, SetMetadata } from '@nestjs/common';
import type { Request } from 'express';
import { ApiError } from '../../errors/api-error.js';
import type { Language } from '../../errors/messages.js';
import { BRAND_SCOPED_ROLES, type Permission, permissionsOf } from './permissions.js';
import type { RoleKey } from './roles.js';

export type SignedInUser = { id: string; name: string; email: string; language: Language };

/** Who is calling, worked out by SessionGuard from the session cookie alone. */
export type RequestAuth = {
  user: SignedInUser;
  sessionId: string;
  /** The company this session works in (one of the person's memberships), or null if none. */
  tenantId: string | null;
  /** The person's role key in that company. */
  role: RoleKey | null;
  /** M00-05: for a brand-scoped role (Agency), the brands assigned to them; null = every brand. */
  brandIds: string[] | null;
  /** R1 CW-1: the session's open company is one the person no longer belongs to. */
  companyLeft?: boolean;
};

export type RequestWithAuth = Request & { auth?: RequestAuth };

export const PUBLIC_METADATA = 'whinmkt:public';

/** Marks an endpoint that works without signing in (health, invitation links). */
export const Public = () => SetMetadata(PUBLIC_METADATA, true);

export const PERMISSION_METADATA = 'whinmkt:permission';
export const SIGNED_IN_ONLY_METADATA = 'whinmkt:signed-in-only';

/**
 * M00-05 (R-ROLE-1): the permission an endpoint needs, e.g. @RequirePermission('brands:manage').
 * The session guard refuses a caller whose role lacks it (403 forbidden) before the handler runs.
 * Every endpoint says @RequirePermission, @SignedInOnly or @Public; one that says none is refused.
 */
export const RequirePermission = (permission: Permission) => SetMetadata(PERMISSION_METADATA, permission);

/** M00-05: any signed-in person may call it, whatever their role (their session, preferences…). */
export const SignedInOnly = () => SetMetadata(SIGNED_IN_ONLY_METADATA, true);

function authOf(context: ExecutionContext): RequestAuth {
  const auth = context.switchToHttp().getRequest<RequestWithAuth>().auth;
  if (!auth) throw new Error('No session on this request: is the endpoint marked @Public()?');
  return auth;
}

/** The signed-in person and their open company. */
export const CurrentAuth = createParamDecorator((_data: unknown, context: ExecutionContext) => authOf(context));

/**
 * The company this request works for: from the signed-in session, checked against the person's
 * memberships on every request. Never from anything the browser sends.
 */
export type CompanyContext = {
  tenantId: string;
  role: RoleKey;
  userId: string;
  userName: string;
  /** What the role may do (permissions.ts). */
  permissions: Permission[];
  /** M00-05: the brands an Agency member is assigned to; null = every brand of the company. */
  brandIds: string[] | null;
};

export function companyOf(auth: RequestAuth): CompanyContext {
  if (auth.companyLeft) throw new ApiError(409, 'company_left');
  if (!auth.tenantId || !auth.role) throw new ApiError(403, 'no_company');
  return {
    tenantId: auth.tenantId,
    role: auth.role,
    userId: auth.user.id,
    userName: auth.user.name,
    permissions: permissionsOf(auth.role),
    brandIds: BRAND_SCOPED_ROLES.includes(auth.role) ? (auth.brandIds ?? []) : null,
  };
}

export const CurrentCompany = createParamDecorator((_data: unknown, context: ExecutionContext): CompanyContext => companyOf(authOf(context)));

export function can(company: CompanyContext, permission: Permission): boolean {
  return company.permissions.includes(permission);
}

/** M00-05: whether the person may see or work on this brand (Agency: assigned brands only). */
export function mayUseBrand(company: CompanyContext, brandId: string): boolean {
  return company.brandIds === null || company.brandIds.includes(brandId);
}
