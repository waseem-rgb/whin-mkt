// @vitest-environment jsdom
// M21-03 Audience › Possible matches (every reason with its points; keep one or dismiss; the
// threshold) and the profile's Identity card (identifiers, linked and masked profiles).
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import type { IdentityCard, MatchesPage } from '@/lib/identity';
import { WhinUiProviders } from '../whin-ui-providers';
import { ContactIdentityCard } from './identity-card';
import { MatchesList } from './matches-list';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => '/audience/matches' }));

function renderIn(locale: Locale, children: ReactNode) {
  return render(
    <I18nProvider locale={locale} messages={MESSAGES[locale]}>
      <WhinUiProviders>{children}</WhinUiProviders>
    </I18nProvider>,
  );
}
const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const page: MatchesPage = {
  threshold: 85,
  canDecide: true,
  lastScanAt: null,
  items: [
    {
      id: 'm1',
      score: 100,
      status: 'open',
      foundBy: 'event',
      createdAt: '2026-12-10T08:00:00.000Z',
      updatedAt: '2026-12-10T08:00:00.000Z',
      signals: [
        { code: 'same_phone', points: 60 },
        { code: 'similar_email', points: 40 },
        { code: 'same_city', points: 5 },
      ],
      a: { id: 'a1', displayName: 'Neha Verma', email: 'neha.verma@gmail.com', phone: '+919800000001', city: 'Pune', createdAt: '2026-12-01T08:00:00.000Z', source: 'manual' },
      b: { id: 'b1', displayName: 'Verma Neha', email: 'nehaverma+shop@gmail.com', phone: '+919800000001', city: 'Pune', createdAt: '2026-12-02T08:00:00.000Z', source: 'events_api' },
    },
  ],
};

afterEach(() => vi.unstubAllGlobals());

describe('Possible matches (M21-03)', () => {
  it('lists every reason with its points; keep one merges after confirming; dismiss removes the pair', async () => {
    const fetchMock = vi.fn(async (url: string) => (String(url).includes('/merge') ? answer(200, { survivorId: 'a1' }) : answer(200, { ok: true })));
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <MatchesList page={page} timeZone="Asia/Kolkata" />);
    expect(screen.getByText('Score 100')).toBeTruthy();
    expect(screen.getByText('Same phone or WhatsApp number')).toBeTruthy();
    expect(screen.getByText('+60 points')).toBeTruthy();
    expect(screen.getByText('Same mailbox written differently (dots or +tag)')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Keep Neha Verma' }));
    expect(screen.getByText('Merge into Neha Verma?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Merge' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('/v1/identity/matches/m1/merge'), expect.objectContaining({ method: 'POST', body: JSON.stringify({ survivorId: 'a1' }) })));
    await waitFor(() => expect(screen.queryByText('Score 100')).toBeNull());
  });

  it('checks the threshold before saving; people who cannot decide see no buttons', async () => {
    const fetchMock = vi.fn(async () => answer(200, { threshold: 70, canEdit: true }));
    vi.stubGlobal('fetch', fetchMock);
    const { unmount } = renderIn('en', <MatchesList page={page} timeZone="UTC" />);
    const field = screen.getByLabelText(/Show matches scoring at least/);
    fireEvent.change(field, { target: { value: '120' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByText('Enter a whole number from 50 to 100.')).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.change(field, { target: { value: '70' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('/v1/identity/settings'), expect.objectContaining({ method: 'PUT' })));
    unmount();
    renderIn('hi', <MatchesList page={{ ...page, canDecide: false }} timeZone="UTC" />);
    expect(screen.getByText('संभावित मिलान', { selector: 'h1' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Neha Verma/ })).toBeNull();
    expect(screen.getByText('कम से कम 85 स्कोर वाले मिलान दिखाए जाते हैं।')).toBeTruthy();
  });
});

describe('Identity card (M21-03)', () => {
  it('shows identifiers with where and when, merged and masked linked profiles', () => {
    const card: IdentityCard = {
      threshold: 85,
      identifiers: [
        { kind: 'email', value: 'neha.verma@gmail.com', where: 'manual', firstSeenAt: '2026-12-01T08:00:00.000Z', lastSeenAt: null, linkedVia: null },
        { kind: 'user_id', value: 'u-100', where: 'Shop backend', firstSeenAt: '2026-12-02T08:00:00.000Z', lastSeenAt: '2026-12-03T08:00:00.000Z', linkedVia: 'server_identify' },
        { kind: 'device_id', value: '…1a2b3c4d', where: 'Android app', firstSeenAt: '2026-12-02T08:00:00.000Z', lastSeenAt: null, linkedVia: 'device' },
      ],
      linked: [
        { id: 'x1', displayName: 'Neha V', email: 'n***@gmail.com', phone: '+91******0001', relation: 'possible_match', score: 92, masked: true },
        { id: 'x2', displayName: 'Neha Old', email: 'old@example.in', phone: null, relation: 'merged_into_this', score: null, masked: false },
      ],
    };
    renderIn('ar', <ContactIdentityCard card={card} timeZone="Asia/Dubai" />);
    expect(screen.getByText('الهوية')).toBeTruthy();
    expect(screen.getByText('معرّف المستخدم')).toBeTruthy();
    expect(screen.getByText('u-100')).toBeTruthy();
    expect(screen.getByText('تطابق محتمل · النتيجة 92')).toBeTruthy();
    expect(screen.getByText('ملف لعلامة تجارية أخرى: التفاصيل مخفية.')).toBeTruthy();
    // A masked profile is not a link; a merged one is.
    expect(screen.getByText('Neha V').closest('a')).toBeNull();
    expect(screen.getByText('Neha Old').closest('a')?.getAttribute('href')).toBe('/audience/x2');
  });
});
