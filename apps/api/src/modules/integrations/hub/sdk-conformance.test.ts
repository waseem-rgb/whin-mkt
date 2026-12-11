// M22-10: the built-in connectors pass the same conformance harness partners use
// (packages/connector-sdk). Each catalogue entry is described with the SDK; pull pages over the
// connector's local mock records, and its webhook check is the hub's own (signatures.ts).
import { describe, expect, it } from 'vitest';
import { type ConnectorDefinition, pageOf, runConformance } from '../../../../../../packages/connector-sdk/src/index.ts';
import { defaultMapping, PROVIDERS, type ProviderDef } from './catalogue.js';
import { type MockRecord, mockPeople, seedOf, SEEDERS } from './mock-data.js';
import { signatureHeaders, verifySignature } from './signatures.js';

const URL = 'https://mkt.example/v1/public/connector-webhooks/00000000-0000-4000-8000-000000000000';
/** Schemes that carry a time, so an old request must be refused. */
const TIMESTAMPED = new Set(['whinora', 'hubspot', 'stripe', 'zendesk', 'slack']);

function described(provider: ProviderDef): ConnectorDefinition {
  const now = new Date('2026-12-01T10:00:00Z');
  const seed = seedOf('conformance', provider.id);
  const records: MockRecord[] = SEEDERS[provider.id]?.({ provider: provider.id, people: mockPeople(seed, 6), seed, now, currency: 'INR' }) ?? [];
  const scheme = provider.webhook;
  return {
    id: provider.id,
    name: provider.name,
    category: provider.category,
    auth: provider.auth,
    credentials: provider.credentials,
    objects: provider.objects.map((object) => ({ key: object.key, kind: object.kind, direction: object.direction })),
    defaultMapping: defaultMapping(provider) as ConnectorDefinition['defaultMapping'],
    // The mock "this server" is not a partner location; the live provider's location is what is declared.
    location: provider.location === 'this_server' ? 'unknown' : (provider.location as ConnectorDefinition['location']),
    oauth: provider.oauth,
    pull: async ({ object, cursor, limit }) => pageOf(records.filter((record) => record.object === object), cursor, limit, (record) => record.data),
    verifyWebhook: scheme
      ? ({ body, headers, secret, method, url, now: at }) => verifySignature(scheme, secret, Buffer.from(body), (name) => headers[name.toLowerCase()], { method, url }, at)
      : undefined,
  };
}

describe('M22-10 built-in connectors pass the SDK conformance harness', () => {
  it.each(PROVIDERS.filter((provider) => provider.ready).map((provider) => [provider.id, provider] as const))('%s', async (_id, provider) => {
    const scheme = provider.webhook;
    const report = await runConformance(described(provider), {
      credentials: Object.fromEntries(provider.credentials.map((field) => [field.key, 'practice'])),
      pageSize: 2,
      webhook: scheme
        ? {
            secret: 'whsec_conformance_practice_secret',
            body: '{"id":"evt_1","type":"test"}',
            url: URL,
            sign: (body, secret, now) => signatureHeaders(scheme, secret, body, { method: 'POST', url: URL }, now),
            timestamped: TIMESTAMPED.has(scheme),
          }
        : undefined,
    });
    expect(report.checks.filter((check) => !check.ok)).toEqual([]);
  });

  it('every connector in the catalogue is ready (none left as coming soon)', () => {
    expect(PROVIDERS.filter((provider) => !provider.ready).map((provider) => provider.id)).toEqual([]);
  });
});
