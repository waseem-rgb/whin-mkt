// @vitest-environment jsdom
// M29-03 Agents › Agent team › Research: briefs labelled as practice data; EN and AR.
import { fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ResearchBrief } from '@/lib/agent-team';
import { TeamHome } from './team-home';
import { answer, renderIn } from './test-helpers';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => '/agents/team' }));

const brief: ResearchBrief = {
  id: 'r1',
  topic: 'brass lamps',
  country: 'IN',
  practice: true,
  competitors: [{ name: 'Nova House (practice)', positioning: 'Sells brass lamps on the lowest price.', priceLevel: 'budget', channels: ['instagram'] }],
  trends: [{ term: 'handmade brass lamps', growthPercent: 64 }],
  keywords: [{ keyword: 'brass lamps', interest: 100 }],
  learnings: ['Practice data (IN): interest in "handmade brass lamps" is rising (+64% in the practice trends).'],
  runId: null,
  createdBy: 'Asha Rao',
  createdAt: '2026-12-12T10:00:00Z',
};

afterEach(() => vi.unstubAllGlobals());

describe('Agents › Agent team › Research (M29-03)', () => {
  it('lists briefs and opens one, labelled as practice data', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => answer(200, { items: [brief], canDelete: true })));
    renderIn('en', <TeamHome timeZone="Asia/Kolkata" canConfigure initialTab="research" />);
    expect((await screen.findAllByText('brass lamps')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('Practice data').length).toBeGreaterThan(0);
    fireEvent.click(screen.getAllByRole('button', { name: /Actions for/ })[0]!);
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Open' }));
    expect(await screen.findByText('Every figure below is practice data, not real market data.')).toBeTruthy();
    expect(screen.getByText('handmade brass lamps: up 64%')).toBeTruthy();
    expect(screen.getByText('Competitors (practice)')).toBeTruthy();
  });

  it('empty, in Arabic', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => answer(200, { items: [], canDelete: false })));
    renderIn('ar', <TeamHome timeZone="Asia/Dubai" canConfigure={false} initialTab="research" />);
    expect(await screen.findByText('لا توجد موجزات أبحاث بعد')).toBeTruthy();
  });
});
