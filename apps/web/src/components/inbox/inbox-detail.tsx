'use client';

import { Button, buttonClass, Card, Chip, FactList, HistoryList, Icon, Modal, PageHeader, SideSheet, StatusChip, TextAreaField, useToast } from '@whinora/whin-ui';
import { AiProposalChip } from '@whinora/whin-ui/mkt';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useShell } from '@/components/app-shell';
import type { MessageKey } from '@/i18n/catalogue';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';
import { historyKey, type InboxDetail as Detail, STATUS_TONES, statusKey } from '@/lib/inbox';
import { ContentReview } from '@/components/templates/content-review';
import { type InboxFormat, requesterText, useInboxFormat } from './inbox-format';

const SEND_PAGES: Record<string, string> = { email_send: '/campaigns/sends', messaging_broadcast: '/campaigns/broadcasts', push_send: '/campaigns/push' };
/** Other records a request or notice is about: the approver opens the whole thing from the Inbox. */
const RECORD_PAGES: Record<string, { path: string; withId: boolean }> = {
  plan: { path: '/plan/', withId: true },
  campaign: { path: '/campaigns/', withId: true },
  social_post: { path: '/social/posts/', withId: true },
  pipeline_record: { path: '/leads/', withId: true },
  privacy_request: { path: '/settings/privacy-requests', withId: false },
};

type Action = 'approve' | 'send-back' | 'reject' | 'resubmit' | 'withdraw';

const DONE: Record<Action, MessageKey> = {
  approve: 'inbox.done.approved',
  'send-back': 'inbox.done.sentBack',
  reject: 'inbox.done.rejected',
  resubmit: 'inbox.done.resubmitted',
  withdraw: 'inbox.done.withdrawn',
};

/** A value of the before/after table as text. */
function shown(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  return typeof value === 'string' ? value : JSON.stringify(value);
}

/**
 * One request (M00-08): what it is, who asked (an AI agent's proposal shows the AI chip with its
 * confidence and reasons), why it needs approval, the values before and after, and its history.
 * Only what the API says this person may do is offered: Approve (primary), Send back (a comment
 * is required), Reject (asks first); the requester may Withdraw it or, after Send back, submit it
 * again. Nobody decides their own request.
 */
export function InboxDetail(props: { request: Detail; format: InboxFormat }) {
  const { t } = useI18n();
  const router = useRouter();
  const shell = useShell();
  const toast = useToast();
  const format = useInboxFormat(props.format);
  const [request, setRequest] = useState(props.request);
  const [open, setOpen] = useState<Action | null>(null);
  const [comment, setComment] = useState('');
  const [commentError, setCommentError] = useState<string | null>(null);
  const [busy, setBusy] = useState<Action | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const agent = request.requestedBy.type === 'agent' ? request.requestedBy.agentName : null;

  function close() {
    setOpen(null);
    setComment('');
    setCommentError(null);
  }

  async function run(action: Action) {
    const text = comment.trim();
    if ((action === 'send-back' || (action === 'reject' && request.rejectNeedsComment)) && !text) {
      setCommentError(t(action === 'reject' ? 'inbox.reasonRequired' : 'inbox.commentRequired'));
      return;
    }
    setBusy(action);
    const result = await api<Detail>(`/v1/inbox/${request.id}/${action}`, { method: 'POST', body: text ? { comment: text } : {} });
    setBusy(null);
    if (!result.ok) {
      const field = result.problem.fields.find((item) => item.field === 'comment');
      if (field) {
        setCommentError(field.message);
        return;
      }
      setProblem(result.problem.message || t('inbox.failed'));
      close();
      return;
    }
    setProblem(null);
    setRequest(result.data);
    close();
    toast.show({ tone: 'success', message: request.notice && action === 'approve' ? t('notice.acknowledged') : t(DONE[action], { title: request.title }) });
    shell?.refreshInbox();
    router.refresh();
  }

  const blocker =
    request.status === 'awaiting_approval' && request.approveBlocker === 'own_request'
      ? t('inbox.blocker.ownRequest')
      : request.status === 'awaiting_approval' && request.approveBlocker === 'over_limit' && request.can.sendBack
        ? t('inbox.blocker.overLimit')
        : null;
  const forYou = agent && request.can.withdraw && request.status === 'awaiting_approval';

  const facts = [
    { id: 'by', label: t('inbox.requestedBy'), value: requesterText(t, request.requestedBy) },
    { id: 'at', label: t('inbox.requestedAt'), value: format.when(request.requestedAt) },
    { id: 'record', label: t('inbox.record'), value: request.record.label ?? '' },
    ...(request.audienceSize !== null ? [{ id: 'audience', label: t('inbox.audience'), value: <span className="num">{format.people(request.audienceSize)}</span> }] : []),
    ...(request.spend ? [{ id: 'spend', label: t('inbox.spend'), value: <span className="num ltr">{format.money(request.spend)}</span> }] : []),
    ...(request.decidedBy ? [{ id: 'decidedBy', label: t('inbox.decidedBy'), value: request.decidedBy.name }] : []),
    ...(request.decidedAt ? [{ id: 'decidedAt', label: t('inbox.decidedAt'), value: format.when(request.decidedAt) }] : []),
    ...(request.appliedAt ? [{ id: 'applied', label: t('inbox.applied'), value: format.when(request.appliedAt) }] : []),
  ];

  const reasons = request.reasons.map((reason) => reason.text);
  const sheet = open === 'send-back' || open === 'resubmit';
  const confirm = open === 'reject' || open === 'withdraw';

  return (
    <>
      <PageHeader
        linkAs={Link}
        breadcrumbs={[
          { label: t('inbox.title'), href: '/inbox' },
          { label: request.title },
        ]}
        title={request.title}
        subtitle={[request.typeName, requesterText(t, request.requestedBy)].join(' · ')}
        actions={
          <>
            {request.can.withdraw && (
              <Button variant="tertiary" icon="cancel" onClick={() => setOpen('withdraw')}>
                {t('inbox.withdraw')}
              </Button>
            )}
            {request.can.resubmit && (
              <Button variant="primary" icon="submit" onClick={() => setOpen('resubmit')}>
                {t('inbox.resubmit')}
              </Button>
            )}
            {request.can.reject && (
              <Button variant="danger" icon="error" onClick={() => setOpen('reject')}>
                {t('inbox.reject')}
              </Button>
            )}
            {request.can.sendBack && (
              <Button icon="undo" onClick={() => setOpen('send-back')}>
                {t('inbox.sendBack')}
              </Button>
            )}
            {request.can.approve && (
              <Button variant="primary" icon="check" loading={busy === 'approve'} onClick={() => void run('approve')}>
                {request.notice ? t('notice.acknowledge') : t('inbox.approve')}
              </Button>
            )}
          </>
        }
      />
      {problem && (
        <p className="inbox-problem" role="alert">
          {problem}
        </p>
      )}
      {(blocker || forYou) && (
        <p className="inbox-note" role="status">
          <Icon name="info" size={16} />
          <span>{blocker ?? t('inbox.agentForYou')}</span>
        </p>
      )}
      <div className="inbox-detail">
        <div className="inbox-detail-main">
          <Card title={t('inbox.request')} icon="list">
            <div className="inbox-status">
              <StatusChip tone={STATUS_TONES[request.status]} icon={request.status === 'awaiting_approval' ? 'clock' : undefined}>
                {t(statusKey(request.status))}
              </StatusChip>
              <StatusChip tone={request.risk === 'high' ? 'error' : request.risk === 'low' ? 'success' : 'info'}>{t(`inbox.risk.${request.risk}` as MessageKey)}</StatusChip>
              {request.sample && <Chip icon="info">{t('inbox.sample')}</Chip>}
            </div>
            <FactList facts={facts} />
            {request.sample && <p className="muted inbox-sample-note">{t('inbox.sampleNote')}</p>}
          </Card>
          {agent ? (
            <AiProposalChip
              title={t('inbox.proposalFrom', { agent })}
              confidence={request.confidence}
              levelLabels={{ high: t('inbox.confidence.high'), medium: t('inbox.confidence.medium'), low: t('inbox.confidence.low') }}
              reasonsLabel={t('inbox.reasons')}
              reasons={reasons}
            >
              <bdi>{request.title}</bdi>
            </AiProposalChip>
          ) : (
            reasons.length > 0 && (
              <Card title={t('inbox.whyTitle')} icon="warning">
                <ul className="inbox-reasons" aria-label={t('inbox.reasons')}>
                  {reasons.map((reason) => (
                    <li key={reason}>{reason}</li>
                  ))}
                </ul>
              </Card>
            )
          )}
          {/* M05-04: a content approval shows the content itself: preview, checks, changes. */}
          {request.type === 'content.approval' && request.record.id && typeof request.after?.version === 'number' && <ContentReview templateId={request.record.id} version={request.after.version} />}
          {/* M10-05: the Analyst agent's weekly report opens in full under Analytics. */}
          {request.type === 'analytics.weekly-report' && request.record.id && (
            <Card title={t('inbox.weeklyReport')} icon="reports">
              <Link href={`/analytics/reports/${request.record.id}`} className={buttonClass('primary', 'sm')}>
                {t('inbox.openWeeklyReport')}
              </Link>
            </Card>
          )}
          {/* WD-227: a send waiting for approval opens on its own page. */}
          {request.type === 'send.approval' && request.record.id && SEND_PAGES[request.record.type] && (
            <Card title={t('inbox.send')} icon="mail">
              <Link href={`${SEND_PAGES[request.record.type]}/${request.record.id}`} className={buttonClass('primary', 'sm')}>
                {t('inbox.openSend')}
              </Link>
            </Card>
          )}
          {request.record.id && RECORD_PAGES[request.record.type] && (
            <p>
              <Link href={RECORD_PAGES[request.record.type]!.withId ? RECORD_PAGES[request.record.type]!.path + request.record.id : RECORD_PAGES[request.record.type]!.path} className={buttonClass('outline', 'sm')}>
                {t('inbox.openRecord')}
              </Link>
            </p>
          )}
          <Card title={t('inbox.changes')} icon="document">
            {request.fields.length === 0 ? (
              <p className="muted">{t('inbox.noChanges')}</p>
            ) : (
              <div className="inbox-diff-wrap">
                <table className="inbox-diff">
                  <thead>
                    <tr>
                      <th scope="col">{t('inbox.field')}</th>
                      <th scope="col">{t('inbox.before')}</th>
                      <th scope="col">{t('inbox.after')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {request.fields.map((field) => (
                      <tr key={field.key}>
                        <th scope="row">
                          <bdi>{field.label}</bdi>
                        </th>
                        <td className="inbox-before">
                          <bdi>{shown(field.before)}</bdi>
                        </td>
                        <td className="inbox-after">
                          <bdi>{shown(field.after)}</bdi>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
        <Card title={t('inbox.history')} icon="recent">
          <HistoryList
            label={t('inbox.history')}
            entries={[...request.history].reverse().map((entry, index) => ({
              id: `${entry.occurredAt}-${index}`,
              who: requesterText(t, entry.actor),
              what: t(historyKey(entry.event)),
              when: format.when(entry.occurredAt),
              comment: entry.comment ?? undefined,
            }))}
          />
        </Card>
      </div>
      <SideSheet
        open={sheet}
        onClose={close}
        dirty={Boolean(comment.trim())}
        title={t(open === 'resubmit' ? 'inbox.resubmitTitle' : 'inbox.sendBackTitle', { title: request.title })}
        description={t(open === 'resubmit' ? 'inbox.resubmitText' : 'inbox.sendBackText')}
        footer={(requestClose) => (
          <>
            <Button onClick={requestClose}>{t('inbox.cancel')}</Button>
            <Button variant="primary" icon={open === 'resubmit' ? 'submit' : 'undo'} loading={busy === open} onClick={() => open && void run(open)}>
              {t(open === 'resubmit' ? 'inbox.resubmit' : 'inbox.sendBack')}
            </Button>
          </>
        )}
      >
        <TextAreaField
          label={t('inbox.comment')}
          required={open === 'send-back'}
          value={comment}
          error={commentError ?? undefined}
          rows={5}
          maxLength={2000}
          onChange={(event) => {
            setComment(event.target.value);
            setCommentError(null);
          }}
        />
      </SideSheet>
      <Modal
        open={confirm}
        onClose={close}
        icon="warning"
        title={t(open === 'withdraw' ? 'inbox.withdrawTitle' : 'inbox.rejectTitle', { title: request.title })}
        description={t(open === 'withdraw' ? 'inbox.withdrawText' : 'inbox.rejectText')}
        footer={
          <>
            <Button onClick={close}>{t('inbox.cancel')}</Button>
            <Button variant="danger" icon={open === 'withdraw' ? 'cancel' : 'error'} loading={busy === open} onClick={() => open && void run(open)}>
              {t(open === 'withdraw' ? 'inbox.withdraw' : 'inbox.reject')}
            </Button>
          </>
        }
      >
        <TextAreaField
          label={open === 'reject' && request.rejectNeedsComment ? t('inbox.reason') : t('inbox.comment')}
          required={open === 'reject' && request.rejectNeedsComment}
          error={commentError ?? undefined}
          value={comment}
          rows={3}
          maxLength={2000}
          onChange={(event) => {
            setComment(event.target.value);
            setCommentError(null);
          }}
        />
      </Modal>
    </>
  );
}
