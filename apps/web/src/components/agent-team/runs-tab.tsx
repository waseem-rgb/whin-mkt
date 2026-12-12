'use client';

import { DataGrid, EmptyState, type GridColumn, StatusChip } from '@whinora/whin-ui';
import { useCallback, useEffect, useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';
import { type LoopRun, VERDICT_TONE } from '@/lib/agent-team';
import { RunDetail, useAgentWords } from './run-detail';

type RunRow = Omit<LoopRun, 'steps'>;

/** M29-08: the agent team's runs (own runs; everyone's for agents:configure) and one run's detail. */
export function RunsTab(props: { timeZone: string; openRun?: LoopRun | null }) {
  const { t } = useI18n();
  const words = useAgentWords();
  const [rows, setRows] = useState<RunRow[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [selected, setSelected] = useState<LoopRun | null>(props.openRun ?? null);

  const load = useCallback(async () => {
    const result = await api<{ items: RunRow[] }>('/v1/agents/runs');
    if (!result.ok) return setFailed(result.problem.message);
    setFailed(null);
    setRows(result.data.items);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  async function open(row: RunRow) {
    const result = await api<LoopRun>(`/v1/agents/runs/${row.id}`);
    if (result.ok) setSelected(result.data);
  }

  if (failed) return <EmptyState title={t('agentTeam.loadFailed')} text={failed} />;
  const columns: GridColumn<RunRow>[] = [
    { id: 'agent', header: t('agentTeam.runs.col.agent'), value: (row) => words.agent(row.agent, row.agentName), mobile: 'title', pinned: true },
    { id: 'goal', header: t('agentTeam.runs.col.goal'), value: (row) => row.goal, mobile: 'subtitle' },
    {
      id: 'kind',
      header: t('agentTeam.runs.col.kind'),
      value: (row) => (row.simulation ? 1 : 0),
      render: (row) => (row.simulation ? <StatusChip tone="info">{t('agentTeam.run.simulation')}</StatusChip> : t('agentTeam.runs.real')),
      mobile: true,
    },
    {
      id: 'result',
      header: t('agentTeam.runs.col.result'),
      value: (row) => row.review?.verdict ?? row.status,
      render: (row) => (row.review ? <StatusChip tone={VERDICT_TONE[row.review.verdict] ?? 'neutral'}>{t(`agentTeam.verdict.${row.review.verdict}` as MessageKey)}</StatusChip> : t(`agentTeam.status.${row.status}` as MessageKey)),
    },
    { id: 'started', header: t('agentTeam.runs.col.started'), value: (row) => row.startedAt, render: (row) => formatDateTime(t, row.startedAt, props.timeZone), desktopOnly: true },
  ];
  return (
    <div className="agent-team-stack">
      {selected && <RunDetail run={selected} timeZone={props.timeZone} onChange={(run) => { setSelected(run); void load(); }} />}
      {rows === null ? (
        <p className="muted">{t('agentTeam.loading')}</p>
      ) : rows.length === 0 ? (
        <EmptyState title={t('agentTeam.runs.empty')} text={t('agentTeam.runs.emptyHelp')} />
      ) : (
        <DataGrid label={t('agentTeam.runs.title')} columns={columns} rows={rows} rowKey={(row) => row.id} rowActions={(row) => [{ id: 'open', label: t('agentTeam.runs.open'), onSelect: () => void open(row) }]} />
      )}
    </div>
  );
}
