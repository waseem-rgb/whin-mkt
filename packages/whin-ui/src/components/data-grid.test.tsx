import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fireEvent, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { renderUi } from '../../test/render';
import { DataGrid, toCsv, type GridColumn, type GridSort } from './data-grid';
import { StatusChip } from './chips';

type Invoice = { number: string; customer: string; amount: number; status: string; due: string };

const ROWS: Invoice[] = [
  { number: 'INV-00012', customer: 'Bravo Foods', amount: 900, status: 'Paid', due: '2026-11-10' },
  {
    number: 'INV-00010',
    customer: 'Al Noor Trading',
    amount: 12500,
    status: 'Overdue',
    due: '2026-10-01',
  },
  { number: 'INV-00011', customer: 'Cedar Labs', amount: 40, status: 'Draft', due: '2026-12-01' },
];

const COLUMNS: GridColumn<Invoice>[] = [
  {
    id: 'number',
    header: 'Number',
    value: (row) => row.number,
    sortable: true,
    pinned: true,
    mobile: 'title',
  },
  {
    id: 'customer',
    header: 'Customer',
    value: (row) => row.customer,
    sortable: true,
    mobile: 'subtitle',
  },
  {
    id: 'amount',
    header: 'Amount (AED)',
    value: (row) => row.amount,
    sortable: true,
    align: 'end',
    mobile: true,
  },
  {
    id: 'status',
    header: 'Status',
    value: (row) => row.status,
    render: (row) => <StatusChip tone="info">{row.status}</StatusChip>,
    mobile: true,
  },
  { id: 'due', header: 'Due', value: (row) => row.due, hidden: true },
];

function numbers() {
  const table = screen.getByRole('table', { name: 'Invoices' });
  return within(table)
    .getAllByRole('row')
    .slice(1)
    .map((row) => row.querySelector('td')!.textContent);
}

describe('DataGrid', () => {
  it('shows the visible columns, with amounts end-aligned and the first column pinned', () => {
    renderUi(
      <DataGrid label="Invoices" columns={COLUMNS} rows={ROWS} rowKey={(row) => row.number} />,
    );
    const headers = screen.getAllByRole('columnheader').map((header) => header.textContent);
    expect(headers).toEqual(['Number', 'Customer', 'Amount (AED)', 'Status']);
    expect(screen.getByRole('columnheader', { name: 'Amount (AED)' })).toHaveClass('end');
    expect(screen.getByRole('columnheader', { name: 'Number' })).toHaveClass('pinned');
    expect(screen.getByRole('table')).toHaveClass('grid');
  });

  it('sorts by itself, with aria-sort on the sorted column', () => {
    renderUi(
      <DataGrid label="Invoices" columns={COLUMNS} rows={ROWS} rowKey={(row) => row.number} />,
    );
    const amount = screen.getByRole('columnheader', { name: 'Amount (AED)' });
    expect(amount).not.toHaveAttribute('aria-sort');
    fireEvent.click(within(amount).getByRole('button'));
    expect(amount).toHaveAttribute('aria-sort', 'ascending');
    expect(numbers()).toEqual(['INV-00011', 'INV-00012', 'INV-00010']);
    fireEvent.click(within(amount).getByRole('button'));
    expect(amount).toHaveAttribute('aria-sort', 'descending');
    expect(numbers()).toEqual(['INV-00010', 'INV-00012', 'INV-00011']);
  });

  it('leaves sorting to the server when told so', () => {
    const onSortChange = vi.fn();
    renderUi(
      <DataGrid
        label="Invoices"
        columns={COLUMNS}
        rows={ROWS}
        rowKey={(row) => row.number}
        sort={{ column: 'customer', direction: 'ascending' }}
        onSortChange={onSortChange}
      />,
    );
    expect(screen.getByRole('columnheader', { name: 'Customer' })).toHaveAttribute(
      'aria-sort',
      'ascending',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Customer' }));
    expect(onSortChange).toHaveBeenCalledWith({
      column: 'customer',
      direction: 'descending',
    } satisfies GridSort);
    expect(numbers()).toEqual(['INV-00012', 'INV-00010', 'INV-00011']);
  });

  it('opens a row with the mouse, Enter or Space, and moves between rows with the arrows', () => {
    const onRowOpen = vi.fn();
    renderUi(
      <DataGrid
        label="Invoices"
        columns={COLUMNS}
        rows={ROWS}
        rowKey={(row) => row.number}
        onRowOpen={onRowOpen}
        activeKey="INV-00010"
      />,
    );
    const rows = within(screen.getByRole('table')).getAllByRole('row').slice(1);
    expect(rows[0]).toHaveClass('selectable');
    expect(rows[1]).toHaveClass('selected');
    fireEvent.click(rows[0]!.querySelector('td')!);
    expect(onRowOpen).toHaveBeenLastCalledWith(ROWS[0]);
    rows[0]!.focus();
    fireEvent.keyDown(rows[0]!, { key: 'ArrowDown' });
    expect(rows[1]).toHaveFocus();
    fireEvent.keyDown(rows[1]!, { key: 'Enter' });
    expect(onRowOpen).toHaveBeenLastCalledWith(ROWS[1]);
    fireEvent.keyDown(rows[1]!, { key: ' ' });
    expect(onRowOpen).toHaveBeenCalledTimes(3);
  });

  it('has a "more" menu per row, named after the row', () => {
    const onVoid = vi.fn();
    renderUi(
      <DataGrid
        label="Invoices"
        columns={COLUMNS}
        rows={ROWS}
        rowKey={(row) => row.number}
        rowActions={(row) => [
          { id: 'void', label: `Void ${row.number}`, danger: true, onSelect: onVoid },
        ]}
      />,
    );
    const table = screen.getByRole('table');
    fireEvent.click(within(table).getByRole('button', { name: 'Actions for INV-00010' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Void INV-00010' }));
    expect(onVoid).toHaveBeenCalledOnce();
  });

  it('a row with no actions has no "more" menu (system test R5: only rows that can be undone)', () => {
    renderUi(
      <DataGrid
        label="Invoices"
        columns={COLUMNS}
        rows={ROWS}
        rowKey={(row) => row.number}
        rowActions={(row) =>
          row.number === ROWS[0]!.number
            ? [{ id: 'void', label: `Void ${row.number}`, onSelect: vi.fn() }]
            : []
        }
      />,
    );
    const table = screen.getByRole('table');
    expect(within(table).getAllByRole('button', { name: /^Actions for/ })).toHaveLength(1);
    expect(
      within(table).getByRole('button', { name: `Actions for ${ROWS[0]!.number}` }),
    ).toBeInTheDocument();
  });

  it('ticks rows and all rows for bulk actions', () => {
    function Example() {
      const [selection, setSelection] = useState<string[]>([]);
      return (
        <DataGrid
          label="Invoices"
          columns={COLUMNS}
          rows={ROWS}
          rowKey={(row) => row.number}
          selection={selection}
          onSelectionChange={setSelection}
          bulkActions={<button type="button">Send reminders</button>}
        />
      );
    }
    renderUi(<Example />);
    const table = screen.getByRole('table');
    fireEvent.click(within(table).getByRole('checkbox', { name: 'Select INV-00011' }));
    expect(screen.getByRole('group', { name: '1 selected' })).toHaveTextContent('Send reminders');
    const all = within(table).getByRole<HTMLInputElement>('checkbox', { name: 'Select all' });
    expect(all.indeterminate).toBe(true);
    fireEvent.click(all);
    expect(screen.getByText('3 selected')).toBeInTheDocument();
    fireEvent.click(all);
    expect(screen.queryByText(/selected/)).toBeNull();
  });

  it('has the toolbar: search, filters, saved views, density, Export CSV and Columns', () => {
    const onSearch = vi.fn();
    const { container } = renderUi(
      <DataGrid
        label="Invoices"
        columns={COLUMNS}
        rows={ROWS}
        rowKey={(row) => row.number}
        search={{ value: '', onChange: onSearch, placeholder: 'Search invoices' }}
        filters={<select aria-label="Status" />}
        savedViews={<select aria-label="View" />}
        density="comfortable"
        exportCsv
        columnChooser
      />,
    );
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search invoices' }), {
      target: { value: 'Noor' },
    });
    expect(onSearch).toHaveBeenCalledWith('Noor');
    expect(screen.getByRole('combobox', { name: 'Status' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'View' })).toBeInTheDocument();
    const end = container.querySelector('.grid-toolbar-end')!;
    expect(
      within(end as HTMLElement).getByRole('button', { name: 'Compact rows' }),
    ).toBeInTheDocument();
    expect(
      within(end as HTMLElement).getByRole('button', { name: 'Export CSV' }),
    ).toBeInTheDocument();
    fireEvent.click(within(end as HTMLElement).getByRole('button', { name: 'Columns' }));
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'Due' }));
    expect(screen.getByRole('columnheader', { name: 'Due' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'Customer' }));
    expect(screen.queryByRole('columnheader', { name: 'Customer' })).toBeNull();
  });

  it('switches to compact rows by itself without a density setting', () => {
    const { container } = renderUi(
      <DataGrid
        label="Invoices"
        columns={COLUMNS}
        rows={ROWS}
        rowKey={(row) => row.number}
        onDensityChange={undefined}
        density={undefined}
        exportCsv={() => {}}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Compact rows' })).toBeNull();
    expect(container.querySelector('.data-grid')).not.toHaveClass('density-compact');
  });

  it('reports the density change to the app', () => {
    const onDensityChange = vi.fn();
    renderUi(
      <DataGrid
        label="Invoices"
        columns={COLUMNS}
        rows={ROWS}
        rowKey={(row) => row.number}
        density="compact"
        onDensityChange={onDensityChange}
      />,
    );
    const toggle = screen.getByRole('button', { name: 'Compact rows' });
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(toggle);
    expect(onDensityChange).toHaveBeenCalledWith('comfortable');
  });

  it('pages on the server: "Showing x of y" and "Show n more"', () => {
    const onShowMore = vi.fn();
    renderUi(
      <DataGrid
        label="Invoices"
        columns={COLUMNS}
        rows={ROWS}
        rowKey={(row) => row.number}
        total={64}
        pageSize={10}
        onShowMore={onShowMore}
      />,
    );
    expect(screen.getByText('Showing 3 of 64')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show 10 more' }));
    expect(onShowMore).toHaveBeenCalledOnce();
  });

  it('shows the loading, empty and no-results states', () => {
    const { rerender } = renderUi(
      <DataGrid
        label="Invoices"
        columns={COLUMNS}
        rows={[]}
        rowKey={(row) => row.number}
        loading
        empty={<p>No invoices yet</p>}
      />,
    );
    expect(screen.getByRole('status')).toHaveAttribute('aria-busy', 'true');
    rerender(
      <DataGrid
        label="Invoices"
        columns={COLUMNS}
        rows={[]}
        rowKey={(row) => row.number}
        empty={<p>No invoices yet</p>}
      />,
    );
    expect(screen.getByText('No invoices yet')).toBeInTheDocument();
    rerender(
      <DataGrid
        label="Invoices"
        columns={COLUMNS}
        rows={[]}
        rowKey={(row) => row.number}
        search={{ value: 'Zed', onChange: () => {}, placeholder: 'Search' }}
        empty={<p>No invoices yet</p>}
        noResults={<p>No invoice matches “Zed”</p>}
      />,
    );
    expect(screen.getByText('No invoice matches “Zed”')).toBeInTheDocument();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('has a card list for phones: title, subtitle and up to three key fields', () => {
    const onRowOpen = vi.fn();
    renderUi(
      <DataGrid
        label="Invoices"
        columns={COLUMNS}
        rows={ROWS}
        rowKey={(row) => row.number}
        onRowOpen={onRowOpen}
      />,
    );
    const cards = screen.getByRole('list', { name: 'Invoices' });
    const first = within(cards).getAllByRole('listitem')[0]!;
    expect(first).toHaveTextContent('INV-00012');
    expect(first).toHaveTextContent('Bravo Foods');
    expect(within(first).getByText('Amount (AED)').tagName).toBe('DT');
    expect(first.querySelector('.icon-dir')).not.toBeNull();
    fireEvent.click(within(first).getByRole('button', { name: 'INV-00012' }));
    expect(onRowOpen).toHaveBeenCalledWith(ROWS[0]);
  });
});

describe('CSV export', () => {
  it('writes the header and rows, quoting where needed and never starting a formula', () => {
    const columns: GridColumn<{ name: string; amount: string }>[] = [
      { id: 'name', header: 'Name', value: (row) => row.name },
      { id: 'amount', header: 'Amount', value: (row) => row.amount },
      { id: 'chip', header: 'Chip', render: () => null },
    ];
    const csv = toCsv(columns, [
      { name: 'Al Noor, "Dubai"', amount: '-250.00' },
      { name: '=HYPERLINK("x")', amount: '12,500.00' },
    ]);
    expect(csv).toBe(
      'Name,Amount\r\n"Al Noor, ""Dubai""",-250.00\r\n"\'=HYPERLINK(""x"")","12,500.00"\r\n',
    );
  });
});

describe('data grid: columns and foot kept by the caller (Phase 2 additions)', () => {
  it('uses the caller’s column menu, and adds the caller’s controls to the foot', () => {
    const toggle = vi.fn();
    renderUi(
      <DataGrid
        label="Invoices"
        columns={COLUMNS.slice(0, 2)}
        rows={ROWS}
        rowKey={(row) => row.number}
        columnMenu={[{ id: 'amount', label: 'Amount (AED)', checked: false, onSelect: toggle }]}
        total={3}
        footer={<button type="button">Rows per page</button>}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Columns' }));
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'Amount (AED)' }));
    expect(toggle).toHaveBeenCalled();
    expect(screen.getByText('Showing 3 of 3')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Rows per page' })).toBeInTheDocument();
  });

  it('a phone card’s title is the plain value, so a link in the cell never sits in its button', () => {
    renderUi(
      <DataGrid
        label="Invoices"
        columns={[
          { ...COLUMNS[0]!, render: (row) => <a href={`/i/${row.number}`}>{row.number}</a> },
        ]}
        rows={ROWS.slice(0, 1)}
        rowKey={(row) => row.number}
        onRowOpen={() => {}}
      />,
    );
    const card = within(screen.getByRole('list', { name: 'Invoices' })).getByRole('button', {
      name: 'INV-00012',
    });
    expect(card.querySelector('a')).toBeNull();
  });

  it('groups rows under captions, with a subtotal per group and totals in the foot', () => {
    const balances: GridColumn<Invoice>[] = [
      { id: 'number', header: 'Account', value: (row) => row.number, pinned: true },
      { id: 'customer', header: 'Name', value: (row) => row.customer },
      {
        id: 'amount',
        header: 'Debit (AED)',
        value: (row) => row.amount,
        align: 'end',
        mobile: true,
      },
    ];
    renderUi(
      <DataGrid
        label="Trial balance"
        columns={balances}
        rows={[]}
        groups={[
          {
            id: 'asset',
            label: 'Assets',
            rows: ROWS.slice(0, 2),
            subtotal: { label: 'Total assets', cells: { amount: '13,400.00' } },
          },
          { id: 'income', label: 'Income', rows: ROWS.slice(2) },
        ]}
        totals={{ label: 'Total', cells: { amount: '13,440.00' } }}
        rowKey={(row) => row.number}
      />,
    );
    const table = screen.getByRole('table', { name: 'Trial balance' });
    const groups = table.querySelectorAll('tbody');
    expect(groups).toHaveLength(2);
    expect(within(groups[0]!).getByRole('rowheader', { name: 'Assets' })).toHaveAttribute(
      'colspan',
      '3',
    );
    const subtotal = within(groups[0]!).getByRole('rowheader', { name: 'Total assets' });
    // The label spans the columns without a cell; the amount sits under its column.
    expect(subtotal).toHaveAttribute('colspan', '2');
    expect(subtotal.closest('tr')).toHaveClass('grid-subtotal');
    expect(subtotal.closest('tr')).toHaveTextContent('Total assets13,400.00');
    expect(
      within(groups[1]!)
        .getAllByRole('row')
        .map((row) => row.textContent),
    ).toEqual(['Income', 'INV-00011Cedar Labs40']);
    const foot = table.querySelector('tfoot tr')!;
    expect(foot).toHaveClass('grid-total');
    expect(foot).toHaveTextContent('Total13,440.00');
    // Phones: a caption per group, its cards, then subtotal and totals cards.
    const cards = screen.getByRole('list', { name: 'Trial balance' });
    const assets = within(cards).getByRole('list', { name: 'Assets' });
    expect(within(assets).getAllByRole('listitem')).toHaveLength(3);
    expect(within(assets).getAllByRole('listitem')[2]).toHaveTextContent(
      'Total assetsDebit (AED)13,400.00',
    );
    expect(cards.lastElementChild).toHaveTextContent('TotalDebit (AED)13,440.00');
  });

  it('sorts within each group', () => {
    renderUi(
      <DataGrid
        label="Invoices"
        columns={COLUMNS}
        rows={[]}
        groups={[
          { id: 'a', label: 'First', rows: ROWS.slice(0, 2) },
          { id: 'b', label: 'Second', rows: ROWS.slice(2) },
        ]}
        rowKey={(row) => row.number}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /^Number/ }));
    const groups = screen.getByRole('table', { name: 'Invoices' }).querySelectorAll('tbody');
    expect(within(groups[0]!).getAllByRole('row')[1]).toHaveTextContent('INV-00010');
    expect(within(groups[1]!).getAllByRole('row')[1]).toHaveTextContent('INV-00011');
  });

  it('tints rows that need attention', () => {
    renderUi(
      <DataGrid
        label="Invoices"
        columns={COLUMNS}
        rows={ROWS}
        rowKey={(row) => row.number}
        rowTone={(row) => (row.status === 'Overdue' ? 'error' : undefined)}
      />,
    );
    const row = within(screen.getByRole('table', { name: 'Invoices' }))
      .getByText('INV-00010')
      .closest('tr');
    expect(row).toHaveClass('tone-error');
    expect(
      within(screen.getByRole('list', { name: 'Invoices' }))
        .getByText('INV-00010')
        .closest('li'),
    ).toHaveClass('tone-error');
  });

  it('a grid of inputs draws each input once: one table whose rows stack as labelled cards on phones', () => {
    renderUi(
      <DataGrid
        label="Opening balances"
        editable
        columns={[
          COLUMNS[0]!,
          {
            id: 'amount',
            header: 'Debit (AED)',
            align: 'end',
            mobile: true,
            render: (row) => <input aria-label={`Debit for ${row.number}`} defaultValue="" />,
          },
        ]}
        rows={ROWS}
        rowKey={(row) => row.number}
      />,
    );
    expect(screen.getAllByRole('textbox', { name: 'Debit for INV-00012' })).toHaveLength(1);
    expect(screen.queryByRole('list', { name: 'Opening balances' })).toBeNull();
    const cell = screen.getByRole('textbox', { name: 'Debit for INV-00012' }).closest('td');
    expect(cell).toHaveAttribute('data-label', 'Debit (AED)');
    expect(cell!.closest('.data-grid')).toHaveClass('grid-editable');
  });
});

describe('DataGrid less-used filters behind "…" (handbook §8)', () => {
  it('keeps them out of the toolbar until "More filters" opens, and counts the ones in use', () => {
    renderUi(
      <DataGrid
        label="Invoices"
        columns={COLUMNS}
        rows={ROWS}
        rowKey={(row) => row.number}
        moreFiltersActive={2}
        moreFilters={<input aria-label="Tag" />}
      />,
    );
    expect(screen.queryByLabelText('Tag')).toBeNull();
    const button = screen.getByRole('button', { name: 'More filters 2' });
    expect(button).toHaveAttribute('aria-haspopup', 'dialog');
    // Its own filter icon and words, never a bare "…" like the saved views' menu beside it.
    expect(button.querySelector('.badge')).toHaveTextContent('2');
    // The name starts with the words shown (WCAG 2.5.3, label in name).
    expect(button).not.toHaveAttribute('aria-label');
    expect(button.querySelector('svg')).toHaveClass('lucide-list-filter');
    fireEvent.click(button);
    const panel = screen.getByRole('dialog', { name: 'More filters' });
    expect(within(panel).getByLabelText('Tag')).toHaveFocus();
    fireEvent.keyDown(panel, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(button).toHaveFocus();
  });
});

describe('DataGrid toolbar on tablets and phones (handbook §8: one toolbar row)', () => {
  it('folds extra filters and saved views into "More filters", and the end tools into one "…"', () => {
    const exportCsv = vi.fn();
    const { container } = renderUi(
      <DataGrid
        label="Invoices"
        columns={COLUMNS}
        rows={ROWS}
        rowKey={(row) => row.number}
        search={{ value: '', onChange: () => {}, placeholder: 'Search' }}
        filters={
          <>
            <select aria-label="Status" className="field inline" />
            <select aria-label="Branch" className="field inline" />
          </>
        }
        savedViews={<select aria-label="View" />}
        onDensityChange={() => {}}
        exportCsv={exportCsv}
        columnChooser
      />,
    );
    // The toolbar keeps the filters (CSS hides all but the first below 1200 px)…
    expect(container.querySelector('.grid-toolbar > .grid-filters')).not.toBeNull();
    expect(container.querySelector('.grid-toolbar > .grid-views')).not.toBeNull();
    // …and "More filters" holds them all, with the saved views, for narrow screens.
    const more = container.querySelector('.grid-more-filters')!;
    expect(more).toHaveClass('grid-narrow-only');
    fireEvent.click(within(more as HTMLElement).getByRole('button', { name: 'More filters' }));
    const panel = screen.getByRole('dialog', { name: 'More filters' });
    expect(within(panel).getByLabelText('Branch')).toBeInTheDocument();
    expect(within(panel).getByLabelText('View')).toBeInTheDocument();
    fireEvent.keyDown(panel, { key: 'Escape' });
    // The "…" has density, Export CSV and the columns.
    fireEvent.click(screen.getByRole('button', { name: 'List options' }));
    const menu = screen.getByRole('menu');
    expect(
      within(menu).getByRole('menuitemcheckbox', { name: 'Compact rows' }),
    ).toBeInTheDocument();
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Export CSV' }));
    expect(exportCsv).toHaveBeenCalled();
  });
});

describe('DataGrid on tablets (round 2, M2 system test R4 can-wait 10)', () => {
  type Bill = { id: string; number: string; reference: string; total: string };
  const rows: Bill[] = [
    { id: 'b1', number: 'BILL-DXB-0002', reference: 'PO-77', total: '1,050.00' },
  ];

  it('marks the columns a tablet leaves out, on the heading and on every cell', () => {
    renderUi(
      <DataGrid
        label="Bills"
        rows={rows}
        rowKey={(row) => row.id}
        columns={[
          { id: 'number', header: 'Number', value: (row) => row.number, pinned: true },
          {
            id: 'reference',
            header: 'Reference',
            value: (row) => row.reference,
            desktopOnly: true,
          },
          { id: 'total', header: 'Total', value: (row) => row.total, align: 'end' },
        ]}
      />,
    );
    expect(screen.getByRole('columnheader', { name: 'Reference' })).toHaveClass('desktop-only');
    expect(screen.getByRole('cell', { name: 'PO-77' })).toHaveClass('desktop-only');
    expect(screen.getByRole('columnheader', { name: 'Total' })).not.toHaveClass('desktop-only');
    expect(screen.getByRole('columnheader', { name: 'Number' })).not.toHaveClass('desktop-only');
  });

  it('a group caption does not span the columns a tablet leaves out, so it cannot widen the table', () => {
    renderUi(
      <DataGrid
        label="Bills"
        rows={rows}
        rowKey={(row) => row.id}
        groups={[{ id: 'g', label: 'Open bills', rows }]}
        rowActions={() => []}
        columns={[
          { id: 'number', header: 'Number', value: (row) => row.number, pinned: true },
          {
            id: 'reference',
            header: 'Reference',
            value: (row) => row.reference,
            desktopOnly: true,
          },
          { id: 'total', header: 'Total', value: (row) => row.total, align: 'end' },
        ]}
      />,
    );
    const caption = screen.getByRole('rowheader', { name: 'Open bills' });
    expect(caption).toHaveAttribute('colspan', '3');
    expect(caption.nextElementSibling).toHaveClass('desktop-only');
    expect(caption.nextElementSibling).toHaveAttribute('colspan', '1');
  });

  it('the stylesheet hides them between 600 and 1199 px, and keeps identifiers on one line', () => {
    const css = readFileSync(join(import.meta.dirname, '../styles/components.css'), 'utf8');
    expect(css).toMatch(
      /@media \(min-width: 600px\) and \(max-width: 1199px\) \{\s*table\.grid \.desktop-only \{\s*display: none;/,
    );
    expect(css).toMatch(/table\.grid td \.ltr \{\s*white-space: nowrap;/);
  });
});
