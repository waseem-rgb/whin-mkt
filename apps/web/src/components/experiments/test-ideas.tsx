'use client';
// M27-06: "Suggest test ideas" — up to 3 ideas from the AI (the AI chip, with its confidence and
// reasons) or, when the AI is off, over budget or not allowed in the region, from the rules (labelled
// as such). "Use this idea" only opens a filled Draft form: the person saves and starts it (WD-388).

import { Button, StatusChip } from '@whinora/whin-ui';
import { AiChip } from '@whinora/whin-ui/mkt';
import { useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';
import { keyPart, type TestIdea, type TestIdeas } from '@/lib/experiments';

export function TestIdeasButton(props: { campaignId?: string; canUse?: (idea: TestIdea) => boolean; onUse?: (idea: TestIdea) => void }) {
  const { t, locale } = useI18n();
  const [answer, setAnswer] = useState<TestIdeas | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const number = (value: number) => new Intl.NumberFormat(locale).format(value);

  async function ask() {
    setBusy(true);
    setFailed(null);
    const result = await api<TestIdeas>('/v1/experiments/ideas', { method: 'POST', body: { ...(props.campaignId ? { campaignId: props.campaignId } : {}), language: locale } });
    setBusy(false);
    if (!result.ok) return setFailed(result.problem.message);
    setAnswer(result.data);
  }

  const labels = { level: { high: t('copilot.chip.level.high'), medium: t('copilot.chip.level.medium'), low: t('copilot.chip.level.low') }, why: t('copilot.chip.why') };
  const body = (idea: TestIdea) => (
    <div className="experiments-idea">
      <p>
        <strong>{t(`experiments.ideas.kind.${keyPart(idea.kind)}` as MessageKey)}</strong>
        {idea.channel ? ` · ${t(`experiments.ideas.channel.${idea.channel}` as MessageKey)}` : ''} · {t(`experiments.ideas.metric.${idea.metric}` as MessageKey)}
      </p>
      <p>{idea.hypothesis}</p>
      <ul className="experiments-facts">
        {idea.variants.map((variant, index) => (
          <li key={index}>
            {String.fromCharCode(65 + index)}: <bdi>{variant}</bdi>
          </li>
        ))}
      </ul>
      <p className="experiments-muted">
        {idea.peoplePerVariant === null
          ? t('experiments.ideas.peopleUnknown')
          : t('experiments.ideas.people', { n: number(idea.peoplePerVariant), baseline: String(idea.baselinePct), lift: String(idea.minLiftPct) })}
      </p>
      <p className="experiments-muted">{idea.why}</p>
      {props.onUse && (props.canUse?.(idea) ?? true) ? (
        <Button size="sm" onClick={() => props.onUse!(idea)}>
          {t('experiments.ideas.use')}
        </Button>
      ) : (
        <p className="experiments-muted">{t(props.campaignId ? 'experiments.ideas.useElsewhere' : 'experiments.ideas.useInCampaign')}</p>
      )}
    </div>
  );

  return (
    <div className="experiments-stack">
      <div className="experiments-toolbar">
        <Button icon="ai" onClick={() => void ask()} loading={busy}>
          {t('experiments.ideas.ask')}
        </Button>
        {answer && <span className="experiments-muted">{t('experiments.ideas.onlySuggestions')}</span>}
      </div>
      {failed && <p role="alert" className="experiments-alert">{failed}</p>}
      {answer && answer.source === 'rules' && (
        <p className="experiments-assessment-line">
          <StatusChip tone="neutral" icon="info">{t('experiments.ideas.rules')}</StatusChip> {t(`experiments.ideas.fallback.${keyPart(answer.fallback ?? 'ai_unavailable')}` as MessageKey)}
        </p>
      )}
      {answer &&
        answer.ideas.map((idea, index) =>
          answer.source === 'ai' ? (
            <AiChip key={index} title={t('experiments.ideas.title', { n: String(index + 1) })} confidence={answer.confidence} reasons={answer.reasons.map((code) => t(`experiments.ideas.reason.${keyPart(code)}` as MessageKey))} labels={labels}>
              {body(idea)}
            </AiChip>
          ) : (
            <section key={index} className="experiments-assessment" aria-label={t('experiments.ideas.title', { n: String(index + 1) })}>
              {body(idea)}
            </section>
          ),
        )}
    </div>
  );
}
