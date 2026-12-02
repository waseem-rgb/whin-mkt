'use client';

import { Button, Card, CheckboxField, ErrorState, PageHeader, SelectField, Skeleton, StatusChip, TextAreaField, TextField, useToast } from '@whinora/whin-ui';
import { AiChip } from '@whinora/whin-ui/mkt';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ContentNav } from '@/components/content/content-nav';
import type { MessageKey } from '@/i18n/catalogue';
import { useI18n } from '@/i18n/i18n-provider';
import { api, fieldErrors } from '@/lib/api-client';
import { LANGS, type Lang } from '@/lib/content';
import { BRIEF_FIELDS, CATEGORIES, type Category, type Channel, channelKey, DRAFT_CHANNELS, type DraftResult, draftReasonText, fixText, warningText } from '@/lib/templates';
import { AiRunLog } from './ai-run-log';
import { TemplateChecks, TemplatePreview } from './template-preview';

type Brand = { id: string; name: string };

/**
 * M05-05: "Draft with AI" — a brief (goal, audience, offer, key points, tone notes), the brand,
 * channel, category and one or more languages → the Content agent writes one draft per language
 * (natively, in the brand voice, checked like any save). Each saved draft is a Draft template shown
 * in an AI chip (confidence, reasons, what the app fixed) with Accept / Change / Dismiss; a
 * language that could not be drafted shows why and its run log. Nothing is submitted for approval.
 */
export function TemplateDraftAi(props: { brands: Brand[]; initialChannel?: Channel; initial?: DraftResult[] | null; initialChannelOfResults?: Channel }) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const uiLang = (LANGS as string[]).includes(locale) ? (locale as Lang) : 'en';
  const [brandId, setBrandId] = useState(props.brands[0]?.id ?? '');
  const [channel, setChannel] = useState<Channel>(props.initialChannel ?? 'email');
  const [category, setCategory] = useState<Category>('promotional');
  const [languages, setLanguages] = useState<Lang[]>([uiLang]);
  const [brief, setBrief] = useState<Record<string, string>>({ goal: '', audience: '', offer: '', keyPoints: '', tone: '' });
  const [name, setName] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [results, setResults] = useState<DraftResult[] | null>(props.initial ?? null);
  const [resultChannel, setResultChannel] = useState<Channel>(props.initialChannelOfResults ?? channel);
  const [decided, setDecided] = useState<Record<string, 'accepted' | 'dismissed'>>({});
  const [runLog, setRunLog] = useState<string | null>(null);

  function toggle(language: Lang, on: boolean) {
    setLanguages((current) => (on ? LANGS.filter((item) => item === language || current.includes(item)) : current.filter((item) => item !== language)));
  }

  async function draft() {
    setProblem(null);
    setErrors({});
    if (!brief.goal!.trim()) {
      setErrors({ 'brief.goal': t('templates.ai.goalRequired') });
      return;
    }
    if (!languages.length) {
      setErrors({ languages: t('templates.ai.languageRequired') });
      return;
    }
    setBusy('draft');
    const body = {
      brandId,
      channel,
      category,
      languages,
      brief: Object.fromEntries(Object.entries(brief).map(([key, value]) => [key, value.trim()]).filter(([, value]) => value)),
      ...(name.trim() && { name: name.trim() }),
    };
    const result = await api<{ results: DraftResult[] }>('/v1/templates/draft', { method: 'POST', body });
    setBusy(null);
    if (!result.ok) {
      setErrors(fieldErrors(result.problem));
      setProblem(result.problem.message || t('templates.ai.failed'));
      return;
    }
    setDecided({});
    setResultChannel(channel);
    setResults(result.data.results);
  }

  async function decide(templateId: string, decision: 'accepted' | 'dismissed') {
    setBusy(`${decision}-${templateId}`);
    const result = await api(`/v1/templates/${templateId}/ai-draft`, { method: 'POST', body: { decision } });
    setBusy(null);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    setDecided((current) => ({ ...current, [templateId]: decision }));
    toast.show({ tone: decision === 'accepted' ? 'success' : 'info', message: t(decision === 'accepted' ? 'templates.ai.acceptedToast' : 'templates.ai.dismissedToast') });
  }

  const chipLabels = {
    level: { high: t('copilot.chip.level.high'), medium: t('copilot.chip.level.medium'), low: t('copilot.chip.level.low') },
    why: t('copilot.chip.why'),
    accept: t('templates.ai.accept'),
    change: t('templates.ai.change'),
    dismiss: t('copilot.chip.dismiss'),
    accepted: t('templates.ai.accepted'),
  };

  return (
    <>
      <PageHeader linkAs={Link} title={t('templates.ai.title')} subtitle={t('templates.ai.subtitle')} breadcrumbs={[{ label: t('templates.title'), href: '/content/templates' }, { label: t('templates.ai.title') }]} />
      <ContentNav />
      {!results && (
        <Card className="tpl-draft-form" title={t('templates.ai.brief')} icon="ai">
          <div className="content-form">
            <div className="tpl-draft-row">
              <SelectField label={t('templates.field.brandId')} value={brandId} error={errors.brandId} options={props.brands.map((brand) => ({ value: brand.id, label: brand.name }))} onChange={(event) => setBrandId(event.target.value)} />
              <SelectField label={t('templates.field.channel')} value={channel} error={errors.channel} options={DRAFT_CHANNELS.map((value) => ({ value, label: t(channelKey(value)) }))} onChange={(event) => setChannel(event.target.value as Channel)} />
              <SelectField label={t('templates.field.category')} value={category} options={CATEGORIES.map((value) => ({ value, label: t(`templates.category.${value}` as MessageKey) }))} onChange={(event) => setCategory(event.target.value as Category)} />
            </div>
            <fieldset className="tpl-draft-languages">
              <legend>{t('templates.ai.languages')}</legend>
              <p className="content-muted">{t('templates.ai.languagesHelp')}</p>
              <div className="content-chips">
                {LANGS.map((language) => (
                  <CheckboxField key={language} label={t(`content.lang.${language}` as MessageKey)} checked={languages.includes(language)} onChange={(event) => toggle(language, event.target.checked)} />
                ))}
              </div>
              {errors.languages && (
                <p className="tpl-error" role="alert">
                  {errors.languages}
                </p>
              )}
            </fieldset>
            {BRIEF_FIELDS.map((item) =>
              item.multiline ? (
                <TextAreaField
                  key={item.field}
                  label={t(`templates.ai.field.${item.field}` as MessageKey)}
                  help={t(`templates.ai.help.${item.field}` as MessageKey)}
                  value={brief[item.field]}
                  maxLength={item.max}
                  error={errors[`brief.${item.field}`]}
                  onChange={(event) => setBrief((current) => ({ ...current, [item.field]: event.target.value }))}
                />
              ) : (
                <TextField
                  key={item.field}
                  label={t(`templates.ai.field.${item.field}` as MessageKey)}
                  help={t(`templates.ai.help.${item.field}` as MessageKey)}
                  value={brief[item.field]}
                  maxLength={item.max}
                  required={item.field === 'goal'}
                  error={errors[`brief.${item.field}`]}
                  onChange={(event) => setBrief((current) => ({ ...current, [item.field]: event.target.value }))}
                />
              ),
            )}
            <TextField label={t('templates.ai.field.name')} help={t('templates.ai.help.name')} value={name} maxLength={100} error={errors.name} onChange={(event) => setName(event.target.value)} />
            <p className="content-muted">{t('templates.ai.privacy')}</p>
            <div className="tpl-draft-actions">
              <Button variant="primary" icon="ai" loading={busy === 'draft'} onClick={() => void draft()}>
                {t('templates.ai.draft')}
              </Button>
            </div>
            {busy === 'draft' && (
              <div role="status">
                <p className="content-muted">{t('templates.ai.drafting')}</p>
                <Skeleton lines={4} />
              </div>
            )}
            {problem && <ErrorState title={t('templates.ai.failed')} text={problem} />}
          </div>
        </Card>
      )}
      {results && (
        <div className="tpl-draft-results">
          <p className="content-muted">{t('templates.ai.nextStep')}</p>
          {results.map((result) =>
            result.status === 'created' ? (
              <Card key={result.language} className="tpl-draft-result">
                <AiChip
                  title={t('templates.ai.chipTitle', { language: t(`content.lang.${result.language}` as MessageKey) })}
                  confidence={result.confidence}
                  reasons={[...result.reasons, ...result.fixes.map((fix) => fixText(t, fix)), ...result.warnings.map((warning) => warningText(t, warning))]}
                  labels={chipLabels}
                  state={decided[result.templateId] === 'accepted' ? 'accepted' : 'open'}
                  busy={busy?.endsWith(result.templateId)}
                  onAccept={decided[result.templateId] ? undefined : () => void decide(result.templateId, 'accepted')}
                  onChange={() => router.push(`/content/templates/${result.templateId}`)}
                  onDismiss={() => void decide(result.templateId, 'dismissed')}
                >
                  <p className="tpl-draft-name">
                    <bdi>{result.name}</bdi> <StatusChip tone="neutral">{t('templates.status.draft')}</StatusChip> <StatusChip tone="info" icon="ai">{t('templates.ai.marker')}</StatusChip>
                  </p>
                </AiChip>
                {decided[result.templateId] === 'dismissed' ? (
                  <p className="content-muted" role="status">
                    {t('templates.ai.dismissedNote')}
                  </p>
                ) : (
                  <>
                    <TemplatePreview channel={resultChannel} preview={result.preview} compact />
                    <TemplateChecks channel={resultChannel} preview={result.preview} />
                  </>
                )}
                <div className="tpl-draft-actions">
                  <Button variant="tertiary" icon="info" onClick={() => setRunLog(result.runId)}>
                    {t('templates.ai.runLog')}
                  </Button>
                  {decided[result.templateId] !== 'dismissed' && (
                    <Button icon="edit" onClick={() => router.push(`/content/templates/${result.templateId}`)}>
                      {t('templates.ai.openEditor')}
                    </Button>
                  )}
                </div>
              </Card>
            ) : (
              <Card key={result.language} className="tpl-draft-result">
                <ErrorState title={t('templates.ai.failedLanguage', { language: t(`content.lang.${result.language}` as MessageKey) })} text={t('templates.ai.failedText')} />
                <ul className="tpl-checks" aria-label={t('templates.ai.reasons')}>
                  {result.reasons.map((reason, index) => (
                    <li key={`${reason.code}-${index}`}>
                      <StatusChip tone="error">{t('templates.check.blocks')}</StatusChip>
                      <span>{draftReasonText(t, reason, resultChannel)}</span>
                    </li>
                  ))}
                </ul>
                {result.runId && (
                  <div className="tpl-draft-actions">
                    <Button variant="tertiary" icon="info" onClick={() => setRunLog(result.runId)}>
                      {t('templates.ai.runLog')}
                    </Button>
                  </div>
                )}
              </Card>
            ),
          )}
          <div className="tpl-draft-actions">
            <Button onClick={() => setResults(null)}>{t('templates.ai.again')}</Button>
            <Button variant="tertiary" onClick={() => router.push('/content/templates')}>
              {t('templates.ai.backToTemplates')}
            </Button>
          </div>
        </div>
      )}
      {runLog && <AiRunLog runId={runLog} onClose={() => setRunLog(null)} />}
    </>
  );
}
