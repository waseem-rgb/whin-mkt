// M00-10: realistic sample records for the mock Finance and CRM services, per company: an Indian
// company gets INR amounts and Indian names, a UAE company AED and Gulf names. Amounts are decimal
// strings. Every company gets the same set (deterministic ids), so hand tests can name them.
import type { Bill, CardSpend, CrmCompany, CrmContact, DealStageChange, Invoice, Money, Payment, PurchaseOrder } from '../link-types.js';

export type SampleRecord = { kind: string; externalId: string; data: object };

type Country = 'IN' | 'AE' | (string & {});

const SAMPLE_TIME = '2026-11-20T06:30:00.000Z';

function money(amount: string, currency: string): Money {
  return { amount, currency };
}

/** India and the UAE spend in different sizes: INR amounts are about 22× the AED ones. */
function amounts(country: Country) {
  return country === 'IN'
    ? { po: ['250000.00', '180000.00', '95000.00'], bill: ['118000.00', '64900.00', '42480.00', '236000.00'], card: ['45000.00', '32500.50', '12999.00', '8250.00', '60000.00'], inv: ['354000.00', '118000.00', '59000.00', '236000.00', '29500.00', '88500.00'] }
    : { po: ['12000.00', '8500.00', '4200.00'], bill: ['5250.00', '3150.00', '1890.00', '12600.00'], card: ['2100.00', '1475.25', '599.00', '380.00', '2750.00'], inv: ['15750.00', '5250.00', '2625.00', '10500.00', '1312.50', '3937.50'] };
}

const VENDORS = {
  IN: [
    ['v-in-1', 'Mumbai Print House'],
    ['v-in-2', 'Bengaluru Digital Media'],
    ['v-in-3', 'Delhi Events Co'],
  ],
  AE: [
    ['v-ae-1', 'Gulf Print Solutions'],
    ['v-ae-2', 'Dubai Digital Media'],
    ['v-ae-3', 'Al Noor Events'],
  ],
} as const;

const MERCHANTS = ['Google Ads', 'Meta Ads', 'Canva', 'LinkedIn Ads', 'Mailchimp'];

const CUSTOMERS = {
  IN: [
    ['c-in-1', 'Ananya', 'Iyer', 'ananya.iyer@example.in', '+919820011223'],
    ['c-in-2', 'Rohan', 'Kapoor', 'rohan.kapoor@example.in', '+919810022334'],
    ['c-in-3', 'Meera', 'Nair', 'meera.nair@example.in', '+919845033445'],
    ['c-in-4', 'Vikram', 'Singh', 'vikram.singh@example.in', '+919811044556'],
    ['c-in-5', 'Sneha', 'Patel', 'sneha.patel@example.in', '+919825055667'],
  ],
  AE: [
    ['c-ae-1', 'Fatima', 'Al Mansoori', 'fatima.almansoori@example.ae', '+971501112233'],
    ['c-ae-2', 'Omar', 'Khalil', 'omar.khalil@example.ae', '+971502223344'],
    ['c-ae-3', 'Aisha', 'Rahman', 'aisha.rahman@example.ae', '+971503334455'],
    ['c-ae-4', 'Yousef', 'Haddad', 'yousef.haddad@example.ae', '+971504445566'],
    ['c-ae-5', 'Mariam', 'Saeed', 'mariam.saeed@example.ae', '+971505556677'],
  ],
} as const;

const COMPANIES = {
  IN: [
    ['co-in-1', 'Sunrise Textiles Pvt Ltd', 'sunrisetextiles.example.in', 'Retail'],
    ['co-in-2', 'Kaveri Foods', 'kaverifoods.example.in', 'Food and beverage'],
    ['co-in-3', 'Indus Home Decor', 'indushome.example.in', 'Home goods'],
  ],
  AE: [
    ['co-ae-1', 'Palm Hospitality LLC', 'palmhospitality.example.ae', 'Hospitality'],
    ['co-ae-2', 'Oasis Trading FZE', 'oasistrading.example.ae', 'Wholesale'],
    ['co-ae-3', 'Marina Wellness', 'marinawellness.example.ae', 'Health'],
  ],
} as const;

const region = (country: Country) => (country === 'IN' ? 'IN' : 'AE');
const prefix = (country: Country) => (country === 'IN' ? 'IN' : 'DXB');

/**
 * The sample tax rate of a country's standard rate (India GST 18 %, UAE VAT 5 %), as the mock
 * WHIN-Finance would charge it. WHIN-MKT itself never calculates tax; this is sample data only.
 */
const SAMPLE_TAX_RATE: Record<string, number> = { IN: 18, AE: 5 };

/** Splits a tax-inclusive 2-decimal total exactly into subtotal + tax (no floats). */
export function splitTax(total: string, currency: string, label: string, rate: number) {
  const cents = BigInt(total.replace('.', ''));
  const net = (cents * 100n) / BigInt(100 + rate);
  if (net * BigInt(100 + rate) !== cents * 100n) {
    throw new Error(`Sample total ${total} does not split exactly at ${rate} %`);
  }
  const text = (value: bigint) => {
    const digits = value.toString().padStart(3, '0');
    return `${digits.slice(0, -2)}.${digits.slice(-2)}`;
  };
  return { subtotal: money(text(net), currency), tax: { label, rate: `${rate}.00`, amount: money(text(cents - net), currency) } };
}

export function financeSamples(country: Country, currency: string, taxLabel = 'Tax'): SampleRecord[] {
  const a = amounts(country);
  const rate = SAMPLE_TAX_RATE[region(country)]!;
  const vendors = VENDORS[region(country)];
  const customers = CUSTOMERS[region(country)];
  const p = prefix(country);
  const base = { costCentreCode: 'MKT-01', updatedAt: SAMPLE_TIME };
  const records: SampleRecord[] = [];

  a.po.forEach((amount, i) => {
    const [vendorId, vendorName] = vendors[i % vendors.length]!;
    const po: PurchaseOrder = { ...base, id: `po-${i + 1}`, number: `PO-${p}-0${101 + i}`, status: i === 2 ? 'open' : 'issued', date: `2026-10-0${i + 2}`, total: money(amount, currency), marketingReference: i === 0 ? 'campaign:diwali-2026' : null, vendorId, vendorName };
    records.push({ kind: 'purchase_order', externalId: po.id, data: po });
  });
  a.bill.forEach((amount, i) => {
    const [vendorId, vendorName] = vendors[i % vendors.length]!;
    const bill: Bill = { ...base, ...splitTax(amount, currency, taxLabel, rate), id: `bill-${i + 1}`, number: `BILL-${p}-0${201 + i}`, status: i === 3 ? 'posted' : 'paid', date: `2026-10-1${i}`, dueDate: `2026-11-1${i}`, total: money(amount, currency), marketingReference: null, vendorId, vendorName, purchaseOrderId: i < 3 ? `po-${i + 1}` : null };
    records.push({ kind: 'bill', externalId: bill.id, data: bill });
  });
  a.card.forEach((amount, i) => {
    const spend: CardSpend = { ...base, id: `card-${i + 1}`, number: `EXP-${p}-0${301 + i}`, status: 'posted', date: `2026-11-0${i + 1}`, total: money(amount, currency), marketingReference: i < 2 ? 'campaign:diwali-2026' : null, merchant: MERCHANTS[i]!, cardLast4: '4242' };
    records.push({ kind: 'card_spend', externalId: spend.id, data: spend });
  });
  a.inv.forEach((amount, i) => {
    const [customerId, , , email] = customers[i % customers.length]!;
    const paid = i < 3;
    const invoice: Invoice = { ...base, ...splitTax(amount, currency, taxLabel, rate), costCentreCode: null, id: `inv-${i + 1}`, number: `INV-${p}-00${41 + i}`, status: paid ? 'paid' : i === 3 ? 'partly_paid' : 'posted', date: `2026-11-0${i + 2}`, total: money(amount, currency), amountDue: money(paid ? '0.00' : i === 3 ? halve(amount) : amount, currency), marketingReference: i % 2 === 0 ? 'campaign:diwali-2026' : null, customerId, contactEmail: email };
    records.push({ kind: 'invoice', externalId: invoice.id, data: invoice });
  });
  [0, 1, 2, 3].forEach((i) => {
    const invoiceAmount = a.inv[i]!;
    const [customerId] = customers[i % customers.length]!;
    const payment: Payment = { ...base, costCentreCode: null, id: `pay-${i + 1}`, number: `PAY-${p}-00${61 + i}`, status: 'posted', date: `2026-11-1${i}`, total: money(i === 3 ? halve(invoiceAmount) : invoiceAmount, currency), marketingReference: null, customerId, invoiceIds: [`inv-${i + 1}`], method: country === 'IN' ? 'upi' : 'card' };
    records.push({ kind: 'payment', externalId: payment.id, data: payment });
  });
  return records;
}

/** Half of a 2-decimal amount, exactly (no floats): "354000.00" → "177000.00". */
function halve(amount: string): string {
  const cents = BigInt(amount.replace('.', ''));
  const half = cents / 2n;
  const text = half.toString().padStart(3, '0');
  return `${text.slice(0, -2)}.${text.slice(-2)}`;
}

export function crmSamples(country: Country, currency: string): SampleRecord[] {
  const r = region(country);
  const records: SampleRecord[] = [];
  COMPANIES[r].forEach(([id, name, domain, industry]) => {
    const company: CrmCompany = { id, marketingCompanyId: '', name, domain, country: r, industry, updatedAt: SAMPLE_TIME };
    records.push({ kind: 'company', externalId: id, data: company });
  });
  CUSTOMERS[r].forEach(([id, firstName, lastName, email, phone], i) => {
    const contact: CrmContact = { id: `crm-${id}`, marketingContactId: '', firstName, lastName, email, phone, companyId: COMPANIES[r][i % 3]![0], country: r, ownerName: r === 'IN' ? 'Kiran Rao' : 'Hassan Ali', updatedAt: SAMPLE_TIME };
    records.push({ kind: 'contact', externalId: contact.id, data: contact });
  });
  const stages: [string | null, string, DealStageChange['outcome'], string][] =
    r === 'IN'
      ? [
          [null, 'qualified', 'open', '150000.00'],
          ['qualified', 'proposal', 'open', '150000.00'],
          ['proposal', 'won', 'won', '142500.00'],
          [null, 'qualified', 'open', '80000.00'],
          ['qualified', 'lost', 'lost', '80000.00'],
        ]
      : [
          [null, 'qualified', 'open', '6500.00'],
          ['qualified', 'proposal', 'open', '6500.00'],
          ['proposal', 'won', 'won', '6200.00'],
          [null, 'qualified', 'open', '3600.00'],
          ['qualified', 'lost', 'lost', '3600.00'],
        ];
  stages.forEach(([fromStage, toStage, outcome, amount], i) => {
    const dealNo = i < 3 ? 1 : 2;
    const change: DealStageChange = {
      id: `dsc-${i + 1}`,
      dealId: `deal-${dealNo}`,
      marketingLeadId: null,
      contactId: `crm-${CUSTOMERS[r][dealNo - 1]![0]}`,
      fromStage,
      toStage,
      outcome,
      value: money(amount, currency),
      changedAt: `2026-11-${String(10 + i).padStart(2, '0')}T08:00:00.000Z`,
    };
    records.push({ kind: 'deal_stage_change', externalId: change.id, data: change });
  });
  return records;
}
