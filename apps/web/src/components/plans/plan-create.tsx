'use client';

import { Button, Card, DateField, FactList, PageHeader, SegmentedControl, SelectField, Stepper, TextField, useToast } from '@whinora/whin-ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { Grouping } from '@/i18n/format';
import { useI18n } from '@/i18n/i18n-provider';
import { api, fieldErrors } from '@/lib/api-client';
import { COUNT_METRICS, type Goal, isMoney, isZero, type Line, type Plan, type Quarter, remainingOf } from '@/lib/plans';
import { BudgetSplitEditor, GoalsEditor, goalName, Money, PeriodText, SplitGrid, useTargetText } from './plan-editors';

export type PlanDefaults = { periodType: 'year' | 'quarter' | 'custom'; startsOn: string; endsOn: string; quarters: Quarter[]; currency: string; taxLabel: string; fiscalYearStartMonth: number };

const pad = (n: number) => String(n).padStart(2, '0');
/** The fiscal quarters a period overlaps (as the API counts them: Q1 starts the fiscal year). */
export function quartersFor(startsOn: string, endsOn: string, fiscalStart: number): Quarter[] {
  const quarters: Quarter[] = [];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startsOn) || !/^\d{4}-\d{2}-\d{2}$/.test(endsOn) || endsOn < startsOn) return quarters;
  let [year, month] = startsOn.split('-').map(Number) as [number, number];
  for (let guard = 0; guard < 12; guard += 1) {
    const offset = (month - fiscalStart + 12) % 12;
    const index = Math.floor(offset / 3);
    const startMonthAbs = year * 12 + (month - 1) - (offset % 3);
    const start = `${Math.floor(startMonthAbs / 12)}-${pad((startMonthAbs % 12) + 1)}-01`;
    const endAbs = startMonthAbs + 3;
    const end = new Date(Date.UTC(Math.floor(endAbs / 12), endAbs % 12, 1) - 86_400_000).toISOString().slice(0, 10);
    if (start > endsOn) break;
    const label = `Q${index + 1}`;
    if (!quarters.some((quarter) => quarter.label === label)) quarters.push({ label, startsOn: start, endsOn: end });
    year = Math.floor(endAbs / 12);
    month = (endAbs % 12) + 1;
  }
  return quarters;
}

/** M03-01: guided create — Period → Goals → Budget → Review (handbook: at most 4 steps). */
export function PlanCreate(props: { defaults: Record<'year' | 'quarter', PlanDefaults>; brands: { id: string; name: string }[]; brandRequired: boolean; grouping: Grouping }) {
  const { t } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const [step, setStep] = useState(0);
  const [name, setName] = useState('');
  const [brandId, setBrandId] = useState(props.brandRequired ? (props.brands[0]?.id ?? '') : '');
  const [periodType, setPeriodType] = useState<'year' | 'quarter' | 'custom'>('year');
  const [startsOn, setStartsOn] = useState(props.defaults.year.startsOn);
  const [endsOn, setEndsOn] = useState(props.defaults.year.endsOn);
  const [goals, setGoals] = useState<Goal[]>([{ metric: 'leads', label: null, target: '', targetDate: props.defaults.year.endsOn, brandId: null, channel: null }]);
  const [split, setSplit] = useState<{ total: string; taxNote: string; lines: Line[] }>({ total: '', taxNote: '', lines: [] });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const { currency, taxLabel, fiscalYearStartMonth } = props.defaults.year;
  const quarters = quartersFor(startsOn, endsOn, fiscalYearStartMonth);
  const text = useTargetText(currency, props.grouping);

  function choosePeriod(type: 'year' | 'quarter' | 'custom') {
    setPeriodType(type);
    const chosen = props.defaults[type === 'custom' ? 'quarter' : type];
    setStartsOn(chosen.startsOn);
    setEndsOn(chosen.endsOn);
    setGoals((list) => list.map((goal) => ({ ...goal, targetDate: chosen.endsOn })));
    setSplit((current) => ({ ...current, lines: current.lines.map((line) => ({ ...line, period: quartersFor(chosen.startsOn, chosen.endsOn, fiscalYearStartMonth)[0]?.label ?? line.period })) }));
  }

  const goalProblems = goals.some((goal) => !goal.target || (goal.metric === 'custom' && !goal.label?.trim()) || (COUNT_METRICS.includes(goal.metric) && !/^\d+$/.test(goal.target)));
  const canNext = [
    Boolean(name.trim()) && isMoney(split.total) && Boolean(startsOn && endsOn) && (!props.brandRequired || Boolean(brandId)),
    goals.length > 0 && !goalProblems,
    split.lines.length > 0 && split.lines.every((line) => line.campaignName.trim() && isMoney(line.amount)),
    true,
  ][step];
  const reconciled = isMoney(split.total) && isZero(remainingOf(split.total, split.lines));

  async function create(submit: boolean) {
    setBusy(true);
    const body = { name: name.trim(), brandId: brandId || null, periodType, startsOn, endsOn, total: split.total, taxNote: split.taxNote, goals, lines: split.lines };
    const result = await api<Plan>('/v1/plans', { method: 'POST', body });
    if (!result.ok) {
      setBusy(false);
      const fields = fieldErrors(result.problem);
      setErrors(fields);
      const first = Object.keys(fields)[0] ?? '';
      setStep(first.startsWith('goals') ? 1 : first.startsWith('lines') ? 2 : 0);
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    if (submit) {
      const sent = await api<Plan>(`/v1/plans/${result.data.id}/submit`, { method: 'POST', body: {} });
      toast.show(sent.ok ? { tone: 'success', message: t('planning.toast.submitted') } : { tone: 'error', message: sent.problem.message });
    } else {
      toast.show({ tone: 'success', message: t('planning.toast.created') });
    }
    router.push(`/plan/${result.data.id}`);
  }

  const steps = [
    { id: 'period', label: t('planning.step.period') },
    { id: 'goals', label: t('planning.step.goals') },
    { id: 'budget', label: t('planning.step.budget') },
    { id: 'review', label: t('planning.step.review') },
  ];

  return (
    <>
      <PageHeader linkAs={Link} title={t('planning.newPlan')} breadcrumbs={[{ label: t('planning.listTitle'), href: '/plan' }, { label: t('planning.newPlan') }]} />
      <Stepper label={t('planning.stepsLabel')} steps={steps} current={step} className="plan-stepper" />
      <Card title={steps[step]!.label}>
        {step === 0 && (
          <div className="plan-editor">
            <TextField label={t('planning.field.name')} value={name} required maxLength={120} placeholder={t('planning.field.namePlaceholder')} error={errors.name} onChange={(e) => setName(e.target.value)} />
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
            <SegmentedControl
              label={t('planning.field.periodType')}
              value={periodType}
              options={[
                { value: 'year', label: t('planning.period.year') },
                { value: 'quarter', label: t('planning.period.quarter') },
                { value: 'custom', label: t('planning.period.custom') },
              ]}
              onChange={choosePeriod}
            />
            {periodType === 'custom' ? (
              <div className="plan-row plan-row-top">
                <DateField label={t('planning.field.startsOn')} value={startsOn} required error={errors.startsOn} onChange={(e) => setStartsOn(e.target.value)} />
                <DateField label={t('planning.field.endsOn')} value={endsOn} min={startsOn} required error={errors.endsOn} onChange={(e) => setEndsOn(e.target.value)} />
              </div>
            ) : (
              <p className="plan-muted">
                {t('planning.field.periodFromFiscal')} <strong><PeriodText startsOn={startsOn} endsOn={endsOn} /></strong>
              </p>
            )}
            <div className="plan-row plan-row-top">
              <TextField
                label={t('planning.field.total', { currency })}
                value={split.total}
                inputMode="decimal"
                dir="ltr"
                required
                error={errors.total ?? (split.total && !isMoney(split.total) ? t('planning.error.money') : undefined)}
                onChange={(e) => setSplit((current) => ({ ...current, total: e.target.value.trim() }))}
              />
              <TextField label={t('planning.field.taxNote')} value={split.taxNote} maxLength={120} placeholder={t('planning.taxDefault', { tax: taxLabel })} help={t('planning.field.taxNoteHelp')} onChange={(e) => setSplit((current) => ({ ...current, taxNote: e.target.value }))} />
            </div>
          </div>
        )}
        {step === 1 && <GoalsEditor goals={goals} onChange={setGoals} startsOn={startsOn} endsOn={endsOn} currency={currency} errors={errors} />}
        {step === 2 && (
          <>
            <BudgetSplitEditor total={split.total} taxNote={split.taxNote} taxLabel={taxLabel} lines={split.lines} quarters={quarters} currency={currency} grouping={props.grouping} errors={errors} onChange={(change) => setSplit((current) => ({ ...current, ...change }))} />
            <SplitGrid quarters={quarters} lines={split.lines} total={split.total} currency={currency} grouping={props.grouping} />
          </>
        )}
        {step === 3 && (
          <>
            <FactList
              facts={[
                { id: 'name', label: t('planning.field.name'), value: name },
                { id: 'brand', label: t('planning.col.brand'), value: props.brands.find((brand) => brand.id === brandId)?.name ?? t('planning.allBrands') },
                { id: 'period', label: t('planning.col.period'), value: <PeriodText startsOn={startsOn} endsOn={endsOn} /> },
                { id: 'total', label: t('planning.col.total'), value: isMoney(split.total) ? <Money value={split.total} currency={currency} grouping={props.grouping} /> : '' },
                { id: 'tax', label: t('planning.field.taxNote'), value: split.taxNote || t('planning.taxDefault', { tax: taxLabel }) },
                { id: 'goals', label: t('planning.step.goals'), value: goals.map((goal) => `${goalName(t, goal)}: ${text(goal.metric, goal.target || '0')}`).join(' · ') },
              ]}
            />
            <SplitGrid quarters={quarters} lines={split.lines} total={split.total} currency={currency} grouping={props.grouping} />
            {!reconciled && <p className="plan-banner" role="note">{t('planning.review.notReconciled')}</p>}
          </>
        )}
        <div className="plan-actions-row plan-save-row">
          {step > 0 && (
            <Button icon="back" onClick={() => setStep(step - 1)}>
              {t('planning.back')}
            </Button>
          )}
          {step < 3 ? (
            <Button variant="primary" disabled={!canNext} onClick={() => setStep(step + 1)}>
              {t('planning.next')}
            </Button>
          ) : (
            <>
              <Button disabled={busy} onClick={() => void create(false)}>
                {t('planning.action.saveDraft')}
              </Button>
              <Button variant="primary" icon="submit" disabled={busy || !reconciled} onClick={() => void create(true)}>
                {t('planning.action.createSubmit')}
              </Button>
            </>
          )}
        </div>
      </Card>
    </>
  );
}
