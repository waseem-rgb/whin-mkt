'use client';

import { Button, DataGrid, type GridColumn, SideSheet, StatusChip, type Tone } from '@whinora/whin-ui';
import { useEffect, useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';

type Step = { seq: number; kind: 'model' | 'tool'; tool: string | null; outcome: string; outcomeCode: string | null; inputTokens: number; outputTokens: number };
type Run = { id: string; status: string; cost: string; steps: Step[] };

const OUTCOME_KEYS: Record<string, MessageKey> = {
  ok: 'ai.outcome.ok',
  executed: 'ai.outcome.executed',
  dry_run: 'ai.outcome.dryRun',
  suggested: 'ai.outcome.suggested',
  approval_requested: 'ai.outcome.approvalRequested',
  approved: 'ai.outcome.approved',
  rejected: 'ai.outcome.rejected',
  refused: 'ai.outcome.refused',
};
const OUTCOME_TONES: Record<string, Tone> = { ok: 'success', executed: 'success', approved: 'success', refused: 'error', rejected: 'error' };

/**
 * M05-05: the run log of an AI draft — every model step and tool call of the Content agent's run
 * (what it checked, what was refused and why, the save). Only the person it worked for and those
 * who configure agents can open it (the API decides).
 */
export function AiRunLog(props: { runId: string; onClose: () => void }) {
  const { t } = useI18n();
  const [run, setRun] = useState<Run | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    void api<Run>(`/v1/ai/runs/${props.runId}`).then((result) => {
      if (!live) return;
      if (result.ok) setRun(result.data);
      else setFailed(true);
    });
    return () => {
      live = false;
    };
  }, [props.runId]);

  const columns: GridColumn<Step>[] = [
    { id: 'seq', header: t('ai.test.step'), value: (step) => step.seq, align: 'end' },
    { id: 'what', header: t('ai.test.what'), value: (step) => (step.kind === 'model' ? t('ai.test.model') : (step.tool ?? '')), render: (step) => (step.kind === 'model' ? t('ai.test.model') : <span dir="ltr">{step.tool}</span>), mobile: 'title' },
    {
      id: 'outcome',
      header: t('ai.test.outcome'),
      value: (step) => step.outcome,
      render: (step) => (
        <>
          <StatusChip tone={OUTCOME_TONES[step.outcome] ?? 'neutral'}>{t(OUTCOME_KEYS[step.outcome] ?? 'ai.outcome.refused')}</StatusChip>
          {step.outcomeCode && (
            <span className="content-muted" dir="ltr">
              {' '}
              {step.outcomeCode}
            </span>
          )}
        </>
      ),
      mobile: 'subtitle',
    },
    { id: 'tokens', header: t('ai.usage.tokens'), value: (step) => step.inputTokens + step.outputTokens, align: 'end', mobile: true },
  ];

  return (
    <SideSheet open size="lg" onClose={props.onClose} title={t('templates.ai.runLog')} description={t('templates.ai.runLogText')} footer={(requestClose) => <Button onClick={requestClose}>{t('templates.ai.close')}</Button>}>
      {failed && <p className="content-muted">{t('templates.ai.runLogUnavailable')}</p>}
      {!failed && !run && <p className="content-muted">{t('templates.loading')}</p>}
      {run && <DataGrid label={t('templates.ai.runLog')} columns={columns} rows={run.steps} rowKey={(step) => String(step.seq)} rowLabel={(step) => (step.kind === 'model' ? t('ai.test.model') : (step.tool ?? ''))} total={run.steps.length} />}
    </SideSheet>
  );
}
