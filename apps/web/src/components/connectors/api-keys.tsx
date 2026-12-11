'use client';

import { Button, buttonClass, Card, CheckboxField, ConfirmDialog, DataGrid, EmptyState, type GridColumn, type MenuItem, Modal, SelectField, SideSheet, StatusChip, TextField, useToast } from '@whinora/whin-ui';
import Link from 'next/link';
import { type FormEvent, useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDate, formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { api, fieldErrors } from '@/lib/api-client';
import { API_SCOPE_KEYS, type ApiKey, type ApiKeysAnswer, type ApiScope } from '@/lib/connectors';

const STATUS: Record<ApiKey['status'], { key: MessageKey; tone: 'success' | 'neutral' | 'warning' }> = {
  active: { key: 'hub.api.status.active', tone: 'success' },
  expired: { key: 'hub.api.status.expired', tone: 'warning' },
  revoked: { key: 'hub.api.status.revoked', tone: 'neutral' },
};

/** M22-09 Settings → API keys: make (shown once), list and revoke the company's public API keys. */
export function ApiKeys(props: { initial: ApiKeysAnswer; timeZone: string; apiUrl: string }) {
  const { t } = useI18n();
  const toast = useToast();
  const [items, setItems] = useState(props.initial.items);
  const [making, setMaking] = useState(false);
  const [shown, setShown] = useState<{ key: string; name: string } | null>(null);
  const [revoking, setRevoking] = useState<ApiKey | null>(null);
  const [busy, setBusy] = useState(false);

  async function revoke(key: ApiKey) {
    setBusy(true);
    const result = await api<ApiKey>(`/v1/api-keys/${key.id}`, { method: 'DELETE' });
    setBusy(false);
    setRevoking(null);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message || t('settings.error.saveFailed') });
      return;
    }
    setItems((list) => list.map((item) => (item.id === key.id ? result.data : item)));
    toast.show({ tone: 'success', message: t('hub.api.revokedToast', { name: key.name }) });
  }

  const columns: GridColumn<ApiKey>[] = [
    { id: 'name', header: t('hub.api.col.name'), value: (item) => item.name, mobile: 'title', sortable: true },
    { id: 'prefix', header: t('hub.api.col.key'), value: (item) => item.prefix, render: (item) => <code dir="ltr">{item.prefix}…</code> },
    { id: 'scopes', header: t('hub.api.col.scopes'), value: (item) => item.scopes.join(' '), render: (item) => item.scopes.map((scope) => t(API_SCOPE_KEYS[scope])).join(', ') },
    { id: 'owner', header: t('hub.api.col.actsAs'), value: (item) => item.owner.name, mobile: true },
    { id: 'rate', header: t('hub.api.col.rate'), value: (item) => item.perMinute, render: (item) => t('hub.api.perMinute', { count: item.perMinute }), align: 'end' },
    { id: 'expires', header: t('hub.api.col.expires'), value: (item) => item.expiresAt, render: (item) => formatDate(t, item.expiresAt, props.timeZone), sortable: true },
    { id: 'used', header: t('hub.api.col.lastUsed'), value: (item) => item.lastUsedAt ?? '', render: (item) => (item.lastUsedAt ? formatDateTime(t, item.lastUsedAt, props.timeZone) : t('hub.api.never')) },
    { id: 'calls', header: t('hub.api.col.calls'), value: (item) => item.calls, align: 'end' },
    { id: 'status', header: t('hub.api.col.status'), value: (item) => item.status, render: (item) => <StatusChip tone={STATUS[item.status].tone}>{t(STATUS[item.status].key)}</StatusChip>, mobile: 'subtitle' },
  ];
  const rowActions = (item: ApiKey): MenuItem[] => (item.status === 'active' ? [{ id: 'revoke', label: t('hub.api.revoke'), icon: 'delete', danger: true, onSelect: () => setRevoking(item) }] : []);

  return (
    <Card
      title={t('hub.api.title')}
      icon="lock"
      actions={
        <span className="hub-actions">
          <Link className={buttonClass('outline')} href="/settings/api-keys/reference">
            {t('hub.api.reference')}
          </Link>
          <Button icon="add" variant="primary" onClick={() => setMaking(true)}>
            {t('hub.api.make')}
          </Button>
        </span>
      }
    >
      <p className="hub-note">{t('hub.api.intro')}</p>
      <p className="hub-note">{t('hub.api.safety')}</p>
      <DataGrid label={t('hub.api.title')} columns={columns} rows={items} rowKey={(item) => item.id} rowLabel={(item) => item.name} rowActions={rowActions} empty={<EmptyState icon="lock" title={t('hub.api.empty')} text={t('hub.api.emptyHint')} />} />
      {making && (
        <MakeSheet
          allowed={props.initial.scopes}
          onClose={() => setMaking(false)}
          onMade={(key, item) => {
            setMaking(false);
            setItems((list) => [item, ...list]);
            setShown({ key, name: item.name });
          }}
        />
      )}
      {shown && <ShownOnce apiKey={shown.key} name={shown.name} apiUrl={props.apiUrl} onClose={() => setShown(null)} />}
      <ConfirmDialog
        open={revoking !== null}
        title={t('hub.api.revokeTitle', { name: revoking?.name ?? '' })}
        description={t('hub.api.revokeText')}
        confirmLabel={t('hub.api.revoke')}
        busy={busy}
        onCancel={() => setRevoking(null)}
        onConfirm={() => revoking && void revoke(revoking)}
      />
    </Card>
  );
}

function MakeSheet(props: { allowed: ApiScope[]; onClose: () => void; onMade: (key: string, item: ApiKey) => void }) {
  const { t } = useI18n();
  const [name, setName] = useState('');
  const [scopes, setScopes] = useState<ApiScope[]>([]);
  const [days, setDays] = useState('90');
  const [perMinute, setPerMinute] = useState('120');
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event?: FormEvent) {
    event?.preventDefault();
    setBusy(true);
    const result = await api<{ key: string; item: ApiKey }>('/v1/api-keys', { method: 'POST', body: { name: name.trim(), scopes, days: Number(days), perMinute: Number(perMinute) } });
    setBusy(false);
    if (!result.ok) {
      setErrors(fieldErrors(result.problem));
      setProblem(result.problem.fields.length ? null : result.problem.message || t('settings.error.saveFailed'));
      return;
    }
    props.onMade(result.data.key, result.data.item);
  }

  return (
    <SideSheet
      open
      dirty={name !== '' || scopes.length > 0}
      onClose={props.onClose}
      title={t('hub.api.makeTitle')}
      footer={(requestClose) => (
        <>
          <Button onClick={requestClose}>{t('settings.cancel')}</Button>
          <Button variant="primary" loading={busy} onClick={() => void submit()}>
            {t('hub.api.make')}
          </Button>
        </>
      )}
    >
      <form className="hub-form" noValidate onSubmit={(event) => void submit(event)}>
        {problem && (
          <p className="hub-note" role="alert">
            {problem}
          </p>
        )}
        <TextField label={t('hub.api.field.name')} help={t('hub.api.field.nameHelp')} value={name} required maxLength={80} error={errors.name} onChange={(event) => setName(event.target.value)} />
        <fieldset className="hub-form">
          <legend>{t('hub.api.field.scopes')}</legend>
          {props.allowed.map((scope) => (
            <CheckboxField key={scope} label={t(API_SCOPE_KEYS[scope])} checked={scopes.includes(scope)} onChange={(event) => setScopes((now) => (event.target.checked ? [...now, scope] : now.filter((one) => one !== scope)))} />
          ))}
          {errors.scopes && (
            <p className="hub-note" role="alert">
              {errors.scopes}
            </p>
          )}
        </fieldset>
        <SelectField label={t('hub.api.field.days')} value={days} error={errors.days} options={['30', '90', '180', '365'].map((value) => ({ value, label: t('hub.api.days', { days: value }) }))} onChange={(event) => setDays(event.target.value)} />
        <SelectField label={t('hub.api.field.rate')} value={perMinute} error={errors.perMinute} options={['60', '120', '600'].map((value) => ({ value, label: t('hub.api.perMinute', { count: value }) }))} onChange={(event) => setPerMinute(event.target.value)} />
      </form>
    </SideSheet>
  );
}

/** The key, once: copy it now; it is never shown again. */
function ShownOnce(props: { apiKey: string; name: string; apiUrl: string; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.show({ tone: 'success', message: t('hub.api.copied') });
    } catch {
      toast.show({ tone: 'error', message: t('hub.api.copyFailed') });
    }
  };
  return (
    <Modal open title={t('hub.api.shownTitle', { name: props.name })} description={t('hub.api.shownText')} onClose={props.onClose} footer={<Button variant="primary" onClick={props.onClose}>{t('hub.api.done')}</Button>}>
      <p>
        <code dir="ltr">{props.apiKey}</code>
      </p>
      <Button icon="copy" onClick={() => void copy(props.apiKey)}>
        {t('hub.api.copy')}
      </Button>
      <p className="hub-note">{t('hub.api.howToCall')}</p>
      <p>
        <code dir="ltr">{`curl -H "Authorization: Bearer whapi_…" ${props.apiUrl}/v1/open/contacts`}</code>
      </p>
    </Modal>
  );
}

/** M22-09 the API reference: endpoints, the scope each needs, and the GraphQL schema address. */
export function ApiReference(props: { apiUrl: string }) {
  const { t } = useI18n();
  type Endpoint = { id: string; method: string; path: string; scope: ApiScope | null; what: MessageKey };
  const endpoints: Endpoint[] = [
    { id: 'list', method: 'GET', path: '/v1/open/contacts?limit=&cursor=&q=', scope: 'contacts:read', what: 'hub.api.ref.listContacts' },
    { id: 'get', method: 'GET', path: '/v1/open/contacts/{id}', scope: 'contacts:read', what: 'hub.api.ref.getContact' },
    { id: 'put', method: 'PUT', path: '/v1/open/contacts', scope: 'contacts:write', what: 'hub.api.ref.upsertContact' },
    { id: 'event', method: 'POST', path: '/v1/open/contacts/{id}/events', scope: 'events:write', what: 'hub.api.ref.addEvent' },
    { id: 'segments', method: 'GET', path: '/v1/open/segments?kind=segment|list', scope: 'segments:read', what: 'hub.api.ref.segments' },
    { id: 'campaigns', method: 'GET', path: '/v1/open/campaigns?status=&q=', scope: 'campaigns:read', what: 'hub.api.ref.campaigns' },
    { id: 'graphql', method: 'POST', path: '/v1/open/graphql', scope: null, what: 'hub.api.ref.graphql' },
    { id: 'schema', method: 'GET', path: '/v1/open/graphql/schema', scope: null, what: 'hub.api.ref.schema' },
  ];
  const columns: GridColumn<Endpoint>[] = [
    { id: 'method', header: t('hub.api.ref.method'), value: (row) => row.method, render: (row) => <code dir="ltr">{row.method}</code> },
    { id: 'path', header: t('hub.api.ref.path'), value: (row) => row.path, render: (row) => <code dir="ltr">{row.path}</code>, mobile: 'title' },
    { id: 'scope', header: t('hub.api.ref.scope'), value: (row) => row.scope ?? '', render: (row) => (row.scope ? <code dir="ltr">{row.scope}</code> : t('hub.api.ref.perField')), mobile: 'subtitle' },
    { id: 'what', header: t('hub.api.ref.what'), value: (row) => t(row.what) },
  ];
  return (
    <>
      <Card title={t('hub.api.ref.title')} icon="document">
        <p className="hub-note">{t('hub.api.ref.intro', { url: props.apiUrl })}</p>
        <DataGrid label={t('hub.api.ref.title')} columns={columns} rows={endpoints} rowKey={(row) => row.id} />
      </Card>
      <Card title={t('hub.api.ref.rulesTitle')} icon="security">
        <ul className="hub-rules">
          <li>{t('hub.api.ref.rule.auth')}</li>
          <li>{t('hub.api.ref.rule.role')}</li>
          <li>{t('hub.api.ref.rule.errors')}</li>
          <li>{t('hub.api.ref.rule.graphql')}</li>
          <li>{t('hub.api.ref.rule.version')}</li>
        </ul>
      </Card>
    </>
  );
}
