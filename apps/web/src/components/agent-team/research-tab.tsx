'use client';

import { Button, Card, ConfirmDialog, DataGrid, EmptyState, type GridColumn, StatusChip, useToast } from '@whinora/whin-ui';
import { useCallback, useEffect, useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';
import type { ResearchBrief } from '@/lib/agent-team';

/**
 * M29-03: the research briefs of the Research agent. Practice data only (made-up sample data, no
 * paid search service): labelled on every brief and every table.
 */
export function ResearchTab(props: { timeZone: string }) {
  const { t } = useI18n();
  const toast = useToast();
  const [items, setItems] = useState<ResearchBrief[] | null>(null);
  const [canDelete, setCanDelete] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [open, setOpen] = useState<ResearchBrief | null>(null);
  const [removing, setRemoving] = useState<ResearchBrief | null>(null);

  const load = useCallback(async () => {
    const result = await api<{ items: ResearchBrief[]; canDelete: boolean }>('/v1/agents/research/briefs');
    if (!result.ok) return setFailed(result.problem.message);
    setItems(result.data.items);
    setCanDelete(result.data.canDelete);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  if (failed) return <EmptyState title={t('agentTeam.loadFailed')} text={failed} />;
  if (!items) return <p className="muted">{t('agentTeam.loading')}</p>;

  async function remove() {
    if (!removing) return;
    const result = await api<void>(`/v1/agents/research/briefs/${removing.id}`, { method: 'DELETE' });
    setRemoving(null);
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message });
    if (open?.id === removing.id) setOpen(null);
    toast.show({ tone: 'success', message: t('agentTeam.research.deleted') });
    void load();
  }

  const practice = <StatusChip tone="warning">{t('agentTeam.research.practice')}</StatusChip>;
  const columns: GridColumn<ResearchBrief>[] = [
    { id: 'topic', header: t('agentTeam.research.col.topic'), value: (row) => row.topic, mobile: 'title', pinned: true },
    { id: 'country', header: t('agentTeam.research.col.country'), value: (row) => t(row.country === 'AE' ? 'agentTeam.research.countryAE' : 'agentTeam.research.countryIN'), mobile: 'subtitle' },
    { id: 'source', header: t('agentTeam.research.col.source'), value: () => 'practice', render: () => practice, mobile: true },
    { id: 'date', header: t('agentTeam.research.col.date'), value: (row) => row.createdAt, render: (row) => formatDateTime(t, row.createdAt, props.timeZone), desktopOnly: true },
  ];
  return (
    <div className="agent-team-stack">
      <Card title={t('agentTeam.research.title')} titleAs="h2">
        <p className="muted">{t('agentTeam.research.help')}</p>
        {items.length === 0 ? (
          <EmptyState title={t('agentTeam.research.empty')} text={t('agentTeam.research.emptyHelp')} />
        ) : (
          <DataGrid
            label={t('agentTeam.research.title')}
            columns={columns}
            rows={items}
            rowKey={(row) => row.id}
            rowActions={(row) => [
              { id: 'open', label: t('agentTeam.runs.open'), onSelect: () => setOpen(row) },
              ...(canDelete ? [{ id: 'delete', label: t('agentTeam.memory.delete'), onSelect: () => setRemoving(row) }] : []),
            ]}
          />
        )}
      </Card>
      {open && (
        <Card title={open.topic} titleAs="h2" actions={<Button variant="outline" onClick={() => setOpen(null)}>{t('agentTeam.research.close')}</Button>}>
          <div className="agent-team-stack">
            <p role="note">{practice} {t('agentTeam.research.practiceNote')}</p>
            <h3>{t('agentTeam.research.competitors')}</h3>
            <ul>
              {open.competitors.map((one) => (
                <li key={one.name}>
                  <strong>{one.name}</strong> · {one.positioning} <span className="muted">({t(`agentTeam.research.price.${one.priceLevel}` as MessageKey)})</span>
                </li>
              ))}
            </ul>
            <h3>{t('agentTeam.research.trends')}</h3>
            <ul>
              {open.trends.map((one) => (
                <li key={one.term}>{t('agentTeam.research.trend', { term: one.term, growth: one.growthPercent })}</li>
              ))}
            </ul>
            <h3>{t('agentTeam.research.keywords')}</h3>
            <ul>
              {open.keywords.map((one) => (
                <li key={one.keyword}>{t('agentTeam.research.keyword', { keyword: one.keyword, interest: one.interest })}</li>
              ))}
            </ul>
            {open.learnings.length > 0 && (
              <>
                <h3>{t('agentTeam.research.learnings')}</h3>
                <ul>
                  {open.learnings.map((text) => (
                    <li key={text}>{text}</li>
                  ))}
                </ul>
              </>
            )}
          </div>
        </Card>
      )}
      <ConfirmDialog open={removing !== null} onCancel={() => setRemoving(null)} onConfirm={() => void remove()} title={t('agentTeam.research.deleteTitle')} description={removing?.topic ?? ''} confirmLabel={t('agentTeam.memory.delete')} />
    </div>
  );
}
