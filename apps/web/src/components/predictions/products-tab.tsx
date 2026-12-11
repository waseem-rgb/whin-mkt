'use client';

import { Card, DataGrid, FactList, KpiCard, KpiStrip } from '@whinora/whin-ui';
import type { MessageKey } from '@/i18n/catalogue';
import { formatNumber, type Grouping } from '@/i18n/format';
import { useI18n } from '@/i18n/i18n-provider';
import { percent, type PredictionsOverview } from '@/lib/predictions';
import { ModelStatus } from './model-status';

/** M24-02: products bought together (affinity) and how much people buy on discount, each with its holdout check. */
export function ProductsTab(props: { overview: PredictionsOverview; timeZone: string; grouping: Grouping }) {
  const { t } = useI18n();
  const { overview, grouping } = props;
  const affinity = overview.models.affinity;
  const affinityMetrics = affinity?.outcome === 'fitted' ? affinity.metrics : null;
  const discount = overview.models.discount;
  const discountMetrics = discount?.outcome === 'fitted' ? discount.metrics : null;
  const n = (value: number, digits = 0) => <bdi className="num">{formatNumber(value, grouping, digits)}</bdi>;
  return (
    <div className="predict-stack">
      <Card title={t('predict.affinity.title')} titleAs="h2" icon="customers">
        <p className="muted">{t('predict.affinity.about')}</p>
        <ModelStatus
          model={affinity}
          timeZone={props.timeZone}
          facts={
            affinityMetrics
              ? [
                  { id: 'learnt', label: t('predict.clv.customers'), value: t('predict.affinity.learntText', { customers: affinityMetrics.customers, products: affinityMetrics.products }) },
                  { id: 'hit', label: t('predict.holdout.title'), value: t('predict.affinity.hitText', { judged: affinityMetrics.holdout.judged, model: percent(affinityMetrics.holdout.hitRate), baseline: percent(affinityMetrics.holdout.baselineHitRate) }) },
                ]
              : []
          }
        />
        {affinityMetrics && overview.affinity.pairs.length > 0 && (
          <DataGrid
            label={t('predict.affinity.pairs')}
            rows={overview.affinity.pairs}
            rowKey={(row) => `${row.a}|${row.b}`}
            columns={[
              { id: 'a', header: t('predict.col.boughtThis'), value: (row) => row.a, render: (row) => <bdi>{row.a}</bdi>, mobile: 'title' },
              { id: 'b', header: t('predict.col.alsoBought'), value: (row) => row.b, render: (row) => <bdi>{row.b}</bdi>, mobile: 'subtitle' },
              { id: 'customers', header: t('predict.col.customers'), value: (row) => row.customers, render: (row) => n(row.customers), align: 'end', desktopOnly: true },
              { id: 'lift', header: t('predict.col.lift'), value: (row) => row.lift, render: (row) => t('predict.affinity.liftText', { lift: formatNumber(row.lift, grouping, 1) }), align: 'end', mobile: true },
            ]}
          />
        )}
      </Card>
      <Card title={t('predict.discount.title')} titleAs="h2" icon="expenses">
        <p className="muted">{t('predict.discount.about')}</p>
        <ModelStatus
          model={discount}
          timeZone={props.timeZone}
          facts={
            discountMetrics
              ? [
                  { id: 'share', label: t('predict.discount.companyShare'), value: t('predict.discount.companyShareText', { share: percent(discountMetrics.companyShare), discounted: discountMetrics.discounted, purchases: discountMetrics.purchases }) },
                  { id: 'auc', label: t('predict.holdout.title'), value: t('predict.discount.aucText', { judged: discountMetrics.holdout.judged, auc: formatNumber(discountMetrics.holdout.auc ?? 0, grouping, 2) }) },
                ]
              : []
          }
        />
      </Card>
      {discountMetrics && (
        <KpiStrip label={t('predict.discount.title')}>
          {(['high', 'medium', 'low'] as const).map((band) => (
            <KpiCard key={band} label={t(`predict.discount.band.${band}` as MessageKey)} value={n(overview.discount.bands[band])} unit={t('predict.clv.people')} icon="customers" />
          ))}
        </KpiStrip>
      )}
      {discountMetrics && <FactList facts={[{ id: 'how', label: t('predict.discount.howRead'), value: t('predict.discount.howReadText') }]} />}
    </div>
  );
}
