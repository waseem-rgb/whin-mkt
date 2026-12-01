'use client';

// M1-0 (Module 1 sales core): the presentational parts every sales document form shares
// (quotes, orders, retainers, challans…). They hold no data of their own: the app's wrappers
// (apps/web/src/components/sales-docs/) fetch customers, addresses, lists and the tax engine's
// totals and pass them in. Light, dark and right-to-left come from the tokens and logical
// properties of components.css (Part 2, "Sales documents").

import { type ReactNode, useId, useRef, useState, type KeyboardEvent } from 'react';
import { DateField, Field, Fieldset, SelectField, TextField, type SelectOption } from './fields';
import { FloatingList } from './floating-list';
import { LinesGrid } from './finance';

/** One choice of a type-ahead: its id, its name and an optional second detail (e.g. a number). */
export type TypeaheadOption = { id: string; label: string; detail?: string | null };

/**
 * A field to pick one record by typing part of its name (handbook §8 field, a listbox under it).
 * The caller searches (`onQuery`, e.g. after a short pause) and passes the `options` it found;
 * `busy` while it searches. Arrows move, Enter picks, Escape closes.
 */
export function TypeaheadField(props: {
  label: string;
  /** The chosen record's name, shown while the list is closed. */
  value: string;
  options: TypeaheadOption[];
  onQuery: (query: string) => void;
  onPick: (option: TypeaheadOption) => void;
  placeholder?: string;
  /** Shown when nothing matches, and while searching. */
  emptyText: string;
  busyText: string;
  busy?: boolean;
  required?: boolean;
  error?: string;
  /**
   * P0 (Module 2): inside a lines grid, where the column header names it: the label is only read
   * out (aria-label), not shown above the field.
   */
  labelHidden?: boolean;
}) {
  const listId = useId();
  const anchor = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const options = props.options;

  function show(text: string) {
    setQuery(text);
    setActive(0);
    setOpen(true);
    props.onQuery(text);
  }

  function close() {
    setOpen(false);
    setQuery('');
  }

  function pick(option: TypeaheadOption) {
    props.onPick(option);
    close();
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) return show('');
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActive((index) => (index + step + options.length) % Math.max(options.length, 1));
    } else if (event.key === 'Enter' && open) {
      event.preventDefault();
      const option = options[active];
      if (option) pick(option);
    } else if (event.key === 'Escape' && open) {
      event.preventDefault();
      close();
    }
  }

  const activeId = open && options[active] ? `${listId}-${options[active].id}` : undefined;
  const body = (control: { id?: string } & Record<string, unknown>) => (
    <div className="typeahead" ref={anchor}>
      <input
        {...control}
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={activeId}
        autoComplete="off"
        placeholder={props.placeholder}
        value={open ? query : props.value}
        onFocus={() => !open && show('')}
        onClick={() => !open && show('')}
        onBlur={close}
        onChange={(event) => show(event.target.value)}
        onKeyDown={onKeyDown}
      />
      {open && (
        <FloatingList
          anchor={anchor}
          className="typeahead-list"
          id={listId}
          role="listbox"
          aria-label={props.label}
          aria-busy={props.busy || undefined}
        >
          {options.length === 0 && (
            // A listbox may only hold options (axe aria-required-children): the "searching" or
            // "nothing found" row is an option that can't be chosen.
            <li
              className="typeahead-empty"
              role="option"
              aria-disabled="true"
              aria-selected={false}
            >
              {props.busy ? props.busyText : props.emptyText}
            </li>
          )}
          {options.map((option, index) => (
            <li
              key={option.id}
              id={`${listId}-${option.id}`}
              role="option"
              aria-selected={index === active}
              // Picks before the input loses focus and closes the list.
              onMouseDown={(event) => {
                event.preventDefault();
                pick(option);
              }}
              onMouseEnter={() => setActive(index)}
            >
              <bdi>{option.label}</bdi>
              {option.detail && <span className="typeahead-detail">{option.detail}</span>}
            </li>
          ))}
        </FloatingList>
      )}
    </div>
  );
  if (props.labelHidden) return body({ 'aria-label': props.label });
  return (
    <Field label={props.label} required={props.required} error={props.error}>
      {(control) => body(control)}
    </Field>
  );
}

/** Where goods go: "Same as billing address" first, then the customer's shipping addresses. */
export function AddressSelect(props: {
  label: string;
  billingLabel: string;
  addresses: { id: string; label: string }[];
  value: string;
  onChange: (addressId: string) => void;
  disabled?: boolean;
  error?: string;
}) {
  return (
    <SelectField
      label={props.label}
      value={props.value}
      disabled={props.disabled}
      error={props.error}
      onChange={(event) => props.onChange(event.target.value)}
      options={[
        { value: '', label: props.billingLabel },
        ...props.addresses.map((address) => ({ value: address.id, label: address.label })),
      ]}
    />
  );
}

export type HeaderDateField = {
  key: string;
  label: string;
  value: string;
  required?: boolean;
  error?: string;
  onChange: (value: string) => void;
};

export type HeaderSelectField = {
  key: string;
  label: string;
  value: string;
  /** The first choice, meaning none (e.g. "No salesperson"). */
  noneLabel: string;
  options: SelectOption[];
  error?: string;
  onChange: (value: string) => void;
};

/**
 * The top of a sales document form in one fieldset: the customer field and where goods go
 * (given ready-made, e.g. a TypeaheadField and an AddressSelect), the document's dates, its
 * reference and its choices (salesperson, delivery method, shipment preference).
 */
export function SalesHeaderFields(props: {
  legend: string;
  customer: ReactNode;
  address: ReactNode;
  dates: HeaderDateField[];
  reference: { label: string; value: string; error?: string; onChange: (value: string) => void };
  selects: HeaderSelectField[];
}) {
  return (
    <Fieldset legend={props.legend}>
      {props.customer}
      {props.address}
      {props.dates.map((date) => (
        <DateField
          key={date.key}
          label={date.label}
          required={date.required}
          value={date.value}
          error={date.error}
          onChange={(event) => date.onChange(event.target.value)}
        />
      ))}
      <TextField
        label={props.reference.label}
        value={props.reference.value}
        maxLength={100}
        error={props.reference.error}
        onChange={(event) => props.reference.onChange(event.target.value)}
      />
      {props.selects.map((select) => (
        <SelectField
          key={select.key}
          label={select.label}
          value={select.value}
          error={select.error}
          onChange={(event) => select.onChange(event.target.value)}
          options={[{ value: '', label: select.noneLabel }, ...select.options]}
        />
      ))}
    </Fieldset>
  );
}

/** One line as a sales document form keeps it: plain text, as typed. */
export type DocumentLineValue = {
  key: string;
  itemId: string;
  quantity: string;
  unitPrice: string;
  discountPercent: string;
  taxCode: string;
  /** P0 (Module 2): a purchase line's own text, account and reverse-charge flag. */
  description?: string;
  accountId?: string;
  reverseCharge?: boolean;
};

export type DocumentLinesLabels = {
  table: string;
  item: string;
  quantity: string;
  unitPrice: string;
  discount: string;
  tax: string;
  /** Round 2: the tax list's empty choice (e.g. "Choose a tax code"). */
  noTax?: string;
  amount: string;
  /** The item select's first choice (a line of free text). */
  noItem: string;
  /** P0 (Module 2): purchase lines' extra columns, when shown. */
  description?: string;
  account?: string;
  reverseCharge?: string;
  /** The account select's first choice (the item's or the vendor's account). */
  noAccount?: string;
};

/**
 * A sales document's lines (E1 grid): item, quantity, price, discount and tax code typed in, and
 * each line's amount as the caller worked it out (the tax engine), or "—". Under the grid, the
 * caller's total sentence. On narrow screens each line becomes a card of labelled fields.
 */
export function DocumentLinesTable(props: {
  labels: DocumentLinesLabels;
  lines: DocumentLineValue[];
  items: SelectOption[];
  /** Each line's amount, already formatted, by its key. */
  amounts: Record<string, string>;
  onChange: (index: number, patch: Partial<DocumentLineValue>) => void;
  onPickItem: (index: number, itemId: string) => void;
  onAddLine: () => void;
  onRemoveLine?: (index: number) => void;
  /** e.g. "Total: AED 1,050.00", or "Working out the totals…". */
  total?: ReactNode;
  /**
   * P0 (Module 2): purchase documents (bills) also type each line's description, choose its
   * expense, asset or inventory account and mark it reverse charge.
   */
  purchase?: { accounts: SelectOption[]; reverseCharge?: boolean };
  /**
   * Round 2 (M2 system test): the tax codes a line may take. With them the tax cell is a list
   * (a code is picked, never typed wrong); without them it stays a text box. A line's own code
   * that is not on the list (e.g. one since retired) stays selectable so it is never lost.
   */
  taxCodes?: SelectOption[];
  /**
   * P0 (Module 2): the item cell drawn by the caller (e.g. a type-ahead that asks the API, so
   * every item can be found); the select of `items` otherwise.
   */
  itemCell?: (line: DocumentLineValue, index: number) => ReactNode;
}) {
  const { labels } = props;
  // e.g. "Quantity 2": each input names its line for screen readers.
  const named = (label: string, index: number) => `${label} ${index + 1}`;
  const cell = (line: DocumentLineValue, column: string, index: number) => {
    switch (column) {
      case 'item':
        if (props.itemCell) return props.itemCell(line, index);
        return (
          <select
            aria-label={named(labels.item, index)}
            value={line.itemId}
            onChange={(event) => props.onPickItem(index, event.target.value)}
          >
            <option value="">{labels.noItem}</option>
            {props.items.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
        );
      case 'quantity':
      case 'unitPrice':
      case 'discountPercent':
        return (
          <input
            aria-label={named(
              column === 'quantity'
                ? labels.quantity
                : column === 'unitPrice'
                  ? labels.unitPrice
                  : labels.discount,
              index,
            )}
            className="num"
            inputMode="decimal"
            value={line[column]}
            onChange={(event) => props.onChange(index, { [column]: event.target.value })}
          />
        );
      case 'taxCode':
        if (props.taxCodes && props.taxCodes.length > 0) {
          const known = props.taxCodes.some((code) => code.value === line.taxCode);
          return (
            <select
              aria-label={named(labels.tax, index)}
              className="ltr"
              value={line.taxCode}
              onChange={(event) => props.onChange(index, { taxCode: event.target.value })}
            >
              <option value="">{labels.noTax ?? ''}</option>
              {!known && line.taxCode !== '' && (
                <option value={line.taxCode}>{line.taxCode}</option>
              )}
              {props.taxCodes.map((code) => (
                <option key={code.value} value={code.value}>
                  {code.label}
                </option>
              ))}
            </select>
          );
        }
        return (
          <input
            aria-label={named(labels.tax, index)}
            className="ltr"
            value={line.taxCode}
            onChange={(event) => props.onChange(index, { taxCode: event.target.value })}
          />
        );
      case 'description':
        return (
          <input
            aria-label={named(labels.description ?? '', index)}
            value={line.description ?? ''}
            maxLength={2000}
            onChange={(event) => props.onChange(index, { description: event.target.value })}
          />
        );
      case 'accountId':
        return (
          <select
            aria-label={named(labels.account ?? '', index)}
            value={line.accountId ?? ''}
            onChange={(event) => props.onChange(index, { accountId: event.target.value })}
          >
            <option value="">{labels.noAccount ?? ''}</option>
            {(props.purchase?.accounts ?? []).map((account) => (
              <option key={account.value} value={account.value}>
                {account.label}
              </option>
            ))}
          </select>
        );
      case 'reverseCharge':
        return (
          <input
            type="checkbox"
            aria-label={named(labels.reverseCharge ?? '', index)}
            checked={line.reverseCharge === true}
            onChange={(event) => props.onChange(index, { reverseCharge: event.target.checked })}
          />
        );
      default:
        return <span className="num">{props.amounts[line.key] ?? '—'}</span>;
    }
  };
  return (
    <div className="document-lines">
      <LinesGrid
        label={labels.table}
        stack="narrow"
        columns={[
          { id: 'item', header: labels.item, wide: true },
          ...(props.purchase
            ? [
                { id: 'description', header: labels.description ?? '', wide: true },
                { id: 'accountId', header: labels.account ?? '' },
              ]
            : []),
          { id: 'quantity', header: labels.quantity, align: 'end' },
          { id: 'unitPrice', header: labels.unitPrice, align: 'end' },
          { id: 'discountPercent', header: labels.discount, align: 'end' },
          { id: 'taxCode', header: labels.tax },
          ...(props.purchase?.reverseCharge
            ? [{ id: 'reverseCharge', header: labels.reverseCharge ?? '' }]
            : []),
          { id: 'amount', header: labels.amount, align: 'end' },
        ]}
        lines={props.lines}
        lineKey={(line) => line.key}
        renderCell={cell}
        onAddLine={props.onAddLine}
        onRemoveLine={props.onRemoveLine}
      />
      {props.total && (
        <p className="document-lines-total" aria-live="polite">
          {props.total}
        </p>
      )}
    </div>
  );
}
