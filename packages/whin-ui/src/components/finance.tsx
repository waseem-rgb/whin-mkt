'use client';

// Finance extensions to the handbook (ui-guidelines §11), built only from handbook parts:
// E1 the document editor, E2 the list–detail split, E5 the Finance status words.
import type { ReactNode } from 'react';
import { cx, fillIn } from '../cx';
import { type IconName } from '../icons';
import { useUiLabels } from '../labels';
import { Button, IconButton } from './buttons';
import { Card } from './cards';
import { StatusChip, type Tone } from './chips';

/** E5: every Finance status and its tone (ui-guidelines §8). The words come from translations. */
export const FINANCE_STATUS_TONES = {
  draft: 'info',
  sent: 'info',
  open: 'info',
  new: 'info',
  // Story 9a: an e-invoice the provider has, its final answer not in yet.
  submitted: 'info',
  awaitingApproval: 'warning',
  partlyPaid: 'warning',
  dueSoon: 'warning',
  sentBack: 'warning',
  unreconciled: 'warning',
  // Story 9a: an e-invoice to be sent (also between retries), or stuck after the last retry.
  waiting: 'warning',
  needsAttention: 'warning',
  approved: 'success',
  paid: 'success',
  posted: 'success',
  reconciled: 'success',
  filed: 'success',
  cleared: 'success',
  active: 'success',
  published: 'success',
  overdue: 'error',
  rejected: 'error',
  failed: 'error',
  void: 'neutral',
  cancelled: 'neutral',
  reversed: 'neutral',
  inactive: 'neutral',
  closed: 'neutral',
  // Story 9a: no e-invoice is needed for this document.
  notRequired: 'neutral',
} as const satisfies Record<string, Tone>;

export type FinanceStatus = keyof typeof FINANCE_STATUS_TONES;
export const FINANCE_STATUSES = Object.keys(FINANCE_STATUS_TONES) as FinanceStatus[];

/** "Awaiting approval" and "Waiting" carry a clock (handbook §12); the others their tone's icon. */
const STATUS_ICONS: Partial<Record<FinanceStatus, IconName>> = {
  awaitingApproval: 'clock',
  waiting: 'clock',
};

export function FinanceStatusChip(props: { status: FinanceStatus; label: string }) {
  return (
    <StatusChip tone={FINANCE_STATUS_TONES[props.status]} icon={STATUS_ICONS[props.status]}>
      {props.label}
    </StatusChip>
  );
}

/** The bar pinned to the bottom of an editor: Cancel · Save as draft (outline) · Post (primary). */
export function ActionBar(props: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className={cx('action-bar', props.className)} role="group" aria-label={props.label}>
      {props.children}
    </div>
  );
}

/**
 * E1: one full page for a document (invoice, bill, journal entry…), not a stepper: the page
 * header, the cards (customer and dates, lines, notes, attachments), the totals card on the end
 * side (below on narrow screens) and the pinned action bar.
 *
 * With `beside`, the cards in `children` (customer, lines) take the full width and the totals
 * card sits beside the `beside` cards (adjustments, notes) under them: a document with many line
 * columns keeps its lines grid wide enough to use (R4 M4).
 */
export function DocumentEditor(props: {
  header: ReactNode;
  children: ReactNode;
  totals?: ReactNode;
  beside?: ReactNode;
  actionBar: ReactNode;
}) {
  const totals = props.totals && <div className="doc-editor-aside">{props.totals}</div>;
  return (
    <div className="doc-editor">
      {props.header}
      {props.beside ? (
        <>
          <div className="doc-editor-main">{props.children}</div>
          <div className="doc-editor-body">
            <div className="doc-editor-main">{props.beside}</div>
            {totals}
          </div>
        </>
      ) : (
        <div className="doc-editor-body">
          <div className="doc-editor-main">{props.children}</div>
          {totals}
        </div>
      )}
      {props.actionBar}
    </div>
  );
}

export type LineColumn = {
  id: string;
  header: string;
  align?: 'start' | 'end';
  width?: string;
  /** The narrowest the column may get (e.g. "13.75rem"), so its controls stay readable. */
  minWidth?: string;
  /** In the stacked (card) layout, the cell takes the card's whole width (item, description). */
  wide?: boolean;
  /** The heading is for screen readers only (a column of checkboxes); cards still show it. */
  hideHeader?: boolean;
};

/**
 * E1: the editable lines of a document as a grid of inputs (the app renders each cell's input).
 * On phones every line becomes a small card of labelled fields.
 */
export function LinesGrid<Line>(props: {
  label: string;
  columns: LineColumn[];
  lines: Line[];
  lineKey: (line: Line, index: number) => string;
  renderCell: (line: Line, column: string, index: number) => ReactNode;
  onAddLine?: () => void;
  onRemoveLine?: (index: number) => void;
  /**
   * Where the lines turn into labelled cards: on phones (the default), or whenever the grid is
   * narrower than about 1000 px (`'narrow'`), for documents with many line columns.
   */
  stack?: 'phone' | 'narrow';
}) {
  const labels = useUiLabels();
  const stacksWhenNarrow = props.stack === 'narrow';
  return (
    <div className={cx('lines-grid', stacksWhenNarrow && 'stack-narrow')}>
      <div className="grid-scroll">
        <table className="grid" aria-label={props.label}>
          <thead>
            <tr>
              <th scope="col" className="line-no">
                <span className="sr-only">#</span>
              </th>
              {props.columns.map((column) => (
                <th
                  key={column.id}
                  scope="col"
                  className={cx(column.align === 'end' && 'end')}
                  style={column.width ? { width: column.width } : undefined}
                >
                  {column.hideHeader ? (
                    <span className="sr-only">{column.header}</span>
                  ) : column.minWidth ? (
                    <span className="col-min" style={{ minWidth: column.minWidth }}>
                      {column.header}
                    </span>
                  ) : (
                    column.header
                  )}
                </th>
              ))}
              {props.onRemoveLine && (
                <th scope="col" className="cell-actions">
                  <span className="sr-only">{labels.actions}</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {props.lines.map((line, index) => (
              <tr key={props.lineKey(line, index)}>
                <td className="line-no num">{index + 1}</td>
                {props.columns.map((column) => (
                  <td
                    key={column.id}
                    data-label={column.header}
                    className={cx(column.align === 'end' && 'end', column.wide && 'wide-cell')}
                  >
                    {props.renderCell(line, column.id, index)}
                  </td>
                ))}
                {props.onRemoveLine && (
                  <td className="cell-actions">
                    <IconButton
                      icon="delete"
                      tone="danger"
                      label={fillIn(labels.removeLine, { number: index + 1 })}
                      onClick={() => props.onRemoveLine!(index)}
                    />
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {props.onAddLine && (
        <div className="lines-foot">
          <Button variant="tertiary" icon="add" onClick={props.onAddLine}>
            {labels.addLine}
          </Button>
        </div>
      )}
    </div>
  );
}

export type TotalsRow = { id: string; label: string; value: ReactNode; total?: boolean };

/** E1: subtotal, each tax, and the total, end-aligned. */
export function TotalsCard(props: { title: string; rows: TotalsRow[] }) {
  return (
    <Card title={props.title}>
      <dl className="totals">
        {props.rows.map((row) => (
          <div key={row.id} className={cx('total-line', row.total && 'grand-total')}>
            <dt>{row.label}</dt>
            <dd>{row.value}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}

/**
 * E2: a list with the selected record beside it, on desktops of at least 1200 px only (the
 * handbook's .two-col). Elsewhere only the list shows and a row opens the record page.
 */
export function ListDetail(props: { list: ReactNode; detail?: ReactNode; detailLabel: string }) {
  const hasDetail = props.detail !== undefined && props.detail !== null;
  return (
    <div className={cx('two-col', hasDetail && 'has-detail')}>
      <div>{props.list}</div>
      {hasDetail && (
        <aside className="two-col-detail" aria-label={props.detailLabel}>
          {props.detail}
        </aside>
      )}
    </div>
  );
}

/**
 * Story 9a: a QR code the tax authority or provider signed (India's e-invoice QR), as the picture
 * the API draws, with its caption. The picture keeps its own light background in both themes, as
 * on paper, so a phone can always scan it; the frame follows the theme and the reading direction.
 */
export function QrFigure(props: {
  src: string;
  alt: string;
  caption?: ReactNode;
  className?: string;
}) {
  return (
    <figure className={cx('qr-figure', props.className)}>
      <img className="qr-figure-image" src={props.src} alt={props.alt} width={144} height={144} />
      {props.caption && <figcaption className="qr-figure-caption">{props.caption}</figcaption>}
    </figure>
  );
}
