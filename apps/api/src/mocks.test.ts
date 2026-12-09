import { describe, expect, it } from 'vitest';
import { mailboxUrl, mocksAllowed } from './mocks.js';

describe('mocksAllowed: the practice services (pilot mode)', () => {
  it('on outside production, off in real production, on in production with pilot mode', () => {
    expect(mocksAllowed({ nodeEnv: 'development', pilotMode: false })).toBe(true);
    expect(mocksAllowed({ nodeEnv: 'test', pilotMode: false })).toBe(true);
    expect(mocksAllowed({ nodeEnv: 'production', pilotMode: false })).toBe(false);
    expect(mocksAllowed({ nodeEnv: 'production', pilotMode: true })).toBe(true);
  });

  it('the test mailbox link: the hosted one when set, none in real production', () => {
    expect(mailboxUrl({ nodeEnv: 'production', pilotMode: true, mailboxUrl: 'https://mailbox.example.com' })).toBe('https://mailbox.example.com');
    expect(mailboxUrl({ nodeEnv: 'production', pilotMode: false, mailboxUrl: 'https://mailbox.example.com' })).toBeNull();
    expect(mailboxUrl({ nodeEnv: 'development', pilotMode: false, mailboxUrl: null })).toMatch(/^http:\/\/localhost:\d+$/);
  });
});
