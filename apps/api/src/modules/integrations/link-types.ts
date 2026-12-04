// M00-10: what WHIN-MKT can ask of WHIN-Finance and WHIN-CRM (REQUIREMENTS §9). Later stories use
// only these interfaces (through IntegrationLinks.finance()/crm()), never a mock or HTTP client
// directly, so the same code runs against the local mock and, later, the live systems.
// The contracts behind them: docs/integrations/finance.md and docs/integrations/crm.md.
// Money is always a decimal string with its currency, never a number. Times are ISO 8601 UTC.

export const SYSTEMS = ['finance', 'crm'] as const;
export type System = (typeof SYSTEMS)[number];

export function isSystem(value: unknown): value is System {
  return (SYSTEMS as readonly unknown[]).includes(value);
}

export const MODES = ['mock', 'live'] as const;
export type Mode = (typeof MODES)[number];

/** An amount: { amount: "125000.00", currency: "INR" }. */
export type Money = { amount: string; currency: string };

/**
 * One page of changes, oldest first. Keep `nextCursor` and pass it back next time to get only what
 * changed after this page (it is the old cursor when nothing changed). `hasMore`: ask again now.
 */
export type Page<T> = { items: T[]; nextCursor: Cursor; hasMore: boolean };

/** Where a list continues from: null = from the beginning. Cursors are opaque strings. */
export type Cursor = string | null;

/**
 * Why a test (or sync) did not work. Each has EN/AR/HI text (reason-messages.ts, and the web's
 * integrations message area). Deliberately coarse (security review): an address that is refused
 * is only `address_not_allowed`, and no answer, a timeout or a strange answer are all
 * `not_reachable`, so the codes cannot be used to map a network. Details go to the server log.
 */
export const FAILURE_REASONS = [
  'not_configured',
  'address_not_allowed',
  'not_reachable',
  'credential_rejected',
  'permission_missing',
  'secret_unreadable',
] as const;
export type FailureReason = (typeof FAILURE_REASONS)[number];
export type ReasonCode = 'connected' | FailureReason;

export type TestOutcome =
  | { ok: true; reason: 'connected'; details: { service: string; version: string } }
  | { ok: false; reason: FailureReason };

/** Every link can test itself (the Settings "Test" button). */
export interface IntegrationLink {
  readonly system: System;
  readonly mode: Mode;
  test(): Promise<TestOutcome>;
}

// ---------------------------------------------------------------- WHIN-Finance

/** A marketing cost centre's budget for a period, sent to Finance (M03-03). */
export type CostCentreBudgetInput = {
  /** Our id for it (the campaign or plan line): makes the call safe to repeat. */
  reference: string;
  costCentreCode: string;
  name: string;
  periodStart: string; // YYYY-MM-DD
  periodEnd: string; // YYYY-MM-DD
  amount: Money;
};
export type CostCentreBudget = CostCentreBudgetInput & { id: string; status: 'active'; createdAt: string };

type FinanceDocument = {
  id: string;
  number: string;
  /** Finance's own status word key: posted, paid, partly_paid, void… */
  status: string;
  date: string; // YYYY-MM-DD
  total: Money;
  costCentreCode: string | null;
  /** Our reference (campaign id…) when Finance has one on the document. */
  marketingReference: string | null;
  updatedAt: string;
};
/** Tax on a document as WHIN-Finance worked it out (WHIN-MKT never calculates tax). */
export type DocumentTax = { label: string; rate: string; amount: Money };
/** Before tax, the tax, and total = subtotal + tax.amount. */
type Taxed = { subtotal: Money; tax: DocumentTax };
export type PurchaseOrder = FinanceDocument & { vendorId: string; vendorName: string };
export type Bill = FinanceDocument & Taxed & { vendorId: string; vendorName: string; purchaseOrderId: string | null; dueDate: string };
/** Card spend: an expense paid by company card (ad platforms, tools). */
export type CardSpend = FinanceDocument & { merchant: string; cardLast4: string };
export type Invoice = FinanceDocument & Taxed & { customerId: string; contactEmail: string | null; amountDue: Money };
export type Payment = FinanceDocument & { customerId: string; invoiceIds: string[]; method: string };

/** A payment link for an event ticket or loyalty purchase (M14/M15). */
export type PaymentLinkInput = { reference: string; customerId: string; description: string; amount: Money; expiresAt: string | null };
export type PaymentLink = PaymentLinkInput & { id: string; url: string; status: 'open' | 'paid' | 'expired' | 'cancelled'; createdAt: string };

/** A credit note for a refunded event or loyalty reward (M14/M15). */
export type CreditNoteInput = { reference: string; customerId: string; invoiceId: string | null; reason: string; amount: Money };
export type CreditNote = CreditNoteInput & { id: string; number: string; status: 'draft' | 'posted'; createdAt: string };

export interface FinanceLink extends IntegrationLink {
  readonly system: 'finance';
  /** Out: a cost centre budget. Repeating the same reference returns the same budget. */
  createCostCentreBudget(input: CostCentreBudgetInput): Promise<CostCentreBudget>;
  /** M03-03: changes a budget made before (amount, name, period); `input.reference` stays the same. */
  updateCostCentreBudget(id: string, input: CostCentreBudgetInput): Promise<CostCentreBudget>;
  /** In: changes since the cursor, oldest first. */
  listPurchaseOrders(since: Cursor, limit?: number): Promise<Page<PurchaseOrder>>;
  listBills(since: Cursor, limit?: number): Promise<Page<Bill>>;
  listCardSpend(since: Cursor, limit?: number): Promise<Page<CardSpend>>;
  listInvoices(since: Cursor, limit?: number): Promise<Page<Invoice>>;
  listPayments(since: Cursor, limit?: number): Promise<Page<Payment>>;
  /** Out: a payment link / a credit note. Repeating the same reference returns the same one. */
  createPaymentLink(input: PaymentLinkInput): Promise<PaymentLink>;
  createCreditNote(input: CreditNoteInput): Promise<CreditNote>;
  /** M15-01: credit notes (refunds) since the cursor, oldest first: loyalty points are reversed. */
  listCreditNotes(since: Cursor, limit?: number): Promise<Page<CreditNote>>;
}

// ---------------------------------------------------------------- WHIN-CRM

export type CrmContactInput = {
  /** Our contact id: CRM keeps it, so repeating the call updates instead of duplicating. */
  marketingContactId: string;
  firstName: string;
  lastName: string;
  email: string | null;
  /** E.164, e.g. +971501234567. */
  phone: string | null;
  companyId: string | null;
  country: string; // IN, AE
};
export type CrmContact = CrmContactInput & { id: string; ownerName: string | null; updatedAt: string };

export type CrmCompanyInput = { marketingCompanyId: string; name: string; domain: string | null; country: string; industry: string | null };
export type CrmCompany = CrmCompanyInput & { id: string; updatedAt: string };

/** A sales-qualified lead handed to sales (M08-05). */
export type LeadHandOffInput = {
  /** Our lead id: makes the hand-off safe to repeat. */
  marketingLeadId: string;
  contactId: string;
  score: number;
  campaignId: string | null;
  source: string;
  note: string | null;
};
export type LeadHandOff = LeadHandOffInput & { id: string; dealId: string; status: 'accepted'; createdAt: string };
/** M08-05: what WHIN-MKT updates on a lead it handed over (new activity, score, owner, summary). */
export type LeadUpdateInput = { score: number; note: string | null; ownerEmail: string | null };

/** A deal moved to a stage (or was won / lost): the outcome side of attribution and ROI. */
export type DealStageChange = {
  id: string;
  dealId: string;
  marketingLeadId: string | null;
  contactId: string;
  fromStage: string | null;
  toStage: string;
  outcome: 'open' | 'won' | 'lost';
  value: Money;
  changedAt: string;
};

export type CrmTaskInput = {
  reference: string;
  contactId: string;
  title: string;
  dueAt: string;
  assigneeEmail: string | null;
};
export type CrmTask = CrmTaskInput & { id: string; status: 'open'; createdAt: string };

export interface CrmLink extends IntegrationLink {
  readonly system: 'crm';
  upsertContact(input: CrmContactInput): Promise<CrmContact>;
  listContacts(since: Cursor, limit?: number): Promise<Page<CrmContact>>;
  upsertCompany(input: CrmCompanyInput): Promise<CrmCompany>;
  listCompanies(since: Cursor, limit?: number): Promise<Page<CrmCompany>>;
  handOffLead(input: LeadHandOffInput): Promise<LeadHandOff>;
  /** M08-05: updates a lead handed over before (by our lead id); idempotent. */
  updateLead(marketingLeadId: string, input: LeadUpdateInput): Promise<LeadHandOff>;
  listDealStageChanges(since: Cursor, limit?: number): Promise<Page<DealStageChange>>;
  createTask(input: CrmTaskInput): Promise<CrmTask>;
}

/** The data types "Sync now" pulls, per system (the keys of the counts on the Settings card). */
export const SYNC_TYPES = {
  finance: ['purchaseOrders', 'bills', 'cardSpend', 'invoices', 'payments'],
  crm: ['contacts', 'companies', 'dealStageChanges'],
} as const satisfies Record<System, readonly string[]>;
export type SyncType = (typeof SYNC_TYPES)[System][number];
