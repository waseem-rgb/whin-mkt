// M00-08: who may do what with a request. Pure (no database), used by every decision, by the
// detail's `can` and (the same rules in SQL) by the "Waiting for me" queue and the header count.
//
// - Deciding (Approve, Send back, Reject) needs `approvals:decide` and the request type's permission.
// - R-ROLE-3: nobody decides a request they raised themselves.
//   Working decision (autopilot, 1 Dec 2026): an AI agent's proposal raised on behalf of person X
//   is not X's own request: "agents propose, people approve", so X may decide it (with the
//   permissions and limits above). docs/integrations/inbox.md.
// - R-ROLE-2: Approve needs the decider's own limits to cover the request's audience and spend
//   (the Owner has none). A decider whose limit is too low may still Send back or Reject: neither
//   contacts anyone nor spends anything (working decision, same document).
// - A notice addressed to one person (recipientId, M25 fix round 1) is seen and acknowledged by
//   that person only, with the type's permission (approvals:decide is not needed).
// - Withdraw and Resubmit (after Send back) are for the requester: the person, or the person an
//   agent proposed for.
import { ApiError } from '../../errors/api-error.js';
import { type ApprovalLimit, needsApprovalWithin } from '../identity/approval-limits.service.js';
import type { Permission } from '../identity/permissions.js';
import type { RequestStatus } from './inbox-types.js';

export type RuleRequest = {
  status: RequestStatus;
  requesterType: 'user' | 'agent';
  requesterId: string;
  audienceSize: number | null;
  spend: string | null;
  /** A notice addressed to one person (M25 fix round 1): only they may acknowledge it. */
  recipientId?: string | null;
};

export type RulePerson = { userId: string; permissions: readonly Permission[]; limit: ApprovalLimit };

export type Actions = { approve: boolean; sendBack: boolean; reject: boolean; resubmit: boolean; withdraw: boolean };

/** Why this person can't approve, or null. Also the hint on the request's page. */
export type Blocker = 'not_awaiting' | 'own_request' | 'not_allowed' | 'over_limit';

export function isOwnRequest(request: RuleRequest, userId: string): boolean {
  return request.requesterType === 'user' && request.requesterId === userId;
}

/** The person who may withdraw or resubmit: the requester, or the person an agent proposed for. */
export function isRequester(request: RuleRequest, userId: string): boolean {
  return request.requesterId === userId;
}

export function withinLimit(request: RuleRequest, limit: ApprovalLimit): boolean {
  return !needsApprovalWithin(limit, {
    ...(request.audienceSize !== null && { audienceSize: request.audienceSize }),
    ...(request.spend !== null && { spend: request.spend }),
  }).needed;
}

/** Why `person` may not send back or reject (null: they may). */
export function decideBlocker(request: RuleRequest, person: RulePerson, typePermission: Permission): Blocker | null {
  if (request.status !== 'awaiting_approval') return 'not_awaiting';
  // A notice addressed to one person: that person acknowledges it, with the type's permission.
  if (request.recipientId) return request.recipientId === person.userId && person.permissions.includes(typePermission) ? null : 'not_allowed';
  if (isOwnRequest(request, person.userId)) return 'own_request';
  if (!person.permissions.includes('approvals:decide') || !person.permissions.includes(typePermission)) return 'not_allowed';
  return null;
}

/** Why `person` may not approve (null: they may). */
export function approveBlocker(request: RuleRequest, person: RulePerson, typePermission: Permission): Blocker | null {
  return decideBlocker(request, person, typePermission) ?? (withinLimit(request, person.limit) ? null : 'over_limit');
}

export function actionsFor(request: RuleRequest, person: RulePerson, typePermission: Permission): Actions {
  const mayDecide = decideBlocker(request, person, typePermission) === null;
  const requester = isRequester(request, person.userId);
  return {
    approve: approveBlocker(request, person, typePermission) === null,
    sendBack: mayDecide,
    reject: mayDecide,
    resubmit: requester && request.status === 'sent_back',
    withdraw: requester && (request.status === 'awaiting_approval' || request.status === 'sent_back'),
  };
}

/** The API error for a blocker. */
export function blockerError(blocker: Blocker): ApiError {
  switch (blocker) {
    case 'not_awaiting':
      return new ApiError(409, 'request_not_awaiting');
    case 'own_request':
      return new ApiError(403, 'own_request');
    case 'not_allowed':
      return new ApiError(403, 'approval_not_allowed');
    case 'over_limit':
      return new ApiError(403, 'approval_over_limit');
  }
}
