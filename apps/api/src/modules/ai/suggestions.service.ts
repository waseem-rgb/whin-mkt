// M02-03: AI suggestions (REQUIREMENTS AI-2): a proposed value for one field of one record, with a
// confidence (0–1; high ≥ 0.85, medium 0.65–0.84, low < 0.65) and reasons (codes with values, put
// into words by the app). A person Accepts, Changes or Dismisses it; Accept and Change go through
// the target's owning service; Undo is possible for 30 seconds, only by the person who decided,
// and reverts exactly what was applied. Every decision is on the row and in the audit log.
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { asUser, AuditService } from '../audit/audit.service.js';
import { objectWithOnly } from '../contacts/contact-input.js';
import { can, type CompanyContext } from '../identity/session-context.js';
import { AGENTS, type AgentKey, isAgentKey } from './agents.js';
import { SuggestionTargets } from './suggestion-targets.js';

export const UNDO_SECONDS = 30;

export type SuggestionReason = { code: string; params: Record<string, string | number> };
export type SuggestionStatus = 'proposed' | 'accepted' | 'changed' | 'dismissed' | 'undone';

export type SuggestionView = {
  id: string;
  agent: string;
  agentName: string;
  targetType: string;
  targetId: string;
  field: string;
  proposed: unknown;
  confidence: string;
  reasons: SuggestionReason[];
  status: SuggestionStatus;
  finalValue: unknown;
  createdAt: string;
  decidedAt: string | null;
  /** Seconds left to undo, for the person who decided (0 when it can no longer be undone). */
  undoSecondsLeft: number;
};

type Row = {
  id: string;
  user_id: string;
  agent: string;
  target_type: string;
  target_id: string;
  target_field: string;
  proposed: unknown;
  confidence: string;
  reasons: SuggestionReason[];
  status: SuggestionStatus;
  final_value: unknown;
  applied: unknown;
  created_at: Date;
  decided_at: Date | null;
  decided_by: string | null;
  undo_left: number | null;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COLUMNS = `*, GREATEST(0, ${UNDO_SECONDS} - extract(epoch FROM now() - decided_at))::int AS undo_left`;

@Injectable()
export class SuggestionsService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(SuggestionTargets) private readonly targets: SuggestionTargets,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  /** Saves a new suggestion (made by an agent for this person). */
  async create(
    client: pg.PoolClient,
    company: CompanyContext,
    input: { agent: AgentKey; targetType: string; targetId: string; field: string; proposed: unknown; confidence: number; reasons: SuggestionReason[]; runId?: string | null },
  ): Promise<SuggestionView> {
    if (!this.targets.get(input.targetType)) throw new Error(`Unknown suggestion target ${input.targetType}`);
    const confidence = Math.min(1, Math.max(0, Math.round(input.confidence * 100) / 100));
    const { rows } = await client.query<Row>(
      `INSERT INTO ai.suggestions (user_id, agent, target_type, target_id, target_field, proposed, confidence, reasons, run_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING ${COLUMNS}`,
      [company.userId, input.agent, input.targetType, input.targetId, input.field, JSON.stringify(input.proposed), confidence, JSON.stringify(input.reasons), input.runId ?? null],
    );
    return view(rows[0]!, company.userId);
  }

  /** The open suggestion of a record, if any (any member who may decide sees it). */
  async open(client: pg.PoolClient, targetType: string, targetId: string): Promise<Row | undefined> {
    const { rows } = await client.query<Row>(`SELECT ${COLUMNS} FROM ai.suggestions WHERE target_type = $1 AND target_id = $2 AND status = 'proposed' ORDER BY created_at DESC LIMIT 1`, [targetType, targetId]);
    return rows[0];
  }

  /** Open suggestions of a record, and this person's decisions that can still be undone. */
  async list(company: CompanyContext, query: { targetType?: unknown; targetId?: unknown }): Promise<{ items: SuggestionView[] }> {
    const target = typeof query.targetType === 'string' ? this.targets.get(query.targetType) : undefined;
    if (!target || typeof query.targetId !== 'string' || !UUID.test(query.targetId)) throw ApiError.notFound();
    if (!can(company, target.permission)) throw ApiError.forbidden();
    await target.visible?.(company, query.targetId);
    return this.database.inTenant(company.tenantId, async (client) => {
      const { rows } = await client.query<Row>(
        `SELECT ${COLUMNS} FROM ai.suggestions
          WHERE target_type = $1 AND target_id = $2
            AND (status = 'proposed' OR (status IN ('accepted', 'changed') AND decided_by = $3 AND decided_at > now() - interval '${UNDO_SECONDS} seconds'))
          ORDER BY created_at DESC LIMIT 10`,
        [target.type, query.targetId, company.userId],
      );
      return { items: rows.map((row) => view(row, company.userId)) };
    });
  }

  async decide(company: CompanyContext, id: string, action: 'accept' | 'change' | 'dismiss' | 'undo', body: unknown): Promise<SuggestionView> {
    if (!UUID.test(id)) throw ApiError.notFound();
    const input = objectWithOnly(body ?? {}, action === 'change' ? ['value'] : []);
    let after: { target: string; targetId: string } | null = null;
    const result = await this.database.inTenant(company.tenantId, async (client) => {
      const { rows } = await client.query<Row>(`SELECT ${COLUMNS} FROM ai.suggestions WHERE id = $1 FOR UPDATE`, [id]);
      const row = rows[0];
      const target = row && this.targets.get(row.target_type);
      if (!row || !target) throw ApiError.notFound();
      if (!can(company, target.permission)) throw ApiError.forbidden();
      const agentName = isAgentKey(row.agent) ? AGENTS[row.agent].name : row.agent;
      const person = asUser({ id: company.userId, name: company.userName });
      const record = { type: 'ai_suggestion' as const, id: row.id, label: `${row.target_type}.${row.target_field}` };

      if (action === 'undo') {
        if (row.status !== 'accepted' && row.status !== 'changed') throw new ApiError(409, 'suggestion_not_undoable');
        if (row.decided_by !== company.userId) throw new ApiError(403, 'suggestion_undo_not_yours');
        if (!row.undo_left || row.undo_left <= 0) throw new ApiError(409, 'suggestion_undo_expired');
        await target.revert(client, company, { targetId: row.target_id, applied: row.applied, agentName });
        await client.query(`UPDATE ai.suggestions SET status = 'undone' WHERE id = $1`, [id]);
        await this.audit.record(client, { action: 'undo', record, before: { status: row.status, value: target.describe(row.applied) }, after: { status: 'undone', suggestedBy: agentName }, actor: person });
      } else {
        if (row.status !== 'proposed') throw new ApiError(409, 'suggestion_decided');
        if (action === 'dismiss') {
          await client.query(`UPDATE ai.suggestions SET status = 'dismissed', decided_at = now(), decided_by = $2 WHERE id = $1`, [id, company.userId]);
          await this.audit.record(client, { action: 'dismiss', record, after: { status: 'dismissed', proposed: target.describe(row.proposed), suggestedBy: agentName }, actor: person });
        } else {
          const value = action === 'change' ? target.check(input.value) : row.proposed;
          const applied = await target.apply(client, company, { targetId: row.target_id, value, agentName });
          const status = action === 'change' ? 'changed' : 'accepted';
          await client.query(`UPDATE ai.suggestions SET status = $2, final_value = $3, applied = $4, decided_at = now(), decided_by = $5 WHERE id = $1`, [
            id,
            status,
            JSON.stringify(value),
            JSON.stringify(applied ?? null),
            company.userId,
          ]);
          await this.audit.record(client, {
            action: action === 'change' ? 'change' : 'accept',
            record,
            after: { status, proposed: target.describe(row.proposed), ...(action === 'change' && { value: target.describe(value) }), confidence: row.confidence, suggestedBy: agentName },
            actor: person,
          });
        }
      }
      after = { target: row.target_type, targetId: row.target_id };
      const { rows: fresh } = await client.query<Row>(`SELECT ${COLUMNS} FROM ai.suggestions WHERE id = $1`, [id]);
      return view(fresh[0]!, company.userId);
    });
    const done = after as { target: string; targetId: string } | null;
    if (done && action !== 'dismiss') this.targets.get(done.target)?.afterCommit?.(company, done.targetId);
    return result;
  }
}

function view(row: Row, userId: string): SuggestionView {
  const undoable = (row.status === 'accepted' || row.status === 'changed') && row.decided_by === userId;
  return {
    id: row.id,
    agent: row.agent,
    agentName: isAgentKey(row.agent) ? AGENTS[row.agent].name : row.agent,
    targetType: row.target_type,
    targetId: row.target_id,
    field: row.target_field,
    proposed: row.proposed,
    confidence: Number(row.confidence).toFixed(2),
    reasons: row.reasons,
    status: row.status,
    finalValue: row.final_value,
    createdAt: row.created_at.toISOString(),
    decidedAt: row.decided_at?.toISOString() ?? null,
    undoSecondsLeft: undoable ? (row.undo_left ?? 0) : 0,
  };
}
