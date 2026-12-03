// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import type { PushSettings } from '@/lib/push';
import { WhinUiProviders } from '../whin-ui-providers';
import { PushSettingsPanel } from './push-settings';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => '/settings/channels' }));

function renderIn(locale: Locale, children: ReactNode) {
  return render(
    <I18nProvider locale={locale} messages={MESSAGES[locale]}>
      <WhinUiProviders>{children}</WhinUiProviders>
    </I18nProvider>,
  );
}
const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const settings = (change: Partial<PushSettings> = {}): PushSettings => ({
  brand: { id: 'b1', name: 'Lotus Home' },
  configured: false,
  siteKey: null,
  mode: 'mock',
  liveAllowed: false,
  web: { publicKey: null, subject: null, createdAt: null },
  fcm: { projectId: null, keyEnding: null },
  apns: { keyId: null, teamId: null, bundleId: null, keyEnding: null },
  prompt: {},
  subscribers: { active: 0, unsubscribed: 0 },
  subscribeUrl: null,
  ...change,
});

describe('Settings › Channels › Push (M07-07)', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('makes the VAPID keys; shows the public key, the sign-up link and only the last 4 of saved keys', async () => {
    const made = settings({ configured: true, siteKey: 'pk_lotushome_sample_0001', web: { publicKey: 'BPublicKeyOnly', subject: 'mailto:push@lotus-home.example', createdAt: '2026-12-01T08:00:00.000Z' }, fcm: { projectId: 'lotus-home-app', keyEnding: 'x9Z1' }, subscribeUrl: 'http://localhost:3220/push-subscribe/pk_lotushome_sample_0001' });
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (String(url).endsWith('/vapid') && init?.method === 'POST') return answer(200, made);
      throw new Error(`unexpected ${url}`);
    });
    renderIn('en', <PushSettingsPanel items={[settings()]} canManage timeZone="Asia/Kolkata" />);
    expect(screen.getByText('Not set up')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Contact for push services'), { target: { value: 'mailto:push@lotus-home.example' } });
    fireEvent.click(screen.getByRole('button', { name: 'Make keys' }));
    await waitFor(() => expect(screen.getByText('BPublicKeyOnly')).toBeTruthy());
    expect(screen.getByText('Ready')).toBeTruthy();
    expect(screen.getAllByText('Saved, ends with x9Z1').length).toBeGreaterThan(0);
    expect(screen.getByText('http://localhost:3220/push-subscribe/pk_lotushome_sample_0001')).toBeTruthy();
    expect(JSON.parse(String(fetchMock.mock.calls[0]![1]!.body))).toEqual({ subject: 'mailto:push@lotus-home.example' });
  });

  it('read-only without integrations:manage (Hindi)', () => {
    renderIn('hi', <PushSettingsPanel items={[settings({ configured: true, web: { publicKey: 'BKey', subject: 'mailto:a@b.example', createdAt: null } })]} canManage={false} timeZone="Asia/Kolkata" />);
    expect(screen.getByText('तैयार')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'नई कुंजियाँ बनाएँ' })).toBeNull();
  });
});
