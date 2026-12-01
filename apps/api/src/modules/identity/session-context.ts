import { createParamDecorator, type ExecutionContext, SetMetadata } from '@nestjs/common';
import type { Request } from 'express';
import { ApiError } from '../../errors/api-error.js';
import type { Language } from '../../errors/messages.js';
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
};

export type RequestWithAuth = Request & { auth?: RequestAuth };

export const PUBLIC_METADATA = 'whinmkt:public';

/** Marks an endpoint that works without signing in (health, invitation links). */
export const Public = () => SetMetadata(PUBLIC_METADATA, true);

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
export type CompanyContext = { tenantId: string; role: RoleKey; userId: string; userName: string };

export const CurrentCompany = createParamDecorator((_data: unknown, context: ExecutionContext): CompanyContext => {
  const auth = authOf(context);
  if (!auth.tenantId || !auth.role) throw new ApiError(403, 'no_company');
  return { tenantId: auth.tenantId, role: auth.role, userId: auth.user.id, userName: auth.user.name };
});

/** Until M00-05 (permissions): only an owner may change company settings, brands and members. */
export function requireOwner(company: CompanyContext): void {
  if (company.role !== 'owner') throw ApiError.forbidden();
}
