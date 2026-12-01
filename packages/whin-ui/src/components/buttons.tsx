'use client';

import type { ButtonHTMLAttributes, MouseEvent } from 'react';
import { cx } from '../cx';
import { Icon, type IconName } from '../icons';

export type ButtonVariant = 'primary' | 'outline' | 'tertiary' | 'danger' | 'accent' | 'link';
export type ButtonSize = 'md' | 'sm';

/**
 * The classes of a button, for a link that looks like one: <Link className={buttonClass('outline')}>.
 * Primary: one per page or sheet. Outline: secondary (the default). Tertiary: low emphasis in rows
 * and toolbars. Danger: names the object. Accent: the one Home call to action. Link: inline.
 */
export function buttonClass(
  variant: ButtonVariant = 'outline',
  size: ButtonSize = 'md',
  extra?: string,
) {
  return cx('btn', `btn-${variant}`, size === 'sm' && 'btn-sm', extra);
}

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** A leading icon for action buttons (icon="add"). */
  icon?: IconName;
  /** A trailing icon, e.g. "next" on a wizard's Next button (mirrors in Arabic). */
  trailingIcon?: IconName;
  /** Shows a spinner and aria-busy; the button stays focusable but does nothing. */
  loading?: boolean;
  block?: boolean;
};

export function Button({
  variant = 'outline',
  size = 'md',
  icon,
  trailingIcon,
  loading = false,
  block = false,
  className,
  children,
  type = 'button',
  onClick,
  ...rest
}: ButtonProps) {
  const glyph = size === 'sm' ? 16 : 18;
  const busy = loading || undefined;
  function click(event: MouseEvent<HTMLButtonElement>) {
    if (loading || rest['aria-disabled'] === true || rest['aria-disabled'] === 'true') {
      event.preventDefault();
      return;
    }
    onClick?.(event);
  }
  return (
    <button
      {...rest}
      type={type}
      className={buttonClass(variant, size, cx(block && 'btn-block', className))}
      aria-busy={busy}
      aria-disabled={loading ? true : rest['aria-disabled']}
      onClick={click}
    >
      {loading ? (
        <span className="spinner" aria-hidden="true" />
      ) : (
        icon && <Icon name={icon} size={glyph} />
      )}
      {children}
      {trailingIcon && <Icon name={trailingIcon} size={glyph} />}
    </button>
  );
}

export type IconButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> & {
  icon: IconName;
  /** The accessible name, also shown as the tooltip. */
  label: string;
  /** "plain" in grids and dialogs; "danger" for delete. */
  tone?: 'outline' | 'plain' | 'danger';
  size?: ButtonSize;
};

/** An icon-only button: its label is the accessible name and the tooltip (handbook §8). */
export function IconButton({
  icon,
  label,
  tone = 'outline',
  size = 'md',
  className,
  type = 'button',
  ...rest
}: IconButtonProps) {
  return (
    <button
      {...rest}
      type={type}
      className={cx(
        'icon-button',
        tone === 'plain' && 'plain',
        tone === 'danger' && 'plain danger',
        size === 'sm' && 'sm',
        className,
      )}
      aria-label={label}
      title={label}
    >
      <Icon name={icon} size={size === 'sm' ? 16 : 18} />
    </button>
  );
}

export type Segment<T extends string> = { value: T; label: string; icon?: IconName };

/** A pill group of choices (Light · Dark · System, English · العربية): one is always picked. */
export function SegmentedControl<T extends string>(props: {
  label: string;
  options: Segment<T>[];
  value: T;
  onChange: (value: T) => void;
  className?: string;
}) {
  return (
    <div className={cx('segment-group', props.className)} role="group" aria-label={props.label}>
      {props.options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={option.value === props.value}
          onClick={() => props.onChange(option.value)}
        >
          {option.icon && <Icon name={option.icon} />}
          {option.label}
        </button>
      ))}
    </div>
  );
}
