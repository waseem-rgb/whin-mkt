// M06-05: email report shapes (the API's /v1/email/reports and /v1/email/sends/<id>/report).

export type ReportCounts = {
  sent: number;
  delivered: number;
  bounced: number;
  hardBounced: number;
  softBounced: number;
  opened: number;
  openedLikelyReal: number;
  openedMachineOnly: number;
  totalOpens: number;
  machineOpens: number;
  clicked: number;
  totalClicks: number;
  unsubscribed: number;
  complained: number;
};

/** Percentages with one decimal ("12.3"), or null when the denominator is 0. */
export type ReportRates = {
  delivery: string | null;
  bounce: string | null;
  open: string | null;
  click: string | null;
  clickToOpen: string | null;
  unsubscribe: string | null;
  complaint: string | null;
};

export type CurrencyTotal = { currency: string; orders: number; revenue: string; perRecipient: string | null };
export type Revenue = { orders: number; currencies: CurrencyTotal[] };

export type ReportRow = {
  id: string;
  name: string;
  status: string;
  brand: { id: string; name: string };
  campaign: { id: string; name: string } | null;
  startedAt: string | null;
  timeZone: string;
  counts: ReportCounts;
  rates: ReportRates;
  revenue: Revenue;
};

export type ReportList = {
  includeMpp: boolean;
  filters: { brandId: string | null; campaignId: string | null; from: string | null; to: string | null };
  brands: { id: string; name: string }[];
  campaigns: { id: string; name: string }[];
  items: ReportRow[];
};

export type ReportLink = { id: string; position: number; url: string; uniqueClicks: number; totalClicks: number };

export type SendReport = {
  send: { id: string; name: string; status: string; subject: string; brand: { id: string; name: string }; campaign: { id: string; name: string } | null; startedAt: string; finishedAt: string | null; timeZone: string };
  includeMpp: boolean;
  counts: ReportCounts;
  rates: ReportRates;
  links: ReportLink[];
  timeline: { bucket: 'hour' | 'day'; points: { at: string; opens: number; clicks: number }[] };
  revenue: Revenue & { windowDays: number; source: string };
  can: { exportRecipients: boolean; fullAddresses: boolean; simulate: boolean };
};

/** A chart level (0-100, two decimals, as text) for a count on a scale up to `max`. */
export function levelOf(value: number, max: number): string {
  if (max <= 0) return '0.00';
  const hundredths = Math.round((value * 10000) / max);
  return `${Math.floor(hundredths / 100)}.${String(hundredths % 100).padStart(2, '0')}`;
}

/** The query string of the report list filters (empty values left out). */
export function reportQuery(filters: Record<string, string | boolean | null | undefined>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value === true) params.set(key, 'include');
    else if (typeof value === 'string' && value) params.set(key, value);
  }
  const text = params.toString();
  return text ? `?${text}` : '';
}
