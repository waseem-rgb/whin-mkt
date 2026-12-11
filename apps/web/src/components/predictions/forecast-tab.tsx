'use client';

import { Amount, Button, Card, DataGrid, EmptyState, FactList, KpiCard, KpiStrip, SelectField, StatusChip, TextField } from '@whinora/whin-ui';
import { useCallback, useEffect, useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { amountDigits, formatNumber, type Grouping } from '@/i18n/format';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';
import { type CampaignForecast, type RevenueForecast, refusalKey } from '@/lib/predictions';

type Named = { id: string; name: string };
const CHANNELS = ['email', 'whatsapp', 'sms', 'push'] as const;

/**
 * M24-04: the company's monthly revenue forecast (this quarter and next, with an 80% range and the
 * 3-month holdout against "same as last month"), and a campaign forecast from past sends.
 */
export function ForecastTab(props: { grouping: Grouping; canCampaign: boolean }) {
  const { t } = useI18n();
  const [forecast, setForecast] = useState<RevenueForecast | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    void api<RevenueForecast>('/v1/predictions/forecast').then((result) => (result.ok ? setForecast(result.data) : setFailed(true)));
  }, []);

  const money = (amount: string, currency: string) => <Amount value={amountDigits(amount, currency, props.grouping)} currency={currency} />;
  const range = (low: string, high: string, currency: string) =>
    t('predict.forecast.range', { low: `${currency} ${amountDigits(low, currency, props.grouping)}`, high: `${currency} ${amountDigits(high, currency, props.grouping)}` });

  if (failed) return <EmptyState title={t('predict.loadFailed')} />;
  if (!forecast) return <p className="muted">{t('predict.forecast.loading')}</p>;
  const { currency } = forecast;
  return (
    <div className="predict-stack">
      <Card title={t('predict.forecast.title')} titleAs="h2" icon="reports">
        <p className="muted">{t('predict.forecast.about')}</p>
        {forecast.outcome === 'refused' ? (
          <p>
            <StatusChip tone="warning">{t('predict.outcome.refused')}</StatusChip> <bdi>{t(refusalKey(forecast.refusal.code) as MessageKey, { have: forecast.refusal.have, need: forecast.refusal.need })}</bdi>
          </p>
        ) : (
          <>
            <KpiStrip>
              <KpiCard label={t('predict.forecast.thisQuarter', { quarter: forecast.quarters.this.quarter })} value={money(forecast.quarters.this.total, currency)} unit={range(forecast.quarters.this.low, forecast.quarters.this.high, currency)} />
              <KpiCard label={t('predict.forecast.soFar')} value={money(forecast.quarters.this.actual, currency)} unit={t('predict.forecast.restText', { rest: `${currency} ${amountDigits(forecast.quarters.this.rest, currency, props.grouping)}` })} />
              <KpiCard label={t('predict.forecast.nextQuarter', { quarter: forecast.quarters.next.quarter })} value={money(forecast.quarters.next.total, currency)} unit={range(forecast.quarters.next.low, forecast.quarters.next.high, currency)} />
            </KpiStrip>
            <FactList
              facts={[
                { id: 'method', label: t('predict.forecast.method'), value: t(`predict.forecast.method.${forecast.method === 'holt_winters' ? 'holtWinters' : 'holt'}` as MessageKey, { months: forecast.params.months }) },
                {
                  id: 'holdout',
                  label: t('predict.holdout.title'),
                  value: forecast.holdout
                    ? forecast.holdout.mape === null
                      ? t('predict.forecast.noRevenueToCheck')
                      : t('predict.forecast.holdoutText', { mape: formatNumber(forecast.holdout.mape, props.grouping, 1), naive: formatNumber(forecast.holdout.naiveMape ?? 0, props.grouping, 1) })
                    : t('predict.forecast.notChecked'),
                },
              ]}
            />
            <DataGrid
              label={t('predict.forecast.months')}
              rows={forecast.forecast}
              rowKey={(row) => row.month}
              columns={[
                { id: 'month', header: t('predict.col.month'), value: (row) => row.month, render: (row) => <bdi className="num">{row.month}</bdi>, mobile: 'title' },
                { id: 'value', header: t('predict.forecast.expected'), value: (row) => Number(row.value), render: (row) => money(row.value, currency), align: 'end', mobile: true },
                { id: 'range', header: t('predict.forecast.rangeCol'), value: (row) => Number(row.low), render: (row) => range(row.low, row.high, currency), mobile: 'subtitle' },
              ]}
            />
            {forecast.holdout && (
              <DataGrid
                label={t('predict.forecast.checkTable')}
                rows={forecast.holdout.rows}
                rowKey={(row) => row.month}
                columns={[
                  { id: 'month', header: t('predict.col.month'), value: (row) => row.month, render: (row) => <bdi className="num">{row.month}</bdi>, mobile: 'title' },
                  { id: 'actual', header: t('predict.forecast.actual'), value: (row) => Number(row.actual), render: (row) => money(row.actual, currency), align: 'end', mobile: true },
                  { id: 'forecast', header: t('predict.forecast.forecastCol'), value: (row) => Number(row.forecast), render: (row) => money(row.forecast, currency), align: 'end', mobile: 'subtitle' },
                  { id: 'naive', header: t('predict.forecast.naiveCol'), value: (row) => Number(row.naive), render: (row) => money(row.naive, currency), align: 'end', desktopOnly: true },
                ]}
              />
            )}
          </>
        )}
      </Card>
      {props.canCampaign && <CampaignForecastCard grouping={props.grouping} />}
    </div>
  );
}

function CampaignForecastCard(props: { grouping: Grouping }) {
  const { t } = useI18n();
  const [channel, setChannel] = useState<(typeof CHANNELS)[number]>('email');
  const [segments, setSegments] = useState<Named[]>([]);
  const [segmentId, setSegmentId] = useState('');
  const [audience, setAudience] = useState('');
  const [answer, setAnswer] = useState<CampaignForecast | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void Promise.all([api<{ items: Named[] }>('/v1/segments'), api<{ items: Named[] }>('/v1/lists')]).then(([a, b]) => setSegments([...(a.ok ? a.data.items : []), ...(b.ok ? b.data.items : [])]));
  }, []);

  const run = useCallback(async () => {
    setBusy(true);
    setProblem(null);
    const query = new URLSearchParams({ channel, ...(segmentId ? { segmentId } : { audience }) });
    const result = await api<CampaignForecast>(`/v1/predictions/forecast/campaign?${query.toString()}`);
    setBusy(false);
    if (!result.ok) return setProblem(result.problem.fields[0]?.message ?? result.problem.message);
    setAnswer(result.data);
  }, [channel, segmentId, audience]);

  const money = (amount: string, currency: string) => `${currency} ${amountDigits(amount, currency, props.grouping)}`;
  return (
    <Card title={t('predict.campaign.title')} titleAs="h2" icon="announce">
      <p className="muted">{t('predict.campaign.about')}</p>
      <div className="predict-grid">
        <SelectField label={t('predict.campaign.channel')} value={channel} options={CHANNELS.map((one) => ({ value: one, label: t(`predict.channel.${one}` as MessageKey) }))} onChange={(event) => setChannel(event.target.value as (typeof CHANNELS)[number])} />
        <SelectField label={t('predict.campaign.segment')} value={segmentId} placeholder={t('predict.campaign.typeNumber')} options={segments.map((one) => ({ value: one.id, label: one.name }))} onChange={(event) => setSegmentId(event.target.value)} />
        {!segmentId && <TextField label={t('predict.campaign.audience')} value={audience} inputMode="numeric" onChange={(event) => setAudience(event.target.value.replace(/\D/g, ''))} />}
      </div>
      <Button variant="primary" loading={busy} disabled={!segmentId && !audience} onClick={() => void run()}>
        {t('predict.campaign.run')}
      </Button>
      {problem && (
        <p role="alert" className="field-error">
          {problem}
        </p>
      )}
      {answer &&
        (answer.outcome === 'refused' ? (
          <p>
            <StatusChip tone="warning">{t('predict.outcome.refused')}</StatusChip> <bdi>{t(refusalKey(answer.refusal.code) as MessageKey, { have: answer.refusal.have, need: answer.refusal.need })}</bdi>
          </p>
        ) : (
          <FactList
            facts={[
              { id: 'revenue', label: t('predict.campaign.expected'), value: t('predict.campaign.expectedText', { revenue: money(answer.revenue, answer.currency), low: money(answer.low, answer.currency), high: money(answer.high, answer.currency), audience: formatNumber(answer.audience, props.grouping) }) },
              { id: 'basis', label: t('predict.campaign.basis'), value: t('predict.campaign.basisText', { sends: answer.basis.sends, recipients: formatNumber(answer.basis.recipients, props.grouping), days: answer.windowDays }) },
              { id: 'check', label: t('predict.holdout.title'), value: answer.basis.mape === null ? t('predict.campaign.notChecked') : t('predict.campaign.checkText', { judged: answer.basis.checked, mape: formatNumber(answer.basis.mape, props.grouping, 1) }) },
            ]}
          />
        ))}
    </Card>
  );
}
