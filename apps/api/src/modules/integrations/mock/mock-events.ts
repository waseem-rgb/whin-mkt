// M00-10: sample events the mock services send (Settings "Send test event", mock mode only), in
// the same thin envelope as WHIN-Finance's webhooks: ids, numbers and amounts, never names.
import { randomUUID } from 'node:crypto';
import type { CrmLink, FinanceLink, System } from '../link-types.js';

export type MockEnvelope = { id: string; type: string; apiVersion: 'v1'; createdAt: string; data: Record<string, unknown> };

/** Finance: the newest sample invoice was posted. CRM: a sample deal moved stage. */
export async function mockEvent(system: System, link: FinanceLink | CrmLink): Promise<MockEnvelope> {
  const base = { id: `evt_mock_${randomUUID()}`, apiVersion: 'v1' as const, createdAt: new Date().toISOString() };
  if (system === 'finance' && link.system === 'finance') {
    const invoice = (await link.listInvoices(null, 1)).items[0];
    return {
      ...base,
      type: 'invoice.posted',
      data: invoice
        ? { object: 'invoice', id: invoice.id, number: invoice.number, status: 'posted', total: invoice.total.amount, currency: invoice.total.currency, contactId: invoice.customerId, links: { self: `/v1/invoices/${invoice.id}` } }
        : { object: 'invoice', id: 'inv-1', status: 'posted' },
    };
  }
  if (link.system === 'crm') {
    const change = (await link.listDealStageChanges(null, 1)).items[0];
    return {
      ...base,
      type: 'deal.stage_changed',
      data: change
        ? { object: 'deal', id: change.dealId, stage: change.toStage, outcome: change.outcome, value: change.value.amount, currency: change.value.currency, contactId: change.contactId }
        : { object: 'deal', id: 'deal-1', stage: 'qualified' },
    };
  }
  return { ...base, type: 'ping', data: {} };
}
