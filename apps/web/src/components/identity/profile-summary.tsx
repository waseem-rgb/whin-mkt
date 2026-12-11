'use client';

import { Button, Card } from '@whinora/whin-ui';
import { AiChip } from '@whinora/whin-ui/mkt';
import { useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';

export const SUMMARY_SOURCES = ['who', 'account', 'service', 'consent', 'interests', 'engagement', 'scores', 'next_step'] as const;
export type SummarySource = (typeof SUMMARY_SOURCES)[number];
export type ProfileSummary = {
  sentences: { text: string; sources: SummarySource[] }[];
  madeBy: 'ai' | 'code';
  serviceOnly: boolean;
  language: 'en' | 'ar' | 'hi';
  at: string;
  cached: boolean;
};

const SOURCE_KEYS: Record<SummarySource, MessageKey> = {
  who: 'identity.summary.source.who',
  account: 'identity.summary.source.account',
  service: 'identity.summary.source.service',
  consent: 'identity.summary.source.consent',
  interests: 'identity.summary.source.interests',
  engagement: 'identity.summary.source.engagement',
  scores: 'identity.summary.source.scores',
  next_step: 'identity.summary.source.nextStep',
};

/**
 * M21-07: the AI profile summary (AI chip): 3–5 sentences in the reader's language, which facts it
 * used and when it was made. Made on demand and cached until the profile changes.
 */
export function ProfileSummaryCard(props: { contactId: string; initial: ProfileSummary | null; timeZone: string }) {
  const { t, locale } = useI18n();
  const [summary, setSummary] = useState<ProfileSummary | null>(props.initial?.language === locale ? props.initial : null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const chipLabels = { level: { high: t('copilot.chip.level.high'), medium: t('copilot.chip.level.medium'), low: t('copilot.chip.level.low') }, why: t('copilot.chip.why') };

  async function summarise(refresh: boolean) {
    setBusy(true);
    setProblem(null);
    const result = await api<ProfileSummary>(`/v1/contacts/${props.contactId}/ai-summary`, { method: 'POST', body: { language: locale, refresh } });
    setBusy(false);
    if (result.ok) setSummary(result.data);
    else setProblem(result.problem.message || t('identity.summary.failed'));
  }

  const sources = summary ? SUMMARY_SOURCES.filter((source) => summary.sentences.some((sentence) => sentence.sources.includes(source))) : [];
  const reasons = summary ? [t(summary.madeBy === 'ai' ? 'identity.summary.why.ai' : 'identity.summary.why.code'), ...(summary.serviceOnly ? [t('identity.summary.why.serviceOnly')] : [])] : [];

  return (
    <Card title={t('identity.summary.title')} titleAs="h2" className="identity-card">
      {summary ? (
        <AiChip title={t('identity.summary.chip')} reasons={reasons} labels={chipLabels}>
          <p className="profile-summary-text">{summary.sentences.map((sentence) => sentence.text).join(' ')}</p>
          <p className="muted small">{t('identity.summary.sources', { sources: sources.map((source) => t(SOURCE_KEYS[source])).join(locale === 'ar' ? '، ' : ', ') })}</p>
          <p className="muted small">{t(summary.madeBy === 'ai' ? 'identity.summary.madeAi' : 'identity.summary.madeCode', { at: formatDateTime(t, summary.at, props.timeZone) })}</p>
        </AiChip>
      ) : (
        <p className="muted">{t('identity.summary.none')}</p>
      )}
      <div className="identity-actions">
        <Button icon="ai" loading={busy} onClick={() => void summarise(Boolean(summary))}>
          {summary ? t('identity.summary.refresh') : t('identity.summary.ask')}
        </Button>
      </div>
      {problem && (
        <p className="field-error" role="alert">
          {problem}
        </p>
      )}
    </Card>
  );
}
