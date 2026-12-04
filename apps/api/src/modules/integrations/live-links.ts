// M00-10: the live links, a stub for now. Only test() is real: it checks the address against the
// URL policy (url-policy.ts), that it answers like WHIN-Finance / WHIN-CRM (GET /health) and that
// the API key is accepted (one small read with the key, see HANDSHAKE_PATHS). Every other call refuses with integration_live_not_ready
// until the story that needs it writes the real adapter against docs/integrations/*.md.
import { ApiError } from '../../errors/api-error.js';
import type { CrmLink, FinanceLink, System, TestOutcome } from './link-types.js';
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

export class LiveCrmLink implements CrmLink {
  readonly system = 'crm' as const;
  readonly mode = 'live' as const;
  constructor(private readonly settings: LiveSettings) {}
  test() {
    return testLive('crm', this.settings);
  }
  upsertContact = notYet;
  listContacts = notYet;
  upsertCompany = notYet;
  listCompanies = notYet;
  handOffLead = notYet;
  updateLead = notYet;
  listDealStageChanges = notYet;
  createTask = notYet;
}
