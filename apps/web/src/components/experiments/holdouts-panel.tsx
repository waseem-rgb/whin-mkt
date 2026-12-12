'use client';
// M27-05: always-on holdout groups — one company-wide and one per brand (company:edit to change), and
// what each period shows: people and buyers in the holdout and in the rest, the purchase rate, revenue
// per person, the difference with its 95% interval and the lift (WD-387). The API decides who may do what.

import { Button, Card, CheckboxField, EmptyState, ErrorState, Skeleton, StatusChip, TextField, useToast } from '@whinora/whin-ui';
import { useCallback, useEffect, useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDate } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { type ApiProblem, api, fieldErrors } from '@/lib/api-client';
import type { Holdout, HoldoutPeriod, HoldoutsPage } from '@/lib/experiments';

const pct = (value: number | null, digits = 1) => (value === null ? '–' : `${(Math.round(value * 10 ** (digits + 2)) / 10 ** digits).toFixed(digits)}%`);
const signed = (value: number) => `${value > 0 ? '+' : ''}${pct(value)}`;
const VERDICT_TONE = { proven: 'success', no_proof: 'neutral', negative: 'warning', not_enough: 'neutral' } as const;

export function HoldoutsPanel() {
  const { t } = useI18n();
  const [page, setPage] = useState<HoldoutsPage | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(async () => {
    const answer = await api<HoldoutsPage>('/v1/experiments/holdouts');
    if (!answer.ok) return setFailed(true);
    setFailed(false);
    setPage(answer.data);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  if (failed) return <ErrorState title={t('experiments.loadFailed')} />;
  if (!page) return <Skeleton lines={4} />;
  return (
    <div className="experiments-stack">
      <p className="experiments-muted">{t('experiments.holdouts.intro')}</p>
      {page.items.map((item) => (
        <HoldoutCard key={item.brandId ?? 'company'} item={item} page={page} onSaved={setPage} />
      ))}
    </div>
  );
}

function HoldoutCard({ item, page, onSaved }: { item: Holdout; page: HoldoutsPage; onSaved: (page: HoldoutsPage) => void }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const [enabled, setEnabled] = useState(item.enabled);
  const [share, setShare] = useState(String(item.share));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const errors = fieldErrors(problem);
  const title = item.scope === 'company' ? t('experiments.holdouts.company') : t('experiments.holdouts.brand', { brand: item.brandName ?? '' });
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const number = (value: number) => new Intl.NumberFormat(locale).format(value);
  const money = (value: number | null) => (value === null ? '–' : new Intl.NumberFormat(locale, { style: 'currency', currency: page.currency, maximumFractionDigits: 2 }).format(value));

  async function save() {
    setBusy(true);
    setProblem(null);
    const path = item.scope === 'company' ? '/v1/experiments/holdouts/company' : `/v1/experiments/holdouts/brands/${item.brandId}`;
    const answer = await api<HoldoutsPage>(path, { method: 'PUT', body: { enabled, share: share.trim() } });
    setBusy(false);
    if (!answer.ok) return setProblem(answer.problem);
    toast.show({ tone: 'success', message: t('experiments.holdouts.saved') });
    onSaved(answer.data);
  }

  return (
    <Card title={title} titleAs="h2">
      <p className="experiments-assessment-line">
        <StatusChip tone={item.enabled ? 'success' : 'neutral'}>{t(item.enabled ? 'experiments.holdouts.on' : 'experiments.holdouts.off')}</StatusChip>{' '}
        {item.enabled && item.since ? t('experiments.holdouts.since', { share: String(item.share), date: formatDate(t, item.since, zone) }) : t('experiments.holdouts.offText')}
      </p>
      {page.can.edit && (
        <div className="experiments-row">
          <CheckboxField label={t('experiments.holdouts.enabled')} checked={enabled} disabled={busy} onChange={(e) => setEnabled(e.target.checked)} />
          <TextField label={t('experiments.holdouts.share')} value={share} inputMode="decimal" help={t('experiments.holdouts.shareHelp', { min: String(page.limits.min), max: String(page.limits.max) })} onChange={(e) => setShare(e.target.value)} error={errors.share} />
          <Button variant="primary" onClick={() => void save()} disabled={busy}>
            {t('experiments.holdouts.save')}
          </Button>
        </div>
      )}
      {problem && !problem.fields.length && <p role="alert" className="experiments-alert">{problem.message}</p>}
      {item.periods.length === 0 ? (
        <EmptyState title={t('experiments.holdouts.noPeriods')} text={t('experiments.holdouts.noPeriodsText')} />
      ) : (
        item.periods.map((period) => <PeriodView key={period.id} period={period} number={number} money={money} zone={zone} />)
      )}
      {(item.olderPeriods ?? 0) > 0 && <p className="experiments-muted">{t('experiments.holdouts.olderPeriods', { count: String(item.olderPeriods) })}</p>}
    </Card>
  );
}

function PeriodView({ period, number, money, zone }: { period: HoldoutPeriod; number: (n: number) => string; money: (n: number | null) => string; zone: string }) {
  const { t } = useI18n();
  const when = period.endedAt
    ? t('experiments.holdouts.periodClosed', { from: formatDate(t, period.startedAt, zone), to: formatDate(t, period.endedAt, zone), share: String(period.share) })
    : t('experiments.holdouts.periodOpen', { from: formatDate(t, period.startedAt, zone), share: String(period.share) });
  const verdict =
    period.verdict === 'not_enough'
      ? t('experiments.holdouts.notEnough', {
          people: number(Math.max(period.missing?.holdoutPeople ?? 0, period.missing?.restPeople ?? 0)),
          buyers: number(Math.max(period.missing?.holdoutBuyers ?? 0, period.missing?.restBuyers ?? 0)),
        })
      : t(`experiments.holdouts.verdict.${period.verdict === 'no_proof' ? 'noProof' : period.verdict}` as MessageKey);
  return (
    <section className="experiments-stack" aria-label={when}>
      <h3 className="h3">{when}</h3>
      <table className="experiments-table">
        <thead>
          <tr>
            <th scope="col">{t('experiments.holdouts.group')}</th>
            <th scope="col" className="experiments-number">{t('experiments.holdouts.people')}</th>
            <th scope="col" className="experiments-number">{t('experiments.holdouts.buyers')}</th>
            <th scope="col" className="experiments-number">{t('experiments.holdouts.rate')}</th>
            <th scope="col" className="experiments-number">{t('experiments.holdouts.revenuePerPerson')}</th>
          </tr>
        </thead>
        <tbody>
          {(['holdout', 'rest'] as const).map((side) => (
            <tr key={side}>
              <th scope="row">{t(side === 'holdout' ? 'experiments.holdouts.inHoldout' : 'experiments.holdouts.rest')}</th>
              <td className="experiments-number">{number(period[side].people)}</td>
              <td className="experiments-number">{number(period[side].buyers)}</td>
              <td className="experiments-number">{pct(period[side].rate, 2)}</td>
              <td className="experiments-number">{money(period[side].revenuePerPerson)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="experiments-assessment-line">
        <StatusChip tone={VERDICT_TONE[period.verdict]}>{t(`experiments.holdouts.chip.${period.verdict === 'no_proof' ? 'noProof' : period.verdict === 'not_enough' ? 'notEnough' : period.verdict}` as MessageKey)}</StatusChip> <strong>{verdict}</strong>
      </p>
      {period.difference && (
        <p className="experiments-muted">
          {t('experiments.holdouts.difference', { diff: signed(period.difference.diff), low: signed(period.difference.low), high: signed(period.difference.high), lift: period.lift === null ? '–' : signed(period.lift) })}
        </p>
      )}
    </section>
  );
}
