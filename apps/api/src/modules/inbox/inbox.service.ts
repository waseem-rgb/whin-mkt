// M00-08: the Inbox. One place where everything that needs someone's approval waits: requests from
// people, and AI agents' proposals on behalf of people (principle 2, "agents propose, people
// approve"). A module registers its request types (registerType) and raises requests inside its
// own transaction (raise); people decide them here. Every decision is atomic (the request row is
// locked), safe against double clicks, written to the request's history and to the audit log in
// the same transaction. Who may do what: inbox-rules.ts. How to use it: docs/integrations/inbox.md.
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { type ErrorCode, type Language, messageIn } from '../../errors/messages.js';
import { hideSecrets } from '../audit/audit-values.js';
import { asAgent, asUser, type AuditAction, type AuditActor, AuditService } from '../audit/audit.service.js';
import { type ApprovalLimit, ApprovalLimitsService } from '../identity/approval-limits.service.js';
import { isAmount, normaliseAmount } from '../identity/decimal-amount.js';
import type { CompanyContext } from '../identity/session-context.js';
import {
  type Decider,
  type HistoryEvent,
  type LocalText,
  type RaiseInput,
  type Reason,
  type ReasonParam,
  type RequestForType,
  type Requester,
  type RequestStatus,
  type RequestTypeDefinition,
  type Risk,
  RISKS,
  TYPE_CODE,
} from './inbox-types.js';
import { type Actions, actionsFor, approveBlocker, type Blocker, blockerError, decideBlocker, isRequester, type RulePerson, type RuleRequest } from './inbox-rules.js';
import { type NumberFormat, reasonText, SHARED_REASONS } from './reason-texts.js';

export type InboxView = 'waiting' | 'raised' | 'all';
export type InboxQuery = { view?: InboxView; status?: RequestStatus; type?: string; sort?: 'newest' | 'oldest'; limit?: number };

export type RequesterView = { type: 'user' | 'agent'; id: string; name: string; agentName: string | null };

/** One row of the Inbox. */
export type InboxItem = {
  id: string;
  type: string;
  typeName: string;
  title: string;
  record: { type: string; id: string | null; label: string | null };
  requestedBy: RequesterView;
  requestedAt: string;
  status: RequestStatus;
  risk: Risk;
  sample: boolean;
  audienceSize: number | null;
  spend: { amount: string; currency: string } | null;
  confidence: string | null;
  /** M03-06: a notice to acknowledge (no Send back or Reject). */
  notice: boolean;
};

export type InboxDetail = InboxItem & {
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  /** Every field of before and after, with its name in the reader's language. */
  fields: { key: string; label: string; before: unknown; after: unknown }[];
  reasons: (Reason & { text: string })[];
  history: { event: HistoryEvent; actor: RequesterView; comment: string | null; occurredAt: string }[];
  decidedBy: { id: string; name: string } | null;
  decidedAt: string | null;
  appliedAt: string | null;
  /** What the reader may do now. */
  can: Actions;
  /** Why the reader may not approve it (own request, over their limit…), or null. */
  approveBlocker: Blocker | null;
  /** M05-04: Reject needs a reason for this type. */
  rejectNeedsComment: boolean;
};

export type InboxPage = {
  items: InboxItem[];
  /** Waiting for me (the header count), and my own requests still open (awaiting or sent back). */
  counts: { waiting: number; raisedOpen: number };
  types: { code: string; name: string }[];
};

type Row = {
  id: string;
  type: string;
  title: string;
  record_type: string;
  record_id: string | null;
  record_label: string | null;
  requester_type: 'user' | 'agent';
  requester_id: string;
  requester_name: string;
  agent_name: string | null;
  confidence: string | null;
  requested_at: Date;
  audience_size: number | null;
  spend: string | null;
  currency: string | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  reasons: Reason[];
  risk: Risk;
  status: RequestStatus;
  decided_by: string | null;
  decided_by_name: string | null;
  decided_at: Date | null;
  applied_at: Date | null;
  sample: boolean;
  recipient_id: string | null;
};

const COLUMNS = `id, type, title, record_type, record_id, record_label, requester_type, requester_id, requester_name,
  agent_name, confidence::text AS confidence, requested_at, audience_size, spend::text AS spend, currency, before, after,
  reasons, risk, status, decided_by, decided_by_name, decided_at, applied_at, sample, recipient_id`;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REASON_CODE = /^[a-z][a-z0-9_]{0,59}$/;
const CONFIDENCE = /^(0(\.\d{1,2})?|1(\.0{1,2})?)$/;
export const MAX_COMMENT = 2000;
export const MAX_BULK = 100;
const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 200;

type Decision = 'approve' | 'send_back' | 'reject' | 'resubmit' | 'withdraw';

const DECISIONS: Record<Decision, { status: RequestStatus; event: HistoryEvent; audit: AuditAction; handler: 'onApproved' | 'onSentBack' | 'onRejected' | 'onWithdrawn' | null }> = {
  approve: { status: 'approved', event: 'approved', audit: 'approve', handler: 'onApproved' },
  send_back: { status: 'sent_back', event: 'sent_back', audit: 'send_back', handler: 'onSentBack' },
  reject: { status: 'rejected', event: 'rejected', audit: 'reject', handler: 'onRejected' },
  resubmit: { status: 'awaiting_approval', event: 'resubmitted', audit: 'resubmit', handler: null },
  withdraw: { status: 'withdrawn', event: 'withdrawn', audit: 'withdraw', handler: 'onWithdrawn' },
};

function requesterOf(row: Pick<Row, 'requester_type' | 'requester_id' | 'requester_name' | 'agent_name'>): Requester {
  return row.requester_type === 'agent'
    ? { type: 'agent', agentName: row.agent_name!, onBehalfOf: { id: row.requester_id, name: row.requester_name } }
    : { type: 'user', id: row.requester_id, name: row.requester_name };
}

function requesterView(row: Pick<Row, 'requester_type' | 'requester_id' | 'requester_name' | 'agent_name'>): RequesterView {
  return { type: row.requester_type, id: row.requester_id, name: row.requester_name, agentName: row.agent_name };
}

function ruleRequest(row: Row): RuleRequest {
  return {
    status: row.status,
    requesterType: row.requester_type,
    requesterId: row.requester_id,
    audienceSize: row.audience_size,
    spend: row.spend === null ? null : normaliseAmount(row.spend),
    recipientId: row.recipient_id,
  };
}

/**
 * Who may see a request: a notice addressed to one person only that person; any other request
 * its requester and the people who may decide requests.
 */
function mayView(company: CompanyContext, row: Pick<Row, 'requester_id' | 'recipient_id'>): boolean {
  if (row.recipient_id) return row.recipient_id === company.userId;
  return mayDecideAny(company) || row.requester_id === company.userId;
}

function forType(row: Row): RequestForType {
  return {
    id: row.id,
    type: row.type,
    title: row.title,
    record: { type: row.record_type, id: row.record_id, label: row.record_label },
    requestedBy: requesterOf(row),
    before: row.before,
    after: row.after,
    audienceSize: row.audience_size,
    spend: row.spend === null ? null : normaliseAmount(row.spend),
    currency: row.currency,
    risk: row.risk,
  };
}

/** The comment of a decision: optional unless `required`; at most 2,000 characters. */
export function commentOf(value: unknown, required: boolean): string | null {
  if (value !== undefined && value !== null && typeof value !== 'string') throw ApiError.invalidFields([{ field: 'comment', code: 'field_invalid' }]);
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) {
    if (required) throw ApiError.invalidFields([{ field: 'comment', code: 'field_required' }]);
    return null;
  }
  if (text.length > MAX_COMMENT) throw ApiError.invalidFields([{ field: 'comment', code: 'field_too_long' }]);
  return text;
}

@Injectable()
export class InboxService {
  private readonly types = new Map<string, RequestTypeDefinition>();

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ApprovalLimitsService) private readonly limits: ApprovalLimitsService,
  ) {}

  /** A module's request type, registered once when the app starts (onModuleInit). */
  registerType(code: string, definition: RequestTypeDefinition): void {
    if (!TYPE_CODE.test(code) || code.length > 60) throw new Error(`Inbox request type "${code}": lower case words joined by "." or "-"`);
    if (this.types.has(code)) throw new Error(`Inbox request type "${code}" is registered twice`);
    this.types.set(code, definition);
  }

  /**
   * Raises a request inside the requester's own transaction (`client` from Database.inTenant), so
   * the change waiting for approval and its request are saved together. Returns the request's id.
   * A bad input is a programming mistake in the calling module (a plain Error).
   */
  async raise(client: pg.PoolClient, input: RaiseInput): Promise<string> {
    const type = this.types.get(input.type);
    if (!type) throw new Error(`Inbox request type "${input.type}" is not registered`);
    const title = input.title?.trim() ?? '';
    if (!title || title.length > 200) throw new Error('An Inbox request needs a title of 1 to 200 characters');
    if (!/^[a-z][a-z_]{0,39}$/.test(input.record.type)) throw new Error(`Bad record type "${input.record.type}"`);
    const risk = input.risk ?? 'normal';
    if (!RISKS.includes(risk)) throw new Error(`Bad risk "${risk}"`);
    const audience = input.audienceSize ?? null;
    if (audience !== null && !(Number.isInteger(audience) && audience >= 0 && audience <= 2_000_000_000)) throw new Error('Bad audienceSize');
    const spend = input.spend ?? null;
    if (spend !== null && !isAmount(spend)) throw new Error('Bad spend: a decimal string in the company’s currency');
    const confidence = input.confidence ?? null;
    if (confidence !== null && (input.requestedBy.type !== 'agent' || !CONFIDENCE.test(confidence))) {
      throw new Error('Confidence is "0" to "1", for agent proposals only');
    }
    const recipient = input.recipientId ?? null;
    if (recipient !== null && (!type.notice || !UUID.test(recipient) || audience !== null || spend !== null)) throw new Error('recipientId: a notice type, a user id, no audience or spend');
    const reasons = input.reasons ?? [];
    if (reasons.length > 10) throw new Error('At most 10 reasons');
    for (const reason of reasons) checkReason(reason);
    const requester = input.requestedBy;
    const person = requester.type === 'agent' ? requester.onBehalfOf : requester;
    const actor: AuditActor = requester.type === 'agent' ? asAgent(requester.agentName, person) : asUser(person);
    const { rows: company } = await client.query<{ currency: string }>('SELECT currency FROM tenant.companies');
    const before = input.before ? hideSecrets(input.before, input.sensitive) : null;
    const after = input.after ? hideSecrets(input.after, input.sensitive) : null;
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO inbox.requests (type, title, record_type, record_id, record_label, requester_type, requester_id,
         requester_name, agent_name, confidence, audience_size, spend, currency, before, after, reasons, risk, sample, recipient_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19) RETURNING id`,
      [
        input.type,
        title,
        input.record.type,
        input.record.id ?? null,
        input.record.label?.slice(0, 300) ?? null,
        requester.type,
        person.id,
        person.name.slice(0, 200),
        requester.type === 'agent' ? requester.agentName : null,
        confidence,
        audience,
        spend,
        spend === null ? null : company[0]!.currency,
        before,
        after,
        JSON.stringify(reasons),
        risk,
        input.sample ?? false,
        recipient,
      ],
    );
    const id = rows[0]!.id;
    await addHistory(client, id, 'raised', actorOf(requester), null);
    await this.audit.record(client, {
      action: 'create',
      record: { type: 'approval_request', id, label: title },
      after: { type: input.type, status: 'awaiting_approval', risk, ...(audience !== null && { audienceSize: audience }), ...(spend !== null && { spend }) },
      actor,
    });
    return id;
  }

  /**
   * M03-06: the raising module closes its own request that is no longer needed (e.g. a pacing alert
   * that resolved itself), in its own transaction: withdrawn, with the history and the audit log.
   * Does nothing when the request was already decided.
   */
  async withdrawByModule(client: pg.PoolClient, id: string, by: Requester, comment: string | null = null): Promise<boolean> {
    const { rows } = await client.query<Row>(`SELECT ${COLUMNS} FROM inbox.requests WHERE id = $1 FOR UPDATE`, [id]);
    const row = rows[0];
    if (!row || (row.status !== 'awaiting_approval' && row.status !== 'sent_back')) return false;
    await client.query(`UPDATE inbox.requests SET status = 'withdrawn', updated_at = now() WHERE id = $1`, [id]);
    await addHistory(client, id, 'withdrawn', actorOf(by), comment);
    const person = by.type === 'agent' ? by.onBehalfOf : by;
    await this.audit.record(client, {
      action: 'withdraw',
      record: { type: 'approval_request', id, label: row.title },
      before: { status: row.status },
      after: { status: 'withdrawn' },
      actor: by.type === 'agent' ? asAgent(by.agentName, person) : asUser(person),
    });
    return true;
  }

  /** The Inbox: waiting for me (default), raised by me, or all I may see; newest first. */
  async list(company: CompanyContext, language: Language, query: InboxQuery = {}): Promise<InboxPage> {
    const limit = await this.limits.limitOf(company.tenantId, company.role);
    return this.database.inTenant(company.tenantId, async (client) => {
      const view = query.view ?? 'waiting';
      const scope = this.scope(company, limit, view);
      const where = [scope.sql];
      const params = [...scope.params];
      if (query.status) {
        params.push(query.status);
        where.push(`status = $${params.length}`);
      }
      if (query.type) {
        params.push(query.type);
        where.push(`type = $${params.length}`);
      }
      params.push(Math.min(Math.max(query.limit ?? DEFAULT_LIMIT, 1), MAX_LIMIT));
      const { rows } = await client.query<Row>(
        `SELECT ${COLUMNS} FROM inbox.requests WHERE ${where.join(' AND ')}
          ORDER BY seq ${query.sort === 'oldest' ? 'ASC' : 'DESC'} LIMIT $${params.length}`,
        params,
      );
      return {
        items: rows.map((row) => this.item(row, language)),
        counts: { waiting: await this.countWaiting(client, company, limit), raisedOpen: await this.countRaisedOpen(client, company) },
        types: [...this.types.entries()].map(([code, type]) => ({ code, name: type.describe.name[language] })),
      };
    });
  }

  /** How many requests wait for this person's decision: the Inbox count in the header. */
  async count(company: CompanyContext): Promise<number> {
    const limit = await this.limits.limitOf(company.tenantId, company.role);
    return this.database.inTenant(company.tenantId, (client) => this.countWaiting(client, company, limit));
  }

  /** One request with its history and what the reader may do; 404 when they may not see it. */
  async get(company: CompanyContext, language: Language, id: string): Promise<InboxDetail> {
    const limit = await this.limits.limitOf(company.tenantId, company.role);
    return this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.visibleRow(client, company, id, false);
      return this.detail(client, row, company, limit, language);
    });
  }

  /**
   * The newest request about one record and its last decision (sent back / rejected / withdrawn / approved,
   * with the decider's note), so the record's own page can show the note. Same visibility as the request.
   */
  async lastDecision(company: CompanyContext, recordType: unknown, recordId: unknown): Promise<{ requestId: string; status: string; event: string | null; by: string | null; at: string | null; comment: string | null } | null> {
    if (typeof recordType !== 'string' || !/^[a-z_]{1,64}$/.test(recordType) || typeof recordId !== 'string' || !UUID.test(recordId)) throw ApiError.notFound();
    return this.database.inTenant(company.tenantId, async (client) => {
      const { rows } = await client.query<{ id: string; status: string; requester_id: string; recipient_id: string | null }>(
        'SELECT id, status, requester_id, recipient_id FROM inbox.requests WHERE record_type = $1 AND record_id = $2 AND (recipient_id IS NULL OR recipient_id = $3) ORDER BY requested_at DESC LIMIT 1',
        [recordType, recordId, company.userId],
      );
      const row = rows[0];
      if (!row || !mayView(company, row)) return null;
      const last = (
        await client.query<{ event: string; actor_name: string | null; comment: string | null; occurred_at: Date }>(
          `SELECT event, actor_name, comment, occurred_at FROM inbox.request_history WHERE request_id = $1 AND event IN ('approved', 'sent_back', 'rejected', 'withdrawn') ORDER BY seq DESC LIMIT 1`,
          [row.id],
        )
      ).rows[0];
      return { requestId: row.id, status: row.status, event: last?.event ?? null, by: last?.actor_name ?? null, at: last?.occurred_at.toISOString() ?? null, comment: last?.comment ?? null };
    });
  }

  async approve(company: CompanyContext, language: Language, id: string, comment: unknown): Promise<InboxDetail> {
    // approvals:decide, unless it is a notice addressed to this person (M25 fix round 1).
    if (!mayDecideAny(company) && !(await this.addressedTo(company, id))) throw ApiError.forbidden();
    return this.decide(company, language, id, 'approve', commentOf(comment, false));
  }

  private async addressedTo(company: CompanyContext, id: string): Promise<boolean> {
    if (!UUID.test(id)) return false;
    return this.database.inTenant(company.tenantId, async (client) => (await client.query('SELECT 1 FROM inbox.requests WHERE id = $1 AND recipient_id = $2', [id, company.userId])).rowCount === 1);
  }

  /** Send back: the requester changes it and submits it again. A comment says what to change. */
  sendBack(company: CompanyContext, language: Language, id: string, comment: unknown): Promise<InboxDetail> {
    return this.decide(company, language, id, 'send_back', commentOf(comment, true));
  }

  reject(company: CompanyContext, language: Language, id: string, comment: unknown): Promise<InboxDetail> {
    return this.decide(company, language, id, 'reject', commentOf(comment, false));
  }

  /** The requester submits a sent-back request again. */
  resubmit(company: CompanyContext, language: Language, id: string, comment: unknown): Promise<InboxDetail> {
    return this.decide(company, language, id, 'resubmit', commentOf(comment, false));
  }

  /** The requester no longer wants it (awaiting approval or sent back). */
  withdraw(company: CompanyContext, language: Language, id: string, comment: unknown): Promise<InboxDetail> {
    return this.decide(company, language, id, 'withdraw', commentOf(comment, false));
  }

  /**
   * "Approve selected": each request on its own (one failing never stops the others), and only
   * low-risk ones; the rest come back refused with the reason in the reader's language.
   */
  async bulkApprove(company: CompanyContext, language: Language, ids: unknown): Promise<{ approved: string[]; refused: { id: string; code: ErrorCode; message: string }[] }> {
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > MAX_BULK || !ids.every((id) => typeof id === 'string')) {
      throw ApiError.invalidFields([{ field: 'ids', code: 'field_invalid' }]);
    }
    const approved: string[] = [];
    const refused: { id: string; code: ErrorCode; message: string }[] = [];
    for (const id of new Set(ids as string[])) {
      try {
        await this.decide(company, language, id, 'approve', null, { lowRiskOnly: true });
        approved.push(id);
      } catch (error) {
        if (!(error instanceof ApiError)) throw error;
        refused.push({ id, code: error.code, message: messageIn(error.code, language) });
      }
    }
    return { approved, refused };
  }

  private async decide(company: CompanyContext, language: Language, id: string, decision: Decision, comment: string | null, options: { lowRiskOnly?: boolean } = {}): Promise<InboxDetail> {
    const limit = await this.limits.limitOf(company.tenantId, company.role);
    const step = DECISIONS[decision];
    return this.database.inTenant(company.tenantId, async (client) => {
      // One decision at a time per request: a second click waits here, then sees the first one's result.
      const row = await this.visibleRow(client, company, id, true);
      const person = rulePerson(company, limit);
      const type = this.types.get(row.type);
      const request = ruleRequest(row);
      if (options.lowRiskOnly && row.risk !== 'low') throw new ApiError(409, 'not_low_risk');
      if (type?.notice && decision !== 'approve') throw new ApiError(409, 'notice_acknowledge_only');
      // M05-04: a type may require a reason to reject (checked before anything else is decided).
      if (decision === 'reject' && type?.rejectNeedsComment && !comment && row.status === 'awaiting_approval') throw ApiError.invalidFields([{ field: 'comment', code: 'field_required' }]);
      // Idempotent: the same person repeating the same decision gets the result again, unchanged.
      if (this.alreadyDone(row, decision, company.userId)) return this.detail(client, row, company, limit, language);
      if (decision === 'resubmit' || decision === 'withdraw') {
        if (!isRequester(request, company.userId)) throw new ApiError(403, 'not_requester');
        if (decision === 'resubmit' && type?.resubmitFromRecord) throw new ApiError(409, type.resubmitFromRecordCode ?? 'resubmit_from_record');
        const open = decision === 'resubmit' ? row.status === 'sent_back' : row.status === 'awaiting_approval' || row.status === 'sent_back';
        if (!open) throw new ApiError(409, 'request_not_awaiting');
      } else {
        if (!type) throw new ApiError(403, 'approval_not_allowed');
        const blocker = decision === 'approve' ? approveBlocker(request, person, type.permission) : decideBlocker(request, person, type.permission);
        if (blocker) throw blockerError(blocker);
      }
      const handler = step.handler ? type?.[step.handler] : undefined;
      if (handler) await handler(client, forType(row), { ...decider(company), comment });
      const decided = decision === 'resubmit' || decision === 'withdraw' ? null : company;
      const { rows } = await client.query<Row>(
        `UPDATE inbox.requests SET status = $2, decided_by = $3, decided_by_name = $4,
           decided_at = CASE WHEN $3::uuid IS NULL THEN NULL ELSE now() END, updated_at = now()
         WHERE id = $1 RETURNING ${COLUMNS}`,
        [id, step.status, decided?.userId ?? null, decided?.userName.slice(0, 200) ?? null],
      );
      const updated = rows[0]!;
      await addHistory(client, id, step.event, { type: 'user', id: company.userId, name: company.userName, agentName: null }, comment);
      await this.audit.record(client, {
        action: step.audit,
        record: { type: 'approval_request', id, label: row.title },
        before: { status: row.status },
        after: { status: step.status },
      });
      return this.detail(client, updated, company, limit, language);
    });
  }

  private alreadyDone(row: Row, decision: Decision, userId: string): boolean {
    const target = DECISIONS[decision].status;
    if (row.status !== target) return false;
    if (decision === 'resubmit' || decision === 'withdraw') return row.requester_id === userId;
    return row.decided_by === userId;
  }

  /** The request, if this person may see it (locked for a decision); 404 otherwise. */
  private async visibleRow(client: pg.PoolClient, company: CompanyContext, id: string, lock: boolean): Promise<Row> {
    if (!UUID.test(id)) throw ApiError.notFound();
    const { rows } = await client.query<Row>(`SELECT ${COLUMNS} FROM inbox.requests WHERE id = $1${lock ? ' FOR UPDATE' : ''}`, [id]);
    const row = rows[0];
    if (!row || !mayView(company, row)) throw ApiError.notFound();
    return row;
  }

  /**
   * Which requests a view shows, in SQL. "Waiting for me" uses the same rules as inbox-rules.ts:
   * awaiting approval, not my own request, a type I may decide, within my own limits.
   */
  private scope(company: CompanyContext, limit: ApprovalLimit, view: InboxView): { sql: string; params: unknown[] } {
    // A notice addressed to one person is only ever in that person's lists (see mayView).
    if (view === 'raised') return { sql: '(requester_id = $1 AND (recipient_id IS NULL OR recipient_id = $1))', params: [company.userId] };
    if (view === 'all') return mayDecideAny(company) ? { sql: '(recipient_id IS NULL OR recipient_id = $1)', params: [company.userId] } : { sql: '((requester_id = $1 AND recipient_id IS NULL) OR recipient_id = $1)', params: [company.userId] };
    const types = mayDecideAny(company) ? [...this.types.entries()].filter(([, type]) => company.permissions.includes(type.permission)).map(([code]) => code) : [];
    const notices = [...this.types.entries()].filter(([, type]) => type.notice && company.permissions.includes(type.permission)).map(([code]) => code);
    return {
      sql: `status = 'awaiting_approval' AND ((recipient_id IS NULL AND NOT (requester_type = 'user' AND requester_id = $1) AND type = ANY($2::text[])
        AND ($3::int IS NULL OR audience_size IS NULL OR audience_size <= $3)
        AND ($4::numeric IS NULL OR spend IS NULL OR spend <= $4))
        OR (recipient_id = $1 AND type = ANY($5::text[])))`,
      params: [company.userId, types, limit.maxAudience, limit.maxSpend, notices],
    };
  }

  private async countWaiting(client: pg.PoolClient, company: CompanyContext, limit: ApprovalLimit): Promise<number> {
    const scope = this.scope(company, limit, 'waiting');
    const { rows } = await client.query<{ count: number }>(`SELECT count(*)::int AS count FROM inbox.requests WHERE ${scope.sql}`, scope.params);
    return rows[0]!.count;
  }

  private async countRaisedOpen(client: pg.PoolClient, company: CompanyContext): Promise<number> {
    const { rows } = await client.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM inbox.requests WHERE requester_id = $1 AND (recipient_id IS NULL OR recipient_id = $1) AND status IN ('awaiting_approval', 'sent_back')`,
      [company.userId],
    );
    return rows[0]!.count;
  }

  private item(row: Row, language: Language): InboxItem {
    return {
      id: row.id,
      type: row.type,
      typeName: this.types.get(row.type)?.describe.name[language] ?? row.type,
      title: row.title,
      record: { type: row.record_type, id: row.record_id, label: row.record_label },
      requestedBy: requesterView(row),
      requestedAt: row.requested_at.toISOString(),
      status: row.status,
      risk: row.risk,
      sample: row.sample,
      audienceSize: row.audience_size,
      spend: row.spend === null ? null : { amount: normaliseAmount(row.spend), currency: row.currency ?? '' },
      confidence: row.confidence,
      notice: this.types.get(row.type)?.notice === true,
    };
  }

  private async detail(client: pg.PoolClient, row: Row, company: CompanyContext, limit: ApprovalLimit, language: Language): Promise<InboxDetail> {
    const type = this.types.get(row.type);
    const { rows: settings } = await client.query<{ number_format: NumberFormat }>('SELECT number_format FROM tenant.companies');
    const format = settings[0]?.number_format ?? 'international';
    const { rows: history } = await client.query<{ event: HistoryEvent; actor_type: 'user' | 'agent'; actor_id: string; actor_name: string; agent_name: string | null; comment: string | null; occurred_at: Date }>(
      `SELECT event, actor_type, actor_id, actor_name, agent_name, comment, occurred_at FROM inbox.request_history WHERE request_id = $1 ORDER BY seq`,
      [row.id],
    );
    const texts: Record<string, LocalText> = { ...SHARED_REASONS, ...type?.describe.reasons };
    const keys = [...new Set([...Object.keys(row.before ?? {}), ...Object.keys(row.after ?? {})])];
    const person = rulePerson(company, limit);
    const permission = type?.permission ?? 'approvals:decide';
    const actions = type ? actionsFor(ruleRequest(row), person, permission) : { approve: false, sendBack: false, reject: false, resubmit: false, withdraw: false };
    // M03-06: a notice is only acknowledged (Approve), never sent back, rejected or withdrawn by a person.
    const can = type?.notice ? { ...actions, sendBack: false, reject: false, resubmit: false, withdraw: false } : type?.resubmitFromRecord ? { ...actions, resubmit: false } : actions;
    return {
      ...this.item(row, language),
      before: row.before,
      after: row.after,
      fields: keys.map((key) => ({ key, label: type?.describe.fields?.[key]?.[language] ?? key, before: row.before?.[key] ?? null, after: row.after?.[key] ?? null })),
      reasons: row.reasons.map((reason) => ({ ...reason, text: reasonText(reason, texts, language, format) })),
      history: history.map((entry) => ({
        event: entry.event,
        actor: { type: entry.actor_type, id: entry.actor_id, name: entry.actor_name, agentName: entry.agent_name },
        comment: entry.comment,
        occurredAt: entry.occurred_at.toISOString(),
      })),
      decidedBy: row.decided_by ? { id: row.decided_by, name: row.decided_by_name ?? '' } : null,
      decidedAt: row.decided_at?.toISOString() ?? null,
      appliedAt: row.applied_at?.toISOString() ?? null,
      can,
      approveBlocker: approveBlocker(ruleRequest(row), person, permission),
      rejectNeedsComment: type?.rejectNeedsComment === true,
    };
  }
}

function mayDecideAny(company: CompanyContext): boolean {
  return company.permissions.includes('approvals:decide');
}

function rulePerson(company: CompanyContext, limit: ApprovalLimit): RulePerson {
  return { userId: company.userId, permissions: company.permissions, limit };
}

function decider(company: CompanyContext): Decider {
  return { tenantId: company.tenantId, userId: company.userId, name: company.userName, role: company.role, permissions: company.permissions };
}

function actorOf(requester: Requester): RequesterView {
  return requester.type === 'agent'
    ? { type: 'agent', id: requester.onBehalfOf.id, name: requester.onBehalfOf.name, agentName: requester.agentName }
    : { type: 'user', id: requester.id, name: requester.name, agentName: null };
}

async function addHistory(client: pg.PoolClient, requestId: string, event: HistoryEvent, actor: RequesterView, comment: string | null): Promise<void> {
  await client.query(
    `INSERT INTO inbox.request_history (request_id, event, actor_type, actor_id, actor_name, agent_name, comment)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [requestId, event, actor.type, actor.id, actor.name.slice(0, 200), actor.agentName, comment],
  );
}

function checkReason(reason: Reason): void {
  if (!REASON_CODE.test(reason.code)) throw new Error(`Bad reason code "${reason.code}"`);
  for (const value of Object.values(reason.params ?? {}) as ReasonParam[]) {
    const ok =
      (typeof value === 'number' && Number.isFinite(value)) ||
      (typeof value === 'string' && value.length <= 200) ||
      (typeof value === 'object' && value !== null && isAmount(value.amount) && /^[A-Z]{3}$/.test(value.currency));
    if (!ok) throw new Error(`Bad parameter in reason "${reason.code}"`);
  }
}

