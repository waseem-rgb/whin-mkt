'use client';

import { useMemo, useState, type KeyboardEvent, type ReactNode } from 'react';
import { cx, fillIn } from '../cx';
import { Icon } from '../icons';
import { useUiLabels } from '../labels';
import { ActionsMenu, type MenuItem } from './actions-menu';
import { Button, IconButton } from './buttons';
import { Popover } from './shell';
import { Skeleton } from './states';

export type GridColumn<Row> = {
  id: string;
  header: string;
  /** The plain value: shown when there is no `render`, and used to sort and for CSV export. */
  value?: (row: Row) => string | number | null | undefined;
  render?: (row: Row) => ReactNode;
  sortable?: boolean;
  /** "end" for amounts and numbers. */
  align?: 'start' | 'end';
  /** Stays in view while the grid scrolls sideways (tablets). */
  pinned?: boolean;
  /** On phones: the card's title, its subtitle, or one of its (up to three) key fields. */
  mobile?: 'title' | 'subtitle' | boolean;
  /** Starts hidden; the column chooser can show it. */
  hidden?: boolean;
  /**
   * Round 2 (M2 system test R4 can-wait 10): left out on tablets (600 to 1199 px), where a wide
   * list squeezed its numbers over three lines and pushed the amounts off the screen. Phones show
   * the card's own fields (`mobile`); desktops show every column.
   */
  desktopOnly?: boolean;
};

export type GridSort = { column: string; direction: 'ascending' | 'descending' };

/** A subtotal or totals row: its label, and a cell per column id (e.g. the amounts). */
export type GridSummary = { label: string; cells: Record<string, ReactNode> };

/** Rows under a caption (e.g. a trial balance's account types), with an optional subtotal. */
export type GridGroup<Row> = { id: string; label: string; rows: Row[]; subtotal?: GridSummary };
export type Density = 'comfortable' | 'compact';

export type DataGridProps<Row> = {
  /** The table's accessible name ("Invoices"). */
  label: string;
  columns: GridColumn<Row>[];
  rows: Row[];
  rowKey: (row: Row) => string;
  /** The row's name in "Actions for …" and "Select …" (default: the title column's value). */
  rowLabel?: (row: Row) => string;
  /** Opens the record (click, Enter or Space on the row). */
  onRowOpen?: (row: Row) => void;
  /** The open record, highlighted (e.g. beside the list in a split view). */
  activeKey?: string | null;
  /** Server sorting: the current sort and its change. Without onSortChange the grid sorts itself. */
  sort?: GridSort | null;
  onSortChange?: (sort: GridSort) => void;
  /** Ticking rows for bulk actions. */
  selection?: string[];
  onSelectionChange?: (keys: string[]) => void;
  /** Shown above the grid while rows are ticked. */
  bulkActions?: ReactNode;
  rowActions?: (row: Row) => MenuItem[];
  search?: { value: string; onChange: (value: string) => void; placeholder: string };
  /** Filter selects, after the search. */
  filters?: ReactNode;
  /**
   * Less-used filters behind a "More filters" button after the others (handbook §8: search and one
   * or two filters in the toolbar, the rest folded away). It carries a filter icon and its words,
   * not "…", so it is never mistaken for the saved views' "…" menu beside it;
   * `moreFiltersActive` counts the ones in use.
   */
  moreFilters?: ReactNode;
  moreFiltersActive?: number;
  /** The saved-views select (the list framework's views). */
  savedViews?: ReactNode;
  /** Density toggle: the person's density, and its change (per device). */
  density?: Density;
  onDensityChange?: (density: Density) => void;
  /** Export CSV: true builds it from the rows shown; a function does it instead (e.g. on the server). */
  exportCsv?: boolean | (() => void);
  csvFileName?: string;
  /** The column chooser. */
  columnChooser?: boolean;
  /**
   * The column chooser's items when the caller keeps the shown columns itself (e.g. in saved
   * views): `columns` are then only the shown ones, in order.
   */
  columnMenu?: MenuItem[];
  /** Server paging: all matching rows, and fetching the next page. */
  total?: number;
  pageSize?: number;
  onShowMore?: () => void;
  loading?: boolean;
  /** More controls in the foot, after "Showing x of y" (e.g. rows per page). */
  footer?: ReactNode;
  /**
   * Rows under captions, each group with an optional subtotal row (a trial balance by account
   * type). Given groups, the grid shows them instead of `rows`; sorting sorts within each group.
   */
  groups?: GridGroup<Row>[];
  /** A totals row in the foot (and a totals card on phones). */
  totals?: GridSummary;
  /** Tints a row that needs attention (a line with a problem), always with words in the row too. */
  rowTone?: (row: Row) => 'error' | 'warning' | undefined;
  /**
   * The rows hold inputs (e.g. opening balances): one table only, whose rows stack as labelled
   * cards on phones, so no input is drawn twice.
   */
  editable?: boolean;
  /** No rows at all (EmptyState), and no rows for the search (NoResults). */
  empty?: ReactNode;
  noResults?: ReactNode;
  className?: string;
};

/** Sorts a copy of the rows by one column's value: numbers by size, text by the language's order. */
export function sortRows<Row>(
  rows: Row[],
  column: GridColumn<Row> | undefined,
  direction: GridSort['direction'],
) {
  if (!column?.value) return rows;
  const value = column.value;
  const sign = direction === 'ascending' ? 1 : -1;
  return [...rows].sort((a, b) => {
    const left = value(a);
    const right = value(b);
    if (left === right) return 0;
    if (left === null || left === undefined) return 1;
    if (right === null || right === undefined) return -1;
    if (typeof left === 'number' && typeof right === 'number') return (left - right) * sign;
    return String(left).localeCompare(String(right), undefined, { numeric: true }) * sign;
  });
}

/** One CSV cell: quoted when needed, and never read as a formula by a spreadsheet. */
function csvCell(value: string | number | null | undefined): string {
  let text = value === null || value === undefined ? '' : String(value);
  if (/^[=+@\t\r]/.test(text) || (/^-/.test(text) && !/^-[\d.,]+$/.test(text))) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** The visible columns and rows as CSV text (header row first). */
export function toCsv<Row>(columns: GridColumn<Row>[], rows: Row[]): string {
  const exported = columns.filter((column) => column.value);
  const lines = [
    exported.map((column) => csvCell(column.header)).join(','),
    ...rows.map((row) => exported.map((column) => csvCell(column.value!(row))).join(',')),
  ];
  return `${lines.join('\r\n')}\r\n`;
}

function download(fileName: string, text: string) {
  const url = URL.createObjectURL(new Blob([`\uFEFF${text}`], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(url);
}

/**
 * The one list component (handbook §8): toolbar (search, filters, saved views; density, Export
 * CSV and Columns on the end side), sortable headers with aria-sort, rows that open with the mouse
 * or the keyboard, row actions, ticking rows for bulk actions, server paging with "Showing x of y"
 * and "Show n more". Phones get a card list with three key fields; tablets a pinned first column.
 */
export function DataGrid<Row>(props: DataGridProps<Row>) {
  const labels = useUiLabels();
  const [ownSort, setOwnSort] = useState<GridSort | null>(null);
  const [ownDensity, setOwnDensity] = useState<Density>('comfortable');
  const [hidden, setHidden] = useState<string[]>(() =>
    props.columns.filter((column) => column.hidden).map((column) => column.id),
  );
  const sort = props.onSortChange ? (props.sort ?? null) : ownSort;
  const density = props.density ?? ownDensity;
  const columns = props.columns.filter((column) => !hidden.includes(column.id));
  const titleColumn = columns.find((column) => column.mobile === 'title') ?? columns[0];
  const subtitleColumn = columns.find((column) => column.mobile === 'subtitle');
  const cardFields = columns.filter((column) => column.mobile === true).slice(0, 3);

  const groups = useMemo(() => {
    const sorted = (list: Row[]) =>
      props.onSortChange || !sort
        ? list
        : sortRows(
            list,
            props.columns.find((column) => column.id === sort.column),
            sort.direction,
          );
    return props.groups
      ? props.groups.map((group) => ({ ...group, rows: sorted(group.rows) }))
      : [{ id: '', label: '', rows: sorted(props.rows), subtotal: undefined }];
  }, [props.groups, props.rows, props.columns, props.onSortChange, sort]);
  const grouped = Boolean(props.groups);
  const rows = useMemo(() => groups.flatMap((group) => group.rows), [groups]);

  const nameOf = (row: Row) =>
    props.rowLabel?.(row) ?? String(titleColumn?.value?.(row) ?? props.rowKey(row));
  const selection = props.selection ?? [];
  const selectable = Boolean(props.onSelectionChange);
  const allTicked = rows.length > 0 && rows.every((row) => selection.includes(props.rowKey(row)));
  const someTicked = rows.some((row) => selection.includes(props.rowKey(row)));

  function changeSort(column: GridColumn<Row>) {
    const direction: GridSort['direction'] =
      sort?.column === column.id && sort.direction === 'ascending' ? 'descending' : 'ascending';
    const next = { column: column.id, direction };
    if (props.onSortChange) props.onSortChange(next);
    else setOwnSort(next);
  }

  function changeDensity() {
    const next: Density = density === 'compact' ? 'comfortable' : 'compact';
    if (props.onDensityChange) props.onDensityChange(next);
    else setOwnDensity(next);
  }

  function tick(key: string, on: boolean) {
    props.onSelectionChange?.(on ? [...selection, key] : selection.filter((each) => each !== key));
  }

  function tickAll(on: boolean) {
    const keys = rows.map(props.rowKey);
    props.onSelectionChange?.(
      on ? [...new Set([...selection, ...keys])] : selection.filter((key) => !keys.includes(key)),
    );
  }

  function exportCsv() {
    if (typeof props.exportCsv === 'function') props.exportCsv();
    else download(props.csvFileName ?? 'export.csv', toCsv(columns, rows));
  }

  function onRowKey(event: KeyboardEvent<HTMLTableRowElement>, row: Row) {
    if (event.target !== event.currentTarget) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      props.onRowOpen?.(row);
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const sibling =
        event.key === 'ArrowDown'
          ? event.currentTarget.nextElementSibling
          : event.currentTarget.previousElementSibling;
      (sibling as HTMLElement | null)?.focus();
    }
  }

  const cell = (column: GridColumn<Row>, row: Row) =>
    column.render ? column.render(row) : (column.value?.(row) ?? '');
  // Columns a tablet leaves out: a caption spanning them would widen the table there, so they get a
  // cell of their own that goes with them.
  const leftOutOnTablets = columns.filter((column) => column.desktopOnly).length;
  const columnCount = columns.length + (selectable ? 1 : 0) + (props.rowActions ? 1 : 0);
  const toneOf = (row: Row) => {
    const tone = props.rowTone?.(row);
    return tone ? `tone-${tone}` : undefined;
  };

  function tableRow(row: Row) {
    const key = props.rowKey(row);
    return (
      <tr
        key={key}
        className={cx(
          props.onRowOpen && 'selectable',
          props.activeKey === key && 'selected',
          toneOf(row),
        )}
        tabIndex={props.onRowOpen ? 0 : undefined}
        aria-current={props.activeKey === key ? 'true' : undefined}
        onClick={(event) => {
          if ((event.target as HTMLElement).closest('button, a, input, select')) return;
          props.onRowOpen?.(row);
        }}
        onKeyDown={(event) => onRowKey(event, row)}
      >
        {selectable && (
          <td className="cell-check">
            <input
              type="checkbox"
              aria-label={fillIn(labels.selectRow, { name: nameOf(row) })}
              checked={selection.includes(key)}
              onChange={(event) => tick(key, event.target.checked)}
            />
          </td>
        )}
        {columns.map((column) => (
          <td
            key={column.id}
            data-label={props.editable && column !== columns[0] ? column.header : undefined}
            className={cx(
              column.align === 'end' && 'end',
              column.pinned && 'pinned',
              column.desktopOnly && 'desktop-only',
            )}
          >
            {cell(column, row)}
          </td>
        ))}
        {props.rowActions && (
          <td className="cell-actions">
            {/* A row with nothing to do has no menu (an empty one would open on nothing). */}
            {props.rowActions(row).length > 0 && (
              <ActionsMenu
                iconOnly
                size="sm"
                label={fillIn(labels.rowActions, { name: nameOf(row) })}
                items={props.rowActions(row)}
              />
            )}
          </td>
        )}
      </tr>
    );
  }

  /** A subtotal or totals row: the label spans the leading columns that have no cell. */
  function summaryRow(summary: GridSummary, className: string) {
    const firstCell = columns.findIndex((column) => summary.cells[column.id] !== undefined);
    const span = Math.max(1, firstCell < 0 ? columns.length : firstCell);
    return (
      <tr className={className}>
        {selectable && <td className="cell-check" />}
        <th
          scope="row"
          colSpan={span > 1 ? span : undefined}
          className={cx(span === 1 && columns[0]?.pinned && 'pinned')}
        >
          {summary.label}
        </th>
        {columns.slice(span).map((column) => (
          <td key={column.id} className={cx(column.align === 'end' && 'end')}>
            {summary.cells[column.id]}
          </td>
        ))}
        {props.rowActions && <td className="cell-actions" />}
      </tr>
    );
  }

  function card(row: Row) {
    const key = props.rowKey(row);
    return (
      <li
        key={key}
        className={cx(
          'grid-card',
          props.onRowOpen && 'selectable',
          props.activeKey === key && 'selected',
          toneOf(row),
        )}
      >
        {selectable && (
          <input
            type="checkbox"
            aria-label={fillIn(labels.selectRow, { name: nameOf(row) })}
            checked={selection.includes(key)}
            onChange={(event) => tick(key, event.target.checked)}
          />
        )}
        <div className="grid-card-body">
          {props.onRowOpen ? (
            <button
              type="button"
              className="grid-card-title grid-card-open"
              onClick={() => props.onRowOpen!(row)}
            >
              {/* The plain value: a link in the cell would sit inside this button. */}
              {titleColumn && (titleColumn.value?.(row) ?? cell(titleColumn, row))}
            </button>
          ) : (
            <span className="grid-card-title">{titleColumn && cell(titleColumn, row)}</span>
          )}
          {subtitleColumn && <span className="muted small">{cell(subtitleColumn, row)}</span>}
          {cardFields.length > 0 && (
            <dl className="grid-card-fields">
              {cardFields.map((column) => (
                <div key={column.id}>
                  <dt>{column.header}</dt>
                  <dd>{cell(column, row)}</dd>
                </div>
              ))}
            </dl>
          )}
        </div>
        {props.rowActions && props.rowActions(row).length > 0 && (
          <ActionsMenu
            iconOnly
            size="sm"
            label={fillIn(labels.rowActions, { name: nameOf(row) })}
            items={props.rowActions(row)}
          />
        )}
        {props.onRowOpen && <Icon name="next" />}
      </li>
    );
  }

  /** A subtotal or totals card on phones: its label and the card fields it has. */
  function summaryCard(summary: GridSummary, className: string) {
    const fields = cardFields.filter((column) => summary.cells[column.id] !== undefined);
    return (
      <li className={cx('grid-card', 'grid-card-summary', className)}>
        <div className="grid-card-body">
          <span className="grid-card-title">{summary.label}</span>
          {fields.length > 0 && (
            <dl className="grid-card-fields">
              {fields.map((column) => (
                <div key={column.id}>
                  <dt>{column.header}</dt>
                  <dd>{summary.cells[column.id]}</dd>
                </div>
              ))}
            </dl>
          )}
        </div>
      </li>
    );
  }

  const searching = Boolean(props.search?.value.trim());
  const nothing = !props.loading && rows.length === 0;
  const hasToolbar =
    props.search ||
    props.filters ||
    props.moreFilters ||
    props.savedViews ||
    props.onDensityChange !== undefined ||
    props.density !== undefined ||
    props.exportCsv ||
    props.columnChooser ||
    props.columnMenu;
  const moreActive = props.moreFiltersActive ?? 0;
  // Below 1200 px (handbook §8, one toolbar row): extra filters and saved views fold into
  // "More filters", and density, Export CSV and Columns into one "…".
  const showDensity = props.onDensityChange !== undefined || props.density !== undefined;
  const foldable = Boolean(props.filters || props.savedViews);
  const chooserItems: MenuItem[] = props.columns
    .filter((column) => !column.pinned)
    .map((column) => ({
      id: column.id,
      label: column.header,
      checked: !hidden.includes(column.id),
      onSelect: () =>
        setHidden((now) =>
          now.includes(column.id) ? now.filter((id) => id !== column.id) : [...now, column.id],
        ),
    }));
  const listOptions: MenuItem[] = [
    ...(showDensity
      ? [
          {
            id: 'density',
            label: labels.density,
            icon: 'density' as const,
            checked: density === 'compact',
            onSelect: changeDensity,
          },
        ]
      : []),
    ...(props.exportCsv
      ? [{ id: 'export', label: labels.exportCsv, icon: 'export' as const, onSelect: exportCsv }]
      : []),
    ...(props.columnMenu ?? (props.columnChooser ? chooserItems : [])).map((item) => ({
      ...item,
      group: item.group ?? 'columns',
    })),
  ];
  const total = props.total ?? rows.length;
  const remaining = Math.max(0, total - rows.length);

  return (
    <div
      className={cx(
        'data-grid',
        density === 'compact' && 'density-compact',
        props.editable && 'grid-editable',
        props.className,
      )}
    >
      {hasToolbar && (
        <div className="grid-toolbar">
          {props.search && (
            <div className="field search-pill inline grid-search">
              <div className="control glyph">
                <Icon name="search" />
                <input
                  type="search"
                  value={props.search.value}
                  placeholder={props.search.placeholder}
                  aria-label={props.search.placeholder}
                  onChange={(event) => props.search!.onChange(event.target.value)}
                />
              </div>
            </div>
          )}
          {props.filters && <div className="grid-filters">{props.filters}</div>}
          {(props.moreFilters || foldable) && (
            <Popover
              className={cx('grid-more-filters', !props.moreFilters && 'grid-narrow-only')}
              label={labels.moreFilters}
              align="start"
              trigger={(attributes) => (
                // A filter icon and its words, so it never looks like a "…" menu beside it.
                <Button size="sm" icon="filter" {...attributes}>
                  {/* Named by its words and count, as shown (WCAG 2.5.3): "More filters 2". */}
                  {labels.moreFilters}
                  {moreActive > 0 && (
                    <>
                      {' '}
                      <span className="badge num">{moreActive}</span>
                    </>
                  )}
                </Button>
              )}
            >
              {() => (
                <div className="grid-more-filters-panel">
                  {/* Below 1200 px the toolbar keeps search and one filter; the rest sits here. */}
                  {props.filters && (
                    <div className="grid-fold grid-fold-filters">{props.filters}</div>
                  )}
                  {props.moreFilters}
                  {props.savedViews && <div className="grid-fold">{props.savedViews}</div>}
                </div>
              )}
            </Popover>
          )}
          {props.savedViews && <div className="grid-views">{props.savedViews}</div>}
          {listOptions.length > 0 && (
            <ActionsMenu
              className="grid-narrow-only"
              iconOnly
              size="sm"
              label={labels.listOptions}
              items={listOptions}
            />
          )}
          <div className="grid-toolbar-end">
            {showDensity && (
              <IconButton
                icon="density"
                label={labels.density}
                aria-pressed={density === 'compact'}
                onClick={changeDensity}
              />
            )}
            {props.exportCsv && (
              <Button size="sm" icon="export" onClick={exportCsv}>
                {labels.exportCsv}
              </Button>
            )}
            {props.columnMenu && (
              <ActionsMenu
                label={labels.columns}
                icon="columns"
                size="sm"
                items={props.columnMenu}
              />
            )}
            {props.columnChooser && !props.columnMenu && (
              <ActionsMenu label={labels.columns} icon="columns" size="sm" items={chooserItems} />
            )}
          </div>
        </div>
      )}
      {selectable && selection.length > 0 && (
        <div
          className="grid-bulk"
          role="group"
          aria-label={fillIn(labels.selected, { count: selection.length })}
        >
          <span className="num">{fillIn(labels.selected, { count: selection.length })}</span>
          {props.bulkActions}
        </div>
      )}
      {props.loading ? (
        <Skeleton lines={6} />
      ) : nothing ? (
        searching ? (
          props.noResults
        ) : (
          props.empty
        )
      ) : (
        <>
          <div className="grid-scroll">
            <table className="grid" aria-label={props.label}>
              <thead>
                <tr>
                  {selectable && (
                    <th scope="col" className="cell-check">
                      <input
                        type="checkbox"
                        aria-label={labels.selectAll}
                        checked={allTicked}
                        ref={(box) => {
                          if (box) box.indeterminate = someTicked && !allTicked;
                        }}
                        onChange={(event) => tickAll(event.target.checked)}
                      />
                    </th>
                  )}
                  {columns.map((column) => {
                    const sorted = sort?.column === column.id ? sort.direction : undefined;
                    return (
                      <th
                        key={column.id}
                        scope="col"
                        aria-sort={sorted}
                        className={cx(
                          column.align === 'end' && 'end',
                          column.pinned && 'pinned',
                          column.desktopOnly && 'desktop-only',
                        )}
                      >
                        {column.sortable ? (
                          <button type="button" className="sort" onClick={() => changeSort(column)}>
                            {column.header}
                            <Icon
                              name={
                                sorted === 'ascending'
                                  ? 'up'
                                  : sorted === 'descending'
                                    ? 'down'
                                    : 'sort'
                              }
                              size={14}
                            />
                          </button>
                        ) : (
                          column.header
                        )}
                      </th>
                    );
                  })}
                  {props.rowActions && (
                    <th scope="col" className="cell-actions">
                      <span className="sr-only">{labels.actions}</span>
                    </th>
                  )}
                </tr>
              </thead>
              {groups.map((group) => (
                <tbody key={group.id}>
                  {grouped && (
                    <tr className="grid-group">
                      <th scope="rowgroup" colSpan={columnCount - leftOutOnTablets}>
                        {group.label}
                      </th>
                      {leftOutOnTablets > 0 && (
                        <th
                          className="desktop-only"
                          colSpan={leftOutOnTablets}
                          aria-hidden="true"
                        />
                      )}
                    </tr>
                  )}
                  {group.rows.map(tableRow)}
                  {group.subtotal && summaryRow(group.subtotal, 'grid-subtotal')}
                </tbody>
              ))}
              {props.totals && <tfoot>{summaryRow(props.totals, 'grid-total')}</tfoot>}
            </table>
          </div>
          {!props.editable && (
            <ul className="grid-cards" aria-label={props.label}>
              {grouped
                ? groups.map((group) => (
                    <li key={group.id} className="grid-card-group">
                      <span className="grid-group-label">{group.label}</span>
                      <ul aria-label={group.label}>
                        {group.rows.map(card)}
                        {group.subtotal && summaryCard(group.subtotal, 'grid-subtotal')}
                      </ul>
                    </li>
                  ))
                : rows.map(card)}
              {props.totals && summaryCard(props.totals, 'grid-total')}
            </ul>
          )}
          {(props.total !== undefined || props.onShowMore || props.footer) && (
            <div className="grid-foot">
              <span className="num">{fillIn(labels.showing, { shown: rows.length, total })}</span>
              {props.onShowMore && remaining > 0 && (
                <Button variant="tertiary" size="sm" icon="down" onClick={props.onShowMore}>
                  {fillIn(labels.showMore, {
                    count: Math.min(props.pageSize ?? remaining, remaining),
                  })}
                </Button>
              )}
              {props.footer}
            </div>
          )}
        </>
      )}
    </div>
  );
}
