'use client';

import {
  Button,
  Card,
  DataGrid,
  DateField,
  EmptyState,
  FactList,
  FilterSelect,
  type GridColumn,
  PageHeader,
  SegmentedControl,
  SelectField,
  StatusChip,
  SupportBanner,
  TextAreaField,
  TextField,
  useToast,
} from '@whinora/whin-ui';
import { AiChip } from '@whinora/whin-ui/mkt';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import type { Translate } from '@/i18n/translate';
import { type ApiProblem, api, fieldErrors } from '@/lib/api-client';
import { reasonCodeKey } from '@/lib/broadcasts';
import {
  CONVERSATION_VIEWS,
  type ConversationDetail,
  type ConversationList as ListAnswer,
  type ConversationSummary,
  channelLabelKey,
  draftReasonKey,
  OUT_TONE,
  outStatusKey,
  type ReplyAnswer,
  type ReplyDraft,
  type ReplyOptions,
  recordStatusKey,
  type ServiceWindow,
  type ThreadItem,
  windowParts,
} from '@/lib/conversations';

type Brand = { id: string; name: string };

/** A Compliance guard reason in words (the broadcasts' sentences; the code itself when there is none). */
function reasonText(t: Translate, code: string): string {
  const key = reasonCodeKey(code);
  const text = t(key);
  return text === key ? code : text;
}

/** "Closes in 3 h 20 min" / "Closed: template only". */
function windowText(t: Translate, window: ServiceWindow): string {
  if (!window.open) return t('conversations.window.closed');
  const { hours, minutes } = windowParts(window.minutesLeft);
  return t('conversations.window.left', { hours, minutes });
}

function WindowChip(props: { window: ServiceWindow | null }) {
  const { t } = useI18n();
  if (!props.window) return <span className="conv-muted">{t('conversations.window.none')}</span>;
  return (
    <StatusChip tone={props.window.open ? (props.window.minutesLeft < 120 ? 'warning' : 'success') : 'neutral'} icon="clock">
      {windowText(t, props.window)}
    </StatusChip>
  );
}

function who(t: Translate, item: { phone: string; contact: { name: string } | null; contactHidden?: boolean }) {
  return item.contact?.name || (item.contactHidden ? t('conversations.hiddenPerson') : t('conversations.unknownPerson'));
}

// ---------------------------------------------------------------- the list

/** Messaging › Conversations: every WhatsApp and SMS conversation, filtered by view, state, brand, channel and tag. */
export function ConversationListPage(props: { initial: ListAnswer; brands: Brand[]; timeZone: string; canSeeText: boolean }) {
  const { t } = useI18n();
  const [view, setView] = useState<(typeof CONVERSATION_VIEWS)[number]>('all');
  const [status, setStatus] = useState('open');
  const [brandId, setBrandId] = useState('');
  const [channel, setChannel] = useState('');
  const [tag, setTag] = useState('');
  const [data, setData] = useState<ListAnswer>(props.initial);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    const query = new URLSearchParams({ view, status, ...(brandId ? { brandId } : {}), ...(channel ? { channel } : {}), ...(tag ? { tag } : {}) });
    if (view === 'all' && status === 'open' && !brandId && !channel && !tag) {
      setData(props.initial);
      return;
    }
    let live = true;
    setLoading(true);
    void api<ListAnswer>(`/v1/messaging/conversations?${query.toString()}`).then((result) => {
      if (!live) return;
      setLoading(false);
      if (result.ok) setData(result.data);
    });
    return () => {
      live = false;
    };
  }, [view, status, brandId, channel, tag, props.initial]);

  const columns: GridColumn<ConversationSummary>[] = [
    {
      id: 'person',
      header: t('conversations.col.person'),
      value: (row) => who(t, row),
      render: (row) => (
        <Link href={`/messaging/${row.id}`} className="conv-person">
          <span>{who(t, row)}</span>
          <bdi dir="ltr" className="conv-muted">
            {row.phone}
          </bdi>
        </Link>
      ),
      mobile: 'title',
      pinned: true,
    },
    {
      id: 'preview',
      header: t('conversations.col.last'),
      value: (row) => row.preview?.text ?? '',
      render: (row) =>
        row.preview ? (
          <span className="conv-preview">
            {row.preview.direction === 'out' ? `${t('conversations.preview.you')} ` : ''}
            {row.preview.text ? <bdi>{row.preview.text}</bdi> : t(`conversations.kind.${row.preview.kind}` as 'conversations.kind.text')}
          </span>
        ) : (
          '–'
        ),
      mobile: 'subtitle',
    },
    { id: 'channel', header: t('conversations.col.channel'), value: (row) => row.channel, render: (row) => t(channelLabelKey(row.channel)) },
    { id: 'brand', header: t('conversations.col.brand'), value: (row) => row.brand.name, desktopOnly: true },
    { id: 'window', header: t('conversations.col.window'), value: (row) => row.window?.minutesLeft ?? -1, render: (row) => <WindowChip window={row.window} />, desktopOnly: true },
    { id: 'assigned', header: t('conversations.col.assigned'), value: (row) => row.assignedTo?.name ?? '', render: (row) => row.assignedTo?.name ?? t('conversations.unassigned'), desktopOnly: true },
    { id: 'tags', header: t('conversations.col.tags'), value: (row) => row.tags.join(' '), render: (row) => (row.tags.length ? row.tags.map((item) => <span key={item} className="conv-tag">{item}</span>) : '–'), desktopOnly: true },
    {
      id: 'when',
      header: t('conversations.col.when'),
      value: (row) => row.lastMessageAt,
      render: (row) => (
        <span className="conv-when">
          {formatDateTime(t, row.lastMessageAt, props.timeZone)}
          {row.unread > 0 && <StatusChip tone="info">{t('conversations.unread', { count: row.unread })}</StatusChip>}
          {row.status === 'closed' && <StatusChip tone="neutral">{t('conversations.status.closed')}</StatusChip>}
        </span>
      ),
      align: 'end',
    },
  ];

  return (
    <>
      <PageHeader linkAs={Link} title={t('conversations.title')} breadcrumbs={[{ label: t('conversations.title') }]} />
      <p className="conv-muted conv-intro">{t('conversations.intro')}</p>
      {!props.canSeeText && <SupportBanner tone="info" icon="lock" title={t('conversations.masked.title')} text={t('conversations.masked.text')} />}
      <div className="conv-toolbar">
        <SegmentedControl
          label={t('conversations.view.label')}
          value={view}
          onChange={(value) => setView(value)}
          options={CONVERSATION_VIEWS.map((item) => ({ value: item, label: `${t(`conversations.view.${item}` as 'conversations.view.all')} · ${item === 'all' ? data.counts.open : item === 'mine' ? data.counts.mine : data.counts.unassigned}` }))}
        />
      </div>
      <DataGrid
        label={t('conversations.title')}
        columns={columns}
        rows={data.items}
        rowKey={(row) => row.id}
        total={data.items.length}
        loading={loading}
        empty={<EmptyState title={t('conversations.empty')} text={t('conversations.emptyText')} />}
        filters={
          <>
            <FilterSelect
              label={t('conversations.filter.status')}
              value={status}
              onChange={(e) => setStatus(e.target.value)}
              options={[
                { value: 'open', label: t('conversations.status.open') },
                { value: 'closed', label: t('conversations.status.closed') },
                { value: 'all', label: t('conversations.status.all') },
              ]}
            />
            <FilterSelect label={t('conversations.filter.brand')} value={brandId} onChange={(e) => setBrandId(e.target.value)} options={[{ value: '', label: t('conversations.filter.allBrands') }, ...props.brands.map((brand) => ({ value: brand.id, label: brand.name }))]} />
            <FilterSelect
              label={t('conversations.filter.channel')}
              value={channel}
              onChange={(e) => setChannel(e.target.value)}
              options={[
                { value: '', label: t('conversations.filter.allChannels') },
                { value: 'whatsapp', label: t('conversations.channel.whatsapp') },
                { value: 'sms', label: t('conversations.channel.sms') },
              ]}
            />
            <FilterSelect label={t('conversations.filter.tag')} value={tag} onChange={(e) => setTag(e.target.value)} options={[{ value: '', label: t('conversations.filter.allTags') }, ...data.tags.map((item) => ({ value: item, label: item }))]} />
          </>
        }
      />
    </>
  );
}

// ---------------------------------------------------------------- one conversation

/** One conversation: the thread with notes, the 24-hour window, the reply box, the AI draft, assign / tags / close, leads and tasks. */
export function ConversationPage(props: { conversation: ConversationDetail; team: { id: string; name: string }[]; timeZone: string; language: string }) {
  const { t } = useI18n();
  const [conversation, setConversation] = useState(props.conversation);
  const c = conversation;
  return (
    <>
      <PageHeader
        linkAs={Link}
        title={who(t, c)}
        breadcrumbs={[{ label: t('conversations.title'), href: '/messaging' }, { label: who(t, c) }]}
        actions={<StatusChip tone={c.status === 'open' ? 'success' : 'neutral'}>{t(`conversations.status.${c.status}`)}</StatusChip>}
      />
      <div className="conv-layout">
        <div className="conv-main">
          {c.channel === 'whatsapp' && c.window && (
            <SupportBanner
              tone={c.window.open ? 'info' : 'warning'}
              icon="clock"
              title={c.window.open ? windowText(t, c.window) : t('conversations.window.closedTitle')}
              text={c.window.open ? t('conversations.window.openText', { closes: formatDateTime(t, c.window.closesAt ?? c.lastMessageAt, props.timeZone) }) : t('conversations.window.closedText')}
            />
          )}
          <Card title={t('conversations.thread.title')} titleAs="h2">
            <Thread items={c.items} timeZone={props.timeZone} seeText={c.can.seeText} />
          </Card>
          {c.can.reply && <Composer conversation={c} onChange={setConversation} language={props.language} />}
          {c.can.manage && <NoteBox conversation={c} onChange={setConversation} />}
        </div>
        <aside className="conv-side">
          <DetailsCard conversation={c} team={props.team} onChange={setConversation} timeZone={props.timeZone} />
          <RecordsCard conversation={c} team={props.team} onChange={setConversation} timeZone={props.timeZone} />
        </aside>
      </div>
    </>
  );
}

function Thread(props: { items: ThreadItem[]; timeZone: string; seeText: boolean }) {
  const { t } = useI18n();
  if (!props.items.length) return <EmptyState title={t('conversations.thread.empty')} text={t('conversations.thread.emptyText')} />;
  return (
    <ol className="conv-thread" aria-label={t('conversations.thread.title')}>
      {props.items.map((item) => (
        <li key={`${item.type}-${item.id}`} className={`conv-item conv-item-${item.type}`}>
          <div className="conv-bubble">
            {item.type === 'note' && <span className="conv-label">{t('conversations.thread.note', { name: item.by })}</span>}
            {item.type === 'out' && item.broadcast && <span className="conv-label">{t('conversations.thread.broadcast', { name: item.broadcast.name })}</span>}
            {item.type === 'out' && item.template && <span className="conv-label">{t('conversations.thread.template', { name: item.template })}</span>}
            {item.text ? <bdi className="conv-text">{item.text}</bdi> : <span className="conv-muted">{props.seeText ? t(`conversations.kind.${item.type === 'note' ? 'note' : item.kind}` as 'conversations.kind.text') : t('conversations.thread.hidden')}</span>}
            <span className="conv-meta">
              {formatDateTime(t, item.at, props.timeZone)}
              {item.type === 'out' && (
                <>
                  {item.by ? ` · ${item.by}` : ''}
                  {' '}
                  <StatusChip tone={OUT_TONE[item.status] ?? 'neutral'}>{t(outStatusKey(item.status))}</StatusChip>
                </>
              )}
              {item.type === 'in' && item.keyword === 'stop' && (
                <>
                  {' '}
                  <StatusChip tone="warning">{t('conversations.thread.optedOut')}</StatusChip>
                </>
              )}
            </span>
            {item.type === 'out' && item.reasons.length > 0 && <span className="conv-meta conv-error">{item.reasons.map((code) => reasonText(t, code)).join(' · ')}</span>}
          </div>
        </li>
      ))}
    </ol>
  );
}

/** The reply box: free-form inside the window (or SMS), a template picker outside it; the AI draft. */
function Composer(props: { conversation: ConversationDetail; onChange: (next: ConversationDetail) => void; language: string }) {
  const { t } = useI18n();
  const toast = useToast();
  const c = props.conversation;
  const [options, setOptions] = useState<ReplyOptions | null>(null);
  const [text, setText] = useState('');
  const [template, setTemplate] = useState('');
  const [dlt, setDlt] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const [draft, setDraft] = useState<ReplyDraft | null>(null);
  const [drafting, setDrafting] = useState(false);
  const [draftLanguage, setDraftLanguage] = useState(props.language);
  const closed = c.channel === 'whatsapp' && !c.window?.open;
  useEffect(() => {
    let live = true;
    void api<ReplyOptions>(`/v1/messaging/conversations/${c.id}/reply-options`).then((result) => {
      if (live && result.ok) setOptions(result.data);
    });
    return () => {
      live = false;
    };
  }, [c.id]);
  const chosen = options?.templates.find((item) => `${item.name}|${item.language}` === template) ?? null;

  async function send() {
    setBusy(true);
    setProblem(null);
    const body = closed ? { template: chosen?.name, language: chosen?.language } : { text, ...(dlt ? { dltTemplateId: dlt } : {}) };
    const result = await api<ReplyAnswer>(`/v1/messaging/conversations/${c.id}/reply`, { method: 'POST', body });
    setBusy(false);
    if (!result.ok) {
      setProblem(result.problem);
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    props.onChange(result.data.conversation);
    if (result.data.result.status === 'blocked') {
      toast.show({ tone: 'error', message: t('conversations.reply.blocked', { reasons: result.data.result.reasons.map((reason) => reason.message).join(' ') }) });
      return;
    }
    setText('');
    setDraft(null);
    toast.show({ tone: 'success', message: t('conversations.reply.sent') });
  }

  async function askDraft() {
    setDrafting(true);
    const result = await api<ReplyDraft>(`/v1/messaging/conversations/${c.id}/draft`, { method: 'POST', body: { language: draftLanguage } });
    setDrafting(false);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    setDraft(result.data);
  }

  return (
    <Card title={t('conversations.reply.title')} titleAs="h2">
      <div className="send-form">
        {closed ? (
          <>
            <p className="conv-muted">{t('conversations.reply.templateOnly')}</p>
            <SelectField
              label={t('conversations.reply.template')}
              value={template}
              onChange={(e) => setTemplate(e.target.value)}
              options={[{ value: '', label: t('conversations.reply.pickTemplate') }, ...(options?.templates ?? []).map((item) => ({ value: `${item.name}|${item.language}`, label: `${item.label} · ${item.language} · ${t(`conversations.templateCategory.${item.category}` as 'conversations.templateCategory.utility')}` }))]}
            />
            {options && options.templates.length === 0 && <p className="conv-muted">{t('conversations.reply.noTemplates')}</p>}
            {chosen && (
              <p className="conv-preview-box">
                <bdi>{chosen.text}</bdi>
              </p>
            )}
          </>
        ) : (
          <>
            <TextAreaField wide label={t('conversations.reply.text')} value={text} rows={4} maxLength={c.channel === 'sms' ? 1000 : 4096} onChange={(e) => setText(e.target.value)} error={fieldErrors(problem).text} />
            {c.channel === 'sms' && options?.dltRequired && (
              <SelectField
                label={t('conversations.reply.dlt')}
                value={dlt}
                onChange={(e) => {
                  setDlt(e.target.value);
                  const picked = options.dltTemplates.find((item) => item.id === e.target.value);
                  if (picked && !text) setText(picked.text);
                }}
                options={[{ value: '', label: t('conversations.reply.pickDlt') }, ...options.dltTemplates.map((item) => ({ value: item.id, label: item.label }))]}
                help={t('conversations.reply.dltHint')}
              />
            )}
          </>
        )}
        {draft && (
          <AiChip
            title={t('conversations.draft.chip', { agent: draft.agentName })}
            confidence={draft.confidence}
            reasons={draft.reasons.map((code) => t(draftReasonKey(code)))}
            labels={{ level: { high: t('copilot.chip.level.high'), medium: t('copilot.chip.level.medium'), low: t('copilot.chip.level.low') }, why: t('copilot.chip.why'), accept: t('conversations.draft.use'), dismiss: t('conversations.draft.dismiss') }}
            onAccept={
              closed
                ? undefined
                : () => {
                    setText(draft.text);
                    setDraft(null);
                  }
            }
            onDismiss={() => setDraft(null)}
          >
            <p className="conv-preview-box">
              <bdi>{draft.text}</bdi>
            </p>
            {closed && <p className="conv-muted">{t('conversations.draft.closedNote')}</p>}
            <p className="conv-muted">{t('conversations.draft.neverSent')}</p>
          </AiChip>
        )}
        <div className="send-actions">
          {c.can.draft && (
            <>
              <SelectField
                label={t('conversations.draft.language')}
                value={draftLanguage}
                onChange={(e) => setDraftLanguage(e.target.value)}
                options={[
                  { value: 'en', label: t('conversations.language.en') },
                  { value: 'ar', label: t('conversations.language.ar') },
                  { value: 'hi', label: t('conversations.language.hi') },
                ]}
              />
              <Button variant="outline" icon="ai" loading={drafting} onClick={() => void askDraft()}>
                {t('conversations.draft.ask')}
              </Button>
            </>
          )}
          <span className="conv-spacer" />
          <Button variant="primary" icon="comment" loading={busy} disabled={closed ? !chosen : !text.trim()} onClick={() => void send()}>
            {closed ? t('conversations.reply.sendTemplate') : t('conversations.reply.send')}
          </Button>
        </div>
        <p className="conv-muted">{c.channel === 'whatsapp' ? t('conversations.reply.guardWhatsApp') : t('conversations.reply.guardSms')}</p>
      </div>
    </Card>
  );
}

function NoteBox(props: { conversation: ConversationDetail; onChange: (next: ConversationDetail) => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  async function add() {
    setBusy(true);
    const result = await api<ConversationDetail>(`/v1/messaging/conversations/${props.conversation.id}/notes`, { method: 'POST', body: { text } });
    setBusy(false);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    setText('');
    props.onChange(result.data);
    toast.show({ tone: 'success', message: t('conversations.note.added') });
  }
  return (
    <Card title={t('conversations.note.title')} titleAs="h2">
      <div className="send-form">
        <TextAreaField wide label={t('conversations.note.text')} help={t('conversations.note.hint')} value={text} rows={2} maxLength={2000} onChange={(e) => setText(e.target.value)} />
        <div className="send-actions send-actions-end">
          <Button variant="outline" icon="edit" loading={busy} disabled={!text.trim()} onClick={() => void add()}>
            {t('conversations.note.add')}
          </Button>
        </div>
      </div>
    </Card>
  );
}

function DetailsCard(props: { conversation: ConversationDetail; team: { id: string; name: string }[]; onChange: (next: ConversationDetail) => void; timeZone: string }) {
  const { t } = useI18n();
  const toast = useToast();
  const router = useRouter();
  const c = props.conversation;
  const [tags, setTags] = useState(c.tags.join(', '));
  const [busy, setBusy] = useState('');
  async function call(name: string, path: string, method: string, body?: unknown, success?: string) {
    setBusy(name);
    const result = await api<ConversationDetail>(`/v1/messaging/conversations/${c.id}/${path}`, { method, body });
    setBusy('');
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    props.onChange(result.data);
    if (success) toast.show({ tone: 'success', message: success });
    router.refresh();
  }
  return (
    <Card title={t('conversations.details.title')} titleAs="h2">
      <FactList
        facts={[
          { id: 'person', label: t('conversations.details.person'), value: c.contact ? <Link href={`/audience/${c.contact.id}`}>{c.contact.name}</Link> : c.contactHidden ? t('conversations.hiddenPerson') : t('conversations.unknownPerson') },
          { id: 'phone', label: t('conversations.details.phone'), value: <bdi dir="ltr">{c.phone}</bdi> },
          { id: 'channel', label: t('conversations.details.channel'), value: t(channelLabelKey(c.channel)) },
          { id: 'brand', label: t('conversations.details.brand'), value: c.brand.name },
          { id: 'window', label: t('conversations.details.window'), value: <WindowChip window={c.window} /> },
          ...(c.closedAt ? [{ id: 'closed', label: t('conversations.details.closed'), value: `${formatDateTime(t, c.closedAt, props.timeZone)}${c.closedBy ? ` · ${c.closedBy}` : ''}` }] : []),
        ]}
      />
      {c.can.manage ? (
        <div className="send-form conv-manage">
          <SelectField
            label={t('conversations.details.assigned')}
            value={c.assignedTo?.id ?? ''}
            disabled={busy === 'assign'}
            onChange={(e) => void call('assign', 'assign', 'POST', { userId: e.target.value || null }, t('conversations.toast.assigned'))}
            options={[{ value: '', label: t('conversations.unassigned') }, ...props.team.map((person) => ({ value: person.id, label: person.name })), ...(c.assignedTo && !props.team.some((person) => person.id === c.assignedTo!.id) ? [{ value: c.assignedTo.id, label: c.assignedTo.name }] : [])]}
          />
          <TextField label={t('conversations.details.tags')} help={t('conversations.details.tagsHint')} value={tags} onChange={(e) => setTags(e.target.value)} />
          <div className="send-actions">
            <Button variant="outline" loading={busy === 'tags'} onClick={() => void call('tags', 'tags', 'PUT', { tags: tags.split(',').map((item) => item.trim()).filter(Boolean) }, t('conversations.toast.tags'))}>
              {t('conversations.details.saveTags')}
            </Button>
            {c.status === 'open' ? (
              <Button variant="outline" icon="check" loading={busy === 'close'} onClick={() => void call('close', 'close', 'POST', undefined, t('conversations.toast.closed'))}>
                {t('conversations.details.close')}
              </Button>
            ) : (
              <Button variant="outline" loading={busy === 'reopen'} onClick={() => void call('reopen', 'reopen', 'POST', undefined, t('conversations.toast.reopened'))}>
                {t('conversations.details.reopen')}
              </Button>
            )}
          </div>
        </div>
      ) : (
        <FactList
          facts={[
            { id: 'assigned', label: t('conversations.details.assigned'), value: c.assignedTo?.name ?? t('conversations.unassigned') },
            { id: 'tags', label: t('conversations.details.tags'), value: c.tags.join(', ') || '–' },
          ]}
        />
      )}
    </Card>
  );
}

function RecordsCard(props: { conversation: ConversationDetail; team: { id: string; name: string }[]; onChange: (next: ConversationDetail) => void; timeZone: string }) {
  const { t } = useI18n();
  const toast = useToast();
  const c = props.conversation;
  const [kind, setKind] = useState<'lead' | 'task'>('lead');
  const [title, setTitle] = useState('');
  const [note, setNote] = useState('');
  const [dueOn, setDueOn] = useState('');
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  async function create() {
    setBusy(true);
    setProblem(null);
    const result = await api<ConversationDetail>(`/v1/messaging/conversations/${c.id}/records`, { method: 'POST', body: { kind, title, note: note || null, dueOn: dueOn || null } });
    setBusy(false);
    if (!result.ok) {
      setProblem(result.problem);
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    const made = result.data.records[0];
    props.onChange(result.data);
    setTitle('');
    setNote('');
    setDueOn('');
    setOpen(false);
    toast.show({ tone: 'success', message: made?.system === 'crm' ? t('conversations.records.toastCrm') : t('conversations.records.toastBuiltIn') });
  }
  return (
    <Card title={t('conversations.records.title')} titleAs="h2">
      {c.records.length === 0 ? (
        <p className="conv-muted">{t('conversations.records.none')}</p>
      ) : (
        <ul className="conv-records">
          {c.records.map((record) => (
            <li key={record.id}>
              <strong>{record.title || t('conversations.records.hidden')}</strong>
              <span className="conv-meta">
                {t(`conversations.records.kind.${record.kind}`)} · {t(recordStatusKey(record.status))} · {record.system === 'crm' ? t('conversations.records.inCrm') : t('conversations.records.builtIn')}
                {record.owner ? ` · ${record.owner.name}` : ''}
                {record.dueOn ? ` · ${t('conversations.records.due', { date: record.dueOn })}` : ''}
              </span>
            </li>
          ))}
        </ul>
      )}
      {c.can.createRecords &&
        (open ? (
          <div className="send-form">
            <SegmentedControl
              label={t('conversations.records.kindLabel')}
              value={kind}
              onChange={(value) => setKind(value)}
              options={[
                { value: 'lead', label: t('conversations.records.kind.lead') },
                { value: 'task', label: t('conversations.records.kind.task') },
              ]}
            />
            <TextField label={t('conversations.records.titleField')} value={title} required maxLength={200} onChange={(e) => setTitle(e.target.value)} error={fieldErrors(problem).title} />
            <TextAreaField wide label={t('conversations.records.note')} value={note} rows={2} maxLength={2000} onChange={(e) => setNote(e.target.value)} />
            <DateField label={t('conversations.records.dueOn')} value={dueOn} onChange={(e) => setDueOn(e.target.value)} error={fieldErrors(problem).dueOn} />
            <p className="conv-muted">{t('conversations.records.where')}</p>
            <div className="send-actions send-actions-end">
              <Button variant="tertiary" onClick={() => setOpen(false)}>
                {t('conversations.records.cancel')}
              </Button>
              <Button variant="primary" loading={busy} disabled={!title.trim()} onClick={() => void create()}>
                {kind === 'lead' ? t('conversations.records.createLead') : t('conversations.records.createTask')}
              </Button>
            </div>
          </div>
        ) : (
          <div className="send-actions">
            <Button variant="outline" icon="add" onClick={() => setOpen(true)}>
              {t('conversations.records.new')}
            </Button>
          </div>
        ))}
    </Card>
  );
}
