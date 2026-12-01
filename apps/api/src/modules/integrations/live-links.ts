// M00-10: the live links, a stub for now. Only test() is real: it checks that the address answers
// like WHIN-Finance / WHIN-CRM (GET /health) and that the API key is accepted (one small read
// with the key, see HANDSHAKE_PATHS). Every other call refuses with integration_live_not_ready
// until the story that needs it writes the real adapter against docs/integrations/*.md.
import { ApiError } from '../../errors/api-error.js';
import type { CrmLink, FinanceLink, System, TestOutcome } from './link-types.js';

/** The read each test makes with the key: the smallest call that needs the scope we use most. */
export const HANDSHAKE_PATHS: Record<System, string> = {
  // WHIN-Finance public API: invoices:read (docs/integrations/finance.md).
  finance: '/v1/invoices?limit=1',
  // WHIN-CRM (designed here): contacts:read (docs/integrations/crm.md).
  crm: '/v1/contacts?limit=1',
};

const TIMEOUT_MS = 5000;

export type LiveSettings = { baseUrl: string | null; apiKey: string | null; fetchFn?: typeof fetch; timeoutMs?: number };

/** GET /health, then the handshake read with the key. Never throws; returns a reason instead. */
export async function testLive(system: System, settings: LiveSettings): Promise<TestOutcome> {
  if (!settings.baseUrl || !settings.apiKey) return { ok: false, reason: 'not_configured' };
  const fetchFn = settings.fetchFn ?? fetch;
  const base = settings.baseUrl.replace(/\/+$/, '');
  const call = async (path: string, withKey: boolean) =>
    fetchFn(`${base}${path}`, {
      method: 'GET',
      redirect: 'manual',
      headers: { accept: 'application/json', 'user-agent': 'WHIN-MKT integrations', ...(withKey ? { authorization: `Bearer ${settings.apiKey}` } : {}) },
      signal: AbortSignal.timeout(settings.timeoutMs ?? TIMEOUT_MS),
    });
  try {
    const health = await call('/health', false);
    if (!health.ok) return { ok: false, reason: 'unexpected_answer' };
    const body = (await health.json().catch(() => null)) as { status?: unknown; version?: unknown } | null;
    if (!body || typeof body !== 'object') return { ok: false, reason: 'unexpected_answer' };
    const handshake = await call(HANDSHAKE_PATHS[system], true);
    if (handshake.status === 401) return { ok: false, reason: 'credential_rejected' };
    if (handshake.status === 403) return { ok: false, reason: 'permission_missing' };
    if (!handshake.ok) return { ok: false, reason: 'unexpected_answer' };
    return {
      ok: true,
      reason: 'connected',
      details: { service: system === 'finance' ? 'WHIN-Finance' : 'WHIN-CRM', version: typeof body.version === 'string' ? body.version.slice(0, 40) : 'v1' },
    };
  } catch (error) {
    const name = (error as { name?: string }).name;
    return { ok: false, reason: name === 'TimeoutError' || name === 'AbortError' ? 'timeout' : 'unreachable' };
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
  listPurchaseOrders = notYet;
  listBills = notYet;
  listCardSpend = notYet;
  listInvoices = notYet;
  listPayments = notYet;
  createPaymentLink = notYet;
  createCreditNote = notYet;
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
  listDealStageChanges = notYet;
  createTask = notYet;
}
