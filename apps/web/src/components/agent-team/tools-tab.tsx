'use client';

import { Card, DataGrid, EmptyState, type GridColumn, StatusChip } from '@whinora/whin-ui';
import { useEffect, useState } from 'react';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';
import type { ToolInfo } from '@/lib/agent-team';
import { useAgentWords } from './run-detail';

/** M29-08: every action an agent can take is a registered, typed tool; agents can do nothing else. */
export function ToolsTab() {
  const { t } = useI18n();
  const words = useAgentWords();
  const [tools, setTools] = useState<ToolInfo[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => {
    void api<{ items: ToolInfo[] }>('/v1/agents/tools').then((result) => (result.ok ? setTools(result.data.items) : setFailed(result.problem.message)));
  }, []);
  if (failed) return <EmptyState title={t('agentTeam.loadFailed')} text={failed} />;
  if (!tools) return <p className="muted">{t('agentTeam.loading')}</p>;
  const columns: GridColumn<ToolInfo>[] = [
    { id: 'name', header: t('agentTeam.tools.col.name'), value: (row) => row.name, render: (row) => <bdi className="ltr">{row.name}</bdi>, mobile: 'title', pinned: true },
    { id: 'type', header: t('agentTeam.tools.col.type'), value: (row) => words.type(row.actionType), mobile: 'subtitle' },
    { id: 'kind', header: t('agentTeam.tools.col.kind'), value: (row) => row.kind, render: (row) => <StatusChip tone={row.kind === 'read' ? 'neutral' : 'info'}>{t(row.kind === 'read' ? 'agentTeam.tools.read' : 'agentTeam.tools.write')}</StatusChip>, mobile: true },
    { id: 'what', header: t('agentTeam.tools.col.what'), value: (row) => row.description, desktopOnly: true },
    { id: 'agents', header: t('agentTeam.tools.col.agents'), value: (row) => row.agents.map((agent) => words.agent(agent.key, agent.name)).join(', '), desktopOnly: true },
    { id: 'undo', header: t('agentTeam.tools.col.undo'), value: (row) => (row.undoable ? t('agentTeam.yes') : t('agentTeam.no')) },
  ];
  return (
    <Card title={t('agentTeam.tools.title')} titleAs="h2">
      <p className="muted">{t('agentTeam.tools.help')}</p>
      <DataGrid label={t('agentTeam.tools.title')} columns={columns} rows={tools} rowKey={(row) => row.name} />
    </Card>
  );
}
