// M12-01: the mock networks' account ids, derived from the integrations key and the brand name, so
// the same brand always gets the same sample accounts (and the seed can match them). No imports
// besides node:crypto, so the seed script can load it directly.
import { createHmac } from 'node:crypto';

export const slugOf = (text: string) =>
  text
    .normalize('NFKD')
    .replace(/[^A-Za-z0-9]+/g, '')
    .toLowerCase()
    .slice(0, 20) || 'brand';

/** The mock networks' signing key, derived from the company-wide integrations key. */
export function mockKey(integrationsKey: string): Buffer {
  return Buffer.from(createHmac('sha256', integrationsKey).update('social mock oauth v1').digest());
}

/** The sample accounts' external ids of one network for a brand: [first, second]. */
export function mockExternalIds(key: Buffer, network: string, brandName: string): [string, string] {
  const base = createHmac('sha256', key).update(`${network}:${slugOf(brandName)}`).digest('hex');
  const id = (n: number) => String(BigInt(`0x${base.slice(n * 8, n * 8 + 12)}`) % 10_000_000_000n).padStart(10, '1');
  if (network === 'linkedin') return [`urn:li:organization:${id(0)}`, `urn:li:organization:${id(1)}`];
  if (network === 'youtube') return [`UC${base.slice(0, 22)}`, `UC${base.slice(22, 44)}`];
  return [id(0), id(1)];
}

/**
 * M12-03: the signing secret of one connected account's mock webhook (comments, messages, mentions).
 * Derived, never stored: the mock network and WHIN-MKT both work it out from the integrations key.
 */
export function mockWebhookSecret(key: Buffer, accountId: string): string {
  return createHmac('sha256', key).update(`social webhook:${accountId}`).digest('hex');
}
