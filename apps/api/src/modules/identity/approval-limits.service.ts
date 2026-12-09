import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { AuditService } from '../audit/audit.service.js';
import { compareAmounts, isAmount, normaliseAmount } from './decimal-amount.js';
import { ALL_ROLE_KEYS, type AnyRoleKey } from './permissions.js';

/**
 * R-ROLE-2: what one person (or agent) may do without approval. `maxAudience`: the most people one
 * send may reach; `maxSpend`: the most one item may commit, in the company's currency (a decimal
 * string, never a float). null = no limit; 0 = everything needs approval.
 */
export type ApprovalLimit = { maxAudience: number | null; maxSpend: string | null; currency: string };
export type RoleLimits = ApprovalLimit & { role: AnyRoleKey; editable: boolean; isDefault: boolean };

/** Roles whose limits an Owner may change. The Owner has no limit and approves above the others. */
export const LIMITED_ROLES = ALL_ROLE_KEYS.filter((role): role is Exclude<AnyRoleKey, 'owner'> => role !== 'owner');

/**
 * The defaults until an Owner changes them. Spend depends on the currency (the same number would
 * mean very different money in INR and AED); any other currency uses the AED-sized numbers.
 */
const DEFAULT_SPEND: Record<string, Partial<Record<AnyRoleKey, string>>> = {
  INR: { marketing_manager: '100000', marketer: '10000' },
  AED: { marketing_manager: '5000', marketer: '500' },
};
const DEFAULT_AUDIENCE: Record<AnyRoleKey, number | null> = {
  owner: null,
  marketing_manager: 50000,
  marketer: 5000,
  viewer: 0,
  agency: 0,
  ai_agent: 0,
};

export function defaultLimit(role: AnyRoleKey, currency: string): ApprovalLimit {
  if (role === 'owner') return { maxAudience: null, maxSpend: null, currency };
  const spend = (DEFAULT_SPEND[currency] ?? DEFAULT_SPEND.AED!)[role] ?? '0';
  return { maxAudience: DEFAULT_AUDIENCE[role], maxSpend: spend, currency };
}

/**
 * What M00-08 (Inbox) and M07 (sends) ask before acting. `spend` is a decimal string; `currency`,
 * when given, must be the company's currency (amounts are never converted).
 */
export type ApprovalCheck = { audienceSize?: number; spend?: string; currency?: string };
export type ApprovalAnswer = {
  needed: boolean;
  /** Which limit the action is over. */
  reasons: ('audience_over_limit' | 'spend_over_limit')[];
  limit: ApprovalLimit;
};

/**
 * Whether an action within these limits needs someone's approval first (pure; no database). A bad
 * input is the caller's mistake, refused as 400 validation_failed: audienceSize not a whole number
 * ≥ 0 or spend not a decimal string (field_invalid), or spend in another currency (currency_mismatch).
 */
export function needsApprovalWithin(limit: ApprovalLimit, check: ApprovalCheck): ApprovalAnswer {
  const problems: FieldProblem[] = [];
  const audienceOk = check.audienceSize === undefined || (Number.isInteger(check.audienceSize) && check.audienceSize >= 0);
  const spendOk = check.spend === undefined || isAmount(check.spend);
  if (!audienceOk) problems.push({ field: 'audienceSize', code: 'field_invalid' });
  if (!spendOk) problems.push({ field: 'spend', code: 'field_invalid' });
  if (check.currency !== undefined && check.currency !== limit.currency) problems.push({ field: 'currency', code: 'currency_mismatch' });
  if (problems.length) throw ApiError.invalidFields(problems);
  const reasons: ApprovalAnswer['reasons'] = [];
  if (check.audienceSize !== undefined && limit.maxAudience !== null && check.audienceSize > limit.maxAudience) reasons.push('audience_over_limit');
  if (check.spend !== undefined && limit.maxSpend !== null && compareAmounts(check.spend, limit.maxSpend) > 0) reasons.push('spend_over_limit');
  return { needed: reasons.length > 0, reasons, limit };
}

type LimitRow = { role: AnyRoleKey; max_audience: number | null; max_spend: string | null };

/** Approval limits per company and role (M00-05). */
@Injectable()
export class ApprovalLimitsService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  /** Every role's limits in the company (defaults where none was set). */
  list(tenantId: string): Promise<RoleLimits[]> {
    return this.database.inTenant(tenantId, (client) => this.read(client));
  }

  /** One role's limit in the company. */
  async limitOf(tenantId: string, role: AnyRoleKey): Promise<ApprovalLimit> {
    const { maxAudience, maxSpend, currency } = (await this.list(tenantId)).find((item) => item.role === role)!;
    return { maxAudience, maxSpend, currency };
  }

  /**
   * limits.needsApproval(user, { audienceSize, spend }): true when the action is over the person's
   * role limits in their company, so it must wait in the Inbox (M00-08). `spend` is a decimal string
   * in the company's currency. An Owner never needs approval.
   */
  async needsApproval(user: { tenantId: string; role: AnyRoleKey }, check: ApprovalCheck): Promise<ApprovalAnswer> {
    return needsApprovalWithin(await this.limitOf(user.tenantId, user.role), check);
  }

  /**
   * QA-14: a send outside a campaign (a campaign's audience was approved with the campaign) goes only
   * within the sender's audience limit; over it the send is refused (send_over_limit) and someone
   * whose limit covers it (or an approved campaign) must send it.
   */
  async refuseSendOverLimit(company: { tenantId: string; role: AnyRoleKey }, audienceSize: number): Promise<void> {
    const answer = await this.needsApproval(company, { audienceSize });
    if (answer.needed) throw new ApiError(409, 'send_over_limit', [], {}, { audience: audienceSize, limit: answer.limit.maxAudience });
  }

  /** An Owner sets one role's limits; null = no limit. */
  set(tenantId: string, userId: string, role: AnyRoleKey, body: Record<string, unknown>): Promise<RoleLimits[]> {
    if (!(LIMITED_ROLES as readonly string[]).includes(role)) throw ApiError.notFound();
    const problems: FieldProblem[] = [];
    const audience = body.maxAudience;
    const spend = body.maxSpend;
    const audienceOk = audience === null || (typeof audience === 'number' && Number.isInteger(audience) && audience >= 0 && audience <= 2_000_000_000);
    const spendOk = spend === null || isAmount(spend);
    if (!audienceOk) problems.push({ field: 'maxAudience', code: audience === undefined ? 'field_required' : 'field_invalid' });
    if (!spendOk) problems.push({ field: 'maxSpend', code: spend === undefined ? 'field_required' : 'field_invalid' });
    if (problems.length) throw ApiError.invalidFields(problems);
    return this.database.inTenant(tenantId, async (client) => {
      // One change at a time per company, so the "before" is the one this change replaces.
      await client.query('SELECT 1 FROM tenant.companies WHERE id = $1 FOR UPDATE', [tenantId]);
      const before = (await this.read(client)).find((item) => item.role === role)!;
      await client.query(
        `INSERT INTO identity.approval_limits (role, max_audience, max_spend, updated_by) VALUES ($1, $2, $3, $4)
         ON CONFLICT (tenant_id, role) DO UPDATE
           SET max_audience = excluded.max_audience, max_spend = excluded.max_spend,
               updated_by = excluded.updated_by, updated_at = now()`,
        [role, audience, spend, userId],
      );
      const limits = await this.read(client);
      const after = limits.find((item) => item.role === role)!;
      await this.audit.record(client, {
        action: 'update',
        record: { type: 'approval_limit', id: role, label: role },
        before: { maxAudience: before.maxAudience, maxSpend: before.maxSpend, currency: before.currency },
        after: { maxAudience: after.maxAudience, maxSpend: after.maxSpend, currency: after.currency },
      });
      return limits;
    });
  }

  /**
   * M00-11: a new company starts with every limited role's default written down, so an Owner sees
   * the same numbers the checks use. Runs inside the new company's transaction.
   */
  async createDefaults(client: pg.PoolClient, currency: string, userId: string): Promise<void> {
    for (const role of LIMITED_ROLES) {
      const limit = defaultLimit(role, currency);
      await client.query(
        'INSERT INTO identity.approval_limits (role, max_audience, max_spend, updated_by) VALUES ($1, $2, $3, $4)',
        [role, limit.maxAudience, limit.maxSpend, userId],
      );
    }
  }

  private async read(client: pg.PoolClient): Promise<RoleLimits[]> {
    const { rows: company } = await client.query<{ currency: string }>('SELECT currency FROM tenant.companies');
    const currency = company[0]?.currency;
    if (!currency) throw ApiError.notFound();
    const { rows } = await client.query<LimitRow>('SELECT role, max_audience, max_spend::text AS max_spend FROM identity.approval_limits');
    return ALL_ROLE_KEYS.map((role) => {
      const saved = rows.find((row) => row.role === role);
      const limit = saved
        ? { maxAudience: saved.max_audience, maxSpend: saved.max_spend === null ? null : normaliseAmount(saved.max_spend), currency }
        : defaultLimit(role, currency);
      return { role, ...limit, editable: role !== 'owner', isDefault: !saved };
    });
  }
}
