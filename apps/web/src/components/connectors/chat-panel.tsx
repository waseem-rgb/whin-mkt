'use client';

import { Button, Card, CheckboxField, DataGrid, EmptyState, type GridColumn, StatusChip, TextField, useToast } from '@whinora/whin-ui';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import type { MessageKey } from '@/i18n/catalogue';
import { api, fieldErrors } from '@/lib/api-client';
import type { ChatLink, ChatMessage, ChatView } from '@/lib/connectors';

/** M22-08: Slack or Teams: the alerts channel, linking one's own chat account, who is linked, and (mock) the practice workspace. */
export function ChatPanel(props: { provider: 'slack' | 'teams'; providerName: string; mock: boolean; manage: boolean; timeZone: string }) {
  const { t } = useI18n();
  const toast = useToast();
  const base = `/v1/connectors/${props.provider}/chat`;
  const [view, setView] = useState<ChatView | null>(null);
  const [channel, setChannel] = useState('');
  const [approvals, setApprovals] = useState(true);
  const [syncFailures, setSyncFailures] = useState(true);
  const [insights, setInsights] = useState(true);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [code, setCode] = useState<{ code: string; expiresAt: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [chatUser, setChatUser] = useState(props.provider === 'slack' ? 'U0PRACTICE' : '29:practice');
  const [text, setText] = useState('');

  const show = useCallback((next: ChatView) => {
    setView(next);
    setChannel(next.settings.channel ?? '');
    setApprovals(next.settings.approvals);
    setSyncFailures(next.settings.syncFailures);
    setInsights(next.settings.insights);
  }, []);
  const load = useCallback(async () => {
    const result = await api<ChatView>(base);
    if (result.ok) show(result.data);
  }, [base, show]);
  useEffect(() => {
    void load();
  }, [load]);

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy('save');
    const result = await api<ChatView>(`${base}/settings`, { method: 'PUT', body: { channel, approvals, syncFailures, insights } });
    setBusy(null);
    if (!result.ok) {
      setErrors(fieldErrors(result.problem));
      return;
    }
    setErrors({});
    show(result.data);
    toast.show({ tone: 'success', message: t('hub.chat.saved') });
  }

  async function alertsNow() {
    setBusy('alerts');
    const result = await api<{ sent: number }>(`${base}/alerts-now`, { method: 'POST' });
    setBusy(null);
    if (result.ok) toast.show({ tone: 'success', message: t('hub.chat.alertsSent', { count: result.data.sent }) });
    else toast.show({ tone: 'error', message: result.problem.message });
    await load();
  }

  async function makeCode() {
    setBusy('code');
    const result = await api<{ code: string; expiresAt: string }>(`${base}/link-code`, { method: 'POST' });
    setBusy(null);
    if (result.ok) setCode(result.data);
    else toast.show({ tone: 'error', message: result.problem.message });
  }

  async function unlink(link: ChatLink) {
    setBusy(link.id);
    const result = await api<ChatView>(`${base}/links/${link.id}`, { method: 'DELETE' });
    setBusy(null);
    if (result.ok) show(result.data);
    else toast.show({ tone: 'error', message: result.problem.message });
  }

  async function practice(body: Record<string, unknown>) {
    setBusy('practice');
    const result = await api<{ reply: string | null }>(`/v1/connectors/${props.provider}/mock/chat`, { method: 'POST', body: { chatUserId: chatUser, ...body } });
    setBusy(null);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    toast.show({ tone: 'info', message: result.data.reply ?? t('hub.chat.noReply') });
    setText('');
    await load();
  }

  const command = props.provider === 'slack' ? '/whin link' : 'link';
  const linkColumns: GridColumn<ChatLink>[] = [
    { id: 'name', header: t('hub.chat.person'), value: (row) => row.userName, mobile: 'title' },
    { id: 'chat', header: t('hub.chat.chatUser'), value: (row) => row.chatUserId ?? '', render: (row) => (row.chatUserId ? <bdi dir="ltr">{row.chatUserId}</bdi> : '—'), mobile: 'subtitle' },
    { id: 'at', header: t('hub.chat.linkedAt'), value: (row) => row.linkedAt, render: (row) => formatDateTime(t, row.linkedAt, props.timeZone) },
    {
      id: 'actions',
      header: t('hub.chat.actions'),
      render: (row) =>
        row.mine || props.manage ? (
          <Button size="sm" variant="tertiary" icon="delete" loading={busy === row.id} onClick={() => void unlink(row)}>
            {t('hub.chat.unlink')}
          </Button>
        ) : null,
    },
  ];
  const messageColumns: GridColumn<ChatMessage>[] = [
    { id: 'kind', header: t('hub.chat.kind'), value: (row) => row.kind, render: (row) => <StatusChip tone={row.kind === 'sync_failed' ? 'error' : row.kind === 'approval' || row.kind === 'insight' ? 'warning' : 'neutral'}>{t(KIND_KEYS[row.kind])}</StatusChip>, mobile: 'subtitle' },
    { id: 'text', header: t('hub.chat.message'), value: (row) => row.text, mobile: 'title' },
    { id: 'to', header: t('hub.chat.where'), value: (row) => row.to ?? row.channel ?? '', render: (row) => <bdi dir="ltr">{row.to ?? row.channel ?? '—'}</bdi> },
    {
      id: 'actions',
      header: t('hub.chat.actions'),
      render: (row) =>
        row.actions.length ? (
          <span className="hub-actions">
            <Button size="sm" icon="check" loading={busy === 'practice'} onClick={() => void practice({ messageId: row.id, decision: 'approve' })}>
              {t('hub.chat.approve')}
            </Button>
            <Button size="sm" variant="tertiary" icon="close" onClick={() => void practice({ messageId: row.id, decision: 'reject' })}>
              {t('hub.chat.reject')}
            </Button>
          </span>
        ) : null,
    },
  ];

  return (
    <>
      <Card title={t('hub.chat.alerts')} icon="bell">
        <p className="hub-note">{t('hub.chat.alertsNote', { provider: props.providerName })}</p>
        <form className="hub-form" onSubmit={(event) => void save(event)}>
          <TextField label={t('hub.chat.channel')} help={t('hub.chat.channelHint')} value={channel} maxLength={80} error={errors.channel} disabled={!props.manage} onChange={(event) => setChannel(event.target.value)} />
          <CheckboxField label={t('hub.chat.alertApprovals')} checked={approvals} disabled={!props.manage} onChange={(event) => setApprovals(event.target.checked)} />
          <CheckboxField label={t('hub.chat.alertSyncFailures')} checked={syncFailures} disabled={!props.manage} onChange={(event) => setSyncFailures(event.target.checked)} />
          <CheckboxField label={t('hub.chat.alertInsights')} checked={insights} disabled={!props.manage} onChange={(event) => setInsights(event.target.checked)} />
          {props.manage && (
            <span className="hub-actions">
              <Button type="submit" variant="primary" icon="save" loading={busy === 'save'}>
                {t('hub.chat.save')}
              </Button>
              <Button icon="submit" loading={busy === 'alerts'} disabled={!view?.settings.channel} onClick={() => void alertsNow()}>
                {t('hub.chat.sendNow')}
              </Button>
            </span>
          )}
        </form>
      </Card>
      <Card title={t('hub.chat.yourAccount')} icon="person">
        <p className="hub-note">{view?.linked ? t('hub.chat.youAreLinked', { provider: props.providerName }) : t('hub.chat.notLinked', { provider: props.providerName })}</p>
        {code ? (
          <p>
            {t('hub.chat.typeThis', { provider: props.providerName })} <bdi dir="ltr"><code>{`${command} ${code.code}`}</code></bdi> · {t('hub.chat.expires', { time: formatDateTime(t, code.expiresAt, props.timeZone) })}
          </p>
        ) : null}
        <Button icon="add" loading={busy === 'code'} onClick={() => void makeCode()}>
          {t('hub.chat.makeCode')}
        </Button>
        <p className="hub-note">{t('hub.chat.approvalsRule')}</p>
      </Card>
      <Card title={t('hub.chat.linked')} icon="team">
        <DataGrid label={t('hub.chat.linked')} columns={linkColumns} rows={view?.links ?? []} rowKey={(row) => row.id} empty={<EmptyState icon="team" title={t('hub.chat.nobodyLinked')} />} />
      </Card>
      {props.mock && props.manage && (
        <Card title={t('hub.chat.practice')} icon="comment">
          <p className="hub-note">{t('hub.chat.practiceNote', { provider: props.providerName })}</p>
          <form
            className="hub-form"
            onSubmit={(event) => {
              event.preventDefault();
              void practice({ text });
            }}
          >
            <TextField label={t('hub.chat.chatUser')} value={chatUser} maxLength={120} onChange={(event) => setChatUser(event.target.value)} />
            <TextField label={t('hub.chat.typeMessage')} help={t('hub.chat.typeHint', { command })} value={text} maxLength={200} onChange={(event) => setText(event.target.value)} />
            <span className="hub-actions">
              <Button type="submit" icon="submit" loading={busy === 'practice'}>
                {t('hub.chat.send')}
              </Button>
            </span>
          </form>
          <DataGrid label={t('hub.chat.practice')} columns={messageColumns} rows={view?.messages ?? []} rowKey={(row) => row.id} empty={<EmptyState icon="comment" title={t('hub.chat.noMessages')} />} />
        </Card>
      )}
    </>
  );
}

const KIND_KEYS: Record<ChatMessage['kind'], MessageKey> = {
  approval: 'hub.chat.kindApproval',
  sync_failed: 'hub.chat.kindSyncFailed',
  insight: 'hub.chat.kindInsight',
  reply: 'hub.chat.kindReply',
};
