'use client';

import { Card, FactList, KpiCard, KpiStrip } from '@whinora/whin-ui';
import type { MessageKey } from '@/i18n/catalogue';
import { formatNumber, type Grouping } from '@/i18n/format';
import { useI18n } from '@/i18n/i18n-provider';
import { CHANNELS, percent, type PredictionsOverview } from '@/lib/predictions';
import { ModelStatus } from './model-status';

/** M24-05: each channel's company response rate, the holdout against always using the company's best, and people per best channel. */
export function ChannelTab(props: { overview: PredictionsOverview; timeZone: string; grouping: Grouping }) {
  const { t } = useI18n();
  const model = props.overview.models.best_channel ?? null;
  const metrics = model?.outcome === 'fitted' ? model.metrics : null;
  const n = (value: number) => formatNumber(value, props.grouping);
  return (
    <div className="predict-stack">
      <Card title={t('predict.channel.title')} titleAs="h2" icon="mail">
        <p className="muted">{t('predict.channel.about')}</p>
        <ModelStatus
          model={model}
          timeZone={props.timeZone}
          facts={
            metrics
              ? [
                  ...CHANNELS.map((channel) => {
                    const one = metrics.channels[channel];
                    return {
                      id: channel,
                      label: t(`predict.channel.${channel}` as MessageKey),
                      value: one && one.sent >= 50 ? t('predict.channel.rateText', { rate: percent(one.rate), responses: n(one.responses), sent: n(one.sent) }) : t('predict.channel.notRated'),
                    };
                  }),
                  {
                    id: 'holdout',
                    label: t('predict.holdout.title'),
                    value: t('predict.channel.holdoutText', {
                      days: metrics.holdout.days,
                      rate: percent(metrics.holdout.rate),
                      judged: n(metrics.holdout.judged),
                      baseline: t(`predict.channel.${metrics.holdout.baseline}` as MessageKey),
                      baselineRate: percent(metrics.holdout.baselineRate),
                    }),
                  },
                ]
              : []
          }
        />
      </Card>
      {metrics && (
        <KpiStrip>
          {CHANNELS.map((channel) => (
            <KpiCard
              key={channel}
              label={t(`predict.channel.${channel}` as MessageKey)}
              value={<bdi className="num">{n(props.overview.bestChannel?.people[channel]?.people ?? 0)}</bdi>}
              unit={t('predict.channel.ownText', { own: n(props.overview.bestChannel?.people[channel]?.own ?? 0) })}
              icon="customers"
            />
          ))}
        </KpiStrip>
      )}
    </div>
  );
}
