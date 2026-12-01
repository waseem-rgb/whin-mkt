'use client';

import { type ReactNode, useEffect, useId, useState } from 'react';
import { confidencePercent } from '../components/ai';
import { Button } from '../components/buttons';
import { StatusChip, type Tone } from '../components/chips';
import { cx } from '../cx';
import { Icon } from '../icons';

/**
 * M02-03: WHIN-MKT's AI chip (handbook chapter 8, REQUIREMENTS AI-2). Finance's SuggestionChip
 * uses 90 % / 70 %; WHIN-MKT's rule is high ≥ 85 %, medium 65–84 %, low < 65 %.
 */
export type AiConfidenceLevel = 'high' | 'medium' | 'low';

export function aiConfidenceLevel(confidence: string | number): AiConfidenceLevel {
  const value = Number(confidence);
  if (value >= 0.85) return 'high';
  if (value >= 0.65) return 'medium';
  return 'low';
}

const LEVEL_TONE: Record<AiConfidenceLevel, Tone> = { high: 'success', medium: 'info', low: 'warning' };
const LEVEL_ICON = { high: 'success', medium: 'info', low: 'warning' } as const;

export type AiChipLabels = {
  /** "High confidence", "Medium confidence", "Low confidence". */
  level: Record<AiConfidenceLevel, string>;
  /** "Why?" — opens the reasons. */
  why: string;
  accept?: string;
  change?: string;
  dismiss?: string;
  undo?: string;
  /** "Accepted", shown with Undo. */
  accepted?: string;
  /** "Undo ({seconds} s)". */
  undoFor?: (seconds: number) => string;
};

/**
 * A suggestion from the AI: what it suggests, how sure it is (words, percent, icon and colour, never
 * colour alone), why (an expandable list), and Accept / Change / Dismiss. After Accept the page sets
 * `state="accepted"` and Undo stays for `undoSeconds` (counting down). Without `onAccept` it is read
 * only (the Inbox, where the page's own Approve decides, and copilot answers).
 */
export function AiChip(props: {
  title: string;
  children?: ReactNode;
  confidence?: string | number | null;
  reasons: string[];
  labels: AiChipLabels;
  state?: 'open' | 'accepted';
  onAccept?: () => void;
  onChange?: () => void;
  onDismiss?: () => void;
  onUndo?: () => void;
  undoSeconds?: number;
  busy?: boolean;
  /** Reasons open from the start (e.g. the Inbox). */
  reasonsOpen?: boolean;
  className?: string;
}) {
  const { labels, state = 'open' } = props;
  const hasConfidence = props.confidence !== undefined && props.confidence !== null && props.confidence !== '';
  const level = hasConfidence ? aiConfidenceLevel(props.confidence!) : 'high';
  const [open, setOpen] = useState(Boolean(props.reasonsOpen));
  const reasonsId = useId();
  const [left, setLeft] = useState(props.undoSeconds ?? 30);
  useEffect(() => {
    if (state !== 'accepted') return undefined;
    setLeft(props.undoSeconds ?? 30);
    const timer = setInterval(() => setLeft((value) => Math.max(0, value - 1)), 1000);
    return () => clearInterval(timer);
  }, [state, props.undoSeconds]);

  return (
    <section className={cx('ai-chip', `ai-chip-${level}`, 'mkt-ai-chip', props.className)} aria-label={props.title} data-level={hasConfidence ? level : undefined}>
      <header className="ai-chip-head">
        <Icon name="ai" size={16} />
        <span className="ai-chip-title">{props.title}</span>
        {hasConfidence && (
          <StatusChip tone={LEVEL_TONE[level]} icon={LEVEL_ICON[level]}>
            {labels.level[level]} <span className="num">{confidencePercent(String(props.confidence))}</span>
          </StatusChip>
        )}
      </header>
      {props.children !== undefined && <div className="ai-chip-value">{props.children}</div>}
      {props.reasons.length > 0 && (
        <div className="mkt-ai-why">
          <button type="button" className="mkt-ai-why-toggle" aria-expanded={open} aria-controls={reasonsId} onClick={() => setOpen((value) => !value)}>
            <Icon name={open ? 'up' : 'down'} size={16} />
            {labels.why}
          </button>
          {open && (
            <ul id={reasonsId} className="ai-chip-reasons" aria-label={labels.why}>
              {props.reasons.map((reason) => (
                <li key={reason}>{reason}</li>
              ))}
            </ul>
          )}
        </div>
      )}
      {props.onAccept && state === 'open' && (
        <div className="ai-chip-actions">
          <Button variant="primary" size="sm" icon="check" onClick={props.onAccept} loading={props.busy}>
            {labels.accept}
          </Button>
          {props.onChange && (
            <Button size="sm" icon="edit" onClick={props.onChange} disabled={props.busy}>
              {labels.change}
            </Button>
          )}
          {props.onDismiss && (
            <Button variant="tertiary" size="sm" onClick={props.onDismiss} disabled={props.busy}>
              {labels.dismiss}
            </Button>
          )}
        </div>
      )}
      {state === 'accepted' && (
        <div className="ai-chip-actions" role="status">
          <span className="ai-chip-accepted">
            <Icon name="success" size={16} /> {labels.accepted}
          </span>
          {props.onUndo && left > 0 && (
            <Button variant="tertiary" size="sm" icon="undo" onClick={props.onUndo} loading={props.busy}>
              {labels.undoFor ? labels.undoFor(left) : labels.undo}
            </Button>
          )}
        </div>
      )}
    </section>
  );
}
