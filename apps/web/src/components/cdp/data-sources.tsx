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
  TextAreaField,
  TextField,
  useToast,
} from '@whinora/whin-ui';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { api, fieldErrors } from '@/lib/api-client';

export const CDP_PLATFORMS = ['server', 'javascript', 'ios', 'android', 'flutter', 'react_native'] as const;
export type CdpPlatform = (typeof CDP_PLATFORMS)[number];

export type DataSource = {
  id: string;
  name: string;
  platform: CdpPlatform;
  publicKey: boolean;
  brand: { id: string; name: string } | null;
  prefix: string;
  allowedOrigins: string[];
  status: 'active' | 'revoked';
  createdAt: string;
  createdBy: string | null;
  lastEventAt: string | null;
  revokedAt: string | null;
  revokedBy: string | null;
  today: { received: number; kept: number; counted: number; duplicates: number; refused: Record<string, number> };
};
export type DataSourcesAnswer = {
  items: DataSource[];
  can: { manage: boolean };
  limits: { batchEvents: number; bodyBytes: number; keyPerMinute: number };
};
type LiveEvent = { id: string; type: string; name: string | null; page: string | null; propertyKeys: string[]; known: boolean; occurredAt: string; receivedAt: string };

export const PLATFORM_KEYS: Record<CdpPlatform, MessageKey> = {
  server: 'cdp.platform.server',
  javascript: 'cdp.platform.javascript',
  ios: 'cdp.platform.ios',
  android: 'cdp.platform.android',
  flutter: 'cdp.platform.flutter',
  react_native: 'cdp.platform.reactNative',
};
const REASON_KEYS: Record<string, MessageKey> = { invalid: 'cdp.reason.invalid', privacy_signal: 'cdp.reason.privacySignal', too_old: 'cdp.reason.tooOld' };
/** The header a server sends (a technical value, never translated). */
const HEADER_EXAMPLE = 'Authorization: Bearer whcdp_…';

/** M21-02: the website snippet (code, never translated). */
export function websiteSnippet(sdkUrl: string, endpoint: string, key: string): string {
  return [
    '<script type="module">',
    `  import { createBrowserClient } from '${sdkUrl}';`,
    `  window.whinCdp = createBrowserClient({ writeKey: '${key}', endpoint: '${endpoint}' });`,
    '  // From your cookie banner: whinCdp.consent({ analytics: true, marketing: true });',
    '  whinCdp.page();',
    '</script>',
  ].join('\n');
}

const refusedTotal = (source: DataSource) => Object.values(source.today.refused).reduce((sum, value) => sum + value, 0);

/**
 * M21-01 Settings › Data sources: the company's Events API sources, a write key per source (shown
 * once), today's numbers, the live list of the last events, and revoke.
 */
export function DataSources(props: { initial: DataSourcesAnswer; brands: { id: string; name: string }[]; timeZone: string; endpoint: string; browser: { sdkUrl: string; endpoint: string } }) {
  const { t } = useI18n();
  const toast = useToast();
  const [items, setItems] = useState(props.initial.items);
  const [adding, setAdding] = useState(false);
  const [shown, setShown] = useState<{ key: string; source: DataSource } | null>(null);
  const [revoking, setRevoking] = useState<DataSource | null>(null);
  const [watching, setWatching] = useState<DataSource | null>(null);
  const [busy, setBusy] = useState(false);
  const manage = props.initial.can.manage;
  const limits = props.initial.limits;

  async function revoke(source: DataSource) {
    setBusy(true);
    const result = await api<DataSource>(`/v1/cdp/sources/${source.id}`, { method: 'DELETE' });
    setBusy(false);
    setRevoking(null);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message || t('settings.error.saveFailed') });
      return;
    }
    setItems((list) => list.map((item) => (item.id === source.id ? result.data : item)));
    toast.show({ tone: 'success', message: t('cdp.sources.revokedToast', { name: source.name }) });
  }

  const columns: GridColumn<DataSource>[] = [
    { id: 'name', header: t('cdp.sources.col.name'), value: (item) => item.name, mobile: 'title', sortable: true },
    { id: 'platform', header: t('cdp.sources.col.platform'), value: (item) => t(PLATFORM_KEYS[item.platform]), mobile: true },
    {
      id: 'key',
      header: t('cdp.sources.col.key'),
      value: (item) => item.prefix,
      render: (item) => (
        <span className="cdp-key">
          <code dir="ltr">{item.prefix}…</code> <span className="muted">{t(item.publicKey ? 'cdp.sources.public' : 'cdp.sources.secret')}</span>
        </span>
      ),
    },
    { id: 'today', header: t('cdp.sources.col.today'), value: (item) => item.today.kept, render: (item) => t('cdp.sources.todayValue', { kept: item.today.kept, received: item.today.received }), align: 'end', mobile: true },
    { id: 'counted', header: t('cdp.sources.col.counted'), value: (item) => item.today.counted, align: 'end' },
    { id: 'refused', header: t('cdp.sources.col.refused'), value: (item) => refusedTotal(item), align: 'end' },
    { id: 'last', header: t('cdp.sources.col.lastEvent'), value: (item) => item.lastEventAt ?? '', render: (item) => (item.lastEventAt ? formatDateTime(t, item.lastEventAt, props.timeZone) : t('cdp.sources.never')), sortable: true },
    {
      id: 'status',
      header: t('cdp.sources.col.status'),
      value: (item) => item.status,
      render: (item) => <StatusChip tone={item.status === 'active' ? 'success' : 'neutral'}>{t(item.status === 'active' ? 'cdp.sources.status.active' : 'cdp.sources.status.revoked')}</StatusChip>,
      mobile: 'subtitle',
    },
  ];
  const rowActions = (item: DataSource): MenuItem[] => [
    { id: 'live', label: t('cdp.sources.live'), icon: 'view', onSelect: () => setWatching(item) },
    ...(manage && item.status === 'active' ? [{ id: 'revoke', label: t('cdp.sources.revoke'), icon: 'delete' as const, danger: true, onSelect: () => setRevoking(item) }] : []),
  ];

  return (
    <Card
      title={t('cdp.sources.title')}
      icon="import-data"
      actions={
        manage ? (
          <Button icon="add" variant="primary" onClick={() => setAdding(true)}>
            {t('cdp.sources.add')}
          </Button>
        ) : undefined
      }
    >
      <p className="muted settings-note">{t('cdp.sources.intro')}</p>
      <p className="muted settings-note">{t('cdp.sources.safety')}</p>
      <dl className="assistant-connect">
        <dt>{t('cdp.sources.endpoint')}</dt>
        <dd>
          <code dir="ltr">{props.endpoint}</code>
        </dd>
      </dl>
      <p className="muted settings-note">{t('cdp.sources.limits', { events: limits.batchEvents, size: Math.round(limits.bodyBytes / 1024), perMinute: limits.keyPerMinute })}</p>
      <DataGrid
        label={t('cdp.sources.title')}
        columns={columns}
        rows={items}
        rowKey={(item) => item.id}
        rowLabel={(item) => item.name}
        rowActions={rowActions}
        empty={<EmptyState icon="import-data" title={t('cdp.sources.empty')} text={t('cdp.sources.emptyHint')} />}
      />
      {adding && (
        <AddSheet
          brands={props.brands}
          onClose={() => setAdding(false)}
          onMade={(key, item) => {
            setAdding(false);
            setItems((list) => [item, ...list]);
            setShown({ key, source: item });
          }}
        />
      )}
      {shown && <ShownOnce shown={shown} endpoint={props.endpoint} browser={props.browser} onClose={() => setShown(null)} />}
      {watching && <LiveSheet source={watching} timeZone={props.timeZone} onClose={() => setWatching(null)} />}
      <ConfirmDialog
        open={revoking !== null}
        title={t('cdp.sources.revokeTitle', { name: revoking?.name ?? '' })}
        description={t('cdp.sources.revokeText')}
        confirmLabel={t('cdp.sources.revoke')}
        busy={busy}
        onCancel={() => setRevoking(null)}
        onConfirm={() => revoking && void revoke(revoking)}
      />
    </Card>
  );
}

function AddSheet(props: { brands: { id: string; name: string }[]; onClose: () => void; onMade: (key: string, item: DataSource) => void }) {
  const { t } = useI18n();
  const [name, setName] = useState('');
  const [platform, setPlatform] = useState<CdpPlatform>('server');
  const [brandId, setBrandId] = useState('');
  const [origins, setOrigins] = useState('');
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event?: FormEvent) {
    event?.preventDefault();
    if (!name.trim()) {
      setErrors({ name: t('settings.error.required') });
      return;
    }
    const allowedOrigins = platform === 'server' ? [] : origins.split(/\s+/).map((line) => line.trim()).filter(Boolean);
    setBusy(true);
    const result = await api<{ key: string; item: DataSource }>('/v1/cdp/sources', {
      method: 'POST',
      body: { name: name.trim(), platform, ...(platform === 'server' && brandId ? { brandId } : {}), ...(allowedOrigins.length ? { allowedOrigins } : {}) },
    });
    setBusy(false);
    if (!result.ok) {
      const found = fieldErrors(result.problem);
      setErrors({ ...found, allowedOrigins: found.allowedOrigins ?? Object.entries(found).find(([key]) => key.startsWith('allowedOrigins.'))?.[1] });
      setProblem(result.problem.fields.length ? null : result.problem.message || t('settings.error.saveFailed'));
      return;
    }
    props.onMade(result.data.key, result.data.item);
  }

  return (
    <SideSheet
      open
      dirty={name !== '' || origins !== ''}
      onClose={props.onClose}
      title={t('cdp.sources.addTitle')}
      footer={(requestClose) => (
        <>
          <Button onClick={requestClose}>{t('settings.cancel')}</Button>
          <Button variant="primary" loading={busy} onClick={() => void submit()}>
            {t('cdp.sources.add')}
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
        <TextField label={t('cdp.sources.field.name')} help={t('cdp.sources.field.nameHelp')} value={name} required maxLength={80} error={errors.name} onChange={(event) => setName(event.target.value)} />
        <SelectField
          label={t('cdp.sources.field.platform')}
          value={platform}
          error={errors.platform}
          options={CDP_PLATFORMS.map((value) => ({ value, label: t(PLATFORM_KEYS[value]) }))}
          onChange={(event) => setPlatform(event.target.value as CdpPlatform)}
        />
        {platform === 'server' ? (
          <SelectField
            label={t('cdp.sources.field.brand')}
            help={t('cdp.sources.field.brandHelp')}
            value={brandId}
            error={errors.brandId}
            options={[{ value: '', label: t('cdp.sources.field.noBrand') }, ...props.brands.map((brand) => ({ value: brand.id, label: brand.name }))]}
            onChange={(event) => setBrandId(event.target.value)}
          />
        ) : (
          <TextAreaField label={t('cdp.sources.field.origins')} help={t('cdp.sources.field.originsHelp')} value={origins} rows={3} dir="ltr" error={errors.allowedOrigins} onChange={(event) => setOrigins(event.target.value)} />
        )}
      </form>
    </SideSheet>
  );
}

/** The key, once: copy it now; it is never shown again. */
function ShownOnce(props: { shown: { key: string; source: DataSource }; endpoint: string; browser: { sdkUrl: string; endpoint: string }; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.show({ tone: 'success', message: t('cdp.sources.copied') });
    } catch {
      toast.show({ tone: 'error', message: t('cdp.sources.copyFailed') });
    }
  };
  return (
    <Modal
      open
      title={t('cdp.sources.shownTitle', { name: props.shown.source.name })}
      description={t('cdp.sources.shownText')}
      onClose={props.onClose}
      footer={
        <Button variant="primary" onClick={props.onClose}>
          {t('cdp.sources.done')}
        </Button>
      }
    >
      <div className="assistant-token">
        <code dir="ltr" className="assistant-token-value">
          {props.shown.key}
        </code>
        <Button icon="copy" onClick={() => void copy(props.shown.key)}>
          {t('cdp.sources.copy')}
        </Button>
      </div>
      {props.shown.source.platform === 'javascript' && (
        <>
          <p className="muted settings-note">{t('cdp.sources.snippet')}</p>
          <pre className="cdp-snippet" dir="ltr">
            <code>{websiteSnippet(props.browser.sdkUrl, props.browser.endpoint, props.shown.key)}</code>
          </pre>
          <p className="muted settings-note">{t('cdp.sources.snippetHint')}</p>
        </>
      )}
      <dl className="assistant-connect">
        <dt>{t('cdp.sources.endpoint')}</dt>
        <dd>
          <code dir="ltr">{props.shown.source.platform === 'javascript' ? props.browser.endpoint : props.endpoint}</code>
        </dd>
        {props.shown.source.platform !== 'javascript' && (
          <>
            <dt>{t('cdp.sources.headerLabel')}</dt>
            <dd>
              <code dir="ltr">{HEADER_EXAMPLE}</code>
            </dd>
          </>
        )}
      </dl>
    </Modal>
  );
}

/** The last 50 kept events of a source (types, names, pages and property names only). */
function LiveSheet(props: { source: DataSource; timeZone: string; onClose: () => void }) {
  const { t } = useI18n();
  const [items, setItems] = useState<LiveEvent[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    const result = await api<{ items: LiveEvent[] }>(`/v1/cdp/sources/${props.source.id}/events`);
    setLoading(false);
    if (!result.ok) {
      setFailed(true);
      return;
    }
    setFailed(false);
    setItems(result.data.items);
  }, [props.source.id]);
  useEffect(() => {
    void load();
  }, [load]);
  const reasons = Object.entries(props.source.today.refused);

  return (
    <SideSheet
      open
      onClose={props.onClose}
      title={t('cdp.sources.liveTitle', { name: props.source.name })}
      footer={() => (
        <Button icon="refresh" loading={loading} onClick={() => void load()}>
          {t('cdp.sources.liveRefresh')}
        </Button>
      )}
    >
      <p className="muted settings-note">{t('cdp.sources.liveIntro')}</p>
      {reasons.length > 0 && (
        <dl className="assistant-connect">
          <dt>{t('cdp.sources.refusedReasons')}</dt>
          <dd>{reasons.map(([reason, count]) => `${REASON_KEYS[reason] ? t(REASON_KEYS[reason]) : reason}: ${count}`).join(' · ')}</dd>
          <dt>{t('cdp.sources.duplicates')}</dt>
          <dd>{props.source.today.duplicates}</dd>
        </dl>
      )}
      {failed && <p role="alert">{t('cdp.sources.loadFailed')}</p>}
      {items !== null && items.length === 0 && <p className="muted">{t('cdp.sources.liveEmpty')}</p>}
      {items !== null && items.length > 0 && (
        <ul className="cdp-live">
          {items.map((item) => (
            <li key={item.id}>
              <strong dir="ltr">{item.name ?? item.page ?? item.type}</strong>
              <span className="muted"> · {item.type}</span>
              {item.page && item.name && <span className="muted" dir="ltr"> · {item.page}</span>}
              <span className="muted"> · {t(item.known ? 'cdp.sources.known' : 'cdp.sources.anonymous')}</span>
              <span className="muted"> · {formatDateTime(t, item.receivedAt, props.timeZone)}</span>
              {item.propertyKeys.length > 0 && (
                <div className="muted" dir="ltr">
                  {item.propertyKeys.join(', ')}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </SideSheet>
  );
}
