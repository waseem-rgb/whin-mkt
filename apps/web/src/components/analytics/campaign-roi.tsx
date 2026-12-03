'use client';

import { Amount, Button, Card, KpiCard, KpiStrip, PageHeader, useToast } from '@whinora/whin-ui';
import Link from 'next/link';
import { useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { amountDigits, type Grouping } from '@/i18n/format';
import { useI18n } from '@/i18n/i18n-provider';
import { type CampaignRoiReport, type CampaignRoiTable, downloadCsv, type Model, queryOf } from '@/lib/analytics';
import { api } from '@/lib/api-client';
import { AnalyticsBarChart, AnalyticsNav, ModelField, RangeFields, useKeyLabel, useModelLabel, useSourceText, keyPart } from './analytics-bits';

type Filters = { from: string; to: string; brandId: string; model: Model };

/**
 * M10-03: Analytics › Campaign ROI. Per campaign: budget and spend, leads, MQL, SQL, won deals and
 * revenue credited by the chosen attribution model, ROI and ROAS. One table per currency. Spend
 * comes from WHIN-MKT's spend records; revenue from Won amounts, or WHIN-Finance's paid invoices
 * when it is linked; the page says which.
 */
export function CampaignRoiPage(props: { first: CampaignRoiReport; grouping: Grouping }) {
  const { t } = useI18n();
  const toast = useToast();
  const modelLabel = useModelLabel();
  const sourceText = useSourceText();
  const [report, setReport] = useState(props.first);
  const [filters, setFilters] = useState<Filters>({ from: props.first.from, to: props.first.to, brandId: props.first.brandId ?? '', model: props.first.model });
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function load(next: Filters) {
    setFilters(next);
    setBusy(true);
    const result = await api<CampaignRoiReport>(`/v1/analytics/roi?${queryOf(next)}`);
    setBusy(false);
    setFailed(!result.ok);
    if (result.ok) setReport(result.data);
  }

  async function exportCsv() {
    if (!(await downloadCsv(`/v1/analytics/roi/export.csv?${queryOf(filters)}`, 'campaign-roi.csv'))) toast.show({ tone: 'error', message: t('analytics.exportFailed') });
  }

  const main = report.tables.find((table) => table.currency === report.companyCurrency) ?? report.tables[0];
  const money = (value: string | undefined, currency: string) => <Amount value={amountDigits(value ?? '0', currency, props.grouping)} currency={currency} />;
  // MF-1: without budget:view the API sends no amounts; the page says so, as Home does.
  const moneyVisible = report.moneyVisible !== false;

  return (
    <div className="analytics-page">
      <PageHeader
        title={t('analytics.title')}
        subtitle={t('analytics.roi.subtitle')}
        actions={
          <Button icon="export" onClick={() => void exportCsv()}>
            {t('analytics.export')}
          </Button>
        }
      />
      <AnalyticsNav current="roi" />
      {main && (
        <KpiStrip label={t('analytics.roi.kpis', { currency: main.currency })}>
          {moneyVisible && <KpiCard label={t('analytics.kpi.spend')} icon="expenses" value={money(main.total.spend, main.currency)} />}
          <KpiCard label={t('analytics.kpi.leads')} icon="customers" value={<span className="ltr">{main.total.leads}</span>} />
          {moneyVisible && <KpiCard label={t('analytics.kpi.revenue')} icon="payments-received" value={money(main.total.revenue, main.currency)} />}
          {moneyVisible && <KpiCard label={t('analytics.kpi.roas')} icon="reports" value={main.total.roas == null ? '—' : t('analytics.times', { value: main.total.roas })} />}
        </KpiStrip>
      )}
      <Card title={t('analytics.filters')}>
        <div className="analytics-grid">
          <RangeFields from={filters.from} to={filters.to} brandId={filters.brandId} brands={report.brands} onChange={(next) => void load({ ...filters, ...next })} />
          <ModelField value={filters.model} onChange={(model) => void load({ ...filters, model })} />
        </div>
        <p className="muted">{t(`analytics.modelHelp.${keyPart(filters.model)}` as MessageKey, { days: report.halfLifeDays })}</p>
        <p className="muted" role="status" aria-live="polite">
          {busy ? t('analytics.loading') : t('analytics.cohort', { zone: report.timeZone })}
        </p>
        {failed && (
          <p className="field-error" role="alert">
            {t('analytics.failed')}
          </p>
        )}
        {!moneyVisible && <p className="muted">{t('home.figures.noMoney')}</p>}
        <ul className="analytics-sources">
          <li>{t('analytics.source.spend', { source: sourceText(report.sources.spend) })}</li>
          <li>{t('analytics.source.revenue', { source: sourceText(report.sources.revenue) })}</li>
          <li>{t('analytics.source.stages', { source: sourceText(report.sources.stages) })}</li>
        </ul>
        {report.financeNote && <p className="field-error">{t('analytics.financeUnavailable')}</p>}
        {report.wonWithoutAmount > 0 && <p className="muted">{t('analytics.wonWithoutAmount', { count: report.wonWithoutAmount })}</p>}
        {report.countsAllCurrencies && <p className="muted">{t('analytics.countsAllCurrencies')}</p>}
        <p className="muted">
          {t('analytics.roi.sameAs')} <Link href="/leads/roi">{t('analytics.roi.leadRoiLink')}</Link>
        </p>
      </Card>
      {report.tables.map((table) => (
        <RoiTableCard key={table.currency} table={table} grouping={props.grouping} modelName={modelLabel(report.model)} moneyVisible={moneyVisible} />
      ))}
    </div>
  );
}

function RoiTableCard(props: { table: CampaignRoiTable; grouping: Grouping; modelName: string; moneyVisible: boolean }) {
  const { t } = useI18n();
  const { table } = props;
  const labels = Object.fromEntries(table.rows.map((row) => [row.key, row.label]));
  const keyLabel = useKeyLabel('campaign', labels);
  const money = (value: string | null | undefined) => (value == null ? '—' : <Amount value={amountDigits(value, table.currency, props.grouping)} currency={table.currency} showCurrency={false} />);
  const pct = (value: string | null | undefined) => (value == null ? '—' : t('analytics.percent', { value }));
  const rows = [...table.rows, table.total];
  const show = props.moneyVisible;
  const chart = show ? table.chart : null;
  return (
    <Card title={t('analytics.roi.tableTitle', { currency: table.currency, model: props.modelName })}>
      <div className="analytics-scroll">
        <table className="analytics-table">
          <caption className="sr-only">{t('analytics.roi.tableTitle', { currency: table.currency, model: props.modelName })}</caption>
          <thead>
            <tr>
              <th scope="col">{t('analytics.col.campaign')}</th>
              {show && <th scope="col">{t('analytics.col.budget', { currency: table.currency })}</th>}
              {show && <th scope="col">{t('analytics.col.spend', { currency: table.currency })}</th>}
              {show && <th scope="col">{t('analytics.col.budgetUsed')}</th>}
              <th scope="col">{t('analytics.col.leads')}</th>
              <th scope="col">{t('analytics.col.mqls')}</th>
              <th scope="col">{t('analytics.col.sqls')}</th>
              <th scope="col">{t('analytics.col.won')}</th>
              {show && <th scope="col">{t('analytics.col.revenue', { currency: table.currency })}</th>}
              {show && <th scope="col">{t('analytics.col.roi')}</th>}
              {show && <th scope="col">{t('analytics.col.roas')}</th>}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.key} className={row.key === '_total' ? 'analytics-total' : undefined}>
                <th scope="row">
                  <bdi>{keyLabel(row.key)}</bdi>
                </th>
                {show && <td>{money(row.budget)}</td>}
                {show && <td>{money(row.spend)}</td>}
                {show && <td>{pct(row.budgetUsed)}</td>}
                <td className="ltr">{row.leads}</td>
                <td className="ltr">{row.mqls}</td>
                <td className="ltr">{row.sqls}</td>
                <td className="ltr">{row.won}</td>
                {show && <td>{money(row.revenue)}</td>}
                {show && <td>{pct(row.roi)}</td>}
                {show && <td>{row.roas == null ? '—' : t('analytics.times', { value: row.roas })}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!show ? null : chart && chart.items.length > 0 ? (
        <AnalyticsBarChart
          label={t('analytics.roi.chartLabel', { currency: table.currency })}
          tableLabel={t('analytics.col.campaign')}
          categories={chart.items.map((item) => ({ id: item.key, label: keyLabel(item.key) }))}
          series={[
            { id: 'spend', label: t('analytics.chart.spend'), tone: 'accent', points: chart.items.map((item) => ({ level: item.spendLevel, valueText: `${table.currency} ${amountDigits(item.spend, table.currency, props.grouping)}` })) },
            { id: 'revenue', label: t('analytics.chart.revenue'), tone: 'brand', points: chart.items.map((item) => ({ level: item.revenueLevel, valueText: `${table.currency} ${amountDigits(item.revenue, table.currency, props.grouping)}` })) },
          ]}
          highText={`${table.currency} ${amountDigits(chart.max, table.currency, props.grouping)}`}
          lowText={`${table.currency} 0`}
        />
      ) : (
        <p className="muted">{t('analytics.noChart')}</p>
      )}
    </Card>
  );
}
