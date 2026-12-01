'use client';

import type { ElementType, ReactNode } from 'react';
import { cx } from '../cx';
import { Icon, type Hue, type IconName } from '../icons';
import { useUiLabels } from '../labels';
import { AppIcon } from './brand';

export type Step = { id: string; label: string };

/**
 * The route of a request or a guided process (handbook §8): done steps carry a check, the current
 * step is highlighted, future steps are muted.
 */
export function Stepper(props: {
  label: string;
  steps: Step[];
  current: number;
  className?: string;
}) {
  const labels = useUiLabels();
  return (
    <ol className={cx('stepper', props.className)} aria-label={props.label}>
      {props.steps.map((step, index) => {
        const state =
          index < props.current ? 'done' : index === props.current ? 'current' : 'future';
        return (
          <li
            key={step.id}
            className={state}
            aria-current={state === 'current' ? 'step' : undefined}
          >
            <span className="step-mark num" aria-hidden="true">
              {state === 'done' ? <Icon name="check" size={12} /> : index + 1}
            </span>
            <span>{step.label}</span>
            {state !== 'future' && (
              <span className="sr-only">
                {state === 'done' ? labels.stepDone : labels.stepCurrent}
              </span>
            )}
          </li>
        );
      })}
    </ol>
  );
}

export type HistoryEntry = {
  id: string;
  who: string;
  what: string;
  when: string;
  comment?: string;
};

/** Who did what, when, and their comment; pairs with the Stepper. */
export function HistoryList(props: { entries: HistoryEntry[]; label?: string }) {
  return (
    <ol className="history" aria-label={props.label}>
      {props.entries.map((entry) => (
        <li key={entry.id}>
          <span>
            <strong>{entry.who}</strong> · {entry.what}
          </span>
          <span className="history-meta">{entry.when}</span>
          {entry.comment && <span>{entry.comment}</span>}
        </li>
      ))}
    </ol>
  );
}

type Linkable = {
  href?: string;
  onOpen?: () => void;
  /** The app's link component (e.g. Next's Link); a plain <a> otherwise. */
  linkAs?: ElementType;
};

/**
 * One task (handbook §8): the process' icon tile, "title · subject", a context line, a due or age
 * chip, inline actions, and a trailing chevron when the row opens something.
 */
export function TaskRow(
  props: Linkable & {
    icon: IconName;
    hue: Hue;
    title: string;
    subject?: string;
    context?: ReactNode;
    chip?: ReactNode;
    /** Inline actions (Approve, Open). The row itself is then not a link. */
    actions?: ReactNode;
    /** Show the chevron even with actions (Home: the row also opens). */
    chevron?: boolean;
  },
) {
  const opens = Boolean(props.href || props.onOpen);
  const content = (
    <>
      <AppIcon icon={props.icon} hue={props.hue} size="sm" />
      <span className="task-body">
        <span className="task-title">
          {props.title}
          {props.subject && <> · {props.subject}</>}
        </span>
        {props.context && <span className="task-context">{props.context}</span>}
      </span>
      <span className="task-end">
        {props.chip}
        {(props.chevron ?? opens) && <Icon name="next" />}
        {props.actions}
      </span>
    </>
  );
  if (props.actions || !opens) return <div className="task-row">{content}</div>;
  if (props.href) {
    const Link = props.linkAs ?? 'a';
    return (
      <Link className="task-row" href={props.href}>
        {content}
      </Link>
    );
  }
  return (
    <button type="button" className="task-row" onClick={props.onOpen}>
      {content}
    </button>
  );
}

/** Task rows in a list, without a line after the last one. */
export function TaskList(props: { children: ReactNode; label?: string }) {
  const items = Array.isArray(props.children) ? props.children : [props.children];
  return (
    <ul className="task-list" aria-label={props.label}>
      {items.map((child, index) => (
        <li key={index}>{child}</li>
      ))}
    </ul>
  );
}

/** An app on Home (handbook §8): radius 14, at least 132 px, icon tile + name + hint; raises on hover. */
export function WorkletTile(
  props: Linkable & { icon: IconName; hue: Hue; name: string; hint?: string },
) {
  const content = (
    <>
      <AppIcon icon={props.icon} hue={props.hue} />
      <span className="worklet-name">{props.name}</span>
      {props.hint && <span className="worklet-hint">{props.hint}</span>}
    </>
  );
  if (props.href) {
    const Link = props.linkAs ?? 'a';
    return (
      <Link className="worklet" href={props.href}>
        {content}
      </Link>
    );
  }
  if (props.onOpen) {
    return (
      <button type="button" className="worklet" onClick={props.onOpen}>
        {content}
      </button>
    );
  }
  return <div className="worklet">{content}</div>;
}

export function WorkletGrid(props: { children: ReactNode; label?: string }) {
  return (
    <div className="worklet-grid" role={props.label ? 'group' : undefined} aria-label={props.label}>
      {props.children}
    </div>
  );
}
