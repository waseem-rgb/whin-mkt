'use client';

import { Button, Card, ConfirmDialog, DataGrid, FilterSelect, EmptyState, type GridColumn, PageHeader, SearchField, StatusChip, TextField, useToast } from '@whinora/whin-ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';
import type { Contact, ContactPage } from '@/lib/contacts';
import { gridColumn, type Segment } from '@/lib/segments';
import { ConsentChips } from '../contacts/contacts-list';

/**
 * A static list (M01-06): its members, add people by search, remove, rename, duplicate, archive.
 */
export function ListDetail(props: { list: Segment; members: ContactPage | null; canEdit: boolean }) {
  const { t } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const { list } = props;
  const editable = props.canEdit && list.status === 'active';
  const [name, setName] = useState(list.name);
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<Contact[]>([]);
  const [confirmArchive, setConfirmArchive] = useState(false);
  const memberIds = new Set((props.members?.items ?? []).map((item) => item.id));

  useEffect(() => {
    if (query.trim().length < 2) {
      setFound([]);
      return;
    }
    const timer = window.setTimeout(async () => {
      const result = await api<ContactPage>(`/v1/contacts?q=${encodeURIComponent(query.trim())}&limit=8`);
      if (result.ok) setFound(result.data.items);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [query]);

  async function call(path: string, body: unknown, success: string) {
    const result = await api(path, { method: 'POST', body });
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message });
    toast.show({ tone: 'success', message: success });
    router.refresh();
  }

  async function rename() {
    const result = await api<Segment>(`/v1/lists/${list.id}`, { method: 'PATCH', body: { name: name.trim() } });
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message });
    toast.show({ tone: 'success', message: t('segments.savedToast', { name: result.data.name }) });
    router.refresh();
  }

  async function duplicate() {
    const result = await api<Segment>(`/v1/lists/${list.id}/duplicate`, { method: 'POST', body: { name: t('segments.copyName', { name: list.name }).slice(0, 120) } });
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message });
    router.push(`/audience/lists/${result.data.id}`);
  }

  const columns: GridColumn<Contact>[] = [
    { id: 'name', header: t('contacts.col.name'), value: (row) => row.displayName, render: (row) => <Link href={`/audience/${row.id}`}><bdi>{row.displayName}</bdi></Link>, mobile: 'title', pinned: true },
    { id: 'email', header: t('contacts.col.email'), value: (row) => row.email, render: (row) => <span dir="ltr">{row.email}</span>, mobile: 'subtitle' },
    { id: 'consent', header: t('contacts.col.consent'), value: (row) => row.consents.email ?? '', render: (row) => <ConsentChips contact={row} />, mobile: true },
    ...(editable
      ? [
          gridColumn({
            id: 'remove',
            header: t('segments.col.actions'),
            value: () => '',
            render: (row: Contact) => (
              <Button size="sm" variant="tertiary" icon="close" onClick={() => void call(`/v1/lists/${list.id}/members/remove`, { contactIds: [row.id] }, t('segments.removedToast', { name: row.displayName }))}>
                {t('segments.remove')}
              </Button>
            ),
            mobile: true,
          }),
        ]
      : []),
  ];

  return (
    <>
      <PageHeader
        linkAs={Link}
        breadcrumbs={[{ label: t('segments.tab.lists'), href: '/audience/lists' }]}
        title={list.name}
        count={props.members?.total}
        subtitle={list.status === 'archived' ? <StatusChip tone="neutral">{t('segments.archived')}</StatusChip> : (list.description ?? t('segments.listSubtitle'))}
        actions={
          props.canEdit ? (
            <>
              {list.status === 'active' && (
                <Button icon="copy" onClick={() => void duplicate()}>
                  {t('segments.duplicate')}
                </Button>
              )}
              <Button onClick={() => (list.status === 'active' ? setConfirmArchive(true) : void call(`/v1/lists/${list.id}/status`, { status: 'active' }, t('segments.restoredToast')))}>
                {t(list.status === 'active' ? 'segments.archive' : 'segments.restore')}
              </Button>
            </>
          ) : undefined
        }
      />
      {editable && (
        <Card title={t('segments.addPeople')}>
          <div className="list-add">
            <TextField label={t('segments.name')} value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
            <Button disabled={!name.trim() || name.trim() === list.name} onClick={() => void rename()}>
              {t('segments.rename')}
            </Button>
          </div>
          <SearchField label={t('segments.findContact')} placeholder={t('contacts.searchPlaceholder')} value={query} onChange={(e) => setQuery(e.target.value)} />
          {found.length > 0 && (
            <ul className="list-found">
              {found.map((row) => (
                <li key={row.id}>
                  <bdi>{row.displayName}</bdi>
                  <span className="muted small" dir="ltr">
                    {row.email ?? row.phone ?? ''}
                  </span>
                  <Button size="sm" icon="add" disabled={memberIds.has(row.id)} onClick={() => void call(`/v1/lists/${list.id}/members`, { contactIds: [row.id] }, t('segments.addedToast', { name: row.displayName }))}>
                    {memberIds.has(row.id) ? t('segments.alreadyIn') : t('segments.add')}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}
      <Card title={t('segments.members')}>
        {!props.members || props.members.items.length === 0 ? (
          <EmptyState icon="customers" title={t('segments.emptyMembersTitle')} text={t('segments.emptyMembersText')} />
        ) : (
          <DataGrid label={t('segments.members')} columns={columns} rows={props.members.items} rowKey={(row) => row.id} rowLabel={(row) => row.displayName} total={props.members.total} />
        )}
      </Card>
      <ConfirmDialog
        open={confirmArchive}
        title={t('segments.archiveTitle')}
        description={t('segments.archiveText')}
        confirmLabel={t('segments.archive')}
        onCancel={() => setConfirmArchive(false)}
        onConfirm={() => (setConfirmArchive(false), void call(`/v1/lists/${list.id}/status`, { status: 'archived' }, t('segments.archivedToast')))}
      />
    </>
  );
}

/** On a contact's profile: the lists and segments they are in, and "Add to list". */
export function ContactMemberships(props: { contactId: string; items: { id: string; kind: 'list' | 'segment'; name: string }[]; lists: Segment[]; canEdit: boolean }) {
  const { t } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const [listId, setListId] = useState('');
  const inLists = new Set(props.items.filter((item) => item.kind === 'list').map((item) => item.id));
  const addable = props.lists.filter((list) => !inLists.has(list.id));
  async function add() {
    const result = await api(`/v1/lists/${listId}/members`, { method: 'POST', body: { contactIds: [props.contactId] } });
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message });
    setListId('');
    router.refresh();
  }
  return (
    <Card title={t('segments.profileTitle')}>
      {props.items.length === 0 ? (
        <p className="muted">{t('segments.profileNone')}</p>
      ) : (
        <ul className="membership-chips">
          {props.items.map((item) => (
            <li key={item.id}>
              <Link href={`${item.kind === 'list' ? '/audience/lists' : '/audience/segments'}/${item.id}`}>
                <StatusChip tone={item.kind === 'list' ? 'info' : 'success'}>
                  {t(item.kind === 'list' ? 'segments.kindList' : 'segments.kindSegment')} · {item.name}
                </StatusChip>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {props.canEdit && addable.length > 0 && (
        <div className="list-add">
          <FilterSelect label={t('segments.addToList')} placeholder={t('segments.chooseList')} value={listId} options={addable.map((list) => ({ value: list.id, label: list.name }))} onChange={(e) => setListId(e.target.value)} />
          <Button size="sm" icon="add" disabled={!listId} onClick={() => void add()}>
            {t('segments.addToList')}
          </Button>
        </div>
      )}
    </Card>
  );
}
