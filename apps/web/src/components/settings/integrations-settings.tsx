'use client';

import {
  Button,
  IconButton,
  Card,
  CheckboxField,
  ConfirmDialog,
  FactList,
  type FactItem,
  Modal,
  SegmentedControl,
  SideSheet,
  StatusChip,
  TextField,
  useToast,
} from '@whinora/whin-ui';
import { type FormEvent, useMemo, useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { api, fieldErrors } from '@/lib/api-client';

export type System = 'finance' | 'crm';
export type Connection = {
  system: System;
  id: string | null;
  mode: 'mock' | 'live';
  baseUrl: string | null;
  apiKeyLast4: string | null;
  hasWebhookSecret: boolean;
  /** The full address the other system posts its webhooks to. */
  webhookUrl: string | null;
  status: 'not_connected' | 'connected' | 'failed';
  statusReason: string | null;
  statusMessage: string | null;
  lastTestedAt: string | null;
  lastSyncedAt: string | null;
  lastSyncCounts: Record<string, number>;
  totalCounts: Record<string, number>;
  eventsReceived: number;
  lastEventAt: string | null;
  updatedAt: string | null;
};

type Outcome = { ok: boolean; reason: string; message: string; connection: Connection; skipped?: Record<string, Record<string, number>> };

/** The data types each link pulls, in the order the card lists them. */
const SYNC_TYPES: Record<System, string[]> = {
  finance: ['purchaseOrders', 'bills', 'cardSpend', 'invoices', 'payments'],
  crm: ['contacts', 'companies', 'dealStageChanges'],
};

const ICONS = { finance: 'invoices', crm: 'customers' } as const;

/**
 * Settings → Integrations (M00-10): one card per linked system (WHIN-Finance, WHIN-CRM) with its
 * mode, address, masked key, status, Test, last sync and counts, Sync now. Owners manage; everyone
 * else reads.
 */
export function IntegrationsSettings(props: { connections: Connection[]; canEdit: boolean; timeZone: string }) {
  const { t } = useI18n();
  const [connections, setConnections] = useState(props.connections);
  const replace = (next: Connection) => setConnections((list) => list.map((item) => (item.system === next.system ? next : item)));
  return (
    <div className="settings-stack">
      <p className="muted settings-note">{props.canEdit ? t('integrations.intro') : t('settings.ownerOnly')}</p>
      {connections.map((connection) => (
        <ConnectionCard key={connection.system} connection={connection} canEdit={props.canEdit} timeZone={props.timeZone} onChange={replace} />
      ))}
    </div>
  );
}

function StatusWord({ status }: { status: Connection['status'] }) {
  const { t } = useI18n();
  if (status === 'connected') return <StatusChip tone="success">{t('integrations.status.connected')}</StatusChip>;
  if (status === 'failed') return <StatusChip tone="error">{t('integrations.status.failed')}</StatusChip>;
  return <StatusChip tone="neutral">{t('integrations.status.notConnected')}</StatusChip>;
}

function ConnectionCard(props: { connection: Connection; canEdit: boolean; timeZone: string; onChange: (connection: Connection) => void }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const { connection } = props;
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState<null | 'test' | 'sync' | 'event' | 'secret'>(null);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const [confirmRoll, setConfirmRoll] = useState(false);
  const time = (value: string | null) => (value ? formatDateTime(t, value, props.timeZone) : t('integrations.never'));
  const name = t(`integrations.${connection.system}.name` as MessageKey);
  const saved = connection.id !== null;
  const mock = connection.mode === 'mock';

  /** The reason's sentence in the page's language (built here, so switching language updates it). */
  function reasonText(reason: string): string {
    if (reason === 'connected') return t(mock ? 'integrations.reason.connectedMock' : 'integrations.reason.connected');
    const key = `integrations.reason.${reason.replace(/_(\w)/g, (_match, letter: string) => letter.toUpperCase())}` as MessageKey;
    const text = t(key);
    return text === key ? t('integrations.reason.unknown') : text;
  }

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast.show({ tone: 'success', message: t('integrations.copied') });
    } catch {
      toast.show({ tone: 'error', message: t('integrations.copyFailed') });
    }
  }

  async function run(kind: 'test' | 'sync') {
    setBusy(kind);
    const answer = await api<Outcome>(`/v1/integrations/${connection.system}/${kind}`, { method: 'POST' });
    setBusy(null);
    if (!answer.ok) {
      toast.show({ tone: 'error', message: answer.problem.message || t('settings.error.saveFailed') });
      return;
    }
    props.onChange(answer.data.connection);
    const erased = answer.data.skipped?.contacts?.erased ?? 0;
    const syncText = erased ? `${t('integrations.syncDone')} ${t('integrations.skippedErased', { count: erased })}` : t('integrations.syncDone');
    setResult({ ok: answer.data.ok, message: kind === 'sync' && answer.data.ok ? syncText : reasonText(answer.data.reason) });
  }

  async function sendEvent() {
    setBusy('event');
    const answer = await api<{ type: string }>(`/v1/integrations/${connection.system}/mock-event`, { method: 'POST' });
    setBusy(null);
    if (!answer.ok) {
      toast.show({ tone: 'error', message: answer.problem.message || t('settings.error.saveFailed') });
      return;
    }
    toast.show({ tone: 'success', message: t('integrations.eventSent', { type: answer.data.type }) });
    const fresh = await api<Connection>(`/v1/integrations/${connection.system}`);
    if (fresh.ok) props.onChange(fresh.data);
  }

  async function newSecret() {
    setBusy('secret');
    const answer = await api<{ secret: string }>(`/v1/integrations/${connection.system}/webhook-secret`, { method: 'POST' });
    setBusy(null);
    setConfirmRoll(false);
    if (!answer.ok) {
      toast.show({ tone: 'error', message: answer.problem.message || t('settings.error.saveFailed') });
      return;
    }
    setSecret(answer.data.secret);
  }

  const facts: FactItem[] = [
    { id: 'mode', label: t('integrations.mode'), value: t(mock ? 'integrations.mode.mock' : 'integrations.mode.live') },
    { id: 'url', label: t('integrations.baseUrl'), value: connection.baseUrl ?? '', ltr: true },
    { id: 'key', label: t('integrations.apiKey'), value: connection.apiKeyLast4 ? `•••• ${connection.apiKeyLast4}` : t('integrations.notSet'), ltr: Boolean(connection.apiKeyLast4) },
    { id: 'tested', label: t('integrations.lastTest'), value: time(connection.lastTestedAt) },
    { id: 'synced', label: t('integrations.lastSync'), value: time(connection.lastSyncedAt) },
    { id: 'events', label: t('integrations.events'), value: connection.eventsReceived ? t('integrations.eventsValue', { count: connection.eventsReceived, when: time(connection.lastEventAt) }) : t('integrations.noEvents') },
  ];
  if (connection.webhookUrl) {
    const address = connection.webhookUrl;
    facts.push({
      id: 'webhook',
      label: t('integrations.webhookAddress'),
      value: (
        <span className="integration-webhook">
          <span className="ltr">{address}</span>
          <IconButton icon="copy" tone="plain" label={t('integrations.copyAddress')} onClick={() => void copy(address)} />
        </span>
      ),
    });
  }

  const counts: FactItem[] = SYNC_TYPES[connection.system].map((type) => ({
    id: type,
    label: t(`integrations.type.${type}` as MessageKey),
    value: t('integrations.countValue', { last: connection.lastSyncCounts[type] ?? 0, total: connection.totalCounts[type] ?? 0 }),
  }));

  return (
    <Card title={name} icon={ICONS[connection.system]} actions={<StatusWord status={connection.status} />}>
      <p className="muted settings-note">{t(`integrations.${connection.system}.about` as MessageKey)}</p>
      {connection.status === 'failed' && connection.statusReason && (
        <p className="settings-problem integration-problem" role="alert">
          {reasonText(connection.statusReason)}
        </p>
      )}
      <FactList facts={facts} />
      {connection.lastSyncedAt && (
        <>
          <h3 className="integration-subtitle">{t('integrations.countsTitle')}</h3>
          <FactList facts={counts} />
        </>
      )}
      {/* A failure shows once, as the card's problem above; success shows here. */}
      {result?.ok && (
        <p className="integration-result" role="status">
          {result.message}
        </p>
      )}
      {props.canEdit && (
        <div className="settings-actions">
          {saved && mock && (
            <Button icon="submit" loading={busy === 'event'} disabled={busy !== null} onClick={() => void sendEvent()}>
              {t('integrations.sendEvent')}
            </Button>
          )}
          {saved && (
            <Button icon="lock" loading={busy === 'secret'} disabled={busy !== null} onClick={() => setConfirmRoll(true)}>
              {t('integrations.newSecret')}
            </Button>
          )}
          <Button icon="edit" disabled={busy !== null} onClick={() => setEditing(true)}>
            {saved ? t('integrations.edit') : t('integrations.setUp')}
          </Button>
          {saved && mock && (
            <Button icon="refresh" loading={busy === 'sync'} disabled={busy !== null} onClick={() => void run('sync')}>
              {t('integrations.syncNow')}
            </Button>
          )}
          {saved && (
            <Button variant="primary" icon="check" loading={busy === 'test'} disabled={busy !== null} onClick={() => void run('test')}>
              {t('integrations.test')}
            </Button>
          )}
        </div>
      )}
      {editing && (
        <ConnectionSheet
          connection={connection}
          name={name}
          onClose={() => setEditing(false)}
          onSaved={(next) => {
            props.onChange(next);
            setResult(null);
            setEditing(false);
            toast.show({ tone: 'success', message: t('integrations.saved', { name }) });
          }}
        />
      )}
      <ConfirmDialog
        open={confirmRoll}
        title={t('integrations.rollTitle', { name })}
        description={t('integrations.rollText')}
        confirmLabel={t('integrations.newSecret')}
        busy={busy === 'secret'}
        onCancel={() => setConfirmRoll(false)}
        onConfirm={() => void newSecret()}
      />
      <Modal
        open={secret !== null}
        onClose={() => setSecret(null)}
        title={t('integrations.secretTitle')}
        icon="lock"
        footer={
          <Button variant="primary" onClick={() => setSecret(null)}>
            {t('integrations.secretDone')}
          </Button>
        }
      >
        <p>{t('integrations.secretText', { name })}</p>
        <p className="integration-secret ltr">{secret}</p>
      </Modal>
    </Card>
  );
}

/** Mode, address and key. The key is write-only: the saved one is never shown, only its end. */
function ConnectionSheet(props: { connection: Connection; name: string; onClose: () => void; onSaved: (connection: Connection) => void }) {
  const { t } = useI18n();
  const current = props.connection;
  const [mode, setMode] = useState(current.mode);
  const [baseUrl, setBaseUrl] = useState(current.baseUrl ?? '');
  const [apiKey, setApiKey] = useState('');
  const [removeKey, setRemoveKey] = useState(false);
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const dirty = mode !== current.mode || baseUrl !== (current.baseUrl ?? '') || apiKey !== '' || removeKey;
  // A saved key is never sent to a new mode or address: the API asks for it again (security review).
  const keyMoves = current.apiKeyLast4 !== null && !removeKey && (mode !== current.mode || originOf(baseUrl.trim()) !== originOf(current.baseUrl ?? ''));

  async function submit(event?: FormEvent) {
    event?.preventDefault();
    if (mode === 'live' && !baseUrl.trim()) {
      setErrors({ baseUrl: t('settings.error.required') });
      return;
    }
    if (keyMoves && !apiKey.trim()) {
      setErrors({ apiKey: t('integrations.apiKeyAgain') });
      return;
    }
    setBusy(true);
    const body: Record<string, unknown> = { mode, baseUrl: baseUrl.trim() || null };
    if (removeKey) body.apiKey = null;
    else if (apiKey.trim()) body.apiKey = apiKey.trim();
    const answer = await api<Connection>(`/v1/integrations/${current.system}`, { method: 'PUT', body });
    setBusy(false);
    if (!answer.ok) {
      setErrors(fieldErrors(answer.problem));
      setProblem(answer.problem.fields.length ? null : answer.problem.message || t('settings.error.saveFailed'));
      return;
    }
    props.onSaved(answer.data);
  }

  return (
    <SideSheet
      open
      dirty={dirty}
      onClose={props.onClose}
      title={t('integrations.sheetTitle', { name: props.name })}
      footer={(requestClose) => (
        <>
          <Button onClick={requestClose}>{t('settings.cancel')}</Button>
          <Button variant="primary" loading={busy} onClick={() => void submit()}>
            {t('settings.save')}
          </Button>
        </>
      )}
    >
      <form className="settings-sheet-form" noValidate onSubmit={(event) => void submit(event)}>
        {problem && (
          <p className="settings-problem" role="alert">
            {problem}
          </p>
        )}
        <SegmentedControl
          label={t('integrations.mode')}
          value={mode}
          onChange={setMode}
          options={[
            { value: 'mock', label: t('integrations.mode.mock') },
            { value: 'live', label: t('integrations.mode.live') },
          ]}
        />
        <p className="muted settings-note">{t(mode === 'mock' ? 'integrations.mode.mockHelp' : 'integrations.mode.liveHelp')}</p>
        <TextField
          label={t('integrations.baseUrl')}
          help={t('integrations.baseUrlHelp')}
          value={baseUrl}
          dir="ltr"
          inputMode="url"
          maxLength={300}
          required={mode === 'live'}
          error={errors.baseUrl}
          onChange={(event) => setBaseUrl(event.target.value)}
        />
        <TextField
          label={t('integrations.apiKey')}
          help={keyMoves ? (errors.apiKey ? undefined : t('integrations.apiKeyAgain')) : current.apiKeyLast4 ? t('integrations.apiKeyKeep', { last4: current.apiKeyLast4 }) : t('integrations.apiKeyHelp')}
          required={keyMoves}
          type="password"
          autoComplete="off"
          dir="ltr"
          value={apiKey}
          maxLength={500}
          disabled={removeKey}
          error={errors.apiKey}
          onChange={(event) => setApiKey(event.target.value)}
        />
        {current.apiKeyLast4 && (
          <CheckboxField label={t('integrations.removeKey')} checked={removeKey} onChange={(event) => setRemoveKey(event.target.checked)} />
        )}
      </form>
    </SideSheet>
  );
}

/** "https://host:port" of an address, or the text itself when it is not one. */
function originOf(value: string): string {
  if (!value) return '';
  try {
    return new URL(value).origin;
  } catch {
    return value;
  }
}
