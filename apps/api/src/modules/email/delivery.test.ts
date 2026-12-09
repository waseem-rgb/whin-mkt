// QA-05: a live SMTP set-up connects to the address that passed the public-address check (pinned),
// so a name that answers differently on a second lookup (DNS rebinding) cannot reach an internal host.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const lookups: string[][] = [];
vi.mock('node:dns/promises', () => ({
  lookup: vi.fn(async () => {
    // First answer public; any later lookup would point inside.
    const answer = lookups.length === 0 ? '93.184.216.34' : '127.0.0.1';
    lookups.push([answer]);
    return [{ address: answer, family: 4 }];
  }),
}));
const transports: Record<string, unknown>[] = [];
vi.mock('nodemailer', () => ({
  default: {
    createTransport: vi.fn((options: unknown) => {
      if (options && typeof options === 'object') transports.push(options as Record<string, unknown>);
      return { verify: async () => true, sendMail: async () => ({ messageId: '<m@x>' }), close: () => undefined };
    }),
  },
}));

const { DefaultEmailDelivery } = await import('./delivery.js');

describe('Live SMTP delivery (QA-05)', () => {
  beforeEach(() => {
    lookups.length = 0;
    transports.length = 0;
  });

  it('connects to the checked address, keeping the name for TLS', async () => {
    const delivery = new DefaultEmailDelivery('smtp://127.0.0.1:1025', { production: true, allowPrivateHosts: [] }, true);
    const result = await delivery.smtp({ message: {}, envelope: { from: 'a@b.example', to: [] }, recipients: 0 } as never, { settings: { host: 'smtp.rebind.example', port: 587 }, secrets: { username: 'u', password: 'p' } });
    expect(result.ok).toBe(true);
    const live = transports.at(-1)!;
    expect(live.host).toBe('93.184.216.34');
    expect((live.tls as { servername?: string } | undefined)?.servername).toBe('smtp.rebind.example');
    expect(lookups).toHaveLength(1);
  });
});
