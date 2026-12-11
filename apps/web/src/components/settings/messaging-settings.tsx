'use client';

import {
  Button,
  Card,
  CheckboxField,
  ConfirmDialog,
  DataGrid,
  FactList,
  type FactItem,
  type GridColumn,
  IconButton,
  Modal,
  SegmentedControl,
  SelectField,
  SideSheet,
  StatusChip,
  TextAreaField,
  TextField,
  type Tone,
  useToast,
} from '@whinora/whin-ui';
import { type FormEvent, useEffect, useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { api, fieldErrors } from '@/lib/api-client';
import { DltTemplatesCard, RateCardCard, SmsSenderCard } from './sms-registration';
import { WhatsAppNumbersCard, WhatsAppRepliesCard } from './whatsapp-numbers';

export type MessagingChannel = 'whatsapp' | 'sms';
export type MessagingProvider = 'mock' | 'meta_cloud' | 'twilio' | 'gupshup' | 'msg91';
export type ProviderRole = 'primary' | 'failover';
export type MessagingRate = { country: string; category: string; price: string; currency: string };
export type MessagingProviderView = {
  id: string;
  role: ProviderRole;
  provider: MessagingProvider;
  mode: 'mock' | 'live';
  settings: Partial<{ phoneNumberId: string; wabaId: string; apiVersion: string; accountSid: string; messagingServiceSid: string; appName: string; appId: string; sourceNumber: string; integratedNumber: string; simulateFailure: boolean }>;
  secretLast4: string | null;
  webhookUrl: string;
  status: 'not_connected' | 'connected' | 'failed';
  statusReason: string | null;
  lastTestedAt: string | null;
  rates: MessagingRate[];
  updatedAt: string;
};
export type MessagingSender = Partial<{ senderId: string; dltEntityId: string; dltHeaderId: string; displayNumber: string }>;
export type MessagingSetup = { sender: MessagingSender; primary: MessagingProviderView | null; failover: MessagingProviderView | null };
export type MessagingBrand = { brand: { id: string; name: string }; country: string; whatsapp: MessagingSetup; sms: MessagingSetup };

type MetaTemplateOption = { id: string; templateName: string; metaName: string; language: string; status: string; category: string; metaCategory: string | null; hasOptOutButton: boolean };
type GuardReason = { code: string; outcome: string; message?: string };
type SendResult = {
  messageId: string;
  status: 'blocked' | 'sent' | 'failed';
  compliance: { decision: 'allow' | 'warn' | 'block'; reasons: GuardReason[] };
  failover: boolean;
  failure: string | null;
  cost: { amount: string; currency: string } | null;
  attempts: { provider: string; role: ProviderRole; result: string }[];
};
type MessageRow = {
  id: string;
  category: string;
  to: string | null;
  status: 'blocked' | 'queued' | 'sent' | 'delivered' | 'read' | 'failed';
  decision: 'allow' | 'warn' | 'block';
  reasons: { code: string; outcome: string }[];
  provider: string | null;
  failover: boolean;
  /** M20-12: the channel of the message this one stands in for. */
  fallbackFrom?: string | null;
  failure: string | null;
  cost: { amount: string; currency: string } | null;
  createdAt: string;
};

// M20-02 / M20-03: Gupshup and MSG91 for India.
const PROVIDERS: Record<MessagingChannel, MessagingProvider[]> = { whatsapp: ['mock', 'meta_cloud', 'gupshup', 'msg91'], sms: ['mock', 'twilio', 'msg91', 'gupshup'] };
const FIELDS: Record<MessagingProvider, { settings: ('phoneNumberId' | 'wabaId' | 'apiVersion' | 'accountSid' | 'messagingServiceSid' | 'appName' | 'appId' | 'sourceNumber' | 'integratedNumber')[]; secrets: string[] }> = {
  mock: { settings: [], secrets: [] },
  meta_cloud: { settings: ['phoneNumberId', 'wabaId', 'apiVersion'], secrets: ['accessToken', 'appSecret', 'verifyToken'] },
  twilio: { settings: ['accountSid', 'messagingServiceSid'], secrets: ['authToken'] },
  gupshup: { settings: ['appName', 'appId', 'sourceNumber'], secrets: ['apiKey'] },
  msg91: { settings: ['integratedNumber'], secrets: ['authKey'] },
};
const CATEGORIES: Record<MessagingChannel, string[]> = {
  whatsapp: ['marketing', 'utility', 'authentication', 'service'],
  sms: ['promotional', 'transactional', 'service-explicit', 'service-implicit'],
};
const STATUS_TONES: Record<MessagingProviderView['status'], Tone> = { connected: 'success', not_connected: 'neutral', failed: 'error' };
const DECISION_TONES: Record<SendResult['compliance']['decision'], Tone> = { allow: 'success', warn: 'warning', block: 'error' };
const MESSAGE_TONES: Record<MessageRow['status'], Tone> = { blocked: 'error', queued: 'neutral', sent: 'info', delivered: 'success', read: 'success', failed: 'error' };
const SIMULATIONS = ['delivered', 'read', 'failed'] as const;
const camel = (text: string) => text.replace(/[_-](\w)/g, (_match, letter: string) => letter.toUpperCase());

type Props = {
  brands: MessagingBrand[];
  channel: MessagingChannel;
  canManage: boolean;
  canSend: boolean;
  devTools: boolean;
  timeZone: string;
};
type Translate = ReturnType<typeof useI18n>['t'];

function textOr(t: Translate, key: string, fallback: MessageKey): string {
  const text = t(key as MessageKey);
  return text === key ? t(fallback) : text;
}

/**
 * Settings › Channels › WhatsApp / SMS (M07-09): per brand, the sender (India DLT ids, the UAE AD-
 * sender, the WhatsApp number), a primary and a failover provider (mock, Meta Cloud API, Twilio-style),
 * their decimal rates by country and category, a test message through the Compliance guard (M07-08)
 * and the recent messages, with simulated provider events on this computer.
 */
export function MessagingSettings(props: Props) {
  const { t } = useI18n();
  const [brands, setBrands] = useState(props.brands);
  const [brandId, setBrandId] = useState(props.brands[0]?.brand.id ?? '');
  const brand = brands.find((item) => item.brand.id === brandId);
  const replace = (next: MessagingBrand) => setBrands((list) => list.map((item) => (item.brand.id === next.brand.id ? next : item)));
  // M07-01: connecting a number can add the brand's WhatsApp provider; read the setup again.
  const reload = async () => {
    const answer = await api<{ items: MessagingBrand[] }>('/v1/messaging/channels');
    if (answer.ok) setBrands(answer.data.items);
  };
  if (!brand) return <p className="muted settings-note">{t('channels.noBrands')}</p>;
  const setup = brand[props.channel];
  return (
    <div className="settings-stack channels-settings">
      <p className="muted settings-note">{props.canManage ? t(`messaging.intro.${props.channel}`) : t('messaging.readOnly')}</p>
      {brands.length > 1 && (
        <SegmentedControl label={t('messaging.brand')} value={brandId} onChange={setBrandId} options={brands.map((item) => ({ value: item.brand.id, label: item.brand.name }))} />
      )}
      {props.channel === 'whatsapp' && (
        <WhatsAppNumbersCard key={`numbers-${brandId}`} brandId={brandId} brandName={brand.brand.name} canManage={props.canManage} devTools={props.devTools} timeZone={props.timeZone} onConnected={() => void reload()} />
      )}
      {props.channel === 'sms' ? (
        <SmsSenderCard key={`sms-sender-${brandId}`} brand={brand} canManage={props.canManage} timeZone={props.timeZone} onChange={replace} />
      ) : (
        <SenderCard key={`sender-${brandId}`} {...props} brand={brand} onChange={replace} />
      )}
      {props.channel === 'sms' && brand.country === 'IN' && <DltTemplatesCard key={`dlt-${brandId}`} brandId={brandId} brandName={brand.brand.name} canManage={props.canManage} />}
      <ProvidersCard key={`providers-${brandId}`} {...props} brand={brand} onChange={replace} />
      {setup.primary && <RatesCard key={`rates-${brandId}`} {...props} brand={brand} onChange={replace} />}
      {props.channel === 'whatsapp' && <RateCardCard canManage={props.canManage} timeZone={props.timeZone} />}
      {props.canSend && setup.primary && <TrySendCard key={`try-${brandId}`} {...props} brand={brand} />}
      <MessagesCard key={`messages-${brandId}-${props.channel}`} {...props} brand={brand} />
      {props.channel === 'whatsapp' && <WhatsAppRepliesCard key={`replies-${brandId}`} brandId={brandId} timeZone={props.timeZone} />}
    </div>
  );
}

type CardProps = Props & { brand: MessagingBrand; onChange: (brand: MessagingBrand) => void };

// ---------------------------------------------------------------- the sender

function SenderCard(props: CardProps) {
  const { t } = useI18n();
  const toast = useToast();
  const sender = props.brand[props.channel].sender;
  const [editing, setEditing] = useState(false);
  const keys: (keyof MessagingSender)[] = props.channel === 'sms' ? ['senderId', 'dltEntityId', 'dltHeaderId'] : ['displayNumber'];
  const facts: FactItem[] = keys.map((key) => ({ id: key, label: t(`messaging.sender.${key}`), value: sender[key] ?? t('messaging.notSet'), ltr: Boolean(sender[key]) }));
  return (
    <Card
      title={t('messaging.sender.title')}
      icon={props.channel === 'sms' ? 'phone' : 'comment'}
      actions={
        props.canManage ? (
          <Button icon="edit" onClick={() => setEditing(true)}>
            {t('messaging.sender.edit')}
          </Button>
        ) : undefined
      }
    >
      <FactList facts={facts} />
      {props.channel === 'sms' && <p className="muted settings-note">{t('messaging.sender.dltHelp')}</p>}
      {editing && (
        <SenderSheet
          {...props}
          keys={keys}
          onClose={() => setEditing(false)}
          onSaved={(next) => {
            props.onChange(next);
            setEditing(false);
            toast.show({ tone: 'success', message: t('messaging.sender.saved') });
          }}
        />
      )}
    </Card>
  );
}

function SenderSheet(props: CardProps & { keys: (keyof MessagingSender)[]; onClose: () => void; onSaved: (brand: MessagingBrand) => void }) {
  const { t } = useI18n();
  const [values, setValues] = useState<Record<string, string>>(() => ({ ...props.brand[props.channel].sender }) as Record<string, string>);
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event?: FormEvent) {
    event?.preventDefault();
    setBusy(true);
    const body = Object.fromEntries(props.keys.map((key) => [key, (values[key] ?? '').trim()]).filter(([, value]) => value !== ''));
    const answer = await api<MessagingBrand>(`/v1/messaging/channels/${props.brand.brand.id}/${props.channel}/sender`, { method: 'PUT', body });
    setBusy(false);
    if (!answer.ok) {
      setErrors(fieldErrors(answer.problem));
      setProblem(answer.problem.fields.length ? null : answer.problem.message || t('messaging.error'));
      return;
    }
    props.onSaved(answer.data);
  }

  return (
    <SideSheet
      open
      dirty
      onClose={props.onClose}
      title={t('messaging.sender.sheet', { brand: props.brand.brand.name })}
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
        {props.keys.map((key) => (
          <TextField
            key={key}
            label={t(`messaging.sender.${key}`)}
            help={key === 'senderId' ? t('messaging.sender.senderIdHelp') : undefined}
            dir="ltr"
            maxLength={40}
            value={values[key] ?? ''}
            error={errors[key]}
            onChange={(event) => setValues({ ...values, [key]: event.target.value })}
          />
        ))}
      </form>
    </SideSheet>
  );
}

// ---------------------------------------------------------------- the providers

function useCopy() {
  const { t } = useI18n();
  const toast = useToast();
  return async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.show({ tone: 'success', message: t('messaging.copied') });
    } catch {
      toast.show({ tone: 'error', message: t('messaging.copyFailed') });
    }
  };
}

function ProvidersCard(props: CardProps) {
  const { t } = useI18n();
  const setup = props.brand[props.channel];
  return (
    <Card title={t('messaging.providers.title')} icon="security">
      <p className="muted settings-note">{t('messaging.failoverHelp')}</p>
      <div className="messaging-providers">
        <ProviderBlock {...props} role="primary" config={setup.primary} />
        {(setup.primary || setup.failover) && <ProviderBlock {...props} role="failover" config={setup.failover} />}
      </div>
    </Card>
  );
}

function ProviderBlock(props: CardProps & { role: ProviderRole; config: MessagingProviderView | null }) {
  const { t } = useI18n();
  const toast = useToast();
  const copy = useCopy();
  const { config, role } = props;
  const [editing, setEditing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [busy, setBusy] = useState<null | 'test' | 'remove'>(null);
  const [result, setResult] = useState<string | null>(null);
  const base = `/v1/messaging/channels/${props.brand.brand.id}/${props.channel}/providers/${role}`;
  const reasonText = (reason: string) => textOr(t, `messaging.reason.${camel(reason)}`, 'messaging.reason.unknown');

  async function test() {
    setBusy('test');
    const answer = await api<{ ok: boolean; reason: string; channel: MessagingBrand }>(`${base}/test`, { method: 'POST' });
    setBusy(null);
    if (!answer.ok) return toast.show({ tone: 'error', message: answer.problem.message || t('messaging.error') });
    props.onChange(answer.data.channel);
    setResult(reasonText(answer.data.reason));
  }

  async function remove() {
    setBusy('remove');
    const answer = await api<MessagingBrand>(base, { method: 'DELETE' });
    setBusy(null);
    setRemoving(false);
    if (!answer.ok) return toast.show({ tone: 'error', message: answer.problem.message || t('messaging.error') });
    props.onChange(answer.data);
    toast.show({ tone: 'success', message: t('messaging.removed') });
  }

  const facts: FactItem[] = config
    ? [
        { id: 'provider', label: t('messaging.field.provider'), value: t(`messaging.provider.${camel(config.provider)}` as MessageKey) },
        { id: 'mode', label: t('messaging.field.mode'), value: t(config.mode === 'mock' ? 'messaging.mode.mock' : 'messaging.mode.live') },
        ...FIELDS[config.provider].settings
          .filter((key) => config.settings[key])
          .map((key) => ({ id: key, label: t(`messaging.field.${key}`), value: String(config.settings[key]), ltr: true })),
        ...(FIELDS[config.provider].secrets.length
          ? [{ id: 'key', label: t('messaging.field.key'), value: config.secretLast4 ? `•••• ${config.secretLast4}` : t('messaging.notSet'), ltr: Boolean(config.secretLast4) }]
          : []),
        { id: 'tested', label: t('messaging.field.lastTest'), value: config.lastTestedAt ? formatDateTime(t, config.lastTestedAt, props.timeZone) : t('messaging.never') },
        {
          id: 'webhook',
          label: t('messaging.field.webhook'),
          value: (
            <span className="integration-webhook">
              <span className="ltr channels-break">{config.webhookUrl}</span>
              <IconButton icon="copy" tone="plain" label={t('messaging.copyAddress')} onClick={() => void copy(config.webhookUrl)} />
            </span>
          ),
        },
      ]
    : [];

  return (
    <section className="messaging-provider" aria-label={t(`messaging.role.${role}`)}>
      <div className="channels-domain-head">
        <h3 className="messaging-provider-title">{t(`messaging.role.${role}`)}</h3>
        {config && <StatusChip tone={STATUS_TONES[config.status]}>{t(`messaging.status.${camel(config.status)}` as MessageKey)}</StatusChip>}
      </div>
      {!config && <p className="muted settings-note">{t('messaging.provider.notSet')}</p>}
      {config?.status === 'failed' && config.statusReason && (
        <p className="settings-problem" role="alert">
          {reasonText(config.statusReason)}
        </p>
      )}
      {config && <FactList facts={facts} />}
      {result && (
        <p className="integration-result" role="status">
          {result}
        </p>
      )}
      {props.canManage && (
        <div className="settings-actions">
          {config && role === 'failover' && (
            <Button icon="delete" disabled={busy !== null} onClick={() => setRemoving(true)}>
              {t('messaging.remove')}
            </Button>
          )}
          <Button icon="edit" disabled={busy !== null} onClick={() => setEditing(true)}>
            {config ? t('messaging.edit') : t('messaging.setUp')}
          </Button>
          {config && (
            <Button variant="primary" icon="check" loading={busy === 'test'} disabled={busy !== null} onClick={() => void test()}>
              {t('messaging.test')}
            </Button>
          )}
        </div>
      )}
      {editing && (
        <ProviderSheet
          {...props}
          onClose={() => setEditing(false)}
          onSaved={(next) => {
            props.onChange(next);
            setEditing(false);
            setResult(null);
            toast.show({ tone: 'success', message: t('messaging.saved') });
          }}
        />
      )}
      <ConfirmDialog
        open={removing}
        title={t('messaging.removeTitle')}
        description={t('messaging.removeText')}
        confirmLabel={t('messaging.remove')}
        busy={busy === 'remove'}
        onCancel={() => setRemoving(false)}
        onConfirm={() => void remove()}
      />
    </section>
  );
}

/** Provider, mode, its settings and keys (write-only: only the last 4 characters come back). */
function ProviderSheet(props: CardProps & { role: ProviderRole; config: MessagingProviderView | null; onClose: () => void; onSaved: (brand: MessagingBrand) => void }) {
  const { t } = useI18n();
  const current = props.config;
  const [provider, setProvider] = useState<MessagingProvider>(current?.provider ?? 'mock');
  const [mode, setMode] = useState<'mock' | 'live'>(current?.mode ?? 'mock');
  const [settings, setSettings] = useState<Record<string, string>>(() =>
    Object.fromEntries(Object.entries(current?.settings ?? {}).filter(([key]) => key !== 'simulateFailure').map(([key, value]) => [key, String(value)])),
  );
  const [simulateFailure, setSimulateFailure] = useState(Boolean(current?.settings.simulateFailure));
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const fields = FIELDS[provider];
  const effectiveMode = provider === 'mock' ? 'mock' : mode;
  const keysMove = Boolean(current?.secretLast4) && (provider !== current?.provider || effectiveMode !== current?.mode);

  async function submit(event?: FormEvent) {
    event?.preventDefault();
    setBusy(true);
    const chosen: Record<string, unknown> = Object.fromEntries(fields.settings.map((key) => [key, (settings[key] ?? '').trim()]).filter(([, value]) => value !== ''));
    if (provider === 'mock') chosen.simulateFailure = simulateFailure;
    const typed = Object.fromEntries(Object.entries(secrets).filter(([key, value]) => fields.secrets.includes(key) && value.trim() !== ''));
    const body: Record<string, unknown> = { provider, mode: effectiveMode, settings: chosen };
    if (Object.keys(typed).length) body.secrets = typed;
    const answer = await api<MessagingBrand>(`/v1/messaging/channels/${props.brand.brand.id}/${props.channel}/providers/${props.role}`, { method: 'PUT', body });
    setBusy(false);
    if (!answer.ok) {
      setErrors(fieldErrors(answer.problem));
      setProblem(answer.problem.fields.length ? null : answer.problem.message || t('messaging.error'));
      return;
    }
    props.onSaved(answer.data);
  }

  return (
    <SideSheet
      open
      dirty
      onClose={props.onClose}
      title={t('messaging.sheet.title', { role: t(`messaging.role.${props.role}`), brand: props.brand.brand.name })}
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
        <SelectField
          label={t('messaging.field.provider')}
          value={provider}
          error={errors.provider}
          options={PROVIDERS[props.channel].map((kind) => ({ value: kind, label: t(`messaging.provider.${camel(kind)}` as MessageKey) }))}
          onChange={(event) => setProvider(event.target.value as MessagingProvider)}
        />
        {provider !== 'mock' && (
          <SegmentedControl
            label={t('messaging.field.mode')}
            value={mode}
            onChange={setMode}
            options={[
              { value: 'mock', label: t('messaging.mode.mock') },
              { value: 'live', label: t('messaging.mode.live') },
            ]}
          />
        )}
        <p className="muted settings-note">{t(effectiveMode === 'mock' ? 'messaging.mode.mockHelp' : 'messaging.mode.liveHelp')}</p>
        {provider === 'mock' && <CheckboxField label={t('messaging.field.simulateFailure')} checked={simulateFailure} onChange={(event) => setSimulateFailure(event.target.checked)} />}
        {fields.settings.map((key) => (
          <TextField
            key={key}
            label={t(`messaging.field.${key}`)}
            dir="ltr"
            value={settings[key] ?? ''}
            error={errors[`settings.${key}`]}
            onChange={(event) => setSettings({ ...settings, [key]: event.target.value })}
          />
        ))}
        {fields.secrets.map((key) => (
          <TextField
            key={key}
            label={t(`messaging.field.${key}` as MessageKey)}
            help={keysMove ? t('messaging.secretAgain') : current?.secretLast4 && provider === current.provider ? t('messaging.secretKeep', { last4: current.secretLast4 }) : t('messaging.secretHelp')}
            type="password"
            autoComplete="off"
            dir="ltr"
            maxLength={500}
            value={secrets[key] ?? ''}
            error={errors[`secrets.${key}`]}
            onChange={(event) => setSecrets({ ...secrets, [key]: event.target.value })}
          />
        ))}
      </form>
    </SideSheet>
  );
}

// ---------------------------------------------------------------- rates

function RatesCard(props: CardProps) {
  const { t } = useI18n();
  const toast = useToast();
  const setup = props.brand[props.channel];
  const configs = [setup.primary, setup.failover].filter((item): item is MessagingProviderView => item !== null);
  const [editing, setEditing] = useState<MessagingProviderView | null>(null);
  type Row = MessagingRate & { key: string; role: ProviderRole; provider: MessagingProvider };
  const rows: Row[] = configs.flatMap((config) => config.rates.map((rate) => ({ ...rate, key: `${config.role}:${rate.country}:${rate.category}`, role: config.role, provider: config.provider })));
  const columns: GridColumn<Row>[] = [
    { id: 'provider', header: t('messaging.rates.provider'), mobile: 'subtitle', value: (row) => t(`messaging.role.${row.role}`) },
    { id: 'country', header: t('messaging.rates.country'), mobile: true, value: (row) => row.country, render: (row) => <span className="ltr">{row.country}</span> },
    { id: 'category', header: t('messaging.rates.category'), mobile: 'title', value: (row) => textOr(t, `messaging.category.${row.category}`, 'messaging.notSet') },
    { id: 'price', header: t('messaging.rates.price'), mobile: true, value: (row) => `${row.price} ${row.currency}`, render: (row) => <span className="ltr">{`${row.price} ${row.currency}`}</span> },
  ];
  return (
    <Card
      title={t('messaging.rates.title')}
      icon="percent"
      actions={
        props.canManage ? (
          <div className="messaging-card-actions">
            {configs.map((config) => (
              <Button key={config.role} icon="edit" onClick={() => setEditing(config)}>
                {configs.length > 1 ? t('messaging.rates.sheet', { role: t(`messaging.role.${config.role}`) }) : t('messaging.rates.edit')}
              </Button>
            ))}
          </div>
        ) : undefined
      }
    >
      <p className="muted settings-note">{t('messaging.rates.intro')}</p>
      {rows.length === 0 ? <p className="muted settings-note">{t('messaging.rates.none')}</p> : <DataGrid label={t('messaging.rates.table')} columns={columns} rows={rows} rowKey={(row) => row.key} />}
      {editing && (
        <RatesSheet
          {...props}
          config={editing}
          onClose={() => setEditing(null)}
          onSaved={(next) => {
            props.onChange(next);
            setEditing(null);
            toast.show({ tone: 'success', message: t('messaging.rates.saved') });
          }}
        />
      )}
    </Card>
  );
}

function RatesSheet(props: CardProps & { config: MessagingProviderView; onClose: () => void; onSaved: (brand: MessagingBrand) => void }) {
  const { t } = useI18n();
  const categories = CATEGORIES[props.channel];
  const [rows, setRows] = useState<MessagingRate[]>(() => props.config.rates.map((rate) => ({ ...rate })));
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const change = (index: number, patch: Partial<MessagingRate>) => setRows((list) => list.map((row, at) => (at === index ? { ...row, ...patch } : row)));

  async function submit(event?: FormEvent) {
    event?.preventDefault();
    setBusy(true);
    const body = { rates: rows.map((row) => ({ country: row.country.trim(), category: row.category, price: row.price.trim(), currency: row.currency.trim() })) };
    const answer = await api<MessagingBrand>(`/v1/messaging/channels/${props.brand.brand.id}/${props.channel}/providers/${props.config.role}/rates`, { method: 'PUT', body });
    setBusy(false);
    if (!answer.ok) {
      setErrors(fieldErrors(answer.problem));
      setProblem(answer.problem.message || t('messaging.error'));
      return;
    }
    props.onSaved(answer.data);
  }

  const last = rows[rows.length - 1];
  const blank: MessagingRate = { country: last?.country ?? '', category: categories[0]!, price: '', currency: last?.currency ?? '' };
  const addRow = () => setRows(rows.concat(blank));
  return (
    <SideSheet
      open
      dirty
      onClose={props.onClose}
      title={t('messaging.rates.sheet', { role: t(`messaging.role.${props.config.role}`) })}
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
        <p className="muted settings-note">{t('messaging.rates.priceHelp')}</p>
        {rows.map((row, index) => (
          <fieldset key={index} className="messaging-rate-row">
            <TextField
              label={t('messaging.rates.country')}
              dir="ltr"
              maxLength={2}
              value={row.country}
              error={errors[`rates[${index}].country`]}
              onChange={(event) => change(index, { country: event.target.value.toUpperCase() })}
            />
            <SelectField
              label={t('messaging.rates.category')}
              value={row.category}
              error={errors[`rates[${index}].category`]}
              options={categories.map((value) => ({ value, label: t(`messaging.category.${value}` as MessageKey) }))}
              onChange={(event) => change(index, { category: event.target.value })}
            />
            <TextField
              label={t('messaging.rates.price')}
              dir="ltr"
              inputMode="decimal"
              value={row.price}
              error={errors[`rates[${index}].price`]}
              onChange={(event) => change(index, { price: event.target.value })}
            />
            <TextField
              label={t('messaging.rates.currency')}
              dir="ltr"
              maxLength={3}
              value={row.currency}
              error={errors[`rates[${index}].currency`]}
              onChange={(event) => change(index, { currency: event.target.value.toUpperCase() })}
            />
            <IconButton icon="delete" tone="plain" label={t('messaging.rates.removeRow')} onClick={() => setRows((list) => list.filter((_row, at) => at !== index))} />
          </fieldset>
        ))}
        <div className="settings-actions">
          <Button
            icon="add"
            onClick={addRow}
          >
            {t('messaging.rates.add')}
          </Button>
        </div>
      </form>
    </SideSheet>
  );
}

// ---------------------------------------------------------------- a test message

function TrySendCard(props: Props & { brand: MessagingBrand }) {
  const { t } = useI18n();
  const toast = useToast();
  const whatsapp = props.channel === 'whatsapp';
  const [phone, setPhone] = useState('');
  const [category, setCategory] = useState(whatsapp ? 'utility' : 'transactional');
  const [text, setText] = useState('');
  const [dltTemplateId, setDltTemplateId] = useState('');
  // M07-02: the brand's templates at Meta (their status there decides; nothing is typed by hand).
  const [templates, setTemplates] = useState<MetaTemplateOption[]>([]);
  const [templateId, setTemplateId] = useState('');
  useEffect(() => {
    if (!whatsapp) return;
    void api<{ items: MetaTemplateOption[] }>(`/v1/messaging/whatsapp/templates?brandId=${props.brand.brand.id}`).then((answer) => setTemplates(answer.ok ? answer.data.items : []));
  }, [whatsapp, props.brand.brand.id]);
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<SendResult | null>(null);

  async function send(event?: FormEvent) {
    event?.preventDefault();
    setBusy(true);
    const body: Record<string, unknown> = { phone: phone.trim(), category };
    if (text.trim()) body.text = text.trim();
    if (!whatsapp && dltTemplateId.trim()) body.dltTemplateId = dltTemplateId.trim();
    const picked = templates.find((item) => item.id === templateId);
    if (whatsapp && picked) body.template = { name: picked.metaName, language: picked.language, status: picked.status, whatsappCategory: picked.metaCategory ?? picked.category, hasOptOutButton: picked.hasOptOutButton };
    const answer = await api<SendResult>(`/v1/messaging/channels/${props.brand.brand.id}/${props.channel}/test-send`, { method: 'POST', body });
    setBusy(false);
    if (!answer.ok) {
      setErrors(fieldErrors(answer.problem));
      setResult(null);
      if (!answer.problem.fields.length) toast.show({ tone: 'error', message: answer.problem.message || t('messaging.error') });
      return;
    }
    setErrors({});
    setResult(answer.data);
  }

  const provider = (id: string | undefined) => (id ? textOr(t, `messaging.provider.${camel(id)}`, 'messaging.notSet') : '');
  const sentBy = result?.attempts.find((attempt) => attempt.result === 'sent');
  const outcome = !result
    ? null
    : result.status === 'blocked'
      ? t('messaging.try.blocked')
      : result.status === 'sent'
        ? t(result.failover ? 'messaging.try.sentFailover' : 'messaging.try.sent', { provider: provider(sentBy?.provider) })
        : t('messaging.try.failed', { reason: textOr(t, `messaging.failure.${camel(result.failure ?? 'unknown')}`, 'messaging.failure.unknown') });

  return (
    <Card title={t('messaging.try.title')} icon="submit">
      <p className="muted settings-note">{t('messaging.try.intro')}</p>
      <form className="settings-sheet-form" noValidate onSubmit={(event) => void send(event)}>
        <TextField label={t('messaging.try.phone')} help={t('messaging.try.phoneHelp')} dir="ltr" inputMode="tel" value={phone} error={errors.phone ?? errors.contactId} onChange={(event) => setPhone(event.target.value)} />
        <SelectField
          label={t('messaging.try.category')}
          value={category}
          error={errors.category}
          options={CATEGORIES[props.channel].map((value) => ({ value, label: t(`messaging.category.${value}` as MessageKey) }))}
          onChange={(event) => setCategory(event.target.value)}
        />
        {whatsapp && (
          <>
            <SelectField
              label={t('messaging.try.templateName')}
              help={t('whatsapp.try.templateHelp')}
              value={templateId}
              error={errors['template.name']}
              options={[
                { value: '', label: t('whatsapp.try.noTemplate') },
                ...templates.map((item) => ({ value: item.id, label: `${item.templateName} · ${item.metaName} · ${item.language.toUpperCase()} · ${t(`whatsapp.meta.status.${item.status}` as MessageKey)}` })),
              ]}
              onChange={(event) => setTemplateId(event.target.value)}
            />
          </>
        )}
        {!whatsapp && (
          <TextField label={t('messaging.try.dltTemplateId')} dir="ltr" inputMode="numeric" value={dltTemplateId} error={errors.dltTemplateId} onChange={(event) => setDltTemplateId(event.target.value)} />
        )}
        <TextAreaField label={t('messaging.try.text')} value={text} error={errors.text} onChange={(event) => setText(event.target.value)} />
        <div className="settings-actions">
          <Button type="submit" variant="primary" icon="submit" loading={busy}>
            {t('messaging.try.send')}
          </Button>
        </div>
      </form>
      {result && (
        <div className="messaging-result" role="status">
          <div className="channels-domain-head">
            <span>{outcome}</span>
            <StatusChip tone={DECISION_TONES[result.compliance.decision]}>{t(`messaging.decision.${result.compliance.decision}`)}</StatusChip>
          </div>
          {result.compliance.reasons.length > 0 && (
            <ul className="channels-reasons">
              {result.compliance.reasons.map((reason) => (
                <li key={`${reason.code}:${reason.outcome}`}>{reason.message ?? reason.code}</li>
              ))}
            </ul>
          )}
          {result.status === 'sent' && (
            <p className="muted settings-note">{result.cost ? t('messaging.try.cost', { amount: `${result.cost.amount} ${result.cost.currency}` }) : t('messaging.try.noCost')}</p>
          )}
        </div>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------- recent messages

function MessagesCard(props: Props & { brand: MessagingBrand }) {
  const { t } = useI18n();
  const [messages, setMessages] = useState<MessageRow[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [simulating, setSimulating] = useState<{ messageId: string | null } | null>(null);
  const primary = props.brand[props.channel].primary;
  const canSimulate = props.canManage && props.devTools && primary?.mode === 'mock';

  async function load() {
    setLoading(true);
    const answer = await api<{ items: MessageRow[] }>(`/v1/messaging/channels/${props.brand.brand.id}/${props.channel}/messages`);
    setLoading(false);
    if (answer.ok) setMessages(answer.data.items);
  }
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.brand.brand.id, props.channel]);

  const simulateColumn: GridColumn<MessageRow> = {
    id: 'simulate',
    header: t('messaging.messages.simulate'),
    value: () => '',
    render: (row) =>
      row.status !== 'blocked' && row.status !== 'failed' ? (
        <IconButton icon="submit" tone="plain" label={t('messaging.messages.simulate')} onClick={() => setSimulating({ messageId: row.id })} />
      ) : null,
  };
  const columns: GridColumn<MessageRow>[] = [
    { id: 'to', header: t('messaging.messages.to'), mobile: 'title', value: (row) => row.to ?? t('messaging.notSet'), render: (row) => <span className="ltr">{row.to ?? t('messaging.notSet')}</span> },
    {
      id: 'status',
      header: t('messaging.messages.status'),
      mobile: true,
      value: (row) => t(`messaging.messageStatus.${row.status}`),
      render: (row) => <StatusChip tone={MESSAGE_TONES[row.status]}>{t(`messaging.messageStatus.${row.status}`)}</StatusChip>,
    },
    { id: 'guard', header: t('messaging.messages.guard'), mobile: true, value: (row) => t(`messaging.decision.${row.decision}`) },
    {
      id: 'provider',
      header: t('messaging.messages.provider'),
      mobile: 'subtitle',
      value: (row) => {
        if (!row.provider) return t('messaging.notSet');
        const name = textOr(t, `messaging.provider.${camel(row.provider)}`, 'messaging.notSet');
        const shown = row.failover ? t('messaging.messages.backup', { provider: name }) : name;
        return row.fallbackFrom ? t('sending.fallback.standsIn', { provider: shown, channel: textOr(t, `sending.fallback.channel.${row.fallbackFrom}`, 'messaging.notSet') }) : shown;
      },
    },
    { id: 'cost', header: t('messaging.messages.cost'), mobile: true, value: (row) => (row.cost ? `${row.cost.amount} ${row.cost.currency}` : '—'), render: (row) => <span className="ltr">{row.cost ? `${row.cost.amount} ${row.cost.currency}` : '—'}</span> },
    { id: 'when', header: t('messaging.messages.when'), mobile: true, value: (row) => formatDateTime(t, row.createdAt, props.timeZone) },
  ];
  if (canSimulate) columns.push(simulateColumn);

  return (
    <Card
      title={t('messaging.messages.title')}
      icon="recent"
      actions={
        <div className="messaging-card-actions">
          {canSimulate && (
            <Button icon="comment" onClick={() => setSimulating({ messageId: null })}>
              {t('messaging.simulate.inbound')}
            </Button>
          )}
          <Button icon="refresh" loading={loading} onClick={() => void load()}>
            {t('messaging.messages.load')}
          </Button>
        </div>
      }
    >
      {messages === null ? null : messages.length === 0 ? (
        <p className="muted settings-note">{t('messaging.messages.none')}</p>
      ) : (
        <DataGrid label={t('messaging.messages.table')} columns={columns} rows={messages} rowKey={(row) => row.id} />
      )}
      {simulating && (
        <SimulateModal
          brandId={props.brand.brand.id}
          channel={props.channel}
          messageId={simulating.messageId}
          onClose={() => setSimulating(null)}
          onDone={() => {
            setSimulating(null);
            void load();
          }}
        />
      )}
    </Card>
  );
}

function SimulateModal(props: { brandId: string; channel: MessagingChannel; messageId: string | null; onClose: () => void; onDone: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const inbound = props.messageId === null;
  const [type, setType] = useState<string>(inbound ? 'stop' : 'delivered');
  const [phone, setPhone] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  // M07-01: WhatsApp also has an opt-out button reply and a photo/file reply.
  const types = inbound ? (props.channel === 'whatsapp' ? ['stop', 'reply', 'button', 'media'] : ['stop', 'reply']) : [...SIMULATIONS];
  const typeLabel = (value: string) => t((value === 'button' || value === 'media' ? `whatsapp.simulate.${value}` : `messaging.simulate.${value}`) as MessageKey);

  async function send() {
    setBusy(true);
    const body = inbound ? { type, phone: phone.trim() } : { type, messageId: props.messageId };
    const answer = await api<{ stored: number; optedOut: number }>(`/v1/messaging/channels/${props.brandId}/${props.channel}/simulate`, { method: 'POST', body });
    setBusy(false);
    if (!answer.ok) {
      setError(fieldErrors(answer.problem).phone ?? (answer.problem.message || t('messaging.error')));
      return;
    }
    toast.show({ tone: 'success', message: answer.data.optedOut ? t('messaging.simulate.optedOut') : answer.data.stored ? t('messaging.simulate.done') : t('messaging.simulate.duplicate') });
    props.onDone();
  }

  return (
    <Modal
      open
      onClose={props.onClose}
      title={t('messaging.simulate.title')}
      icon="submit"
      footer={
        <>
          <Button onClick={props.onClose}>{t('settings.cancel')}</Button>
          <Button variant="primary" loading={busy} onClick={() => void send()}>
            {t('messaging.simulate.send')}
          </Button>
        </>
      }
    >
      <p className="muted settings-note">{t('messaging.simulate.intro')}</p>
      <SelectField label={t('messaging.simulate.type')} value={type} options={types.map((value) => ({ value, label: typeLabel(value) }))} onChange={(event) => setType(event.target.value)} />
      {inbound && <TextField label={t('messaging.simulate.phone')} dir="ltr" inputMode="tel" value={phone} error={error} onChange={(event) => setPhone(event.target.value)} />}
      {!inbound && error && (
        <p className="settings-problem" role="alert">
          {error}
        </p>
      )}
    </Modal>
  );
}
