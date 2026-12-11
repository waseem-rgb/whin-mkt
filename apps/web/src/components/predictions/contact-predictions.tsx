'use client';

import { Amount, Card, FactList, StatusChip } from '@whinora/whin-ui';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDateTime } from '@/i18n/dates';
import { amountDigits, formatNumber, type Grouping } from '@/i18n/format';
import { useI18n } from '@/i18n/i18n-provider';
import { CLV_BAND_TONE, type ContactPredictions, percent } from '@/lib/predictions';

/** M24 on the profile: the person's predicted values (profiling consent only), or why there are none. */
export function ContactPredictionsCard(props: { predictions: ContactPredictions | null; timeZone: string; grouping: Grouping }) {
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
    </Card>
  );
}
