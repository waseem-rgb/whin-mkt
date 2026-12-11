// @vitest-environment jsdom
// M21-07: the AI profile summary card — ask, the AI chip with sources and time, the "why" lines
// (AI vs code, service facts only), refresh, errors, in EN / AR / HI.
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import { WhinUiProviders } from '../whin-ui-providers';
import { type ProfileSummary, ProfileSummaryCard } from './profile-summary';

function renderIn(locale: Locale, children: ReactNode) {
  return render(
    <I18nProvider locale={locale} messages={MESSAGES[locale]}>
      <WhinUiProviders>{children}</WhinUiProviders>
    </I18nProvider>,
  );
}
const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const summary = (language: ProfileSummary['language'], extra: Partial<ProfileSummary> = {}): ProfileSummary => ({
  sentences: [
    { text: 'Works at Kirana Hub, based in Pune.', sources: ['who'] },
    { text: 'Recently interested in /pricing.', sources: ['interests', 'engagement'] },
    { text: 'Next step: hand to sales for a call.', sources: ['next_step'] },
  ],
  madeBy: 'ai',
  serviceOnly: false,
  language,
  at: '2026-12-11T06:00:00.000Z',
  cached: false,
  ...extra,
});

afterEach(() => vi.unstubAllGlobals());

describe('Profile summary card (M21-07)', () => {
  it('asks for a summary and shows it with its sources, time and why', async () => {
    const fetchMock = vi.fn(async () => answer(200, summary('en')));
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <ProfileSummaryCard contactId="c1" initial={null} timeZone="Asia/Kolkata" />);
    fireEvent.click(screen.getByRole('button', { name: 'Summarise' }));
    await waitFor(() => expect(screen.getByText(/Works at Kirana Hub/)).toBeTruthy());
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('/v1/contacts/c1/ai-summary'), expect.objectContaining({ method: 'POST', body: JSON.stringify({ language: 'en', refresh: false }) }));
    expect(screen.getByText('Sources: Who, Interests, Engagement, Next step')).toBeTruthy();
    expect(screen.getByText(/Made by the Audience agent on/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Why?' }));
    expect(screen.getByText(/names, emails and phone numbers masked/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Summarise again' })).toBeTruthy();
  });

  it('the code\'s summary for service facts only (Hindi); an error is shown (Arabic)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => answer(429, { error: { code: 'ai_rate_limited', message: 'تجاوزت الحد.' } })));
    const { unmount } = renderIn('hi', <ProfileSummaryCard contactId="c1" initial={summary('hi', { madeBy: 'code', serviceOnly: true })} timeZone="Asia/Kolkata" />);
    expect(screen.getByText(/को WHIN ने प्रोफ़ाइल से लिखा।/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'क्यों?' }));
    expect(screen.getByText(/प्रोफ़ाइलिंग की सहमति नहीं है/)).toBeTruthy();
    unmount();
    // A summary cached in another language is not shown: the reader asks in theirs.
    renderIn('ar', <ProfileSummaryCard contactId="c1" initial={summary('en')} timeZone="Asia/Dubai" />);
    expect(screen.queryByText(/Works at Kirana Hub/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'لخّص' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('تجاوزت الحد.'));
  });
});
