import type { ReactNode } from 'react';
import { AiChip, type AiConfidenceLevel } from './ai-chip';

/**
 * M00-08: an AI agent's proposal as the Inbox shows it — the AI chip (handbook chapter 8) without
 * its own Accept / Change / Dismiss buttons, because the decision is the page's Approve, Send back
 * and Reject. M02-03: drawn by the shared AiChip (WHIN-MKT's confidence levels), reasons open.
 */
export function AiProposalChip(props: {
  /** "Proposal from the Strategist agent". */
  title: string;
  /** "0.92"; without it no confidence is shown. */
  confidence?: string | null;
  /** "High confidence", "Medium confidence", "Low confidence". */
  levelLabels: Record<AiConfidenceLevel, string>;
  /** The heading of the reasons list ("Why"). */
  reasonsLabel: string;
  reasons: string[];
  /** What is proposed, in one line. */
  children?: ReactNode;
  className?: string;
}) {
  return (
    <AiChip
      title={props.title}
      confidence={props.confidence}
      labels={{ level: props.levelLabels, why: props.reasonsLabel }}
      reasons={props.reasons}
      reasonsOpen
      className={props.className ? `mkt-ai-proposal ${props.className}` : 'mkt-ai-proposal'}
    >
      {props.children}
    </AiChip>
  );
}
