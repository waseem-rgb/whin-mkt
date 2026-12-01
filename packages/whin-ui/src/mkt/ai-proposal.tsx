import type { ReactNode } from 'react';
import { confidenceLevel, confidencePercent, type ConfidenceLevel } from '../components/ai';
import { StatusChip, type Tone } from '../components/chips';
import { cx } from '../cx';
import { Icon } from '../icons';

const LEVEL_TONE: Record<ConfidenceLevel, Tone> = { high: 'success', medium: 'info', low: 'warning' };

/**
 * M00-08: an AI agent's proposal as the Inbox shows it — the AI chip (handbook chapter 8) without
 * its own Accept / Change / Dismiss buttons, because the decision is the page's Approve, Send back
 * and Reject. Shows who proposed it, how sure the agent is (words, percent and colour) and why.
 */
export function AiProposalChip(props: {
  /** "Proposal from the Strategist agent". */
  title: string;
  /** "0.92"; without it no confidence is shown. */
  confidence?: string | null;
  /** "High confidence", "Medium confidence", "Low confidence". */
  levelLabels: Record<ConfidenceLevel, string>;
  /** The heading of the reasons list (for screen readers). */
  reasonsLabel: string;
  reasons: string[];
  /** What is proposed, in one line. */
  children?: ReactNode;
  className?: string;
}) {
  const level = props.confidence ? confidenceLevel(props.confidence) : 'high';
  return (
    <section className={cx('ai-chip', `ai-chip-${level}`, 'mkt-ai-proposal', props.className)} aria-label={props.title}>
      <header className="ai-chip-head">
        <Icon name="ai" size={16} />
        <span className="ai-chip-title">{props.title}</span>
        {props.confidence && (
          <StatusChip tone={LEVEL_TONE[level]}>
            {props.levelLabels[level]} <span className="num">{confidencePercent(props.confidence)}</span>
          </StatusChip>
        )}
      </header>
      {props.children && <div className="ai-chip-value">{props.children}</div>}
      {props.reasons.length > 0 && (
        <ul className="ai-chip-reasons" aria-label={props.reasonsLabel}>
          {props.reasons.map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ul>
      )}
    </section>
  );
}
