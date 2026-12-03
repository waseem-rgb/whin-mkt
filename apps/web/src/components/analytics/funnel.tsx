'use client';

import { BarChart, Button, Card, PageHeader, SegmentedControl, SelectField, useToast } from '@whinora/whin-ui';
import { useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { formatNumber, type Grouping } from '@/i18n/format';
import { useI18n } from '@/i18n/i18n-provider';
import { downloadCsv, type FunnelReport, queryOf } from '@/lib/analytics';
import { api } from '@/lib/api-client';
import { useSourceLabel } from '../leads/lead-bits';
import { AnalyticsNav, RangeFields, useChannelLabel, useSourceText } from './analytics-bits';

type Filters = { from: string; to: string; brandId: string; campaignId: string; source: string; channel: string; country: string; cohort: 'week' | 'month' };

/**
 * M10-02: Analytics › Funnel. Page views → leads → MQL → SQL → won → paid (paid only with
 * WHIN-Finance linked), with conversion from the stage before, drop-off and the median time between
 * stages; filters for range, brand, campaign, lead source, channel and country; cohorts by the week
 * or month the leads came in. SQL and won come from WHIN-CRM when it is linked (WD-68).
 */
export function FunnelPage(props: { first: FunnelReport; grouping: Grouping }) {
  const { t } = useI18n();
  const toast = useToast();
  const sourceLabel = useSourceLabel();
  const channelLabel = useChannelLabel();
  const sourceText = useSourceText();
  const [report, setReport] = useState(props.first);
  const initial = props.first.filters;
  const [filters, setFilters] = useState<Filters>({ from: props.first.from, to: props.first.to, brandId: props.first.brandId ?? '', campaignId: initial.campaignId ?? '', source: initial.source ?? '', channel: initial.channel ?? '', country: initial.country ?? '', cohort: initial.cohort });
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function load(next: Filters) {
    setFilters(next);
    setBusy(true);
    const result = await api<FunnelReport>(`/v1/analytics/funnel?${queryOf(next)}`);
    setBusy(false);
    setFailed(!result.ok);
    if (result.ok) setReport(result.data);
  }

  async function exportCsv() {
    if (!(await downloadCsv(`/v1/analytics/funnel/export.csv?${queryOf(filters)}`, 'funnel.csv'))) toast.show({ tone: 'error', message: t('analytics.exportFailed') });
  }

  const stageName = (key: string) => t(`analytics.stage.${key}` as MessageKey);
  const count = (value: number | null) => (value === null ? '—' : formatNumber(value, props.grouping));
  const pct = (value: string | null) => (value === null ? '—' : t('analytics.percent', { value }));

  return (
    <div className="analytics-page">
      <PageHeader
        title={t('analytics.title')}
        subtitle={t('analytics.funnel.subtitle')}
        actions={
          <Button icon="export" onClick={() => void exportCsv()}>
            {t('analytics.export')}
          </Button>
        }
      />
      <AnalyticsNav current="funnel" />
      <Card title={t('analytics.filters')}>
        <div className="analytics-grid">
          <RangeFields from={filters.from} to={filters.to} brandId={filters.brandId} brands={report.brands} onChange={(next) => void load({ ...filters, ...next })} />
          <SelectField label={t('analytics.campaign')} value={filters.campaignId} options={[{ value: '', label: t('analytics.allCampaigns') }, ...report.options.campaigns.map((item) => ({ value: item.id, label: item.name }))]} onChange={(event) => void load({ ...filters, campaignId: event.target.value })} />
          <SelectField label={t('analytics.leadSource')} value={filters.source} options={[{ value: '', label: t('analytics.allSources') }, ...report.options.sources.map((item) => ({ value: item, label: sourceLabel(item) }))]} onChange={(event) => void load({ ...filters, source: event.target.value })} />
          <SelectField label={t('analytics.channelFilter')} value={filters.channel} options={[{ value: '', label: t('analytics.allChannels') }, ...report.options.channels.map((item) => ({ value: item, label: channelLabel(item) }))]} onChange={(event) => void load({ ...filters, channel: event.target.value })} />
          <SelectField label={t('analytics.country')} value={filters.country} options={[{ value: '', label: t('analytics.allCountries') }, ...report.options.countries.map((item) => ({ value: item, label: item }))]} onChange={(event) => void load({ ...filters, country: event.target.value })} />
        </div>
        <p className="muted" role="status" aria-live="polite">
          {busy ? t('analytics.loading') : t('analytics.cohort', { zone: report.timeZone })}
        </p>
        {failed && (
          <p className="field-error" role="alert">
            {t('analytics.failed')}
          </p>
        )}
        {report.visitorsFiltered && <p className="muted">{t('analytics.funnel.visitorsNotFiltered')}</p>}
        {report.crmConnected && <p className="muted">{t('analytics.funnel.crm')}</p>}
        {report.financeNote && <p className="field-error">{t('analytics.financeUnavailable')}</p>}
        {!report.paidStage && <p className="muted">{t('analytics.funnel.noPaid')}</p>}
      </Card>

      <Card title={t('analytics.funnel.stages')}>
        <BarChart
          label={t('analytics.funnel.chartLabel')}
          tableLabel={t('analytics.col.stage')}
          categories={report.stages.map((stage) => ({ id: stage.key, label: stageName(stage.key) }))}
          series={[{ id: 'count', label: t('analytics.col.count'), tone: 'brand', points: report.stages.map((stage) => ({ level: stage.level, valueText: count(stage.count) })) }]}
          highText={count(Math.max(0, ...report.stages.map((stage) => stage.count ?? 0)))}
          lowText={count(0)}
        />
        <div className="analytics-scroll">
          <table className="analytics-table">
            <caption className="sr-only">{t('analytics.funnel.stages')}</caption>
            <thead>
              <tr>
                <th scope="col">{t('analytics.col.stage')}</th>
                <th scope="col">{t('analytics.col.count')}</th>
                <th scope="col">{t('analytics.col.conversion')}</th>
                <th scope="col">{t('analytics.col.dropOff')}</th>
                <th scope="col">{t('analytics.col.medianDays')}</th>
                <th scope="col">{t('analytics.col.source')}</th>
              </tr>
            </thead>
            <tbody>
              {report.stages.map((stage) => (
                <tr key={stage.key}>
                  <th scope="row">{stageName(stage.key)}</th>
                  <td>{count(stage.count)}</td>
                  <td>{pct(stage.rate)}</td>
                  <td>{stage.dropOff === null ? '—' : count(stage.dropOff)}</td>
                  <td>{stage.medianDays === null ? '—' : t('analytics.days', { value: stage.medianDays })}</td>
                  <td>{sourceText(stage.source)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="muted">{t('analytics.funnel.overall', { value: report.overall ?? '—' })}</p>
        {report.stages
          .filter((stage) => (stage.skipped ?? 0) > 0)
          .map((stage) => (
            <p key={`skipped-${stage.key}`} className="muted">
              {t('analytics.funnel.skipped', { count: stage.skipped ?? 0, stage: stageName(stage.key) })}
            </p>
          ))}
      </Card>

      <Card
        title={t('analytics.funnel.cohorts')}
        actions={
          <SegmentedControl
            label={t('analytics.funnel.cohortBy')}
            value={filters.cohort}
            options={[
              { value: 'week', label: t('analytics.funnel.week') },
              { value: 'month', label: t('analytics.funnel.month') },
            ]}
            onChange={(cohort) => void load({ ...filters, cohort })}
          />
        }
      >
        {report.cohorts.length === 0 ? (
          <p className="muted">{t('analytics.funnel.noCohorts')}</p>
        ) : (
          <div className="analytics-scroll">
            <table className="analytics-table">
              <caption className="sr-only">{t('analytics.funnel.cohorts')}</caption>
              <thead>
                <tr>
                  <th scope="col">{filters.cohort === 'week' ? t('analytics.funnel.weekOf') : t('analytics.funnel.monthOf')}</th>
                  <th scope="col">{t('analytics.stage.leads')}</th>
                  <th scope="col">{t('analytics.stage.mqls')}</th>
                  <th scope="col">{t('analytics.stage.sqls')}</th>
                  <th scope="col">{t('analytics.stage.won')}</th>
                  {report.paidStage && <th scope="col">{t('analytics.stage.paid')}</th>}
                  <th scope="col">{t('analytics.col.wonRate')}</th>
                </tr>
              </thead>
              <tbody>
                {report.cohorts.map((item) => (
                  <tr key={item.period}>
                    <th scope="row" className="ltr">
                      {item.period}
                    </th>
                    <td>{count(item.leads)}</td>
                    <td>{count(item.mqls)}</td>
                    <td>{count(item.sqls)}</td>
                    <td>{count(item.won)}</td>
                    {report.paidStage && <td>{count(item.paid)}</td>}
                    <td>{pct(item.wonRate)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
