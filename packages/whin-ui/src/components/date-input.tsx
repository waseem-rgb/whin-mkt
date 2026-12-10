'use client';

// The one date box (handbook §12.13 "same job, same component"; M2 system test R4 can-wait 3).
// It shows and reads the company's date format instead of the browser's own, so an empty field
// shows its format as a placeholder everywhere (Safari showed today's date in grey in an empty
// native date field, which looked filled in) and Arabic pages don't get the browser's dd/mm/yyyy.
// Typing "31-3-2026" or picking from the calendar button both work; the value stays YYYY-MM-DD.
// `DateField` (fields.tsx) is this box under a label; screens with their own label use it bare.
import {
  createContext,
  type InputHTMLAttributes,
  type ReactNode,
  useContext,
  useId,
  useRef,
  useState,
} from 'react';
import { cx } from '../cx';
import { Icon } from '../icons';
import { useUiLabels } from '../labels';

/** How the company writes dates. */
export type UiDateFormat = 'DD/MM/YYYY' | 'DD-MM-YYYY' | 'MM/DD/YYYY' | 'YYYY-MM-DD';

const DateFormatContext = createContext<UiDateFormat>('YYYY-MM-DD');

/** The company's date format for every date box inside (YYYY-MM-DD without it). */
export function UiDateFormatProvider(props: { format: UiDateFormat; children: ReactNode }) {
  return (
    <DateFormatContext.Provider value={props.format}>{props.children}</DateFormatContext.Provider>
  );
}

export function useUiDateFormat(): UiDateFormat {
  return useContext(DateFormatContext);
}

/** A date (YYYY-MM-DD) the way the company writes dates; anything else comes back unchanged. */
export function formatIsoDate(date: string, format: UiDateFormat): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) return date;
  const [, year, month, day] = match;
  switch (format) {
    case 'DD/MM/YYYY':
      return `${day}/${month}/${year}`;
    case 'DD-MM-YYYY':
      return `${day}-${month}-${year}`;
    case 'MM/DD/YYYY':
      return `${month}/${day}/${year}`;
    default:
      return date;
  }
}

/**
 * A date typed in the company's format (31-03-2026, 31/3/2026 or 2026-03-31) as YYYY-MM-DD, or
 * null if it isn't a real date. Any of "-", "/", "." and spaces may separate the parts.
 */
export function parseTypedDate(text: string, format: UiDateFormat): string | null {
  const parts = text.trim().split(/[-/.\s]+/);
  if (parts.length !== 3 || parts.some((part) => !/^\d+$/.test(part))) return null;
  const [a, b, c] = parts as [string, string, string];
  const [year, month, day] =
    format === 'YYYY-MM-DD' || a.length === 4
      ? [a, b, c]
      : format === 'MM/DD/YYYY'
        ? [c, a, b]
        : [c, b, a];
  if (year.length !== 4) return null;
  const iso = `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
  const check = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(check.getTime()) && check.toISOString().slice(0, 10) === iso ? iso : null;
}

export type DateInputProps = Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'type' | 'value' | 'onChange' | 'min' | 'max' | 'defaultValue'
> & {
  /** YYYY-MM-DD, or '' when empty. */
  value: string;
  /** Called with YYYY-MM-DD, or '' while the typed text isn't a real date. */
  onChange: (value: string) => void;
  min?: string;
  max?: string;
  /** The date format, when not the provider's (the company's). */
  format?: UiDateFormat;
  /** The calendar button's name, when not the labels provider's. */
  pickLabel?: string;
};

export function DateInput({
  value,
  onChange,
  min,
  max,
  className,
  format: givenFormat,
  pickLabel,
  ...input
}: DateInputProps) {
  const fromProvider = useUiDateFormat();
  const format = givenFormat ?? fromProvider;
  const pickerId = useId();
  const picker = useRef<HTMLInputElement>(null);
  const [typed, setTyped] = useState<string | null>(null);
  const shown = typed ?? (value ? formatIsoDate(value, format) : '');

  function type(text: string) {
    setTyped(text);
    onChange(text.trim() === '' ? '' : (parseTypedDate(text, format) ?? ''));
  }

  function settle() {
    // A real date is rewritten in the company's format; anything else stays as typed.
    if (typed !== null && (typed.trim() === '' || parseTypedDate(typed, format))) setTyped(null);
  }

  return (
    <span className={cx('date-field', className)}>
      <input
        {...input}
        type="text"
        inputMode="numeric"
        dir="ltr"
        autoComplete="off"
        placeholder={format}
        value={shown}
        onChange={(event) => type(event.target.value)}
        onBlur={(event) => {
          settle();
          input.onBlur?.(event);
        }}
      />
      <PickButton
        label={pickLabel}
        controls={pickerId}
        disabled={input.disabled || input.readOnly}
        onPick={() => {
          const element = picker.current;
          if (!element) return;
          // WHIN-MKT: focus first, so the calendar closes when the person clicks elsewhere (Safari kept
          // a calendar opened on an unfocused input open until the page was left).
          element.focus({ preventScroll: true });
          if (typeof element.showPicker === 'function') element.showPicker();
        }}
      />
      <input
        ref={picker}
        id={pickerId}
        className="date-field-native"
        type="date"
        tabIndex={-1}
        aria-hidden="true"
        value={value}
        min={min}
        max={max}
        onChange={(event) => {
          setTyped(null);
          onChange(event.target.value);
          // WHIN-MKT: a picked date closes the calendar (Safari left it open).
          event.currentTarget.blur();
        }}
      />
    </span>
  );
}

/** The calendar button; its name comes from the caller or, inside the app, the labels provider. */
function PickButton(props: {
  label?: string;
  controls: string;
  disabled?: boolean;
  onPick: () => void;
}) {
  const button = (label: string) => (
    <button
      type="button"
      className="date-field-pick"
      aria-label={label}
      aria-controls={props.controls}
      disabled={props.disabled}
      onClick={props.onPick}
    >
      <Icon name="calendar" size={18} />
    </button>
  );
  return props.label ? button(props.label) : <ProviderPickButton render={button} />;
}

function ProviderPickButton(props: { render: (label: string) => ReactNode }) {
  return <>{props.render(useUiLabels().pickDate)}</>;
}
