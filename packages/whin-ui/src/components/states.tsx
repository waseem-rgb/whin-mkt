'use client';

import { type ReactNode, useEffect, useState } from 'react';
import { cx, fillIn } from '../cx';
import { Icon, type IconName } from '../icons';
import { useUiLabels } from '../labels';
import { Button } from './buttons';

type TitleTag = 'h1' | 'h2' | 'h3' | 'p';

type StateProps = {
  title: string;
  text?: ReactNode;
  /** One next action (a Button or a link styled with buttonClass). */
  action?: ReactNode;
  /** An optional short tip under the sentence (a hint with a link to Help). */
  tip?: ReactNode;
  /** "h1" when the state replaces a whole page. */
  titleAs?: TitleTag;
  className?: string;
};

function SystemState(props: StateProps & { icon: IconName; tone?: 'error' }) {
  const Title = props.titleAs ?? 'h3';
  return (
    <div className={cx('state', props.tone && `state-${props.tone}`, props.className)}>
      <span className="state-glyph" aria-hidden="true">
        <Icon name={props.icon} size={20} />
      </span>
      <Title className="state-title">{props.title}</Title>
      {props.text && <p className="state-text">{props.text}</p>}
      {props.tip && <p className="state-text">{props.tip}</p>}
      {props.action && <div className="state-action">{props.action}</div>}
    </div>
  );
}

/** Nothing here yet: a glyph in a soft circle, a title, one sentence and one next action. */
export function EmptyState(props: StateProps & { icon?: IconName }) {
  return <SystemState {...props} icon={props.icon ?? 'empty'} />;
}

/** A search found nothing: 'No customer matches “Zed”', a hint, and Clear search. */
export function NoResults(
  props: Omit<StateProps, 'action'> & { clearLabel: string; onClear: () => void },
) {
  return (
    <SystemState
      {...props}
      icon="no-results"
      action={
        <Button icon="close" onClick={props.onClear}>
          {props.clearLabel}
        </Button>
      }
    />
  );
}

/**
 * Something failed: a title, a plain message with "Ref <request id>" (from X-Request-ID) and
 * Try again. Put {ref} in `text` to place the reference inside the sentence; otherwise it follows
 * it. `offline` shows the no-connection glyph.
 */
export function ErrorState(
  props: Omit<StateProps, 'action'> & {
    requestId?: string;
    retryLabel?: string;
    onRetry?: () => void;
    offline?: boolean;
  },
) {
  const labels = useUiLabels();
  const reference = props.requestId ? (
    <span className="ltr">{fillIn(labels.reference, { id: props.requestId })}</span>
  ) : null;
  const text =
    typeof props.text === 'string' && props.text.includes('{ref}') ? (
      (() => {
        const [before, after] = props.text.split('{ref}');
        return (
          <>
            {before}
            {reference}
            {after}
          </>
        );
      })()
    ) : (
      <>
        {props.text}
        {props.text && reference ? ' ' : null}
        {reference}
      </>
    );
  return (
    <SystemState
      {...props}
      text={text}
      icon={props.offline ? 'offline' : 'alert'}
      tone={props.offline ? undefined : 'error'}
      action={
        props.onRetry &&
        props.retryLabel && (
          <Button icon="refresh" onClick={props.onRetry}>
            {props.retryLabel}
          </Button>
        )
      }
    />
  );
}

/** "You don't have access to this page", who to ask, and Back to Home (`action`). */
export function NoPermission(props: StateProps) {
  return <SystemState {...props} icon="lock" />;
}

const LINE_WIDTHS = ['92%', '76%', '60%', '44%'];

/** Loading: grey blocks shaped like the content, never a whole-page spinner. */
export function Skeleton(props: { lines?: number; blocks?: number; className?: string }) {
  const labels = useUiLabels();
  const lines = props.lines ?? 4;
  return (
    <div className={cx('skeleton', props.className)} role="status" aria-busy="true">
      <span className="sr-only">{labels.loading}</span>
      {Array.from({ length: props.blocks ?? 0 }, (_, index) => (
        <div key={`block-${index}`} className="skeleton-block" aria-hidden="true" />
      ))}
      {Array.from({ length: lines }, (_, index) => (
        <div
          key={`line-${index}`}
          className="skeleton-line"
          style={{ width: LINE_WIDTHS[index % LINE_WIDTHS.length] }}
          aria-hidden="true"
        />
      ))}
    </div>
  );
}

/** True while the browser says it has no connection; follows the online and offline events. */
export function useOffline(): boolean {
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    const update = () => setOffline(!navigator.onLine);
    update();
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);
  return offline;
}

/**
 * The offline state (handbook §9) for the whole app: a strip under the header while there is no
 * connection, saying what still works. Nothing shows while online.
 */
export function OfflineNotice(props: {
  title: string;
  text: string;
  /** Shows the strip whatever the connection (the /design page). */
  shown?: boolean;
}) {
  const browserOffline = useOffline();
  const offline = props.shown ?? browserOffline;
  return (
    <div className="offline-notice-region" role="status" aria-live="polite">
      {offline && (
        <p className="offline-notice">
          <Icon name="offline" size={18} />
          <strong>{props.title}</strong>
          <span>{props.text}</span>
        </p>
      )}
    </div>
  );
}

/**
 * A strip under the header for a notice about the whole screen: a support session (S3, ROL-07: who
 * is looking, that it only reads, when it ends, one action to end it) or a notice from the WHIN team
 * (N8, NFR-18: `tone="warning"` for planned maintenance, with a Hide action when it may be hidden).
 * Info tone by default, always shown.
 */
export function SupportBanner(props: {
  title: string;
  text: ReactNode;
  action?: ReactNode;
  tone?: 'info' | 'warning';
  icon?: IconName;
}) {
  const tone = props.tone ?? 'info';
  return (
    <div className={`support-banner ${tone}`} role="status" aria-live="polite">
      <Icon name={props.icon ?? (tone === 'warning' ? 'warning' : 'lock')} size={18} />
      <strong>{props.title}</strong>
      <span className="support-banner-text">{props.text}</span>
      {props.action && <span className="support-banner-action">{props.action}</span>}
    </div>
  );
}
