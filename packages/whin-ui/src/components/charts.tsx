'use client';

// D3 (Module 4, REP-13): LineChart and BarChart, the multi-series charts of the dashboard.
// Dataviz rules as BalanceChart: no figure becomes a JavaScript number here. The caller sends each
// value as a decimal string and its height (0-100, one scale for every series, worked out with
// decimals on the text), already formatted for the locale as `valueText`. A legend names every
// series (colour is never the only signal: line charts differ by dash, bars by position and the
// legend order), and a table with every value says the same in text for screen readers. In
// right-to-left the periods run from the right.
import { useId, useState, type KeyboardEvent } from 'react';
import { cx } from '../cx';

/** The colour slots of a series, from the handbook tokens (brand, accent, success, error). */
export type ChartTone = 'brand' | 'accent' | 'success' | 'error';

export type ChartPoint = {
  /** 0-100 on the chart's one scale, a decimal string ("42.50"). */
  level: string;
  /** The value as shown, e.g. "66,405.00". */
  valueText: string;
};

export type ChartSeries = {
  id: string;
  /** The series' name, for the legend and the table. */
  label: string;
  tone: ChartTone;
  /** One point per category, in order. */
  points: ChartPoint[];
};

export type ChartCategory = { id: string; label: string };

export type ChartProps = {
  /** What the chart shows, e.g. "Income and expenses, last 12 months (AED)". */
  label: string;
  categories: ChartCategory[];
  series: ChartSeries[];
  /** The highest and lowest value on the axis, as shown. */
  highText: string;
  lowText: string;
  /** Where zero sits (0-100), only when the values cross it. */
  zeroLevel?: string | null;
  /** The text table's first column heading ("Month"). */
  tableLabel: string;
  className?: string;
};

/** "42.50" to "57.50": the height from the top, worked out on the text (no float). */
function fromTop(level: string): string {
  const [whole = '0', fraction = ''] = level.split('.');
  const hundredths = Number(whole) * 100 + Number(fraction.padEnd(2, '0').slice(0, 2));
  const top = 10000 - hundredths;
  return `${Math.floor(top / 100)}.${String(top % 100).padStart(2, '0')}`;
}

/** The category chosen by the keyboard or the pointer, shared by both charts. */
function useActive(count: number) {
  const [active, setActive] = useState<number | null>(null);
  function step(event: KeyboardEvent<HTMLElement>) {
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
  return { active, setActive, step };
}

function Legend({ series }: { series: ChartSeries[] }) {
  return (
    <ul className="chart-legend">
      {series.map((one, index) => (
        <li key={one.id}>
          <span
            className={cx('chart-swatch', `chart-${one.tone}`, index % 2 === 1 && 'chart-dashed')}
            aria-hidden="true"
          />
          {one.label}
        </li>
      ))}
    </ul>
  );
}

function Tip(props: {
  id: string;
  category: ChartCategory;
  series: ChartSeries[];
  index: number;
  x: number;
}) {
  return (
    <span
      id={props.id}
      className={cx('chart-tip', props.x > 50 && 'chart-tip-end')}
      style={{ insetInlineStart: `${props.x}%` }}
    >
      <span className="chart-tip-day">{props.category.label}</span>
      {props.series.map((one) => (
        <span key={one.id} className="chart-tip-row">
          <span className={cx('chart-swatch', `chart-${one.tone}`)} aria-hidden="true" />
          <span>{one.label}</span>
          <span className="num ltr chart-tip-value">{one.points[props.index]?.valueText}</span>
        </span>
      ))}
    </span>
  );
}

function ChartTable(props: ChartProps) {
  return (
    <div className="chart-table">
      <table>
        <caption>{props.label}</caption>
        <thead>
          <tr>
            <th scope="col">{props.tableLabel}</th>
            {props.series.map((one) => (
              <th key={one.id} scope="col">
                {one.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {props.categories.map((category, index) => (
            <tr key={category.id}>
              <th scope="row">{category.label}</th>
              {props.series.map((one) => (
                <td key={one.id} className="num ltr">
                  {one.points[index]?.valueText}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Frame(
  props: ChartProps & {
    kind: 'line' | 'bar';
    children: (active: number | null) => React.ReactNode;
    xOf: (index: number) => number;
  },
) {
  const count = props.categories.length;
  const tooltipId = useId();
  const { active, setActive, step } = useActive(count);
  const middle = Math.floor((count - 1) / 2);
  return (
    <figure className={cx('chart', `chart-${props.kind}`, props.className)}>
      <Legend series={props.series} />
      <div className="chart-frame">
        <div className="chart-axis num ltr" aria-hidden="true">
          <span>{props.highText}</span>
          <span>{props.lowText}</span>
        </div>
        <div
          className="chart-plot"
          role="img"
          aria-label={props.label}
          aria-describedby={active === null ? undefined : tooltipId}
          tabIndex={0}
          onPointerMove={(event) => {
            const box = event.currentTarget.getBoundingClientRect();
            if (box.width <= 0 || count === 0) return;
            const rtl = getComputedStyle(event.currentTarget).direction === 'rtl';
            const share = (rtl ? box.right - event.clientX : event.clientX - box.left) / box.width;
            setActive(Math.min(count - 1, Math.max(0, Math.floor(share * count))));
          }}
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
            <line className="chart-grid" x1="0" y1="0" x2="100" y2="0" />
            <line className="chart-grid" x1="0" y1="50" x2="100" y2="50" />
            <line className="chart-grid" x1="0" y1="100" x2="100" y2="100" />
            {props.zeroLevel && (
              <line
                className="chart-zero"
                x1="0"
                y1={fromTop(props.zeroLevel)}
                x2="100"
                y2={fromTop(props.zeroLevel)}
              />
            )}
            {props.children(active)}
          </svg>
          {active !== null && props.categories[active] && (
            <Tip
              id={tooltipId}
              category={props.categories[active]!}
              series={props.series}
              index={active}
              x={props.xOf(active)}
            />
          )}
        </div>
        {count > 0 && (
          <>
            <span aria-hidden="true" />
            <div className="chart-days" aria-hidden="true">
              {count <= 6 ? (
                props.categories.map((category) => <span key={category.id}>{category.label}</span>)
              ) : (
                <>
                  <span>{props.categories[0]!.label}</span>
                  <span>{props.categories[middle]!.label}</span>
                  <span>{props.categories[count - 1]!.label}</span>
                </>
              )}
            </div>
          </>
        )}
      </div>
      <ChartTable {...props} />
    </figure>
  );
}

/** Several lines over the same periods (money in, money out and the closing balance). */
export function LineChart(props: ChartProps) {
  const count = props.categories.length;
  const xOf = (index: number) => (count <= 1 ? 50 : (index * 100) / (count - 1));
  return (
    <Frame {...props} kind="line" xOf={xOf}>
      {(active) => (
        <>
          {active !== null && (
            <line className="chart-crosshair" x1={xOf(active)} y1="0" x2={xOf(active)} y2="100" />
          )}
          {props.series.map((one, index) => (
            <polyline
              key={one.id}
              className={cx('chart-line', `chart-${one.tone}`, index % 2 === 1 && 'chart-dashed')}
              points={one.points.map((point, at) => `${xOf(at)},${fromTop(point.level)}`).join(' ')}
            />
          ))}
        </>
      )}
    </Frame>
  );
}

/** Grouped bars: one bar per series in each period, from zero (or the axis floor). */
export function BarChart(props: ChartProps) {
  const count = props.categories.length;
  const slot = count === 0 ? 100 : 100 / count;
  const xOf = (index: number) => slot * index + slot / 2;
  const base = props.zeroLevel ? fromTop(props.zeroLevel) : '100.00';
  const width = (slot * 0.8) / Math.max(1, props.series.length);
  return (
    <Frame {...props} kind="bar" xOf={xOf}>
      {(active) => (
        <>
          {active !== null && (
            <rect className="chart-hover" x={slot * active} y="0" width={slot} height="100" />
          )}
          {props.categories.map((category, at) =>
            props.series.map((one, index) => {
              const top = fromTop(one.points[at]?.level ?? '0');
              const topN = Number(top);
              const baseN = Number(base);
              return (
                <rect
                  key={`${category.id}-${one.id}`}
                  className={cx('chart-bar', `chart-${one.tone}`)}
                  x={slot * at + slot * 0.1 + width * index}
                  y={Math.min(topN, baseN)}
                  width={width}
                  height={Math.abs(baseN - topN)}
                />
              );
            }),
          )}
        </>
      )}
    </Frame>
  );
}
