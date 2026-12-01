// @vitest-environment jsdom
// M01-06: the segment builder (rule rows, AND / OR groups, live count with "left out", save),
// the lists and segments pages and the contact profile card, in EN / AR / HI.
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import type { Segment } from '@/lib/segments';
import { WhinUiProviders } from '../whin-ui-providers';
import { ContactMemberships } from './list-detail';
import { type BuilderContext, SegmentBuilder } from './segment-builder';
import { SegmentsList } from './segments-list';

const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, refresh: vi.fn() }), usePathname: () => '/audience/segments' }));

function renderIn(locale: Locale, children: ReactNode) {
  return render(
    <I18nProvider locale={locale} messages={MESSAGES[locale]}>
      <WhinUiProviders>{children}</WhinUiProviders>
    </I18nProvider>,
  );
}
const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const preview = { matched: 1552, count: 1240, excluded: 312, marketableFor: ['whatsapp'], includeNonConsented: false, sample: [{ id: 'c1', displayName: 'Fatima Al Mansoori', email: 'f@example.ae', city: 'Dubai' }], tookMs: 40 };
const context: BuilderContext = { fields: [], brands: [{ id: 'b1', name: 'Desert Bloom' }], owners: [], references: [{ id: 'l1', kind: 'list', name: 'VIP guests' }] };
const segment: Segment = {
  id: 's1',
  kind: 'segment',
  name: 'Dubai repeat buyers',
  description: null,
  brandId: null,
  rules: { version: 1, root: { op: 'and', rules: [{ type: 'field', field: 'city', operator: 'equals', value: 'Dubai' }] } },
  marketableFor: ['whatsapp'],
  includeNonConsented: false,
  status: 'active',
  memberCount: 1240,
  excludedCount: 312,
  refreshedAt: null,
  sample: true,
  createdAt: '2026-11-01T10:00:00.000Z',
  updatedAt: '2026-11-20T10:00:00.000Z',
};
const builder = (overrides: Partial<Parameters<typeof SegmentBuilder>[0]> = {}) => (
  <SegmentBuilder segment={segment} context={context} canEdit canIncludeNonConsented={false} canViewContacts brandRequired={false} grouping="international" {...overrides} />
);

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/v1/segments/preview')) return answer(200, preview);
    if (init?.method === 'PATCH' || init?.method === 'POST') return answer(200, { ...segment, ...JSON.parse(String(init.body ?? '{}')) });
    return answer(404, {});
  });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  push.mockReset();
});

const lastPreviewBody = () => JSON.parse(String(fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/preview')).at(-1)![1].body));

describe('Segment builder (M01-06)', () => {
  it('shows the live count, the "left out" line and a sample', async () => {
    renderIn('en', builder());
    expect(await screen.findByText('1,240')).toBeTruthy();
    expect(screen.getByText('312 contacts left out: no consent for WhatsApp')).toBeTruthy();
    expect(screen.getByText('Fatima Al Mansoori')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'View contacts' }).getAttribute('href')).toBe('/audience?segment=s1');
  });

  it('adds and removes conditions and groups, switches AND / OR, and previews the new rules', async () => {
    renderIn('en', builder());
    await screen.findByText('1,240');
    fireEvent.click(screen.getAllByRole('button', { name: 'Add condition' })[0]!);
    expect(screen.getAllByRole('group', { name: 'Condition' })).toHaveLength(2);
    fireEvent.click(screen.getAllByRole('button', { name: 'Add group' })[0]!);
    expect(screen.getAllByRole('group', { name: 'Condition' })).toHaveLength(3);
    fireEvent.click(screen.getAllByRole('button', { name: 'Or' })[0]!);
    // The new row: pick "Activity", then "did not … in the last 90 days".
    const rows = screen.getAllByRole('group', { name: 'Condition' });
    fireEvent.change(within(rows[1]!).getByLabelText('What to check'), { target: { value: 'event' } });
    fireEvent.change(within(screen.getAllByRole('group', { name: 'Condition' })[1]!).getByLabelText('Did or did not'), { target: { value: 'not' } });
    fireEvent.change(within(screen.getAllByRole('group', { name: 'Condition' })[1]!).getByLabelText('In the last (days)'), { target: { value: '90' } });
    await waitFor(() => {
      const body = lastPreviewBody();
      expect(body.rules.root.op).toBe('or');
      expect(body.rules.root.rules[1]).toEqual({ type: 'event', event: 'purchase', did: false, lastDays: 90 });
      // A new group takes the other word: inside an AND it starts as OR.
      expect(body.rules.root.rules[2].op).toBe('or');
      expect(body.rules.root.rules[2].rules[0].type).toBe('field');
    });
    fireEvent.click(screen.getByRole('button', { name: 'Remove group' }));
    expect(screen.getAllByRole('group', { name: 'Condition' })).toHaveLength(2);
    fireEvent.click(screen.getAllByRole('button', { name: 'Remove condition' })[1]!);
    expect(screen.getAllByRole('group', { name: 'Condition' })).toHaveLength(1);
  });

  it('saves the rules and consent purposes; the include-everyone switch only for those allowed', async () => {
    renderIn('en', builder());
    await screen.findByText('1,240');
    expect(screen.queryByLabelText('Include people without consent (service messages only)')).toBeNull();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Email' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      const call = fetchMock.mock.calls.find(([, init]) => init?.method === 'PATCH');
      expect(call![0]).toBe('/api/v1/segments/s1');
      expect(JSON.parse(String(call![1].body))).toMatchObject({ name: 'Dubai repeat buyers', marketableFor: ['whatsapp', 'email'], includeNonConsented: false });
    });
  });

  it('warns when the consent filter is switched off (Owner)', async () => {
    renderIn('en', builder({ canIncludeNonConsented: true }));
    await screen.findByText('1,240');
    fireEvent.click(screen.getByLabelText('Include people without consent (service messages only)'));
    expect(screen.getByRole('alert').textContent).toContain('recorded in the audit log');
    await waitFor(() => expect(lastPreviewBody().includeNonConsented).toBe(true));
  });

  it('read-only for those who cannot edit', async () => {
    renderIn('en', builder({ canEdit: false }));
    await screen.findByText('1,240');
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add condition' })).toBeNull();
  });

  it.each([
    ['ar', 'تم استبعاد', 'يساوي', 'و'],
    ['hi', 'संपर्क छोड़े गए', 'है', 'और'],
  ] as const)('speaks %s: operators, AND / OR and the left-out line', async (locale, leftOut, operator, and) => {
    renderIn(locale, builder());
    await screen.findByText(/1,240|١٬٢٤٠/);
    expect(document.body.textContent).toContain(leftOut === 'تم استبعاد' ? 'استُبعدت' : leftOut);
    expect(screen.getAllByRole('option', { name: operator }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole('button', { name: and }).length).toBeGreaterThan(0);
  });
});

describe('Lists and segments pages (M01-06)', () => {
  it('lists segments with members and left-out counts, and the tabs', () => {
    renderIn('en', <SegmentsList kind="segment" items={[segment]} status="active" brands={context.brands} brandRequired={false} canEdit showContactsTab timeZone="Asia/Dubai" grouping="international" />);
    expect(screen.getByRole('tab', { name: 'Segments' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getAllByText('Dubai repeat buyers').length).toBeGreaterThan(0);
    expect(screen.getAllByText('312').length).toBeGreaterThan(0);
    expect(screen.getByRole('link', { name: 'New segment' }).getAttribute('href')).toBe('/audience/segments/new');
  });

  it('creates a list from the dialog', async () => {
    renderIn('ar', <SegmentsList kind="list" items={[]} status="active" brands={context.brands} brandRequired={false} canEdit showContactsTab timeZone="Asia/Dubai" grouping="international" />);
    fireEvent.click(screen.getByRole('button', { name: 'قائمة جديدة' }));
    fireEvent.change(screen.getByLabelText(/الاسم/), { target: { value: 'ضيوف كبار' } });
    fireEvent.click(screen.getByRole('button', { name: 'إنشاء' }));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/audience/lists/s1'));
    expect(JSON.parse(String(fetchMock.mock.calls.at(-1)![1].body))).toEqual({ name: 'ضيوف كبار', brandId: null });
  });

  it('the contact profile shows lists and segments and adds to a list', async () => {
    renderIn('hi', <ContactMemberships contactId="c1" items={[{ id: 's1', kind: 'segment', name: 'Dubai repeat buyers' }]} lists={[{ ...segment, id: 'l1', kind: 'list', name: 'VIP guests' }]} canEdit />);
    expect(screen.getByText(/सेगमेंट · Dubai repeat buyers/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('सूची में जोड़ें'), { target: { value: 'l1' } });
    fireEvent.click(screen.getByRole('button', { name: 'सूची में जोड़ें' }));
    await waitFor(() => expect(fetchMock.mock.calls.at(-1)![0]).toBe('/api/v1/lists/l1/members'));
  });
});
