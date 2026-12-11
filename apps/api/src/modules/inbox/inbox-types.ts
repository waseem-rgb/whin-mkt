// M00-08: what the Inbox knows about requests and request types. A later module (campaign sends,
// budgets, journeys, agent proposals) registers its own type with InboxService.registerType and
// raises requests with InboxService.raise inside its own transaction (docs/integrations/inbox.md).
import type pg from 'pg';
import type { ErrorCode } from '../../errors/messages.js';
import type { Language } from '../../errors/messages.js';
import type { AnyRoleKey, Permission } from '../identity/permissions.js';

/** A text in every app language. `{name}` is replaced by the reason's parameter of that name. */
export type LocalText = Record<Language, string>;

export const REQUEST_STATUSES = ['awaiting_approval', 'approved', 'sent_back', 'rejected', 'withdrawn'] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];

export const RISKS = ['low', 'normal', 'high'] as const;
export type Risk = (typeof RISKS)[number];

export const HISTORY_EVENTS = ['raised', 'comment', 'sent_back', 'resubmitted', 'approved', 'rejected', 'withdrawn'] as const;
export type HistoryEvent = (typeof HISTORY_EVENTS)[number];

/** Who asks: a person, or an AI agent on behalf of a person (the person it works for). */
export type Requester =
  | { type: 'user'; id: string; name: string }
  | { type: 'agent'; agentName: string; onBehalfOf: { id: string; name: string } };

/** A reason parameter: a number (grouped as the company writes numbers), text, or money. */
export type ReasonParam = number | string | { amount: string; currency: string };
export type Reason = { code: string; params?: Record<string, ReasonParam> };

/** What a module passes to InboxService.raise. */
export type RaiseInput = {
  /** A registered type code, e.g. 'sample.agent-proposal'. */
  type: string;
  /** What it is about, in the requester's words (1–200 characters). */
  title: string;
  record: { type: string; id?: string | null; label?: string | null };
  requestedBy: Requester;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
  /** Field names whose values are hidden (on top of passwords, tokens, codes and keys). */
  sensitive?: readonly string[];
  /** Why it needs approval, or why the agent proposes it (at most 10). */
  reasons?: Reason[];
  /** Default 'normal'. Only 'low' may be approved together with others. */
  risk?: Risk;
  /** People it reaches: the approver's own audience limit must cover it. */
  audienceSize?: number | null;
  /** Money it commits, a decimal string in the company's currency: the approver's spend limit must cover it. */
  spend?: string | null;
  /** Agent proposals only: how sure the agent is, a decimal string from "0" to "1" ("0.92"). */
  confidence?: string | null;
  /** Sample data (seed only). */
  sample?: boolean;
  /**
   * M25 fix round 1: a notice for one person only (a notice type; no audience or spend). Only that
   * person sees it and may acknowledge it (with the type's permission; approvals:decide is not
   * needed). Without it a request goes to everyone who may decide its type.
   */
  recipientId?: string | null;
};

/** A request as a type's handlers see it. */
export type RequestForType = {
  id: string;
  type: string;
  title: string;
  record: { type: string; id: string | null; label: string | null };
  requestedBy: Requester;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  audienceSize: number | null;
  spend: string | null;
  currency: string | null;
  risk: Risk;
};

/** The person deciding. */
export type Decider = {
  tenantId: string;
  userId: string;
  name: string;
  role: AnyRoleKey;
  permissions: readonly Permission[];
  /** M05-04: the decision's comment (a rejection's reason), when one was given. */
  comment?: string | null;
};

/**
 * Runs inside the decision's transaction (`client`), after the request row is locked and before
 * the decision is saved: throwing refuses the decision and nothing is saved. Must only touch the
 * type's own records through `client`.
 */
export type DecisionHandler = (client: pg.PoolClient, request: RequestForType, decider: Decider) => Promise<void>;

export type RequestTypeDefinition = {
  /**
   * What the decider needs besides `approvals:decide` (e.g. 'sends:approve', 'budget:approve').
   * Their own approval limits must also cover the request's audience and spend to approve it.
   */
  permission: Permission;
  /** The type's words: its name, the names of its before/after fields, and its reason texts. */
  describe: {
    name: LocalText;
    fields?: Record<string, LocalText>;
    reasons?: Record<string, LocalText>;
  };
  /**
   * M03-06: a notice (e.g. a pacing alert), not a change: the screens show Approve as "Acknowledge"
   * and offer no Send back or Reject; acknowledging closes it (onApproved).
   */
  notice?: boolean;
  /**
   * M04 system test (CW1): a sent-back request of this type is answered from its record (e.g. the
   * campaign's own Submit, which re-checks it and raises a new request), not by Resubmit here.
   */
  resubmitFromRecord?: boolean;
  /** M05 system test: the message when Resubmit is pressed in the Inbox (default: the campaign wording). */
  resubmitFromRecordCode?: ErrorCode;
  /** M05-04: Reject needs a reason (the comment), like Send back. */
  rejectNeedsComment?: boolean;
  /** The change is applied (e.g. the send is scheduled). */
  onApproved?: DecisionHandler;
  onRejected?: DecisionHandler;
  onSentBack?: DecisionHandler;
  onWithdrawn?: DecisionHandler;
};

export const TYPE_CODE = /^[a-z][a-z0-9]*([.-][a-z0-9]+)*$/;
