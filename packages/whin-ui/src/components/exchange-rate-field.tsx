'use client';

// F1 (Module 3, FX-01): the exchange rate of a document in another currency. A text box for the
// rate (decimal text, never a number), a line saying where the suggested rate came from ("Rate of
// 13 Nov, from your rates"), a warning that never blocks (a typed rate far from the suggested one;
// the UAE's Central Bank rate) and a button to go back to the suggested rate. Every word comes in
// through props: the app looks the rate up and translates; this only lays it out (handbook §8).
import { type ReactNode, useId } from 'react';
import { cx } from '../cx';
import { Icon } from '../icons';
import { Button } from './buttons';
import { Field } from './fields';

export type ExchangeRateFieldProps = {
  label: string;
  /** The rate as text ("3.6725"); never a number. */
  value: string;
  /** Called with what the person typed. */
  onChange: (value: string) => void;
  /** Where the suggested rate came from, or that there is none (the help line). */
  source?: ReactNode;
  /** Shown in the warning tone below the box; announced politely; it never blocks saving. */
  warning?: ReactNode;
  /** A button that puts the suggested rate back ("Use the rate of 13 Nov"); hidden without it. */
  useSuggested?: { label: string; onClick: () => void };
  /** Shown in --error, as on every field. */
  error?: ReactNode;
  required?: boolean;
  readOnly?: boolean;
  /** While the suggested rate is being looked up. */
  busy?: boolean;
  name?: string;
  id?: string;
  className?: string;
  wide?: boolean;
};

export function ExchangeRateField(props: ExchangeRateFieldProps) {
  const ownId = useId();
  const id = props.id ?? ownId;
  const warningId = props.warning ? `${id}-warning` : undefined;
  const { useSuggested } = props;
  return (
    <Field
      id={id}
      label={props.label}
      help={props.source}
      error={props.error}
      required={props.required}
      readOnly={props.readOnly}
      wide={props.wide}
      className={cx('rate-field', props.className)}
    >
      {(control) => (
        // One block for the box and the status line, so an empty status line takes no room (the
        // field's gap is between blocks) while staying a real box for assistive technology.
        <div className="rate-field-body">
          <div className="rate-field-row">
            <input
              type="text"
              inputMode="decimal"
              autoComplete="off"
              name={props.name}
              className="num ltr"
              value={props.value}
              aria-busy={props.busy || undefined}
              onChange={(event) => props.onChange(event.target.value)}
              {...control}
              aria-describedby={
                [warningId, control['aria-describedby']].filter(Boolean).join(' ') || undefined
              }
            />
            {useSuggested && !props.readOnly && (
              <Button type="button" variant="link" size="sm" onClick={useSuggested.onClick}>
                {useSuggested.label}
              </Button>
            )}
          </div>
          {/* Always in the page, so a warning that appears is announced. */}
          <div role="status" className="rate-field-status">
            {props.warning && (
              <p className="warning" id={warningId}>
                <Icon name="alert" />
                <span>{props.warning}</span>
              </p>
            )}
          </div>
        </div>
      )}
    </Field>
  );
}
