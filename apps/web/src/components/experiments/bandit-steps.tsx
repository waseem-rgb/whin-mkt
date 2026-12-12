'use client';
// M27-04: a bandit's steps — the share each version or arm got at each wave or recompute (WD-386).
import { formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import type { BanditStep } from '@/lib/experiments';

export function BanditSteps({ steps, labels }: { steps: BanditStep[]; labels: string[] }) {
  const { t } = useI18n();
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (!steps.length) return null;
  const percent = (share: number | undefined) => (share === undefined ? '–' : `${Math.round(share * 100)}%`);
  return (
    <table className="experiments-table experiments-bandit">
      <caption className="campaign-muted">{t('experiments.bandit.steps')}</caption>
      <thead>
        <tr>
          <th scope="col">{t('experiments.bandit.step')}</th>
          {labels.map((label) => (
            <th key={label} scope="col" className="experiments-number">
              {label}
            </th>
          ))}
          <th scope="col">{t('experiments.bandit.at')}</th>
        </tr>
      </thead>
      <tbody>
        {steps.map((step) => (
          <tr key={step.step}>
            <th scope="row">{step.kind === 'final' ? t('experiments.bandit.final') : step.kind === 'wave' ? t('experiments.bandit.wave', { n: String(step.step) }) : t('experiments.bandit.recompute', { n: String(step.step) })}</th>
            {labels.map((label) => (
              <td key={label} className="experiments-number">
                {percent(step.shares[label])}
              </td>
            ))}
            <td>{formatDateTime(t, step.at, zone)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
