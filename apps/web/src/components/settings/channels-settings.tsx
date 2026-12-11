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
  SupportBanner,
  TextField,
  type Tone,
  useToast,
} from '@whinora/whin-ui';
import Link from 'next/link';
import { type FormEvent, useEffect, useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDateTime } from '@/i18n/dates';
import { formatNumber, type Grouping } from '@/i18n/format';
import { useI18n } from '@/i18n/i18n-provider';
import { api, fieldErrors } from '@/lib/api-client';

export type ProviderKind = 'mock' | 'ses' | 'sendgrid' | 'brevo' | 'mailgun' | 'smtp' | 'resend';
export type ProviderSettings = Partial<{
  region: string;
  configurationSet: string;
  snsTopicArn: string;
  apiRegion: 'us' | 'eu';
  mailgunDomain: string;
  webhookPublicKey: string;
  host: string;
  port: number;
  secure: boolean;
  spfInclude: string;
  dkimSelector: string;
}>;
export type ChannelConfig = {
  id: string;
  provider: ProviderKind;
  mode: 'mock' | 'live';
  settings: ProviderSettings;
  secretLast4: string | null;
  hasWebhookSecret: boolean;
  webhookUrl: string;
  status: 'not_connected' | 'connected' | 'failed';
  statusReason: string | null;
  lastTestedAt: string | null;
  perSecond: number;
  perDay: number;
  ipMode: 'shared' | 'dedicated';
  sandbox: boolean;
  supportsDedicatedIp: boolean;
  updatedAt: string;
};
export type DomainRecord = {
  kind: 'spf' | 'dkim' | 'dmarc' | 'return_path' | 'mx' | 'verification' | 'tracking';
  type: 'TXT' | 'CNAME' | 'MX';
  name: string;
  value: string;
  priority?: number;
  required: boolean;
  status: 'verified' | 'missing' | 'mismatch' | 'not_checked';
  found: string[];
};
export type WarmupPlan = { active: boolean; day: number | null; suggestedToday: number | null; finished: boolean; steps: { day: number; limit: number }[] };
export type SendingDomain = {
  id: string;
  domain: string;
  status: 'pending' | 'verified' | 'failed';
  records: DomainRecord[];
  lastCheckedAt: string | null;
  verifiedAt: string | null;
  warmup: boolean;
  warmupPlan: WarmupPlan;
  mockDnsAvailable: boolean;
};
export type Channel = {
  brand: { id: string; name: string };
  config: ChannelConfig | null;
  domains: SendingDomain[];
  limits: { perSecond: number; perDay: number; warmupCeiling: number | null } | null;
};
type ProviderEvent = { eventId: string; type: string; bounce: string | null; email: string; outcome: string; receivedAt: string };
type GateReason = { code: string; message?: string };
type GateDecision = { allowed: boolean; reasons: GateReason[]; recipients: { email: string; allowed: boolean; reasons: GateReason[] }[] };

const PROVIDERS: ProviderKind[] = ['mock', 'resend', 'ses', 'sendgrid', 'brevo', 'mailgun', 'smtp'];
const SIMULATIONS = ['delivered', 'bounce_hard', 'bounce_soft', 'complaint', 'open', 'click', 'unsubscribe'] as const;
const camel = (text: string) => text.replace(/_(\w)/g, (_match, letter: string) => letter.toUpperCase());

/** Settings and secrets each provider asks for (the API checks them again). */
const FIELDS: Record<ProviderKind, { settings: (keyof ProviderSettings)[]; secrets: string[] }> = {
  mock: { settings: [], secrets: [] },
  ses: { settings: ['region', 'configurationSet', 'snsTopicArn'], secrets: ['accessKeyId', 'secretAccessKey'] },
  sendgrid: { settings: ['webhookPublicKey'], secrets: ['apiKey'] },
  brevo: { settings: [], secrets: ['apiKey'] },
  mailgun: { settings: ['apiRegion', 'mailgunDomain'], secrets: ['apiKey', 'webhookSigningKey'] },
  smtp: { settings: ['host', 'port', 'secure', 'spfInclude', 'dkimSelector'], secrets: ['username', 'password'] },
  // M20-01: Resend (region of the sending domain; the API key and the webhook signing secret).
  resend: { settings: ['region'], secrets: ['apiKey', 'webhookSigningKey'] },
};

const STATUS_TONES: Record<ChannelConfig['status'], Tone> = { connected: 'success', not_connected: 'neutral', failed: 'error' };
const DOMAIN_TONES: Record<SendingDomain['status'], Tone> = { verified: 'success', pending: 'warning', failed: 'error' };
const RECORD_TONES: Record<DomainRecord['status'], Tone> = { verified: 'success', missing: 'error', mismatch: 'warning', not_checked: 'neutral' };

type Props = {
  channels: Channel[];
  canManage: boolean;
  canSend: boolean;
  /** Local mode: the mock DNS and event simulation are offered. */
  devTools: boolean;
  timeZone: string;
  numberFormat: Grouping;
};

/**
 * Settings › Channels (M06-06, M06-01): per brand, the email provider (mock or the company's own),
 * its test, limits and IP, the sending domains with DNS records (copy, Check now), the sandbox and
 * blocked banners, the warm-up plan, a send check and recent provider events.
 */
export function ChannelsSettings(props: Props) {
  const { t } = useI18n();
  const [channels, setChannels] = useState(props.channels);
  const [brandId, setBrandId] = useState(props.channels[0]?.brand.id ?? '');
  const replace = (next: Channel) => setChannels((list) => list.map((item) => (item.brand.id === next.brand.id ? next : item)));
  const channel = channels.find((item) => item.brand.id === brandId);
  if (!channel) return <p className="muted settings-note">{t('channels.noBrands')}</p>;
  return (
    <div className="settings-stack channels-settings">
      <p className="muted settings-note">{props.canManage ? t('channels.intro') : t('channels.readOnly')}</p>
      <p className="muted settings-note">
        <Link href="/settings/channels/suppressions">{t('sends.suppression.open')}</Link>
      </p>
      {channels.length > 1 && (
        <SegmentedControl
          label={t('channels.brand')}
          value={brandId}
          onChange={setBrandId}
          options={channels.map((item) => ({ value: item.brand.id, label: item.brand.name }))}
        />
      )}
      <BrandChannel key={channel.brand.id} {...props} channel={channel} onChange={replace} />
    </div>
  );
}

function BrandChannel(props: Props & { channel: Channel; onChange: (channel: Channel) => void }) {
  const { t } = useI18n();
  const { channel } = props;
  const verified = channel.domains.some((domain) => domain.status === 'verified');
  const sandbox = channel.config?.sandbox ?? true;
  return (
    <>
      {channel.config && sandbox && <SupportBanner tone="info" icon="lock" title={t('channels.sandbox.title')} text={t('channels.sandbox.text', { brand: channel.brand.name })} />}
      {channel.config && !sandbox && !verified && (
        <SupportBanner tone="warning" title={t('channels.blocked.title')} text={t('channels.blocked.text', { brand: channel.brand.name })} />
      )}
      <ProviderCard {...props} />
      <DomainsCard {...props} />
      <WarmupCard {...props} />
      {props.canSend && channel.config && <GateCard brandId={channel.brand.id} />}
      {channel.config && <EventsCard brandId={channel.brand.id} configId={channel.config.id} timeZone={props.timeZone} />}
    </>
  );
}

function useCopy() {
  const { t } = useI18n();
  const toast = useToast();
  return async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.show({ tone: 'success', message: t('channels.copied') });
    } catch {
      toast.show({ tone: 'error', message: t('channels.copyFailed') });
    }
  };
}

// ---------------------------------------------------------------- the provider

function ProviderCard(props: Props & { channel: Channel; onChange: (channel: Channel) => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const copy = useCopy();
  const { channel } = props;
  const config = channel.config;
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState<null | 'test' | 'send' | 'secret'>(null);
  const [result, setResult] = useState<string | null>(null);
  const [mailbox, setMailbox] = useState<string | null>(null);
  const [simulating, setSimulating] = useState(false);
  const [confirmRoll, setConfirmRoll] = useState(false);
  const [secret, setSecret] = useState<string | null>(null);
  const number = (value: number) => formatNumber(value, props.numberFormat);
  const providerName = (kind: ProviderKind) => t(`channels.provider.${kind}` as MessageKey);
  const reasonText = (reason: string) => {
    const key = `channels.reason.${camel(reason)}` as MessageKey;
    const text = t(key);
    return text === key ? t('channels.reason.unknown') : text;
  };

  async function test() {
    setBusy('test');
    const answer = await api<{ ok: boolean; reason: string; channel: Channel }>(`/v1/email/channels/${channel.brand.id}/test`, { method: 'POST' });
    setBusy(null);
    if (!answer.ok) return toast.show({ tone: 'error', message: answer.problem.message || t('channels.error') });
    props.onChange(answer.data.channel);
    setResult(reasonText(answer.data.reason));
  }

  async function testSend() {
    setBusy('send');
    const answer = await api<{ sent: boolean; to: string; mailpitUrl: string | null; decision: GateDecision }>(`/v1/email/channels/${channel.brand.id}/test-send`, { method: 'POST', body: {} });
    setBusy(null);
    if (!answer.ok) return toast.show({ tone: 'error', message: answer.problem.message || t('channels.error') });
    if (answer.data.sent) {
      setMailbox(answer.data.mailpitUrl);
      setResult(t(answer.data.mailpitUrl ? 'channels.testSentMock' : 'channels.testSent', { to: answer.data.to }));
    } else {
      const reasons = [...answer.data.decision.reasons, ...(answer.data.decision.recipients[0]?.reasons ?? [])];
      setMailbox(null);
      setResult(`${t('channels.testRefused')} ${reasons.map((reason) => gateReasonText(t, reason)).join(' ')}`);
    }
  }

  async function rollSecret() {
    setBusy('secret');
    const answer = await api<{ secret: string }>(`/v1/email/channels/${channel.brand.id}/webhook-secret`, { method: 'POST' });
    setBusy(null);
    setConfirmRoll(false);
    if (!answer.ok) return toast.show({ tone: 'error', message: answer.problem.message || t('channels.error') });
    setSecret(answer.data.secret);
  }

  const facts: FactItem[] = config
    ? [
        { id: 'provider', label: t('channels.field.provider'), value: providerName(config.provider) },
        { id: 'mode', label: t('channels.field.mode'), value: t(config.mode === 'mock' ? 'channels.mode.mock' : 'channels.mode.live') },
        { id: 'key', label: t('channels.field.key'), value: config.secretLast4 ? `•••• ${config.secretLast4}` : t('channels.notSet'), ltr: Boolean(config.secretLast4) },
        { id: 'tested', label: t('channels.field.lastTest'), value: config.lastTestedAt ? formatDateTime(t, config.lastTestedAt, props.timeZone) : t('channels.never') },
        { id: 'limits', label: t('channels.field.limits'), value: t('channels.limitsValue', { perSecond: number(config.perSecond), perDay: number(config.perDay) }) },
        {
          id: 'today',
          label: t('channels.field.todayLimit'),
          value: channel.limits?.warmupCeiling !== null && channel.limits ? t('channels.todayLimitWarmup', { limit: number(channel.limits.perDay) }) : number(channel.limits?.perDay ?? config.perDay),
        },
        { id: 'ip', label: t('channels.field.ip'), value: t(config.ipMode === 'dedicated' ? 'channels.ip.dedicated' : 'channels.ip.shared') },
        { id: 'sandbox', label: t('channels.field.sandbox'), value: t(config.sandbox ? 'channels.sandbox.on' : 'channels.sandbox.off') },
        {
          id: 'webhook',
          label: t('channels.field.webhook'),
          value: (
            <span className="integration-webhook">
              <span className="ltr channels-break">{config.webhookUrl}</span>
              <IconButton icon="copy" tone="plain" label={t('channels.copyAddress')} onClick={() => void copy(config.webhookUrl)} />
            </span>
          ),
        },
      ]
    : [];

  return (
    <Card
      title={t('channels.provider.title')}
      icon="mail"
      actions={config ? <StatusChip tone={STATUS_TONES[config.status]}>{t(`channels.status.${camel(config.status)}` as MessageKey)}</StatusChip> : undefined}
    >
      {!config && <p className="muted settings-note">{t('channels.provider.notSet')}</p>}
      {config?.status === 'failed' && config.statusReason && (
        <p className="settings-problem" role="alert">
          {reasonText(config.statusReason)}
        </p>
      )}
      {config && <FactList facts={facts} />}
      {result && (
        <p className="integration-result" role="status">
          {result}{' '}
          {mailbox && (
            <a href={mailbox} target="_blank" rel="noreferrer">
              {t('channels.openMailbox')}
            </a>
          )}
        </p>
      )}
      <div className="settings-actions">
        {props.canManage && config?.mode === 'mock' && props.devTools && (
          <Button icon="submit" disabled={busy !== null} onClick={() => setSimulating(true)}>
            {t('channels.simulate')}
          </Button>
        )}
        {props.canManage && config && config.mode === 'live' && (
          <Button icon="lock" loading={busy === 'secret'} disabled={busy !== null} onClick={() => setConfirmRoll(true)}>
            {t('channels.newSecret')}
          </Button>
        )}
        {props.canSend && config && (
          <Button icon="mail" loading={busy === 'send'} disabled={busy !== null} onClick={() => void testSend()}>
            {t('channels.testSend')}
          </Button>
        )}
        {props.canManage && (
          <Button icon="edit" disabled={busy !== null} onClick={() => setEditing(true)}>
            {config ? t('channels.edit') : t('channels.setUp')}
          </Button>
        )}
        {props.canManage && config && (
          <Button variant="primary" icon="check" loading={busy === 'test'} disabled={busy !== null} onClick={() => void test()}>
            {t('channels.test')}
          </Button>
        )}
      </div>
      {editing && (
        <ProviderSheet
          channel={channel}
          onClose={() => setEditing(false)}
          onSaved={(next) => {
            props.onChange(next);
            setEditing(false);
            setResult(null);
            toast.show({ tone: 'success', message: t('channels.saved', { brand: channel.brand.name }) });
          }}
        />
      )}
      {simulating && <SimulateModal brandId={channel.brand.id} onClose={() => setSimulating(false)} />}
      <ConfirmDialog
        open={confirmRoll}
        title={t('channels.secret.confirmTitle')}
        description={t('channels.secret.confirmText')}
        confirmLabel={t('channels.newSecret')}
        busy={busy === 'secret'}
        onCancel={() => setConfirmRoll(false)}
        onConfirm={() => void rollSecret()}
      />
      <Modal
        open={secret !== null}
        onClose={() => setSecret(null)}
        title={t('channels.secret.title')}
        icon="lock"
        footer={
          <Button variant="primary" onClick={() => setSecret(null)}>
            {t('channels.secret.done')}
          </Button>
        }
      >
        <p>{t('channels.secret.text', { provider: config ? providerName(config.provider) : '' })}</p>
        <p className="integration-secret ltr">{secret}</p>
      </Modal>
    </Card>
  );
}

function gateReasonText(t: ReturnType<typeof useI18n>['t'], reason: GateReason): string {
  if (reason.code.startsWith('compliance:')) return reason.message ?? reason.code;
  const key = `channels.gate.reason.${camel(reason.code)}` as MessageKey;
  const text = t(key);
  return text === key ? t('channels.reason.unknown') : text;
}

/** Provider, mode, its settings and keys (write-only), limits, IP and sandbox. */
function ProviderSheet(props: { channel: Channel; onClose: () => void; onSaved: (channel: Channel) => void }) {
  const { t } = useI18n();
  const current = props.channel.config;
  const [provider, setProvider] = useState<ProviderKind>(current?.provider ?? 'mock');
  const [mode, setMode] = useState<'mock' | 'live'>(current?.mode ?? 'mock');
  const [settings, setSettings] = useState<Record<string, string>>(() =>
    Object.fromEntries(Object.entries(current?.settings ?? {}).map(([key, value]) => [key, String(value)])),
  );
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  const [perSecond, setPerSecond] = useState(String(current?.perSecond ?? 10));
  const [perDay, setPerDay] = useState(String(current?.perDay ?? 10000));
  const [ipMode, setIpMode] = useState<'shared' | 'dedicated'>(current?.ipMode ?? 'shared');
  const [sandbox, setSandbox] = useState(current?.sandbox ?? true);
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const fields = FIELDS[provider];
  const dedicatedOffered = provider !== 'smtp';
  const keysMove = Boolean(current?.secretLast4) && (provider !== current?.provider || mode !== current?.mode);
  const effectiveMode = provider === 'mock' ? 'mock' : mode;

  async function submit(event?: FormEvent) {
    event?.preventDefault();
    setBusy(true);
    const chosen: Record<string, unknown> = {};
    for (const key of fields.settings) {
      const value = settings[key];
      if (value === undefined || value === '') continue;
      chosen[key] = key === 'port' ? Number(value) : key === 'secure' ? value === 'true' : value;
    }
    const typed = Object.fromEntries(Object.entries(secrets).filter(([key, value]) => fields.secrets.includes(key) && value.trim() !== ''));
    const body: Record<string, unknown> = {
      provider,
      mode: effectiveMode,
      settings: chosen,
      perSecond: Number(perSecond),
      perDay: Number(perDay),
      ipMode: dedicatedOffered ? ipMode : 'shared',
      sandbox,
    };
    if (Object.keys(typed).length) body.secrets = typed;
    const answer = await api<Channel>(`/v1/email/channels/${props.channel.brand.id}`, { method: 'PUT', body });
    setBusy(false);
    if (!answer.ok) {
      setErrors(fieldErrors(answer.problem));
      setProblem(answer.problem.fields.length ? answer.problem.message || null : answer.problem.message || t('channels.error'));
      return;
    }
    props.onSaved(answer.data);
  }

  const settingField = (key: keyof ProviderSettings) => {
    const label = t(`channels.field.${key}` as MessageKey);
    if (key === 'apiRegion') {
      return (
        <SelectField
          key={key}
          label={label}
          value={settings.apiRegion ?? 'us'}
          options={[
            { value: 'us', label: t('channels.field.apiRegion.us') },
            { value: 'eu', label: t('channels.field.apiRegion.eu') },
          ]}
          onChange={(event) => setSettings({ ...settings, apiRegion: event.target.value })}
        />
      );
    }
    if (key === 'secure') {
      return <CheckboxField key={key} label={label} checked={settings.secure === 'true'} onChange={(event) => setSettings({ ...settings, secure: String(event.target.checked) })} />;
    }
    const help = key === 'region' ? t('channels.field.regionHelp') : key === 'webhookPublicKey' ? t('channels.field.webhookPublicKeyHelp') : undefined;
    return (
      <TextField
        key={key}
        label={label}
        help={help}
        dir="ltr"
        inputMode={key === 'port' ? 'numeric' : undefined}
        value={settings[key] ?? ''}
        error={errors[`settings.${key}`]}
        onChange={(event) => setSettings({ ...settings, [key]: event.target.value })}
      />
    );
  };

  return (
    <SideSheet
      open
      dirty
      onClose={props.onClose}
      title={t('channels.sheet.title', { brand: props.channel.brand.name })}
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
          label={t('channels.field.provider')}
          value={provider}
          error={errors.provider}
          options={PROVIDERS.map((kind) => ({ value: kind, label: t(`channels.provider.${kind}` as MessageKey) }))}
          onChange={(event) => setProvider(event.target.value as ProviderKind)}
        />
        {provider !== 'mock' && (
          <SegmentedControl
            label={t('channels.field.mode')}
            value={mode}
            onChange={setMode}
            options={[
              { value: 'mock', label: t('channels.mode.mock') },
              { value: 'live', label: t('channels.mode.live') },
            ]}
          />
        )}
        <p className="muted settings-note">{t(effectiveMode === 'mock' ? 'channels.mode.mockHelp' : 'channels.mode.liveHelp')}</p>
        {fields.settings.map(settingField)}
        {fields.secrets.map((key) => (
          <TextField
            key={key}
            label={t(`channels.field.${key}` as MessageKey)}
            help={keysMove ? t('channels.secretAgain') : current?.secretLast4 && provider === current.provider ? t('channels.secretKeep', { last4: current.secretLast4 }) : t('channels.secretHelp')}
            type="password"
            autoComplete="off"
            dir="ltr"
            maxLength={500}
            value={secrets[key] ?? ''}
            error={errors[`secrets.${key}`]}
            onChange={(event) => setSecrets({ ...secrets, [key]: event.target.value })}
          />
        ))}
        <TextField
          label={t('channels.field.perSecond')}
          inputMode="numeric"
          dir="ltr"
          value={perSecond}
          error={errors.perSecond}
          onChange={(event) => setPerSecond(event.target.value)}
        />
        <TextField
          label={t('channels.field.perDay')}
          help={t('channels.field.limitsHelp')}
          inputMode="numeric"
          dir="ltr"
          value={perDay}
          error={errors.perDay}
          onChange={(event) => setPerDay(event.target.value)}
        />
        {dedicatedOffered ? (
          <>
            <SegmentedControl
              label={t('channels.field.ip')}
              value={ipMode}
              onChange={setIpMode}
              options={[
                { value: 'shared', label: t('channels.ip.shared') },
                { value: 'dedicated', label: t('channels.ip.dedicated') },
              ]}
            />
            <p className="muted settings-note">{t('channels.ip.help')}</p>
          </>
        ) : (
          <p className="muted settings-note">{t('channels.ip.unsupported')}</p>
        )}
        <CheckboxField label={t('channels.field.sandboxLabel')} checked={sandbox} onChange={(event) => setSandbox(event.target.checked)} />
        <p className="muted settings-note">{t('channels.field.sandboxHelp')}</p>
      </form>
    </SideSheet>
  );
}

function SimulateModal(props: { brandId: string; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [type, setType] = useState<(typeof SIMULATIONS)[number]>('delivered');
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);

  async function send() {
    setBusy(true);
    const answer = await api<{ type: string; stored: number; duplicates: number }>(`/v1/email/channels/${props.brandId}/simulate`, { method: 'POST', body: { type, email: email.trim() } });
    setBusy(false);
    if (!answer.ok) {
      setError(fieldErrors(answer.problem).email ?? (answer.problem.message || t('channels.error')));
      return;
    }
    toast.show({ tone: 'success', message: answer.data.stored ? t('channels.simulate.done', { type: t(`channels.event.${camel(type)}` as MessageKey) }) : t('channels.simulate.duplicate') });
    props.onClose();
  }

  return (
    <Modal
      open
      onClose={props.onClose}
      title={t('channels.simulate.title')}
      icon="submit"
      footer={
        <>
          <Button onClick={props.onClose}>{t('settings.cancel')}</Button>
          <Button variant="primary" loading={busy} onClick={() => void send()}>
            {t('channels.simulate.send')}
          </Button>
        </>
      }
    >
      <p className="muted settings-note">{t('channels.simulate.intro')}</p>
      <SelectField
        label={t('channels.simulate.type')}
        value={type}
        options={SIMULATIONS.map((value) => ({ value, label: t(`channels.event.${camel(value)}` as MessageKey) }))}
        onChange={(event) => setType(event.target.value as (typeof SIMULATIONS)[number])}
      />
      <TextField label={t('channels.simulate.email')} type="email" dir="ltr" value={email} error={error} onChange={(event) => setEmail(event.target.value)} />
    </Modal>
  );
}

// ---------------------------------------------------------------- domains

function DomainsCard(props: Props & { channel: Channel; onChange: (channel: Channel) => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [domain, setDomain] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);

  async function add(event?: FormEvent) {
    event?.preventDefault();
    setBusy(true);
    const answer = await api<Channel>(`/v1/email/channels/${props.channel.brand.id}/domains`, { method: 'POST', body: { domain } });
    setBusy(false);
    if (!answer.ok) {
      setError(fieldErrors(answer.problem).domain ?? (answer.problem.message || t('channels.error')));
      return;
    }
    setError(undefined);
    props.onChange(answer.data);
    toast.show({ tone: 'success', message: t('channels.domains.added', { domain: domain.trim().toLowerCase() }) });
    setDomain('');
  }

  return (
    <Card title={t('channels.domains.title')} icon="mkt-website">
      {props.channel.domains.length === 0 && <p className="muted settings-note">{t('channels.domains.none')}</p>}
      {props.channel.domains.length > 0 && <p className="muted settings-note">{t('channels.domains.howTo')}</p>}
      {props.channel.domains.map((item) => (
        <DomainBlock key={item.id} {...props} domain={item} />
      ))}
      {props.canManage && (
        <form className="channels-add-domain" noValidate onSubmit={(event) => void add(event)}>
          <TextField
            label={t('channels.domains.field')}
            help={t('channels.domains.fieldHelp')}
            dir="ltr"
            inputMode="url"
            value={domain}
            error={error}
            onChange={(event) => setDomain(event.target.value)}
          />
          <Button type="submit" icon="add" loading={busy} disabled={!domain.trim()}>
            {t('channels.domains.add')}
          </Button>
        </form>
      )}
    </Card>
  );
}

function DomainBlock(props: Props & { channel: Channel; domain: SendingDomain; onChange: (channel: Channel) => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const copy = useCopy();
  const { domain } = props;
  const [busy, setBusy] = useState<null | 'check' | 'mock'>(null);

  async function run(kind: 'check' | 'mock') {
    setBusy(kind);
    const answer = await api<Channel>(`/v1/email/domains/${domain.id}/${kind === 'check' ? 'check' : 'mock-dns'}`, { method: 'POST' });
    setBusy(null);
    if (!answer.ok) return toast.show({ tone: 'error', message: answer.problem.message || t('channels.error') });
    props.onChange(answer.data);
    toast.show({ tone: 'success', message: kind === 'check' ? t('channels.domains.checked', { domain: domain.domain }) : t('channels.domains.mockDnsDone') });
  }

  const kindLabel = (record: DomainRecord) => t(`channels.record.kind.${camel(record.kind)}` as MessageKey);
  const columns: GridColumn<DomainRecord>[] = [
    {
      id: 'purpose',
      header: t('channels.record.purpose'),
      mobile: 'title',
      value: (record) => kindLabel(record),
      render: (record) => (
        <span>
          {kindLabel(record)}
          {!record.required && <span className="muted"> · {t('channels.record.optional')}</span>}
        </span>
      ),
    },
    { id: 'type', header: t('channels.record.type'), value: (record) => record.type, mobile: true },
    {
      id: 'name',
      header: t('channels.record.name'),
      mobile: true,
      value: (record) => record.name,
      render: (record) => (
        <span className="channels-copy-cell">
          <span className="ltr channels-break">{record.name}</span>
          <IconButton icon="copy" tone="plain" label={t('channels.copyName', { kind: kindLabel(record) })} onClick={() => void copy(record.name)} />
        </span>
      ),
    },
    {
      id: 'value',
      header: t('channels.record.value'),
      mobile: true,
      value: (record) => record.value,
      render: (record) => (
        <span className="channels-copy-cell">
          <span className="ltr channels-break">
            {record.priority !== undefined ? `${record.priority} ` : ''}
            {record.value}
          </span>
          <IconButton icon="copy" tone="plain" label={t('channels.copyValue', { kind: kindLabel(record) })} onClick={() => void copy(record.value)} />
        </span>
      ),
    },
    {
      id: 'status',
      header: t('channels.record.status'),
      mobile: 'subtitle',
      value: (record) => record.status,
      render: (record) => (
        <span className="channels-record-status">
          <StatusChip tone={RECORD_TONES[record.status]}>{t(`channels.record.status.${camel(record.status)}` as MessageKey)}</StatusChip>
          {record.status === 'mismatch' && record.found[0] && <span className="muted ltr channels-break">{t('channels.record.found', { value: record.found[0] })}</span>}
        </span>
      ),
    },
  ];

  return (
    <section className="channels-domain" aria-label={domain.domain}>
      <div className="channels-domain-head">
        <h3 className="integration-subtitle ltr">{domain.domain}</h3>
        <StatusChip tone={DOMAIN_TONES[domain.status]}>{t(`channels.domains.status.${domain.status}` as MessageKey)}</StatusChip>
        <span className="muted">
          {domain.lastCheckedAt ? t('channels.domains.lastChecked', { when: formatDateTime(t, domain.lastCheckedAt, props.timeZone) }) : t('channels.domains.neverChecked')}
        </span>
      </div>
      {domain.status === 'failed' && (
        <p className="settings-problem" role="alert">
          {t('channels.domains.failedText')}
        </p>
      )}
      <DataGrid label={t('channels.records', { domain: domain.domain })} columns={columns} rows={domain.records} rowKey={(record) => `${record.kind}:${record.type}:${record.name}`} />
      {props.canManage && (
        <div className="settings-actions">
          {domain.mockDnsAvailable && props.devTools && (
            <Button icon="mkt-website" loading={busy === 'mock'} disabled={busy !== null} onClick={() => void run('mock')}>
              {t('channels.domains.mockDns')}
            </Button>
          )}
          <Button variant="primary" icon="refresh" loading={busy === 'check'} disabled={busy !== null} onClick={() => void run('check')}>
            {t('channels.domains.check')}
          </Button>
        </div>
      )}
      {props.canManage && domain.mockDnsAvailable && props.devTools && <p className="muted settings-note">{t('channels.domains.mockDnsHelp')}</p>}
    </section>
  );
}

// ---------------------------------------------------------------- warm-up

function WarmupCard(props: Props & { channel: Channel; onChange: (channel: Channel) => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const domain = props.channel.domains.find((item) => item.status === 'verified') ?? props.channel.domains[0];
  const [busy, setBusy] = useState(false);
  if (!domain) return null;
  const plan = domain.warmupPlan;
  const number = (value: number) => formatNumber(value, props.numberFormat);

  async function toggle(warmup: boolean) {
    setBusy(true);
    const answer = await api<Channel>(`/v1/email/domains/${domain!.id}`, { method: 'PATCH', body: { warmup } });
    setBusy(false);
    if (!answer.ok) return toast.show({ tone: 'error', message: answer.problem.message || t('channels.error') });
    props.onChange(answer.data);
    toast.show({ tone: 'success', message: t(warmup ? 'channels.warmupOn' : 'channels.warmupOff') });
  }

  const status = !plan.active
    ? t('channels.warmup.off')
    : plan.finished
      ? t('channels.warmup.finished')
      : plan.day === null
        ? t('channels.warmup.notStarted')
        : t('channels.warmup.today', { day: plan.day, limit: number(plan.suggestedToday ?? 0) });
  const columns: GridColumn<{ day: number; limit: number }>[] = [
    {
      id: 'day',
      header: t('channels.warmup.day'),
      mobile: 'title',
      value: (step) => step.day,
      render: (step) => (
        <span className="channels-record-status">
          {t('channels.warmup.stepDay', { day: step.day })}
          {plan.active && plan.day === step.day && <StatusChip tone="info">{t('channels.warmup.todayChip')}</StatusChip>}
        </span>
      ),
    },
    { id: 'limit', header: t('channels.warmup.limit'), align: 'end', mobile: true, value: (step) => number(step.limit) },
  ];
  return (
    <Card title={t('channels.warmup.title')} icon="reports">
      <p className="muted settings-note">{t('channels.warmup.intro')}</p>
      <p className="integration-result" role="status">
        <span className="ltr">{domain.domain}</span> · {status}
      </p>
      {props.canManage && (
        <>
          <CheckboxField label={t('channels.warmup.label')} checked={domain.warmup} disabled={busy} onChange={(event) => void toggle(event.target.checked)} />
          <p className="muted settings-note">{t('channels.warmup.offHelp')}</p>
        </>
      )}
      {plan.active && <DataGrid label={t('channels.warmup.table')} columns={columns} rows={plan.steps} rowKey={(step) => String(step.day)} />}
    </Card>
  );
}

// ---------------------------------------------------------------- send check and events

function GateCard(props: { brandId: string }) {
  const { t } = useI18n();
  const [email, setEmail] = useState('');
  const [category, setCategory] = useState('promotional');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [decision, setDecision] = useState<GateDecision | null>(null);

  async function check(event?: FormEvent) {
    event?.preventDefault();
    setBusy(true);
    const answer = await api<GateDecision>(`/v1/email/channels/${props.brandId}/check-send`, { method: 'POST', body: { email: email.trim(), category } });
    setBusy(false);
    if (!answer.ok) {
      setDecision(null);
      setError(fieldErrors(answer.problem).email ?? (answer.problem.message || t('channels.error')));
      return;
    }
    setError(undefined);
    setDecision(answer.data);
  }

  const reasons = decision ? [...decision.reasons, ...(decision.recipients[0]?.reasons ?? [])] : [];
  const allowed = decision ? decision.allowed && Boolean(decision.recipients[0]?.allowed) : false;
  return (
    <Card title={t('channels.gate.title')} icon="security">
      <p className="muted settings-note">{t('channels.gate.intro')}</p>
      <form className="channels-add-domain" noValidate onSubmit={(event) => void check(event)}>
        <TextField label={t('channels.gate.email')} type="email" dir="ltr" value={email} error={error} onChange={(event) => setEmail(event.target.value)} />
        <SelectField
          label={t('channels.gate.category')}
          value={category}
          options={['promotional', 'transactional', 'service'].map((value) => ({ value, label: t(`channels.gate.category.${value}` as MessageKey) }))}
          onChange={(event) => setCategory(event.target.value)}
        />
        <Button type="submit" icon="check" loading={busy} disabled={!email.trim()}>
          {t('channels.gate.check')}
        </Button>
      </form>
      {decision && (
        <div className="integration-result" role="status">
          <StatusChip tone={allowed ? 'success' : 'error'}>{allowed ? t('channels.gate.allowed') : t('channels.gate.refused')}</StatusChip>
          {!allowed && (
            <ul className="channels-reasons">
              {reasons.map((reason) => (
                <li key={reason.code}>{gateReasonText(t, reason)}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Card>
  );
}

function EventsCard(props: { brandId: string; configId: string; timeZone: string }) {
  const { t } = useI18n();
  const [events, setEvents] = useState<ProviderEvent[] | null>(null);
  const [loading, setLoading] = useState(false);

  async function load() {
    setLoading(true);
    const answer = await api<{ items: ProviderEvent[] }>(`/v1/email/channels/${props.brandId}/events`);
    setLoading(false);
    if (answer.ok) setEvents(answer.data.items);
  }
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.configId]);

  const typeText = (event: ProviderEvent) =>
    t(`channels.eventType.${event.type === 'bounced' && event.bounce ? (event.bounce === 'hard' ? 'bouncedHard' : 'bouncedSoft') : event.type}` as MessageKey);
  const columns: GridColumn<ProviderEvent>[] = [
    { id: 'type', header: t('channels.events.type'), mobile: 'title', value: typeText },
    { id: 'email', header: t('channels.events.address'), mobile: true, value: (event) => event.email, render: (event) => <span className="ltr">{event.email}</span> },
    { id: 'outcome', header: t('channels.events.outcome'), mobile: 'subtitle', value: (event) => t(`channels.outcome.${camel(event.outcome)}` as MessageKey) },
    { id: 'when', header: t('channels.events.when'), mobile: true, value: (event) => formatDateTime(t, event.receivedAt, props.timeZone) },
  ];
  return (
    <Card
      title={t('channels.events.title')}
      icon="recent"
      actions={
        <Button icon="refresh" loading={loading} onClick={() => void load()}>
          {t('channels.events.load')}
        </Button>
      }
    >
      {events === null ? null : events.length === 0 ? (
        <p className="muted settings-note">{t('channels.events.none')}</p>
      ) : (
        <DataGrid label={t('channels.events.table')} columns={columns} rows={events} rowKey={(event) => event.eventId} />
      )}
    </Card>
  );
}
