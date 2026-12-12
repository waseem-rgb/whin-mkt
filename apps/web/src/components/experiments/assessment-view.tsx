'use client';

import { StatusChip } from '@whinora/whin-ui';
import type { MessageKey } from '@/i18n/catalogue';
import { useI18n } from '@/i18n/i18n-provider';
import { type Assessment, keyPart } from '@/lib/experiments';

const TONE = { send_winner: 'success', keep_running: 'info', wait_for_end: 'info', stop_no_difference: 'neutral', check_setup: 'warning', guardrail_hurt: 'warning', no_data: 'neutral' } as const;
const pct = (value: number | null, digits = 1) => (value === null ? '–' : `${(Math.round(value * 10 ** (digits + 2)) / 10 ** digits).toFixed(digits)}%`);
const signed = (value: number | null) => (value === null ? '–' : `${value > 0 ? '+' : ''}${pct(value)}`);

/**
 * M27-03: what a test's numbers say, the same on every kind of test — the confidence (or the
 * probability to be best), the lift against the first version with its 95% interval, the guardrails
 * and the recommended action in plain words.
 */
export function AssessmentView(props: { assessment: Assessment; armName?: (label: string) => string; bandit?: boolean }) {
  const { t } = useI18n();
  const a = props.assessment;
  const name = (label: string) => props.armName?.(label) ?? label;
  const rec = a.recommendation;
  const recText = t(`experiments.rec.${keyPart(rec.code)}` as MessageKey, { label: name(String(rec.params.label ?? a.leader ?? '')), more: String(rec.params.more ?? '') });
  const confidence =
    a.confidence === null
      ? t('experiments.assess.noConfidence')
      : a.method === 'bayesian'
        ? t('experiments.assess.probBest', { label: name(a.leader ?? '—'), value: pct(a.confidence) })
        : t(a.method === 'sequential' ? 'experiments.assess.confidenceSeq' : 'experiments.assess.confidence', { value: pct(a.confidence) });
  return (
    <div className="experiments-assessment">
      <p className="experiments-assessment-line">
        <StatusChip tone={TONE[rec.code]}>{t(`experiments.recShort.${keyPart(rec.code)}` as MessageKey)}</StatusChip> <strong>{recText}</strong>
      </p>
      <ul className="experiments-facts">
        <li>
          {t('experiments.assess.method')}: {t(`experiments.method.${a.method}` as MessageKey)}
        </li>
        <li>{confidence}</li>
        {props.bandit && a.bayes && (
          <li>
            {t('experiments.bandit.probBest')}:{' '}
            {Object.keys(a.bayes.probBest)
              .map((label) => t('experiments.bandit.armLine', { label: name(label), best: pct(a.bayes!.probBest[label] ?? 0), loss: pct(a.bayes!.expectedLoss[label] ?? 0, 2) }))
              .join(' · ')}
          </li>
        )}
        {a.lift && (
          <li>
            {t('experiments.assess.lift', {
              arm: name(a.lift.arm),
              against: name(a.lift.against),
              relative: signed(a.lift.relative),
              diff: signed(a.lift.diff),
              low: signed(a.lift.low),
              high: signed(a.lift.high),
            })}
          </li>
        )}
        {a.guardrails.map((g) => (
          <li key={g.code} className={g.passed ? undefined : 'experiments-guard-failed'}>
            {t(g.passed ? 'experiments.guard.passed' : 'experiments.guard.failed')}: {t(`experiments.guard.${keyPart(g.code)}` as MessageKey, Object.fromEntries(Object.entries(g.params).map(([k, v]) => [k, typeof v === 'number' && k !== 'have' && k !== 'need' && k !== 'successes' && k !== 'needSuccesses' ? v.toFixed(2) : String(v)])))}
          </li>
        ))}
      </ul>
      {props.bandit && <p className="campaign-muted">{t('experiments.bandit.note')}</p>}
    </div>
  );
}
