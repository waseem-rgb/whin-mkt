// M22-10: the partner apps offered in the marketplace. Each declares the public API scopes (M22-09)
// it needs; installing it shows them for consent and makes a key with exactly those scopes. These
// are sample partners for this test site: their apps call the API with the key they are given.
import type { ProcessingLocation } from '../tenant/data-region.js';
import type { ApiScope } from '../open-api/api-keys.service.js';

export type PartnerApp = {
  id: string;
  name: string;
  publisher: string;
  category: 'analytics' | 'support' | 'productivity';
  scopes: readonly ApiScope[];
  location: ProcessingLocation;
  /** Offered (else listed as coming soon). */
  ready: boolean;
};

export const PARTNER_APPS: readonly PartnerApp[] = [
  { id: 'loyalty_lens', name: 'Loyalty Lens', publisher: 'Lens Labs (sample partner)', category: 'analytics', scopes: ['contacts:read', 'segments:read'], location: 'india', ready: true },
  { id: 'review_relay', name: 'Review Relay', publisher: 'Relay Apps (sample partner)', category: 'support', scopes: ['contacts:read', 'events:write'], location: 'eu', ready: true },
  { id: 'sheet_bridge', name: 'Sheet Bridge', publisher: 'Bridgeworks (sample partner)', category: 'productivity', scopes: ['contacts:read', 'contacts:write'], location: 'us', ready: false },
];

export function partnerApp(id: unknown): PartnerApp | undefined {
  return PARTNER_APPS.find((app) => app.id === id);
}
