// M04-03: the calendar grid — rows of seven days, spans across a row, items on their first day and
// again at the start of each row they continue into, day marks as text, drop on a day, entries as
// buttons. M04-02: the copyable value.
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { CalendarGrid, CopyValue } from './calendar';

const days = Array.from({ length: 14 }, (_, i) => `2026-12-${String(i + 7).padStart(2, '0')}`);
const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

describe('CalendarGrid (M04-03)', () => {
  it('places spans and items, marks days and moves by drop', () => {
    const onMove = vi.fn();
    const onOpen = vi.fn();
    render(
      <CalendarGrid
        label="December 2026"
        days={days}
        weekdays={weekdays}
        today="2026-12-08"
        dayNumber={(date) => String(Number(date.slice(8)))}
        dayLabel={(date) => `Day ${date}`}
        spans={[{ id: 'campaign:c1', label: 'Year-end sale', startsOn: '2026-12-01', endsOn: '2026-12-15', draggable: true }]}
        items={[{ id: 'a1', label: 'Long ad', prefix: '10:00', startsOn: '2026-12-10', endsOn: '2026-12-16', hue: 'amber', draggable: true }]}
        dayInfo={(date) => (date === '2026-12-11' ? { marks: [{ id: 'h', text: 'Holiday (approx.)' }], alert: 'Clash: 3 × Email' } : undefined)}
        onOpen={onOpen}
        onMove={onMove}
        dragHint="Drag or press Enter"
      />,
    );
    // The span shows in both rows (continues before the first, ends in the second).
    expect(screen.getAllByRole('button', { name: /Year-end sale/ })).toHaveLength(2);
    // The item on its first day, and again on the Monday of the next row.
    expect(screen.getAllByRole('button', { name: /Long ad/ })).toHaveLength(2);
    expect(screen.getByText('Holiday (approx.)')).toBeInTheDocument();
    expect(screen.getByText('Clash: 3 × Email')).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Day 2026-12-08' })).toHaveAttribute('aria-current', 'date');
    fireEvent.click(screen.getAllByRole('button', { name: /Long ad/ })[0]!);
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ id: 'a1' }), 'item');
    const store: Record<string, string> = {};
    const dataTransfer = { setData: (k: string, v: string) => (store[k] = v), getData: (k: string) => store[k] ?? '', effectAllowed: '' };
    fireEvent.dragStart(screen.getAllByRole('button', { name: /Year-end sale/ })[0]!, { dataTransfer });
    fireEvent.drop(screen.getByRole('group', { name: 'Day 2026-12-09' }), { dataTransfer });
    expect(onMove).toHaveBeenCalledWith(expect.objectContaining({ id: 'campaign:c1' }), 'span', '2026-12-09');
  });

  it('without onMove nothing is draggable', () => {
    render(<CalendarGrid label="x" days={days.slice(0, 7)} weekdays={weekdays} today="" dayNumber={(d) => d} dayLabel={(d) => d} items={[{ id: 'a', label: 'A', startsOn: '2026-12-07', endsOn: '2026-12-07', draggable: true }]} onOpen={() => undefined} />);
    expect(screen.getByRole('button', { name: 'A' })).toHaveAttribute('draggable', 'false');
  });
});

describe('CopyValue (M04-02)', () => {
  it('copies the value and says so', async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    render(<CopyValue label="Tracked link" value="https://a.example/?utm_source=x" copyLabel="Copy" copiedLabel="Copied" failedLabel="Could not copy" />);
    fireEvent.click(screen.getByRole('button', { name: 'Copy: Tracked link' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('https://a.example/?utm_source=x'));
    expect((await screen.findAllByText('Copied')).length).toBeGreaterThan(0);
  });
});
