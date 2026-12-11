'use client';

import { Button, Card, SelectField, StatusChip } from '@whinora/whin-ui';
import { useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';
import { SCORE_CHANNELS, type ScoreChannel, type ScoreModel, type ScoreResult } from '@/lib/studio';

const percent = (value: number) => `${(value * 100).toFixed(1)}%`;

/** Why there is no score: no model yet, or the model refused with what is missing. */
export function ModelMissing(props: { model: ScoreModel }) {
  const { t } = useI18n();
  const { model } = props;
  if (model.status === 'none') return <p className="content-muted">{t('studio.scores.noModel')}</p>;
  if (model.status === 'refused') return <p className="content-muted">{t(`studio.scores.refused.${model.reason === 'too_few_holdout' ? 'holdout' : 'sends'}` as MessageKey, { have: model.have ?? 0, need: model.need ?? 0 })}</p>;
  return null;
}

/** The predicted click rate, its 80% range and percentile, and what raises or lowers it. */
export function ScoreResultView(props: { result: ScoreResult }) {
  const { t } = useI18n();
  const { result } = props;
  if (!result.available) return <ModelMissing model={result.model} />;
  const line = (part: { feature: string; present: boolean }) => t(`studio.scores.feature.${part.feature}` as MessageKey) + (part.present ? '' : ` ${t('studio.scores.absent')}`);
  return (
    <div className="studio-score">
      <p className="studio-score-rate">
        <strong>{t('studio.scores.rate', { rate: percent(result.rate) })}</strong> {t('studio.scores.range', { low: percent(result.low), high: percent(result.high) })}
      </p>
      <p>{t('studio.scores.percentile', { p: result.percentile })}</p>
      {!result.beatsNaive && (
        <p>
          <StatusChip tone="warning">{t('studio.scores.weak')}</StatusChip> {t('studio.scores.weakText')}
        </p>
      )}
      {result.raises.length > 0 && (
        <>
          <h3 className="studio-score-head">{t('studio.scores.raises')}</h3>
          <ul className="studio-list">
            {result.raises.map((part) => (
              <li key={part.feature}>{line(part)}</li>
            ))}
          </ul>
        </>
      )}
      {result.lowers.length > 0 && (
        <>
          <h3 className="studio-score-head">{t('studio.scores.lowers')}</h3>
          <ul className="studio-list">
            {result.lowers.map((part) => (
              <li key={part.feature}>{line(part)}</li>
            ))}
          </ul>
        </>
      )}
      <p className="content-muted">{t('studio.scores.note')}</p>
    </div>
  );
}

/**
 * M23-09: the predicted performance card — for a template (its own channel) or a studio piece
 * (choose the channel). Shown in the Studio piece editor and on the template page (content:view).
 */
export function ScoreCard(props: { templateId?: string; pieceId?: string; channel?: ScoreChannel; dirty?: boolean }) {
  const { t } = useI18n();
  const [channel, setChannel] = useState<ScoreChannel>(props.channel ?? 'email');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ScoreResult | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  async function score() {
    setBusy(true);
    setProblem(null);
    const body = props.templateId ? { templateId: props.templateId } : { pieceId: props.pieceId, channel };
    const answer = await api<ScoreResult>('/v1/studio/scores/score', { method: 'POST', body });
    setBusy(false);
    if (!answer.ok) return setProblem(answer.problem.message);
    setResult(answer.data);
  }

  return (
    <Card title={t('studio.scores.cardTitle')} titleAs="h2" icon="ai">
      {!props.templateId && (
        <SelectField label={t('studio.scores.channel')} value={channel} onChange={(event) => { setChannel(event.target.value as ScoreChannel); setResult(null); }} options={SCORE_CHANNELS.map((code) => ({ value: code, label: t(`templates.channel.${code}` as MessageKey) }))} />
      )}
      {props.dirty && <p className="content-muted">{t('studio.scores.saveFirst')}</p>}
      <Button variant="outline" loading={busy} onClick={() => void score()}>
        {result ? t('studio.scores.again') : t('studio.scores.predict')}
      </Button>
      {problem && <p role="alert">{problem}</p>}
      {result && <ScoreResultView result={result} />}
    </Card>
  );
}
