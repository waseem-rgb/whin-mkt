// M00-10: the mock WHIN-Finance and WHIN-CRM (local mode). They behave like the real contracts
// (docs/integrations/*.md): cursors, idempotent creates by reference, decimal-string money. Their
// data lives in integrations.mock_records, per company (row-level security), and is filled with
// sample records on first use, so every later story can be built and hand-tested on localhost.
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import type { Database } from '../../../database/database.js';
import type {
  Bill,
  CardSpend,
  CostCentreBudget,
  CostCentreBudgetInput,
  CreditNote,
  CreditNoteInput,
  CrmCompany,
  CrmCompanyInput,
  CrmContact,
  CrmContactInput,
  CrmLink,
  CrmTask,
  CrmTaskInput,
  Cursor,
  DealStageChange,
  FinanceLink,
  Invoice,
  LeadHandOff,
  LeadHandOffInput,
  LeadUpdateInput,
  Page,
  Payment,
  PaymentLink,
  PaymentLinkInput,
  PurchaseOrder,
  System,
  TestOutcome,
} from '../link-types.js';
import { crmSamples, financeSamples } from './sample-data.js';

/** A key containing this word is refused by the mock, so the failure path can be tried by hand. */
export const MOCK_REJECTED_KEY_WORD = 'invalid';

const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 500;

/** The mock's records of one company and one system. */
export class MockStore {
  constructor(
    private readonly database: Database,
    private readonly tenantId: string,
    readonly system: System,
    /** The tax label of a country (from its country pack). */
    private readonly taxLabelOf: (country: string) => string = () => 'Tax',
  ) {}

  private run<T>(work: (client: pg.PoolClient) => Promise<T>): Promise<T> {
    return this.database.inTenant(this.tenantId, async (client) => {
      await this.seedOnce(client);
      return work(client);
    });
  }

  /** The first time a company uses the mock, it gets the sample records for its country. */
  private async seedOnce(client: pg.PoolClient): Promise<void> {
    const { rows: existing } = await client.query('SELECT 1 FROM integrations.mock_records WHERE system = $1 LIMIT 1', [this.system]);
    if (existing.length > 0) return;
    const { rows } = await client.query<{ country: string; currency: string }>('SELECT country, currency FROM tenant.companies LIMIT 1');
    const company = rows[0];
    if (!company) return;
    const samples = this.system === 'finance' ? financeSamples(company.country, company.currency, this.taxLabelOf(company.country)) : crmSamples(company.country, company.currency);
    for (const sample of samples) {
      await client.query(
        `INSERT INTO integrations.mock_records (system, kind, external_id, data) VALUES ($1, $2, $3, $4)
         ON CONFLICT (tenant_id, system, kind, external_id) DO NOTHING`,
        [this.system, sample.kind, sample.externalId, JSON.stringify(sample.data)],
      );
    }
  }

  async list<T>(kind: string, since: Cursor, limit = DEFAULT_LIMIT): Promise<Page<T>> {
    const after = since && /^\d{1,18}$/.test(since) ? since : '0';
    const size = Math.min(Math.max(1, Math.trunc(limit)), MAX_LIMIT);
    return this.run(async (client) => {
      const { rows } = await client.query<{ position: string; data: T }>(
        `SELECT seq::text AS position, data FROM integrations.mock_records
         WHERE system = $1 AND kind = $2 AND seq > $3::bigint ORDER BY seq LIMIT $4`,
        [this.system, kind, after, size + 1],
      );
      const page = rows.slice(0, size);
      return { items: page.map((row) => row.data), nextCursor: page.at(-1)?.position ?? since, hasMore: rows.length > size };
    });
  }

  async find<T>(kind: string, externalId: string): Promise<T | null> {
    return this.run(async (client) => {
      const { rows } = await client.query<{ data: T }>(
        'SELECT data FROM integrations.mock_records WHERE system = $1 AND kind = $2 AND external_id = $3',
        [this.system, kind, externalId],
      );
      return rows[0]?.data ?? null;
    });
  }

  /** Creates or replaces a record; a change moves it to the end (it shows up after old cursors). */
  async put<T extends object>(kind: string, externalId: string, data: T): Promise<T> {
    return this.run(async (client) => {
      await client.query(
        `INSERT INTO integrations.mock_records (system, kind, external_id, data) VALUES ($1, $2, $3, $4)
         ON CONFLICT (tenant_id, system, kind, external_id)
         DO UPDATE SET data = EXCLUDED.data, updated_at = now(), seq = nextval('integrations.mock_records_seq_seq')`,
        [this.system, kind, externalId, JSON.stringify(data)],
      );
      return data;
    });
  }

  /** Returns the record already made for this reference, or makes it (idempotent create). */
  async createOnce<T extends object>(kind: string, reference: string, make: () => T): Promise<T> {
    const found = await this.find<T>(kind, reference);
    return found ?? this.put(kind, reference, make());
  }
}

function mockTest(system: System, apiKey: string | null): TestOutcome {
  if (apiKey?.toLowerCase().includes(MOCK_REJECTED_KEY_WORD)) return { ok: false, reason: 'credential_rejected' };
  return { ok: true, reason: 'connected', details: { service: system === 'finance' ? 'WHIN-Finance (mock)' : 'WHIN-CRM (mock)', version: 'v1' } };
}

const now = () => new Date().toISOString();

/** The mock refuses a write the way WHIN-Finance would (a 4xx answer): the reason is a short code. */
export class MockFinanceRefused extends Error {
  override name = 'MockFinanceRefused';
  constructor(readonly reason: string) {
    super(`Mock WHIN-Finance refused: ${reason}`);
  }
}

/** A budget whose name contains this word is refused by the mock, so "Failed → Retry" can be tried by hand. */
export const MOCK_FAIL_WORD = 'FAIL-TEST';
function refuseTestFailure(input: CostCentreBudgetInput): void {
  if (input.name.toUpperCase().includes(MOCK_FAIL_WORD)) throw new MockFinanceRefused('finance_refused');
}

export class MockFinanceLink implements FinanceLink {
  readonly system = 'finance' as const;
  readonly mode = 'mock' as const;
  private readonly store: MockStore;

  /** The tax word on the mock's own documents (Finance's real invoices carry their own). */
  private readonly taxLabel: string;

  constructor(database: Database, tenantId: string, private readonly apiKey: string | null, taxLabelOf?: (country: string) => string) {
    this.store = new MockStore(database, tenantId, 'finance', taxLabelOf);
    this.taxLabel = 'Tax';
  }

  async test(): Promise<TestOutcome> {
    return mockTest('finance', this.apiKey);
  }

  createCostCentreBudget(input: CostCentreBudgetInput): Promise<CostCentreBudget> {
    refuseTestFailure(input);
    return this.store.createOnce('cost_centre_budget', input.reference, () => ({ ...input, id: `ccb-${randomUUID()}`, status: 'active' as const, createdAt: now() }));
  }

  /** M03-03: the budget keeps its id and reference; amount, name and period change. */
  async updateCostCentreBudget(id: string, input: CostCentreBudgetInput): Promise<CostCentreBudget> {
    refuseTestFailure(input);
    const existing = await this.store.find<CostCentreBudget>('cost_centre_budget', input.reference);
    if (!existing || existing.id !== id) throw new MockFinanceRefused('budget_not_found');
    return this.store.put('cost_centre_budget', input.reference, { ...existing, ...input, id, reference: existing.reference });
  }

  listPurchaseOrders(since: Cursor, limit?: number) {
    return this.store.list<PurchaseOrder>('purchase_order', since, limit);
  }
  listBills(since: Cursor, limit?: number) {
    return this.store.list<Bill>('bill', since, limit);
  }
  listCardSpend(since: Cursor, limit?: number) {
    return this.store.list<CardSpend>('card_spend', since, limit);
  }
  listInvoices(since: Cursor, limit?: number) {
    return this.store.list<Invoice>('invoice', since, limit);
  }
  listPayments(since: Cursor, limit?: number) {
    return this.store.list<Payment>('payment', since, limit);
  }

  createPaymentLink(input: PaymentLinkInput): Promise<PaymentLink> {
    return this.store.createOnce('payment_link', input.reference, () => {
      const id = `pl-${randomUUID()}`;
      return { ...input, id, url: `http://localhost/mock-finance/pay/${id}`, status: 'open' as const, createdAt: now() };
    });
  }

  /**
   * M14-02 (mock only, not part of FinanceLink): someone paid the payment link made for `reference`
   * on the mock's pay page. Like WHIN-Finance, the mock marks the link paid and makes a posted
   * invoice and its payment (once: paying again returns the same).
   */
  async payPaymentLink(reference: string, at: Date = new Date()): Promise<{ link: PaymentLink; invoice: Invoice }> {
    const link = await this.store.find<PaymentLink>('payment_link', reference);
    if (!link) throw new MockFinanceRefused('payment_link_not_found');
    const invoiceKey = `pl-invoice-${reference}`;
    const existing = await this.store.find<Invoice>('invoice', invoiceKey);
    if (link.status === 'paid' && existing) return { link, invoice: existing };
    const day = at.toISOString().slice(0, 10);
    const invoice: Invoice = existing ?? {
      id: `inv-${randomUUID()}`,
      number: `INV-MOCK-${String(Date.now()).slice(-6)}`,
      status: 'paid',
      date: day,
      total: link.amount,
      subtotal: link.amount,
      tax: { label: this.taxLabel, rate: '0', amount: { amount: '0', currency: link.amount.currency } },
      costCentreCode: null,
      marketingReference: reference,
      updatedAt: at.toISOString(),
      customerId: link.customerId,
      contactEmail: null,
      amountDue: { amount: '0', currency: link.amount.currency },
    };
    await this.store.put('invoice', invoiceKey, invoice);
    await this.store.put('payment', `pl-payment-${reference}`, {
      id: `pay-${randomUUID()}`,
      number: `PAY-MOCK-${String(Date.now()).slice(-6)}`,
      status: 'posted',
      date: day,
      total: link.amount,
      costCentreCode: null,
      marketingReference: reference,
      updatedAt: at.toISOString(),
      customerId: link.customerId,
      invoiceIds: [invoice.id],
      method: 'payment_link',
    } satisfies Payment);
    const paid = await this.store.put('payment_link', reference, { ...link, status: 'paid' as const });
    return { link: paid, invoice };
  }

  listCreditNotes(since: Cursor, limit?: number) {
    return this.store.list<CreditNote>('credit_note', since, limit);
  }

  createCreditNote(input: CreditNoteInput): Promise<CreditNote> {
    return this.store.createOnce('credit_note', input.reference, () => ({
      ...input,
      id: `cn-${randomUUID()}`,
      number: `CN-MOCK-${Date.now().toString().slice(-5)}`,
      status: 'draft' as const,
      createdAt: now(),
    }));
  }
}

/** The mock CRM refused a call (e.g. an update for a lead it never received). */
export class MockCrmRefused extends Error {
  constructor(readonly reason: string) {
    super(`Mock CRM refused: ${reason}`);
    this.name = 'MockCrmRefused';
  }
}

export class MockCrmLink implements CrmLink {
  readonly system = 'crm' as const;
  readonly mode = 'mock' as const;
  private readonly store: MockStore;

  constructor(database: Database, tenantId: string, private readonly apiKey: string | null) {
    this.store = new MockStore(database, tenantId, 'crm');
  }

  async test(): Promise<TestOutcome> {
    return mockTest('crm', this.apiKey);
  }

  async upsertContact(input: CrmContactInput): Promise<CrmContact> {
    const key = `mkt-${input.marketingContactId}`;
    const existing = await this.store.find<CrmContact>('contact', key);
    return this.store.put('contact', key, { ownerName: null, ...existing, ...input, id: existing?.id ?? `crm-${randomUUID()}`, updatedAt: now() });
  }
  listContacts(since: Cursor, limit?: number) {
    return this.store.list<CrmContact>('contact', since, limit);
  }

  async upsertCompany(input: CrmCompanyInput): Promise<CrmCompany> {
    const key = `mkt-${input.marketingCompanyId}`;
    const existing = await this.store.find<CrmCompany>('company', key);
    return this.store.put('company', key, { ...existing, ...input, id: existing?.id ?? `crmco-${randomUUID()}`, updatedAt: now() });
  }
  listCompanies(since: Cursor, limit?: number) {
    return this.store.list<CrmCompany>('company', since, limit);
  }

  handOffLead(input: LeadHandOffInput): Promise<LeadHandOff> {
    return this.store.createOnce('lead', input.marketingLeadId, () => ({
      ...input,
      id: `lead-${randomUUID()}`,
      dealId: `deal-${randomUUID()}`,
      status: 'accepted' as const,
      createdAt: now(),
    }));
  }

  async updateLead(marketingLeadId: string, input: LeadUpdateInput): Promise<LeadHandOff> {
    const existing = await this.store.find<LeadHandOff>('lead', marketingLeadId);
    if (!existing) throw new MockCrmRefused('lead_not_found');
    return this.store.put('lead', marketingLeadId, { ...existing, score: input.score, note: input.note, ownerEmail: input.ownerEmail, updatedAt: now() });
  }

  listDealStageChanges(since: Cursor, limit?: number) {
    return this.store.list<DealStageChange>('deal_stage_change', since, limit);
  }

  createTask(input: CrmTaskInput): Promise<CrmTask> {
    return this.store.createOnce('task', input.reference, () => ({ ...input, id: `task-${randomUUID()}`, status: 'open' as const, createdAt: now() }));
  }
}
