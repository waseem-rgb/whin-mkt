'use client';

import { Button, Card, DataGrid, EmptyState, FactList, SegmentedControl, StatusChip, TextField, useToast } from '@whinora/whin-ui';
import { AiChip } from '@whinora/whin-ui/mkt';
import { useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDateTime } from '@/i18n/dates';
import { type Grouping, formatMoney, formatNumber } from '@/i18n/format';
import { useI18n } from '@/i18n/i18n-provider';
import { type BudgetChange, CHANGE_TONES, codePart, type PacedCampaign, type PacingAnswer } from '@/lib/ads';
import { api } from '@/lib/api-client';

const KNOWN_OUTCOMES = new Set(['instruction_like', 'agent_off']);

/**
 * M13-04: ads pacing by the Ads agent. Once a day (and on "Check now") the agent compares each ad
 * campaign's daily budget with what is left of its WHIN campaign budget and budget line. In Suggest
 * it leaves AI-chip suggestions (Apply / Dismiss); in Act (an Owner or Marketing manager turns it on)
 * it changes budgets itself within the per-change percent and the daily number. A budget that could
 * go over a cap is refused in code. Every change is in the log and can be undone. budget:view only.
 */
export function PacingPanel(props: { initial: PacingAnswer; timeZone: string; grouping: Grouping }) {
  const { t } = useI18n();
  const toast = useToast();
  const [answer, setAnswer] = useState(props.initial);
  const [busy, setBusy] = useState<string | null>(null);
  const [mode, setMode] = useState(answer.settings.mode);
  const [percent, setPercent] = useState(String(answer.settings.maxChangePercent));
  const [perDay, setPerDay] = useState(String(answer.settings.maxChangesPerDay));
  const [problem, setProblem] = useState<string | null>(null);
  const when = (value: string) => formatDateTime(t, value, props.timeZone);
  const n = (value: number) => formatNumber(value, props.grouping);
  const money = (amount: string, currency: string) => formatMoney(amount, currency, props.grouping);
  const platform = (value: string) => t(`ads.platform.${value}` as MessageKey);

  async function call(key: string, path: string, method: 'PUT' | 'POST', body?: unknown, done?: string) {
    setBusy(key);
    setProblem(null);
    const result = await api<PacingAnswer>(path, { method, ...(body === undefined ? {} : { body }) });
    setBusy(null);
    if (!result.ok) {
      const message = result.problem.fields[0]?.message ?? result.problem.message;
      if (key === 'settings') setProblem(message);
      return toast.show({ tone: 'error', message });
    }
    setAnswer(result.data);
    if (done) toast.show({ tone: 'success', message: done });
  }

  const reasonText = (reason: BudgetChange['reasons'][number], currency: string) => {
    const params = reason.params ?? {};
    const amount = (value: unknown) => (typeof value === 'string' ? money(value, currency) : '');
    // A cap already spent past its end reads "over by", not "a negative amount left".
    const over = typeof params.remaining === 'string' && params.remaining.startsWith('-') && reason.code.startsWith('pacing_over_');
    return t(`ads.pacing.reason.${codePart(reason.code)}${over ? '-spent' : ''}` as MessageKey, {
      remaining: over ? amount(String(params.remaining).slice(1)) : amount(params.remaining),
      planned: amount(params.planned),
      days: n(Number(params.days ?? 0)),
      used: n(Number(params.used ?? 0)),
      results: n(Number(params.results ?? 0)),
    });
  };

  const suggestions = answer.changes.filter((change) => change.status === 'suggested');
  const log = answer.changes.filter((change) => change.status !== 'suggested');
  const latestApplied = new Map<string, string>();
  for (const change of answer.changes) if (change.status === 'applied' && !latestApplied.has(change.adCampaign.id)) latestApplied.set(change.adCampaign.id, change.id);
  const settingsDirty = mode !== answer.settings.mode || percent !== String(answer.settings.maxChangePercent) || perDay !== String(answer.settings.maxChangesPerDay);
  const check = answer.latestCheck;

  return (
    <div className="ads-stack ads-section">
      <p className="ads-muted">{t('ads.pacing.intro')}</p>
      <div className="ads-cards">
        <Card title={t('ads.pacing.settings')} titleAs="h3">
          <div className="ads-stack">
            {answer.canEditSettings ? (
              <>
                <SegmentedControl
                  label={t('ads.pacing.mode')}
                  value={mode}
                  options={[
                    { value: 'suggest', label: t('ads.pacing.mode.suggest') },
                    { value: 'act', label: t('ads.pacing.mode.act') },
                  ]}
                  onChange={setMode}
                />
                <p className="ads-muted">{t(mode === 'act' ? 'ads.pacing.mode.actHelp' : 'ads.pacing.mode.suggestHelp')}</p>
                <div className="ads-inline">
                  <TextField label={t('ads.pacing.maxPercent')} inputMode="numeric" value={percent} onChange={(event) => setPercent(event.target.value)} help={t('ads.pacing.maxPercentHelp')} />
                  <TextField label={t('ads.pacing.maxPerDay')} inputMode="numeric" value={perDay} onChange={(event) => setPerDay(event.target.value)} help={t('ads.pacing.maxPerDayHelp')} />
                </div>
                {problem && (
                  <p role="alert" className="field-error">
                    {problem}
                  </p>
                )}
                <div>
                  <Button
                    variant="primary"
                    icon="save"
                    disabled={!settingsDirty}
                    loading={busy === 'settings'}
                    onClick={() => void call('settings', '/v1/ads/pacing/settings', 'PUT', { mode, maxChangePercent: Number(percent), maxChangesPerDay: Number(perDay) }, t('ads.pacing.saved'))}
                  >
                    {t('ads.save')}
                  </Button>
                </div>
              </>
            ) : (
              <FactList
                facts={[
                  { id: 'mode', label: t('ads.pacing.mode'), value: t(`ads.pacing.mode.${answer.settings.mode}` as MessageKey) },
                  { id: 'percent', label: t('ads.pacing.maxPercent'), value: `${n(answer.settings.maxChangePercent)} %` },
                  { id: 'day', label: t('ads.pacing.maxPerDay'), value: n(answer.settings.maxChangesPerDay) },
                ]}
              />
            )}
            {answer.settings.updatedBy && answer.settings.updatedAt && <p className="ads-muted">{t('ads.conversions.updatedBy', { name: answer.settings.updatedBy, when: when(answer.settings.updatedAt) })}</p>}
            <p className="ads-muted">{t('ads.pacing.capRule')}</p>
          </div>
        </Card>
        <Card
          title={t('ads.pacing.latest')}
          titleAs="h3"
          actions={
            answer.canCheck ? (
              <Button size="sm" icon="ai" disabled={!answer.agent.enabled} loading={busy === 'check'} onClick={() => void call('check', '/v1/ads/pacing/check', 'POST', undefined, t('ads.pacing.checked'))}>
                {t('ads.pacing.checkNow')}
              </Button>
            ) : undefined
          }
        >
          <div className="ads-stack">
            {!answer.agent.enabled && <p className="ads-error">{t('ads.pacing.agentOff')}</p>}
            {check ? (
              <>
                <p className="ads-inline">
                  <StatusChip tone={check.status === 'done' ? 'success' : check.status === 'held' ? 'warning' : 'neutral'}>{t(`ads.pacing.check.${check.status}` as MessageKey)}</StatusChip>
                  <span>{when(check.at)}</span>
                  <span className="ads-muted">{t(`ads.pacing.trigger.${check.trigger}` as MessageKey)}</span>
                </p>
                <p>{t('ads.pacing.checkLine', { campaigns: n(check.campaigns), suggestions: n(check.suggestions), applied: n(check.applied) })}</p>
                {check.outcomeCode && <p className="ads-muted">{KNOWN_OUTCOMES.has(check.outcomeCode) ? t(`ads.pacing.outcome.${codePart(check.outcomeCode)}` as MessageKey) : t('ads.pacing.outcome.other', { code: check.outcomeCode })}</p>}
              </>
            ) : (
              <p className="ads-muted">{t('ads.pacing.noCheck')}</p>
            )}
            <p className="ads-muted">{t('ads.pacing.autonomy', { autonomy: t(`ads.pacing.autonomy.${codePart(answer.agent.autonomy)}` as MessageKey) })}</p>
          </div>
        </Card>
      </div>

      <h2 className="ads-heading">{t('ads.pacing.suggestions')}</h2>
      {suggestions.length === 0 ? (
        <p className="ads-muted">{t('ads.pacing.noSuggestions')}</p>
      ) : (
        <div className="ads-cards">
          {suggestions.map((change) => (
            <AiChip
              key={change.id}
              title={t(change.direction === 'raise' ? 'ads.pacing.raise' : 'ads.pacing.lower', { name: change.adCampaign.name })}
              confidence={change.confidence}
              reasons={change.reasons.map((reason) => reasonText(reason, change.currency))}
              reasonsOpen
              busy={busy === `apply:${change.id}` || busy === `dismiss:${change.id}`}
              labels={{ level: { high: t('copilot.chip.level.high'), medium: t('copilot.chip.level.medium'), low: t('copilot.chip.level.low') }, why: t('copilot.chip.why'), accept: t('ads.pacing.apply'), dismiss: t('ads.pacing.dismiss') }}
              {...(answer.canChange
                ? {
                    onAccept: () => void call(`apply:${change.id}`, `/v1/ads/pacing/changes/${change.id}/apply`, 'POST', undefined, t('ads.pacing.applied')),
                    onDismiss: () => void call(`dismiss:${change.id}`, `/v1/ads/pacing/changes/${change.id}/dismiss`, 'POST', undefined, t('ads.pacing.dismissed')),
                  }
                : {})}
            >
              <p className="ads-number">
                {t('ads.pacing.fromTo', { from: money(change.before, change.currency), to: money(change.after, change.currency) })}
              </p>
              <p className="ads-muted">
                {platform(change.adCampaign.platform)} · <bdi>{change.adCampaign.account}</bdi>
              </p>
            </AiChip>
          ))}
        </div>
      )}

      <h2 className="ads-heading">{t('ads.pacing.campaigns')}</h2>
      {answer.campaigns.length === 0 ? (
        <EmptyState title={t('ads.campaigns.emptyTitle')} text={t('ads.campaigns.emptyText')} />
      ) : (
        <DataGrid
          label={t('ads.pacing.campaigns')}
          rows={answer.campaigns}
          rowKey={(row) => row.id}
          columns={[
            { id: 'name', header: t('ads.campaign.name'), value: (row: PacedCampaign) => row.name, render: (row: PacedCampaign) => <bdi>{row.name}</bdi>, mobile: 'title', sortable: true },
            { id: 'account', header: t('ads.campaign.account'), value: (row: PacedCampaign) => `${platform(row.account.platform)} · ${row.account.name}`, desktopOnly: true },
            { id: 'budget', header: t('ads.pacing.dailyBudget'), value: (row: PacedCampaign) => Number(row.dailyBudget ?? 0), render: (row: PacedCampaign) => <span className="ads-number">{row.dailyBudget === null ? '' : money(row.dailyBudget, row.currency)}</span>, mobile: 'subtitle', align: 'end' as const, sortable: true },
            { id: 'avg', header: t('ads.pacing.averageSpend'), value: (row: PacedCampaign) => Number(row.averageSpend), render: (row: PacedCampaign) => <span className="ads-number">{money(row.averageSpend, row.currency)}</span>, desktopOnly: true, align: 'end' as const },
            { id: 'results', header: t('ads.pacing.results7'), value: (row: PacedCampaign) => row.results7, render: (row: PacedCampaign) => <span className="ads-number">{n(row.results7)}</span>, desktopOnly: true, align: 'end' as const },
            {
              id: 'caps',
              header: t('ads.pacing.caps'),
              value: (row: PacedCampaign) => row.caps.length,
              render: (row: PacedCampaign) =>
                row.note ? (
                  <span className="ads-muted">{t(`ads.pacing.note.${codePart(row.note)}` as MessageKey)}</span>
                ) : (
                  <span className="ads-stack">
                    {row.caps.map((cap) => (
                      <span key={`${cap.kind}${cap.label}`} className="ads-number">
                        {t(`ads.pacing.cap.${cap.kind}` as MessageKey, { name: cap.label, remaining: money(cap.remaining, answer.currency), days: cap.daysLeft === null ? '—' : n(cap.daysLeft) })}
                      </span>
                    ))}
                  </span>
                ),
              mobile: true,
            },
          ]}
        />
      )}

      <h2 className="ads-heading">{t('ads.pacing.log')}</h2>
      {log.length === 0 ? (
        <p className="ads-muted">{t('ads.pacing.noLog')}</p>
      ) : (
        <DataGrid
          label={t('ads.pacing.log')}
          rows={log}
          rowKey={(row) => row.id}
          columns={[
            { id: 'when', header: t('ads.conversions.at'), value: (row: BudgetChange) => row.appliedAt ?? row.createdAt, render: (row: BudgetChange) => when(row.appliedAt ?? row.createdAt), desktopOnly: true, sortable: true },
            { id: 'campaign', header: t('ads.campaign.name'), value: (row: BudgetChange) => row.adCampaign.name, render: (row: BudgetChange) => <bdi>{row.adCampaign.name}</bdi>, mobile: 'title' },
            { id: 'change', header: t('ads.pacing.change'), value: (row: BudgetChange) => Number(row.after), render: (row: BudgetChange) => <span className="ads-number">{t('ads.pacing.fromTo', { from: money(row.before, row.currency), to: money(row.after, row.currency) })}</span>, mobile: 'subtitle' },
            { id: 'by', header: t('ads.pacing.by'), value: (row: BudgetChange) => row.by, desktopOnly: true },
            {
              id: 'status',
              header: t('ads.campaign.status'),
              value: (row: BudgetChange) => row.status,
              render: (row: BudgetChange) => (
                <span className="ads-inline">
                  <StatusChip tone={CHANGE_TONES[row.status]}>{t(`ads.pacing.status.${row.status}` as MessageKey)}</StatusChip>
                  {row.undoOf && <span className="ads-muted">{t('ads.pacing.isUndo')}</span>}
                  {row.undoneBy && <span className="ads-muted">{t('ads.pacing.undoneBy', { name: row.undoneBy })}</span>}
                  {answer.canChange && row.status === 'applied' && !row.undoOf && latestApplied.get(row.adCampaign.id) === row.id && (
                    <Button size="sm" variant="tertiary" icon="undo" loading={busy === `undo:${row.id}`} onClick={() => void call(`undo:${row.id}`, `/v1/ads/pacing/changes/${row.id}/undo`, 'POST', undefined, t('ads.pacing.undone'))}>
                      {t('ads.pacing.undo')}
                    </Button>
                  )}
                </span>
              ),
              mobile: true,
            },
          ]}
        />
      )}
    </div>
  );
}
