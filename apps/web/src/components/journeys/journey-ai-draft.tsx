'use client';

import { Button, Card, SelectField, TextAreaField, useToast } from '@whinora/whin-ui';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useI18n } from '@/i18n/i18n-provider';
import { type ApiProblem, api, fieldErrors } from '@/lib/api-client';
import type { JourneyDraftResult, JourneyOptions } from '@/lib/journeys';

/**
 * M09-05: "Describe a journey" — one sentence (English, Arabic or Hindi) becomes a draft journey made
 * by the Journey agent from the brand's own templates, forms and lists. It is saved as a draft; gaps
 * are marked "To fill"; nothing goes live by itself. Needs journeys:edit and agents:use.
 */
export function JourneyAiDraft(props: { options: JourneyOptions }) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const [brandId, setBrandId] = useState(props.options.brands[0]?.id ?? '');
  const [prompt, setPrompt] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const errors = fieldErrors(problem);

  async function make() {
    setBusy(true);
    setProblem(null);
    const result = await api<JourneyDraftResult>('/v1/journeys/draft', { method: 'POST', body: { brandId, prompt, language: locale } });
    setBusy(false);
    if (!result.ok) return setProblem(result.problem);
    toast.show({ tone: 'success', message: t(result.data.toFill.length ? 'journeys.ai.madeToFill' : 'journeys.ai.made', { n: result.data.toFill.length }) });
    router.push(`/journeys/${result.data.journeyId}`);
  }

  return (
    <Card title={t('journeys.ai.title')}>
      <div className="journey-stack">
        <p className="muted">{t('journeys.ai.text')}</p>
        {props.options.brands.length > 1 && (
          <SelectField label={t('journeys.field.brand')} required value={brandId} error={errors.brandId} options={props.options.brands.map((brand) => ({ value: brand.id, label: brand.name }))} onChange={(event) => setBrandId(event.target.value)} />
        )}
        <TextAreaField label={t('journeys.ai.prompt')} placeholder={t('journeys.ai.placeholder')} value={prompt} maxLength={500} error={errors.prompt} onChange={(event) => setPrompt(event.target.value)} />
        {problem && !problem.fields.length && <p className="journey-error">{problem.message}</p>}
        <div>
          <Button variant="primary" icon="ai" loading={busy} disabled={!prompt.trim() || !brandId} onClick={() => void make()}>
            {t('journeys.ai.make')}
          </Button>
        </div>
      </div>
    </Card>
  );
}
