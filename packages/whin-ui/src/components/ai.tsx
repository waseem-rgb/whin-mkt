'use client';

import { type ReactNode, useEffect, useState } from 'react';
import { cx } from '../cx';
import { Icon } from '../icons';
import { Button } from './buttons';
import { StatusChip, type Tone } from './chips';

/**
 * S1 (Module 7a, AIR-02): how sure the AI was. High is 0.90 and above, medium 0.70 and above,
 * otherwise low. The confidence is a string from 0 to 1, as the API sends it.
 */
export type ConfidenceLevel = 'high' | 'medium' | 'low';

export function confidenceLevel(confidence: string): ConfidenceLevel {
  const value = Number(confidence);
  if (value >= 0.9) return 'high';
  if (value >= 0.7) return 'medium';
  return 'low';
}

/** "0.92" → "92%". */
export function confidencePercent(confidence: string): string {
  const value = Number(confidence);
  return `${Math.round((Number.isFinite(value) ? value : 0) * 100)}%`;
}

const LEVEL_TONE: Record<ConfidenceLevel, Tone> = {
  high: 'success',
  medium: 'info',
  low: 'warning',
};

export type SuggestionChipLabels = {
  accept: string;
  change: string;
  dismiss: string;
  undo: string;
  /** Shown after Accept, with Undo beside it. */
  accepted: string;
  /** "High confidence", "Medium confidence", "Low confidence". */
  level: Record<ConfidenceLevel, string>;
  /** The heading of the list of reasons. */
  reasons: string;
};

/**
 * A suggestion from the AI, with how sure it is and why, and what the person can do: Accept,
 * Change or Dismiss. After Accept, Undo is offered for 30 seconds (and the record's history keeps
 * it afterwards). The AI only suggests: Accept here only fills a field or form for the person to
 * check and save. Confidence is words and an icon as well as a colour (handbook chapter 8).
 */
export function SuggestionChip(props: {
  /** What is suggested, e.g. "Suggested Arabic name". */
  title: string;
  /** The suggested value, shown as text. */
  children: ReactNode;
  /** Without it (a suggestion made by counting, not by a model) no confidence is shown. */
  confidence?: string;
  reasons: string[];
  labels: SuggestionChipLabels;
  state?: 'open' | 'accepted';
  onAccept: () => void;
  /** Without it, there is no Change button. */
  onChange?: () => void;
  onDismiss: () => void;
  /** Without it, there is no Undo. */
  onUndo?: () => void;
  /** How long Undo stays, in seconds. Default 30. */
  undoSeconds?: number;
  busy?: boolean;
  className?: string;
}) {
  const { labels, state = 'open' } = props;
  const level = props.confidence === undefined ? 'high' : confidenceLevel(props.confidence);
  const [undoExpired, setUndoExpired] = useState(false);
  const undoSeconds = props.undoSeconds ?? 30;
  useEffect(() => {
    if (state !== 'accepted') return undefined;
    const timer = setTimeout(() => setUndoExpired(true), undoSeconds * 1000);
    return () => {
      clearTimeout(timer);
      setUndoExpired(false);
    };
  }, [state, undoSeconds]);

  return (
    <section
      className={cx('ai-chip', `ai-chip-${level}`, props.className)}
      aria-label={props.title}
    >
      <header className="ai-chip-head">
        <Icon name="ai" size={16} />
        <span className="ai-chip-title">{props.title}</span>
        {props.confidence !== undefined && (
          <StatusChip tone={LEVEL_TONE[level]}>
            {labels.level[level]} <span className="num">{confidencePercent(props.confidence)}</span>
          </StatusChip>
        )}
      </header>
      <div className="ai-chip-value">{props.children}</div>
      {props.reasons.length > 0 && (
        <ul className="ai-chip-reasons" aria-label={labels.reasons}>
          {props.reasons.map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ul>
      )}
      {state === 'open' ? (
        <div className="ai-chip-actions">
          <Button
            variant="primary"
            size="sm"
            icon="check"
            onClick={props.onAccept}
            loading={props.busy}
          >
            {labels.accept}
          </Button>
          {props.onChange && (
            <Button size="sm" icon="edit" onClick={props.onChange} disabled={props.busy}>
              {labels.change}
            </Button>
          )}
          <Button variant="tertiary" size="sm" onClick={props.onDismiss} disabled={props.busy}>
            {labels.dismiss}
          </Button>
        </div>
      ) : (
        <div className="ai-chip-actions" role="status">
          <span className="ai-chip-accepted">
            <Icon name="success" size={16} /> {labels.accepted}
          </span>
          {props.onUndo && !undoExpired && (
            <Button
              variant="tertiary"
              size="sm"
              icon="undo"
              onClick={props.onUndo}
              loading={props.busy}
            >
              {labels.undo}
            </Button>
          )}
        </div>
      )}
    </section>
  );
}

/**
 * A form field the AI filled in: when it was less than sure, the field is marked (a soft yellow
 * band and a short note with an icon, not colour alone) so the person checks it before saving.
 * A field the AI was sure of is shown as any other.
 */
export function FieldConfidence(props: {
  confidence: string;
  /** "Please check this: the AI was not sure." */
  note: string;
  children: ReactNode;
}) {
  const level = confidenceLevel(props.confidence);
  if (level === 'high') return <>{props.children}</>;
  return (
    <div className={cx('ai-field', `ai-field-${level}`)}>
      {props.children}
      <p className="ai-field-note">
        <Icon name="warning" size={14} /> {props.note}
      </p>
    </div>
  );
}
