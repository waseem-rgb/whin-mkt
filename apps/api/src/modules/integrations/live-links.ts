// M00-10: the live links. test() is real, and (M22-02) WHIN-CRM's lists: it checks the address against the
// URL policy (url-policy.ts), that it answers like WHIN-Finance / WHIN-CRM (GET /health) and that
// the API key is accepted (one small read with the key, see HANDSHAKE_PATHS). Every other call refuses with integration_live_not_ready
// until the story that needs it writes the real adapter against docs/integrations/*.md.
import { ApiError } from '../../errors/api-error.js';
import type { CrmCompany, CrmContact, CrmLink, Cursor, DealStageChange, FailureReason, FinanceLink, Page, System, TestOutcome } from './link-types.js';
import { type CheckedTarget, checkAddress, pinnedGet, type UrlPolicyOptions } from './url-policy.js';

/** The read each test makes with the key: the smallest call that needs the scope we use most. */
export const HANDSHAKE_PATHS: Record<System, string> = {
  // WHIN-Finance public API: invoices:read (docs/integrations/finance.md).
  finance: '/v1/invoices?limit=1',
  // WHIN-CRM (designed here): contacts:read (docs/integrations/crm.md).
  crm: '/v1/contacts?limit=1',
};

const TIMEOUT_MS = 5000;

export type LiveSettings = {
  baseUrl: string | null;
  apiKey: string | null;
  policy: UrlPolicyOptions;
  timeoutMs?: number;
  /** Where the detail of a failure goes (server log only; never the key). */
  log?: (message: string) => void;
};

/**
 * Checks the address (url-policy.ts), then GET /health and the handshake read with the key, both
 * to the checked address only. Never throws; returns a coarse reason instead (security review).
 */
export async function testLive(system: System, settings: LiveSettings): Promise<TestOutcome> {
  if (!settings.baseUrl || !settings.apiKey) return { ok: false, reason: 'not_configured' };
  const log = settings.log ?? (() => {});
  let target: CheckedTarget;
  try {
    target = await checkAddress(settings.baseUrl, settings.policy);
  } catch (error) {
    log(`${system} live test: address refused (${(error as Error).message})`);
    return { ok: false, reason: 'address_not_allowed' };
  }
  const origin = target.url.origin;
  const headers = { accept: 'application/json', 'user-agent': 'WHIN-MKT integrations' };
  const timeoutMs = settings.timeoutMs ?? TIMEOUT_MS;
  try {
    const health = await pinnedGet(target, '/health', headers, timeoutMs);
    let body: unknown = null;
    try {
      body = JSON.parse(health.body);
    } catch {
      body = null;
    }
    if (health.status !== 200 || !body || typeof body !== 'object') {
      log(`${system} live test: ${origin}/health answered ${health.status}`);
      return { ok: false, reason: 'not_reachable' };
    }
    const handshake = await pinnedGet(target, HANDSHAKE_PATHS[system], { ...headers, authorization: `Bearer ${settings.apiKey}` }, timeoutMs);
    if (handshake.status === 401) return { ok: false, reason: 'credential_rejected' };
    if (handshake.status === 403) return { ok: false, reason: 'permission_missing' };
    if (handshake.status < 200 || handshake.status > 299) {
      log(`${system} live test: ${origin} handshake answered ${handshake.status}`);
      return { ok: false, reason: 'not_reachable' };
    }
    const version = (body as { version?: unknown }).version;
    return { ok: true, reason: 'connected', details: { service: system === 'finance' ? 'WHIN-Finance' : 'WHIN-CRM', version: typeof version === 'string' ? version.slice(0, 40) : 'v1' } };
  } catch (error) {
    log(`${system} live test: ${origin} not reached (${(error as Error).name}: ${(error as Error).message})`);
    return { ok: false, reason: 'not_reachable' };
  }
}

const notYet = async (): Promise<never> => {
  throw new ApiError(501, 'integration_live_not_ready');
};

export class LiveFinanceLink implements FinanceLink {
  readonly system = 'finance' as const;
  readonly mode = 'live' as const;
  constructor(private readonly settings: LiveSettings) {}
  test() {
    return testLive('finance', this.settings);
  }
  createCostCentreBudget = notYet;
  updateCostCentreBudget = notYet;
  listPurchaseOrders = notYet;
  listBills = notYet;
  listCardSpend = notYet;
  listInvoices = notYet;
  listPayments = notYet;
  createPaymentLink = notYet;
  createCreditNote = notYet;
  listCreditNotes = notYet;
}

/** A live list call that did not work, with the same coarse reasons as the test. */
export class LiveListError extends Error {
  constructor(readonly reason: FailureReason) {
    super(reason);
  }
}

/** Live lists ask for 100 at a time: an answer is read up to 64 KB (url-policy.ts). */
const LIVE_PAGE = 100;
const text = (value: unknown, max = 200): string | null => (typeof value === 'string' && value.length > 0 ? value.slice(0, max) : null);

function readContact(value: unknown): CrmContact | null {
  if (!value || typeof value !== 'object') return null;
  const row = value as Record<string, unknown>;
  const id = text(row.id);
  const updatedAt = text(row.updatedAt, 40);
  if (!id || !updatedAt || Number.isNaN(Date.parse(updatedAt))) return null;
  return {
    id,
    marketingContactId: text(row.marketingContactId) ?? '',
    firstName: text(row.firstName, 100) ?? '',
    lastName: text(row.lastName, 100) ?? '',
    email: text(row.email, 254),
    phone: text(row.phone, 20),
    companyId: text(row.companyId),
    country: /^[A-Z]{2}$/.test(String(row.country)) ? String(row.country) : 'IN',
    ownerName: text(row.ownerName),
    updatedAt,
  };
}

function readCompany(value: unknown): CrmCompany | null {
  if (!value || typeof value !== 'object') return null;
  const row = value as Record<string, unknown>;
  const id = text(row.id);
  const name = text(row.name);
  const updatedAt = text(row.updatedAt, 40);
  if (!id || !name || !updatedAt) return null;
  return { id, name, marketingCompanyId: text(row.marketingCompanyId) ?? '', domain: text(row.domain), country: /^[A-Z]{2}$/.test(String(row.country)) ? String(row.country) : 'IN', industry: text(row.industry, 80), updatedAt };
}

function readStageChange(value: unknown): DealStageChange | null {
  if (!value || typeof value !== 'object') return null;
  const row = value as Record<string, unknown>;
  const id = text(row.id);
  const dealId = text(row.dealId);
  const contactId = text(row.contactId);
  const toStage = text(row.toStage, 60);
  const changedAt = text(row.changedAt, 40);
  const money = row.value as { amount?: unknown; currency?: unknown } | undefined;
  if (!id || !dealId || !contactId || !toStage || !changedAt) return null;
  const outcome = row.outcome === 'won' || row.outcome === 'lost' ? row.outcome : 'open';
  return {
    id,
    dealId,
    contactId,
    marketingLeadId: text(row.marketingLeadId),
    fromStage: text(row.fromStage, 60),
    toStage,
    outcome,
    value: { amount: /^-?\d{1,15}(\.\d{1,4})?$/.test(String(money?.amount)) ? String(money?.amount) : '0.00', currency: /^[A-Z]{3}$/.test(String(money?.currency)) ? String(money?.currency) : 'INR' },
    changedAt,
  };
}

/**
 * M22-02: WHIN-CRM live. Reads are real (docs/integrations/crm.md: `{ data, page: { nextCursor } }`),
 * always to the checked address; writes (upsert, hand-off, tasks) stay for the stories that need them.
 */
export class LiveCrmLink implements CrmLink {
  readonly system = 'crm' as const;
  readonly mode = 'live' as const;
  constructor(private readonly settings: LiveSettings) {}
  test() {
    return testLive('crm', this.settings);
  }
  upsertContact = notYet;
  listContacts = (since: Cursor, limit = LIVE_PAGE) => this.list('/v1/contacts', since, limit, readContact);
  upsertCompany = notYet;
  listCompanies = (since: Cursor, limit = LIVE_PAGE) => this.list('/v1/companies', since, limit, readCompany);
  handOffLead = notYet;
  updateLead = notYet;
  listDealStageChanges = (since: Cursor, limit = LIVE_PAGE) => this.list('/v1/deal-stage-changes', since, limit, readStageChange);
  createTask = notYet;

  private async list<T>(path: string, since: Cursor, limit: number, read: (value: unknown) => T | null): Promise<Page<T>> {
    const { baseUrl, apiKey, policy } = this.settings;
    if (!baseUrl || !apiKey) throw new LiveListError('not_configured');
    const log = this.settings.log ?? (() => {});
    let target: CheckedTarget;
    try {
      target = await checkAddress(baseUrl, policy);
    } catch {
      throw new LiveListError('address_not_allowed');
    }
    const query = new URLSearchParams({ limit: String(Math.min(limit, LIVE_PAGE)) });
    if (since) query.set('cursor', since);
    let answer: { status: number; body: string };
    try {
      answer = await pinnedGet(target, `${path}?${query}`, { accept: 'application/json', 'user-agent': 'WHIN-MKT integrations', authorization: `Bearer ${apiKey}` }, this.settings.timeoutMs ?? TIMEOUT_MS);
    } catch (error) {
      log(`crm live list ${path}: not reached (${(error as Error).message})`);
      throw new LiveListError('not_reachable');
    }
    if (answer.status === 401) throw new LiveListError('credential_rejected');
    if (answer.status === 403) throw new LiveListError('permission_missing');
    if (answer.status < 200 || answer.status > 299) {
      log(`crm live list ${path}: answered ${answer.status}`);
      throw new LiveListError('not_reachable');
    }
    let body: { data?: unknown; page?: { nextCursor?: unknown } };
    try {
      body = JSON.parse(answer.body);
    } catch {
      throw new LiveListError('not_reachable');
    }
    if (!Array.isArray(body?.data)) throw new LiveListError('not_reachable');
    const items = body.data.map(read).filter((item): item is T => item !== null);
    const next = typeof body.page?.nextCursor === 'string' && body.page.nextCursor.length <= 500 ? body.page.nextCursor : null;
    return { items, nextCursor: next ?? since, hasMore: next !== null && next !== since && body.data.length > 0 };
  }
}
