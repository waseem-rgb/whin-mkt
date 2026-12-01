import type { ReactNode } from 'react';
import { cx } from '../cx';
import { Icon, type IconName } from '../icons';

export type Tone = 'success' | 'warning' | 'error' | 'info' | 'neutral';

export const TONE_ICONS: Record<Tone, IconName> = {
  success: 'success',
  warning: 'warning',
  error: 'error',
  info: 'info',
  neutral: 'neutral',
};

/** A status: tone icon + word in a pill, never colour alone (handbook §8). */
export function StatusChip(props: {
  tone: Tone;
  children: ReactNode;
  icon?: IconName;
  className?: string;
}) {
  return (
    <span className={cx('chip', `chip-${props.tone}`, props.className)}>
      <Icon name={props.icon ?? TONE_ICONS[props.tone]} size={14} />
      {props.children}
    </span>
  );
}

/** A plain chip (surface-2 + hairline) for codes and categories, optionally with an icon. */
export function Chip(props: {
  children: ReactNode;
  icon?: IconName;
  ltr?: boolean;
  className?: string;
}) {
  return (
    <span className={cx('chip', props.ltr && 'ltr', props.className)}>
      {props.icon && <Icon name={props.icon} size={14} />}
      {props.children}
    </span>
  );
}

/** A count next to a title or tab ("Inbox 57"). */
export function Badge(props: { count: number; muted?: boolean; label?: string }) {
  return (
    <span className={cx('badge', 'num', props.muted && 'badge-muted')} aria-label={props.label}>
      {props.count}
    </span>
  );
}

/** The first letters of the first and last word: "Priya Sharma" → "PS". */
export function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '';
  const first = [...words[0]!][0] ?? '';
  const last = words.length > 1 ? ([...words[words.length - 1]!][0] ?? '') : '';
  return (first + last).toLocaleUpperCase();
}

/**
 * Initials on a brand-soft circle (or a photo). Decorative: the name beside it carries the
 * meaning, unless `label` is given.
 */
export function Avatar(props: {
  name: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  src?: string;
  label?: string;
}) {
  const size = props.size ?? 'md';
  return (
    <span
      className={cx('avatar', size !== 'md' && `avatar-${size}`)}
      role={props.label ? 'img' : undefined}
      aria-label={props.label}
      aria-hidden={props.label ? undefined : true}
    >
      {props.src ? <img src={props.src} alt="" /> : initialsOf(props.name)}
    </span>
  );
}
