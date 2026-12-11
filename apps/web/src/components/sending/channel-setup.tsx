'use client';

import { Button, Card, DataGrid, EmptyState, FactList, type GridColumn, SelectField, StatusChip, TextAreaField, TextField, type Tone, useToast } from '@whinora/whin-ui';
import { type ReactNode, useCallback, useEffect, useState } from 'react';
import { formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import type { MessageKey } from '@/i18n/catalogue';
import { type ApiProblem, api, fieldErrors } from '@/lib/api-client';

/** M20-05: the channels kept in channels.* (RCS; voice and direct mail next). */
export type OtherChannel = 'rcs' | 'voice' | 'mail';
export type ProviderSpecView = { id: string; practice: boolean; settings: { name: string; required: boolean }[]; key: string | null };
export type ChannelSetupView = {
  id: string;
  provider: string;
  practice: boolean;
  mode: 'mock' | 'live';
  settings: Record<string, string>;
  keyEnding: string | null;
  status: 'not_tested' | 'connected' | 'failed';
  testedAt: string | null;
  testCode: string | null;
  webhookUrl: string;
};
export type ChannelSetupList = { items: { brand: { id: string; name: string }; setup: ChannelSetupView | null }[]; providers: ProviderSpecView[]; liveCallsAllowed: boolean; canManage: boolean };
export type ChannelMessage = {
  id: string;
  channel: OtherChannel;
  provider: string;
  category: string;
  status: string;
  contactId: string | null;
  contactName: string | null;
  content: Record<string, unknown>;
  details: Record<string, unknown>;
  failure: string | null;
  createdAt: string;
};

const STATUS_TONE: Record<string, Tone> = { connected: 'success', failed: 'error', not_tested: 'warning' };
export const MESSAGE_TONE: Record<string, Tone> = {
  blocked: 'error', failed: 'error', returned: 'error', no_answer: 'warning', busy: 'warning', queued: 'neutral', sent: 'info', ringing: 'info', rendered: 'info', mailed: 'info', in_transit: 'info',
  delivered: 'success', read: 'success', replied: 'success', answered: 'success', completed: 'success', cancelled: 'neutral',
};
const key = (text: string) => text as MessageKey;
/** A word for a code the API sent (status, failure, test result); the code itself when there is none. */
export function codeWords(t: (key: MessageKey, values?: Record<string, string | number>) => string, prefix: string, code: string): string {
  const name = `${prefix}.${code.replaceAll('_', '-')}`;
  const words = t(key(name));
  return words === name ? code : words;
}

/**
 * Settings › Channels › RCS / Voice / Direct mail: per brand the provider (or the practice one),
 * its settings, its sealed key (only the last 4 characters shown), the webhook address, a connection
 * test; then the channel's own "Send a test" and its last messages (practice: Simulate …).
 */
export function ChannelSetupPanel(props: {
  channel: OtherChannel;
  data: ChannelSetupList;
  canSend: boolean;
  devTools: boolean;
  timeZone: string;
  intro: string;
  testForm: (brandId: string, onSent: () => void) => ReactNode;
  simulate: { event: string; label: string; body?: Record<string, unknown> }[];
  describe?: (message: ChannelMessage) => string;
}) {
  const { t } = useI18n();
  if (!props.data.items.length) return <EmptyState title={t('push.settings.noBrands')} text={t('push.settings.noBrandsText')} />;
  return (
    <div className="settings-stack">
      <p className="push-muted">{props.intro}</p>
      {props.data.items.map((item) => (
        <BrandChannel key={item.brand.id} {...props} brand={item.brand} initial={item.setup} />
      ))}
    </div>
  );
}

function BrandChannel(props: Parameters<typeof ChannelSetupPanel>[0] & { brand: { id: string; name: string }; initial: ChannelSetupView | null }) {
  const { t } = useI18n();
  const toast = useToast();
  const specs = props.data.providers;
  const [setup, setSetup] = useState(props.initial);
  const [provider, setProvider] = useState(setup?.provider ?? specs[0]?.id ?? 'practice');
  const [mode, setMode] = useState<'mock' | 'live'>(setup?.mode ?? 'mock');
  const [settings, setSettings] = useState<Record<string, string>>(setup?.settings ?? {});
  const [secret, setSecret] = useState('');
  const [busy, setBusy] = useState('');
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const [messages, setMessages] = useState<ChannelMessage[] | null>(null);
  const errors = fieldErrors(problem);
  const spec = specs.find((item) => item.id === provider) ?? null;
  const base = `/v1/channels/${props.channel}`;

  const load = useCallback(async () => {
    const result = await api<{ items: ChannelMessage[] }>(`${base}/messages?brandId=${props.brand.id}`);
    setMessages(result.ok ? result.data.items : []);
  }, [base, props.brand.id]);
  useEffect(() => {
    if (setup) void load();
  }, [setup, load]);

  async function save() {
    setBusy('save');
    setProblem(null);
    const result = await api<ChannelSetupView>(`${base}/setup/${props.brand.id}`, { method: 'PUT', body: { provider, mode: spec?.practice ? 'mock' : mode, settings, ...(secret ? { key: secret } : {}) } });
    setBusy('');
    if (!result.ok) {
      setProblem(result.problem);
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    setSetup(result.data);
    setSecret('');
    toast.show({ tone: 'success', message: t('sending.channel.saved') });
  }

  async function test() {
    setBusy('test');
    const result = await api<ChannelSetupView>(`${base}/setup/${props.brand.id}/test`, { method: 'POST' });
    setBusy('');
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    setSetup(result.data);
    toast.show({ tone: result.data.status === 'connected' ? 'success' : 'error', message: result.data.status === 'connected' ? t('sending.channel.testOk') : codeWords(t, 'sending.channel.code', result.data.testCode ?? 'failed') });
  }

  async function simulate(id: string, label: string, event: string, body: Record<string, unknown> = {}) {
    setBusy(`${id}:${label}`);
    const result = await api<ChannelMessage>(`/v1/channels/messages/${id}/simulate`, { method: 'POST', body: { event, ...body } });
    setBusy('');
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    toast.show({ tone: 'success', message: t('sending.channel.simulated') });
    void load();
  }

  const statusWord = setup ? codeWords(t, 'sending.channel.status', setup.status) : t('sending.channel.notSetUp');
  const simulateColumn: GridColumn<ChannelMessage> = {
    id: 'simulate',
    header: t('sending.channel.col.simulate'),
    render: (row: ChannelMessage) =>
      row.status === 'blocked' ? (
        '–'
      ) : (
        <span className="send-actions">
          {props.simulate.map((item) => (
            <Button key={item.label} size="sm" variant="outline" loading={busy === `${row.id}:${item.label}`} onClick={() => void simulate(row.id, item.label, item.event, item.body)}>
              {item.label}
            </Button>
          ))}
        </span>
      ),
  };
  const columns: GridColumn<ChannelMessage>[] = [
    { id: 'contact', header: t('sending.channel.col.contact'), value: (row) => row.contactName ?? '–', render: (row) => <bdi>{row.contactName ?? '–'}</bdi>, mobile: 'title', pinned: true },
    { id: 'status', header: t('sending.channel.col.status'), value: (row) => row.status, render: (row) => <StatusChip tone={MESSAGE_TONE[row.status] ?? 'neutral'}>{codeWords(t, 'sending.channel.msg', row.status)}</StatusChip>, mobile: 'subtitle' },
    { id: 'what', header: t('sending.channel.col.what'), value: (row) => props.describe?.(row) ?? String(row.content.text ?? ''), desktopOnly: true },
    { id: 'reason', header: t('sending.channel.col.reason'), value: (row) => (row.failure ? codeWords(t, 'sending.channel.failure', row.failure.split(',')[0]!.trim()) : '–'), desktopOnly: true },
    { id: 'when', header: t('sending.channel.col.when'), value: (row) => formatDateTime(t, row.createdAt, props.timeZone) },
    ...(props.devTools && props.canSend ? [simulateColumn] : []),
  ];

  return (
    <Card title={props.brand.name} titleAs="h2" actions={<StatusChip tone={setup ? (STATUS_TONE[setup.status] ?? 'neutral') : 'neutral'}>{statusWord}</StatusChip>}>
      {setup && (
        <FactList
          facts={[
            { id: 'provider', label: t('sending.channel.provider'), value: codeWords(t, 'sending.channel.providerName', setup.provider) },
            { id: 'mode', label: t('sending.channel.mode'), value: setup.mode === 'live' ? t('push.settings.modeLive') : t('push.settings.modeMock') },
            ...(setup.keyEnding ? [{ id: 'key', label: t('sending.channel.key'), value: t('push.settings.endsWith', { last4: setup.keyEnding }) }] : []),
            ...(setup.testedAt ? [{ id: 'tested', label: t('sending.channel.tested'), value: `${formatDateTime(t, setup.testedAt, props.timeZone)}${setup.testCode ? ` · ${codeWords(t, 'sending.channel.code', setup.testCode)}` : ''}` }] : []),
            { id: 'webhook', label: t('sending.channel.webhook'), value: <bdi dir="ltr">{setup.webhookUrl}</bdi> },
          ]}
        />
      )}
      {props.data.canManage && (
        <div className="send-form push-form">
          <div className="send-row">
            <SelectField label={t('sending.channel.provider')} value={provider} onChange={(event) => setProvider(event.target.value)} options={specs.map((item) => ({ value: item.id, label: codeWords(t, 'sending.channel.providerName', item.id) }))} error={errors.provider} />
            {spec && !spec.practice && (
              <SelectField
                label={t('sending.channel.mode')}
                value={mode}
                onChange={(event) => setMode(event.target.value as 'mock' | 'live')}
                options={[
                  { value: 'mock', label: t('push.settings.modeMock') },
                  { value: 'live', label: t('push.settings.modeLive') },
                ]}
                help={props.data.liveCallsAllowed ? t('sending.channel.liveOn') : t('sending.channel.liveOff')}
                error={errors.mode}
              />
            )}
          </div>
          {spec && spec.settings.length > 0 && (
            <div className="send-row">
              {spec.settings.map((field) => (
                <TextField
                  key={field.name}
                  label={`${codeWords(t, 'sending.channel.field', field.name)}${field.required ? '' : ` (${t('sending.channel.optional')})`}`}
                  value={settings[field.name] ?? ''}
                  onChange={(event) => setSettings((current) => ({ ...current, [field.name]: event.target.value }))}
                  error={errors[`settings.${field.name}`]}
                />
              ))}
            </div>
          )}
          {spec?.key && (
            <TextAreaField
              wide
              rows={3}
              autoComplete="off"
              label={codeWords(t, 'sending.channel.keyKind', spec.key)}
              placeholder={setup?.keyEnding && setup.provider === provider ? t('push.settings.keepKey', { last4: setup.keyEnding }) : ''}
              value={secret}
              onChange={(event) => setSecret(event.target.value)}
              error={errors.key}
            />
          )}
          <div className="send-actions send-actions-end">
            {setup && (
              <Button variant="outline" loading={busy === 'test'} onClick={() => void test()}>
                {t('sending.channel.test')}
              </Button>
            )}
            <Button variant="primary" loading={busy === 'save'} onClick={() => void save()}>
              {t('sending.channel.save')}
            </Button>
          </div>
        </div>
      )}
      {setup && props.canSend && (
        <>
          <h3 className="push-h3">{t('sending.channel.sendTest')}</h3>
          {props.testForm(props.brand.id, () => void load())}
        </>
      )}
      {setup && (
        <>
          <h3 className="push-h3">{t('sending.channel.recent')}</h3>
          {messages && messages.length === 0 ? <p className="push-muted">{t('sending.channel.none')}</p> : <DataGrid label={t('sending.channel.recent')} columns={columns} rows={messages ?? []} loading={messages === null} rowKey={(row) => row.id} />}
        </>
      )}
    </Card>
  );
}
