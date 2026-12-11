import { describe, expect, it } from 'vitest';
import { formbird } from '../examples/formbird.ts';
import { type ConnectorDefinition, ConnectorDefinitionError, defineConnector, pageOf, runConformance, signHex, signTimestamped, verifyHex, verifyTimestamped } from './index.ts';

const minimal = (patch: Partial<ConnectorDefinition> = {}): ConnectorDefinition => ({
  id: 'sample_app',
  name: 'Sample',
  category: 'crm',
  auth: 'keys',
  credentials: [{ key: 'apiKey', secret: true, required: true }],
  objects: [{ key: 'people', kind: 'person', direction: 'in' }],
  defaultMapping: { people: { email: 'email', name: 'full_name' } },
  location: 'india',
  pull: async ({ cursor, limit }) => pageOf([{ id: 'a' }, { id: 'b' }], cursor, limit, (item) => ({ email: `${item.id}@example.test` })),
  ...patch,
});

describe('defineConnector', () => {
  it('accepts a valid definition and freezes it', () => {
    const made = defineConnector(minimal());
    expect(Object.isFrozen(made)).toBe(true);
  });

  it('lists every problem at once', () => {
    let error: ConnectorDefinitionError | null = null;
    try {
      defineConnector(minimal({ id: 'Bad Id', category: 'crm_x' as never, location: 'mars' as never, objects: [{ key: 'people', kind: 'person', direction: 'in' }, { key: 'people', kind: 'nope' as never, direction: 'in' }], defaultMapping: { people: { name: 'full_name', other: 'password' as never } } }));
    } catch (thrown) {
      error = thrown as ConnectorDefinitionError;
    }
    expect(error).toBeInstanceOf(ConnectorDefinitionError);
    expect(error!.problems.join('\n')).toMatch(/id:/);
    expect(error!.problems.join('\n')).toMatch(/category:/);
    expect(error!.problems.join('\n')).toMatch(/location:/);
    expect(error!.problems.join('\n')).toMatch(/"people" twice/);
    expect(error!.problems.join('\n')).toMatch(/unknown kind/);
    expect(error!.problems.join('\n')).toMatch(/"password" is not a WHIN-MKT field/);
    expect(error!.problems.join('\n')).toMatch(/needs an email or a phone/);
  });

  it('a keys connector needs a required value; OAuth addresses must be https', () => {
    expect(() => defineConnector(minimal({ credentials: [] }))).toThrow(/at least one required value/);
    expect(() => defineConnector(minimal({ auth: 'oauth', credentials: [], oauth: { authorizeUrl: 'http://x', tokenUrl: 'https://y', scopes: [] } }))).toThrow(/https/);
  });
});

describe('signature helpers', () => {
  it('hex: accepts the right MAC only (constant-time compare)', () => {
    const mac = signHex('s3cret', '{"a":1}');
    expect(verifyHex('s3cret', '{"a":1}', mac)).toEqual({ ok: true });
    expect(verifyHex('s3cret', '{"a":2}', mac)).toEqual({ ok: false, reason: 'mismatch' });
    expect(verifyHex('s3cret', '{"a":1}', 'zz')).toEqual({ ok: false, reason: 'mismatch' });
    expect(verifyHex('s3cret', '{"a":1}', undefined)).toEqual({ ok: false, reason: 'malformed' });
  });

  it('timestamped: refuses a replay after five minutes', () => {
    const now = new Date();
    const header = signTimestamped('s3cret', 'body', now);
    expect(verifyTimestamped('s3cret', 'body', header, now)).toEqual({ ok: true });
    expect(verifyTimestamped('s3cret', 'body', header, new Date(now.getTime() + 6 * 60_000))).toEqual({ ok: false, reason: 'too_old' });
    expect(verifyTimestamped('s3cret', 'body', 'v1=abc', now)).toEqual({ ok: false, reason: 'malformed' });
  });
});

describe('conformance harness', () => {
  it('the example partner connector passes', async () => {
    const report = await runConformance(formbird, {
      credentials: { workspace: 'acme', apiKey: 'practice' },
      webhook: { secret: 'whsec_practice', body: '{"event":"form.submitted","id":"resp_8"}', sign: (body, secret, now) => ({ 'Formbird-Signature': signTimestamped(secret, body, now) }), timestamped: true },
    });
    expect(report.checks.filter((check) => !check.ok)).toEqual([]);
    expect(report.passed).toBe(true);
    expect(report.checks.map((check) => check.name)).toContain('webhook: an old request is refused');
  });

  it('catches a connector whose pages repeat records, never end, or whose webhook check accepts anything', async () => {
    const broken = minimal({
      pull: async ({ cursor }) => ({ records: [{ id: 'same', data: {} }], cursor: cursor === null ? '1' : '1' }),
      verifyWebhook: () => ({ ok: true }),
    });
    const report = await runConformance(broken, { webhook: { secret: 'x', body: '{}', sign: () => ({}) } });
    expect(report.passed).toBe(false);
    const failed = report.checks.filter((check) => !check.ok).map((check) => check.name);
    expect(failed).toEqual(expect.arrayContaining(['people: each record once across pages', 'people: the last page ends the cursor', 'webhook: a changed body is refused', 'webhook: no signature is refused']));
  });

  it('a pull that throws fails its checks instead of the harness', async () => {
    const report = await runConformance(formbird, { credentials: {} });
    expect(report.passed).toBe(false);
    expect(report.checks.find((check) => check.name === 'respondents: pull answers pages of records')).toMatchObject({ ok: false, detail: 'Formbird needs an API key' });
  });
});
