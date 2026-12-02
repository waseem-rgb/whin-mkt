// M04-05: an A/B test's variants side by side — each variant's letter, what it says, a bar for its
// rate on the winner metric (the bar is decoration: the rate is always written too), its figures,
// and the winner or leader marked in words (never by colour alone). Styles: mkt.css.
import type { ReactNode } from 'react';
import { ProgressMeter } from '../components/cards';
import { StatusChip } from '../components/chips';
import { cx } from '../cx';

export type VariantRow = {
  id: string;
  /** "A", "B"… */
  letter: string;
  /** What the variant says (subject, message, offer or send time). */
  title: ReactNode;
  /** The rate on the winner metric, 0–100 (null: no results yet). */
  rate: number | null;
  /** The rate in words, e.g. "32.0 % opened". */
  rateText: string;
  /** Sent, opened, clicked, ordered… */
  detail?: ReactNode;
  /** Marked as the winner, or as the current leader. */
  mark?: 'winner' | 'leader' | null;
};

export function VariantResults(props: { label: string; rows: VariantRow[]; winnerText: string; leaderText: string; className?: string }) {
  // Bars are relative to the best rate, so small rates (1–5 %) still show their difference.
  const top = Math.max(0, ...props.rows.map((row) => row.rate ?? 0));
  return (
    <ul className={cx("mkt-variants", props.className)} aria-label={props.label}>
      {props.rows.map((row) => (
        <li key={row.id} className={cx("mkt-variant", row.mark === "winner" && "is-winner")}>
          <div className="mkt-variant-head">
            <span className="mkt-variant-letter" aria-hidden="true">
              {row.letter}
            </span>
            <span className="mkt-variant-title">{row.title}</span>
            {row.mark === 'winner' && <StatusChip tone="success">{props.winnerText}</StatusChip>}
            {row.mark === 'leader' && <StatusChip tone="info" icon="up">{props.leaderText}</StatusChip>}
          </div>
          {row.rate !== null && <ProgressMeter label={`${row.letter} · ${row.rateText}`} value={top > 0 ? row.rate : 0} max={top > 0 ? top : 100} valueText={row.rateText} tone={row.mark === 'winner' ? 'success' : 'brand'} barOnly />}
          <div className="mkt-variant-figures">
            <span className="mkt-variant-rate num">{row.rateText}</span>
            {row.detail && <span className="mkt-variant-detail">{row.detail}</span>}
          </div>
        </li>
      ))}
    </ul>
  );
}
