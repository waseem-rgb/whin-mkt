'use client';

import { Button, Card, KpiCard, KpiStrip, StatusChip, useToast } from '@whinora/whin-ui';
import Link from 'next/link';
import { useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';
import { draftLink, type LoopRun, type LoopStep, OUTCOME_TONE, VERDICT_TONE } from '@/lib/agent-team';

const keyOf = (value: string) => value.replace(/_/g, '-');
/** An outcome, reason or error code (snake_case or kebab-case), not words. */
const CODE = /^[a-z0-9]+([_-][a-z0-9]+)*$/;



/** The words for an outcome, a policy reason, an error code (an unknown code: a general sentence). */
export function useAgentWords() {
  const { t } = useI18n();
  const known = (key: string) => {
    const text = t(key as MessageKey);
    return text === key ? null : text;
  };
  return {
    outcome: (outcome: string) => known(`agentTeam.outcome.${keyOf(outcome)}`) ?? outcome,
    // M29 fix: a code without words of its own (any error a tool may give) is never shown raw.
    reason: (reason: string) => known(`agentTeam.reason.${keyOf(reason)}`) ?? (CODE.test(reason) ? t('agentTeam.reason.other') : reason),
    phase: (phase: string | null) => (phase ? (known(`agentTeam.phase.${phase}`) ?? phase) : ''),
    agent: (agent: string, fallback: string) => known(`agentTeam.agent.${agent}`) ?? fallback,
    help: (agent: string) => known(`agentTeam.agentHelp.${agent}`),
    type: (type: string | null) => (type ? (known(`agentTeam.type.${keyOf(type)}`) ?? type) : ''),
  };
}

/** M29-09: what a simulated step would do — the policy's answer, the sends and spend it would use. */
function WouldDo(props: { step: LoopStep }) {
  const { t } = useI18n();
  const output = (props.step.output ?? {}) as { decision?: string; sends?: number; spend?: string };
  const decision = output.decision === 'auto' ? 'wouldRun' : output.decision === 'ask' ? 'wouldAsk' : 'wouldSuggest';
  return (
    <p>
      <strong>{t(`agentTeam.sim.${decision}` as MessageKey)}</strong>
      {output.sends ? ` · ${t('agentTeam.sim.sends', { count: output.sends })}` : ''}
      {output.spend && output.spend !== '0' && output.spend !== '0.00' ? ` · ${t('agentTeam.sim.spend', { spend: output.spend })}` : ''}
    </p>
  );
}

function Json(props: { value: unknown }) {
  return <pre className="agent-team-code ltr">{JSON.stringify(props.value, null, 2)}</pre>;
}

/**
 * M29-08: one agent run — the plan (and why), every step with its reason, what the policy answered,
 * its outcome, who approved it and Undo; the reviewer's verdict. M29-09: a simulation is labelled
 * as such everywhere and can be run for real.
 */
export function RunDetail(props: { run: LoopRun; timeZone: string; onChange: (run: LoopRun) => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const words = useAgentWords();
  const [busy, setBusy] = useState<string | null>(null);
  const { run } = props;

  async function undo(step: LoopStep) {
    setBusy(`undo-${step.seq}`);
    const result = await api<LoopRun>(`/v1/agents/runs/${run.id}/steps/${step.seq}/undo`, { method: 'POST' });
    setBusy(null);
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message });
    props.onChange(result.data);
    toast.show({ tone: 'success', message: t('agentTeam.run.undone') });
  }

  async function forReal() {
    setBusy('real');
    const result = await api<LoopRun>(`/v1/agents/runs/${run.id}/run-for-real`, { method: 'POST' });
    setBusy(null);
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message });
    props.onChange(result.data);
    toast.show({ tone: 'success', message: t('agentTeam.run.ranForReal') });
  }

  const counts = run.review?.counts;
  const tools = run.steps.filter((step) => step.kind === 'tool');
  return (
    <Card
      title={t('agentTeam.run.title', { agent: words.agent(run.agent, run.agentName), at: formatDateTime(t, run.startedAt, props.timeZone) })}
      titleAs="h2"
      actions={
        run.canRunForReal ? (
          <Button variant="primary" loading={busy === 'real'} onClick={() => void forReal()}>
            {t('agentTeam.run.forReal')}
          </Button>
        ) : undefined
      }
    >
      <div className="agent-team-stack">
        <div className="agent-team-row">
          {run.simulation && <StatusChip tone="info">{t('agentTeam.run.simulation')}</StatusChip>}
          <StatusChip tone={run.status === 'done' ? 'success' : run.status === 'failed' ? 'error' : 'neutral'}>{t(`agentTeam.status.${run.status}` as MessageKey)}</StatusChip>
          {run.review && <StatusChip tone={VERDICT_TONE[run.review.verdict] ?? 'neutral'}>{t(`agentTeam.verdict.${run.review.verdict}` as MessageKey)}</StatusChip>}
          <span className="muted">{t('agentTeam.run.for', { name: run.onBehalfOf })}</span>
        </div>
        {run.simulation && <p role="note">{t('agentTeam.run.simulationNote')}</p>}
        {run.realRunId && <p className="muted">{t('agentTeam.run.wasRunForReal')}</p>}
        {run.fromSimulation && <p className="muted">{t('agentTeam.run.fromSimulation')}</p>}
        <p>
          <strong>{t('agentTeam.run.goal')}</strong> {run.goal}
        </p>
        {run.outcomeCode && (
          <p className="field-error" role="alert">
            {words.reason(run.outcomeCode)}
          </p>
        )}
        {run.plan && (
          <div>
            <h3>{t('agentTeam.run.plan')}</h3>
            <p>
              {run.plan.summary} {run.plan.source === 'rules' && <span className="muted">{t('agentTeam.run.planRules')}</span>}
            </p>
          </div>
        )}
        {counts && (
          <KpiStrip label={t('agentTeam.run.counts')}>
            {run.simulation ? (
              <>
                <KpiCard label={t('agentTeam.run.wouldRun')} value={String(counts.wouldRun)} />
                <KpiCard label={t('agentTeam.run.wouldAsk')} value={String(counts.wouldAsk)} />
                <KpiCard label={t('agentTeam.run.refused')} value={String(counts.refused)} />
                <KpiCard label={t('agentTeam.run.wouldSend')} value={String(counts.sends)} unit={t('agentTeam.run.wouldSpend', { spend: counts.spend })} />
              </>
            ) : (
              <>
                <KpiCard label={t('agentTeam.run.done')} value={String(counts.done)} />
                <KpiCard label={t('agentTeam.run.waiting')} value={String(counts.waiting)} />
                <KpiCard label={t('agentTeam.run.suggested')} value={String(counts.suggested)} />
                <KpiCard label={t('agentTeam.run.refused')} value={String(counts.refused)} />
              </>
            )}
          </KpiStrip>
        )}
        <div>
          <h3>{t('agentTeam.run.steps')}</h3>
          {tools.length === 0 ? (
            <p className="muted">{t('agentTeam.run.noSteps')}</p>
          ) : (
            <ol className="agent-team-steps">
              {tools.map((step) => (
                <li key={step.seq}>
                  <div className="agent-team-row">
                    <strong className="ltr">{step.tool}</strong>
                    {step.actionType && <span className="muted">{words.type(step.actionType)}</span>}
                    <StatusChip tone={OUTCOME_TONE[step.outcome] ?? 'neutral'}>{words.outcome(step.outcome)}</StatusChip>
                    {step.undoneAt && <StatusChip tone="neutral">{t('agentTeam.run.undoneBy', { name: step.undoneBy ?? '' })}</StatusChip>}
                    {step.undoable && (
                      <Button variant="outline" size="sm" loading={busy === `undo-${step.seq}`} onClick={() => void undo(step)}>
                        {t('agentTeam.run.undo')}
                      </Button>
                    )}
                    {draftLink(step) && <Link href={draftLink(step)!}>{t('agentTeam.run.openDraft')}</Link>}
                    {step.inboxRequestId && step.outcome === 'approval_requested' && (
                      <Link href={`/inbox/${step.inboxRequestId}`}>{t('agentTeam.run.openInbox')}</Link>
                    )}
                  </div>
                  {step.reason && <p>{t('agentTeam.run.why', { reason: step.reason })}</p>}
                  {step.outcome === 'dry_run' && <WouldDo step={step} />}
                  {step.policy && (
                    <p className="muted">
                      {t('agentTeam.run.policy', { decision: t(`agentTeam.decision.${step.policy.decision === 'suggest' ? 'ask' : step.policy.decision}` as MessageKey) })} {step.policy.reasons.map((reason) => words.reason(reason)).join(' · ')}
                    </p>
                  )}
                  {step.outcomeCode && <p className="muted">{words.reason(step.outcomeCode)}</p>}
                  {step.approvedBy && <p className="muted">{t('agentTeam.run.approvedBy', { name: step.approvedBy, at: step.approvedAt ? formatDateTime(t, step.approvedAt, props.timeZone) : '' })}</p>}
                  <details>
                    <summary>{t('agentTeam.run.details')}</summary>
                    <p className="muted">{t('agentTeam.run.input')}</p>
                    <Json value={step.input} />
                    <p className="muted">{t('agentTeam.run.output')}</p>
                    <Json value={step.output} />
                  </details>
                </li>
              ))}
            </ol>
          )}
        </div>
        {run.review && (
          <div>
            <h3>{t('agentTeam.run.review')}</h3>
            <p>{run.review.summary}</p>
          </div>
        )}
      </div>
    </Card>
  );
}
