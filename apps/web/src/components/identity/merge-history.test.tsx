// @vitest-environment jsdom
// M21-04 Merge history on a profile: what moved, Undo with a confirmation, the kept changes, and a
// merge that cannot be undone yet (a later merge of the same people).
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import type { MergeView } from '@/lib/identity';
import { WhinUiProviders } from '../whin-ui-providers';
import { MergeHistoryCard } from './merge-history';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => '/audience/s1' }));

function renderIn(locale: Locale, children: ReactNode) {
  return render(
    <I18nProvider locale={locale} messages={MESSAGES[locale]}>
      <WhinUiProviders>{children}</WhinUiProviders>
    </I18nProvider>,
  );
}
const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const merge = (over: Partial<MergeView>): MergeView => ({
  id: 'g1',
  role: 'survivor',
  other: { id: 'm1', name: 'Sarah K' },
  origin: 'duplicates',
  status: 'active',
  mergedAt: '2026-12-10T08:00:00.000Z',
  mergedBy: 'Priya Sharma',
  undoneAt: null,
  undoneBy: null,
  moved: { events: 4, visitors: 0, identifiers: 1, lists: 1, consentCopied: 2 },
  keptChanges: [],
  undoBlockedBy: null,
  canUndo: true,
  ...over,
});

afterEach(() => vi.unstubAllGlobals());

describe('Merge history (M21-04)', () => {
  it('undoes a merge after confirming and lists the changes that were kept', async () => {
    const fetchMock = vi.fn(async () => answer(200, { keptChanges: ['city'], consentRecorded: 1 }));
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <MergeHistoryCard contactId="s1" items={[merge({}), merge({ id: 'g0', other: { id: 'x', name: 'Old Anil' }, canUndo: false, undoBlockedBy: 'Sarah K' })]} canEdit timeZone="UTC" />);
    expect(screen.getAllByText('Moved: 4 timeline events, 1 identifiers, 1 lists; 2 consent records copied')).toHaveLength(2);
    expect(screen.getByText('Undo the later merge with Sarah K first.')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Undo merge' })).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Undo merge' }));
    expect(screen.getByText('Undo the merge with Sarah K?')).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: 'Undo merge' }).at(-1)!);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('/v1/contacts/s1/merges/g1/undo'), expect.objectContaining({ method: 'POST' })));
    expect(await screen.findByText('Changed since the merge and kept: City')).toBeTruthy();
  });

  it('shows an undone merge in Arabic, without an Undo button', () => {
    renderIn('ar', <MergeHistoryCard contactId="s1" items={[merge({ status: 'undone', undoneAt: '2026-12-11T08:00:00.000Z', undoneBy: 'Priya', keptChanges: ['city', 'tags'], canUndo: false })]} canEdit timeZone="Asia/Dubai" />);
    expect(screen.getByText('سجل الدمج')).toBeTruthy();
    expect(screen.getByText('تم التراجع')).toBeTruthy();
    expect(screen.getByText(/تغييرات محفوظة: المدينة، الوسوم|تغييرات محفوظة: المدينة, الوسوم/)).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });
});
