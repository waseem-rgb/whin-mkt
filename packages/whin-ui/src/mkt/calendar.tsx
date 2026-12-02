'use client';

import { type DragEvent, type ReactNode, useState } from 'react';
import { Button } from '../components/buttons';
import { cx } from '../cx';
import type { Hue } from '../icons';

/**
 * M04-03: WHIN-MKT's marketing calendar grid (month or week). Days run in rows of seven; campaign
 * spans sit as bars across each row; items (activities) sit in their first day (and again at the
 * start of each row while they continue). Every entry is a button (Enter opens it, so the page can
 * offer buttons to move it: the keyboard alternative to dragging). Draggable entries can be dropped
 * on another day (`onMove`). Day marks (holidays, clashes) are text, never colour alone.
 */
export type CalendarEntry = {
  id: string;
  label: string;
  /** Shown before the label (e.g. the time). */
  prefix?: string;
  startsOn: string;
  endsOn: string;
  hue?: Hue;
  draggable?: boolean;
  /** Read by screen readers after the label (channel, campaign, status…). */
  description?: string;
  /** Marked (e.g. part of a clash). */
  flagged?: boolean;
};

export type CalendarDay = {
  /** Holidays, seasons: short text chips under the day number. */
  marks?: { id: string; text: string; title?: string }[];
  /** A note shown in the day (e.g. "Clash: 3 emails"). */
  alert?: string;
  /** The week this day is in has no activity. */
  quiet?: boolean;
};

export type CalendarGridProps = {
  label: string;
  variant?: 'month' | 'week';
  /** Consecutive ISO days, a multiple of seven. */
  days: string[];
  /** The seven weekday names, in the order of `days`. */
  weekdays: string[];
  today: string;
  /** Days outside the month being shown are dimmed. */
  outside?: (date: string) => boolean;
  dayNumber: (date: string) => string;
  /** The full, spoken day ("Monday 7 December 2026"). */
  dayLabel: (date: string) => string;
  spans?: CalendarEntry[];
  items: CalendarEntry[];
  dayInfo?: (date: string) => CalendarDay | undefined;
  onOpen: (entry: CalendarEntry, kind: 'span' | 'item') => void;
  onMove?: (entry: CalendarEntry, kind: 'span' | 'item', date: string) => void;
  /** "+{n} more" (week cells show everything). */
  moreLabel?: (n: number) => string;
  /** Spoken hint on draggable entries ("Drag to another day, or open it to move it"). */
  dragHint?: string;
  /** Week view: what goes in a day without items ("Nothing planned"). */
  emptyDay?: ReactNode;
};

const MONTH_LIMIT = 3;

export function CalendarGrid(props: CalendarGridProps) {
  const variant = props.variant ?? 'month';
  const [over, setOver] = useState<string | null>(null);
  const weeks: string[][] = [];
  for (let i = 0; i < props.days.length; i += 7) weeks.push(props.days.slice(i, i + 7));
  const all = [...(props.spans ?? []).map((entry) => ({ entry, kind: 'span' as const })), ...props.items.map((entry) => ({ entry, kind: 'item' as const }))];

  function start(event: DragEvent<HTMLButtonElement>, kind: 'span' | 'item', entry: CalendarEntry) {
    event.dataTransfer.setData('text/plain', `${kind}:${entry.id}`);
    event.dataTransfer.effectAllowed = 'move';
  }
  function drop(event: DragEvent<HTMLDivElement>, date: string) {
    event.preventDefault();
    setOver(null);
    const [kind, id] = event.dataTransfer.getData('text/plain').split(/:(.+)/);
    const found = all.find((one) => one.kind === kind && one.entry.id === id);
    if (found && props.onMove) props.onMove(found.entry, found.kind, date);
  }

  const button = (entry: CalendarEntry, kind: "span" | "item", extra?: { className?: string; style?: Record<string, string | number>; continued?: boolean }) => (
    <button
      key={`${kind}-${entry.id}`}
      type="button"
      className={cx("mkt-cal-entry", `mkt-cal-${kind}`, entry.hue && `hue-${entry.hue}`, entry.flagged && "is-flagged", extra?.className)}
      style={extra?.style}
      draggable={Boolean(entry.draggable && props.onMove)}
      onDragStart={(event) => start(event, kind, entry)}
      onClick={() => props.onOpen(entry, kind)}
      aria-description={[entry.description, entry.draggable && props.onMove ? props.dragHint : undefined].filter(Boolean).join('. ') || undefined}
      title={[entry.prefix, entry.label, entry.description].filter(Boolean).join(' · ')}
    >
      {entry.prefix && !extra?.continued && <span className="mkt-cal-prefix num ltr">{entry.prefix}</span>}
      <bdi className="mkt-cal-label">{entry.label}</bdi>
    </button>
  );

  return (
    <div className={cx('mkt-cal', `mkt-cal-${variant}`)} role="group" aria-label={props.label}>
      <div className="mkt-cal-head" aria-hidden="true">
        {props.weekdays.map((name, i) => (
          <div key={i} className="mkt-cal-weekday">
            {name}
          </div>
        ))}
      </div>
      {weeks.map((week) => {
        const first = week[0]!;
        const last = week[6]!;
        const spans = (props.spans ?? []).filter((span) => span.startsOn <= last && span.endsOn >= first);
        return (
          <div key={first} className="mkt-cal-row">
            {spans.length > 0 && (
              <div className="mkt-cal-spans">
                {spans.map((span) => {
                  const from = Math.max(0, week.indexOf(span.startsOn < first ? first : span.startsOn));
                  const toIndex = week.indexOf(span.endsOn > last ? last : span.endsOn);
                  const to = toIndex < 0 ? 6 : toIndex;
                  return button(span, 'span', {
                    className: cx(span.startsOn < first && "continues-before", span.endsOn > last && "continues-after"),
                    style: { gridColumn: `${from + 1} / ${to + 2}` },
                  });
                })}
              </div>
            )}
            <div className="mkt-cal-days">
              {week.map((date) => {
                const info = props.dayInfo?.(date);
                const items = props.items.filter((item) => item.startsOn === date || (date === first && item.startsOn < date && item.endsOn >= date));
                const shown = variant === 'month' ? items.slice(0, MONTH_LIMIT) : items;
                return (
                  <div
                    key={date}
                    className={cx("mkt-cal-day", props.outside?.(date) && "is-outside", date === props.today && "is-today", info?.alert && "is-alert", info?.quiet && "is-quiet", over === date && "is-drop")}
                    role="group"
                    aria-label={props.dayLabel(date)}
                    aria-current={date === props.today ? 'date' : undefined}
                    data-date={date}
                    onDragOver={props.onMove ? (event) => { event.preventDefault(); setOver(date); } : undefined}
                    onDragLeave={props.onMove ? () => setOver((current) => (current === date ? null : current)) : undefined}
                    onDrop={props.onMove ? (event) => drop(event, date) : undefined}
                  >
                    <div className="mkt-cal-daynum num">
                      {variant === "week" && <span className="mkt-cal-weekday-inline">{props.weekdays[week.indexOf(date)]}</span>}
                      {props.dayNumber(date)}
                    </div>
                    {info?.marks?.map((mark) => (
                      <span key={mark.id} className="mkt-cal-mark" title={mark.title}>
                        {mark.text}
                      </span>
                    ))}
                    {info?.alert && <span className="mkt-cal-alert">{info.alert}</span>}
                    {shown.map((item) => button(item, "item", { className: item.startsOn < date ? "continues-before" : undefined, continued: item.startsOn < date }))}
                    {items.length > shown.length && props.moreLabel && <span className="mkt-cal-more">{props.moreLabel(items.length - shown.length)}</span>}
                    {variant === 'week' && items.length === 0 && props.emptyDay}
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** M04-02: a value shown read-only with a Copy button (UTM tags, a tracked link). */
export function CopyValue(props: { label: string; value: string; copyLabel: string; copiedLabel: string; failedLabel: string; onCopied?: (ok: boolean) => void }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  async function copy() {
    try {
      await navigator.clipboard.writeText(props.value);
      setState('copied');
      props.onCopied?.(true);
    } catch {
      setState('failed');
      props.onCopied?.(false);
    }
  }
  return (
    <div className="mkt-copy">
      <span className="mkt-copy-label">{props.label}</span>
      <code className="mkt-copy-value ltr">{props.value}</code>
      <Button size="sm" icon="copy" className="mkt-copy-button" onClick={() => void copy()} aria-label={`${props.copyLabel}: ${props.label}`}>
        {state === 'copied' ? props.copiedLabel : state === 'failed' ? props.failedLabel : props.copyLabel}
      </Button>
      <span className="sr-only" aria-live="polite">
        {state === 'copied' ? props.copiedLabel : state === 'failed' ? props.failedLabel : ''}
      </span>
    </div>
  );
}
