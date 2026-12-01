'use client';

// B5 (Module 3; BNK-10): a balance over time, e.g. 30 days of closing balances in the books.
// One series at a time (the caller offers a choice of series: no legend, no colour by series;
// the dataviz rules for a single line): a 2px line in the brand colour on a recessive grid, a soft
// area under it, the zero line dashed when the series crosses it, the highest and lowest balance
// on the axis, the first, middle and last day under it. Hovering (or the arrow keys on the plot)
// shows a crosshair and the day's balance. A table with every day says the same in text for
// screen readers.
//
// Heights come from the caller as decimal strings (0–100, worked out with decimals on the
// server): this component never turns an amount into a JavaScript number. In right-to-left the
// days run from the right, as the text does.
import { useId, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { cx } from '../cx';

export type BalancePoint = {
  id: string;
  /** The day as shown, e.g. "12 Nov". */
  label: string;
  /** 0–100 between the series' lowest and highest balance, a decimal string ("42.50"). */
  level: string;
  /** The balance as shown, e.g. "66,405.00". */
  valueText: string;
};

export type BalanceChartProps = {
  /** What the chart shows, e.g. "Balance in the books, last 30 days (AED)". */
  label: string;
  points: BalancePoint[];
  /** Where zero sits (0–100), only when the line crosses it. */
  zeroLevel?: string | null;
  /** The highest and lowest balance, as shown, for the axis. */
  highText: string;
  lowText: string;
  /** The text table's column headings. */
  tableLabels: { day: string; balance: string };
  className?: string;
};

/** "42.50" → "57.50": the height from the top, worked out on the text (no float). */
function fromTop(level: string): string {
  const [whole = '0', fraction = ''] = level.split('.');
  const hundredths = Number(whole) * 100 + Number(fraction.padEnd(2, '0').slice(0, 2));
  const top = 10000 - hundredths;
  return `${Math.floor(top / 100)}.${String(top % 100).padStart(2, '0')}`;
}

export function BalanceChart(props: BalanceChartProps) {
  const { points } = props;
  const [active, setActive] = useState<number | null>(null);
  const tooltipId = useId();
  const count = points.length;
  // The x of each day on a 0–100 scale (a position, not an amount).
  const xOf = (index: number) => (count <= 1 ? 50 : (index * 100) / (count - 1));
  const line = points.map((point, index) => `${xOf(index)},${fromTop(point.level)}`).join(' ');
  const area = count > 0 ? `0,100 ${line} 100,100` : '';
  const zeroTop = props.zeroLevel ? fromTop(props.zeroLevel) : null;
  const shown = active === null ? null : points[active];
  const middle = Math.floor((count - 1) / 2);

  function pick(event: PointerEvent<HTMLDivElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    if (box.width <= 0 || count === 0) return;
    const rtl = getComputedStyle(event.currentTarget).direction === 'rtl';
    const share = (rtl ? box.right - event.clientX : event.clientX - box.left) / box.width;
    setActive(Math.min(count - 1, Math.max(0, Math.round(share * (count - 1)))));
  }

  function step(event: KeyboardEvent<HTMLDivElement>) {
    if (count === 0) return;
    const rtl = getComputedStyle(event.currentTarget).direction === 'rtl';
    const forward = rtl ? 'ArrowLeft' : 'ArrowRight';
    const back = rtl ? 'ArrowRight' : 'ArrowLeft';
    if (event.key === forward) setActive((now) => Math.min(count - 1, (now ?? -1) + 1));
    else if (event.key === back) setActive((now) => Math.max(0, (now ?? count) - 1));
    else if (event.key === 'Home') setActive(0);
    else if (event.key === 'End') setActive(count - 1);
    else if (event.key === 'Escape') setActive(null);
    else return;
    event.preventDefault();
  }

  return (
    <figure className={cx('balance-chart', props.className)}>
      <div className="balance-chart-frame">
        <div className="balance-chart-axis num ltr" aria-hidden="true">
          <span>{props.highText}</span>
          <span>{props.lowText}</span>
        </div>
        <div
          className="balance-chart-plot"
          role="img"
          aria-label={props.label}
          aria-describedby={shown ? tooltipId : undefined}
          tabIndex={0}
          onPointerMove={pick}
          onPointerLeave={() => setActive(null)}
          onKeyDown={step}
          onBlur={() => setActive(null)}
        >
          <svg
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            aria-hidden="true"
            focusable="false"
          >
            <line className="balance-chart-grid" x1="0" y1="0" x2="100" y2="0" />
            <line className="balance-chart-grid" x1="0" y1="50" x2="100" y2="50" />
            <line className="balance-chart-grid" x1="0" y1="100" x2="100" y2="100" />
            {zeroTop && (
              <line className="balance-chart-zero" x1="0" y1={zeroTop} x2="100" y2={zeroTop} />
            )}
            {count > 1 && <polygon className="balance-chart-area" points={area} />}
            {count > 0 && <polyline className="balance-chart-line" points={line} />}
            {shown && (
              <line
                className="balance-chart-crosshair"
                x1={xOf(active!)}
                y1="0"
                x2={xOf(active!)}
                y2="100"
              />
            )}
          </svg>
          {shown && (
            <span
              className="balance-chart-dot"
              aria-hidden="true"
              style={{
                insetInlineStart: `${xOf(active!)}%`,
                insetBlockStart: `${fromTop(shown.level)}%`,
              }}
            />
          )}
          {shown && (
            <span
              id={tooltipId}
              className={cx('balance-chart-tip', xOf(active!) > 50 && 'balance-chart-tip-end')}
              style={{ insetInlineStart: `${xOf(active!)}%` }}
            >
              <span className="balance-chart-tip-day">{shown.label}</span>
              <span className="balance-chart-tip-value num ltr">{shown.valueText}</span>
            </span>
          )}
        </div>
        {count > 0 && (
          <>
            <span aria-hidden="true" />
            <div className="balance-chart-days" aria-hidden="true">
              <span>{points[0]!.label}</span>
              {count > 2 && <span>{points[middle]!.label}</span>}
              <span>{points[count - 1]!.label}</span>
            </div>
          </>
        )}
      </div>
      <div className="balance-chart-table">
        <table>
          <caption>{props.label}</caption>
          <thead>
            <tr>
              <th scope="col">{props.tableLabels.day}</th>
              <th scope="col">{props.tableLabels.balance}</th>
            </tr>
          </thead>
          <tbody>
            {points.map((point) => (
              <tr key={point.id}>
                <th scope="row">{point.label}</th>
                <td className="num ltr">{point.valueText}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </figure>
  );
}
