'use client';

// R0 (Module 4, reporting core; REP-11): what every report page is built from.
// - PeriodPicker: the date presets (this month, last quarter, year to date…) and the dates.
// - ReportToolbar: the report's choices and its actions. A control shows only when the report
//   takes that option (the caller passes it or leaves it out).
// - StatementTable: a statement's rows, indented by depth, with group, subtotal and total rows,
//   the name column pinned, and one card per group on phones.
// - ReportShell: the page around them: title, toolbar, "Generated at", the tie-out banner, the
//   empty, error and no-permission states, "Showing N of M" and "Show more".
// The components hold no words and work no figure out: labels come from the app's translation
// files, amounts arrive formatted, and dates are the caller's YYYY-MM-DD.
import { type ElementType, type FormEvent, type ReactNode, useId } from 'react';
import { cx } from '../cx';
import { Icon } from '../icons';
import { ActionsMenu, type MenuItem } from './actions-menu';
import { Button, IconButton } from './buttons';
import { Card } from './cards';
import { Chip } from './chips';
import { DateInput } from './date-input';
import { CheckboxField, Field, SelectField, type SelectOption } from './fields';
import { type Crumb, PageHeader } from './page';

// ---------------------------------------------------------------------------------------------
// PeriodPicker
// ---------------------------------------------------------------------------------------------

/** A named period with its first and last day (YYYY-MM-DD), worked out by the caller. */
export type PeriodPreset = { id: string; label: string; from: string; to: string };

export type PeriodValue = { from: string; to: string };

export type PeriodPickerProps = {
  /** A period (two dates), or one day for a report as of a day. */
  mode?: 'range' | 'day';
  presets: PeriodPreset[];
  value: PeriodValue;
  /** `preset` is the preset picked, or null when the person typed their own dates. */
  onChange: (value: PeriodValue, preset: string | null) => void;
  labels: {
    /** The preset select's label: "Period". */
    period: string;
    /** The choice shown while the dates match no preset: "Custom". */
    custom: string;
    from: string;
    to: string;
    /** The one date of a report as of a day: "As of". */
    asOf: string;
  };
  /** A problem with the dates, shown under them ("The start date must be before the end"). */
  error?: string;
};

const CUSTOM = '';

/** The preset the dates are, if any: in `day` mode the one whose last day is the day. */
function presetOf(props: PeriodPickerProps): string {
  const { value, presets } = props;
  const found = presets.find((preset) =>
    props.mode === 'day'
      ? preset.to === value.to
      : preset.from === value.from && preset.to === value.to,
  );
  return found?.id ?? CUSTOM;
}

/**
 * Date presets beside the dates themselves. Picking a preset fills the dates in; changing a
 * date turns the choice to "Custom". Which days a preset means (fiscal year, the company's
 * week) is the caller's to say.
 */
export function PeriodPicker(props: PeriodPickerProps) {
  const { labels, value } = props;
  const oneDay = props.mode === 'day';
  const fromId = useId();
  const toId = useId();
  const errorId = useId();
  const described = props.error ? errorId : undefined;
  function pick(id: string) {
    const preset = props.presets.find((one) => one.id === id);
    if (preset) props.onChange({ from: preset.from, to: preset.to }, preset.id);
  }
  return (
    <div className="period-picker">
      <SelectField
        label={labels.period}
        className="period-preset"
        value={presetOf(props)}
        // "Custom" is what the dates are, not something to pick: it only shows while they are.
        options={[
          ...(presetOf(props) === CUSTOM ? [{ value: CUSTOM, label: labels.custom }] : []),
          ...props.presets.map((preset) => ({ value: preset.id, label: preset.label })),
        ]}
        onChange={(event) => pick(event.target.value)}
      />
      {!oneDay && (
        <Field label={labels.from} id={fromId} className="period-date">
          {(control) => (
            <DateInput
              {...control}
              aria-describedby={described}
              aria-invalid={props.error ? true : undefined}
              value={value.from}
              max={value.to || undefined}
              onChange={(from) => props.onChange({ ...value, from }, null)}
            />
          )}
        </Field>
      )}
      <Field label={oneDay ? labels.asOf : labels.to} id={toId} className="period-date">
        {(control) => (
          <DateInput
            {...control}
            aria-describedby={described}
            aria-invalid={props.error ? true : undefined}
            value={value.to}
            min={oneDay ? undefined : value.from || undefined}
            onChange={(to) => props.onChange({ ...value, to }, null)}
          />
        )}
      </Field>
      {props.error && (
        <p id={errorId} className="period-error" role="alert">
          <Icon name="error" size={14} />
          {props.error}
        </p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// ReportToolbar
// ---------------------------------------------------------------------------------------------

export type ReportToolbarProps = {
  /** The toolbar's accessible name: "Report choices". */
  label: string;
  /** Runs the report with the choices (the primary button, and Enter in any field). */
  onRun: () => void;
  runLabel: string;
  running?: boolean;
  /** The period or the day; left out for a report that takes no dates. */
  period?: PeriodPickerProps;
  /** Earlier periods or years beside the report. */
  compare?: {
    label: string;
    value: string;
    options: SelectOption[];
    onChange: (value: string) => void;
    /** How many earlier periods; shown once something is compared. */
    count?: {
      label: string;
      value: string;
      options: SelectOption[];
      onChange: (value: string) => void;
    };
  };
  /** Accrual or cash. */
  basis?: {
    label: string;
    value: string;
    options: { value: string; label: string }[];
    onChange: (value: string) => void;
  };
  /** Any more selects, in order: branch, tags, customer, the language of names. */
  filters?: {
    id: string;
    label: string;
    value: string;
    options: SelectOption[];
    /** The choice for "no filter" ("All branches"); left out when one must be picked. */
    placeholder?: string;
    onChange: (value: string) => void;
  }[];
  /** Controls a report draws itself (a customer or account type-ahead). */
  extra?: ReactNode;
  /** Sub-accounts folded into their parents. */
  collapse?: { label: string; checked: boolean; onChange: (checked: boolean) => void };
  /** The optional columns: a menu of switches. */
  columns?: {
    label: string;
    choices: { key: string; label: string; shown: boolean }[];
    onToggle: (key: string) => void;
  };
  /** Export: PDF, Excel, CSV (each a link to the file, or an action). */
  exports?: { label: string; items: MenuItem[] };
  /** Print opens the PDF in the browser. */
  print?: { label: string; href?: string; onSelect?: () => void };
  /** Save the report with these choices; sharing it is a choice in the caller's dialog. */
  save?: { label: string; onSelect: () => void };
  /** Schedule the report by email; left out until the report can be scheduled. */
  schedule?: { label: string; href?: string; onSelect?: () => void };
  /** The star: `label` says what pressing it does ("Add to favourites"). */
  favourite?: { on: boolean; label: string; onToggle: () => void };
  /** Links are drawn with this (the app's router link). */
  linkAs?: ElementType;
};

/**
 * A report's choices on the start side and what can be done with the report on the end side.
 * The choices are a form: nothing runs until "Show", so a heavy report is never run for a
 * half-made choice.
 */
export function ReportToolbar(props: ReportToolbarProps) {
  const Link = props.linkAs ?? 'a';
  function run(event: FormEvent) {
    event.preventDefault();
    props.onRun();
  }
  const action = (
    one: { label: string; href?: string; onSelect?: () => void },
    icon: 'print' | 'clock',
  ) =>
    one.href ? (
      <Link className="btn btn-outline" href={one.href} target="_blank" rel="noopener">
        <Icon name={icon} />
        {one.label}
      </Link>
    ) : (
      <Button icon={icon} onClick={one.onSelect}>
        {one.label}
      </Button>
    );
  const hasActions =
    props.columns ||
    props.exports ||
    props.print ||
    props.save ||
    props.schedule ||
    props.favourite;
  return (
    <Card aria-label={props.label} className="report-toolbar">
      <form className="report-choices" onSubmit={run} noValidate>
        {props.period && <PeriodPicker {...props.period} />}
        {props.compare && (
          <SelectField
            label={props.compare.label}
            value={props.compare.value}
            options={props.compare.options}
            onChange={(event) => props.compare!.onChange(event.target.value)}
          />
        )}
        {props.compare?.count && (
          <SelectField
            label={props.compare.count.label}
            className="report-compare-count"
            value={props.compare.count.value}
            options={props.compare.count.options}
            onChange={(event) => props.compare!.count!.onChange(event.target.value)}
          />
        )}
        {props.basis && (
          <SelectField
            label={props.basis.label}
            value={props.basis.value}
            options={props.basis.options}
            onChange={(event) => props.basis!.onChange(event.target.value)}
          />
        )}
        {props.filters?.map((filter) => (
          <SelectField
            key={filter.id}
            label={filter.label}
            value={filter.value}
            placeholder={filter.placeholder}
            options={filter.options}
            onChange={(event) => filter.onChange(event.target.value)}
          />
        ))}
        {props.extra}
        {props.collapse && (
          <CheckboxField
            label={props.collapse.label}
            checked={props.collapse.checked}
            onChange={(event) => props.collapse!.onChange(event.target.checked)}
          />
        )}
        <Button type="submit" variant="primary" icon="refresh" loading={props.running}>
          {props.runLabel}
        </Button>
      </form>
      {hasActions && (
        <div className="report-actions">
          {props.columns && props.columns.choices.length > 0 && (
            <ActionsMenu
              label={props.columns.label}
              icon="columns"
              items={props.columns.choices.map((choice) => ({
                id: choice.key,
                label: choice.label,
                checked: choice.shown,
                onSelect: () => props.columns!.onToggle(choice.key),
              }))}
            />
          )}
          {props.exports && (
            <ActionsMenu label={props.exports.label} icon="export" items={props.exports.items} />
          )}
          {props.print && action(props.print, 'print')}
          {props.save && (
            <Button icon="save" onClick={props.save.onSelect}>
              {props.save.label}
            </Button>
          )}
          {props.schedule && action(props.schedule, 'clock')}
          {props.favourite && (
            <IconButton
              icon="star"
              label={props.favourite.label}
              aria-pressed={props.favourite.on}
              className={cx('report-star', props.favourite.on && 'on')}
              onClick={props.favourite.onToggle}
            />
          )}
        </div>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------------------------------------
// StatementTable
// ---------------------------------------------------------------------------------------------

export type StatementColumn = {
  key: string;
  header: ReactNode;
  /** Figures sit on the end side; names and dates on the start side. */
  align?: 'start' | 'end';
  /** A second heading line: the period of a comparison column ("Sep 2026"). */
  caption?: ReactNode;
};

export type StatementRowKind = 'group' | 'line' | 'subtotal' | 'total' | 'note';

export type StatementRow = {
  id: string;
  /** 0 for the outermost; each step indents the name. */
  depth: number;
  kind: StatementRowKind;
  /** By column key; a cell left out is empty. Amounts come formatted (and may be links). */
  cells: Record<string, ReactNode>;
};

export type StatementTableProps = {
  /** The table's accessible name: the report's title. */
  label: string;
  columns: StatementColumn[];
  rows: StatementRow[];
  /** The column that names each row: pinned while the figures scroll, indented by depth. */
  nameColumn: string;
  /**
   * The figure column a phone card shows beside each name; the last column if left out. Several
   * (a debit and a credit side) are shown under the name, each with its heading.
   */
  mainColumn?: string | string[];
};

const MAX_DEPTH = 6;
const depthClass = (depth: number) => `depth-${Math.max(0, Math.min(depth, MAX_DEPTH))}`;

const ROW_CLASS: Record<StatementRowKind, string> = {
  group: 'grid-group statement-group',
  line: 'statement-line',
  subtotal: 'grid-subtotal',
  total: 'grid-total',
  note: 'statement-note',
};

/** A phone card that holds a total stands apart, like the grid's own totals card. */
const SUMMARY_CARD: Partial<Record<StatementRowKind, string>> = {
  total: 'grid-card-summary grid-total',
};

/** Rows cut into the cards a phone shows: a heading with what is under it, or a total alone. */
function cardsOf(rows: StatementRow[]): StatementRow[][] {
  const cards: StatementRow[][] = [];
  for (const row of rows) {
    const opens =
      cards.length === 0 ||
      row.kind === 'total' ||
      (row.kind === 'group' && row.depth === 0) ||
      cards[cards.length - 1]![0]!.kind === 'total';
    if (opens) cards.push([row]);
    else cards[cards.length - 1]!.push(row);
  }
  return cards;
}

/**
 * A statement: rows indented by depth, headings for groups, subtotals and totals set apart, the
 * name column pinned so a comparison's many columns scroll under it. On phones each group is a
 * card with its rows' names and the main figure.
 */
export function StatementTable(props: StatementTableProps) {
  const { columns, rows, nameColumn } = props;
  const asked = props.mainColumn ?? columns[columns.length - 1]?.key ?? nameColumn;
  const mains = (Array.isArray(asked) ? asked : [asked])
    .map((key) => columns.find((column) => column.key === key))
    .filter((column) => column !== undefined);
  const single = mains.length === 1 ? mains[0] : undefined;
  const captioned = columns.some((column) => column.caption);
  return (
    <div className="statement">
      {/* A comparison's columns scroll sideways: the box takes the keyboard's focus, so the
          arrow keys can scroll it (WCAG 2.1.1). */}
      <div className="grid-scroll" role="region" aria-label={props.label} tabIndex={0}>
        <table className="grid statement-table" aria-label={props.label}>
          <thead>
            <tr>
              {columns.map((column) => (
                <th
                  key={column.key}
                  scope="col"
                  className={cx(
                    column.align === 'end' && 'end',
                    column.key === nameColumn && 'pinned',
                  )}
                >
                  {column.header}
                  {captioned && <span className="statement-caption">{column.caption}</span>}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} className={ROW_CLASS[row.kind]}>
                {columns.map((column) => {
                  const name = column.key === nameColumn;
                  const content = row.cells[column.key];
                  // A heading or a row's name is the row's header cell.
                  return name ? (
                    <th
                      key={column.key}
                      scope="row"
                      className={cx('pinned', 'statement-name', depthClass(row.depth))}
                    >
                      {content}
                    </th>
                  ) : (
                    <td key={column.key} className={cx(column.align === 'end' && 'end')}>
                      {content}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="statement-cards" aria-label={props.label}>
        {cardsOf(rows).map((card) => (
          <li key={card[0]!.id} className={cx('grid-card', SUMMARY_CARD[card[0]!.kind])}>
            <dl className="statement-card">
              {card.map((row) =>
                row.kind === 'group' || row.kind === 'note' ? (
                  <div key={row.id} className={cx('statement-card-heading', `kind-${row.kind}`)}>
                    <dt className={depthClass(row.depth)}>{row.cells[nameColumn]}</dt>
                    <dd />
                  </div>
                ) : single ? (
                  <div key={row.id} className={`kind-${row.kind}`}>
                    <dt className={depthClass(row.depth)}>{row.cells[nameColumn]}</dt>
                    <dd>
                      <span className="sr-only">{single.header} </span>
                      {row.cells[single.key]}
                    </dd>
                  </div>
                ) : (
                  <div key={row.id} className={`kind-${row.kind}`}>
                    <dt className={cx('statement-card-wide', depthClass(row.depth))}>
                      {row.cells[nameColumn]}
                    </dt>
                    <dd className="statement-card-wide">
                      {mains.map((column) => (
                        <span key={column.key} className="statement-card-figure">
                          <span className="statement-card-label">{column.header}</span>
                          <span>{row.cells[column.key]}</span>
                        </span>
                      ))}
                    </dd>
                  </div>
                ),
              )}
            </dl>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// ReportShell
// ---------------------------------------------------------------------------------------------

export type ReportShellProps = {
  title: string;
  breadcrumbs?: Crumb[];
  /** One short line under the title: the period, the basis. */
  subtitle?: ReactNode;
  /** A financial statement's "Unaudited" mark, shown as a chip beside the subtitle. */
  unauditedLabel?: string;
  linkAs?: ElementType;
  /** The ReportToolbar; left out when there is nothing to choose and nothing to do. */
  toolbar?: ReactNode;
  /**
   * The report's check against the ledger. `ok`: a quiet line that it agrees; otherwise a
   * banner with the difference and its reasons.
   */
  tieOut?: { ok: boolean; text: ReactNode; reasons?: ReactNode[] };
  /** A note above the report (a saved report's name, "Paused: Purchase orders is switched off"). */
  notice?: ReactNode;
  /**
   * What the page shows in place of the report: nothing matched the choices, the report could
   * not be loaded, or the person may not see it. Each is a ready EmptyState, ErrorState or
   * NoPermission.
   */
  state?: ReactNode;
  /** The report itself: a StatementTable, a DataGrid or a report's own page. */
  children?: ReactNode;
  /** "Generated 21 Nov 2026, 14:05; figures as of then". */
  generated?: ReactNode;
  /** A paged report: "Showing 200 of 12,000" and the button for the next page. */
  paging?: { showing: string; more?: { label: string; onClick: () => void; loading?: boolean } };
};

/** The page every report shares: header, toolbar, the report or a state, and its foot. */
export function ReportShell(props: ReportShellProps) {
  const tieOut = props.tieOut;
  return (
    <>
      <PageHeader
        title={props.title}
        breadcrumbs={props.breadcrumbs}
        subtitle={
          props.unauditedLabel ? (
            <>
              {props.subtitle}
              {props.subtitle ? ' ' : ''}
              <Chip className="report-unaudited">{props.unauditedLabel}</Chip>
            </>
          ) : (
            props.subtitle
          )
        }
        linkAs={props.linkAs}
      />
      <div className="report-shell">
        {props.toolbar}
        {props.notice && (
          <p className="report-notice" role="status">
            <Icon name="info" size={18} />
            <span>{props.notice}</span>
          </p>
        )}
        {tieOut && !tieOut.ok && (
          <div className="report-tie-out" role="alert">
            <Icon name="warning" size={20} />
            <div>
              <strong>{tieOut.text}</strong>
              {tieOut.reasons && tieOut.reasons.length > 0 && (
                <ul>
                  {tieOut.reasons.map((reason, index) => (
                    <li key={index}>{reason}</li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}
        {props.state ? (
          <Card>{props.state}</Card>
        ) : (
          <Card aria-label={props.title} className="report-body">
            {props.children}
            {props.paging && (
              <div className="grid-foot">
                <span className="num">{props.paging.showing}</span>
                {props.paging.more && (
                  <Button
                    size="sm"
                    onClick={props.paging.more.onClick}
                    loading={props.paging.more.loading}
                  >
                    {props.paging.more.label}
                  </Button>
                )}
              </div>
            )}
          </Card>
        )}
        {(props.generated || tieOut?.ok) && !props.state && (
          <p className="report-foot">
            {tieOut?.ok && (
              <span className="report-tied">
                <Icon name="success" size={14} />
                {tieOut.text}
              </span>
            )}
            {props.generated && <span>{props.generated}</span>}
          </p>
        )}
      </div>
    </>
  );
}
