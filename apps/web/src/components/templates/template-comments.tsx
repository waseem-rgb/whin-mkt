'use client';

import { Button, Card, SelectField, TextAreaField, useToast } from '@whinora/whin-ui';
import { useCallback, useEffect, useState } from 'react';
import { formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';
import type { Comment } from '@/lib/templates';

/**
 * M05-04: comments on a version, threaded (one level of replies). The author may change a comment
 * for 5 minutes, then it is fixed. Viewers read only.
 */
export function TemplateComments(props: { templateId: string; versions: number[]; current: number; canComment: boolean; timeZone: string }) {
  const { t } = useI18n();
  const toast = useToast();
  const [version, setVersion] = useState(props.current);
  const [items, setItems] = useState<Comment[] | null>(null);
  const [text, setText] = useState('');
  const [replyTo, setReplyTo] = useState<string | null>(null);
  const [reply, setReply] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [edit, setEdit] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const result = await api<{ items: Comment[] }>(`/v1/templates/${props.templateId}/comments?version=${version}`);
    setItems(result.ok ? result.data.items : []);
  }, [props.templateId, version]);

  useEffect(() => {
    void load();
  }, [load]);

  async function add(body: string, parentId: string | null) {
    if (!body.trim()) {
      setError(t('templates.comments.empty'));
      return;
    }
    setBusy(true);
    const result = await api<Comment>(`/v1/templates/${props.templateId}/comments`, { method: 'POST', body: { version, body, ...(parentId && { parentId }) } });
    setBusy(false);
    if (!result.ok) {
      setError(result.problem.fields[0]?.message ?? result.problem.message);
      return;
    }
    setError(null);
    setText('');
    setReply('');
    setReplyTo(null);
    toast.show({ tone: 'success', message: t('templates.comments.added') });
    await load();
  }

  async function save(id: string) {
    setBusy(true);
    const result = await api<Comment>(`/v1/templates/${props.templateId}/comments/${id}`, { method: 'PATCH', body: { body: edit } });
    setBusy(false);
    if (!result.ok) {
      setError(result.problem.fields[0]?.message ?? result.problem.message);
      return;
    }
    setError(null);
    setEditing(null);
    await load();
  }

  const entry = (comment: Comment, isReply: boolean) => (
    <li key={comment.id} className={isReply ? 'tpl-comment is-reply' : 'tpl-comment'}>
      <p className="tpl-comment-head">
        <strong>
          <bdi>{comment.author.name}</bdi>
        </strong>{' '}
        <span className="content-muted">
          {formatDateTime(t, comment.createdAt, props.timeZone)}
          {comment.editedAt ? ` · ${t('templates.comments.edited')}` : ''}
        </span>
      </p>
      {editing === comment.id ? (
        <div className="content-form">
          <TextAreaField label={t('templates.comments.editLabel')} value={edit} rows={3} maxLength={2000} onChange={(event) => setEdit(event.target.value)} />
          <div className="content-actions">
            <Button size="sm" onClick={() => setEditing(null)}>
              {t('templates.cancel')}
            </Button>
            <Button size="sm" variant="primary" loading={busy} onClick={() => void save(comment.id)}>
              {t('templates.comments.save')}
            </Button>
          </div>
        </div>
      ) : (
        <p className="tpl-comment-body">
          <bdi>{comment.body}</bdi>
        </p>
      )}
      <div className="content-actions">
        {!isReply && props.canComment && (
          <Button size="sm" variant="tertiary" icon="comment" onClick={() => setReplyTo(replyTo === comment.id ? null : comment.id)}>
            {t('templates.comments.reply')}
          </Button>
        )}
        {comment.canEdit && editing !== comment.id && (
          <Button
            size="sm"
            variant="tertiary"
            icon="edit"
            onClick={() => {
              setEditing(comment.id);
              setEdit(comment.body);
            }}
          >
            {t('templates.comments.edit')}
          </Button>
        )}
      </div>
      {replyTo === comment.id && (
        <div className="content-form">
          <TextAreaField label={t('templates.comments.replyLabel', { name: comment.author.name })} value={reply} rows={2} maxLength={2000} onChange={(event) => setReply(event.target.value)} />
          <Button size="sm" variant="primary" loading={busy} onClick={() => void add(reply, comment.id)}>
            {t('templates.comments.sendReply')}
          </Button>
        </div>
      )}
      {comment.replies && comment.replies.length > 0 && <ul className="tpl-comments">{comment.replies.map((child) => entry(child, true))}</ul>}
    </li>
  );

  return (
    <Card title={t('templates.comments.title')} icon="comment">
      {props.versions.length > 1 && (
        <SelectField
          label={t('templates.comments.version')}
          value={String(version)}
          options={props.versions.map((value) => ({ value: String(value), label: t('templates.versionN', { version: value }) }))}
          onChange={(event) => setVersion(Number(event.target.value))}
        />
      )}
      {items === null ? (
        <p className="content-muted">{t('templates.loading')}</p>
      ) : items.length === 0 ? (
        <p className="content-muted">{t('templates.comments.none')}</p>
      ) : (
        <ul className="tpl-comments">{items.map((comment) => entry(comment, false))}</ul>
      )}
      {error && (
        <p className="tpl-error" role="alert">
          {error}
        </p>
      )}
      {props.canComment ? (
        <div className="content-form">
          <TextAreaField label={t('templates.comments.add')} help={t('templates.comments.help')} value={text} rows={3} maxLength={2000} onChange={(event) => setText(event.target.value)} />
          <Button variant="primary" icon="comment" loading={busy} onClick={() => void add(text, null)}>
            {t('templates.comments.send')}
          </Button>
        </div>
      ) : (
        <p className="content-muted">{t('templates.comments.readOnly')}</p>
      )}
    </Card>
  );
}
