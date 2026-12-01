// M02-03: what each kind of record an AI suggestion is about lets a person do with it (as in
// WHIN-Finance's AiSuggestionTargets). A module that makes suggestions registers its target type:
// the permission a person needs to decide (never less than doing the change by hand), how to apply
// a value through the owning module's service, and how to revert exactly what was applied. A type
// nobody registered cannot be decided.
import { Injectable } from '@nestjs/common';
import type pg from 'pg';
import type { Permission } from '../identity/permissions.js';
import type { CompanyContext } from '../identity/session-context.js';

export type SuggestionTarget = {
  /** e.g. "contact_tags". */
  type: string;
  permission: Permission;
  /** Checks a value the person typed (Change) and returns it cleaned; throws ApiError when wrong. */
  check(value: unknown): unknown;
  /**
   * Applies the value in the caller's transaction, audited as the person with the agent noted.
   * Returns exactly what it changed (kept on the suggestion for Undo). Throws not found when the
   * person may not see the record.
   */
  apply(client: pg.PoolClient, company: CompanyContext, change: { targetId: string; value: unknown; agentName: string }): Promise<unknown>;
  /** Reverts only `applied`, in the caller's transaction (safe to repeat). */
  revert(client: pg.PoolClient, company: CompanyContext, change: { targetId: string; applied: unknown; agentName: string }): Promise<void>;
  /** A short label of the value for the audit log ("vip, loyal"). */
  describe(value: unknown): string;
  /** CW-7: throws not found when the person may not see the record (e.g. out of their brands). */
  visible?(company: CompanyContext, targetId: string): Promise<void>;
  /** After the transaction commits (e.g. queue a CRM push). */
  afterCommit?(company: CompanyContext, targetId: string): void;
};

@Injectable()
export class SuggestionTargets {
  private readonly targets = new Map<string, SuggestionTarget>();

  register(target: SuggestionTarget): void {
    if (this.targets.has(target.type)) throw new Error(`Suggestion target "${target.type}" is registered twice`);
    this.targets.set(target.type, target);
  }

  get(type: string): SuggestionTarget | undefined {
    return this.targets.get(type);
  }
}
