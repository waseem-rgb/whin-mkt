'use client';

import { Button, Card, ConfirmDialog, StatusChip, useToast } from '@whinora/whin-ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';
import { FIELD_KEYS, type MergeView, ORIGIN_KEYS } from '@/lib/identity';

/**
 * Merge history on a profile (M21-04): each merge with whom, how, when and by whom, what moved, and
 * Undo on the surviving profile. After an undo, the fields changed since the merge that were kept.
 */
export function MergeHistoryCard(props: { contactId: string; items: MergeView[]; canEdit: boolean; timeZone: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const [undoing, setUndoing] = useState<MergeView | null>(null);
  const [busy, setBusy] = useState(false);
  const [kept, setKept] = useState<string[] | null>(null);
  if (!props.items.length) return null;

  async function undo() {
    if (!undoing) return;
    setBusy(true);
    const result = await api<{ keptChanges: string[]; consentRecorded: number }>(`/v1/contacts/${props.contactId}/merges/${undoing.id}/undo`, { method: 'POST' });
    setBusy(false);
    if (!result.ok) toast.show({ tone: 'error', message: result.problem.message || t('identity.matches.failed') });
    else {
      toast.show({ tone: 'success', message: t('identity.merges.undone', { name: undoing.other.name }) });
      setKept(result.data.keptChanges);
      router.refresh();
    }
    setUndoing(null);
  }

  const fields = (list: string[]) => list.map((field) => (FIELD_KEYS[field] ? t(FIELD_KEYS[field]) : field)).join(', ');

  return (
    <Card title={t('identity.merges.title')} titleAs="h2" className="identity-card">
      {kept && kept.length > 0 && <p role="status">{t('identity.merges.keptNow', { fields: fields(kept) })}</p>}
      <ul className="identity-identifiers">
        {props.items.map((item) => (
          <li key={item.id} className="identity-merge">
            <span>
              {item.role === 'survivor' ? t('identity.merges.mergedHere') : t('identity.merges.mergedAway')}{' '}
              <Link href={`/audience/${item.other.id}`}>
                <bdi>{item.other.name}</bdi>
              </Link>
            </span>
            <StatusChip tone={item.status === 'undone' ? 'neutral' : 'info'}>{item.status === 'undone' ? t('identity.merges.statusUndone') : t('identity.merges.statusActive')}</StatusChip>
            <span className="muted small">
              {t(ORIGIN_KEYS[item.origin])} · {formatDateTime(t, item.mergedAt, props.timeZone)}
              {item.mergedBy && ` · ${item.mergedBy}`}
            </span>
            <span className="muted small">
              {t('identity.merges.moved', { events: item.moved.events, identifiers: item.moved.identifiers, lists: item.moved.lists, consent: item.moved.consentCopied })}
            </span>
            {item.status === 'undone' && item.undoneAt && (
              <span className="muted small">
                {t('identity.merges.undoneAt', { date: formatDateTime(t, item.undoneAt, props.timeZone), name: item.undoneBy ?? '' })}
                {item.keptChanges.length > 0 && ` · ${t('identity.merges.kept', { fields: fields(item.keptChanges) })}`}
              </span>
            )}
            {item.undoBlockedBy && item.role === 'survivor' && <span className="muted small">{t('identity.merges.blocked', { name: item.undoBlockedBy })}</span>}
            {props.canEdit && item.canUndo && (
              <Button size="sm" variant="outline" onClick={() => setUndoing(item)}>
                {t('identity.merges.undo')}
              </Button>
            )}
          </li>
        ))}
      </ul>
      <ConfirmDialog
        open={undoing !== null}
        title={t('identity.merges.undoTitle', { name: undoing?.other.name ?? '' })}
        description={t('identity.merges.undoText', { name: undoing?.other.name ?? '' })}
        confirmLabel={t('identity.merges.undo')}
        busy={busy}
        onCancel={() => setUndoing(null)}
        onConfirm={() => void undo()}
      />
    </Card>
  );
}
