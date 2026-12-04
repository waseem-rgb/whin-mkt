'use client';

import { Button, Card, EmptyState, FactList, PageHeader, SelectField, StatusChip, SupportBanner, TextAreaField, TextField, useToast } from '@whinora/whin-ui';
import { AiChip } from '@whinora/whin-ui/mkt';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { type ApiProblem, api, fieldErrors } from '@/lib/api-client';
import { type InboxDetail, REPLY_TONES, replyLength, SENTIMENT_TONES, type SocialDraft, type ThreadEntry, windowParts } from '@/lib/social-inbox';
import { authorText } from './inbox-panel';

/**
 * M12-03: one comment, direct message or mention — its thread (a direct message: every message of
 * that person on the account) with our answers, the answer box with the AI draft (a suggestion the
 * person edits; never sent by the AI), assign / tags / close, and Create lead.
 */
export function InboxItemPage(props: { item: InboxDetail; team: { id: string; name: string }[]; timeZone: string; language: string }) {
  const { t } = useI18n();
  const [item, setItem] = useState(props.item);
  const title = authorText(t, item);
  return (
    <>
      <PageHeader
        linkAs={Link}
        title={title}
        breadcrumbs={[{ label: t('social.app.title'), href: '/social?tab=inbox' }, { label: t('social.tab.inbox'), href: '/social?tab=inbox' }, { label: title }]}
        actions={<StatusChip tone={item.status === 'open' ? 'success' : 'neutral'}>{t(`social.inbox.status.${item.status}` as MessageKey)}</StatusChip>}
      />
      <div className="conv-layout">
        <div className="conv-main">
          {item.instructionLike && <SupportBanner tone="warning" icon="warning" title={t('social.inbox.flaggedTitle')} text={t('social.inbox.flaggedText')} />}
          {item.window?.applies && (
            <SupportBanner
              tone={item.window.open ? 'info' : 'warning'}
              icon="clock"
              title={item.window.open ? t('social.inbox.window.left', windowParts(item.window.minutesLeft)) : t('social.inbox.window.closedTitle')}
              text={item.window.open ? t('social.inbox.window.openText') : t('social.inbox.window.closedText')}
            />
          )}
          <Card title={t('social.inbox.thread')} titleAs="h2">
            <Thread entries={item.thread} timeZone={props.timeZone} seeText={item.can.seeText} author={title} />
          </Card>
          {item.can.reply ? <Composer item={item} onChange={setItem} language={props.language} /> : <ReplyBlocked item={item} />}
        </div>
        <aside className="conv-side">
          <DetailsCard item={item} team={props.team} onChange={setItem} timeZone={props.timeZone} />
          <LeadCard item={item} onChange={setItem} />
        </aside>
      </div>
    </>
  );
}

function Thread(props: { entries: ThreadEntry[]; timeZone: string; seeText: boolean; author: string }) {
  const { t } = useI18n();
  if (!props.entries.length) return <EmptyState title={t('social.inbox.emptyTitle')} />;
  return (
    <ol className="conv-thread" aria-label={t('social.inbox.thread')}>
      {props.entries.map((entry) => (
        <li key={`${entry.type}-${entry.id}`} className={`conv-item conv-item-${entry.type}`}>
          <div className="conv-bubble">
            <span className="conv-label">{entry.type === 'in' ? props.author : t('social.inbox.ourAnswer', { name: entry.by })}</span>
            {entry.text ? <bdi className="conv-text">{entry.text}</bdi> : <span className="conv-muted">{t('social.inbox.hiddenText')}</span>}
            <span className="conv-meta">
              {formatDateTime(t, entry.at, props.timeZone)}
              {entry.type === 'out' && (
                <>
                  {' '}
                  <StatusChip tone={REPLY_TONES[entry.status] ?? 'neutral'}>{t(`social.inbox.reply.status.${entry.status}` as MessageKey)}</StatusChip>
                  {entry.aiDrafted && <> · {t('social.inbox.reply.aiDrafted')}</>}
                </>
              )}
            </span>
            {entry.type === 'out' && entry.error && (
              <span className="conv-meta conv-error">
                {t(`social.inbox.reply.error.${entry.error.replaceAll('_', '-')}` as MessageKey)}
                {entry.status === 'queued' && entry.nextAttemptAt ? ` · ${t('social.inbox.reply.nextTry', { time: formatDateTime(t, entry.nextAttemptAt, props.timeZone) })}` : ''}
              </span>
            )}
            {entry.type === 'out' && entry.url && (
              <a className="conv-meta" href={entry.url} target="_blank" rel="noreferrer noopener">
                <bdi dir="ltr">{entry.url}</bdi>
              </a>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
}

function ReplyBlocked(props: { item: InboxDetail }) {
  const { t } = useI18n();
  const reason = props.item.can.replyBlocked;
  if (!reason || reason === 'role') return null;
  return <SupportBanner tone="info" icon="lock" title={t('social.inbox.reply.title')} text={t(reason === 'account_access' ? 'social.inbox.reply.noAccess' : 'social.inbox.reply.reconnect')} />;
}

/** The answer box: text with the network's limit, the AI draft (chip), Send. */
function Composer(props: { item: InboxDetail; onChange: (next: InboxDetail) => void; language: string }) {
  const { t } = useI18n();
  const toast = useToast();
  const router = useRouter();
  const item = props.item;
  const [text, setText] = useState('');
  const [aiDrafted, setAiDrafted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const [draft, setDraft] = useState<SocialDraft | null>(null);
  const [drafting, setDrafting] = useState(false);
  const [draftLanguage, setDraftLanguage] = useState<string>(item.language || props.language);
  const closed = item.window?.applies === true && !item.window.open;
  const length = replyLength(text, item.network);
  const tooLong = length > item.replyLimit;

  async function send() {
    setBusy(true);
    setProblem(null);
    const result = await api<InboxDetail>(`/v1/social/inbox/${item.id}/reply`, { method: 'POST', body: { text, aiDrafted } });
    setBusy(false);
    if (!result.ok) {
      setProblem(result.problem);
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    props.onChange(result.data);
    setText('');
    setAiDrafted(false);
    setDraft(null);
    const last = [...result.data.thread].reverse().find((entry) => entry.type === 'out');
    toast.show({ tone: last?.type === 'out' && last.status === 'sent' ? 'success' : 'info', message: last?.type === 'out' && last.status === 'sent' ? t('social.inbox.reply.sent') : t('social.inbox.reply.queued') });
    router.refresh();
  }

  async function askDraft() {
    setDrafting(true);
    const result = await api<SocialDraft>(`/v1/social/inbox/${item.id}/draft`, { method: 'POST', body: { language: draftLanguage } });
    setDrafting(false);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    setDraft(result.data);
  }

  return (
    <Card title={t('social.inbox.reply.title')} titleAs="h2">
      <div className="send-form">
        {closed ? (
          <p className="conv-muted">{t('social.inbox.window.closedText')}</p>
        ) : (
          <>
            <TextAreaField
              wide
              label={t(item.kind === 'dm' ? 'social.inbox.reply.textDm' : 'social.inbox.reply.textPublic')}
              value={text}
              rows={4}
              onChange={(event) => {
                setText(event.target.value);
                if (!event.target.value) setAiDrafted(false);
              }}
              error={fieldErrors(problem).text}
            />
            <span className={tooLong ? 'social-count conv-error' : 'social-count'}>{t('social.inbox.reply.count', { count: length, max: item.replyLimit })}</span>
          </>
        )}
        {draft && (
          <AiChip
            title={t('social.inbox.draft.chip', { agent: draft.agentName })}
            confidence={draft.confidence}
            reasons={draft.reasons.map((code) => t(`social.inbox.draft.reason.${code.replaceAll('_', '-')}` as MessageKey))}
            labels={{ level: { high: t('copilot.chip.level.high'), medium: t('copilot.chip.level.medium'), low: t('copilot.chip.level.low') }, why: t('copilot.chip.why'), accept: t('social.inbox.draft.use'), dismiss: t('social.inbox.draft.dismiss') }}
            onAccept={
              closed
                ? undefined
                : () => {
                    setText(draft.text);
                    setAiDrafted(true);
                    setDraft(null);
                  }
            }
            onDismiss={() => setDraft(null)}
          >
            <p className="conv-preview-box">
              <bdi>{draft.text}</bdi>
            </p>
            <p className="conv-muted">{t('social.inbox.draft.neverSent')}</p>
          </AiChip>
        )}
        <div className="send-actions">
          {item.can.draft && (
            <>
              <SelectField
                label={t('social.inbox.draft.language')}
                value={draftLanguage}
                onChange={(event) => setDraftLanguage(event.target.value)}
                options={(['en', 'ar', 'hi'] as const).map((code) => ({ value: code, label: t(`social.language.${code}` as MessageKey) }))}
              />
              <Button variant="outline" icon="ai" loading={drafting} onClick={() => void askDraft()}>
                {t('social.inbox.draft.ask')}
              </Button>
            </>
          )}
          <span className="conv-spacer" />
          <Button variant="primary" icon="comment" loading={busy} disabled={closed || !text.trim() || tooLong} onClick={() => void send()}>
            {t(item.kind === 'dm' ? 'social.inbox.reply.sendDm' : 'social.inbox.reply.sendPublic')}
          </Button>
        </div>
        <p className="conv-muted">{t(item.kind === 'dm' ? 'social.inbox.reply.noteDm' : 'social.inbox.reply.notePublic')}</p>
      </div>
    </Card>
  );
}

function DetailsCard(props: { item: InboxDetail; team: { id: string; name: string }[]; onChange: (next: InboxDetail) => void; timeZone: string }) {
  const { t } = useI18n();
  const toast = useToast();
  const router = useRouter();
  const item = props.item;
  const [tags, setTags] = useState(item.tags.join(', '));
  const [busy, setBusy] = useState('');
  async function call(name: string, path: string, method: string, body: unknown, success: string) {
    setBusy(name);
    const result = await api<InboxDetail>(`/v1/social/inbox/${item.id}/${path}`, { method, body });
    setBusy('');
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    props.onChange(result.data);
    toast.show({ tone: 'success', message: success });
    router.refresh();
  }
  return (
    <Card title={t('social.inbox.details')} titleAs="h2">
      <FactList
        facts={[
          { id: 'from', label: t('social.inbox.col.from'), value: item.author ? <bdi dir="ltr">{item.author.handle}</bdi> : t('social.inbox.hiddenPerson') },
          { id: 'kind', label: t('social.inbox.filter.kind'), value: t(`social.inbox.kind.${item.kind}` as MessageKey) },
          { id: 'account', label: t('social.inbox.account'), value: (
              <>
                {t(`social.network.${item.network}` as MessageKey)} · <bdi dir="ltr">{item.account.handle}</bdi>
              </>
            ),
          },
          { id: 'brand', label: t('social.brand'), value: item.brand.name },
          { id: 'sentiment', label: t('social.inbox.col.sentiment'), value: <StatusChip tone={SENTIMENT_TONES[item.sentiment]}>{t(`social.sentiment.${item.sentiment}` as MessageKey)}</StatusChip> },
          { id: 'when', label: t('social.inbox.col.when'), value: formatDateTime(t, item.receivedAt, props.timeZone) },
          ...(item.post ? [{ id: 'post', label: t('social.inbox.onPost'), value: item.post.url ? <a href={item.post.url} target="_blank" rel="noreferrer noopener">{item.post.name ?? item.post.url}</a> : (item.post.name ?? '–') }] : []),
        ]}
      />
      {item.can.manage ? (
        <div className="send-form conv-manage">
          <SelectField
            label={t('social.inbox.col.assigned')}
            value={item.assignedTo?.id ?? ''}
            disabled={busy === 'assign'}
            onChange={(event) => void call('assign', 'assign', 'POST', { userId: event.target.value || null }, t('social.inbox.toast.assigned'))}
            options={[{ value: '', label: t('social.inbox.unassigned') }, ...props.team.map((person) => ({ value: person.id, label: person.name })), ...(item.assignedTo && !props.team.some((person) => person.id === item.assignedTo!.id) ? [{ value: item.assignedTo.id, label: item.assignedTo.name }] : [])]}
          />
          <TextField label={t('social.inbox.col.tags')} help={t('social.inbox.tagsHint')} value={tags} onChange={(event) => setTags(event.target.value)} />
          <div className="send-actions">
            <Button variant="outline" loading={busy === 'tags'} onClick={() => void call('tags', 'tags', 'PUT', { tags: tags.split(',').map((one) => one.trim()).filter(Boolean) }, t('social.inbox.toast.tags'))}>
              {t('social.inbox.saveTags')}
            </Button>
            {item.status === 'open' ? (
              <Button variant="outline" icon="check" loading={busy === 'close'} onClick={() => void call('close', 'close', 'POST', undefined, t('social.inbox.toast.closed'))}>
                {t('social.inbox.close')}
              </Button>
            ) : (
              <Button variant="outline" loading={busy === 'reopen'} onClick={() => void call('reopen', 'reopen', 'POST', undefined, t('social.inbox.toast.reopened'))}>
                {t('social.inbox.reopen')}
              </Button>
            )}
          </div>
        </div>
      ) : (
        <FactList
          facts={[
            { id: 'assigned', label: t('social.inbox.col.assigned'), value: item.assignedTo?.name ?? t('social.inbox.unassigned') },
            { id: 'tags', label: t('social.inbox.col.tags'), value: item.tags.join(', ') || '–' },
          ]}
        />
      )}
    </Card>
  );
}

/** Create lead: built-in pipeline, or WHIN-CRM when linked; no consent comes with it (WD-155). */
function LeadCard(props: { item: InboxDetail; onChange: (next: InboxDetail) => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const item = props.item;
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  async function create() {
    setBusy(true);
    const result = await api<InboxDetail>(`/v1/social/inbox/${item.id}/lead`, { method: 'POST', body: { ...(title.trim() ? { title } : {}), ...(note.trim() ? { note } : {}) } });
    setBusy(false);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    props.onChange(result.data);
    setOpen(false);
    toast.show({ tone: 'success', message: result.data.lead?.system === 'crm' ? t('social.inbox.lead.toastCrm') : t('social.inbox.lead.toastBuiltIn') });
  }
  return (
    <Card title={t('social.inbox.lead.title')} titleAs="h2">
      {item.lead ? (
        <div className="social-stack">
          <Link href={`/leads/${item.lead.id}`}>{item.lead.title || t('social.inbox.lead.open')}</Link>
          <span className="conv-muted">{item.lead.system === 'crm' ? t('social.inbox.lead.inCrm') : t('social.inbox.lead.builtIn')}</span>
        </div>
      ) : item.can.createLead ? (
        open ? (
          <div className="send-form">
            <TextField label={t('social.inbox.lead.name')} help={t('social.inbox.lead.nameHint')} value={title} maxLength={200} onChange={(event) => setTitle(event.target.value)} />
            <TextAreaField wide label={t('social.inbox.lead.note')} value={note} rows={2} maxLength={2000} onChange={(event) => setNote(event.target.value)} />
            <p className="conv-muted">{t('social.inbox.lead.consent')}</p>
            <div className="send-actions send-actions-end">
              <Button variant="tertiary" onClick={() => setOpen(false)}>
                {t('social.cancel')}
              </Button>
              <Button variant="primary" loading={busy} onClick={() => void create()}>
                {t('social.inbox.lead.create')}
              </Button>
            </div>
          </div>
        ) : (
          <div className="social-stack">
            <p className="conv-muted">{t('social.inbox.lead.where')}</p>
            <div className="send-actions">
              <Button variant="outline" icon="add" onClick={() => setOpen(true)}>
                {t('social.inbox.lead.create')}
              </Button>
            </div>
          </div>
        )
      ) : (
        <p className="conv-muted">{t('social.inbox.lead.none')}</p>
      )}
    </Card>
  );
}
