// Identity emails through Resend's HTTP API (hosted test site). fetch is a stub: the real API is
// never called.
import { describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../../config.js';
import { IDENTITY_MAILER, IdentityMailError, MAILER, RESEND_ENDPOINT, ResendMailer } from './mailer.js';

const KEY = 're_test_key_that_must_never_be_logged';
const FROM = 'WHIN-MKT <noreply@mkt.whinerp.com>';
const message = { to: 'tester+manager@gmail.example', subject: 'Your WHIN-MKT sign-in code: 123456', text: 'Code 123456', html: '<p>Code 123456</p>' };

describe('identity emails through Resend', () => {
  it('POSTs {from, to, subject, html, text} with the Bearer key and a time-out', async () => {
    const fetchStub = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ id: 'email-1' }), { status: 200 }));
    await new ResendMailer(KEY, FROM, fetchStub, () => {}).send(message);
    expect(fetchStub).toHaveBeenCalledTimes(1);
    const [url, init] = fetchStub.mock.calls[0]!;
    expect(url).toBe(RESEND_ENDPOINT);
    expect(init?.method).toBe('POST');
    expect((init?.headers as Record<string, string>).Authorization).toBe(`Bearer ${KEY}`);
    expect((init?.headers as Record<string, string>)['Content-Type']).toBe('application/json');
    expect(JSON.parse(String(init?.body))).toEqual({ from: FROM, to: [message.to], subject: message.subject, html: message.html, text: message.text });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it('an error answer is logged clearly, without the key, and fails the send', async () => {
    const lines: string[] = [];
    const fetchStub = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ name: 'validation_error', message: 'The from domain is not verified.' }), { status: 422 }));
    const mailer = new ResendMailer(KEY, FROM, fetchStub, (line) => lines.push(line));
    await expect(mailer.send(message)).rejects.toBeInstanceOf(IdentityMailError);
    expect(lines.join('\n')).toMatch(/HTTP 422 validation_error: The from domain is not verified/);
    expect(lines.join('\n')).not.toContain(KEY);
    expect(lines.join('\n')).not.toContain('tester+manager');
  });

  it('a network failure or time-out is logged without the key', async () => {
    const lines: string[] = [];
    const timeout = Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });
    const mailer = new ResendMailer(KEY, FROM, vi.fn<typeof fetch>(async () => { throw timeout; }), (line) => lines.push(line), 50);
    await expect(mailer.send(message)).rejects.toThrow(/timed out after 50 ms/);
    expect(lines.join('\n')).not.toContain(KEY);
  });

  it('only identity emails use it: the module picks Resend for IDENTITY_MAILER and keeps MAILER on SMTP', async () => {
    const { Test } = await import('@nestjs/testing');
    const { AppModule } = await import('../../app.module.js');
    const { APP_CONFIG } = await import('../../config.module.js');
    const config = { ...loadConfig(), identityEmail: { provider: 'resend' as const, apiKey: KEY, from: FROM } };
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(APP_CONFIG).useValue(config).compile();
    try {
      expect(moduleRef.get(IDENTITY_MAILER, { strict: false })).toBeInstanceOf(ResendMailer);
      expect(moduleRef.get(MAILER, { strict: false })).not.toBeInstanceOf(ResendMailer);
    } finally {
      await moduleRef.close();
    }
  });
});
