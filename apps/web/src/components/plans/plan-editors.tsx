'use client';

import { Amount, Button, DateField, IconButton, ProgressMeter, SelectField, StatusChip, TextField } from '@whinora/whin-ui';
import type { ReactNode } from 'react';
import { formatDate } from '@/i18n/dates';
import { amountDigits, formatNumber, type Grouping } from '@/i18n/format';
import { useI18n } from '@/i18n/i18n-provider';
import type { Translate } from '@/i18n/translate';
import { CHANNELS, type Channel, channelKey, COUNT_METRICS, fitToTotal, type Goal, isMoney, isNegative, isZero, type Line, METRICS, type Metric, metricKey, negate, type Progress, type Quarter, remainingOf, sourceKey, sum } from '@/lib/plans';

// M03-01, M03-02: the goals editor, goal progress, and the budget split editor (quarters ×
// channels, campaign slot lines, live "remaining to allocate" that must reach 0).

/** Money as the company writes it (lakh grouping for India), currency code always shown. */
export function Money(props: { value: string; currency: string; grouping: Grouping }) {
  let digits: string;
  try {
    digits = amountDigits(props.value, props.currency, props.grouping);
  } catch {
    digits = props.value;
  }
  return <Amount value={digits} currency={props.currency} />;
}

/** "1 Apr 2026 – 31 Mar 2027" (dates are calendar days: no time-zone shift). */
export function PeriodText(props: { startsOn: string; endsOn: string }) {
  const { t } = useI18n();
  return <>{t('planning.periodRange', { from: formatDate(t, `${props.startsOn}T12:00:00Z`, 'UTC'), to: formatDate(t, `${props.endsOn}T12:00:00Z`, 'UTC') })}</>;
}

/** A goal's target as text: counts grouped, revenue as money, ROI as a percentage. */
export function useTargetText(currency: string, grouping: Grouping) {
  const { t } = useI18n();
  return (metric: Metric, value: string): string => {
    if (metric === 'revenue') {
      try {
        return `${currency} ${amountDigits(value, currency, grouping)}`;
      } catch {
        return `${currency} ${value}`;
      }
    }
    if (metric === 'roi') return t('planning.percent', { value });
    const whole = Number.parseFloat(value);
    return Number.isFinite(whole) ? formatNumber(whole, grouping, COUNT_METRICS.includes(metric) ? 0 : value.includes('.') ? 2 : 0) : value;
  };
}

export function goalName(t: Translate, goal: Pick<Goal, 'metric' | 'label'>): string {
  return goal.metric === 'custom' ? (goal.label ?? t(metricKey('custom'))) : t(metricKey(goal.metric));
}

/** One goal with its progress bar and where the figure comes from. */
export function GoalProgress(props: { goal: Goal; progress: Progress | null; currency: string; grouping: Grouping }) {
  const { t } = useI18n();
  const text = useTargetText(props.currency, props.grouping);
  const { goal, progress } = props;
  const measured = progress?.value ?? null;
  const percent = progress?.percent ?? 0;
  return (
    <div className="plan-goal">
      <div className="plan-goal-head">
        <strong>{goalName(t, goal)}</strong>
        <span className="plan-muted">{t('planning.goal.by', { date: formatDate(t, `${goal.targetDate}T12:00:00Z`, 'UTC') })}</span>
      </div>
      {measured === null ? (
        <p className="plan-muted">{t('planning.goal.notMeasured', { target: text(goal.metric, goal.target) })}</p>
      ) : (
        <ProgressMeter
          label={t('planning.goal.now')}
          value={Math.max(0, Math.min(percent, 100))}
          valueText={t('planning.goal.progress', { value: text(goal.metric, measured), target: text(goal.metric, goal.target), percent: String(percent) })}
          tone={percent >= 100 ? 'success' : 'brand'}
        />
      )}
      {progress && <p className="plan-source">{t(sourceKey(progress.source))}</p>}
    </div>
  );
}

const blankGoal = (endsOn: string): Goal => ({ metric: 'leads', label: null, target: '', targetDate: endsOn, brandId: null, channel: null });

/** Goals: metric, target (whole number, amount or %), target date. */
export function GoalsEditor(props: { goals: Goal[]; onChange: (goals: Goal[]) => void; startsOn: string; endsOn: string; currency: string; errors?: Record<string, string> }) {
  const { t } = useI18n();
  const set = (index: number, change: Partial<Goal>) => props.onChange(props.goals.map((goal, i) => (i === index ? { ...goal, ...change } : goal)));
  return (
    <div className="plan-editor">
      {props.goals.map((goal, index) => (
        <div className="plan-row" key={index} role="group" aria-label={t('planning.goal.row', { n: String(index + 1) })}>
          <SelectField
            label={t('planning.goal.metric')}
            value={goal.metric}
            options={METRICS.map((metric) => ({ value: metric, label: t(metricKey(metric)) }))}
            onChange={(e) => set(index, { metric: e.target.value as Metric, label: e.target.value === 'custom' ? (goal.label ?? '') : null })}
          />
          {goal.metric === 'custom' && <TextField label={t('planning.goal.label')} value={goal.label ?? ''} maxLength={120} required error={props.errors?.[`goals.${index}.label`]} onChange={(e) => set(index, { label: e.target.value })} />}
          <TextField
            label={goal.metric === 'revenue' ? t('planning.goal.targetMoney', { currency: props.currency }) : goal.metric === 'roi' ? t('planning.goal.targetPercent') : t('planning.goal.target')}
            value={goal.target}
            inputMode="decimal"
            dir="ltr"
            required
            error={props.errors?.[`goals.${index}.target`]}
            onChange={(e) => set(index, { target: e.target.value.trim() })}
          />
          <DateField label={t('planning.goal.targetDate')} value={goal.targetDate} min={props.startsOn} max={props.endsOn} error={props.errors?.[`goals.${index}.targetDate`]} onChange={(e) => set(index, { targetDate: e.target.value })} />
          <IconButton icon="delete" label={t('planning.goal.remove')} onClick={() => props.onChange(props.goals.filter((_, i) => i !== index))} />
        </div>
      ))}
      <div>
        <Button icon="add" onClick={() => props.onChange([...props.goals, blankGoal(props.endsOn)])}>
          {t('planning.goal.add')}
        </Button>
      </div>
    </div>
  );
}

/** "Remaining to allocate": must reach exactly 0 before the plan can be submitted. */
export function RemainingToAllocate(props: { total: string; lines: Line[]; currency: string; grouping: Grouping; onFit?: () => void }) {
  const { t } = useI18n();
  const remaining = remainingOf(props.total, props.lines);
  const done = isZero(remaining);
  const over = isNegative(remaining);
  const allocated = sum(props.lines.map((line) => line.amount));
  const money = (value: string) => `${props.currency} ${amountDigits(value, props.currency, props.grouping)}`;
  return (
    <div className={`plan-remaining${done ? ' done' : over ? ' over' : ''}`} role="status" aria-live="polite">
      <span>{over ? t('planning.budget.over') : t('planning.budget.remaining')}</span>
      <strong>
        <Money value={over ? negate(remaining) : remaining} currency={props.currency} grouping={props.grouping} />
      </strong>
      {done ? <StatusChip tone="success">{t('planning.budget.reconciled')}</StatusChip> : <StatusChip tone={over ? 'error' : 'warning'}>{t('planning.budget.notReconciled')}</StatusChip>}
      {!done && isMoney(props.total) && (
        <p className="plan-remaining-help">
          {t(over ? 'planning.budget.overHelp' : 'planning.budget.underHelp', { lines: money(allocated), total: money(props.total) })}
        </p>
      )}
      {!done && props.onFit && isMoney(props.total) && !isZero(allocated) && (
        <Button size="sm" icon="refresh" onClick={props.onFit}>
          {t('planning.budget.fit')}
        </Button>
      )}
    </div>
  );
}

/** Quarters × channels with row and column totals (exact sums). */
export function SplitGrid(props: { quarters: Quarter[]; lines: Line[]; total: string; currency: string; grouping: Grouping }) {
  const { t } = useI18n();
  const used = CHANNELS.filter((channel) => props.lines.some((line) => line.channel === channel));
  const cell = (quarter: string | null, channel: Channel | null): ReactNode => {
    const amount = sum(props.lines.filter((line) => (quarter === null || line.period === quarter) && (channel === null || line.channel === channel)).map((line) => line.amount));
    return isZero(amount) ? <span className="plan-muted">—</span> : <Money value={amount} currency={props.currency} grouping={props.grouping} />;
  };
  return (
    <div className="plan-grid-wrap">
      <table className="plan-grid">
        <caption>{t('planning.budget.gridCaption')}</caption>
        <thead>
          <tr>
            <th scope="col">{t('planning.budget.quarter')}</th>
            {used.map((channel) => (
              <th scope="col" className="num" key={channel}>
                {t(channelKey(channel))}
              </th>
            ))}
            <th scope="col" className="num">
              {t('planning.budget.total')}
            </th>
          </tr>
        </thead>
        <tbody>
          {props.quarters.map((quarter) => (
            <tr key={quarter.label}>
              <th scope="row">
                {quarter.label}
                <span className="plan-muted plan-quarter-dates">
                  <PeriodText startsOn={quarter.startsOn} endsOn={quarter.endsOn} />
                </span>
              </th>
              {used.map((channel) => (
                <td className="num" key={channel}>
                  {cell(quarter.label, channel)}
                </td>
              ))}
              <td className="num plan-strong">{cell(quarter.label, null)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row">{t('planning.budget.total')}</th>
            {used.map((channel) => (
              <td className="num" key={channel}>
                {cell(null, channel)}
              </td>
            ))}
            <td className="num plan-strong">{cell(null, null)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

/** The split editor: total, tax note, campaign slot lines; live remaining to allocate. */
export function BudgetSplitEditor(props: {
  total: string;
  taxNote: string;
  taxLabel: string;
  lines: Line[];
  quarters: Quarter[];
  currency: string;
  grouping: Grouping;
  onChange: (change: { total?: string; taxNote?: string; lines?: Line[] }) => void;
  errors?: Record<string, string>;
}) {
  const { t } = useI18n();
  const set = (index: number, change: Partial<Line>) => props.onChange({ lines: props.lines.map((line, i) => (i === index ? { ...line, ...change } : line)) });
  const add = () => props.onChange({ lines: [...props.lines, { period: props.quarters[0]?.label ?? 'Q1', campaignName: '', channel: 'email', amount: '' }] });
  return (
    <div className="plan-editor">
      <div className="plan-row plan-row-top">
        <TextField
          label={t('planning.field.total', { currency: props.currency })}
          value={props.total}
          inputMode="decimal"
          dir="ltr"
          required
          error={props.errors?.total ?? (props.total && !isMoney(props.total) ? t('planning.error.money') : undefined)}
          onChange={(e) => props.onChange({ total: e.target.value.trim() })}
        />
        <TextField label={t('planning.field.taxNote')} value={props.taxNote} maxLength={120} placeholder={t('planning.taxDefault', { tax: props.taxLabel })} help={t('planning.field.taxNoteHelp')} onChange={(e) => props.onChange({ taxNote: e.target.value })} />
      </div>
      <RemainingToAllocate total={props.total} lines={props.lines} currency={props.currency} grouping={props.grouping} onFit={() => props.onChange({ lines: fitToTotal(props.total, props.lines) })} />
      {props.lines.map((line, index) => (
        <div className="plan-row" key={index} role="group" aria-label={t('planning.budget.line', { n: String(index + 1) })}>
          <SelectField label={t('planning.budget.quarter')} value={line.period} options={props.quarters.map((quarter) => ({ value: quarter.label, label: quarter.label }))} onChange={(e) => set(index, { period: e.target.value })} />
          <TextField label={t('planning.budget.campaign')} value={line.campaignName} maxLength={120} required error={props.errors?.[`lines.${index}.campaignName`]} onChange={(e) => set(index, { campaignName: e.target.value })} />
          <SelectField label={t('planning.budget.channel')} value={line.channel} options={CHANNELS.map((channel) => ({ value: channel, label: t(channelKey(channel)) }))} onChange={(e) => set(index, { channel: e.target.value as Channel })} />
          <TextField
            label={t('planning.budget.amount', { currency: props.currency })}
            value={line.amount}
            inputMode="decimal"
            dir="ltr"
            required
            error={props.errors?.[`lines.${index}.amount`] ?? (line.amount && !isMoney(line.amount) ? t('planning.error.money') : undefined)}
            onChange={(e) => set(index, { amount: e.target.value.trim() })}
          />
          <IconButton icon="delete" label={t('planning.budget.remove')} onClick={() => props.onChange({ lines: props.lines.filter((_, i) => i !== index) })} />
        </div>
      ))}
      <div className="plan-actions-row">
        <Button icon="add" onClick={add}>
          {t('planning.budget.add')}
        </Button>
        {(() => {
          const remaining = remainingOf(props.total, props.lines);
          return !isZero(remaining) && !isNegative(remaining) && props.lines.length > 0 ? (
            <Button
              onClick={() => {
                const last = props.lines.length - 1;
                set(last, { amount: sum([props.lines[last]!.amount || '0', remaining]) });
              }}
            >
              {t('planning.budget.fillLast')}
            </Button>
          ) : null;
        })()}
      </div>
    </div>
  );
}

/** The lines as a read-only table. */
export function LinesTable(props: { lines: Line[]; currency: string; grouping: Grouping }) {
  const { t } = useI18n();
  if (!props.lines.length) return <p className="plan-muted">{t('planning.budget.noLines')}</p>;
  return (
    <div className="plan-grid-wrap">
      <table className="plan-grid plan-lines">
        <caption>{t('planning.budget.linesCaption')}</caption>
        <thead>
          <tr>
            <th scope="col">{t('planning.budget.quarter')}</th>
            <th scope="col">{t('planning.budget.campaign')}</th>
            <th scope="col">{t('planning.budget.channel')}</th>
            <th scope="col" className="num">
              {t('planning.budget.amountShort')}
            </th>
          </tr>
        </thead>
        <tbody>
          {props.lines.map((line, index) => (
            <tr key={line.id ?? index}>
              <td data-label={t('planning.budget.quarter')}>{line.period}</td>
              <td data-label={t('planning.budget.campaign')}>
                <bdi>{line.campaignName}</bdi>
                <span className="plan-muted plan-slot">{t('planning.budget.slotEmpty')}</span>
              </td>
              <td data-label={t('planning.budget.channel')}>{t(channelKey(line.channel))}</td>
              <td className="num" data-label={t('planning.budget.amountShort')}>
                <Money value={line.amount} currency={props.currency} grouping={props.grouping} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
