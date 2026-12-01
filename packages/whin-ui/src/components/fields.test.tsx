import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { renderUi } from '../../test/render';
import { UiDateFormatProvider } from './date-input';
import {
  CellReadOnly,
  CellSelect,
  CheckboxField,
  DateField,
  Fieldset,
  FilterSelect,
  MaskedField,
  ReadOnlyField,
  SearchField,
  SelectField,
  TextAreaField,
  TextField,
  TimeField,
} from './fields';

describe('form fields (handbook §8)', () => {
  it('labels the input, marks it required and links its help', () => {
    renderUi(<TextField label="Display name" required help="Shown in the header and audit" />);
    const input = screen.getByRole('textbox', { name: /Display name/ });
    expect(input).toBeRequired();
    expect(input).toHaveAccessibleDescription('Shown in the header and audit');
    expect(screen.getByText('*')).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getByText('*')).toHaveClass('req');
  });

  it('announces an error with an alert glyph and marks the input invalid', () => {
    renderUi(
      <TextField label="Work e-mail" defaultValue="priya@" error="Enter a valid e-mail address" />,
    );
    const input = screen.getByRole('textbox', { name: 'Work e-mail' });
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription('Enter a valid e-mail address');
    const alert = screen.getByRole('alert');
    expect(alert).toHaveClass('error');
    expect(alert.querySelector('svg')).toHaveClass('lucide-circle-alert');
  });

  it('shows read-only values on --surface-2 with a lock on the label', () => {
    const { container } = renderUi(<ReadOnlyField label="Account code" value="1100" ltr />);
    const input = screen.getByRole('textbox', { name: 'Account code' });
    expect(input).toHaveAttribute('readonly');
    expect(input).toHaveClass('ltr');
    expect(container.querySelector('.field')).toHaveClass('readonly');
    expect(container.querySelector('label svg')).toHaveClass('lucide-lock');
  });

  it('never shows a restricted value, and says why', () => {
    renderUi(<MaskedField label="IBAN" />);
    const input = screen.getByRole<HTMLInputElement>('textbox', { name: 'IBAN' });
    expect(input.value).toBe('••••••••');
    expect(input).toHaveAttribute('readonly');
    expect(input).toHaveAccessibleDescription(
      'Restricted · you do not have permission to view this value',
    );
  });

  it('offers choices in a native select behind a chevron', () => {
    renderUi(
      <SelectField
        label="Currency"
        placeholder="Choose a currency"
        options={[
          { value: 'AED', label: 'AED' },
          { value: 'INR', label: 'INR' },
        ]}
      />,
    );
    const select = screen.getByRole('combobox', { name: 'Currency' });
    expect(select.querySelectorAll('option')).toHaveLength(3);
    expect(select.parentElement!.querySelector('svg')).toHaveClass('end');
  });

  it('uses native time and search inputs behind a glyph', () => {
    const { container } = renderUi(
      <>
        <TimeField label="Clock in" />
        <SearchField label="Find a customer" placeholder="Name or TRN" />
      </>,
    );
    expect(screen.getByLabelText('Clock in')).toHaveAttribute('type', 'time');
    expect(screen.getByRole('searchbox', { name: 'Find a customer' })).toBeInTheDocument();
    expect(container.querySelectorAll('.control.glyph')).toHaveLength(2);
    expect(container.querySelector('.field.search-pill')).not.toBeNull();
  });

  // Round 2 (M2 system test R4 can-wait 3): one date box for the whole app. It is not the
  // browser's date input (Safari shows today's date in grey in an empty one).
  it("a date is the one date box: the company's format, typed or picked, never the native input", () => {
    const onChange = vi.fn();
    const { container } = renderUi(
      <UiDateFormatProvider format="DD/MM/YYYY">
        <DateField label="Invoice date" value="2026-11-03" onChange={onChange} />
        <DateField
          label="Due date"
          value=""
          onChange={vi.fn()}
          help="Left empty, the term gives it"
        />
      </UiDateFormatProvider>,
    );
    const date = screen.getByLabelText('Invoice date');
    expect(date).toHaveAttribute('type', 'text');
    expect(date).toHaveAttribute('dir', 'ltr');
    expect(date).toHaveValue('03/11/2026');
    // Empty: no value at all, only the format as a hint.
    const due = screen.getByLabelText(/^Due date/);
    expect(due).toHaveValue('');
    expect(due).toHaveAttribute('placeholder', 'DD/MM/YYYY');
    // Typed in the company's format, handed on as an ISO date, like an input's change.
    fireEvent.change(date, { target: { value: '31-3-2026' } });
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ target: expect.objectContaining({ value: '2026-03-31' }) }),
    );
    fireEvent.change(date, { target: { value: '31-2-2026' } });
    expect(onChange.mock.lastCall![0].target.value).toBe('');
    // The calendar button opens the browser's picker, which stays out of the tab order.
    expect(screen.getAllByRole('button', { name: 'Choose from the calendar' })).toHaveLength(2);
    const native = container.querySelector('input[type="date"]')!;
    expect(native).toHaveAttribute('tabindex', '-1');
    expect(native).toHaveAttribute('aria-hidden', 'true');
  });

  it('a date keeps its own value when it is not controlled, and reads YYYY-MM-DD without a format', () => {
    renderUi(<DateField label="Start" defaultValue="2026-11-03" />);
    const start = screen.getByLabelText('Start');
    expect(start).toHaveValue('2026-11-03');
    fireEvent.change(start, { target: { value: '2026-12-01' } });
    expect(start).toHaveValue('2026-12-01');
  });

  it('has a text area and a checkbox', () => {
    renderUi(
      <>
        <TextAreaField label="Reason" />
        <CheckboxField label="Send a copy to me" defaultChecked />
      </>,
    );
    expect(screen.getByRole('textbox', { name: 'Reason' }).tagName).toBe('TEXTAREA');
    expect(screen.getByRole('checkbox', { name: 'Send a copy to me' })).toBeChecked();
  });

  it('groups fields under a legend in two columns (one with columns=1)', () => {
    const { container } = renderUi(
      <>
        <Fieldset legend="Address">
          <TextField label="City" />
          <TextField label="Street" wide />
        </Fieldset>
        <Fieldset legend="Notes" columns={1}>
          <TextField label="Note" />
        </Fieldset>
      </>,
    );
    expect(screen.getByRole('group', { name: 'Address' })).toBeInTheDocument();
    const grids = container.querySelectorAll('.fieldset-grid');
    expect(grids).toHaveLength(1);
    expect(screen.getByLabelText('Street').closest('.field')).toHaveClass('wide');
  });

  it('has a toolbar select named by its label, without a label above', () => {
    const { container } = renderUi(
      <FilterSelect
        label="Status"
        placeholder="All statuses"
        options={[{ value: 'paid', label: 'Paid' }]}
      />,
    );
    expect(screen.getByRole('combobox', { name: 'Status' })).toBeInTheDocument();
    expect(container.querySelector('label')).toBeNull();
    expect(container.querySelector('.field')).toHaveClass('inline');
  });

  it('a filter select can group its choices under captions (saved views)', () => {
    renderUi(
      <FilterSelect
        label="View"
        options={[]}
        groups={[
          { label: 'Standard views', options: [{ value: 'all', label: 'All' }] },
          { label: 'My views', options: [{ value: 'v1', label: 'Dubai only' }] },
        ]}
      />,
    );
    const select = screen.getByRole('combobox', { name: 'View' });
    expect([...select.querySelectorAll('optgroup')].map((group) => group.label)).toEqual([
      'Standard views',
      'My views',
    ]);
  });
});

describe('PMR-16 (R4 M4): CellSelect, the whin-ui select inside a grid cell', () => {
  it('is a labelled 40 px select with its chevron, the empty choice first', () => {
    const { container } = renderUi(
      <CellSelect
        label="Tax of line 1"
        placeholder="Choose a tax"
        value="SR"
        onChange={() => {}}
        options={[
          { value: 'SR', label: 'SR · 5%' },
          { value: 'ZR', label: 'ZR · 0%' },
        ]}
      />,
    );
    const select = screen.getByRole('combobox', { name: 'Tax of line 1' });
    expect(select.closest('.field')).toHaveClass('inline', 'cell-select');
    expect(container.querySelector('.control > .icon.end')).not.toBeNull();
    expect([...(select as HTMLSelectElement).options].map((option) => option.text)).toEqual([
      'Choose a tax',
      'SR · 5%',
      'ZR · 0%',
    ]);
  });
});

describe('PMR-N5: CellReadOnly, a fixed value inside a grid cell', () => {
  it('is a labelled read-only box with a lock, and its note is read with it', () => {
    const { container } = renderUi(
      <CellReadOnly label="Tax code, line 1" value="SR · 5%" note="Reverse charge" ltr />,
    );
    const box = screen.getByRole('textbox', { name: 'Tax code, line 1' });
    expect(box).toHaveAttribute('readonly');
    expect(box).toHaveValue('SR · 5%');
    expect(box).toHaveClass('ltr');
    expect(box).toHaveAccessibleDescription('Reverse charge');
    expect(box.closest('.field')).toHaveClass('inline', 'readonly', 'cell-readonly');
    expect(container.querySelector('.control > .icon.end')).not.toBeNull();
    // In Arabic too, the lock stays at the code's own end, clear of its text.
    expect(container.querySelector('.control')).toHaveAttribute('dir', 'ltr');
  });

  it('has no note line when there is nothing to add', () => {
    const { container } = renderUi(<CellReadOnly label="HSN/SAC, line 1" value="998314" />);
    expect(screen.getByRole('textbox')).not.toHaveAttribute('aria-describedby');
    expect(container.querySelector('.cell-readonly-note')).toBeNull();
  });
});
