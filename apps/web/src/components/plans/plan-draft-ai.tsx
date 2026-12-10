'use client';

import { Button, Card, DataGrid, DateField, ErrorState, type GridColumn, PageHeader, SegmentedControl, SelectField, Skeleton, StatusChip, TextAreaField, TextField, useToast } from '@whinora/whin-ui';
import { AiChip } from '@whinora/whin-ui/mkt';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type ReactNode, useState } from 'react';
import { formatDate } from '@/i18n/dates';
import { amountDigits, type Grouping } from '@/i18n/format';
import type { MessageKey } from '@/i18n/catalogue';
import { useI18n } from '@/i18n/i18n-provider';
import { api, fieldErrors } from '@/lib/api-client';
import { channelKey, keyPart, metricKey } from '@/lib/plans';
import { Money, PeriodText } from './plan-editors';

type Period = { startsOn: string; endsOn: string };
/** "Replan with AI": the plan sent back that the new draft will replace (archived when it is used). */
export type Replacing = { id: string; name: string; metric: string; target: string; budget: string; periodType: string; startsOn: string; endsOn: string; brandId: string | null; note: string | null };
type Season = { id: string; name: string; kind: string; startsOn: string; endsOn: string; approximate: boolean; used: boolean };
type DraftLine = { period: string; campaignName: string; channel: string; amount: string };
export type PlanDraftView = {
  id: string;
  status: 'proposed' | 'used' | 'dismissed';
  request: { goal: { metric: string; target: string }; budget: string; currency: string; startsOn: string; endsOn: string; country: string; brandName: string | null };
  draft: {
    name: string;
    channelMix: { channel: string; percent: string }[];
    lines: DraftLine[];
    campaigns: { name: string; startsOn: string; endsOn: string; channels: string[]; season: string | null }[];
    calendar: { weekOf: string; campaigns: string[] }[];
    expectedResults: { metric: string; low: string; high: string; reason: string }[];
    seasonsUsed: string[];
  };
  explanation: string;
  confidence: string;
  reasons: string[];
  seasons: Season[];
  warnings: { code: string }[];
};

const GOAL_METRICS = ['leads', 'mqls', 'sqls', 'won_deals', 'revenue'] as const;

/**
 * M03-05: "Draft a plan with AI" — goal, budget, period (next fiscal quarter by default), the
 * company's country (read only), brand and notes → the Strategist agent's draft, reviewed in an AI
 * chip (confidence and reasons), with the channel mix, lines, campaigns, calendar, expected results
 * and the seasons used (approximate dates labelled). "Use this draft" creates a Draft plan; the
 * person sends it for approval from the plan. Dismiss creates nothing.
 */
export function PlanDraftAi(props: { currency: string; country: string; brands: { id: string; name: string }[]; brandRequired: boolean; periods?: { quarter: Period | null; year: Period | null }; replacing?: Replacing | null; grouping: Grouping; initial?: PlanDraftView | null }) {
  const from = props.replacing ?? null;
  const { t } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const [metric, setMetric] = useState<string>(from && (GOAL_METRICS as readonly string[]).includes(from.metric) ? from.metric : 'leads');
  const [target, setTarget] = useState(from?.target ?? '');
  const [budget, setBudget] = useState(from?.budget ?? '');
  // Replanning keeps the old plan's exact period (as Custom dates).
  const [periodType, setPeriodType] = useState(from ? 'custom' : 'quarter');
  const [startsOn, setStartsOn] = useState(from?.startsOn ?? '');
  const [endsOn, setEndsOn] = useState(from?.endsOn ?? '');
  const [brandId, setBrandId] = useState(from?.brandId ?? (props.brandRequired ? (props.brands[0]?.id ?? '') : ''));
  const [notes, setNotes] = useState(from?.note ? t('strategy.replan.notes', { note: from.note }).slice(0, 500) : '');
  // The period the agent will plan for (the next fiscal quarter, or the fiscal year it starts in).
  const suggested = periodType === 'year' ? (props.periods?.year ?? null) : periodType === 'quarter' ? (props.periods?.quarter ?? null) : null;
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<'draft' | 'use' | 'dismiss' | null>(null);
  const [draft, setDraft] = useState<PlanDraftView | null>(props.initial ?? null);
  const [problem, setProblem] = useState<string | null>(null);

  async function ask() {
    setBusy('draft');
    setProblem(null);
    setErrors({});
    const body = {
      goal: { metric, target: target.trim() },
      budget: budget.trim(),
      periodType,
      ...(periodType === 'custom' && { startsOn, endsOn }),
      ...(brandId && { brandId }),
      ...(notes.trim() && { notes: notes.trim() }),
    };
    const result = await api<PlanDraftView>('/v1/plans/draft', { method: 'POST', body });
    setBusy(null);
    if (!result.ok) {
      setErrors(fieldErrors(result.problem));
      setProblem(result.problem.message || t('strategy.failed'));
      return;
    }
    setDraft(result.data);
  }

  async function decide(action: 'use' | 'dismiss') {
    if (!draft) return;
    setBusy(action);
    const result = await api<{ planId: string } & PlanDraftView>(`/v1/plans/drafts/${draft.id}/${action}`, { method: 'POST', body: action === 'use' && from ? { replacePlanId: from.id } : {} });
    setBusy(null);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    if (action === 'use') {
      toast.show({ tone: 'success', message: from ? t('strategy.replan.done', { name: from.name }) : t('strategy.used') });
      router.push(`/plan/${result.data.planId}`);
    } else {
      toast.show({ tone: 'info', message: t('strategy.dismissed') });
      setDraft(null);
    }
  }

  const money = (value: string) => <Money value={value} currency={props.currency} grouping={props.grouping} />;
  const date = (value: string) => formatDate(t, `${value}T12:00:00Z`, 'UTC');
  const resultText = (metricCode: string, value: string) => (metricCode === 'revenue' ? money(value) : <bdi className="num">{value}</bdi>);
  const valueText = (metricCode: string, value: string) => {
    let digits = value;
    try {
      digits = amountDigits(value, props.currency, props.grouping).replace(/\.00$/, '');
    } catch {
      /* shown as given */
    }
    return metricCode === 'revenue' ? `${props.currency} ${digits}` : digits;
  };

  return (
    <>
      <PageHeader linkAs={Link} title={t('strategy.title')} subtitle={t('strategy.subtitle')} breadcrumbs={[{ label: t('planning.listTitle'), href: '/plan' }, { label: t('strategy.title') }]} />
      {from && (
        <p className="plan-banner" role="note">
          {t('strategy.replan.banner', { name: from.name })}
        </p>
      )}
      {!draft && (
        <Card className="plan-draft-form">
          <div className="plan-editor">
            <div className="plan-row plan-row-top">
              <SelectField label={t('strategy.field.metric')} value={metric} options={GOAL_METRICS.map((item) => ({ value: item, label: t(metricKey(item)) }))} error={errors['goal.metric']} onChange={(e) => setMetric(e.target.value)} />
              <TextField label={t('strategy.field.target')} value={target} inputMode="decimal" dir="ltr" required error={errors['goal.target']} onChange={(e) => setTarget(e.target.value)} />
              <TextField label={t('strategy.field.budget', { currency: props.currency })} value={budget} inputMode="decimal" dir="ltr" required error={errors.budget} onChange={(e) => setBudget(e.target.value)} />
            </div>
            <SegmentedControl
              label={t('planning.field.periodType')}
              value={periodType}
              options={[
                { value: 'quarter', label: t('planning.period.quarter') },
                { value: 'year', label: t('planning.period.year') },
                { value: 'custom', label: t('planning.period.custom') },
              ]}
              onChange={setPeriodType}
            />
            {periodType === 'custom' ? (
              <div className="plan-row plan-row-top">
                <DateField label={t('planning.field.startsOn')} value={startsOn} required error={errors.startsOn} onChange={(e) => setStartsOn(e.target.value)} />
                <DateField label={t('planning.field.endsOn')} value={endsOn} min={startsOn} required error={errors.endsOn} onChange={(e) => setEndsOn(e.target.value)} />
              </div>
            ) : (
              <p className="plan-muted">
                {t('planning.field.periodFromFiscal')}{' '}
                {suggested && (
                  <strong>
                    <PeriodText startsOn={suggested.startsOn} endsOn={suggested.endsOn} />
                  </strong>
                )}
              </p>
            )}
            <div className="plan-row plan-row-top">
              <TextField label={t('strategy.field.country')} value={props.country} readOnly dir="ltr" />
              {(props.brands.length > 1 || props.brandRequired) && (
                <SelectField
                  label={t('planning.col.brand')}
                  value={brandId}
                  placeholder={props.brandRequired ? undefined : t('planning.allBrands')}
                  options={props.brands.map((brand) => ({ value: brand.id, label: brand.name }))}
                  error={errors.brandId}
                  onChange={(e) => setBrandId(e.target.value)}
                />
              )}
            </div>
            <TextAreaField label={t('strategy.field.notes')} help={t('strategy.field.notesHelp')} value={notes} maxLength={500} error={errors.notes} onChange={(e) => setNotes(e.target.value)} />
            <div className="plan-actions-row plan-save-row">
              <Button variant="primary" icon="ai" loading={busy === 'draft'} onClick={() => void ask()}>
                {t('strategy.action.draft')}
              </Button>
            </div>
            {busy === 'draft' && (
              <div role="status">
                <p className="plan-muted">{t('strategy.drafting')}</p>
                <Skeleton lines={4} />
              </div>
            )}
            {problem && <ErrorState title={t('strategy.failed')} text={problem} />}
          </div>
        </Card>
      )}
      {draft && (
        <div className="plan-draft-review">
          <AiChip
            title={t('strategy.review.chip')}
            confidence={draft.confidence}
            reasons={[...draft.reasons, ...draft.warnings.map((warning) => t(`strategy.warning.${keyPart(warning.code)}` as MessageKey))]}
            reasonsOpen
            labels={{ level: { high: t('copilot.chip.level.high'), medium: t('copilot.chip.level.medium'), low: t('copilot.chip.level.low') }, why: t('copilot.chip.why') }}
          >
            <p className="plan-strong">
              <bdi>{draft.draft.name}</bdi>
            </p>
            <p className="plan-muted">
              {money(draft.request.budget)} · <PeriodText startsOn={draft.request.startsOn} endsOn={draft.request.endsOn} /> · {t(metricKey(draft.request.goal.metric))} {resultText(draft.request.goal.metric, draft.request.goal.target)}
            </p>
            {draft.explanation && <p>{draft.explanation}</p>}
          </AiChip>
          <div className="plan-draft-grid">
            <Card title={t('strategy.mix')}>
              <ul className="plan-draft-mix">
                {draft.draft.channelMix.map((item) => (
                  <li key={item.channel}>
                    <span>{t(channelKey(item.channel))}</span>
                    <span className="plan-draft-bar" aria-hidden="true">
                      <span style={{ inlineSize: `${Math.min(100, Number(item.percent))}%` }} />
                    </span>
                    <bdi className="num">{item.percent} %</bdi>
                  </li>
                ))}
              </ul>
            </Card>
            <Card title={t('strategy.results')}>
              <ul className="plan-draft-list">
                {draft.draft.expectedResults.map((result) => (
                  <li key={result.metric}>
                    <span className="plan-strong">{t(metricKey(result.metric))}: </span>
                    <bdi className="num">{t('strategy.range', { low: valueText(result.metric, result.low), high: valueText(result.metric, result.high) })}</bdi>
                    <p className="plan-muted">{result.reason}</p>
                  </li>
                ))}
              </ul>
            </Card>
            <Card title={t('strategy.seasons')}>
              {draft.seasons.length === 0 ? (
                <p className="plan-muted">{t('strategy.seasonsNone')}</p>
              ) : (
                <ul className="plan-draft-list">
                  {draft.seasons.map((season) => (
                    <li key={`${season.id}-${season.startsOn}`}>
                      <span className="plan-strong">{season.name}</span> · {season.startsOn === season.endsOn ? date(season.startsOn) : <PeriodText startsOn={season.startsOn} endsOn={season.endsOn} />}{' '}
                      <StatusChip tone={season.used ? 'success' : 'neutral'}>{t(season.used ? 'strategy.season.used' : 'strategy.season.notUsed')}</StatusChip>{' '}
                      {season.approximate && <StatusChip tone="warning">{t('strategy.season.approximate')}</StatusChip>}
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
          <Card title={t('strategy.campaigns')}>
            <ul className="plan-draft-list">
              {draft.draft.campaigns.map((campaign) => (
                <li key={campaign.name}>
                  <span className="plan-strong">
                    <bdi>{campaign.name}</bdi>
                  </span>{' '}
                  · <PeriodText startsOn={campaign.startsOn} endsOn={campaign.endsOn} /> · {campaign.channels.map((channel) => t(channelKey(channel))).join(', ')}
                </li>
              ))}
            </ul>
          </Card>
          <Card title={t('strategy.lines')}>
            <DataGrid
              label={t('strategy.lines')}
              columns={
                [
                  { id: 'period', header: t('spend.col.quarter'), value: (row) => row.period, mobile: 'subtitle' },
                  { id: 'campaign', header: t('spend.col.line'), value: (row) => row.campaignName, render: (row) => <bdi>{row.campaignName}</bdi>, mobile: 'title', pinned: true },
                  { id: 'channel', header: t('spend.col.channel'), value: (row) => t(channelKey(row.channel)), mobile: true },
                  { id: 'amount', header: t('spend.col.budget'), value: (row) => row.amount, render: (row) => money(row.amount), align: 'end', mobile: true },
                ] satisfies GridColumn<DraftLine & { key: string }>[]
              }
              rows={draft.draft.lines.map((line, index) => ({ ...line, key: `${index}` }))}
              rowKey={(row) => row.key}
              rowLabel={(row) => row.campaignName}
              total={draft.draft.lines.length}
            />
          </Card>
          <Card title={t('strategy.calendar')}>
            <ul className="plan-draft-list plan-draft-calendar">
              {draft.draft.calendar.map((week, index) => (
                <li key={`${week.weekOf}-${index}`}>
                  <span className="plan-strong">{t('strategy.week', { date: date(week.weekOf) })}</span>: {week.campaigns.map((name) => <bdi key={name}>{name}</bdi>).reduce<ReactNode[]>((all, item, i) => (i ? [...all, ', ', item] : [item]), [])}
                </li>
              ))}
            </ul>
          </Card>
          <Card>
            <p className="plan-muted">{t('strategy.nextStep')}</p>
            {draft.status === 'proposed' ? (
              <div className="plan-actions-row plan-save-row">
                <Button variant="tertiary" onClick={() => void decide('dismiss')} disabled={busy !== null}>
                  {t('strategy.dismiss')}
                </Button>
                <Button variant="primary" icon="check" loading={busy === 'use'} onClick={() => void decide('use')}>
                  {t('strategy.use')}
                </Button>
              </div>
            ) : (
              <Button onClick={() => setDraft(null)}>{t('strategy.again')}</Button>
            )}
          </Card>
        </div>
      )}
    </>
  );
}
