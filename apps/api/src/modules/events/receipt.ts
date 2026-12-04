// M14-02: the payment receipt of a ticket order, in the buyer's language (Arabic right to left):
// the block in the receipt email and the whole page that becomes the downloadable PDF. Company
// details come from the company and its payment settings, the tax words and rate from the country
// pack (WD-196: a payment receipt that shows the tax inside the price; not a tax invoice). Money is
// a decimal string formatted per locale, never a floating-point sum.
import type { ContactLanguage } from '../contacts/contact-input.js';

export type ReceiptData = {
  number: string;
  paidAt: Date;
  timeZone: string;
  status: string;
  company: { legalName: string; address: string | null; taxRegistrationLabel: string | null; taxRegistration: string | null };
  brand: string;
  event: string;
  eventWhen: string;
  ticket: string;
  buyer: { name: string; email: string | null };
  currency: string;
  listPrice: string;
  discount: string;
  promoCode: string | null;
  total: string;
  tax: { label: string; rate: string; amount: string } | null;
  provider: 'mock_gateway' | 'finance';
  invoiceNumber: string | null;
  refunds: { at: Date; amount: string; creditNote: string | null }[];
};

type Words = {
  title: string;
  number: string;
  date: string;
  from: string;
  taxReg: string;
  billedTo: string;
  event: string;
  ticket: string;
  price: string;
  discount: string;
  total: string;
  taxInside: string;
  paidWith: string;
  mock: string;
  finance: string;
  invoice: string;
  refunds: string;
  refund: string;
  creditNote: string;
  notInvoice: string;
};

const WORDS: Record<ContactLanguage, Words> = {
  en: {
    title: 'Payment receipt',
    number: 'Receipt number',
    date: 'Paid on',
    from: 'From',
    taxReg: '{label}',
    billedTo: 'Paid by',
    event: 'Event',
    ticket: 'Ticket',
    price: 'Price',
    discount: 'Discount ({code})',
    total: 'Total paid',
    taxInside: 'Includes {label} at {rate}%',
    paidWith: 'Paid with',
    mock: 'Test payment gateway (local mock, no real money)',
    finance: 'WHIN-Finance payment link',
    invoice: 'Invoice',
    refunds: 'Refunds',
    refund: 'Refunded',
    creditNote: 'Credit note',
    notInvoice: 'This is a receipt for a payment, not a tax invoice.',
  },
  ar: {
    title: 'إيصال دفع',
    number: 'رقم الإيصال',
    date: 'تاريخ الدفع',
    from: 'من',
    taxReg: '{label}',
    billedTo: 'الدافع',
    event: 'الفعالية',
    ticket: 'التذكرة',
    price: 'السعر',
    discount: 'الخصم ({code})',
    total: 'إجمالي المدفوع',
    taxInside: 'يشمل {label} بنسبة {rate}%',
    paidWith: 'طريقة الدفع',
    mock: 'بوابة دفع تجريبية (محلية، دون أموال حقيقية)',
    finance: 'رابط دفع من WHIN-Finance',
    invoice: 'الفاتورة',
    refunds: 'المبالغ المستردة',
    refund: 'مسترد',
    creditNote: 'إشعار دائن',
    notInvoice: 'هذا إيصال بدفعة وليس فاتورة ضريبية.',
  },
  hi: {
    title: 'भुगतान की रसीद',
    number: 'रसीद नंबर',
    date: 'भुगतान की तारीख',
    from: 'प्राप्तकर्ता',
    taxReg: '{label}',
    billedTo: 'भुगतानकर्ता',
    event: 'इवेंट',
    ticket: 'टिकट',
    price: 'कीमत',
    discount: 'छूट ({code})',
    total: 'कुल भुगतान',
    taxInside: '{rate}% {label} शामिल',
    paidWith: 'भुगतान का तरीका',
    mock: 'टेस्ट पेमेंट गेटवे (लोकल मॉक, असली पैसा नहीं)',
    finance: 'WHIN-Finance पेमेंट लिंक',
    invoice: 'इनवॉइस',
    refunds: 'रिफ़ंड',
    refund: 'रिफ़ंड किया',
    creditNote: 'क्रेडिट नोट',
    notInvoice: 'यह भुगतान की रसीद है, टैक्स इनवॉइस नहीं।',
  },
};

const escape = (value: string) => value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
const localeOf = (language: ContactLanguage) => (language === 'ar' ? 'ar-AE-u-nu-latn' : language === 'hi' ? 'hi-IN-u-nu-latn' : 'en-IN');

/** "₹1,499.00" from "1499.00" INR, digit by digit from the string (no floating point). */
export function moneyText(amount: string, currency: string, language: ContactLanguage): string {
  const [whole = '0', fraction = ''] = amount.replace(/^-/, '').split('.');
  const format = new Intl.NumberFormat(localeOf(language), { style: 'currency', currency, minimumFractionDigits: fraction.length, maximumFractionDigits: fraction.length });
  // Format the whole part as a BigInt (exact), then put the fraction back in the locale's way.
  const parts = format.formatToParts(BigInt(whole));
  const decimal = format.formatToParts(1.5).find((part) => part.type === 'decimal')?.value ?? '.';
  const out = parts
    .map((part) => (part.type === 'fraction' ? fraction : part.type === 'decimal' ? decimal : part.value))
    .join('');
  return amount.startsWith('-') ? `-${out}` : out;
}

function dateText(at: Date, timeZone: string, language: ContactLanguage): string {
  return new Intl.DateTimeFormat(localeOf(language), { dateStyle: 'long', timeStyle: 'short', timeZone }).format(at);
}

function rows(data: ReceiptData, language: ContactLanguage): [string, string][] {
  const w = WORDS[language];
  const money = (amount: string) => moneyText(amount, data.currency, language);
  const out: [string, string][] = [
    [w.number, data.number],
    [w.date, dateText(data.paidAt, data.timeZone, language)],
    [w.billedTo, [data.buyer.name, data.buyer.email].filter(Boolean).join(' · ')],
    [w.event, `${data.event} — ${data.eventWhen}`],
    [w.ticket, data.ticket],
    [w.price, money(data.listPrice)],
  ];
  if (data.discount !== '0' && !/^0(\.0+)?$/.test(data.discount)) out.push([w.discount.replace('{code}', data.promoCode ?? ''), `−${money(data.discount)}`]);
  out.push([w.total, money(data.total)]);
  if (data.tax) out.push(['', w.taxInside.replace('{label}', data.tax.label).replace('{rate}', data.tax.rate) + ` (${money(data.tax.amount)})`]);
  out.push([w.paidWith, data.provider === 'finance' ? w.finance : w.mock]);
  if (data.invoiceNumber) out.push([w.invoice, data.invoiceNumber]);
  for (const refund of data.refunds) out.push([`${w.refund} · ${dateText(refund.at, data.timeZone, language)}`, `−${money(refund.amount)}${refund.creditNote ? ` (${w.creditNote} ${refund.creditNote})` : ''}`]);
  return out;
}

function companyLines(data: ReceiptData, language: ContactLanguage): string[] {
  const w = WORDS[language];
  return [
    `${w.from}: ${data.company.legalName} (${data.brand})`,
    ...(data.company.address ? [data.company.address] : []),
    ...(data.company.taxRegistration && data.company.taxRegistrationLabel ? [`${w.taxReg.replace('{label}', data.company.taxRegistrationLabel)}: ${data.company.taxRegistration}`] : []),
  ];
}

/** The receipt inside the receipt email (HTML and plain text). */
export function receiptBlock(data: ReceiptData, language: ContactLanguage): { html: string; text: string } {
  const w = WORDS[language];
  const table = rows(data, language)
    .map(([label, value]) => `<tr><td style="padding:4px 8px 4px 0;color:#5b6472">${escape(label)}</td><td style="padding:4px 0">${escape(value)}</td></tr>`)
    .join('');
  const html = `<div style="border:1px solid #d9dee5;border-radius:8px;padding:12px 16px;margin:16px 0"><p style="margin:0 0 8px;font-weight:bold">${escape(w.title)}</p>
<p style="margin:0 0 8px;color:#5b6472;font-size:13px">${companyLines(data, language).map(escape).join('<br>')}</p>
<table role="presentation" style="border-collapse:collapse;font-size:14px">${table}</table>
<p style="margin:8px 0 0;color:#5b6472;font-size:12px">${escape(w.notInvoice)}</p></div>`;
  const text = [w.title, ...companyLines(data, language), ...rows(data, language).map(([label, value]) => (label ? `${label}: ${value}` : value)), w.notInvoice].join('\n');
  return { html, text };
}

/** The whole receipt page (printed to PDF; no scripts, no outside files). */
export function receiptPage(data: ReceiptData, language: ContactLanguage): string {
  const w = WORDS[language];
  const dir = language === 'ar' ? 'rtl' : 'ltr';
  const table = rows(data, language)
    .map(([label, value]) => `<tr><th scope="row">${escape(label)}</th><td>${escape(value)}</td></tr>`)
    .join('');
  return `<!DOCTYPE html><html lang="${language}" dir="${dir}"><head><meta charset="utf-8"><title>${escape(w.title)} ${escape(data.number)}</title>
<style>body{font-family:Arial,'Noto Sans','Noto Sans Arabic','Noto Sans Devanagari',sans-serif;color:#1f2a37;font-size:13px;margin:0}
h1{font-size:20px;margin:0 0 4px}.muted{color:#5b6472}table{border-collapse:collapse;width:100%;margin-top:16px}
th,td{text-align:start;padding:8px;border-bottom:1px solid #e5e8ec;vertical-align:top}th{color:#5b6472;font-weight:normal;width:38%}
.foot{margin-top:24px;font-size:11px}</style></head><body>
<h1>${escape(w.title)}</h1><p class="muted">${companyLines(data, language).map(escape).join('<br>')}</p>
<table>${table}</table><p class="muted foot">${escape(w.notInvoice)}</p></body></html>`;
}
