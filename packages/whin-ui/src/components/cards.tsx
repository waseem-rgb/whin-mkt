import { type ElementType, Fragment, type ReactNode } from 'react';
import { cx } from '../cx';
import { Icon, type IconName } from '../icons';

export type CardProps = {
  title?: ReactNode;
  icon?: IconName;
  /** Buttons or links on the end of the title row. */
  actions?: ReactNode;
  titleAs?: 'h2' | 'h3';
  as?: ElementType;
  className?: string;
  children?: ReactNode;
  'aria-label'?: string;
};

/** Surface, 1 px line, radius 12, --shadow-1, padding 16; title row = icon + H2 + actions. */
export function Card({
  title,
  icon,
  actions,
  titleAs = 'h2',
  as,
  className,
  children,
  ...rest
}: CardProps) {
  const Tag = as ?? 'section';
  const Title = titleAs;
  return (
    <Tag className={cx('card', className)} aria-label={rest['aria-label']}>
      {(title || actions) && (
        <div className="card-title">
          <div className="card-title-text">
            {icon && <Icon name={icon} size={18} />}
            {title && <Title className="h2">{title}</Title>}
          </div>
          {actions && <div className="card-actions">{actions}</div>}
        </div>
      )}
      {children}
    </Tag>
  );
}

export type MeterTone = 'brand' | 'success' | 'warning' | 'error';

/** A toned bar with role="progressbar" (handbook §8). */
export function ProgressMeter(props: {
  label: string;
  value: number;
  max?: number;
  /** What the bar says in words: "42 of 100", "97 %", "Complete". */
  valueText: string;
  tone?: MeterTone;
  /** Inside a KPI card: the bar only, the card has the words. */
  barOnly?: boolean;
}) {
  const max = props.max ?? 100;
  const share = max > 0 ? Math.min(100, Math.max(0, (props.value / max) * 100)) : 0;
  const tone = props.tone ?? 'brand';
  const bar = (
    <div
      className="progress-track"
      role="progressbar"
      aria-label={props.label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={props.value}
      aria-valuetext={props.valueText}
    >
      <div className="progress-bar" style={{ width: `${share}%` }} />
    </div>
  );
  if (props.barOnly) return <div className={cx(`progress-${tone}`)}>{bar}</div>;
  return (
    <div className={cx('progress', `progress-${tone}`)}>
      <div className="progress-head">
        <span className="progress-label">{props.label}</span>
        <span>{props.valueText}</span>
      </div>
      {bar}
    </div>
  );
}

/** A figure ("248,500.00", 21.5) stays left to right in Arabic; a word ("28 Nov") follows the text. */
function isFigure(value: ReactNode): boolean {
  return (
    typeof value === 'number' || (typeof value === 'string' && /^[-+]?[\d.,\s%]+$/.test(value))
  );
}

/** A label, a large tabular figure with its unit, and an optional action and progress bar. */
export function KpiCard(props: {
  label: string;
  value: ReactNode;
  unit?: ReactNode;
  icon?: IconName;
  action?: ReactNode;
  progress?: { value: number; max?: number; valueText: string; tone?: MeterTone };
  className?: string;
}) {
  return (
    <section className={cx('card', 'kpi-card', props.className)} aria-label={props.label}>
      <div className="kpi-label">
        {props.icon && <Icon name={props.icon} size={18} />}
        <h2 className="h2">{props.label}</h2>
      </div>
      <div className="kpi-row">
        <div>
          <div className={cx('kpi-value', 'num', isFigure(props.value) && 'ltr')}>
            {props.value}
          </div>
          {props.unit && <div className="kpi-unit">{props.unit}</div>}
        </div>
        {props.action}
      </div>
      {props.progress && <ProgressMeter label={props.label} {...props.progress} barOnly />}
    </section>
  );
}

/** KPI cards in a row: 4 columns on desktop, 2 on tablet and phone, 1 when the space is very narrow. */
export function KpiStrip(props: { children: ReactNode; label?: string }) {
  return (
    <div className="kpi-strip-frame">
      <div className="kpi-strip" role={props.label ? 'group' : undefined} aria-label={props.label}>
        {props.children}
      </div>
    </div>
  );
}

/** One column of a ColumnChart: its label under it and its value in words above it. */
export type ChartColumn = {
  id: string;
  /** Under the column, e.g. "Oct". */
  label: string;
  /** The size (any unit); negative columns are drawn in the error tone. */
  value: number;
  /** The value as shown, e.g. "12,500.00". */
  valueText: string;
};

/**
 * Module 1 S7 (SAL-24): a small column chart, e.g. six months of income. A list of columns, each
 * with its label and value in words, so a screen reader reads the same as the picture; the
 * columns grow from the start side in right-to-left too (the months keep their reading order).
 */
/** "19,452.50" may wrap after a group separator on a narrow column, never inside a group. */
function breakableAtGroups(text: string): ReactNode {
  const parts = text.split(/(?<=[,٬])/);
  return parts.map((part, index) => (
    <Fragment key={index}>
      {part}
      {index < parts.length - 1 && <wbr />}
    </Fragment>
  ));
}

export function ColumnChart(props: { label: string; columns: ChartColumn[]; className?: string }) {
  // Positive columns grow up from the zero line, negative ones down from it; the zero line sits
  // where the largest of each leaves room for the other.
  const up = Math.max(0, ...props.columns.map((column) => column.value));
  const down = Math.max(0, ...props.columns.map((column) => -column.value));
  const range = up + down;
  const upShare = range > 0 ? (up / range) * 100 : 100;
  return (
    <ol className={cx('column-chart', props.className)} aria-label={props.label}>
      {props.columns.map((column) => {
        const negative = column.value < 0;
        const size = negative
          ? down > 0
            ? -column.value / down
            : 0
          : up > 0
            ? column.value / up
            : 0;
        const bar = (
          <span
            className={cx('column-chart-bar', negative && 'column-chart-negative')}
            style={{ blockSize: `${Math.round(size * 100)}%` }}
          />
        );
        return (
          <li key={column.id} className="column-chart-item">
            <span className="column-chart-value num ltr">
              {breakableAtGroups(column.valueText)}
            </span>
            <span
              className="column-chart-track"
              aria-hidden="true"
              style={{ gridTemplateRows: `${upShare}% ${100 - upShare}%` }}
            >
              <span className="column-chart-up">{!negative && bar}</span>
              <span className="column-chart-down">{negative && bar}</span>
            </span>
            <span className="column-chart-label">{column.label}</span>
          </li>
        );
      })}
    </ol>
  );
}
