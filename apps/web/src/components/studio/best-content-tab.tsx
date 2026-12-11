'use client';

import { Button, Card, DataGrid, EmptyState, StatusChip, useToast } from '@whinora/whin-ui';
import { useState } from 'react';
import { formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';
import { LANGUAGE_NATIVE, memoryChannelKey, type MemoryItem, type MemoryView } from '@/lib/studio';

const percent = (value: number | null) => (value === null ? '' : `${(value * 100).toFixed(1)}%`);

/** The item's state chip: left out, best, too few people, or none. */
function stateOf(row: MemoryItem): 'left' | 'best' | 'small' | null {
  if (row.excluded) return 'left';
  if (row.best) return 'best';
  return row.small ? 'small' : null;
}

/**
 * M23-08: the content memory — the company's best performers (top quarter by click rate per
 * channel, sent to 50+ people) with their figures, every item with Leave out / Bring back, and
 * Refresh now. The writer learns from the best ones most similar to each brief.
 */
export function BestContentTab(props: { view: MemoryView | null; timeZone: string }) {
  const { t } = useI18n();
  const toast = useToast();
  const [view, setView] = useState(props.view);
  const [busy, setBusy] = useState<string | null>(null);

  async function call(key: string, path: string, body: unknown, done: string) {
    setBusy(key);
    const result = await api<MemoryView>(path, { method: 'POST', body });
    setBusy(null);
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message });
    setView(result.data);
    toast.show({ tone: 'success', message: t(done as never) });
  }

  if (!view) return <EmptyState title={t('studio.memory.loadFailed')} />;
  const columns = (withToggle: boolean) => [
    { id: 'name', header: t('studio.col.name'), value: (row: MemoryItem) => row.name, render: (row: MemoryItem) => <bdi>{row.name}</bdi>, mobile: 'title' as const },
    { id: 'channel', header: t('studio.memory.channel'), value: (row: MemoryItem) => row.channel, render: (row: MemoryItem) => t(memoryChannelKey(row.channel)), mobile: 'subtitle' as const },
    { id: 'language', header: t('studio.voices.language'), value: (row: MemoryItem) => row.language, render: (row: MemoryItem) => <bdi lang={row.language}>{LANGUAGE_NATIVE[row.language] ?? row.language}</bdi>, desktopOnly: true },
    { id: 'recipients', header: t('studio.memory.recipients'), value: (row: MemoryItem) => row.recipients, render: (row: MemoryItem) => (row.source === 'piece' ? '' : row.recipients), align: 'end' as const },
    { id: 'rate', header: t('studio.memory.clickRate'), value: (row: MemoryItem) => row.clickRate ?? -1, render: (row: MemoryItem) => percent(row.clickRate), align: 'end' as const, mobile: true },
    {
      id: 'state',
      header: t('studio.col.status'),
      value: (row: MemoryItem) => (row.excluded ? 0 : row.best ? 2 : 1),
      render: (row: MemoryItem) => {
        const state = stateOf(row);
        return state ? <StatusChip tone={state === 'best' ? 'success' : 'neutral'}>{t(`studio.memory.${state}`)}</StatusChip> : null;
      },
      desktopOnly: true,
    },
    ...(withToggle && view.can.edit
      ? [
          {
            id: 'toggle',
            header: '',
            value: () => '',
            render: (row: MemoryItem) => (
              <Button variant="tertiary" loading={busy === row.id} onClick={() => void call(row.id, `/v1/studio/memory/${row.id}/exclude`, { excluded: !row.excluded }, row.excluded ? 'studio.memory.broughtBack' : 'studio.memory.leftOut')}>
                {row.excluded ? t('studio.memory.bringBack') : t('studio.memory.leaveOut')}
              </Button>
            ),
          },
        ]
      : []),
  ];

  return (
    <div className="studio-stack">
      <Card
        title={t('studio.memory.title')}
        titleAs="h2"
        actions={
          view.can.edit && (
            <Button icon="refresh" loading={busy === 'refresh'} onClick={() => void call('refresh', '/v1/studio/memory/refresh', {}, 'studio.memory.refreshed')}>
              {t('studio.memory.refresh')}
            </Button>
          )
        }
      >
        <p className="studio-muted">{t('studio.memory.intro', { min: view.minRecipients })}</p>
        <p className="studio-note" role="note">
          {view.refreshedAt ? t('studio.memory.refreshedAt', { at: formatDateTime(t, view.refreshedAt, props.timeZone) }) : t('studio.memory.never')}
        </p>
        {view.sends === 0 ? (
          <EmptyState title={t('studio.memory.noSends')} text={t('studio.memory.noSendsText')} />
        ) : view.best.length === 0 ? (
          <EmptyState title={t('studio.memory.noBest')} text={t('studio.memory.noBestText', { min: view.minRecipients })} />
        ) : (
          <DataGrid label={t('studio.memory.bestTitle')} rows={view.best} rowKey={(row) => row.id} columns={columns(false)} />
        )}
      </Card>
      {view.items.length > 0 && (
        <Card title={t('studio.memory.allTitle')} titleAs="h2">
          <DataGrid label={t('studio.memory.allTitle')} rows={view.items} rowKey={(row) => row.id} columns={columns(true)} />
        </Card>
      )}
    </div>
  );
}
