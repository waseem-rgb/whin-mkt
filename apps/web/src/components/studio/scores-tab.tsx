'use client';

import { Button, Card, EmptyState, FactList, SelectField, StatusChip, TextAreaField, useToast } from '@whinora/whin-ui';
import { useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';
import { LANGUAGE_NATIVE, SCORE_CHANNELS, type ScoreChannel, type ScoreModels, type ScoreResult } from '@/lib/studio';
import { ModelMissing, ScoreResultView } from './score-card';

const percent = (value: number) => `${(value * 100).toFixed(2)}%`;

/**
 * M23-09: the predicted performance models (one per channel, refitted daily; Retrain with
 * scores:train) with their honest holdout check, and a box to score pasted text before sending.
 */
export function ScoresTab(props: { models: ScoreModels | null; timeZone: string }) {
  const { t } = useI18n();
  const toast = useToast();
  const [models, setModels] = useState(props.models);
  const [training, setTraining] = useState(false);
  const [channel, setChannel] = useState<ScoreChannel>('email');
  const [language, setLanguage] = useState('en');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [result, setResult] = useState<ScoreResult | null>(null);

  if (!models) return <EmptyState title={t('studio.scores.loadFailed')} />;

  async function retrain() {
    setTraining(true);
    const answer = await api<ScoreModels>('/v1/studio/scores/train', { method: 'POST', body: {} });
    setTraining(false);
    if (!answer.ok) return toast.show({ tone: 'error', message: answer.problem.message });
    setModels(answer.data);
    toast.show({ tone: 'success', message: t('studio.scores.trained') });
  }

  async function score() {
    setBusy(true);
    setError(undefined);
    const answer = await api<ScoreResult>('/v1/studio/scores/score', { method: 'POST', body: { channel, language, text } });
    setBusy(false);
    if (!answer.ok) {
      setResult(null);
      return setError(answer.problem.fields?.find((field) => field.field === 'text')?.message ?? answer.problem.message);
    }
    setResult(answer.data);
  }

  return (
    <div className="studio-stack">
      <Card
        title={t('studio.scores.title')}
        titleAs="h2"
        icon="ai"
        actions={
          models.can.train ? (
            <Button variant="outline" loading={training} onClick={() => void retrain()}>
              {t('studio.scores.retrain')}
            </Button>
          ) : undefined
        }
      >
        <p className="content-muted">{t('studio.scores.intro')}</p>
      </Card>
      <div className="studio-media-grid">
        {models.items.map((model) => (
          <Card key={model.channel} title={t(`templates.channel.${model.channel}` as MessageKey)} titleAs="h3">
            {model.status === 'ready' ? (
              <>
                <p>{model.beatsNaive ? <StatusChip tone="success">{t('studio.scores.beats')}</StatusChip> : <StatusChip tone="warning">{t('studio.scores.weak')}</StatusChip>}</p>
                <FactList
                  facts={[
                    { id: 'version', label: t('studio.scores.version'), value: String(model.version) },
                    { id: 'sends', label: t('studio.scores.sends'), value: String(model.sends) },
                    { id: 'holdout', label: t('studio.scores.holdout'), value: String(model.holdout) },
                    { id: 'maeModel', label: t('studio.scores.maeModel'), value: percent(model.maeModel ?? 0) },
                    { id: 'maeNaive', label: t('studio.scores.maeNaive'), value: percent(model.maeNaive ?? 0) },
                    { id: 'trainedAt', label: t('studio.scores.trainedAt'), value: model.trainedAt ? formatDateTime(t, model.trainedAt, props.timeZone) : '' },
                  ]}
                />
              </>
            ) : (
              <ModelMissing model={model} />
            )}
          </Card>
        ))}
      </div>
      <Card title={t('studio.scores.pasteTitle')} titleAs="h2">
        <SelectField label={t('studio.scores.channel')} value={channel} onChange={(event) => setChannel(event.target.value as ScoreChannel)} options={SCORE_CHANNELS.map((code) => ({ value: code, label: t(`templates.channel.${code}` as MessageKey) }))} />
        <SelectField label={t('studio.voices.language')} value={language} onChange={(event) => setLanguage(event.target.value)} options={['en', 'ar', 'hi'].map((code) => ({ value: code, label: LANGUAGE_NATIVE[code] ?? code }))} />
        <TextAreaField label={t('studio.scores.text')} rows={5} value={text} error={error} dir="auto" lang={language} onChange={(event) => setText(event.target.value)} />
        <Button variant="primary" loading={busy} onClick={() => void score()}>
          {t('studio.scores.predict')}
        </Button>
        {result && <ScoreResultView result={result} />}
      </Card>
    </div>
  );
}
