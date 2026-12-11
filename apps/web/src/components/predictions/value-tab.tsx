'use client';

import { Amount, Card, DataGrid, EmptyState, FactList, KpiCard, KpiStrip, StatusChip } from '@whinora/whin-ui';
import Link from 'next/link';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDate } from '@/i18n/dates';
import { amountDigits, formatNumber, type Grouping } from '@/i18n/format';
import { useI18n } from '@/i18n/i18n-provider';
import { CLV_BAND_TONE, percent, type PredictionsOverview } from '@/lib/predictions';
import { ModelStatus } from './model-status';

/** M24-01: the lifetime-value model, its holdout check, the bands and the most valuable customers. */
export function ValueTab(props: { overview: PredictionsOverview; timeZone: string; grouping: Grouping }) {
  const { t } = useI18n();
  const { overview, grouping } = props;
  const model = overview.models.clv;
  const metrics = model?.outcome === 'fitted' ? model.metrics : null;
  const holdout = metrics?.holdout;
  const money = (value: string) => <Amount value={amountDigits(value, overview.currency, grouping)} currency={overview.currency} />;
  const n = (value: number, digits = 0) => <bdi className="num">{formatNumber(value, grouping, digits)}</bdi>;
  const signed = (value: number | null) => (value === null ? '—' : `${value > 0 ? '+' : ''}${formatNumber(value, grouping, 1)}%`);
  return (
    <div className="predict-stack">
      <Card title={t('predict.clv.title')} titleAs="h2" icon="ai">
        <p className="muted">{t('predict.clv.about')}</p>
        <ModelStatus
          model={model}
          timeZone={props.timeZone}
          facts={
            metrics
              ? [
                  { id: 'customers', label: t('predict.clv.customers'), value: t('predict.clv.customersText', { customers: metrics.customers, repeat: metrics.repeatBuyers }) },
                  ...(metrics.leftOutOtherCurrency ? [{ id: 'other', label: t('predict.clv.otherCurrency'), value: t('predict.clv.otherCurrencyText', { count: metrics.leftOutOtherCurrency, currency: overview.currency }) }] : []),
                ]
              : []
          }
        />
      </Card>
      {holdout && (
        <Card title={t('predict.holdout.title')} titleAs="h2">
          <p className="muted">{t('predict.clv.holdoutAbout', { days: holdout.days, cutoff: formatDate(t, holdout.cutoff, 'UTC'), customers: holdout.customers })}</p>
          <FactList
            facts={[
              { id: 'purchases', label: t('predict.clv.holdoutPurchases'), value: t('predict.clv.predictedActual', { predicted: formatNumber(holdout.predictedPurchases, grouping, 1), actual: formatNumber(holdout.actualPurchases, grouping) }) },
              { id: 'error', label: t('predict.clv.holdoutError'), value: <bdi className="num">{signed(holdout.purchasesErrorPct)}</bdi> },
              { id: 'mae', label: t('predict.clv.mae'), value: t('predict.clv.maeText', { model: formatNumber(holdout.mae, grouping, 2), baseline: formatNumber(holdout.baselineMae, grouping, 2) }) },
              {
                id: 'spend',
                label: t('predict.clv.holdoutSpend'),
                value: (
                  <span className="predict-inline">
                    {money(holdout.predictedSpend)} <span className="muted">{t('predict.clv.vsActual')}</span> {money(holdout.actualSpend)} <bdi className="num">({signed(holdout.spendErrorPct)})</bdi>
                  </span>
                ),
              },
            ]}
          />
          <p className="muted">{t(holdout.mae <= holdout.baselineMae ? 'predict.clv.beatsBaseline' : 'predict.clv.notBeatingBaseline')}</p>
        </Card>
      )}
      {metrics && (
        <KpiStrip label={t('predict.clv.bands')}>
          <KpiCard label={t('predict.clv.total12m')} value={money(overview.clv.total12m)} icon="reports" />
          {(['top', 'middle', 'low'] as const).map((band) => (
            <KpiCard key={band} label={t(`predict.clv.band.${band}` as MessageKey)} value={n(overview.clv.bands[band])} unit={t('predict.clv.people')} icon="customers" />
          ))}
        </KpiStrip>
      )}
      {metrics && overview.clv.top && (
        <Card title={t('predict.clv.topTitle')} titleAs="h2">
          {overview.clv.top.length === 0 ? (
            <EmptyState title={t('predict.clv.noTop')} />
          ) : (
            <DataGrid
              label={t('predict.clv.topTitle')}
              rows={overview.clv.top}
              rowKey={(row) => row.id}
              columns={[
                { id: 'name', header: t('predict.col.person'), value: (row) => row.name ?? '', render: (row) => <Link href={`/audience/${row.id}`}><bdi>{row.name ?? '—'}</bdi></Link>, mobile: 'title' },
                { id: 'spend', header: t('predict.col.spend12m'), value: (row) => Number(row.spend12m), render: (row) => money(row.spend12m), align: 'end', mobile: true },
                { id: 'purchases', header: t('predict.col.purchases12m'), value: (row) => row.purchases12m, render: (row) => n(row.purchases12m, 1), align: 'end', desktopOnly: true },
                { id: 'alive', header: t('predict.col.pAlive'), value: (row) => row.pAlive, render: (row) => <bdi className="num">{percent(row.pAlive)}%</bdi>, align: 'end', desktopOnly: true },
                { id: 'band', header: t('predict.col.band'), value: (row) => row.band, render: (row) => <StatusChip tone={CLV_BAND_TONE[row.band]}>{t(`predict.clv.band.${row.band}` as MessageKey)}</StatusChip>, mobile: 'subtitle' },
              ]}
            />
          )}
        </Card>
      )}
    </div>
  );
}
