'use client';

import { Button, SelectField, TextField } from '@whinora/whin-ui';
import { useState } from 'react';
import { useI18n } from '@/i18n/i18n-provider';
import { type ApiProblem, api, fieldErrors } from '@/lib/api-client';
import type { SampleSize, SampleSizeInput } from '@/lib/experiments';

const START: SampleSizeInput = { baselinePct: '3', minLiftPct: '20', variants: '2', confidencePct: '95', powerPct: '80', dailyPeople: '' };

/**
 * M27-03: how many people a test needs. The API works it out (and refuses impossible inputs);
 * `onUse` hands the people per variant to a test form.
 */
export function SampleSizeCalculator(props: { variants?: number; onUse?: (perVariant: number) => void }) {
  const { t, locale } = useI18n();
  const [input, setInput] = useState<SampleSizeInput>({ ...START, variants: String(props.variants ?? 2) });
  const [result, setResult] = useState<SampleSize | null>(null);
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const [busy, setBusy] = useState(false);
  const errors = fieldErrors(problem);
  const number = (value: number) => new Intl.NumberFormat(locale).format(value);
  const set = (change: Partial<SampleSizeInput>) => {
    setInput((current) => ({ ...current, ...change }));
    setResult(null);
  };

  async function work() {
    setBusy(true);
    const toNumber = (value: string) => (value.trim() === '' ? null : Number(value.replace(',', '.')));
    const body = { baselinePct: toNumber(input.baselinePct), minLiftPct: toNumber(input.minLiftPct), variants: toNumber(input.variants), confidencePct: toNumber(input.confidencePct), powerPct: toNumber(input.powerPct), dailyPeople: toNumber(input.dailyPeople) };
    const answer = await api<SampleSize>('/v1/experiments/sample-size', { method: 'POST', body });
    setBusy(false);
    if (!answer.ok) {
      setProblem(answer.problem);
      setResult(null);
      return;
    }
    setProblem(null);
    setResult(answer.data);
  }

  return (
    <div className="experiments-calculator">
      <p className="experiments-muted">{t('experiments.calc.about')}</p>
      <div className="experiments-row">
        <TextField label={t('experiments.calc.baseline')} value={input.baselinePct} inputMode="decimal" required help={t('experiments.calc.baselineHelp')} onChange={(e) => set({ baselinePct: e.target.value })} error={errors.baselinePct} />
        <TextField label={t('experiments.calc.minLift')} value={input.minLiftPct} inputMode="decimal" required help={t('experiments.calc.minLiftHelp')} onChange={(e) => set({ minLiftPct: e.target.value })} error={errors.minLiftPct} />
        <SelectField label={t('experiments.calc.variants')} value={input.variants} options={['2', '3', '4', '5', '6', '7', '8', '9'].map((n) => ({ value: n, label: n }))} onChange={(e) => set({ variants: e.target.value })} error={errors.variants} />
      </div>
      <div className="experiments-row">
        <SelectField label={t('experiments.calc.confidence')} value={input.confidencePct} options={['90', '95', '99'].map((n) => ({ value: n, label: `${n}%` }))} onChange={(e) => set({ confidencePct: e.target.value })} error={errors.confidencePct} />
        <SelectField label={t('experiments.calc.power')} value={input.powerPct} options={['80', '90'].map((n) => ({ value: n, label: `${n}%` }))} onChange={(e) => set({ powerPct: e.target.value })} error={errors.powerPct} />
        <TextField label={t('experiments.calc.daily')} value={input.dailyPeople} inputMode="numeric" help={t('experiments.calc.dailyHelp')} onChange={(e) => set({ dailyPeople: e.target.value })} error={errors.dailyPeople} />
      </div>
      <div className="experiments-actions">
        <Button variant="primary" loading={busy} onClick={() => void work()}>
          {t('experiments.calc.work')}
        </Button>
        {problem && !Object.keys(errors).length && <span role="alert">{problem.message}</span>}
      </div>
      {result && (
        <div className="experiments-result" role="status">
          <p>
            <strong>{t('experiments.calc.perVariant', { n: number(result.perVariant) })}</strong> {t('experiments.calc.total', { n: number(result.total) })}
            {result.days !== null && ` ${t('experiments.calc.days', { n: number(result.days) })}`}
          </p>
          {Number(input.variants) > 2 && <p className="experiments-muted">{t('experiments.calc.corrected', { alpha: (result.alphaPerComparison * 100).toFixed(2) })}</p>}
          {props.onUse && (
            <Button variant="outline" onClick={() => props.onUse!(result.perVariant)}>
              {t('experiments.calc.use')}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
