'use client';

import {
  Button,
  Card,
  ConfirmDialog,
  DataGrid,
  EmptyState,
  type GridColumn,
  type MenuItem,
  Modal,
  SelectField,
  SideSheet,
  StatusChip,
  TextField,
  useToast,
} from '@whinora/whin-ui';
import { type FormEvent, useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDate, formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { api, fieldErrors } from '@/lib/api-client';

export type AssistantToken = {
  id: string;
  name: string;
  prefix: string;
  scope: 'read' | 'write';
  owner: { id: string; name: string };
  mine: boolean;
  status: 'active' | 'expired' | 'revoked';
  createdAt: string;
  expiresAt: string;
  lastUsedAt: string | null;
  calls: number;
  revokedAt: string | null;
  revokedBy: string | null;
};
export type AssistantTokensAnswer = { items: AssistantToken[]; can: { manage: boolean } };

/** The header an assistant sends (a technical value, never translated). */
const BEARER_EXAMPLE = 'Authorization: Bearer whmkt_…';

const SCOPE_KEYS: Record<AssistantToken['scope'], MessageKey> = { read: 'assistants.scope.read', write: 'assistants.scope.write' };
const STATUS: Record<AssistantToken['status'], { key: MessageKey; tone: 'success' | 'neutral' | 'warning' }> = {
  active: { key: 'assistants.status.active', tone: 'success' },
  expired: { key: 'assistants.status.expired', tone: 'warning' },
  revoked: { key: 'assistants.status.revoked', tone: 'neutral' },
};

/**
 * M17-04 Settings → Assistants: a person makes tokens to use WHIN-MKT from an AI assistant (MCP),
 * sees each token once, and revokes them; an Owner sees and revokes everyone's.
 */
export function AssistantTokens(props: { initial: AssistantTokensAnswer; timeZone: string; mcpUrl: string }) {
  const { t } = useI18n();
  const toast = useToast();
  const [items, setItems] = useState(props.initial.items);
  const [making, setMaking] = useState(false);
  const [shown, setShown] = useState<{ token: string; name: string } | null>(null);
  const [revoking, setRevoking] = useState<AssistantToken | null>(null);
  const [busy, setBusy] = useState(false);
  const manage = props.initial.can.manage;

  async function revoke(token: AssistantToken) {
    setBusy(true);
    const result = await api<AssistantToken>(`/v1/assistant-tokens/${token.id}`, { method: 'DELETE' });
    setBusy(false);
    setRevoking(null);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message || t('settings.error.saveFailed') });
      return;
    }
    setItems((list) => list.map((item) => (item.id === token.id ? result.data : item)));
    toast.show({ tone: 'success', message: t('assistants.revokedToast', { name: token.name }) });
  }

  const columns: GridColumn<AssistantToken>[] = [
    { id: 'name', header: t('assistants.col.name'), value: (item) => item.name, mobile: 'title', sortable: true },
    ...(manage ? [{ id: 'owner', header: t('assistants.col.owner'), value: (item: AssistantToken) => item.owner.name, mobile: true as const }] : []),
    { id: 'prefix', header: t('assistants.col.token'), value: (item) => item.prefix, render: (item) => <code dir="ltr">{item.prefix}…</code> },
    { id: 'scope', header: t('assistants.col.scope'), value: (item) => t(SCOPE_KEYS[item.scope]), mobile: true },
    { id: 'expires', header: t('assistants.col.expires'), value: (item) => item.expiresAt, render: (item) => formatDate(t, item.expiresAt, props.timeZone), sortable: true },
    { id: 'used', header: t('assistants.col.lastUsed'), value: (item) => item.lastUsedAt ?? '', render: (item) => (item.lastUsedAt ? formatDateTime(t, item.lastUsedAt, props.timeZone) : t('assistants.never')) },
    { id: 'calls', header: t('assistants.col.calls'), value: (item) => item.calls, align: 'end' },
    {
      id: 'status',
      header: t('assistants.col.status'),
      value: (item) => item.status,
      render: (item) => <StatusChip tone={STATUS[item.status].tone}>{t(STATUS[item.status].key)}</StatusChip>,
      mobile: 'subtitle',
    },
  ];
  const rowActions = (item: AssistantToken): MenuItem[] =>
    item.status === 'active' ? [{ id: 'revoke', label: t('assistants.revoke'), icon: 'delete', danger: true, onSelect: () => setRevoking(item) }] : [];

  return (
    <Card
      title={t('assistants.title')}
      icon="ai"
      actions={
        <Button icon="add" variant="primary" onClick={() => setMaking(true)}>
          {t('assistants.make')}
        </Button>
      }
    >
      <p className="muted settings-note">{t('assistants.intro')}</p>
      <p className="muted settings-note">{t('assistants.safety')}</p>
      <DataGrid
        label={t('assistants.title')}
        columns={columns}
        rows={items}
        rowKey={(item) => item.id}
        rowLabel={(item) => item.name}
        rowActions={rowActions}
        empty={<EmptyState icon="ai" title={t('assistants.empty')} text={t('assistants.emptyHint')} />}
      />
      {making && (
        <MakeSheet
          onClose={() => setMaking(false)}
          onMade={(token, item) => {
            setMaking(false);
            setItems((list) => [item, ...list]);
            setShown({ token, name: item.name });
          }}
        />
      )}
      {shown && <ShownOnce token={shown.token} name={shown.name} mcpUrl={props.mcpUrl} onClose={() => setShown(null)} />}
      <ConfirmDialog
        open={revoking !== null}
        title={t('assistants.revokeTitle', { name: revoking?.name ?? '' })}
        description={t('assistants.revokeText')}
        confirmLabel={t('assistants.revoke')}
        busy={busy}
        onCancel={() => setRevoking(null)}
        onConfirm={() => revoking && void revoke(revoking)}
      />
    </Card>
  );
}

function MakeSheet(props: { onClose: () => void; onMade: (token: string, item: AssistantToken) => void }) {
  const { t } = useI18n();
  const [name, setName] = useState('');
  const [scope, setScope] = useState<AssistantToken['scope']>('read');
  const [days, setDays] = useState('90');
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event?: FormEvent) {
    event?.preventDefault();
    if (!name.trim()) {
      setErrors({ name: t('settings.error.required') });
      return;
    }
    setBusy(true);
    const result = await api<{ token: string; item: AssistantToken }>('/v1/assistant-tokens', { method: 'POST', body: { name: name.trim(), scope, days: Number(days) } });
    setBusy(false);
    if (!result.ok) {
      setErrors(fieldErrors(result.problem));
      setProblem(result.problem.fields.length ? null : result.problem.message || t('settings.error.saveFailed'));
      return;
    }
    props.onMade(result.data.token, result.data.item);
  }

  return (
    <SideSheet
      open
      dirty={name !== ''}
      onClose={props.onClose}
      title={t('assistants.makeTitle')}
      footer={(requestClose) => (
        <>
          <Button onClick={requestClose}>{t('settings.cancel')}</Button>
          <Button variant="primary" loading={busy} onClick={() => void submit()}>
            {t('assistants.make')}
          </Button>
        </>
      )}
    >
      <form className="settings-sheet-form" noValidate onSubmit={(event) => void submit(event)}>
        {problem && <p className="settings-problem" role="alert">{problem}</p>}
        <TextField label={t('assistants.field.name')} help={t('assistants.field.nameHelp')} value={name} required maxLength={80} error={errors.name} onChange={(event) => setName(event.target.value)} />
        <SelectField
          label={t('assistants.field.scope')}
          help={t(scope === 'read' ? 'assistants.scope.readHelp' : 'assistants.scope.writeHelp')}
          value={scope}
          error={errors.scope}
          options={[
            { value: 'read', label: t('assistants.scope.read') },
            { value: 'write', label: t('assistants.scope.write') },
          ]}
          onChange={(event) => setScope(event.target.value as AssistantToken['scope'])}
        />
        <SelectField
          label={t('assistants.field.days')}
          value={days}
          error={errors.days}
          options={['30', '90', '180'].map((value) => ({ value, label: t('assistants.days', { days: value }) }))}
          onChange={(event) => setDays(event.target.value)}
        />
      </form>
    </SideSheet>
  );
}

/** The token, once: copy it now; it is never shown again. */
function ShownOnce(props: { token: string; name: string; mcpUrl: string; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.show({ tone: 'success', message: t('assistants.copied') });
    } catch {
      toast.show({ tone: 'error', message: t('assistants.copyFailed') });
    }
  };
  return (
    <Modal open title={t('assistants.shownTitle', { name: props.name })} description={t('assistants.shownText')} onClose={props.onClose} footer={<Button variant="primary" onClick={props.onClose}>{t('assistants.done')}</Button>}>
      <div className="assistant-token">
        <code dir="ltr" className="assistant-token-value">{props.token}</code>
        <Button icon="copy" onClick={() => void copy(props.token)}>
          {t('assistants.copy')}
        </Button>
      </div>
      <p className="muted settings-note">{t('assistants.connectHint')}</p>
      <dl className="assistant-connect">
        <dt>{t('assistants.connectUrl')}</dt>
        <dd>
          <code dir="ltr">{props.mcpUrl}</code>
        </dd>
        <dt>{t('assistants.connectHeader')}</dt>
        <dd>
          <code dir="ltr">{BEARER_EXAMPLE}</code>
        </dd>
      </dl>
    </Modal>
  );
}
