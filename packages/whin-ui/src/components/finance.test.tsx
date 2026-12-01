import { fireEvent, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { renderUi } from '../../test/render';
import {
  ActionBar,
  DocumentEditor,
  FINANCE_STATUS_TONES,
  FinanceStatusChip,
  LinesGrid,
  ListDetail,
  QrFigure,
  TotalsCard,
} from './finance';

describe('E5: Finance status words and tones', () => {
  it('match ui-guidelines §8 exactly', () => {
    const byTone = (tone: string) =>
      Object.entries(FINANCE_STATUS_TONES)
        .filter(([, each]) => each === tone)
        .map(([status]) => status);
    expect(byTone('info')).toEqual(['draft', 'sent', 'open', 'new', 'submitted']);
    expect(byTone('warning')).toEqual([
      'awaitingApproval',
      'partlyPaid',
      'dueSoon',
      'sentBack',
      'unreconciled',
      'waiting',
      'needsAttention',
    ]);
    expect(byTone('success')).toEqual([
      'approved',
      'paid',
      'posted',
      'reconciled',
      'filed',
      'cleared',
      'active',
      'published',
    ]);
    expect(byTone('error')).toEqual(['overdue', 'rejected', 'failed']);
    expect(byTone('neutral')).toEqual([
      'void',
      'cancelled',
      'reversed',
      'inactive',
      'closed',
      'notRequired',
    ]);
  });

  it('show the word with the tone icon; Awaiting approval with a clock', () => {
    const { container } = renderUi(
      <>
        <FinanceStatusChip status="draft" label="Draft" />
        <FinanceStatusChip status="awaitingApproval" label="Awaiting approval" />
      </>,
    );
    const [draft, waiting] = container.querySelectorAll('.chip');
    expect(draft).toHaveClass('chip-info');
    expect(waiting).toHaveClass('chip-warning');
    expect(waiting!.querySelector('svg')).toHaveClass('lucide-clock-3');
  });
});

describe('E1: document editor', () => {
  it('lays out the header, cards, totals and the pinned action bar', () => {
    const { container } = renderUi(
      <DocumentEditor
        header={<h1>New invoice</h1>}
        totals={
          <TotalsCard
            title="Totals"
            rows={[
              { id: 'sub', label: 'Subtotal', value: '100.00' },
              { id: 'total', label: 'Total', value: '105.00', total: true },
            ]}
          />
        }
        actionBar={
          <ActionBar label="Invoice actions">
            <button type="button">Save and send</button>
          </ActionBar>
        }
      >
        <section>Customer and dates</section>
      </DocumentEditor>,
    );
    expect(container.querySelector('.doc-editor-main')).toHaveTextContent('Customer and dates');
    expect(container.querySelector('.doc-editor-aside')).toHaveTextContent('Subtotal100.00');
    expect(container.querySelector('.total-line.grand-total')).toHaveTextContent('Total105.00');
    expect(screen.getByRole('group', { name: 'Invoice actions' })).toHaveClass('action-bar');
  });

  it('edits lines in a grid, labelled for phones, with add and remove', () => {
    const onAddLine = vi.fn();
    const onRemoveLine = vi.fn();
    renderUi(
      <LinesGrid
        label="Lines"
        columns={[
          { id: 'item', header: 'Item' },
          { id: 'amount', header: 'Amount (AED)', align: 'end' },
        ]}
        lines={[{ id: 'a' }, { id: 'b' }]}
        lineKey={(line) => line.id}
        renderCell={(line, column) => <input aria-label={`${column} ${line.id}`} />}
        onAddLine={onAddLine}
        onRemoveLine={onRemoveLine}
      />,
    );
    expect(screen.getByLabelText('amount b').closest('td')).toHaveAttribute(
      'data-label',
      'Amount (AED)',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Remove line 2' }));
    expect(onRemoveLine).toHaveBeenCalledWith(1);
    fireEvent.click(screen.getByRole('button', { name: 'Add line' }));
    expect(onAddLine).toHaveBeenCalledOnce();
  });
});

describe('PMR-16 (R4 M4): a wide, readable lines grid', () => {
  it('with `beside`, the lines take the full width and the totals sit beside the notes', () => {
    const { container } = renderUi(
      <DocumentEditor
        header={<h1>New invoice</h1>}
        totals={<TotalsCard title="Totals" rows={[{ id: 't', label: 'Total', value: '1.00' }]} />}
        beside={<section>Notes</section>}
        actionBar={<ActionBar label="Invoice actions">x</ActionBar>}
      >
        <section>Lines</section>
      </DocumentEditor>,
    );
    const lines = screen.getByText('Lines');
    // The lines are not in the two-column body, so nothing sits beside them.
    expect(lines.closest('.doc-editor-body')).toBeNull();
    const body = container.querySelector('.doc-editor-body')!;
    expect(body).toHaveTextContent('Notes');
    expect(body.querySelector('.doc-editor-aside')).toHaveTextContent('Total');
  });

  it('keeps each column at its minimum width, hides a checkbox heading, and stacks when narrow', () => {
    const { container } = renderUi(
      <LinesGrid
        label="Lines"
        stack="narrow"
        columns={[
          { id: 'choose', header: 'Choose', hideHeader: true },
          { id: 'item', header: 'Item', minWidth: '13.75rem', wide: true },
          { id: 'hsn', header: 'HSN/SAC', minWidth: '5.5rem' },
        ]}
        lines={[{ id: 'a' }]}
        lineKey={(line) => line.id}
        renderCell={(line, column) => <input aria-label={`${column} ${line.id}`} />}
      />,
    );
    expect(container.querySelector('.lines-grid')).toHaveClass('stack-narrow');
    const itemHeading = screen.getByRole('columnheader', { name: 'Item' });
    expect(itemHeading.querySelector<HTMLElement>('.col-min')?.style.minWidth).toBe('13.75rem');
    expect(screen.getByRole('columnheader', { name: 'HSN/SAC' })).toBeInTheDocument();
    expect(
      screen.getByRole('columnheader', { name: 'Choose' }).querySelector('.sr-only'),
    ).not.toBeNull();
    expect(screen.getByLabelText('item a').closest('td')).toHaveClass('wide-cell');
    expect(screen.getByLabelText('choose a').closest('td')).toHaveAttribute('data-label', 'Choose');
  });

  it('stacks the lines into cards when the grid is narrower than 1000 px', () => {
    const css = readFileSync(join(import.meta.dirname, '../styles/components.css'), 'utf8');
    expect(css).toMatch(/\.lines-grid\.stack-narrow \{\s*container: lines \/ inline-size;/);
    expect(css).toMatch(
      /@container lines \(max-width: 999px\) \{\s*\.lines-grid\.stack-narrow table\.grid,/,
    );
  });
});

describe('E2: list–detail split', () => {
  it('shows the detail beside the list only when a record is picked', () => {
    const { container, rerender } = renderUi(
      <ListDetail list={<p>List</p>} detailLabel="Invoice" />,
    );
    expect(container.querySelector('.two-col')).not.toHaveClass('has-detail');
    rerender(<ListDetail list={<p>List</p>} detail={<p>INV-00010</p>} detailLabel="Invoice" />);
    expect(container.querySelector('.two-col')).toHaveClass('has-detail');
    expect(screen.getByRole('complementary', { name: 'Invoice' })).toHaveTextContent('INV-00010');
  });
});

describe('ui-guidelines §8 is the source of the tones', () => {
  it('lists the same words as the guidelines table', () => {
    const guidelines = readFileSync(
      join(import.meta.dirname, '../../../../docs/design/ui-guidelines.md'),
      'utf8',
    );
    for (const word of [
      'Awaiting approval',
      'Partly paid',
      'Unreconciled',
      'Reconciled',
      'Reversed',
    ]) {
      expect(guidelines).toContain(word);
    }
  });
});

describe('Story 9a: the signed QR', () => {
  it('shows the picture with its words and caption, in a frame', () => {
    const { container } = renderUi(
      <QrFigure src="/qr.svg" alt="Signed QR code of INV-1" caption="Scan to check the IRN" />,
    );
    const figure = container.querySelector('figure.qr-figure')!;
    expect(figure.querySelector('img')).toHaveAttribute('alt', 'Signed QR code of INV-1');
    expect(figure.querySelector('figcaption')).toHaveTextContent('Scan to check the IRN');
  });
});
