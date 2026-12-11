'use client';

import { FactList, type FactItem, StatusChip } from '@whinora/whin-ui';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDate, formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { OUTCOME_TONE, refusalKey, type ValueModel } from '@/lib/predictions';

/**
 * M24: how a model stands — fitted (version, when, by whom, next refit, then the model's own facts)
 * or refused with what was missing. Never shows a number the API did not send.
 */
export function ModelStatus(props: { model: ValueModel<unknown> | null; timeZone: string; facts?: FactItem[] }) {
  const { t } = useI18n();
  const model = props.model;
  if (!model) return <p className="muted">{t('predict.model.none')}</p>;
  return (
    <div className="predict-stack">
      <p className="predict-inline">
        <StatusChip tone={OUTCOME_TONE[model.outcome]}>{t(`predict.outcome.${model.outcome}` as MessageKey)}</StatusChip>
        <span className="muted">{t('predict.model.version', { version: model.version, at: formatDateTime(t, model.trainedAt, props.timeZone) })}</span>
      </p>
      {model.outcome === 'refused' && model.refusal ? (
        <p>{t(refusalKey(model.refusal.code) as MessageKey, { have: model.refusal.have, need: model.refusal.need })}</p>
      ) : (
        <FactList
          facts={[
            { id: 'by', label: t('predict.model.by'), value: model.trainedBy ?? t('predict.model.system') },
            { id: 'checked', label: t('predict.model.checked'), value: formatDateTime(t, model.checkedAt, props.timeZone) },
            { id: 'next', label: t('predict.model.nextRefit'), value: formatDate(t, model.nextRefitOn, 'UTC') },
            ...(props.facts ?? []),
          ]}
        />
      )}
    </div>
  );
}
