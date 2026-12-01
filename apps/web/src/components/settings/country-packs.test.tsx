// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ae from '../../../../api/src/modules/country-packs/packs/ae.json';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import { WhinUiProviders } from '../whin-ui-providers';
import { CountryPacks, type Pack } from './country-packs';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => '/settings/country-packs' }));

const pack = ae as unknown as Pack;
function renderIn(locale: Locale, children: ReactNode) {
  return render(
    <I18nProvider locale={locale} messages={MESSAGES[locale]}>
      <WhinUiProviders>{children}</WhinUiProviders>
    </I18nProvider>,
  );
}

describe('Settings → Country packs (R3 #7)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('shows the pack read only: window, sender rules, laws and holidays from the pack', () => {
    renderIn('en', <CountryPacks packs={[pack]} canCheck initialCode="AE" />);
    expect(screen.getByText('Promotional: \u206609:00–18:00\u2069 (Asia/Dubai)')).toBeInTheDocument();
    expect(screen.getByText(/start with AD- and are at most 11 characters/)).toBeInTheDocument();
    expect(screen.getByText(/Cabinet Resolution No. 56 of 2024/)).toBeInTheDocument();
    expect(screen.getByText('UAE National Day')).toBeInTheDocument();
    expect(screen.getByText('2 Dec 2026')).toBeInTheDocument();
  });

  it('Check a message: sends the described message to the engine and shows Blocked with its reasons (Arabic)', async () => {
    const answer = { outcome: 'block', reasons: [{ rule: 'ae.sms.ad-prefix', outcome: 'block', code: 'sender_id_prefix', message: 'يجب أن يبدأ اسم المرسل بـ "AD-".' }] };
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(answer), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    renderIn('ar', <CountryPacks packs={[pack]} canCheck initialCode="AE" />);
    const t = MESSAGES.ar;
    fireEvent.change(screen.getByLabelText(t['countryPacks.check.date']), { target: { value: '2026-12-01' } });
    fireEvent.change(screen.getByLabelText(t['countryPacks.check.time'].replace('{zone}', 'Asia/Dubai')), { target: { value: '22:30' } });
    fireEvent.change(screen.getByLabelText(t['countryPacks.check.senderId']), { target: { value: 'SALE' } });
    fireEvent.change(screen.getByLabelText(t['countryPacks.check.text']), { target: { value: 'Winter sale. To stop, send B to 7726' } });
    fireEvent.click(screen.getByRole('button', { name: t['countryPacks.check.submit'] }));
    expect(await screen.findByText(t['countryPacks.check.block'])).toBeInTheDocument();
    expect(screen.getByText(/AD-/, { selector: 'li' })).toBeInTheDocument();
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/v1/country-packs/check');
    expect(JSON.parse(init.body as string).send).toMatchObject({
      channel: 'sms',
      category: 'promotional',
      scheduledAt: '2026-12-01T22:30:00+04:00',
      recipient: { country: 'AE', consents: [{ purpose: 'marketing', status: 'given' }], dndRegistered: false },
      sender: { smsSenderId: 'SALE' },
      company: { country: 'AE', jurisdiction: 'mainland' },
    });
  });

  it('without country-packs:check the form is not offered', () => {
    renderIn('en', <CountryPacks packs={[pack]} canCheck={false} initialCode="AE" />);
    expect(screen.queryByRole('button', { name: 'Check' })).toBeNull();
    expect(screen.getByText(MESSAGES.en['countryPacks.check.readOnly'])).toBeInTheDocument();
  });
});
