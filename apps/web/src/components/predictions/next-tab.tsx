'use client';

import { Card, DataGrid, EmptyState, FactList, KpiCard, KpiStrip, StatusChip } from '@whinora/whin-ui';
import Link from 'next/link';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDate } from '@/i18n/dates';
import { formatNumber, type Grouping } from '@/i18n/format';
import { useI18n } from '@/i18n/i18n-provider';
import { NEXT_TONE, percent, type PredictionsOverview } from '@/lib/predictions';
import { ModelStatus } from './model-status';

/** M24-02: when people are likely to buy again, how well that worked on the holdout, who is due soon. */
export function NextTab(props: { overview: PredictionsOverview; timeZone: string; grouping: Grouping }) {
  const { t } = useI18n();
  const { overview, grouping } = props;
  const model = overview.models.next_purchase;
  const metrics = model?.outcome === 'fitted' ? model.metrics : null;
  const n = (value: number, digits = 0) => <bdi className="num">{formatNumber(value, grouping, digits)}</bdi>;
  return (
    <div className="predict-stack">
      <Card title={t('predict.next.title')} titleAs="h2" icon="calendar">
        <p className="muted">{t('predict.next.about')}</p>
        <ModelStatus
          model={model}
          timeZone={props.timeZone}
          facts={metrics ? [{ id: 'people', label: t('predict.next.people'), value: t('predict.next.peopleText', { people: metrics.people, gap: metrics.typicalGapDays }) }] : []}
        />
      </Card>
      {metrics && (
        <Card title={t('predict.holdout.title')} titleAs="h2">
          <p className="muted">{t('predict.next.holdoutAbout', { days: metrics.holdout.days, judged: metrics.holdout.judged })}</p>
          <FactList
            facts={[
              { id: 'hit', label: t('predict.next.hitRate'), value: t('predict.next.hitRateText', { model: percent(metrics.holdout.hitRate), baseline: percent(metrics.holdout.baselineHitRate) }) },
              { id: 'error', label: t('predict.next.meanError'), value: metrics.holdout.meanErrorDays === null ? '—' : t('predict.next.days', { days: formatNumber(metrics.holdout.meanErrorDays, grouping, 1) }) },
            ]}
          />
        </Card>
      )}
      {metrics && (
        <KpiStrip label={t('predict.next.title')}>
          <KpiCard label={t('predict.next.due30')} value={n(overview.nextPurchase.due30)} unit={t('predict.clv.people')} icon="calendar" />
          <KpiCard label={t('predict.next.overdue')} value={n(overview.nextPurchase.overdue)} unit={t('predict.clv.people')} icon="clock" />
        </KpiStrip>
      )}
      {metrics && overview.nextPurchase.soon && (
        <Card title={t('predict.next.soonTitle')} titleAs="h2">
          {overview.nextPurchase.soon.length === 0 ? (
            <EmptyState title={t('predict.next.noneSoon')} />
          ) : (
            <DataGrid
              label={t('predict.next.soonTitle')}
              rows={overview.nextPurchase.soon}
              rowKey={(row) => row.id}
              columns={[
                { id: 'name', header: t('predict.col.person'), value: (row) => row.name ?? '', render: (row) => <Link href={`/audience/${row.id}`}><bdi>{row.name ?? '—'}</bdi></Link>, mobile: 'title' },
                { id: 'on', header: t('predict.col.expected'), value: (row) => row.on, render: (row) => formatDate(t, row.on, 'UTC'), mobile: 'subtitle' },
                { id: 'window', header: t('predict.col.window'), value: (row) => row.from, render: (row) => t('predict.next.window', { from: formatDate(t, row.from, 'UTC'), to: formatDate(t, row.to, 'UTC') }), desktopOnly: true },
                { id: 'status', header: t('predict.col.status'), value: (row) => row.status, render: (row) => <StatusChip tone={NEXT_TONE[row.status]}>{t(`predict.next.status.${row.status}` as MessageKey)}</StatusChip>, mobile: true },
              ]}
            />
          )}
        </Card>
      )}
    </div>
  );
}
