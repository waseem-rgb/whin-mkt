'use client';

import {
  type ChangeEvent,
  useId,
  useState,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';
import { cx } from '../cx';
import { Icon, type IconName } from '../icons';
import { useUiLabels } from '../labels';
import { DateInput } from './date-input';

/** What a field gives its control: its id, and the help and error it is described by. */
export type ControlProps = {
  id: string;
  'aria-describedby'?: string;
  'aria-invalid'?: true;
  required?: boolean;
  readOnly?: boolean;
};

export type FieldProps = {
  label: string;
  /** One short line, only where people really make mistakes (e.g. "e.g. 29ABCDE1234F1Z5"). */
  help?: ReactNode;
  /** Shown in --error with an alert glyph, announced (role="alert"). */
  error?: ReactNode;
  required?: boolean;
  /** Read-only: --surface-2 background and a lock on the label. */
  readOnly?: boolean;
  /** Spans both columns of a two-column fieldset. */
  wide?: boolean;
  className?: string;
  id?: string;
  /** The help line's icon: "info" (default) or "lock" for restricted values. */
  helpIcon?: IconName;
};

/**
 * A labelled form field (handbook §8): label above (600), red required marker, help with an info
 * glyph, inline error with an alert glyph. The control comes from `children(control)`.
 */
export function Field({
  label,
  help,
  error,
  required,
  readOnly,
  wide,
  className,
  id,
  helpIcon = 'info',
  children,
}: FieldProps & { children: (control: ControlProps) => ReactNode }) {
  const ownId = useId();
  const controlId = id ?? ownId;
  const helpId = help ? `${controlId}-help` : undefined;
  const errorId = error ? `${controlId}-error` : undefined;
  const describedBy = [errorId, helpId].filter(Boolean).join(' ') || undefined;
  return (
    <div className={cx('field', readOnly && 'readonly', wide && 'wide', className)}>
      <label htmlFor={controlId}>
        {label}
        {required && (
          <span className="req" aria-hidden="true">
            *
          </span>
        )}
        {readOnly && <Icon name="lock" />}
      </label>
      {children({
        id: controlId,
        'aria-describedby': describedBy,
        'aria-invalid': error ? true : undefined,
        required: required || undefined,
        readOnly: readOnly || undefined,
      })}
      {error && (
        <p className="error" id={errorId} role="alert">
          <Icon name="alert" />
          <span>{error}</span>
        </p>
      )}
      {help && (
        <p className="help" id={helpId}>
          <Icon name={helpIcon} />
          <span>{help}</span>
        </p>
      )}
    </div>
  );
}

type InputFieldProps = FieldProps &
  Omit<InputHTMLAttributes<HTMLInputElement>, 'id' | 'required' | 'readOnly'>;

function splitField<P extends FieldProps>(props: P) {
  const { label, help, error, required, readOnly, wide, className, id, helpIcon, ...control } =
    props;
  return [
    { label, help, error, required, readOnly, wide, className, id, helpIcon },
    control,
  ] as const;
}

export function TextField(props: InputFieldProps) {
  const [field, input] = splitField(props);
  return <Field {...field}>{(control) => <input type="text" {...input} {...control} />}</Field>;
}

export function TextAreaField(
  props: FieldProps &
    Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'id' | 'required' | 'readOnly'>,
) {
  const [field, textarea] = splitField(props);
  return <Field {...field}>{(control) => <textarea {...textarea} {...control} />}</Field>;
}

/** A native input behind a glyph (dates, times, search): handbook §8. */
function GlyphInput(props: InputFieldProps & { glyph: IconName; type: string; ltr?: boolean }) {
  const { glyph, ltr, ...rest } = props;
  const [field, input] = splitField(rest);
  return (
    <Field {...field}>
      {(control) => (
        <div className="control glyph">
          <Icon name={glyph} />
          <input {...input} {...control} className={cx(ltr && 'ltr')} />
        </div>
      )}
    </Field>
  );
}

/**
 * A date under a label: the one date box (date-input.tsx), which shows and reads the company's
 * date format and has a calendar button. The value is an ISO date ("2026-11-03") and `onChange`
 * is called like an input's, with `event.target.value` the ISO date ('' while what is typed
 * isn't a real date). Round 2: it was the browser's own date input, which differed from the
 * date box other screens used and showed today's date in grey when empty in Safari.
 */
export function DateField(props: InputFieldProps) {
  const [field, input] = splitField(props);
  const { value, defaultValue, onChange, min, max, ...rest } = input;
  // The box is always a text input: a `type` passed by mistake is never forwarded.
  delete (rest as { type?: string }).type;
  const controlled = value !== undefined;
  const [own, setOwn] = useState(typeof defaultValue === 'string' ? defaultValue : '');
  return (
    <Field {...field}>
      {(control) => (
        <DateInput
          {...rest}
          {...control}
          value={controlled ? String(value ?? '') : own}
          min={typeof min === 'string' ? min : undefined}
          max={typeof max === 'string' ? max : undefined}
          onChange={(iso) => {
            if (!controlled) setOwn(iso);
            const target = { value: iso, name: rest.name ?? '' };
            onChange?.({ target, currentTarget: target } as ChangeEvent<HTMLInputElement>);
          }}
        />
      )}
    </Field>
  );
}

export function TimeField(props: InputFieldProps) {
  return <GlyphInput {...props} type="time" glyph="clock" ltr />;
}

export function SearchField(props: InputFieldProps) {
  return (
    <GlyphInput
      {...props}
      type="search"
      glyph="search"
      className={cx('search-pill', props.className)}
    />
  );
}

export type SelectOption = { value: string; label: string; disabled?: boolean };

export function SelectField(
  props: FieldProps &
    Omit<SelectHTMLAttributes<HTMLSelectElement>, 'id' | 'required'> & {
      options: SelectOption[];
      /** A first, empty choice ("Choose a department"). */
      placeholder?: string;
    },
) {
  const { options, placeholder, ...rest } = props;
  const [field, select] = splitField(rest);
  return (
    <Field {...field}>
      {({ readOnly, ...control }) => (
        <div className="control">
          <select {...select} {...control} disabled={select.disabled || readOnly}>
            {placeholder !== undefined && <option value="">{placeholder}</option>}
            {options.map((option) => (
              <option key={option.value} value={option.value} disabled={option.disabled}>
                {option.label}
              </option>
            ))}
          </select>
          <Icon name="down" className="end" />
        </div>
      )}
    </Field>
  );
}

/**
 * A choice inside an editable grid cell (a document's line: item, tax, account): the whin-ui
 * select at the full 40 px target with its chevron, no label above it; `label` is its accessible
 * name ("Tax of line 2"). Light, dark and right-to-left come from the tokens and logical sides.
 */
export function CellSelect(
  props: Omit<SelectHTMLAttributes<HTMLSelectElement>, 'aria-label'> & {
    label: string;
    options: SelectOption[];
    /** A first, empty choice ("Choose a tax"). */
    placeholder?: string;
  },
) {
  const { label, options, placeholder, className, ...select } = props;
  return (
    <div className={cx('field', 'inline', 'cell-select', className)}>
      <div className="control">
        <select {...select} aria-label={label}>
          {placeholder !== undefined && <option value="">{placeholder}</option>}
          {options.map((option) => (
            <option key={option.value} value={option.value} disabled={option.disabled}>
              {option.label}
            </option>
          ))}
        </select>
        <Icon name="down" className="end" />
      </div>
    </div>
  );
}

/**
 * A value inside an editable grid cell that the person may see but not change (PMR-N5: a note
 * line's tax code, fixed by the invoice line it corrects): the read-only look of ReadOnlyField
 * (--surface-2, a lock) at the grid's 40 px, and an optional short note under it ("Reverse
 * charge"). Light, dark and right-to-left come from the tokens and logical sides.
 */
export function CellReadOnly(props: {
  /** Its accessible name ("Tax code, line 2"). */
  label: string;
  value: string;
  /** A short fact under the value, read with it. */
  note?: string;
  /** Codes and numbers that stay left to right in Arabic. */
  ltr?: boolean;
  className?: string;
}) {
  const noteId = useId();
  return (
    <div className={cx('field', 'inline', 'readonly', 'cell-readonly', props.className)}>
      {/* A left-to-right code keeps its lock at its own end, also in Arabic. */}
      <div className="control" dir={props.ltr ? 'ltr' : undefined}>
        <input
          type="text"
          readOnly
          value={props.value}
          aria-label={props.label}
          aria-describedby={props.note ? noteId : undefined}
          className={cx(props.ltr && 'ltr')}
        />
        <Icon name="lock" className="end" />
      </div>
      {props.note && (
        <span id={noteId} className="cell-readonly-note">
          {props.note}
        </span>
      )}
    </div>
  );
}

/**
 * A filter or saved-view select in a grid toolbar: no label above it, the label is its
 * accessible name ("Status: All").
 */
export function FilterSelect(
  props: Omit<SelectHTMLAttributes<HTMLSelectElement>, 'aria-label'> & {
    label: string;
    options: SelectOption[];
    placeholder?: string;
    /** Choices under group captions, after `options` (e.g. Standard views · My views). */
    groups?: { label: string; options: SelectOption[] }[];
  },
) {
  const { label, options, placeholder, groups, className, ...select } = props;
  return (
    <div className={cx('field', 'inline', className)}>
      <div className="control">
        <select {...select} aria-label={label}>
          {placeholder !== undefined && <option value="">{placeholder}</option>}
          {options.map((option) => (
            <option key={option.value} value={option.value} disabled={option.disabled}>
              {option.label}
            </option>
          ))}
          {groups?.map((group) => (
            <optgroup key={group.label} label={group.label}>
              {group.options.map((option) => (
                <option key={option.value} value={option.value} disabled={option.disabled}>
                  {option.label}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        <Icon name="down" className="end" />
      </div>
    </div>
  );
}

/** A value the person may see but not change: --surface-2 and a lock on the label. */
export function ReadOnlyField(
  props: Omit<FieldProps, 'readOnly' | 'required' | 'error'> & { value: string; ltr?: boolean },
) {
  const { value, ltr, ...field } = props;
  return (
    <Field {...field} readOnly>
      {(control) => (
        <input type="text" value={value} className={cx(ltr && 'ltr')} {...control} readOnly />
      )}
    </Field>
  );
}

/** A restricted value: dots, never the real value, and a line saying why. */
export function MaskedField(
  props: Omit<FieldProps, 'readOnly' | 'required' | 'error' | 'help'> & { help?: ReactNode },
) {
  const labels = useUiLabels();
  return (
    <Field {...props} help={props.help ?? labels.restricted} helpIcon="lock">
      {(control) => <input type="text" value="••••••••" className="masked" {...control} readOnly />}
    </Field>
  );
}

export function CheckboxField(
  props: Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'id'> & {
    label: string;
    id?: string;
    className?: string;
  },
) {
  const { label, id, className, ...input } = props;
  const ownId = useId();
  const controlId = id ?? ownId;
  return (
    <div className={cx('field', 'checkbox', className)}>
      <input type="checkbox" id={controlId} {...input} />
      <label htmlFor={controlId}>{label}</label>
    </div>
  );
}

/** Related fields under a caption legend; two columns on desktop, one on phones. */
export function Fieldset(props: {
  legend: string;
  columns?: 1 | 2;
  children: ReactNode;
  className?: string;
}) {
  return (
    <fieldset className={cx('fieldset', props.className)}>
      <legend>{props.legend}</legend>
      <div className={cx((props.columns ?? 2) === 2 && 'fieldset-grid')}>{props.children}</div>
    </fieldset>
  );
}
