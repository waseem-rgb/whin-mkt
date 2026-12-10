'use client';

import { SupportBanner } from '@whinora/whin-ui';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';

type LastDecision = { requestId: string; status: string; event: string | null; by: string | null; at: string | null; comment: string | null } | null;

/**
 * The approver's note on the record itself (WF review: campaigns, content and sends showed "Draft" with
 * no reason after a send back or reject). Reads the newest Inbox request about the record.
 */
export function DecisionNote(props: { recordType: string; recordId: string; refreshKey?: string }) {
  const { t } = useI18n();
  const [last, setLast] = useState<LastDecision>(null);

  useEffect(() => {
    let alive = true;
    void api<LastDecision>(`/v1/inbox/last-decision?recordType=${encodeURIComponent(props.recordType)}&recordId=${encodeURIComponent(props.recordId)}`).then((result) => {
      if (alive) setLast(result.ok ? result.data : null);
    });
    return () => {
      alive = false;
    };
  }, [props.recordType, props.recordId, props.refreshKey]);

  if (!last || (last.status !== 'sent_back' && last.status !== 'rejected') || !last.at) return null;
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const values = { name: last.by ?? '', when: formatDateTime(t, last.at, timeZone) };
  return (
    <SupportBanner
      tone="warning"
      icon="warning"
      title={last.status === 'sent_back' ? t('inbox.note.sentBack', values) : t('inbox.note.rejected', values)}
      text={
        <>
          {last.comment ? <q className="decision-note-text">{last.comment}</q> : <span>{t('inbox.note.noNote')}</span>}
          <span> {last.status === 'sent_back' ? t('inbox.note.nextSentBack') : t('inbox.note.nextRejected')}</span>
        </>
      }
      action={<Link href={`/inbox/${last.requestId}`}>{t('inbox.note.open')}</Link>}
    />
  );
}
