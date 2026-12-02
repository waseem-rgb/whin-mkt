// M00-08: the Inbox as the API describes it (GET /v1/inbox, /v1/inbox/:id, /v1/inbox/count).
import type { Tone } from '@whinora/whin-ui';
import type { MessageKey } from '@/i18n/catalogue';

export const REQUEST_STATUSES = ['awaiting_approval', 'approved', 'sent_back', 'rejected', 'withdrawn'] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];
export type Risk = 'low' | 'normal' | 'high';
export type InboxView = 'waiting' | 'raised' | 'all';
export type InboxSort = 'newest' | 'oldest';

export type RequesterView = { type: 'user' | 'agent'; id: string; name: string; agentName: string | null };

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
  /** M03-06: a notice (e.g. a pacing alert): only acknowledged. */
  notice?: boolean;
};

export type InboxActions = { approve: boolean; sendBack: boolean; reject: boolean; resubmit: boolean; withdraw: boolean };
export type HistoryEvent = 'raised' | 'comment' | 'sent_back' | 'resubmitted' | 'approved' | 'rejected' | 'withdrawn';

export type InboxDetail = InboxItem & {
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  fields: { key: string; label: string; before: unknown; after: unknown }[];
  reasons: { code: string; params?: Record<string, unknown>; text: string }[];
  history: { event: HistoryEvent; actor: RequesterView; comment: string | null; occurredAt: string }[];
  decidedBy: { id: string; name: string } | null;
  decidedAt: string | null;
  appliedAt: string | null;
  can: InboxActions;
  approveBlocker: 'not_awaiting' | 'own_request' | 'not_allowed' | 'over_limit' | null;
  /** M05-04: Reject needs a reason for this type (content approval). */
  rejectNeedsComment?: boolean;
};

export type InboxPage = {
  items: InboxItem[];
  counts: { waiting: number; raisedOpen: number };
  types: { code: string; name: string }[];
};

export type InboxQuery = { view: InboxView; status: RequestStatus | ''; type: string; sort: InboxSort };

/** Handbook §8 tones: Awaiting approval and Sent back warning, Approved success, Rejected error, Withdrawn neutral. */
export const STATUS_TONES: Record<RequestStatus, Tone> = {
  awaiting_approval: 'warning',
  approved: 'success',
  sent_back: 'warning',
  rejected: 'error',
  withdrawn: 'neutral',
};

const camel = (code: string) => code.replace(/_(\w)/g, (_match, letter: string) => letter.toUpperCase());

export const statusKey = (status: RequestStatus) => `inbox.status.${camel(status)}` as MessageKey;
export const historyKey = (event: HistoryEvent) => `inbox.history.${camel(event)}` as MessageKey;

/** The query from the page's address: /inbox?view=raised&status=sent_back&type=…&sort=oldest. */
export function inboxQueryOf(params: Record<string, string | string[] | undefined>): InboxQuery {
  const one = (name: string) => {
    const value = params[name];
    return typeof value === 'string' ? value : '';
  };
  const view = one('view');
  const status = one('status');
  return {
    view: view === 'raised' || view === 'all' ? view : 'waiting',
    status: (REQUEST_STATUSES as readonly string[]).includes(status) ? (status as RequestStatus) : '',
    type: /^[a-z][a-z0-9.-]{0,59}$/.test(one('type')) ? one('type') : '',
    sort: one('sort') === 'oldest' ? 'oldest' : 'newest',
  };
}

/** The page's address for a query (the default view and sort are left out). */
export function inboxHref(query: InboxQuery): string {
  const params = new URLSearchParams();
  if (query.view !== 'waiting') params.set('view', query.view);
  if (query.status && query.view !== 'waiting') params.set('status', query.status);
  if (query.type) params.set('type', query.type);
  if (query.sort === 'oldest') params.set('sort', 'oldest');
  return params.size > 0 ? `/inbox?${params}` : '/inbox';
}

/** The same query for the API. */
export function inboxApiPath(query: InboxQuery): string {
  const params = new URLSearchParams({ view: query.view });
  if (query.status && query.view !== 'waiting') params.set('status', query.status);
  if (query.type) params.set('type', query.type);
  if (query.sort === 'oldest') params.set('sort', 'oldest');
  return `/v1/inbox?${params}`;
}
