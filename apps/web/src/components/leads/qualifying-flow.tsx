'use client';

import { Button, Card, CheckboxField, Fieldset, SelectField, StatusChip, TextField, useToast } from '@whinora/whin-ui';
import { useEffect, useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { codeKey } from '@/lib/ad-leads';
import { type ApiProblem, api, fieldErrors } from '@/lib/api-client';
import { keyPart } from '@/lib/leads';
import { QUALIFYING_FIELDS, QUALIFYING_SOURCES, type Question, type QualifyingFlow, type QualifyingRun } from '@/lib/site-leads';

type Brand = { id: string; name: string };

const blankQuestion = (): Question => ({ kind: 'text', text: '', options: [], field: 'city' });

/**
 * M08-08 follow-up: a brand's WhatsApp qualifying flow. Up to 5 questions (free text or 2–3
 * button choices), each filling one lead field; sent after a click-to-WhatsApp or missed-call lead,
 * only inside the 24-hour window and through the Compliance guard. campaigns:view reads; Owners change.
 */
export function QualifyingFlowCard(props: { brands: Brand[]; first: QualifyingFlow; timeZone: string }) {
  const { t } = useI18n();
  const toast = useToast();
  const [brandId, setBrandId] = useState(props.first.brandId);
  const [flow, setFlow] = useState<QualifyingFlow | null>(props.first);
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const [busy, setBusy] = useState(false);
  const errors = fieldErrors(problem);

  async function pickBrand(id: string) {
    setBrandId(id);
    setProblem(null);
    setFlow(null);
    const result = await api<QualifyingFlow>(`/v1/qualifying-flows/${id}`);
    if (result.ok) setFlow(result.data);
  }

  const edit = flow?.canEdit ?? false;
  const setQuestion = (index: number, change: Partial<Question>) => flow && setFlow({ ...flow, questions: flow.questions.map((item, at) => (at === index ? { ...item, ...change } : item)) });

  async function save() {
    if (!flow) return;
    setBusy(true);
    setProblem(null);
    const body = { enabled: flow.enabled, sources: flow.sources, questions: flow.questions.map((item) => ({ kind: item.kind, text: item.text, field: item.field, ...(item.kind === 'buttons' ? { options: item.options.filter((option) => option.trim()) } : {}) })) };
    const result = await api<QualifyingFlow>(`/v1/qualifying-flows/${brandId}`, { method: 'PUT', body });
    setBusy(false);
    if (!result.ok) {
      setProblem(result.problem);
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    setFlow(result.data);
    toast.show({ tone: 'success', message: t('leads.qualifying.saved') });
  }

  return (
    <Card title={t('leads.qualifying.title')}>
      <p className="muted">{t('leads.qualifying.help')}</p>
      <SelectField label={t('adleads.brand')} value={brandId} options={props.brands.map((brand) => ({ value: brand.id, label: brand.name }))} onChange={(event) => void pickBrand(event.target.value)} />
      {flow && (
        <div className="leads-stack">
          <div className="leads-source-head">
            <StatusChip tone={flow.enabled ? 'success' : 'neutral'}>{flow.enabled ? t('leads.qualifying.on') : t('leads.qualifying.off')}</StatusChip>
            {flow.updatedAt && <span className="muted">{t('leads.qualifying.updated', { by: flow.updatedBy ?? '', at: formatDateTime(t, flow.updatedAt, props.timeZone) })}</span>}
          </div>
          <CheckboxField label={t('leads.qualifying.enabled')} disabled={!edit} checked={flow.enabled} onChange={(event) => setFlow({ ...flow, enabled: event.target.checked })} />
          <Fieldset legend={t('leads.qualifying.sources')}>
            {QUALIFYING_SOURCES.map((source) => (
              <CheckboxField
                key={source}
                label={t(`leads.source.${keyPart(source)}` as MessageKey)}
                disabled={!edit}
                checked={flow.sources.includes(source)}
                onChange={(event) => setFlow({ ...flow, sources: event.target.checked ? [...flow.sources, source] : flow.sources.filter((item) => item !== source) })}
              />
            ))}
          </Fieldset>
          {errors.sources && <p className="field-error">{errors.sources}</p>}
          {flow.questions.length === 0 && <p className="muted">{t('leads.qualifying.noQuestions')}</p>}
          {flow.questions.map((question, index) => (
            <Fieldset key={index} legend={t('leads.qualifying.question', { number: index + 1 })}>
              <div className="leads-grid">
                <SelectField
                  label={t('leads.qualifying.kind')}
                  disabled={!edit}
                  value={question.kind}
                  options={[
                    { value: 'text', label: t('leads.qualifying.kindText') },
                    { value: 'buttons', label: t('leads.qualifying.kindButtons') },
                  ]}
                  onChange={(event) => setQuestion(index, { kind: event.target.value as Question['kind'], options: event.target.value === 'buttons' && question.options.length < 2 ? ['', ''] : question.options })}
                />
                <SelectField
                  label={t('leads.qualifying.field')}
                  disabled={!edit}
                  error={errors[`questions.${index}.field`]}
                  value={question.field}
                  options={QUALIFYING_FIELDS.map((field) => ({ value: field, label: t(`leads.qualifying.fieldName.${field}` as MessageKey) }))}
                  onChange={(event) => setQuestion(index, { field: event.target.value })}
                />
              </div>
              <TextField label={t('leads.qualifying.text')} required disabled={!edit} maxLength={300} error={errors[`questions.${index}.text`]} value={question.text} onChange={(event) => setQuestion(index, { text: event.target.value })} />
              {question.kind === 'buttons' && (
                <div className="leads-grid">
                  {[0, 1, 2].map((at) => (
                    <TextField
                      key={at}
                      label={t('leads.qualifying.option', { number: at + 1 })}
                      required={at < 2}
                      disabled={!edit}
                      maxLength={20}
                      error={at === 0 ? errors[`questions.${index}.options`] : undefined}
                      value={question.options[at] ?? ''}
                      onChange={(event) => {
                        const options = [...question.options];
                        options[at] = event.target.value;
                        setQuestion(index, { options });
                      }}
                    />
                  ))}
                </div>
              )}
              {edit && (
                <Button size="sm" icon="delete" onClick={() => setFlow({ ...flow, questions: flow.questions.filter((_, at) => at !== index) })}>
                  {t('leads.qualifying.removeQuestion')}
                </Button>
              )}
            </Fieldset>
          ))}
          {errors.questions && <p className="field-error">{errors.questions}</p>}
          {edit && (
            <div className="leads-source-actions">
              <Button size="sm" icon="add" disabled={flow.questions.length >= flow.maxQuestions} onClick={() => setFlow({ ...flow, questions: [...flow.questions, blankQuestion()] })}>
                {t('leads.qualifying.addQuestion', { max: flow.maxQuestions })}
              </Button>
              <Button variant="primary" loading={busy} onClick={() => void save()}>
                {t('leads.qualifying.save')}
              </Button>
            </div>
          )}
          {!edit && <p className="muted">{t('adleads.readOnly')}</p>}
        </div>
      )}
    </Card>
  );
}

const RUN_TONE: Record<string, 'success' | 'info' | 'warning' | 'error' | 'neutral'> = { queued: 'info', waiting: 'info', done: 'success', window_closed: 'warning', blocked: 'warning', failed: 'error', expired: 'neutral' };

/** On a lead's page: how far the qualifying questions got, and the answers (masked without contacts:view). */
export function QualifyingRunCard(props: { leadId: string }) {
  const { t } = useI18n();
  const [run, setRun] = useState<QualifyingRun | null>(null);

  useEffect(() => {
    let live = true;
    void api<{ run: QualifyingRun | null }>(`/v1/qualifying-flows/leads/${props.leadId}`).then((result) => {
      if (live && result.ok) setRun(result.data.run);
    });
    return () => {
      live = false;
    };
  }, [props.leadId]);

  if (!run) return null;
  return (
    <Card title={t('leads.qualifying.runTitle')}>
      <div className="leads-source-head">
        <StatusChip tone={RUN_TONE[run.state] ?? 'neutral'}>{t(`leads.qualifying.state.${codeKey(run.state)}` as MessageKey)}</StatusChip>
        <span className="muted">{t('leads.qualifying.progress', { step: run.step, total: run.total })}</span>
      </div>
      <ol className="leads-consents">
        {run.questions.map((question) => (
          <li key={question.id}>
            <strong>{question.text}</strong>
            <div className="muted">{question.answer ?? t('leads.qualifying.noAnswer')}</div>
          </li>
        ))}
      </ol>
      {run.reasons.length > 0 && <p className="field-error">{run.reasons.map((reason) => reason.message ?? reason.code).join(' · ')}</p>}
    </Card>
  );
}
