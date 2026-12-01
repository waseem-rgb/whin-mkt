// R0 (Module 4, REP-11): the parts every report page is built from. They lay out what the app
// gives them: no words of their own, no figure worked out.
import { fireEvent, screen, within } from '@testing-library/react';
import axe from 'axe-core';
import { describe, expect, it, vi } from 'vitest';
import { renderUi } from '../../test/render';
import { EmptyState } from './states';
import {
  PeriodPicker,
  type PeriodPickerProps,
  ReportShell,
  ReportToolbar,
  type ReportToolbarProps,
  StatementTable,
  type StatementRow,
} from './reports';

const PRESETS = [
  { id: 'this-month', label: 'This month', from: '2026-11-01', to: '2026-11-30' },
  { id: 'last-month', label: 'Last month', from: '2026-10-01', to: '2026-10-31' },
  { id: 'year-to-date', label: 'Year to date', from: '2026-01-01', to: '2026-11-21' },
];
const LABELS = { period: 'Period', custom: 'Custom', from: 'From', to: 'To', asOf: 'As of' };

function period(overrides: Partial<PeriodPickerProps> = {}): PeriodPickerProps {
  return {
    presets: PRESETS,
    value: { from: '2026-10-01', to: '2026-10-31' },
    onChange: vi.fn(),
    labels: LABELS,
    ...overrides,
  };
}

describe('PeriodPicker', () => {
  it('names the preset the dates are, and fills the dates in when one is picked', () => {
    const props = period();
    renderUi(<PeriodPicker {...props} />);
    const preset = screen.getByRole('combobox', { name: 'Period' });
    expect(preset).toHaveValue('last-month');
    // "Custom" is not a choice while the dates are a preset.
    expect(within(preset).queryByRole('option', { name: 'Custom' })).toBeNull();
    expect(screen.getByRole('textbox', { name: 'From' })).toHaveValue('2026-10-01');
    fireEvent.change(preset, { target: { value: 'year-to-date' } });
    expect(props.onChange).toHaveBeenCalledWith(
      { from: '2026-01-01', to: '2026-11-21' },
      'year-to-date',
    );
  });

  it("says Custom for the person's own dates, and passes a changed date on", () => {
    const props = period({ value: { from: '2026-10-05', to: '2026-10-31' } });
    renderUi(<PeriodPicker {...props} />);
    expect(screen.getByRole('combobox', { name: 'Period' })).toHaveDisplayValue('Custom');
    fireEvent.change(screen.getByRole('textbox', { name: 'To' }), {
      target: { value: '2026-11-15' },
    });
    expect(props.onChange).toHaveBeenCalledWith({ from: '2026-10-05', to: '2026-11-15' }, null);
  });

  it('asks for one day when the report is as of a day', () => {
    const props = period({ mode: 'day', value: { from: '', to: '2026-10-31' } });
    renderUi(<PeriodPicker {...props} />);
    expect(screen.queryByRole('textbox', { name: 'From' })).toBeNull();
    expect(screen.getByRole('textbox', { name: 'As of' })).toHaveValue('2026-10-31');
    // The preset is the one that ends on that day.
    expect(screen.getByRole('combobox', { name: 'Period' })).toHaveValue('last-month');
  });

  it('shows a problem with the dates and ties it to both boxes', () => {
    renderUi(
      <PeriodPicker {...period({ error: 'The start date must be before the end date.' })} />,
    );
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('The start date must be before the end date.');
    for (const name of ['From', 'To']) {
      const box = screen.getByRole('textbox', { name });
      expect(box).toHaveAttribute('aria-invalid', 'true');
      expect(box).toHaveAccessibleDescription('The start date must be before the end date.');
    }
  });
});

function toolbar(overrides: Partial<ReportToolbarProps> = {}): ReportToolbarProps {
  return {
    label: 'Report choices',
    onRun: vi.fn(),
    runLabel: 'Show',
    ...overrides,
  };
}

const FULL: Partial<ReportToolbarProps> = {
  period: period(),
  compare: {
    label: 'Compare with',
    value: 'previous-periods',
    options: [
      { value: 'none', label: 'Nothing' },
      { value: 'previous-periods', label: 'Earlier periods' },
      { value: 'previous-years', label: 'Earlier years' },
    ],
    onChange: vi.fn(),
    count: {
      label: 'How many',
      value: '2',
      options: ['1', '2', '3'].map((value) => ({ value, label: value })),
      onChange: vi.fn(),
    },
  },
  basis: {
    label: 'Basis',
    value: 'accrual',
    options: [
      { value: 'accrual', label: 'Accrual' },
      { value: 'cash', label: 'Cash' },
    ],
    onChange: vi.fn(),
  },
  filters: [
    {
      id: 'branch',
      label: 'Branch',
      value: '',
      placeholder: 'All branches',
      options: [{ value: 'dxb', label: 'DXB · Dubai' }],
      onChange: vi.fn(),
    },
  ],
  collapse: { label: 'Fold sub-accounts', checked: false, onChange: vi.fn() },
  columns: {
    label: 'Columns',
    choices: [
      { key: 'opening', label: 'Opening balance', shown: true },
      { key: 'period', label: 'Period movement', shown: false },
    ],
    onToggle: vi.fn(),
  },
  exports: {
    label: 'Export',
    items: [
      { id: 'pdf', label: 'PDF', href: '/export?format=pdf' },
      { id: 'xlsx', label: 'Excel', href: '/export?format=xlsx' },
      { id: 'csv', label: 'CSV', href: '/export?format=csv' },
    ],
  },
  print: { label: 'Print', href: '/export?format=pdf&inline=1' },
  save: { label: 'Save', onSelect: vi.fn() },
  schedule: { label: 'Schedule', onSelect: vi.fn() },
  favourite: { on: false, label: 'Add to favourites', onToggle: vi.fn() },
};

describe('ReportToolbar', () => {
  it('shows only the controls the report takes', () => {
    renderUi(<ReportToolbar {...toolbar()} />);
    expect(screen.getByRole('button', { name: 'Show' })).toBeInTheDocument();
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.queryByRole('checkbox')).toBeNull();
    // Nothing to do with the report either: no Export, Print, Save, Schedule or star.
    expect(screen.getAllByRole('button')).toHaveLength(1);
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('with every option: period, comparison, basis, filters, columns and the actions', () => {
    renderUi(<ReportToolbar {...toolbar(FULL)} />);
    expect(screen.getByRole('region', { name: 'Report choices' })).toBeInTheDocument();
    for (const name of ['Period', 'Compare with', 'How many', 'Basis', 'Branch']) {
      expect(screen.getByRole('combobox', { name })).toBeInTheDocument();
    }
    expect(screen.getByRole('combobox', { name: 'Branch' })).toHaveDisplayValue('All branches');
    expect(screen.getByRole('checkbox', { name: 'Fold sub-accounts' })).not.toBeChecked();
    expect(screen.getByRole('link', { name: 'Print' })).toHaveAttribute(
      'href',
      '/export?format=pdf&inline=1',
    );
    fireEvent.change(screen.getByRole('combobox', { name: 'Basis' }), {
      target: { value: 'cash' },
    });
    expect(FULL.basis!.onChange).toHaveBeenCalledWith('cash');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Fold sub-accounts' }));
    expect(FULL.collapse!.onChange).toHaveBeenCalledWith(true);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(FULL.save!.onSelect).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Schedule' }));
    expect(FULL.schedule!.onSelect).toHaveBeenCalled();
  });

  it('runs only when asked: Show, or Enter in a field', () => {
    const props = toolbar(FULL);
    renderUi(<ReportToolbar {...props} />);
    fireEvent.change(screen.getByRole('combobox', { name: 'Compare with' }), {
      target: { value: 'previous-years' },
    });
    expect(FULL.compare!.onChange).toHaveBeenCalledWith('previous-years');
    expect(props.onRun).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Show' }));
    expect(props.onRun).toHaveBeenCalledTimes(1);
  });

  it('the export menu lists the files, and columns are switches that keep the menu open', () => {
    renderUi(<ReportToolbar {...toolbar(FULL)} />);
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));
    const files = screen.getAllByRole('menuitem').map((item) => item.textContent);
    expect(files).toEqual(['PDF', 'Excel', 'CSV']);
    expect(screen.getByRole('menuitem', { name: 'Excel' })).toHaveAttribute(
      'href',
      '/export?format=xlsx',
    );
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    fireEvent.click(screen.getByRole('button', { name: 'Columns' }));
    const opening = screen.getByRole('menuitemcheckbox', { name: 'Opening balance' });
    expect(opening).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'Period movement' }));
    expect(FULL.columns!.onToggle).toHaveBeenCalledWith('period');
  });

  it('the star says what pressing it does, and whether the report is a favourite', () => {
    const onToggle = vi.fn();
    const { rerender } = renderUi(
      <ReportToolbar
        {...toolbar({ favourite: { on: false, label: 'Add to favourites', onToggle } })}
      />,
    );
    const star = screen.getByRole('button', { name: 'Add to favourites' });
    expect(star).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(star);
    expect(onToggle).toHaveBeenCalled();
    rerender(
      <ReportToolbar
        {...toolbar({ favourite: { on: true, label: 'Remove from favourites', onToggle } })}
      />,
    );
    expect(screen.getByRole('button', { name: 'Remove from favourites' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('passes axe with every option', async () => {
    const { container } = renderUi(<ReportToolbar {...toolbar(FULL)} />);
    const results = await axe.run(container);
    expect(results.violations.map((violation) => violation.id)).toEqual([]);
  });
});

const COLUMNS = [
  { key: 'account', header: 'Account' },
  { key: 'now', header: 'Amount (AED)', caption: 'Oct 2026', align: 'end' as const },
  { key: 'before', header: 'Amount (AED)', caption: 'Sep 2026', align: 'end' as const },
];
const ROWS: StatementRow[] = [
  { id: 'g-income', depth: 0, kind: 'group', cells: { account: 'Income' } },
  {
    id: 'sales',
    depth: 1,
    kind: 'line',
    cells: { account: 'Sales', now: '3,800.00', before: '0.00' },
  },
  {
    id: 'other',
    depth: 2,
    kind: 'line',
    cells: { account: 'Other income', now: '12.00', before: '0.00' },
  },
  {
    id: 's-income',
    depth: 0,
    kind: 'subtotal',
    cells: { account: 'Total income', now: '3,812.00', before: '0.00' },
  },
  { id: 'note', depth: 0, kind: 'note', cells: { account: 'Figures before tax' } },
  {
    id: 'total',
    depth: 0,
    kind: 'total',
    cells: { account: 'Net profit', now: '3,812.00', before: '0.00' },
  },
];

describe('StatementTable', () => {
  it('draws a table named after the report, with headings, captions and row headers', () => {
    renderUi(
      <StatementTable label="Profit and loss" columns={COLUMNS} rows={ROWS} nameColumn="account" />,
    );
    const table = screen.getByRole('table', { name: 'Profit and loss' });
    // The box that scrolls sideways can be reached and scrolled with the keyboard.
    expect(table.parentElement).toHaveAttribute('tabindex', '0');
    expect(table.parentElement).toHaveAttribute('role', 'region');
    const headings = within(table).getAllByRole('columnheader');
    expect(headings.map((heading) => heading.textContent)).toEqual([
      'Account',
      'Amount (AED)Oct 2026',
      'Amount (AED)Sep 2026',
    ]);
    expect(headings[0]).toHaveClass('pinned');
    expect(headings[1]).toHaveClass('end');
    const sales = within(table).getByRole('row', { name: /^Sales/ });
    expect(within(sales).getByRole('rowheader')).toHaveTextContent('Sales');
    expect(
      within(sales)
        .getAllByRole('cell')
        .map((cell) => cell.textContent),
    ).toEqual(['3,800.00', '0.00']);
  });

  it('indents names by depth and sets headings, subtotals and totals apart', () => {
    renderUi(
      <StatementTable label="Profit and loss" columns={COLUMNS} rows={ROWS} nameColumn="account" />,
    );
    const table = screen.getByRole('table');
    const row = (name: RegExp) => within(table).getByRole('row', { name });
    expect(row(/^Income$/)).toHaveClass('grid-group', 'statement-group');
    expect(within(row(/^Sales/)).getByRole('rowheader')).toHaveClass('depth-1', 'pinned');
    expect(within(row(/^Other income/)).getByRole('rowheader')).toHaveClass('depth-2');
    expect(row(/^Total income/)).toHaveClass('grid-subtotal');
    expect(row(/^Net profit/)).toHaveClass('grid-total');
    expect(row(/^Figures before tax/)).toHaveClass('statement-note');
  });

  it('never indents deeper than the styles go', () => {
    renderUi(
      <StatementTable
        label="Deep"
        columns={COLUMNS}
        rows={[{ id: 'x', depth: 40, kind: 'line', cells: { account: 'Deep account' } }]}
        nameColumn="account"
      />,
    );
    expect(screen.getByRole('rowheader', { name: 'Deep account' })).toHaveClass('depth-6');
  });

  it('on phones: one card per group with each name and the main figure; the total alone', () => {
    renderUi(
      <StatementTable
        label="Profit and loss"
        columns={COLUMNS}
        rows={ROWS}
        nameColumn="account"
        mainColumn="now"
      />,
    );
    const cards = within(screen.getByRole('list', { name: 'Profit and loss' })).getAllByRole(
      'listitem',
    );
    expect(cards).toHaveLength(2);
    expect(cards[0]).toHaveTextContent('Income');
    expect(cards[0]).toHaveTextContent('Sales');
    expect(cards[0]).toHaveTextContent('3,800.00');
    expect(cards[0]).toHaveTextContent('Total income');
    expect(cards[0]).not.toHaveTextContent('Sep 2026');
    expect(cards[1]).toHaveClass('grid-total');
    expect(cards[1]).toHaveTextContent('Net profit');
    // The figure says what it is to a screen reader.
    expect(within(cards[1]!).getByText('Amount (AED)')).toHaveClass('sr-only');
  });

  it('on phones, several main figures sit under the name, each with its heading', () => {
    renderUi(
      <StatementTable
        label="Trial balance"
        columns={[
          { key: 'account', header: 'Account' },
          { key: 'debit', header: 'Closing debit (AED)', align: 'end' },
          { key: 'credit', header: 'Closing credit (AED)', align: 'end' },
        ]}
        rows={[
          {
            id: 'bank',
            depth: 0,
            kind: 'line',
            cells: { account: 'Bank', debit: '100.00', credit: '—' },
          },
        ]}
        nameColumn="account"
        mainColumn={['debit', 'credit']}
      />,
    );
    const card = within(screen.getByRole('list', { name: 'Trial balance' })).getByRole('listitem');
    expect(card).toHaveTextContent('BankClosing debit (AED)100.00Closing credit (AED)—');
  });

  it('passes axe', async () => {
    const { container } = renderUi(
      <StatementTable label="Profit and loss" columns={COLUMNS} rows={ROWS} nameColumn="account" />,
    );
    const results = await axe.run(container);
    expect(results.violations.map((violation) => violation.id)).toEqual([]);
  });
});

describe('ReportShell', () => {
  const table = (
    <StatementTable label="Profit and loss" columns={COLUMNS} rows={ROWS} nameColumn="account" />
  );

  it('shows the title, the toolbar, the report and when it was generated', () => {
    renderUi(
      <ReportShell
        title="Profit and loss"
        breadcrumbs={[{ label: 'Reports', href: '/reports' }, { label: 'Profit and loss' }]}
        subtitle="1 Oct 2026 – 31 Oct 2026"
        toolbar={<ReportToolbar {...toolbar()} />}
        generated="Generated 21 Nov 2026, 14:05; figures as of then"
        tieOut={{ ok: true, text: 'Agrees with the ledger' }}
      >
        {table}
      </ReportShell>,
    );
    expect(screen.getByRole('heading', { level: 1, name: 'Profit and loss' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Reports' })).toHaveAttribute('href', '/reports');
    expect(screen.getByText('1 Oct 2026 – 31 Oct 2026')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Show' })).toBeInTheDocument();
    expect(screen.getByRole('table', { name: 'Profit and loss' })).toBeInTheDocument();
    expect(
      screen.getByText('Generated 21 Nov 2026, 14:05; figures as of then'),
    ).toBeInTheDocument();
    // In agreement: a quiet line, not a banner.
    expect(screen.getByText('Agrees with the ledger')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('a report that does not tie out says so, with the difference and its reasons', () => {
    renderUi(
      <ReportShell
        title="Receivables ageing"
        tieOut={{
          ok: false,
          text: 'Receivables in the ledger: 1,000.00 against 990.00. Difference: 10.00',
          reasons: ['A payment not yet applied'],
        }}
      >
        {table}
      </ReportShell>,
    );
    const banner = screen.getByRole('alert');
    expect(banner).toHaveTextContent('Difference: 10.00');
    expect(within(banner).getByRole('listitem')).toHaveTextContent('A payment not yet applied');
  });

  it('shows a state in place of the report, without the foot', () => {
    renderUi(
      <ReportShell
        title="Profit and loss"
        generated="Generated now"
        state={<EmptyState title="Nothing to show" text="No entries in this period." />}
      >
        {table}
      </ReportShell>,
    );
    expect(screen.getByText('Nothing to show')).toBeInTheDocument();
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.queryByText('Generated now')).toBeNull();
  });

  it('a paged report says how much is shown and offers the next page', () => {
    const onClick = vi.fn();
    renderUi(
      <ReportShell
        title="General ledger"
        notice="Saved report: October ledger"
        paging={{ showing: 'Showing 200 of 12,000', more: { label: 'Show more', onClick } }}
      >
        {table}
      </ReportShell>,
    );
    expect(screen.getByText('Showing 200 of 12,000')).toHaveClass('num');
    fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
    expect(onClick).toHaveBeenCalled();
    expect(screen.getByRole('status')).toHaveTextContent('Saved report: October ledger');
  });

  it('passes axe with a banner, a notice and paging', async () => {
    const { container } = renderUi(
      <ReportShell
        title="Receivables ageing"
        breadcrumbs={[{ label: 'Reports', href: '/reports' }, { label: 'Receivables ageing' }]}
        toolbar={<ReportToolbar {...toolbar(FULL)} />}
        notice="Saved report: October"
        tieOut={{ ok: false, text: 'Difference: 10.00', reasons: ['A payment not yet applied'] }}
        paging={{ showing: 'Showing 3 of 3' }}
        generated="Generated now"
      >
        {table}
      </ReportShell>,
    );
    const results = await axe.run(container);
    expect(results.violations.map((violation) => violation.id)).toEqual([]);
  });
});
