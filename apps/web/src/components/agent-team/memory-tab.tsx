'use client';

import { Button, Card, ConfirmDialog, DataGrid, EmptyState, type GridColumn, Modal, SelectField, StatusChip, TextAreaField, TextField, useToast } from '@whinora/whin-ui';
import { useCallback, useEffect, useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';
import { type ContextPreview, MEMORY_KINDS, MEMORY_TONE, type MemoryItem, type MemoryKind, type MemoryView } from '@/lib/agent-team';
import { useAgentWords } from './run-detail';

/**
 * M29-10: what the agents know — brand facts, goals and learnings (plan:edit changes them; agents
 * add learnings from totals only), never personal data (the API refuses it). Erase all needs
 * agents:configure. "What an agent would be given" shows the context builder's blocks for a goal.
 */
export function MemoryTab(props: { timeZone: string }) {
  const { t } = useI18n();
  const toast = useToast();
  const words = useAgentWords();
  const [view, setView] = useState<MemoryView | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [editing, setEditing] = useState<MemoryItem | 'new' | null>(null);
  const [kind, setKind] = useState<MemoryKind>('learning');
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<MemoryItem | null>(null);
  const [erasing, setErasing] = useState(false);
  const [query, setQuery] = useState('');
  const [preview, setPreview] = useState<ContextPreview | null>(null);

  const load = useCallback(async () => {
    const result = await api<MemoryView>('/v1/agents/memory');
    if (!result.ok) return setFailed(result.problem.message);
    setFailed(null);
    setView(result.data);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  if (failed) return <EmptyState title={t('agentTeam.loadFailed')} text={failed} />;
  if (!view) return <p className="muted">{t('agentTeam.loading')}</p>;
  const kindName = (value: MemoryKind) => t(`agentTeam.memory.kind.${value}` as MessageKey);

  function open(item: MemoryItem | 'new') {
    setEditing(item);
    setKind(item === 'new' ? 'learning' : item.kind);
    setText(item === 'new' ? '' : item.text);
    setError(null);
  }

  async function save() {
    if (!editing) return;
    setBusy(true);
    const result = editing === 'new' ? await api<MemoryItem>('/v1/agents/memory', { method: 'POST', body: { kind, text } }) : await api<MemoryItem>(`/v1/agents/memory/${editing.id}`, { method: 'PUT', body: { kind, text } });
    setBusy(false);
    if (!result.ok) return setError(result.problem.fields[0]?.message ?? result.problem.message);
    setEditing(null);
    toast.show({ tone: 'success', message: t('agentTeam.memory.saved') });
    void load();
  }

  async function remove() {
    if (!removing) return;
    setBusy(true);
    const result = await api<void>(`/v1/agents/memory/${removing.id}`, { method: 'DELETE' });
    setBusy(false);
    setRemoving(null);
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message });
    toast.show({ tone: 'success', message: t('agentTeam.memory.deleted') });
    void load();
  }

  async function eraseAll() {
    setBusy(true);
    const result = await api<{ erased: number }>('/v1/agents/memory/erase', { method: 'POST' });
    setBusy(false);
    setErasing(false);
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message });
    toast.show({ tone: 'success', message: t('agentTeam.memory.erased', { count: result.data.erased }) });
    void load();
  }

  async function show() {
    const result = await api<ContextPreview>(`/v1/agents/memory/context?q=${encodeURIComponent(query)}`);
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message });
    setPreview(result.data);
  }

  const columns: GridColumn<MemoryItem>[] = [
    { id: 'text', header: t('agentTeam.memory.col.text'), value: (row) => row.text, mobile: 'title', pinned: true },
    { id: 'kind', header: t('agentTeam.memory.col.kind'), value: (row) => kindName(row.kind), render: (row) => <StatusChip tone={MEMORY_TONE[row.kind]}>{kindName(row.kind)}</StatusChip>, mobile: 'subtitle' },
    { id: 'brand', header: t('agentTeam.memory.col.brand'), value: (row) => row.brandName ?? t('agentTeam.memory.wholeCompany'), desktopOnly: true },
    {
      id: 'source',
      header: t('agentTeam.memory.col.source'),
      value: (row) => row.createdBy,
      render: (row) => (row.source === 'agent' && row.agent ? t('agentTeam.memory.byAgent', { agent: words.agent(row.agent, row.createdBy) }) : row.createdBy),
      mobile: true,
    },
    { id: 'date', header: t('agentTeam.memory.col.date'), value: (row) => row.updatedAt, render: (row) => formatDateTime(t, row.updatedAt, props.timeZone), desktopOnly: true },
  ];

  return (
    <div className="agent-team-stack">
      <Card
        title={t('agentTeam.memory.title')}
        titleAs="h2"
        actions={
          <div className="agent-team-row">
            {view.canEdit && (
              <Button variant="primary" onClick={() => open('new')}>
                {t('agentTeam.memory.add')}
              </Button>
            )}
            {view.canErase && view.items.length > 0 && (
              <Button variant="danger" onClick={() => setErasing(true)}>
                {t('agentTeam.memory.eraseAll')}
              </Button>
            )}
          </div>
        }
      >
        <p className="muted">{t('agentTeam.memory.help')}</p>
        {view.items.length === 0 ? (
          <EmptyState title={t('agentTeam.memory.empty')} text={t('agentTeam.memory.emptyHelp')} />
        ) : (
          <DataGrid
            label={t('agentTeam.memory.title')}
            columns={columns}
            rows={view.items}
            rowKey={(row) => row.id}
            rowActions={
              view.canEdit
                ? (row) => [
                    { id: 'edit', label: t('agentTeam.memory.edit'), onSelect: () => open(row) },
                    { id: 'delete', label: t('agentTeam.memory.delete'), onSelect: () => setRemoving(row) },
                  ]
                : undefined
            }
          />
        )}
      </Card>
      <Card title={t('agentTeam.memory.contextTitle')} titleAs="h2">
        <div className="agent-team-form">
          <p className="muted">{t('agentTeam.memory.contextHelp')}</p>
          <TextField label={t('agentTeam.memory.contextGoal')} value={query} onChange={(event) => setQuery(event.target.value)} />
          <div>
            <Button variant="outline" onClick={() => void show()}>
              {t('agentTeam.memory.contextShow')}
            </Button>
          </div>
          {preview &&
            (preview.blocks.length === 0 ? (
              <p className="muted">{t('agentTeam.memory.contextNone')}</p>
            ) : (
              preview.blocks.map((block) => (
                <div key={block.label}>
                  <h3>{t(`agentTeam.memory.block.${block.label.replace(/_/g, '-')}` as MessageKey)}</h3>
                  <pre className="agent-team-code">{block.text}</pre>
                </div>
              ))
            ))}
        </div>
      </Card>
      <Modal
        open={editing !== null}
        onClose={() => setEditing(null)}
        title={editing === 'new' ? t('agentTeam.memory.add') : t('agentTeam.memory.edit')}
        footer={
          <>
            <Button variant="outline" onClick={() => setEditing(null)}>
              {t('agentTeam.cancel')}
            </Button>
            <Button variant="primary" loading={busy} onClick={() => void save()}>
              {t('agentTeam.save')}
            </Button>
          </>
        }
      >
        <div className="agent-team-stack">
          <SelectField label={t('agentTeam.memory.col.kind')} value={kind} options={MEMORY_KINDS.map((value) => ({ value, label: kindName(value) }))} onChange={(event) => setKind(event.target.value as MemoryKind)} />
          <TextAreaField label={t('agentTeam.memory.col.text')} help={t('agentTeam.memory.noPersonal')} error={error ?? undefined} maxLength={1000} rows={4} value={text} onChange={(event) => setText(event.target.value)} />
        </div>
      </Modal>
      <ConfirmDialog open={removing !== null} onCancel={() => setRemoving(null)} onConfirm={() => void remove()} title={t('agentTeam.memory.deleteTitle')} description={removing?.text ?? ''} confirmLabel={t('agentTeam.memory.delete')} busy={busy} />
      <ConfirmDialog open={erasing} onCancel={() => setErasing(false)} onConfirm={() => void eraseAll()} title={t('agentTeam.memory.eraseTitle')} description={t('agentTeam.memory.eraseText')} confirmLabel={t('agentTeam.memory.eraseAll')} busy={busy} />
    </div>
  );
}
