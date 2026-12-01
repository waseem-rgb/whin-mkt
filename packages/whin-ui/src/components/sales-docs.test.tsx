// M1-0: the presentational parts of sales document forms. They show what they are given and say
// what was typed or picked; the app's wrappers fetch and work out everything.
import { fireEvent, screen } from '@testing-library/react';
import axe from 'axe-core';
import { describe, expect, it, vi } from 'vitest';
import { renderUi } from '../../test/render';
import { AddressSelect, DocumentLinesTable, SalesHeaderFields, TypeaheadField } from './sales-docs';

describe('TypeaheadField', () => {
  it('asks for matches as you type, and picks one with the keyboard', () => {
    const onQuery = vi.fn();
    const onPick = vi.fn();
    renderUi(
      <TypeaheadField
        label="Customer"
        value=""
        options={[
          { id: 'c-1', label: 'Gulf Traders', detail: 'CUS-00001' },
          { id: 'c-2', label: 'Emirates Steel' },
        ]}
        onQuery={onQuery}
        onPick={onPick}
        emptyText="No customer matches"
        busyText="Searching…"
      />,
    );
    const input = screen.getByRole('combobox', { name: 'Customer' });
    fireEvent.change(input, { target: { value: 'em' } });
    expect(onQuery).toHaveBeenLastCalledWith('em');
    expect(screen.getByRole('option', { name: /Gulf Traders/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onPick).toHaveBeenCalledWith({ id: 'c-2', label: 'Emirates Steel' });
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('says it is searching, then that nothing matches', () => {
    const props = {
      label: 'Customer',
      value: '',
      options: [],
      onQuery: () => {},
      onPick: () => {},
      emptyText: 'No customer matches',
      busyText: 'Searching…',
    };
    const { rerender } = renderUi(<TypeaheadField {...props} busy />);
    fireEvent.focus(screen.getByRole('combobox', { name: 'Customer' }));
    expect(screen.getByText('Searching…')).toBeInTheDocument();
    rerender(<TypeaheadField {...props} />);
    expect(screen.getByText('No customer matches')).toBeInTheDocument();
  });
});

describe('TypeaheadField with its label hidden, inside a lines grid (P0, Module 2)', () => {
  it('keeps its accessible name, shows no label above it, and passes axe in the grid', async () => {
    const { container } = renderUi(
      <DocumentLinesTable
        labels={{
          table: 'Lines',
          item: 'Item',
          quantity: 'Qty',
          unitPrice: 'Rate',
          discount: 'Discount %',
          tax: 'Tax',
          amount: 'Amount (AED)',
          noItem: 'None',
          description: 'Description',
          account: 'Account',
          noAccount: 'Choose an account',
          reverseCharge: 'Reverse charge',
        }}
        lines={[
          {
            key: 'p-1',
            itemId: '',
            description: 'Internet, October',
            accountId: 'a-6310',
            quantity: '1',
            unitPrice: '1000.00',
            discountPercent: '',
            taxCode: 'SR',
            reverseCharge: false,
          },
        ]}
        items={[]}
        amounts={{ 'p-1': '1,050.00' }}
        purchase={{
          accounts: [{ value: 'a-6310', label: '6310 · Internet' }],
          reverseCharge: true,
        }}
        itemCell={(_line, index) => (
          <TypeaheadField
            label={`Item ${index + 1}`}
            labelHidden
            value="Office chair"
            options={[{ id: 'i-1', label: 'Office chair' }]}
            onQuery={() => {}}
            onPick={() => {}}
            emptyText="No item matches"
            busyText="Searching…"
          />
        )}
        onChange={() => {}}
        onPickItem={() => {}}
        onAddLine={() => {}}
        total="Total: AED 1,050.00"
      />,
    );
    const combobox = screen.getByRole('combobox', { name: 'Item 1' });
    expect(combobox).toHaveValue('Office chair');
    expect(container.querySelector('label')?.textContent ?? '').not.toContain('Item 1');
    const results = await axe.run(container, { runOnly: ['wcag2a', 'wcag2aa', 'wcag22aa'] });
    expect(results.violations.map((violation) => violation.id)).toEqual([]);
  });
});

describe('the sales header and lines', () => {
  it('lays out the customer, address, dates, reference and choices', () => {
    const onDate = vi.fn();
    renderUi(
      <SalesHeaderFields
        legend="Customer and dates"
        customer={<p>customer field</p>}
        address={
          <AddressSelect
            label="Shipping address"
            billingLabel="Same as billing address"
            addresses={[{ id: 'a-1', label: 'Warehouse' }]}
            value=""
            onChange={() => {}}
          />
        }
        dates={[
          { key: 'date', label: 'Date', value: '2026-11-15', required: true, onChange: onDate },
        ]}
        reference={{ label: 'Reference', value: '', onChange: () => {} }}
        selects={[
          {
            key: 'salesperson',
            label: 'Salesperson',
            value: '',
            noneLabel: 'No salesperson',
            options: [{ value: 'sp-1', label: 'Sara' }],
            onChange: () => {},
          },
        ]}
      />,
    );
    expect(screen.getByRole('group', { name: 'Customer and dates' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Warehouse' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'No salesperson' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Date/), { target: { value: '2026-11-16' } });
    expect(onDate).toHaveBeenCalledWith('2026-11-16');
  });

  it('shows each line with the amount it was given, and says what was typed', () => {
    const onChange = vi.fn();
    renderUi(
      <DocumentLinesTable
        labels={{
          table: 'Items',
          item: 'Item',
          quantity: 'Quantity',
          unitPrice: 'Price',
          discount: 'Discount',
          tax: 'Tax',
          amount: 'Amount (AED)',
          noItem: 'None',
        }}
        lines={[
          {
            key: 'l-1',
            itemId: '',
            quantity: '1',
            unitPrice: '1000',
            discountPercent: '',
            taxCode: 'SR',
          },
        ]}
        items={[{ value: 'i-1', label: 'Consulting' }]}
        amounts={{ 'l-1': '1,050.00' }}
        onChange={onChange}
        onPickItem={() => {}}
        onAddLine={() => {}}
        total="Total: AED 1,050.00"
      />,
    );
    expect(screen.getAllByText('1,050.00').length).toBeGreaterThan(0);
    expect(screen.getByText('Total: AED 1,050.00')).toBeInTheDocument();
    fireEvent.change(screen.getAllByRole('textbox', { name: 'Quantity 1' })[0]!, {
      target: { value: '2' },
    });
    expect(onChange).toHaveBeenCalledWith(0, { quantity: '2' });
  });
});

describe('DocumentLinesTable: the tax code is picked from a list (round 2, M2 system test)', () => {
  const labels = {
    table: 'Lines',
    item: 'Item',
    quantity: 'Qty',
    unitPrice: 'Rate',
    discount: 'Discount %',
    tax: 'Tax',
    noTax: 'Choose a tax code',
    amount: 'Amount (AED)',
    noItem: 'None',
  };
  const line = (taxCode: string) => ({
    key: 'l-1',
    itemId: '',
    quantity: '1',
    unitPrice: '100',
    discountPercent: '',
    taxCode,
  });
  const table = (
    taxCode: string,
    onChange = vi.fn(),
    taxCodes?: { value: string; label: string }[],
  ) => (
    <DocumentLinesTable
      labels={labels}
      lines={[line(taxCode)]}
      items={[]}
      amounts={{}}
      taxCodes={taxCodes}
      onChange={onChange}
      onPickItem={vi.fn()}
      onAddLine={vi.fn()}
    />
  );
  const CODES = [
    { value: 'SR', label: 'SR · 5%' },
    { value: 'ZR', label: 'ZR · 0%' },
  ];

  it('with tax codes: a list with an empty choice; picking one changes the line', () => {
    const onChange = vi.fn();
    renderUi(table('', onChange, CODES));
    const tax = screen.getByRole('combobox', { name: 'Tax 1' });
    expect(Array.from(tax.querySelectorAll('option')).map((option) => option.textContent)).toEqual([
      'Choose a tax code',
      'SR · 5%',
      'ZR · 0%',
    ]);
    fireEvent.change(tax, { target: { value: 'ZR' } });
    expect(onChange).toHaveBeenCalledWith(0, { taxCode: 'ZR' });
  });

  it("keeps a line's own code that is no longer on the list", () => {
    renderUi(table('OLD5', vi.fn(), CODES));
    const tax = screen.getByRole('combobox', { name: 'Tax 1' });
    expect(tax).toHaveValue('OLD5');
    expect(screen.getByRole('option', { name: 'OLD5' })).toBeInTheDocument();
  });

  it('without tax codes it stays a text box', () => {
    renderUi(table('SR'));
    expect(screen.getByRole('textbox', { name: 'Tax 1' })).toHaveValue('SR');
  });
});
