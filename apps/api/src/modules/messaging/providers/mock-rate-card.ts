// M07-03: the mock Meta rate card the "Sync now" of this computer reads (WD-50). Invented prices in
// the shape of Meta's per-message pricing (recipient country × category, one currency per market);
// never real prices and never used outside mock mode. The real card is fetched only with live
// calls on (KNOWN_GAPS: the live pricing fetch is not built yet).

export type RateCardRow = { country: string; category: 'marketing' | 'utility' | 'authentication' | 'service'; price: string; currency: string; effectiveFrom: string };

export const MOCK_RATE_CARD: readonly RateCardRow[] = [
  { country: 'IN', category: 'marketing', price: '0.8631', currency: 'INR', effectiveFrom: '2026-01-01' },
  { country: 'IN', category: 'utility', price: '0.1150', currency: 'INR', effectiveFrom: '2026-01-01' },
  { country: 'IN', category: 'authentication', price: '0.1150', currency: 'INR', effectiveFrom: '2026-01-01' },
  { country: 'IN', category: 'service', price: '0.0000', currency: 'INR', effectiveFrom: '2026-01-01' },
  { country: 'AE', category: 'marketing', price: '0.1600', currency: 'AED', effectiveFrom: '2026-01-01' },
  { country: 'AE', category: 'utility', price: '0.0600', currency: 'AED', effectiveFrom: '2026-01-01' },
  { country: 'AE', category: 'authentication', price: '0.0600', currency: 'AED', effectiveFrom: '2026-01-01' },
  { country: 'AE', category: 'service', price: '0.0000', currency: 'AED', effectiveFrom: '2026-01-01' },
  { country: 'SA', category: 'marketing', price: '0.0456', currency: 'USD', effectiveFrom: '2026-01-01' },
  { country: 'SA', category: 'utility', price: '0.0115', currency: 'USD', effectiveFrom: '2026-01-01' },
  { country: 'GB', category: 'marketing', price: '0.0529', currency: 'USD', effectiveFrom: '2026-01-01' },
  { country: 'GB', category: 'utility', price: '0.0220', currency: 'USD', effectiveFrom: '2026-01-01' },
];
