// M20-01: the Resend adapter with recorded fixtures (Resend's documented formats). No network.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ADAPTERS } from './registry.js';
import { resendAdapter, resendSignature } from './resend.js';
import type { HttpRequestSpec, OutgoingEmail } from './types.js';

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const NOW = new Date('2026-12-01T10:00:30Z');
const SECRET = `whsec_${Buffer.from('resend-test-signing-secret-0001').toString('base64')}`;
const credentials = { settings: {}, secrets: { apiKey: 're_test_key_WXYZ', webhookSigningKey: SECRET } };
const EMAIL: OutgoingEmail = {
  from: { email: 'hello@mail.lotus-home.example', name: 'Lotus Home' },
  to: { email: 'priya@example.com', name: 'Priya' },
  subject: 'Diwali offer',
  text: 'Hello',
  html: '<p>Hello</p>',
  headers: { 'List-Unsubscribe': '<https://mkt.example/u/abc>', Bcc: 'evil@example.com' },
  metadata: { whin_message_id: 'm-1', bad: 'has space' },
};

describe('M20-01 Resend adapter', () => {
  it('is registered and needs the API key and the webhook signing secret', () => {
    expect(ADAPTERS.resend).toBe(resendAdapter);
    expect(resendAdapter.requiredSecrets).toEqual(['apiKey', 'webhookSigningKey']);
    expect(resendAdapter.mainSecret).toBe('apiKey');
  });

  it('builds a send with headers (never Bcc) and our id as a tag; the key only in the Authorization header', () => {
    const spec = resendAdapter.buildSend(EMAIL, credentials) as HttpRequestSpec;
    expect(spec).toMatchObject({ method: 'POST', url: 'https://api.resend.com/emails', headers: { authorization: 'Bearer re_test_key_WXYZ' }, recipients: 1 });
    const body = JSON.parse(spec.body!);
    expect(body).toMatchObject({ from: 'Lotus Home <hello@mail.lotus-home.example>', to: ['priya@example.com'], subject: 'Diwali offer', tags: [{ name: 'whin_message_id', value: 'm-1' }] });
    expect(body.headers).toEqual({ 'List-Unsubscribe': '<https://mkt.example/u/abc>' });
    expect(spec.url).not.toContain('re_test');
  });

  it('batches by 100 and reads message ids from single and batch answers', () => {
    const batch = { from: EMAIL.from, subject: 's', text: 't', html: 'h', recipients: Array.from({ length: 250 }, (_, i) => ({ email: `p${i}@example.com` })) };
    const specs = resendAdapter.buildBatch(batch, credentials) as HttpRequestSpec[];
    expect(specs.map((spec) => spec.recipients)).toEqual([100, 100, 50]);
    expect(specs[0]!.url).toBe('https://api.resend.com/emails/batch');
    expect(JSON.parse(specs[2]!.body!)).toHaveLength(50);
    expect(resendAdapter.messageIdFrom(200, {}, '{"id":"abc"}')).toBe('abc');
    expect(resendAdapter.messageIdFrom(200, {}, '{"data":[{"id":"b1"},{"id":"b2"}]}')).toBe('b1');
    expect(resendAdapter.messageIdFrom(422, {}, '{"name":"validation_error"}')).toBeNull();
    expect(resendAdapter.buildTest(credentials)).toMatchObject({ method: 'GET', url: 'https://api.resend.com/domains' });
  });

  it('lists DKIM, the send. MX and SPF and DMARC for the chosen region', () => {
    const records = resendAdapter.dnsRecords('mail.lotus-home.example', { region: 'eu-west-1' });
    expect(records.map((record) => `${record.kind}:${record.type}:${record.name}`)).toEqual([
      'dkim:TXT:resend._domainkey.mail.lotus-home.example',
      'return_path:MX:send.mail.lotus-home.example',
      'spf:TXT:send.mail.lotus-home.example',
      'dmarc:TXT:_dmarc.mail.lotus-home.example',
    ]);
    expect(records[1]!.value).toBe('feedback-smtp.eu-west-1.amazonses.com');
  });

  it('checks the Svix signature in constant time, with a 5-minute window', async () => {
    const body = fixture('resend-bounced.json');
    const at = Math.floor(NOW.getTime() / 1000);
    const headers = { 'svix-id': 'msg_2Lh9', 'svix-timestamp': String(at), 'svix-signature': `v1,bogus ${resendSignature(SECRET, 'msg_2Lh9', at, body)}` };
    const keys = { webhookSigningKey: SECRET };
    expect(await resendAdapter.verifyWebhook({ headers, rawBody: body }, keys, NOW)).toEqual({ ok: true });
    expect(await resendAdapter.verifyWebhook({ headers, rawBody: body.replace('gone@', 'kept@') }, keys, NOW)).toEqual({ ok: false, reason: 'mismatch' });
    expect(await resendAdapter.verifyWebhook({ headers: { ...headers, 'svix-id': 'msg_other' }, rawBody: body }, keys, NOW)).toEqual({ ok: false, reason: 'mismatch' });
    expect(await resendAdapter.verifyWebhook({ headers, rawBody: body }, keys, new Date(NOW.getTime() + 10 * 60_000))).toEqual({ ok: false, reason: 'too_old' });
    expect(await resendAdapter.verifyWebhook({ headers: {}, rawBody: body }, keys, NOW)).toEqual({ ok: false, reason: 'malformed' });
    expect(await resendAdapter.verifyWebhook({ headers, rawBody: body }, { webhookSigningKey: `whsec_${Buffer.from('another').toString('base64')}` }, NOW)).toEqual({ ok: false, reason: 'mismatch' });
  });

  it('normalises a permanent bounce as hard, with a stable event id', () => {
    const [event] = resendAdapter.parseWebhook(fixture('resend-bounced.json'));
    expect(event).toMatchObject({ type: 'bounced', bounce: 'hard', email: 'gone@example.com', messageId: '4ef9a417-02e9-4d39-ad75-9611e0fcc33c', occurredAt: '2026-12-01T10:00:00.000Z' });
    expect(event!.reason).toContain('550 5.1.1');
    expect(resendAdapter.parseWebhook(fixture('resend-bounced.json'))[0]!.eventId).toBe(event!.eventId);
    const soft = fixture('resend-bounced.json').replace('"Permanent"', '"Transient"');
    expect(resendAdapter.parseWebhook(soft)[0]!.bounce).toBe('soft');
    const complaint = JSON.stringify({ type: 'email.complained', created_at: '2026-12-01T10:01:00Z', data: { email_id: 'x1', to: ['angry@example.com'] } });
    expect(resendAdapter.parseWebhook(complaint)[0]).toMatchObject({ type: 'complained', email: 'angry@example.com', bounce: null });
    expect(resendAdapter.parseWebhook('{"type":"email.sent","data":{"email_id":"x","to":["a@b.co"]}}')).toEqual([]);
    expect(resendAdapter.parseWebhook('not json')).toEqual([]);
  });
});
