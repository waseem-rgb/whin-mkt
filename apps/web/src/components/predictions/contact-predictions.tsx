'use client';

import { Amount, Card, FactList, StatusChip } from '@whinora/whin-ui';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDate, formatDateTime } from '@/i18n/dates';
import { amountDigits, formatNumber, type Grouping } from '@/i18n/format';
import { useI18n } from '@/i18n/i18n-provider';
import { WhyPanel } from './why-panel';
import { CLV_BAND_TONE, type ContactPredictions, DISCOUNT_TONE, NEXT_TONE, percent } from '@/lib/predictions';

/** M24 on the profile: the person's predicted values (profiling consent only), or why there are none. */
export function ContactPredictionsCard(props: { contactId?: string; predictions: ContactPredictions | null; timeZone: string; grouping: Grouping }) {
  const { t } = useI18n();
  const value = props.predictions;
  if (!value) return null;
  const clv = value.clv;
  return (
    <Card title={t('predict.contact.title')} titleAs="h2" icon="ai">
      {!value.profilingConsent && <p className="muted">{t('predict.contact.noConsent')}</p>}
      {value.profilingConsent && !clv && <p className="muted">{t(value.models.clv === 'refused' ? 'predict.contact.modelRefused' : 'predict.contact.noValue')}</p>}
      {clv && (
        <>
          <p className="predict-inline">
            <strong>{t('predict.contact.clv')}</strong>
            <Amount value={amountDigits(clv.spend12m, clv.currency, props.grouping)} currency={clv.currency} />
            <StatusChip tone={CLV_BAND_TONE[clv.band]}>{t(`predict.clv.band.${clv.band}` as MessageKey)}</StatusChip>
          </p>
          <FactList
            facts={[
              { id: 'alive', label: t('predict.col.pAlive'), value: <bdi className="num">{percent(clv.pAlive)}%</bdi> },
              { id: 'purchases', label: t('predict.col.purchases12m'), value: <bdi className="num">{formatNumber(clv.purchases12m, props.grouping, 1)}</bdi> },
              { id: 'per', label: t('predict.contact.perPurchase'), value: <Amount value={amountDigits(clv.valuePerPurchase, clv.currency, props.grouping)} currency={clv.currency} /> },
              { id: 'at', label: t('predict.contact.computed'), value: formatDateTime(t, clv.computedAt, props.timeZone) },
            ]}
          />
        </>
      )}
      {value.profilingConsent && (value.nextPurchase || value.affinity || value.discount || value.bestChannel) && (
        <FactList
          facts={[
            ...(value.nextPurchase
              ? [
                  {
                    id: 'next',
                    label: t('predict.contact.next'),
                    value: (
                      <span className="predict-inline">
                        {t('predict.contact.nextText', { on: formatDate(t, value.nextPurchase.on, 'UTC'), from: formatDate(t, value.nextPurchase.from, 'UTC'), to: formatDate(t, value.nextPurchase.to, 'UTC') })}
                        <StatusChip tone={NEXT_TONE[value.nextPurchase.status]}>{t(`predict.next.status.${value.nextPurchase.status}` as MessageKey)}</StatusChip>
                      </span>
                    ),
                  },
                  { id: 'gap', label: t('predict.contact.gap'), value: t('predict.next.days', { days: value.nextPurchase.gapDays }) },
                ]
              : []),
            ...(value.affinity?.favourite ? [{ id: 'favourite', label: t('predict.contact.favourite'), value: <bdi>{value.affinity.favourite}</bdi> }] : []),
            ...(value.affinity && value.affinity.suggestions.length
              ? [
                  {
                    id: 'likely',
                    label: t('predict.contact.likely'),
                    value: (
                      <ul className="predict-list">
                        {value.affinity.suggestions.map((one) => (
                          <li key={one.product}>
                            <bdi>{t('predict.contact.because', { product: one.product, because: one.because.join(', ') })}</bdi>
                          </li>
                        ))}
                      </ul>
                    ),
                  },
                ]
              : []),
            ...(value.discount
              ? [
                  {
                    id: 'discount',
                    label: t('predict.contact.discount'),
                    value: (
                      <StatusChip tone={DISCOUNT_TONE[value.discount.band]}>
                        {t('predict.contact.discountText', { band: t(`predict.discount.band.${value.discount.band}` as MessageKey), discounted: value.discount.discounted, purchases: value.discount.purchases })}
                      </StatusChip>
                    ),
                  },
                ]
              : []),
            ...(value.bestChannel
              ? [
                  {
                    id: 'channel',
                    label: t('predict.channel.best'),
                    value: (
                      <span className="predict-stack">
                        <span className="predict-inline">
                          <strong>{t(`predict.channel.${value.bestChannel.channel}` as MessageKey)}</strong>
                          <span className="muted">{t(`predict.channel.basis.${value.bestChannel.basis}` as MessageKey)}</span>
                        </span>
                        {Object.entries(value.bestChannel.rates).map(([channel, one]) => (
                          <span key={channel} className="muted">
                            {t('predict.channel.reason', { channel: t(`predict.channel.${channel}` as MessageKey), responses: one!.responses, sent: one!.sent })}
                          </span>
                        ))}
                      </span>
                    ),
                  },
                ]
              : []),
          ]}
        />
      )}
      {/* M24-06: why these values (shown when there is something to explain). */}
      {props.contactId && value.profilingConsent && <WhyPanel contactId={props.contactId} grouping={props.grouping} />}
    </Card>
  );
}
