'use client';

import { Card, StatusChip, useToast } from '@whinora/whin-ui';
import { AiChip } from '@whinora/whin-ui/mkt';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { formatDate } from '@/i18n/dates';
import { amountDigits, formatMoney, type Grouping } from '@/i18n/format';
import type { MessageKey } from '@/i18n/catalogue';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';
import { channelKey, keyPart } from '@/lib/plans';
import type { Suggestion } from '../ai/contact-tag-suggestion';

export type PacingLevel = 'used_80' | 'over_forecast';
export type PacingLine = { slotId: string; period: string; campaignName: string; channel: string; budget: string; used: string; usedPercent: number; forecast: string; levels: PacingLevel[] };
export type PacingAlert = { id: string; planId: string; planName: string; slotId: string; level: PacingLevel; period: string; campaignName: string; channel: string; budget: string; used: string; forecast: string; currency: string; status: 'open' | 'acknowledged'; inboxRequestId: string | null };
export type Pacing = { planId: string; currency: string; asOf: string; status: string; lines: PacingLine[]; alerts: PacingAlert[]; suggestions: (Suggestion & { alertId: string })[]; pendingChange: boolean; removedLines?: { committed: string; actual: string } | null };

/** M03-06: a plan's pacing (forecasts, alerts, suggested fixes); null while loading or without access. */
export function usePacing(planId: string | null) {
  const [pacing, setPacing] = useState<Pacing | null>(null);
  const load = useCallback(async () => {
    if (!planId) return setPacing(null);
    const result = await api<Pacing>(`/v1/plans/${planId}/pacing`);
    setPacing(result.ok && Array.isArray(result.data?.alerts) && Array.isArray(result.data.lines) ? result.data : null);
  }, [planId]);
  useEffect(() => {
    void load();
  }, [load]);
  return { pacing, reload: load };
}

/** The pacing chip of one line: forecast over budget, 80 % used, or on pace. */
export function PacingChip(props: { line: PacingLine | undefined }) {
  const { t } = useI18n();
  const levels = props.line?.levels ?? [];
  if (!props.line) return null;
  if (!levels.length) return <StatusChip tone="success">{t('pacing.onTrack')}</StatusChip>;
  return (
    <span className="spend-sync">
      {levels.includes('over_forecast') && <StatusChip tone="error" icon="warning">{t('pacing.level.overForecast')}</StatusChip>}
      {levels.includes('used_80') && <StatusChip tone="warning">{t('pacing.level.used80')}</StatusChip>}
    </span>
  );
}

type LineRef = { campaignName: string; channel: string; period: string };

/**
 * M03-06: the plan's active pacing alerts, each with its Inbox notice, and the suggested fix as an
 * AI chip (Strategist agent): Accept opens a change request on the locked plan; Dismiss; Undo 30 s.
 */
export function PacingAlerts(props: { pacing: Pacing; grouping: Grouping; onChanged: () => void; showPlanLink?: boolean }) {
  const { t } = useI18n();
  const toast = useToast();
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const { pacing } = props;
  const lineLabel = (item: LineRef) => [item.campaignName, t(channelKey(item.channel)), item.period].join(' · ');
  const money = (value: string) => formatMoney(value, pacing.currency, props.grouping);
  const labels = {
    level: { high: t('copilot.chip.level.high'), medium: t('copilot.chip.level.medium'), low: t('copilot.chip.level.low') },
    why: t('copilot.chip.why'),
    accept: t('copilot.chip.accept'),
    dismiss: t('copilot.chip.dismiss'),
    accepted: t('pacing.fix.accepted'),
    undoFor: (seconds: number) => t('copilot.chip.undoFor', { seconds }),
  };

  async function decide(suggestion: Suggestion, action: 'accept' | 'dismiss' | 'undo') {
    setBusy(suggestion.id);
    const result = await api<Suggestion>(`/v1/ai/suggestions/${suggestion.id}/${action}`, { method: 'POST', body: {} });
    setBusy(null);
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message });
    toast.show({ tone: action === 'accept' ? 'success' : 'info', message: t(action === 'accept' ? 'pacing.fix.acceptedToast' : action === 'dismiss' ? 'pacing.fix.dismissed' : 'pacing.fix.undone') });
    props.onChanged();
    router.refresh();
  }

  const reasonText = (reason: Suggestion['reasons'][number]) => {
    const digits = (value: string) => {
      try {
        return amountDigits(value, pacing.currency, props.grouping);
      } catch {
        return value;
      }
    };
    const params = Object.fromEntries(Object.entries(reason.params).map(([key, value]) => [key, key === 'currency' || key === 'line' ? String(value) : digits(String(value))]));
    return t(`pacing.reason.${keyPart(reason.code.replace(/-/g, '_'))}` as MessageKey, params);
  };

  return (
    <Card title={t('pacing.alerts')} icon="warning" className="pacing-card">
      <p className="spend-muted spend-small">{t('pacing.asOf', { date: formatDate(t, `${pacing.asOf}T12:00:00Z`, 'UTC') })}</p>
      {pacing.removedLines && (
        <p className="spend-muted spend-small" role="note">
          {t('pacing.removedLines', { committed: formatMoney(pacing.removedLines.committed, pacing.currency, props.grouping), actual: formatMoney(pacing.removedLines.actual, pacing.currency, props.grouping) })}
        </p>
      )}
      {pacing.alerts.length === 0 ? (
        <p className="spend-muted">{t('pacing.alertsNone')}</p>
      ) : (
        <div className="pacing-alerts">
          {pacing.alerts.map((alert) => {
            const suggestion = pacing.suggestions.find((item) => item.alertId === alert.id && (item.status === 'proposed' || item.undoSecondsLeft > 0));
            const proposed = (suggestion?.proposed ?? {}) as { amount?: string; fromLabel?: string; toLabel?: string; fromLine?: LineRef; toLine?: LineRef };
            return (
              <div key={alert.id}>
                <div className={`pacing-alert${alert.level === 'over_forecast' ? ' over' : ''}`} role="note">
                  <p>
                    {alert.level === 'over_forecast'
                      ? t('pacing.alert.overForecast', { line: lineLabel(alert), forecast: money(alert.forecast), budget: money(alert.budget) })
                      : t('pacing.alert.used80', { line: lineLabel(alert), used: money(alert.used), budget: money(alert.budget), percent: String(Math.floor((Number(alert.used) / Math.max(Number(alert.budget), 0.01)) * 100)) })}
                  </p>
                  <StatusChip tone={alert.status === 'open' ? 'warning' : 'neutral'}>{t(alert.status === 'open' ? 'pacing.status.open' : 'pacing.status.acknowledged')}</StatusChip>
                  {props.showPlanLink && <Link href={`/plan/${alert.planId}?tab=budget`}>{t('pacing.openPlan')}</Link>}
                  {alert.inboxRequestId && alert.status === 'open' && <Link href={`/inbox/${alert.inboxRequestId}`}>{t('pacing.openNotice')}</Link>}
                </div>
                {suggestion && (
                  <AiChip
                    title={t('pacing.fix.title')}
                    confidence={suggestion.confidence}
                    reasons={suggestion.reasons.map(reasonText)}
                    labels={labels}
                    state={suggestion.status === 'proposed' ? 'open' : 'accepted'}
                    busy={busy === suggestion.id}
                    undoSeconds={suggestion.status === 'proposed' ? 30 : suggestion.undoSecondsLeft}
                    onAccept={() => void decide(suggestion, 'accept')}
                    onDismiss={() => void decide(suggestion, 'dismiss')}
                    onUndo={() => void decide(suggestion, 'undo')}
                  >
                    <bdi>{t('pacing.fix.move', { amount: money(proposed.amount ?? '0'), from: proposed.fromLine ? lineLabel(proposed.fromLine) : (proposed.fromLabel ?? ''), to: proposed.toLine ? lineLabel(proposed.toLine) : (proposed.toLabel ?? '') })}</bdi>
                  </AiChip>
                )}
              </div>
            );
          })}
        </div>
      )}
      {pacing.pendingChange && pacing.alerts.length > 0 && <p className="spend-muted spend-small">{t('pacing.pendingChange')}</p>}
    </Card>
  );
}
