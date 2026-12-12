// @vitest-environment jsdom
// M29-05 Agents › Agent team › Data hygiene: counts only, the Duplicates review link, the stale-consent age; EN and AR.
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HygieneOverview } from '@/lib/agent-team';
import { draftLink } from '@/lib/agent-team';
import { TeamHome } from './team-home';
import { answer, renderIn } from './test-helpers';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => '/agents/team' }));

const overview: HygieneOverview = {
  counts: { duplicates: 3, emailTypos: 2, badEmails: 1, badPhones: 4, staleConsents: 5, names: 1 },
  staleConsentMonths: 24,
  limits: { min: 6, max: 60 },
  canConfigure: true,
  canApply: true,
};

afterEach(() => vi.unstubAllGlobals());

describe('Agents › Agent team › Data hygiene (M29-05)', () => {
  it('shows the counts, links the Duplicates review and saves the stale-consent age', async () => {
    const fetch = vi.fn(async (_url: string, init?: RequestInit) => answer(200, init?.method === 'PUT' ? { ...overview, staleConsentMonths: 36 } : overview));
    vi.stubGlobal('fetch', fetch);
    renderIn('en', <TeamHome timeZone="Asia/Kolkata" canConfigure initialTab="hygiene" />);
    expect(await screen.findByText('possible duplicate pairs (same email or phone)')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open the Duplicates review' }).getAttribute('href')).toBe('/audience/duplicates');
    expect(screen.getByText(/The agent never merges duplicates/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Stale-consent age (months)'), { target: { value: '36' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(fetch.mock.calls.some(([url, init]) => String(url).includes('/v1/agents/hygiene/settings') && init?.method === 'PUT' && String(init.body).includes('36'))).toBe(true));
    expect(await screen.findByText('Stale-consent age saved')).toBeTruthy();
  });

  it('nothing to fix, in Arabic, without settings rights', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => answer(200, { ...overview, canConfigure: false, counts: { duplicates: 0, emailTypos: 0, badEmails: 0, badPhones: 0, staleConsents: 0, names: 0 } })));
    renderIn('ar', <TeamHome timeZone="Asia/Dubai" canConfigure={false} initialTab="hygiene" />);
    expect(await screen.findByText('لا توجد نتائج الآن')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'حفظ' })).toBeNull();
  });

  it('a hygiene proposal that ran opens its review', () => {
    const step = { tool: 'hygiene.reviewDuplicates', outcome: 'executed', output: { review: '/audience/duplicates', pairs: 2 }, undoneAt: null } as unknown as Parameters<typeof draftLink>[0];
    expect(draftLink(step)).toBe('/audience/duplicates');
    expect(draftLink({ ...step, outcome: 'approval_requested' })).toBeNull();
  });
});
