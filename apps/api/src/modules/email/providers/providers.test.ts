// M06-06, M06-01: every adapter's request building, webhook signature check and normalisation,
// with fixtures in each provider's documented format. No network: requests are only built.
import { createHmac, createSign, generateKeyPairSync, sign as cryptoSign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { mockRecords, smtpRecords } from '../../../../scripts/seed-email.ts';
import { checkRecords, domainVerified, FakeResolver, insideDomain, isReservedName, normaliseDomain } from '../dns.js';
import { effectiveLimits, WARMUP_LADDER, warmupPlan } from '../warmup.js';
import { brevoAdapter } from './brevo.js';
import { GENERIC_SIGNATURE_HEADER, signedGenericEvent } from './generic.js';
import { mailgunAdapter } from './mailgun.js';
import { ADAPTERS } from './registry.js';
import { SENDGRID_SIGNATURE_HEADER, SENDGRID_TIMESTAMP_HEADER, sendgridAdapter } from './sendgrid.js';
import { sesAdapter, snsStringToSign } from './ses.js';
import { signingKey, signRequest } from './sigv4.js';
import { mockAdapter, smtpAdapter } from './smtp.js';
import { type HttpRequestSpec, metadataHeaderName, type OutgoingBatch, type OutgoingEmail, type SmtpMessageSpec } from './types.js';

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const NOW = new Date('2026-12-01T10:00:30Z');

const EMAIL: OutgoingEmail = {
  from: { email: 'hello@mail.lotus-home.example', name: 'Lotus Home' },
  to: { email: 'priya@example.com', name: 'Priya' },
  subject: 'Diwali offer',
  text: 'Hello',
  html: '<p>Hello</p>',
  headers: { 'List-Unsubscribe': '<https://mkt.example/u/abc>', 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click', Bcc: 'evil@example.com', 'X-Bad\r\nInjected': 'x' },
  metadata: { whin_message_id: 'm-1' },
};
const batchOf = (count: number, personal = true): OutgoingBatch => ({
  from: EMAIL.from,
  subject: EMAIL.subject,
  text: EMAIL.text,
  html: EMAIL.html,
  recipients: Array.from({ length: count }, (_, index) => ({
    email: `person${index}@example.com`,
    ...(personal ? { headers: { 'List-Unsubscribe': `<https://mkt.example/u/${index}>` }, metadata: { whin_message_id: `m-${index}` } } : {}),
  })),
});

describe('AWS Signature Version 4 (SES)', () => {
  it('matches the AWS documentation vectors (signing key, get-vanilla)', () => {
    expect(signingKey('wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY', '20150830', 'us-east-1', 'iam').toString('hex')).toBe('c4afb1cc5771d871763a393e44b703571b55cc28424d1a5e86da6ed3c154a4b9');
    const headers = signRequest({
      method: 'GET',
      url: 'https://example.amazonaws.com/',
      headers: {},
      body: '',
      accessKeyId: 'AKIDEXAMPLE',
      secretAccessKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY',
      region: 'us-east-1',
      service: 'service',
      now: new Date('2015-08-30T12:36:00Z'),
    });
    expect(headers.authorization).toBe(
      'AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, SignedHeaders=host;x-amz-date, Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31',
    );
  });
});

describe('Amazon SES adapter', () => {
  const credentials = { settings: { region: 'ap-south-1', configurationSet: 'whin-events' }, secrets: { accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'secret-key-for-tests-WXYZ' } };

  it('builds a signed SendEmail v2 request; unsafe headers are dropped; a batch is one call per recipient', () => {
    const request = sesAdapter.buildSend(EMAIL, credentials, NOW) as HttpRequestSpec;
    expect(request).toMatchObject({ kind: 'http', method: 'POST', url: 'https://email.ap-south-1.amazonaws.com/v2/email/outbound-emails', recipients: 1 });
    expect(request.headers.authorization).toMatch(/^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\/20261201\/ap-south-1\/ses\/aws4_request, SignedHeaders=content-type;host;x-amz-date, Signature=[0-9a-f]{64}$/);
    expect(JSON.stringify(request)).not.toContain('secret-key-for-tests');
    const body = JSON.parse(request.body!);
    expect(body).toMatchObject({
      FromEmailAddress: '"Lotus Home" <hello@mail.lotus-home.example>',
      Destination: { ToAddresses: ['"Priya" <priya@example.com>'] },
      ConfigurationSetName: 'whin-events',
      EmailTags: [{ Name: 'whin_message_id', Value: 'm-1' }],
    });
    expect(body.Content.Simple.Headers).toEqual([
      { Name: 'List-Unsubscribe', Value: '<https://mkt.example/u/abc>' },
      { Name: 'List-Unsubscribe-Post', Value: 'List-Unsubscribe=One-Click' },
    ]);
    expect(sesAdapter.buildBatch(batchOf(3), credentials, NOW)).toHaveLength(3);
    expect(sesAdapter.buildTest(credentials, NOW)).toMatchObject({ method: 'GET', url: 'https://email.ap-south-1.amazonaws.com/v2/email/account', body: null });
    expect(sesAdapter.messageIdFrom(200, {}, '{"MessageId":"0100018c-x"}')).toBe('0100018c-x');
  });

  it('verifies SNS signatures (v1 SHA1, v2 SHA256), the certificate address and the topic', async () => {
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const pem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
    const signed = (name: string, algorithm: string, change?: (message: Record<string, string>) => void) => {
      const message = JSON.parse(fixture(name));
      change?.(message);
      message.Signature = createSign(algorithm).update(snsStringToSign(message)!).sign(privateKey, 'base64');
      return JSON.stringify(message);
    };
    const fetched: string[] = [];
    const keys = { snsTopicArn: 'arn:aws:sns:ap-south-1:123456789012:whin-mkt-ses-events', fetchCertificate: async (url: string) => (fetched.push(url), pem) };
    const verify = (rawBody: string, k = keys) => sesAdapter.verifyWebhook({ headers: {}, rawBody }, k, NOW);

    expect(await verify(signed('ses-bounce.json', 'RSA-SHA256'))).toEqual({ ok: true });
    expect(await verify(signed('ses-complaint.json', 'RSA-SHA1'))).toEqual({ ok: true });
    expect(fetched[0]).toBe('https://sns.ap-south-1.amazonaws.com/SimpleNotificationService-0000000000000000000000.pem');
    // Changed after signing, another topic, a certificate address that is not AWS SNS.
    const good = JSON.parse(signed('ses-bounce.json', 'RSA-SHA256'));
    expect(await verify(JSON.stringify({ ...good, Message: good.Message.replace('Permanent', 'Transient') }))).toEqual({ ok: false, reason: 'mismatch' });
    expect(await verify(JSON.stringify(good), { ...keys, snsTopicArn: 'arn:aws:sns:ap-south-1:123456789012:other' })).toEqual({ ok: false, reason: 'wrong_topic' });
    expect(await verify(signed('ses-bounce.json', 'RSA-SHA256', (m) => (m.SigningCertURL = 'https://evil.example.com/cert.pem')))).toEqual({ ok: false, reason: 'malformed' });
    expect(await verify(signed('ses-bounce.json', 'RSA-SHA256', (m) => (m.SigningCertURL = 'https://sns.ap-south-1.amazonaws.com.evil.example/x.pem')))).toEqual({ ok: false, reason: 'malformed' });
    expect(await verify('not json')).toEqual({ ok: false, reason: 'malformed' });
  });

  it('normalises bounce, complaint, delivery, open, click and transient bounce', () => {
    expect(sesAdapter.parseWebhook(fixture('ses-bounce.json'))).toEqual([
      {
        eventId: '22b80b92-fdea-4c2c-8f9d-bdfb0c7bf324:0',
        type: 'bounced',
        email: 'gone.person@example.com',
        bounce: 'hard',
        messageId: '0100018c-msg-1',
        occurredAt: '2026-12-01T10:00:00.000Z',
        url: null,
        reason: 'smtp; 550 5.1.1 user unknown',
      },
    ]);
    expect(sesAdapter.parseWebhook(fixture('ses-complaint.json'))).toMatchObject([{ type: 'complained', email: 'angry@example.com', reason: 'abuse' }]);
    const messages = JSON.parse(fixture('ses-delivery-open-click.json')) as string[];
    const wrap = (message: string, id: string) => JSON.stringify({ Type: 'Notification', MessageId: id, Message: message });
    expect(sesAdapter.parseWebhook(wrap(messages[0]!, 'd1')).map((event) => [event.eventId, event.type, event.email])).toEqual([
      ['d1:0', 'delivered', 'a@example.com'],
      ['d1:1', 'delivered', 'b@example.com'],
    ]);
    expect(sesAdapter.parseWebhook(wrap(messages[1]!, 'o1'))).toMatchObject([{ type: 'opened', email: 'a@example.com' }]);
    expect(sesAdapter.parseWebhook(wrap(messages[2]!, 'c1'))).toMatchObject([{ type: 'clicked', url: 'https://www.example.com/sale' }]);
    expect(sesAdapter.parseWebhook(wrap(messages[3]!, 'b2'))).toMatchObject([{ type: 'bounced', bounce: 'soft', email: 'full@example.com' }]);
    expect(sesAdapter.parseWebhook(JSON.stringify({ Type: 'SubscriptionConfirmation', MessageId: 'x', Message: 'hi' }))).toEqual([]);
  });

  it('DNS: three Easy DKIM CNAMEs, MAIL FROM MX + SPF, DMARC', () => {
    const records = sesAdapter.dnsRecords('mail.example.com', { region: 'ap-south-1' });
    expect(records.filter((record) => record.kind === 'dkim')).toHaveLength(3);
    expect(records.every((record) => record.kind !== 'dkim' || /^[0-9a-f]{32}\._domainkey\.mail\.example\.com$/.test(record.name))).toBe(true);
    expect(records).toContainEqual(expect.objectContaining({ kind: 'mx', name: 'bounce.mail.example.com', value: 'feedback-smtp.ap-south-1.amazonses.com', priority: 10 }));
    expect(records).toContainEqual(expect.objectContaining({ kind: 'dmarc', name: '_dmarc.mail.example.com' }));
  });
});

describe('SendGrid adapter', () => {
  const credentials = { settings: {}, secrets: { apiKey: 'SG.test-key-WXYZ' } };

  it('builds /v3/mail/send with a personalization per recipient; batches of 1000', () => {
    const request = sendgridAdapter.buildSend(EMAIL, credentials) as HttpRequestSpec;
    expect(request).toMatchObject({ method: 'POST', url: 'https://api.sendgrid.com/v3/mail/send', headers: { authorization: 'Bearer SG.test-key-WXYZ' } });
    const body = JSON.parse(request.body!);
    expect(body.personalizations).toEqual([
      {
        to: [{ email: 'priya@example.com', name: 'Priya' }],
        headers: { 'List-Unsubscribe': '<https://mkt.example/u/abc>', 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
        custom_args: { whin_message_id: 'm-1' },
      },
    ]);
    expect(body.content).toEqual([
      { type: 'text/plain', value: 'Hello' },
      { type: 'text/html', value: '<p>Hello</p>' },
    ]);
    const batch = sendgridAdapter.buildBatch(batchOf(2500), credentials) as HttpRequestSpec[];
    expect(batch.map((call) => call.recipients)).toEqual([1000, 1000, 500]);
    expect(JSON.parse(batch[2]!.body!).personalizations[0]).toMatchObject({ to: [{ email: 'person2000@example.com' }], headers: { 'List-Unsubscribe': '<https://mkt.example/u/2000>' } });
    expect(sendgridAdapter.buildTest(credentials)).toMatchObject({ method: 'GET', url: 'https://api.sendgrid.com/v3/scopes' });
    expect(sendgridAdapter.messageIdFrom(202, { 'x-message-id': 'abc' }, '')).toBe('abc');
  });

  it('verifies the Signed Event Webhook (ECDSA P-256 over timestamp + body), refuses tampering and old ones', async () => {
    const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const verificationKey = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
    const body = fixture('sendgrid-events.json');
    const timestamp = String(Math.floor(NOW.getTime() / 1000));
    const signature = cryptoSign('sha256', Buffer.from(timestamp + body), privateKey).toString('base64');
    const headers = { [SENDGRID_SIGNATURE_HEADER]: signature, [SENDGRID_TIMESTAMP_HEADER]: timestamp };
    const keys = { publicKey: verificationKey };
    expect(await sendgridAdapter.verifyWebhook({ headers, rawBody: body }, keys, NOW)).toEqual({ ok: true });
    expect(await sendgridAdapter.verifyWebhook({ headers, rawBody: body.replace('gone@', 'kept@') }, keys, NOW)).toEqual({ ok: false, reason: 'mismatch' });
    expect(await sendgridAdapter.verifyWebhook({ headers, rawBody: body }, keys, new Date(NOW.getTime() + 10 * 60_000))).toEqual({ ok: false, reason: 'too_old' });
    expect(await sendgridAdapter.verifyWebhook({ headers: {}, rawBody: body }, keys, NOW)).toEqual({ ok: false, reason: 'malformed' });
    const other = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
    expect(await sendgridAdapter.verifyWebhook({ headers, rawBody: body }, { publicKey: other }, NOW)).toEqual({ ok: false, reason: 'mismatch' });
  });

  it('normalises the Event Webhook (processed is skipped; blocked is a soft bounce)', () => {
    const events = sendgridAdapter.parseWebhook(fixture('sendgrid-events.json'));
    expect(events.map((event) => [event.eventId, event.type, event.bounce, event.email])).toEqual([
      ['sg_delivered_1', 'delivered', null, 'a@example.com'],
      ['sg_bounce_hard', 'bounced', 'hard', 'gone@example.com'],
      ['sg_bounce_soft', 'bounced', 'soft', 'blocked@example.com'],
      ['sg_open_1', 'opened', null, 'a@example.com'],
      ['sg_click_1', 'clicked', null, 'a@example.com'],
      ['sg_spam_1', 'complained', null, 'angry@example.com'],
      ['sg_unsub_1', 'unsubscribed', null, 'bye@example.com'],
    ]);
    expect(events[0]).toMatchObject({ messageId: '14c5d75ce93', occurredAt: '2025-12-01T10:00:01.000Z' });
    expect(events[4]!.url).toBe('https://www.example.com/sale');
  });
});

describe('Brevo adapter', () => {
  const credentials = { settings: {}, secrets: { apiKey: 'xkeysib-test-WXYZ' } };

  it('builds /v3/smtp/email; a batch uses messageVersions unless recipients have their own headers', () => {
    const request = brevoAdapter.buildSend(EMAIL, credentials) as HttpRequestSpec;
    expect(request).toMatchObject({ method: 'POST', url: 'https://api.brevo.com/v3/smtp/email', headers: { 'api-key': 'xkeysib-test-WXYZ' } });
    expect(JSON.parse(request.body!)).toMatchObject({
      sender: { email: 'hello@mail.lotus-home.example', name: 'Lotus Home' },
      to: [{ email: 'priya@example.com', name: 'Priya' }],
      subject: 'Diwali offer',
      htmlContent: '<p>Hello</p>',
      textContent: 'Hello',
      headers: { 'List-Unsubscribe': '<https://mkt.example/u/abc>', 'X-Whin-Message-Id': 'm-1' },
    });
    expect(JSON.parse(request.body!).headers.Bcc).toBeUndefined();
    expect(brevoAdapter.buildBatch(batchOf(3), credentials)).toHaveLength(3);
    const shared = brevoAdapter.buildBatch(batchOf(1500, false), credentials) as HttpRequestSpec[];
    expect(shared.map((call) => call.recipients)).toEqual([1000, 500]);
    expect(JSON.parse(shared[0]!.body!).messageVersions[1]).toEqual({ to: [{ email: 'person1@example.com' }] });
    expect(brevoAdapter.messageIdFrom(201, {}, '{"messageId":"<x@smtp-relay>"}')).toBe('<x@smtp-relay>');
  });

  it('checks the webhook token (Authorization: Bearer) in constant time', async () => {
    const keys = { sharedSecret: 'whsec_brevo_token_123' };
    expect(await brevoAdapter.verifyWebhook({ headers: { Authorization: 'Bearer whsec_brevo_token_123' }, rawBody: '{}' }, keys, NOW)).toEqual({ ok: true });
    expect(await brevoAdapter.verifyWebhook({ headers: { authorization: 'Bearer wrong' }, rawBody: '{}' }, keys, NOW)).toEqual({ ok: false, reason: 'mismatch' });
    expect(await brevoAdapter.verifyWebhook({ headers: {}, rawBody: '{}' }, keys, NOW)).toEqual({ ok: false, reason: 'malformed' });
  });

  it('normalises events; ids are stable for the same event and differ between events', () => {
    const events = brevoAdapter.parseWebhook(fixture('brevo-events.json'));
    expect(events.map((event) => [event.type, event.bounce, event.email])).toEqual([
      ['delivered', null, 'a@example.com'],
      ['bounced', 'hard', 'gone@example.com'],
      ['bounced', 'soft', 'full@example.com'],
      ['complained', null, 'angry@example.com'],
      ['opened', null, 'a@example.com'],
      ['clicked', null, 'a@example.com'],
      ['unsubscribed', null, 'bye@example.com'],
    ]);
    expect(new Set(events.map((event) => event.eventId)).size).toBe(7);
    expect(brevoAdapter.parseWebhook(fixture('brevo-events.json'))[0]!.eventId).toBe(events[0]!.eventId);
    // One event (not an array) is accepted too.
    expect(brevoAdapter.parseWebhook(JSON.stringify(JSON.parse(fixture('brevo-events.json'))[3]))).toHaveLength(1);
  });
});

describe('Mailgun adapter', () => {
  const credentials = { settings: { mailgunDomain: 'mail.lotus-home.example', apiRegion: 'eu' as const }, secrets: { apiKey: 'key-test-WXYZ', webhookSigningKey: 'signing-key-123' } };

  it('builds a form post to /v3/<domain>/messages; a batch uses recipient-variables', () => {
    const request = mailgunAdapter.buildSend(EMAIL, credentials) as HttpRequestSpec;
    expect(request).toMatchObject({ method: 'POST', url: 'https://api.eu.mailgun.net/v3/mail.lotus-home.example/messages' });
    expect(request.headers.authorization).toBe(`Basic ${Buffer.from('api:key-test-WXYZ').toString('base64')}`);
    const form = new URLSearchParams(request.body!);
    expect(form.get('from')).toBe('"Lotus Home" <hello@mail.lotus-home.example>');
    expect(form.get('to')).toBe('"Priya" <priya@example.com>');
    expect(form.get('h:List-Unsubscribe')).toBe('<https://mkt.example/u/abc>');
    expect(form.get('v:whin_message_id')).toBe('m-1');
    expect(form.get('h:Bcc')).toBeNull();
    const [batch] = mailgunAdapter.buildBatch(batchOf(3), credentials) as HttpRequestSpec[];
    const batchForm = new URLSearchParams(batch!.body!);
    expect(batchForm.getAll('to')).toEqual(['person0@example.com', 'person1@example.com', 'person2@example.com']);
    expect(batchForm.get('h:List-Unsubscribe')).toBe('%recipient.h0%');
    expect(JSON.parse(batchForm.get('recipient-variables')!)['person1@example.com']).toEqual({ h0: '<https://mkt.example/u/1>', v0: 'm-1' });
    expect((mailgunAdapter.buildBatch(batchOf(1001), credentials) as HttpRequestSpec[]).map((call) => call.recipients)).toEqual([1000, 1]);
    expect(mailgunAdapter.buildTest(credentials)).toMatchObject({ url: 'https://api.eu.mailgun.net/v3/domains/mail.lotus-home.example' });
  });

  it('verifies the webhook signature (HMAC of timestamp + token), refuses tampering and old ones', async () => {
    const signedBody = (name: string, key = 'signing-key-123') => {
      const body = JSON.parse(fixture(name));
      body.signature.signature = createHmac('sha256', key).update(body.signature.timestamp + body.signature.token).digest('hex');
      return JSON.stringify(body);
    };
    const keys = { webhookSigningKey: 'signing-key-123' };
    const at = new Date(1764583200 * 1000 + 30_000);
    expect(await mailgunAdapter.verifyWebhook({ headers: {}, rawBody: signedBody('mailgun-failed.json') }, keys, at)).toEqual({ ok: true });
    expect(await mailgunAdapter.verifyWebhook({ headers: {}, rawBody: signedBody('mailgun-failed.json', 'other') }, keys, at)).toEqual({ ok: false, reason: 'mismatch' });
    expect(await mailgunAdapter.verifyWebhook({ headers: {}, rawBody: signedBody('mailgun-failed.json') }, keys, new Date(at.getTime() + 3600_000))).toEqual({ ok: false, reason: 'too_old' });
    expect(await mailgunAdapter.verifyWebhook({ headers: {}, rawBody: fixture('mailgun-failed.json') }, keys, at)).toEqual({ ok: false, reason: 'malformed' });
  });

  it('normalises failed (permanent = hard) and complained', () => {
    expect(mailgunAdapter.parseWebhook(fixture('mailgun-failed.json'))).toEqual([
      {
        eventId: 'G9Bn5sl1TC6nu79C8C0bwg',
        type: 'bounced',
        email: 'gone@example.com',
        bounce: 'hard',
        messageId: '20261201100000.1.ABCDEF@mail.lotus-home.example',
        occurredAt: '2025-12-01T10:00:00.112Z',
        url: null,
        reason: 'suppress-bounce',
      },
    ]);
    expect(mailgunAdapter.parseWebhook(fixture('mailgun-complained.json'))).toMatchObject([{ type: 'complained', email: 'angry@example.com' }]);
  });
});

describe('SMTP and mock adapters, generic events', () => {
  it('build nodemailer messages (one per recipient); metadata becomes X-Whin- headers', () => {
    const message = smtpAdapter.buildSend(EMAIL, { settings: { host: 'smtp.example.com', port: 587 }, secrets: { password: 'pw-WXYZ' } }) as SmtpMessageSpec;
    expect(message.envelope).toEqual({ from: 'hello@mail.lotus-home.example', to: ['priya@example.com'] });
    expect(message.message.headers).toEqual({
      'List-Unsubscribe': '<https://mkt.example/u/abc>',
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
      'X-Whin-Message-Id': 'm-1',
    });
    // One X-Whin- prefix, never X-Whin-Whin_… (system test CAN-WAIT 9).
    expect(metadataHeaderName('whin_send_id')).toBe('X-Whin-Send-Id');
    expect(metadataHeaderName('campaign')).toBe('X-Whin-Campaign');
    expect(metadataHeaderName('bad key')).toBeNull();
    expect(metadataHeaderName('whin_')).toBeNull();
    expect(mockAdapter.buildBatch(batchOf(4), { settings: {}, secrets: {} })).toHaveLength(4);
    expect(smtpAdapter.supportsDedicatedIp).toBe(false);
    expect(mockAdapter.supportsDedicatedIp).toBe(true);
  });

  it('generic signed events: verified, tampered, too old; normalised', async () => {
    const request = signedGenericEvent('whsec_test', { id: 'sim_1', type: 'bounced', bounce: 'soft', email: 'Full@Example.com', reason: 'mailbox full' }, NOW);
    expect(await mockAdapter.verifyWebhook(request, { sharedSecret: 'whsec_test' }, NOW)).toEqual({ ok: true });
    expect(await mockAdapter.verifyWebhook(request, { sharedSecret: 'whsec_other' }, NOW)).toEqual({ ok: false, reason: 'mismatch' });
    expect(await mockAdapter.verifyWebhook({ ...request, rawBody: request.rawBody.replace('soft', 'hard') }, { sharedSecret: 'whsec_test' }, NOW)).toEqual({ ok: false, reason: 'mismatch' });
    expect(await mockAdapter.verifyWebhook(request, { sharedSecret: 'whsec_test' }, new Date(NOW.getTime() + 600_000))).toEqual({ ok: false, reason: 'too_old' });
    expect(request.headers[GENERIC_SIGNATURE_HEADER]).toMatch(/^t=\d+,v1=[0-9a-f]{64}$/);
    expect(mockAdapter.parseWebhook(request.rawBody)).toEqual([
      { eventId: 'sim_1', type: 'bounced', email: 'full@example.com', bounce: 'soft', messageId: null, occurredAt: NOW.toISOString(), url: null, reason: 'mailbox full' },
    ]);
    expect(mockAdapter.parseWebhook('{"id":"x","type":"exploded","data":{"email":"a@example.com"}}')).toEqual([]);
  });

  it('every adapter offers SPF or a return path, DKIM and DMARC, all inside the domain', () => {
    for (const adapter of Object.values(ADAPTERS)) {
      const records = adapter.dnsRecords('mail.example.com', { region: 'us-east-1' });
      expect(records.some((record) => record.kind === 'dkim' && record.type === adapter.dkimType), adapter.kind).toBe(true);
      expect(records.some((record) => record.kind === 'dmarc'), adapter.kind).toBe(true);
      expect(records.some((record) => record.kind === 'spf' || record.kind === 'return_path'), adapter.kind).toBe(true);
      expect(records.every((record) => insideDomain(record.name, 'mail.example.com')), adapter.kind).toBe(true);
    }
  });

  it('the seeded sample records are the adapters’ own', () => {
    const strip = (records: object[]) => JSON.parse(JSON.stringify(records));
    expect(strip(mockRecords('mail.lotus-home.example'))).toEqual(strip(mockAdapter.dnsRecords('mail.lotus-home.example', {})));
    expect(strip(smtpRecords('mail.desert-bloom.example'))).toEqual(strip(smtpAdapter.dnsRecords('mail.desert-bloom.example', { dkimSelector: 'db1' })));
  });
});

describe('DNS checks (fake resolver)', () => {
  const domain = 'mail.shop.com';
  const specs = mockAdapter.dnsRecords(domain, {});

  it('all published: verified; partial: missing and mismatch per record; not verified', async () => {
    const all = new FakeResolver(specs.map((spec) => ({ type: spec.type, name: spec.name, value: spec.value })));
    all.records.push({ type: 'TXT', name: domain, value: 'google-site-verification=abc' });
    const checked = await checkRecords(domain, specs, all);
    expect(checked.map((record) => record.status)).toEqual(['verified', 'verified', 'verified', 'verified']);
    expect(domainVerified(checked)).toBe(true);
    // SPF published without our include, DKIM pointing elsewhere, no return path, DMARC there.
    const partial = new FakeResolver([
      { type: 'TXT', name: domain, value: 'v=spf1 include:_spf.google.com ~all' },
      { type: 'CNAME', name: `whin1._domainkey.${domain}`, value: 'somewhere.else.example' },
      { type: 'TXT', name: `_dmarc.${domain}`, value: 'v=DMARC1; p=quarantine' },
    ]);
    const result = await checkRecords(domain, specs, partial);
    expect(result.map((record) => [record.kind, record.status])).toEqual([
      ['spf', 'mismatch'],
      ['dkim', 'mismatch'],
      ['return_path', 'missing'],
      ['dmarc', 'verified'],
    ]);
    expect(result[0]!.found).toEqual(['v=spf1 include:_spf.google.com ~all']);
    expect(domainVerified(result)).toBe(false);
    // Nothing at all.
    expect((await checkRecords(domain, specs, new FakeResolver())).every((record) => record.status === 'missing')).toBe(true);
  });

  it('optional records do not block; lookups outside the domain are refused', async () => {
    const mg = mailgunAdapter.dnsRecords(domain, {});
    const resolver = new FakeResolver(mg.filter((spec) => spec.required).map((spec) => ({ type: spec.type, name: spec.name, value: spec.value })));
    const checked = await checkRecords(domain, mg, resolver);
    expect(checked.filter((record) => !record.required).every((record) => record.status === 'missing')).toBe(true);
    expect(domainVerified(checked)).toBe(true);
    await expect(checkRecords(domain, [{ ...specs[0]!, name: 'other.com' }], resolver)).rejects.toThrow(/outside/);
    expect(insideDomain('evil-mail.shop.com', domain)).toBe(false);
    expect(insideDomain('_dmarc.MAIL.shop.com.', domain)).toBe(true);
  });

  it('domain names: normalised, odd input refused; reserved names', () => {
    expect(normaliseDomain(' Mail.Shop.COM. ')).toBe('mail.shop.com');
    for (const bad of ['https://shop.com', 'a@shop.com', 'shop', '-x.com', 'sh op.com', '', 42]) expect(normaliseDomain(bad)).toBeNull();
    expect(isReservedName('mail.lotus-home.example')).toBe(true);
    expect(isReservedName('mail.shop.com')).toBe(false);
  });
});

describe('warm-up plan', () => {
  it('ladder from day 1; finished after day 14; ceiling feeds the daily limit', () => {
    const start = new Date('2026-12-01T08:00:00Z');
    expect(warmupPlan({ enabled: true, startedOn: start }, new Date('2026-12-01T20:00:00Z'))).toMatchObject({ active: true, day: 1, suggestedToday: 50 });
    expect(warmupPlan({ enabled: true, startedOn: start }, new Date('2026-12-06T01:00:00Z'))).toMatchObject({ day: 6, suggestedToday: 1500 });
    expect(warmupPlan({ enabled: true, startedOn: start }, new Date('2026-12-20T01:00:00Z'))).toMatchObject({ day: 20, suggestedToday: null, finished: true });
    expect(warmupPlan({ enabled: false, startedOn: start }, start)).toMatchObject({ active: false, suggestedToday: null });
    expect(warmupPlan({ enabled: true, startedOn: null }, start)).toMatchObject({ day: null, suggestedToday: 50 });
    expect(warmupPlan({ enabled: true, startedOn: start }, start).steps).toHaveLength(WARMUP_LADDER.length);
    const plan = warmupPlan({ enabled: true, startedOn: start }, new Date('2026-12-06T01:00:00Z'));
    expect(effectiveLimits({ perSecond: 10, perDay: 10_000 }, plan)).toEqual({ perSecond: 10, perDay: 1500, warmupCeiling: 1500 });
    expect(effectiveLimits({ perSecond: 10, perDay: 1000 }, plan)).toEqual({ perSecond: 10, perDay: 1000, warmupCeiling: 1500 });
    expect(effectiveLimits({ perSecond: 10, perDay: 1000 }, null)).toEqual({ perSecond: 10, perDay: 1000, warmupCeiling: null });
  });
});
