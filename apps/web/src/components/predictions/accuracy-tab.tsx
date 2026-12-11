'use client';

import { Card, DataGrid, EmptyState, StatusChip } from '@whinora/whin-ui';
import { useEffect, useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDate } from '@/i18n/dates';
import { formatNumber, type Grouping } from '@/i18n/format';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';
import { type AccuracyRow, camelCode, percent, refusalKey } from '@/lib/predictions';

/** Lower is better for errors; higher for everything else. */
const LOWER_BETTER: readonly AccuracyRow['measure'][] = ['mae', 'error_pct'];

/**
 * M24-07: every model on one page — its holdout figure next to its baseline, the data it used and
 * when it was fitted, or "Not enough data" with the reason. Shows only what the API measured.
 */
export function AccuracyTab(props: { timeZone: string; grouping: Grouping }) {
  const { t } = useI18n();
  const [rows, setRows] = useState<AccuracyRow[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    void api<{ items: AccuracyRow[] }>('/v1/predictions/accuracy').then((result) => (result.ok ? setRows(result.data.items) : setFailed(true)));
  }, []);

  if (failed) return <EmptyState title={t('predict.loadFailed')} />;
  if (!rows) return <p className="muted">{t('predict.accuracy.loading')}</p>;

  const figure = (measure: AccuracyRow['measure'], value: number) => {
    if (measure === 'hit_rate') return t('predict.accuracy.percent', { n: percent(value) });
    if (measure === 'error_pct') return t('predict.accuracy.percent', { n: formatNumber(value, props.grouping, 1) });
    if (measure === 'lift') return t('predict.accuracy.times', { n: formatNumber(value, props.grouping, 1) });
    return formatNumber(value, props.grouping, 2);
  };
  const verdict = (row: AccuracyRow) => {
    if (row.outcome === 'none') return <StatusChip tone="neutral">{t('predict.accuracy.notRun')}</StatusChip>;
    if (row.outcome === 'refused' || row.value === null) return <StatusChip tone="warning">{t('predict.accuracy.notEnough')}</StatusChip>;
    if (row.baseline === null) return <StatusChip tone="neutral">{t('predict.accuracy.noBaseline')}</StatusChip>;
    const better = LOWER_BETTER.includes(row.measure) ? row.value < row.baseline : row.value > row.baseline;
    return <StatusChip tone={better ? 'success' : 'warning'}>{t(better ? 'predict.accuracy.better' : 'predict.accuracy.notBetter')}</StatusChip>;
  };

  return (
    <div className="predict-stack">
      <Card title={t('predict.accuracy.title')} titleAs="h2" icon="reports">
        <p className="muted">{t('predict.accuracy.about')}</p>
        <DataGrid
          label={t('predict.accuracy.table')}
          rows={rows}
          rowKey={(row) => `${row.model}:${row.name ?? ''}:${row.fittedAt ?? ''}`}
          columns={[
            {
              id: 'model',
              header: t('predict.accuracy.model'),
              value: (row) => row.model,
              render: (row) => (
                <span>
                  {t(`predict.accuracy.model.${camelCode(row.model)}` as MessageKey)}
                  {row.name && <bdi className="muted"> {row.name}</bdi>}
                </span>
              ),
              mobile: 'title',
            },
            { id: 'verdict', header: t('predict.accuracy.verdict'), value: (row) => row.outcome, render: verdict, mobile: true },
            {
              id: 'measure',
              header: t('predict.accuracy.measure'),
              value: (row) => row.value ?? -1,
              render: (row) =>
                row.outcome === 'fitted' && row.value !== null ? (
                  <span>
                    {t(`predict.accuracy.measure.${camelCode(row.measure)}` as MessageKey)} <bdi className="num">{figure(row.measure, row.value)}</bdi>
                    {row.checkedOn === 'training' && <span className="muted"> {t('predict.accuracy.onTraining')}</span>}
                  </span>
                ) : row.refusal ? (
                  <bdi>{t(refusalKey(row.refusal.code) as MessageKey, { have: row.refusal.have, need: row.refusal.need })}</bdi>
                ) : (
                  <span className="muted">{t('predict.accuracy.notRunText')}</span>
                ),
              mobile: 'subtitle',
            },
            {
              id: 'baseline',
              header: t('predict.accuracy.baseline'),
              value: (row) => row.baseline ?? -1,
              render: (row) =>
                row.baseline !== null && row.baselineKind ? (
                  <span>
                    <bdi className="num">{figure(row.measure, row.baseline)}</bdi> <span className="muted">{t(`predict.accuracy.baseline.${camelCode(row.baselineKind)}` as MessageKey)}</span>
                  </span>
                ) : (
                  <span className="muted">{t('predict.accuracy.none')}</span>
                ),
              mobile: true,
            },
            {
              id: 'data',
              header: t('predict.accuracy.data'),
              value: (row) => row.data?.n ?? -1,
              render: (row) => (row.data ? t(`predict.accuracy.data.${camelCode(row.data.label)}` as MessageKey, { n: formatNumber(row.data.n, props.grouping) }) : t('predict.accuracy.none')),
              desktopOnly: true,
            },
            {
              id: 'fitted',
              header: t('predict.accuracy.fitted'),
              value: (row) => row.fittedAt ?? '',
              render: (row) => (row.fittedAt ? formatDate(t, row.fittedAt, props.timeZone) : t('predict.accuracy.none')),
              desktopOnly: true,
            },
          ]}
        />
      </Card>
    </div>
  );
}
