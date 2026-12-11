'use client';

import { Breadcrumbs, Button, Card, ConfirmDialog, EmptyState, PageHeader, StatusChip, useToast } from '@whinora/whin-ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';
import { type Contact, type DuplicatePair, keyPart } from '@/lib/contacts';
import { ConsentChips } from './contacts-list';

/** Possible duplicates (M01-01): pairs side by side; "Keep" one merges the other into it. */
export function DuplicatesList(props: { pairs: DuplicatePair[]; canEdit: boolean }) {
  const { t } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const [pairs, setPairs] = useState(props.pairs);
  const [merging, setMerging] = useState<{ survivor: Contact; merged: Contact } | null>(null);
  const [busy, setBusy] = useState(false);

  async function merge() {
    if (!merging) return;
    setBusy(true);
    const result = await api<Contact>('/v1/contacts/merge', { method: 'POST', body: { survivorId: merging.survivor.id, mergedId: merging.merged.id, origin: 'duplicates' } });
    setBusy(false);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message || t('contacts.saveFailed') });
      setMerging(null);
      return;
    }
    const gone = new Set([merging.merged.id]);
    setPairs((before) => before.filter((pair) => !gone.has(pair.a.id) && !gone.has(pair.b.id)));
    toast.show({ tone: 'success', message: t('contacts.duplicates.mergedToast', { name: result.data.displayName }) });
    setMerging(null);
    router.refresh();
  }

  const side = (pair: DuplicatePair, contact: Contact, other: Contact) => (
    <div className="duplicate-side">
      <Link href={`/audience/${contact.id}`}>
        <strong>
          <bdi>{contact.displayName}</bdi>
        </strong>
      </Link>
      <span className="muted small" dir="ltr">
        {[contact.email, contact.phone ?? contact.whatsapp].filter(Boolean).join(' · ')}
      </span>
      {contact.city && <span className="muted small">{contact.city}</span>}
      <ConsentChips contact={contact} />
      {props.canEdit && (
        <Button size="sm" onClick={() => setMerging({ survivor: contact, merged: other })}>
          {t('contacts.duplicates.keep', { name: who(contact) })}
        </Button>
      )}
    </div>
  );

  return (
    <>
      <Breadcrumbs linkAs={Link} items={[{ label: t('contacts.title'), href: '/audience' }, { label: t('contacts.duplicates.title') }]} />
      <PageHeader title={t('contacts.duplicates.title')} count={pairs.length} subtitle={t('contacts.duplicates.subtitle')} />
      {pairs.length === 0 ? (
        <Card>
          <EmptyState icon="success" title={t('contacts.duplicates.emptyTitle')} text={t('contacts.duplicates.emptyText')} />
        </Card>
      ) : (
        <ul className="duplicate-pairs">
          {pairs.map((pair) => (
            <li key={`${pair.a.id}-${pair.b.id}`}>
              <Card>
                <StatusChip tone="warning">{t(`contacts.duplicates.reason.${keyPart(pair.reason)}` as MessageKey)}</StatusChip>
                <div className="duplicate-pair">
                  {side(pair, pair.a, pair.b)}
                  {side(pair, pair.b, pair.a)}
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}
      <ConfirmDialog
        open={merging !== null}
        title={t('contacts.duplicates.mergeTitle', { name: merging?.survivor.displayName ?? '' })}
        description={t('contacts.duplicates.mergeText', { name: merging ? who(merging.survivor) : '', other: merging ? who(merging.merged) : '' })}
        confirmLabel={t('contacts.duplicates.merge')}
        busy={busy}
        onCancel={() => setMerging(null)}
        onConfirm={() => void merge()}
      />
    </>
  );
}

/** Name plus email or phone, so two people with the same name can be told apart. */
function who(contact: { displayName: string; email: string | null; phone: string | null }): string {
  const reach = contact.email ?? contact.phone;
  return reach ? `${contact.displayName} (${reach})` : contact.displayName;
}
