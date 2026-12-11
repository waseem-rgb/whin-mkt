'use client';

import {
  Button,
  Card,
  ConfirmDialog,
  DataGrid,
  EmptyState,
  FactList,
  type FactItem,
  type GridColumn,
  Modal,
  SegmentedControl,
  SelectField,
  StatusChip,
  TextAreaField,
  TextField,
  useToast,
} from '@whinora/whin-ui';
import Link from 'next/link';
import { type FormEvent, type ReactNode, useState } from 'react';
import { formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { api, fieldErrors } from '@/lib/api-client';
import {
  type ConnectorDetail as Detail,
  type Reload,
  countsText,
  FIELD_KEYS,
  LOCATION_KEYS,
  OBJECT_KEYS,
  REASON_KEYS,
  RUN_STATUS_KEYS,
  RUN_TONES,
  STATUS_KEYS,
  STATUS_TONES,
  type SyncRun,
  TARGET_KEYS,
  TRIGGER_KEYS,
  type WebhookEvent,
} from '@/lib/connectors';

const SCHEDULE_OPTIONS = ['', '15', '60', '360'] as const;

/**
 * M22-01: one connector — connect (OAuth through the provider's consent screen, a local mock one on
 * this machine, or keys), status and test, the schedule and Sync now, the field mapping, the sync
 * history, webhooks, the practice tools of the mock, and disconnect. integrations:manage changes.
 */
export function ConnectorDetailView(props: { initial: Detail; timeZone: string; extra?: (detail: Detail, reload: Reload) => ReactNode }) {
  const { t } = useI18n();
  const toast = useToast();
  const [detail, setDetail] = useState(props.initial);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [secret, setSecret] = useState<string | null>(null);
  const manage = detail.can.manage;
  const connected = detail.status === 'connected' || detail.status === 'failed';
  const base = `/v1/connectors/${detail.provider}`;

  async function reload() {
    const result = await api<Detail>(base);
    if (result.ok) setDetail(result.data);
  }

  async function act(name: string, path: string, method: string, body: unknown, success: string | null): Promise<boolean> {
    setBusy(name);
    const result = await api<Detail>(`${base}${path}`, { method, body });
    setBusy(null);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message || t('settings.error.saveFailed') });
      return false;
    }
    if ('provider' in (result.data as object)) setDetail(result.data);
    if (success) toast.show({ tone: 'success', message: success });
    return true;
  }

  async function rollSecret() {
    setBusy('secret');
    const result = await api<{ secret: string }>(`${base}/webhook-secret`, { method: 'POST' });
    setBusy(null);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message || t('settings.error.saveFailed') });
      return;
    }
    setSecret(result.data.secret);
    await reload();
  }

  const facts: FactItem[] = [
    { id: 'status', label: t('hub.detail.status'), value: <StatusChip tone={STATUS_TONES[detail.status]}>{t(STATUS_KEYS[detail.status])}</StatusChip> },
    { id: 'reason', label: t('hub.detail.reason'), value: detail.statusReason ? (REASON_KEYS[detail.statusReason] ? t(REASON_KEYS[detail.statusReason]!) : detail.statusReason) : '' },
    { id: 'account', label: t('hub.detail.account'), value: detail.accountLabel ?? '' },
    { id: 'mode', label: t('hub.detail.mode'), value: t(detail.mode === 'mock' ? 'hub.mode.mock' : 'hub.mode.live') },
    { id: 'key', label: t('hub.detail.keyEnding'), value: detail.credentialLast4 ? `…${detail.credentialLast4}` : '', ltr: true },
    { id: 'last', label: t('hub.detail.lastSync'), value: detail.lastSyncedAt ? formatDateTime(t, detail.lastSyncedAt, props.timeZone) : t('hub.never') },
    { id: 'total', label: t('hub.detail.totals'), value: Object.keys(detail.totalCounts).length ? countsText(t, detail.totalCounts) : '' },
    { id: 'location', label: t('hub.detail.liveLocation'), value: t(LOCATION_KEYS[detail.liveLocation] ?? 'hub.location.unknown') },
  ];

  return (
    <div className="settings-stack">
      <p>
        <Link href="/settings/connectors">{t('hub.backToList')}</Link>
      </p>
      <Card
        title={detail.name}
        icon="branch"
        actions={
          manage && connected ? (
            <div className="hub-actions">
              <Button icon="check" loading={busy === 'test'} onClick={() => void act('test', '/test', 'POST', undefined, t('hub.tested'))}>
                {t('hub.test')}
              </Button>
              {detail.objects.length > 0 && (
                <Button icon="refresh" variant="primary" loading={busy === 'sync'} onClick={() => void act('sync', '/sync', 'POST', undefined, t('hub.syncStarted'))}>
                  {t('hub.syncNow')}
                </Button>
              )}
            </div>
          ) : undefined
        }
      >
        <FactList facts={facts} />
        {connected && manage && detail.objects.length > 0 && (
          <div className="hub-row">
            <SelectField
              label={t('hub.schedule')}
              value={detail.syncEveryMinutes === null ? '' : String(detail.syncEveryMinutes)}
              options={SCHEDULE_OPTIONS.map((value) => ({ value, label: value === '' ? t('hub.schedule.off') : t('hub.schedule.every', { minutes: Number(value) }) }))}
              onChange={(event) => void act('schedule', '/schedule', 'PUT', { everyMinutes: event.target.value === '' ? null : Number(event.target.value) }, t('hub.saved'))}
            />
          </div>
        )}
        {connected && manage && (
          <div className="settings-actions">
            <Button variant="danger" icon="delete" onClick={() => setConfirming(true)}>
              {t('hub.disconnect')}
            </Button>
          </div>
        )}
      </Card>

      {manage && <ConnectCard detail={detail} onConnected={setDetail} />}

      {props.extra?.(detail, reload)}

      {connected && Object.keys(detail.mapping).length > 0 && <MappingCard detail={detail} onSaved={setDetail} />}

      {connected && detail.objects.length > 0 && <RunsCard runs={detail.runs} timeZone={props.timeZone} onRefresh={reload} />}

      {connected && detail.webhook && (
        <Card title={t('hub.webhooks')} icon="external">
          <p className="muted settings-note">{t('hub.webhooksIntro')}</p>
          <dl className="assistant-connect">
            <dt>{t('hub.webhookUrl')}</dt>
            <dd>
              <code dir="ltr">{detail.webhookUrl}</code>
            </dd>
          </dl>
          {manage && (
            <Button icon="refresh" loading={busy === 'secret'} onClick={() => void rollSecret()}>
              {t('hub.newSecret')}
            </Button>
          )}
          <EventsList events={detail.webhookEvents} timeZone={props.timeZone} />
        </Card>
      )}

      {connected && manage && detail.mode === 'mock' && (
        <Card title={t('hub.practice')} icon="help">
          <p className="muted settings-note">{t('hub.practiceIntro')}</p>
          {detail.mockFailures && <p role="status">{t(detail.mockFailures.kind === 'credential' ? 'hub.practice.failingCredential' : 'hub.practice.failingTemporary', { count: detail.mockFailures.remaining })}</p>}
          <div className="hub-actions">
            {detail.objects.some((object) => object.direction === 'in') || detail.webhook ? (
              <Button
                icon="add"
                loading={busy === 'activity'}
                onClick={() =>
                  void (async () => {
                    if (await act('activity', '/mock/activity', 'POST', undefined, t('hub.practice.activityDone'))) await reload();
                  })()
                }
              >
                {t('hub.practice.activity')}
              </Button>
            ) : null}
            {detail.objects.length > 0 && (
              <>
                <Button loading={busy === 'fail-t'} onClick={() => void act('fail-t', '/mock/failures', 'POST', { kind: 'temporary', times: 2 }, t('hub.saved'))}>
                  {t('hub.practice.failTemporary')}
                </Button>
                <Button loading={busy === 'fail-c'} onClick={() => void act('fail-c', '/mock/failures', 'POST', { kind: 'credential', times: 1 }, t('hub.saved'))}>
                  {t('hub.practice.failCredential')}
                </Button>
                {detail.mockFailures && (
                  <Button loading={busy === 'fail-0'} onClick={() => void act('fail-0', '/mock/failures', 'POST', { kind: null }, t('hub.saved'))}>
                    {t('hub.practice.clear')}
                  </Button>
                )}
              </>
            )}
          </div>
        </Card>
      )}

      <ConfirmDialog
        open={confirming}
        title={t('hub.disconnectTitle', { name: detail.name })}
        description={t('hub.disconnectText')}
        confirmLabel={t('hub.disconnect')}
        busy={busy === 'disconnect'}
        onCancel={() => setConfirming(false)}
        onConfirm={() =>
          void (async () => {
            await act('disconnect', '', 'DELETE', undefined, t('hub.disconnected'));
            setConfirming(false);
          })()
        }
      />
      {secret && (
        <Modal
          open
          title={t('hub.secretTitle')}
          description={t('hub.secretText')}
          onClose={() => setSecret(null)}
          footer={
            <Button variant="primary" onClick={() => setSecret(null)}>
              {t('hub.done')}
            </Button>
          }
        >
          <code dir="ltr" className="assistant-token-value">
            {secret}
          </code>
        </Modal>
      )}
    </div>
  );
}

/** Connect (or connect again): practice or live, and the values the connector asks for. */
function ConnectCard(props: { detail: Detail; onConnected: (detail: Detail) => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const { detail } = props;
  const [mode, setMode] = useState<'mock' | 'live'>(detail.mode);
  const [values, setValues] = useState<Record<string, string>>({ ...detail.settings });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const fields = detail.credentialFields.filter((field) => detail.auth === 'keys' || !field.secret);
  const reconnect = detail.status === 'connected' || detail.status === 'failed';

  async function submit(event?: FormEvent) {
    event?.preventDefault();
    setBusy(true);
    if (detail.auth === 'oauth') {
      const result = await api<{ authorizeUrl: string }>(`/v1/connectors/${detail.provider}/oauth/start`, { method: 'POST', body: { mode, values } });
      if (result.ok) {
        window.location.assign(result.data.authorizeUrl);
        return;
      }
      setBusy(false);
      setErrors(Object.fromEntries(Object.entries(fieldErrors(result.problem)).map(([key, value]) => [key.replace(/^values\./, ''), value])));
      if (!result.problem.fields.length) toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    const result = await api<Detail>(`/v1/connectors/${detail.provider}/keys`, { method: 'POST', body: { mode, values } });
    setBusy(false);
    if (!result.ok) {
      setErrors(Object.fromEntries(Object.entries(fieldErrors(result.problem)).map(([key, value]) => [key.replace(/^values\./, ''), value])));
      if (!result.problem.fields.length) toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    setErrors({});
    props.onConnected(result.data);
    toast.show({ tone: result.data.status === 'connected' ? 'success' : 'error', message: result.data.status === 'connected' ? t('hub.connectedToast', { name: detail.name }) : t('hub.connectFailedToast') });
  }

  return (
    <Card title={reconnect ? t('hub.reconnectTitle') : t('hub.connectTitle', { name: detail.name })} icon="lock">
      <form className="settings-sheet-form" noValidate onSubmit={(event) => void submit(event)}>
        <p className="muted settings-note">{t(detail.auth === 'oauth' ? 'hub.connectOAuthIntro' : 'hub.connectKeysIntro')}</p>
        <SegmentedControl
          label={t('hub.detail.mode')}
          value={mode}
          options={[
            { value: 'mock', label: t('hub.mode.mock') },
            { value: 'live', label: t('hub.mode.live') },
          ]}
          onChange={setMode}
        />
        {mode === 'live' && <p className="muted settings-note">{t('hub.liveNote')}</p>}
        {fields.map((field) =>
          field.kind === 'json' ? (
            <TextAreaField
              key={field.key}
              label={FIELD_KEYS[field.key] ? t(FIELD_KEYS[field.key]!) : field.key}
              value={values[field.key] ?? ''}
              rows={4}
              dir="ltr"
              required={field.required}
              error={errors[field.key]}
              onChange={(event) => setValues((current) => ({ ...current, [field.key]: event.target.value }))}
            />
          ) : (
            <TextField
              key={field.key}
              label={FIELD_KEYS[field.key] ? t(FIELD_KEYS[field.key]!) : field.key}
              type={field.secret ? 'password' : 'text'}
              autoComplete="off"
              dir="ltr"
              value={values[field.key] ?? ''}
              required={field.required}
              error={errors[field.key]}
              help={field.secret ? t('hub.secretHelp') : undefined}
              onChange={(event) => setValues((current) => ({ ...current, [field.key]: event.target.value }))}
            />
          ),
        )}
        <div>
          <Button type="submit" variant="primary" loading={busy}>
            {detail.auth === 'oauth' ? t('hub.signInWith', { name: detail.name }) : t('hub.connect')}
          </Button>
        </div>
      </form>
    </Card>
  );
}

/** Which provider field fills which WHIN-MKT field, per object (each WHIN-MKT field once). */
function MappingCard(props: { detail: Detail; onSaved: (detail: Detail) => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [mapping, setMapping] = useState(props.detail.mapping);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const manage = props.detail.can.manage;
  const options = [{ value: '', label: t('hub.target.none') }, ...props.detail.targets.map((target) => ({ value: target.key, label: target.label ?? (TARGET_KEYS[target.key] ? t(TARGET_KEYS[target.key]!) : target.key) }))];

  async function save(object: string) {
    setBusy(object);
    const result = await api<Detail>(`/v1/connectors/${props.detail.provider}/mapping`, { method: 'PUT', body: { object, fields: mapping[object] } });
    setBusy(null);
    if (!result.ok) {
      setErrors(Object.fromEntries(Object.entries(fieldErrors(result.problem)).map(([key, value]) => [key.replace(/^fields\./, ''), value])));
      toast.show({ tone: 'error', message: result.problem.fields.find((field) => field.field === 'fields')?.message ?? result.problem.message });
      return;
    }
    setErrors({});
    props.onSaved(result.data);
    toast.show({ tone: 'success', message: t('hub.mappingSaved') });
  }

  return (
    <Card title={t('hub.mapping')} icon="split">
      <p className="muted settings-note">{t('hub.mappingIntro')}</p>
      {Object.entries(mapping).map(([object, fields]) => (
        <section key={object} className="hub-mapping">
          <h3>{OBJECT_KEYS[object] ? t(OBJECT_KEYS[object]!) : object}</h3>
          <table className="hub-mapping-table">
            <thead>
              <tr>
                <th scope="col">{t('hub.mapping.providerField', { name: props.detail.name })}</th>
                <th scope="col">{t('hub.mapping.whinField')}</th>
              </tr>
            </thead>
            <tbody>
              {Object.entries(fields).map(([field, target]) => (
                <tr key={field}>
                  <td>
                    <code dir="ltr">{field}</code>
                  </td>
                  <td>
                    <SelectField
                      label={t('hub.mapping.whinFieldFor', { field })}
                      value={target ?? ''}
                      disabled={!manage}
                      error={errors[field]}
                      options={options}
                      onChange={(event) => setMapping((current) => ({ ...current, [object]: { ...current[object], [field]: event.target.value || null } }))}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {manage && (
            <div className="settings-actions">
              <Button variant="primary" loading={busy === object} onClick={() => void save(object)}>
                {t('hub.mappingSave')}
              </Button>
            </div>
          )}
        </section>
      ))}
    </Card>
  );
}

function RunsCard(props: { runs: SyncRun[]; timeZone: string; onRefresh: Reload }) {
  const { t } = useI18n();
  const [loading, setLoading] = useState(false);
  const columns: GridColumn<SyncRun>[] = [
    { id: 'when', header: t('hub.runs.when'), value: (run) => run.createdAt, render: (run) => formatDateTime(t, run.createdAt, props.timeZone), mobile: 'title' },
    { id: 'trigger', header: t('hub.runs.trigger'), value: (run) => run.trigger, render: (run) => (TRIGGER_KEYS[run.trigger] ? t(TRIGGER_KEYS[run.trigger]!) : run.trigger), mobile: true },
    { id: 'status', header: t('hub.runs.status'), value: (run) => run.status, render: (run) => <StatusChip tone={RUN_TONES[run.status] ?? 'neutral'}>{RUN_STATUS_KEYS[run.status] ? t(RUN_STATUS_KEYS[run.status]!) : run.status}</StatusChip>, mobile: 'subtitle' },
    { id: 'tries', header: t('hub.runs.tries'), value: (run) => run.tries, align: 'end' },
    { id: 'counts', header: t('hub.runs.counts'), value: (run) => countsText(t, run.counts) },
    { id: 'error', header: t('hub.runs.error'), value: (run) => (run.errorCode ? (REASON_KEYS[run.errorCode] ? t(REASON_KEYS[run.errorCode]!) : run.errorCode) : '') },
    { id: 'by', header: t('hub.runs.by'), value: (run) => run.requestedBy ?? t('hub.runs.system') },
  ];
  return (
    <Card
      title={t('hub.runs')}
      icon="recent"
      actions={
        <Button
          icon="refresh"
          loading={loading}
          onClick={() =>
            void (async () => {
              setLoading(true);
              await props.onRefresh();
              setLoading(false);
            })()
          }
        >
          {t('hub.refresh')}
        </Button>
      }
    >
      <DataGrid label={t('hub.runs')} columns={columns} rows={props.runs} rowKey={(run) => run.id} rowLabel={(run) => formatDateTime(t, run.createdAt, props.timeZone)} empty={<EmptyState icon="recent" title={t('hub.runs.empty')} />} />
    </Card>
  );
}

function EventsList(props: { events: WebhookEvent[]; timeZone: string }) {
  const { t } = useI18n();
  if (!props.events.length) return <p className="muted">{t('hub.events.empty')}</p>;
  return (
    <ul className="cdp-live">
      {props.events.map((event) => (
        <li key={event.eventId}>
          <strong dir="ltr">{event.topic}</strong>
          <span className="muted"> · {RUN_STATUS_KEYS[event.status] ? t(RUN_STATUS_KEYS[event.status]!) : event.status}</span>
          <span className="muted"> · {formatDateTime(t, event.receivedAt, props.timeZone)}</span>
          {Object.keys(event.counts).length > 0 && <div className="muted">{countsText(t, event.counts)}</div>}
        </li>
      ))}
    </ul>
  );
}

