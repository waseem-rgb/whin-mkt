'use client';

import { Button, Card, ConfirmDialog, DataGrid, EmptyState, type GridColumn, Modal, SelectField, StatusChip, TextField, useToast } from '@whinora/whin-ui';
import { useCallback, useEffect, useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';
import { DECISION_TONE, type PoliciesView, type PolicyDecision, type PolicyRow } from '@/lib/agent-team';

/**
 * M29-07: the company's agent policy per action type (act on their own / ask first / never, with a
 * spend line for spending) and the kill switch for every agent action. agents:configure changes
 * them (the API checks); everyone else reads them.
 */
export function PoliciesTab(props: { timeZone: string }) {
  const { t } = useI18n();
  const toast = useToast();
  const [view, setView] = useState<PoliciesView | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [editing, setEditing] = useState<PolicyRow | null>(null);
  const [decision, setDecision] = useState<PolicyDecision>('ask');
  const [spend, setSpend] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmStop, setConfirmStop] = useState(false);

  const load = useCallback(async () => {
    const result = await api<PoliciesView>('/v1/agents/policies');
    if (!result.ok) return setFailed(result.problem.message);
    setFailed(null);
    setView(result.data);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  if (failed) return <EmptyState title={t('agentTeam.loadFailed')} text={failed} />;
  if (!view) return <p className="muted">{t('agentTeam.loading')}</p>;

  const typeName = (type: string) => t(`agentTeam.type.${type.replace(/_/g, '-')}` as MessageKey);
  const decisionName = (value: PolicyDecision) => t(`agentTeam.decision.${value}` as MessageKey);

  function open(row: PolicyRow) {
    setEditing(row);
    setDecision(row.decision);
    setSpend(row.autoSpendMax ?? '');
  }

  async function save() {
    if (!editing) return;
    setBusy(true);
    const body: Record<string, unknown> = { decision };
    if (editing.spendLine) body.autoSpendMax = spend.trim() ? spend.trim() : null;
    const result = await api<PoliciesView>(`/v1/agents/policies/${editing.actionType}`, { method: 'PUT', body });
    setBusy(false);
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.fields[0]?.message ?? result.problem.message });
    setView(result.data);
    setEditing(null);
    toast.show({ tone: 'success', message: t('agentTeam.policy.saved', { type: typeName(editing.actionType) }) });
  }

  async function reset(row: PolicyRow) {
    const result = await api<PoliciesView>(`/v1/agents/policies/${row.actionType}`, { method: 'DELETE' });
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message });
    setView(result.data);
    toast.show({ tone: 'success', message: t('agentTeam.policy.resetDone', { type: typeName(row.actionType) }) });
  }

  async function setStopped(stopped: boolean) {
    setBusy(true);
    const result = await api<PoliciesView>('/v1/agents/stop', { method: 'POST', body: { stopped } });
    setBusy(false);
    setConfirmStop(false);
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message });
    setView(result.data);
    toast.show({ tone: stopped ? 'warning' : 'success', message: t(stopped ? 'agentTeam.stop.stoppedDone' : 'agentTeam.stop.resumedDone') });
  }

  const columns: GridColumn<PolicyRow>[] = [
    { id: 'type', header: t('agentTeam.policy.col.type'), value: (row) => typeName(row.actionType), mobile: 'title', pinned: true },
    {
      id: 'decision',
      header: t('agentTeam.policy.col.decision'),
      value: (row) => row.decision,
      render: (row) => <StatusChip tone={DECISION_TONE[row.decision]}>{decisionName(row.decision)}</StatusChip>,
      mobile: 'subtitle',
    },
    {
      id: 'spend',
      header: t('agentTeam.policy.col.spend'),
      value: (row) => row.autoSpendMax ?? '',
      render: (row) => (row.spendLine ? (row.autoSpendMax ? <bdi className="ltr">{`${row.autoSpendMax} ${view.currency}`}</bdi> : t('agentTeam.policy.noLine')) : '–'),
      align: 'end',
      desktopOnly: true,
    },
    { id: 'tools', header: t('agentTeam.policy.col.tools'), value: (row) => row.tools.length, render: (row) => <bdi className="ltr">{row.tools.join(', ') || '–'}</bdi>, desktopOnly: true },
    {
      id: 'set',
      header: t('agentTeam.policy.col.set'),
      value: (row) => row.updatedAt ?? '',
      render: (row) => (row.isDefault ? t('agentTeam.policy.default') : `${row.updatedBy ?? ''} · ${row.updatedAt ? formatDateTime(t, row.updatedAt, props.timeZone) : ''}`),
      mobile: true,
    },
  ];

  return (
    <div className="agent-team-stack">
      <Card
        title={t('agentTeam.stop.title')}
        titleAs="h2"
        actions={
          view.canEdit ? (
            view.stopped ? (
              <Button variant="primary" loading={busy} onClick={() => void setStopped(false)}>
                {t('agentTeam.stop.resume')}
              </Button>
            ) : (
              <Button variant="danger" onClick={() => setConfirmStop(true)}>
                {t('agentTeam.stop.stop')}
              </Button>
            )
          ) : undefined
        }
      >
        {view.stopped ? (
          <p role="status">
            <StatusChip tone="error">{t('agentTeam.stop.stopped')}</StatusChip> {t('agentTeam.stop.stoppedBy', { name: view.stoppedBy ?? '', at: view.stoppedAt ? formatDateTime(t, view.stoppedAt, props.timeZone) : '' })}
          </p>
        ) : (
          <p className="muted">{t('agentTeam.stop.help')}</p>
        )}
      </Card>
      <Card title={t('agentTeam.policy.title')} titleAs="h2">
        <p className="muted">{t('agentTeam.policy.help')}</p>
        {!view.canEdit && <p className="muted">{t('agentTeam.policy.readOnly')}</p>}
        <DataGrid
          label={t('agentTeam.policy.title')}
          columns={columns}
          rows={view.policies}
          rowKey={(row) => row.actionType}
          rowActions={
            view.canEdit
              ? (row) => [
                  { id: 'edit', label: t('agentTeam.policy.edit'), onSelect: () => open(row) },
                  ...(row.isDefault ? [] : [{ id: 'reset', label: t('agentTeam.policy.reset'), onSelect: () => void reset(row) }]),
                ]
              : undefined
          }
        />
      </Card>
      <Modal
        open={editing !== null}
        onClose={() => setEditing(null)}
        title={editing ? t('agentTeam.policy.editTitle', { type: typeName(editing.actionType) }) : ''}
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
        {editing && (
          <div className="agent-team-stack">
            <p className="muted">{t(`agentTeam.typeHelp.${editing.actionType.replace(/_/g, '-')}` as MessageKey)}</p>
            <SelectField label={t('agentTeam.policy.col.decision')} value={decision} options={editing.allowed.map((value) => ({ value, label: decisionName(value) }))} onChange={(event) => setDecision(event.target.value as PolicyDecision)} />
            {editing.spendLine && decision === 'auto' && (
              <TextField label={t('agentTeam.policy.spendLine', { currency: view.currency })} help={t('agentTeam.policy.spendLineHelp')} inputMode="decimal" dir="ltr" value={spend} onChange={(event) => setSpend(event.target.value)} />
            )}
          </div>
        )}
      </Modal>
      <ConfirmDialog open={confirmStop} onCancel={() => setConfirmStop(false)} onConfirm={() => void setStopped(true)} title={t('agentTeam.stop.confirmTitle')} description={t('agentTeam.stop.confirmText')} confirmLabel={t('agentTeam.stop.stop')} busy={busy} />
    </div>
  );
}
