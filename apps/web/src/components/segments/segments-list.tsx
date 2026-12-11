'use client';

import { Button, Card, Chip, DataGrid, EmptyState, ErrorState, FilterSelect, type GridColumn, Modal, PageHeader, Tabs, TextField, useToast } from '@whinora/whin-ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { formatDate } from '@/i18n/dates';
import { formatNumber, type Grouping } from '@/i18n/format';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';
import { purposeKey } from '@/lib/contacts';
import { gridColumn, listOf, type Segment, type SegmentKind } from '@/lib/segments';

/** Contacts & segments: Contacts · Lists · Segments (each its own page). */
export function AudienceTabs(props: { selected: 'contacts' | 'lists' | 'segments' | 'accounts'; showContacts?: boolean; showLists?: boolean }) {
  const { t } = useI18n();
  const router = useRouter();
  const href = { contacts: '/audience', lists: '/audience/lists', segments: '/audience/segments', accounts: '/audience/accounts' } as const;
  const items = [
    ...(props.showContacts === false ? [] : [{ id: 'contacts', label: t('segments.tab.contacts') }]),
    ...(props.showLists === false ? [] : [{ id: 'lists', label: t('segments.tab.lists') }, { id: 'segments', label: t('segments.tab.segments') }]),
    // M21-05: B2B accounts (contacts:view).
    ...(props.showContacts === false ? [] : [{ id: 'accounts', label: t('accounts.tab') }]),
  ];
  return <Tabs id="audience" className="audience-tabs" label={t('segments.tabsLabel')} items={items} selected={props.selected} onSelect={(id) => router.push(href[id as keyof typeof href])} />;
}

/** Lists or segments of the company (Agency: of their brands), with counts and "New". */
export function SegmentsList(props: {
  kind: SegmentKind;
  items: Segment[] | null;
  status: 'active' | 'archived';
  brands: { id: string; name: string }[];
  brandRequired: boolean;
  canEdit: boolean;
  showContactsTab: boolean;
  timeZone: string;
  grouping: Grouping;
}) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [brandId, setBrandId] = useState(props.brandRequired ? (props.brands[0]?.id ?? '') : '');
  const [error, setError] = useState<string | undefined>();
  const segment = props.kind === 'segment';
  const base = segment ? '/audience/segments' : '/audience/lists';
  const brandName = (id: string | null) => props.brands.find((brand) => brand.id === id)?.name ?? t('segments.allBrands');

  async function createList() {
    const result = await api<Segment>('/v1/lists', { method: 'POST', body: { name: name.trim(), brandId: brandId || null } });
    if (!result.ok) {
      setError(result.problem.fields[0]?.message ?? result.problem.message);
      return;
    }
    setCreating(false);
    toast.show({ tone: 'success', message: t('segments.savedToast', { name: result.data.name }) });
    router.push(`${base}/${result.data.id}`);
  }

  const columns: GridColumn<Segment>[] = [
    {
      id: 'name',
      header: t('segments.col.name'),
      value: (row) => row.name,
      render: (row) => (
        <span className="contact-name-cell">
          <Link href={`${base}/${row.id}`}>
            <bdi>{row.name}</bdi>
          </Link>
          {row.sample && <Chip>{t('contacts.sample')}</Chip>}
          {row.realtime && <Chip>{t('segments.realtime')}</Chip>}
        </span>
      ),
      mobile: 'title',
      pinned: true,
    },
    gridColumn({ id: 'members', header: t('segments.col.members'), value: (row) => row.memberCount, render: (row) => formatNumber(row.memberCount, props.grouping), mobile: 'subtitle', align: 'end' }),
    ...(segment
      ? [
          gridColumn({ id: 'excluded', header: t('segments.col.leftOut'), value: (row: Segment) => row.excludedCount, render: (row: Segment) => formatNumber(row.excludedCount, props.grouping), mobile: true, align: 'end' }),
          gridColumn({
            id: 'consent',
            header: t('segments.col.marketableFor'),
            value: (row: Segment) => (row.includeNonConsented ? t('segments.everyone') : listOf(locale, row.marketableFor.map((purpose) => t(purposeKey(purpose))))),
            mobile: true,
          }),
        ]
      : []),
    ...(props.brands.length > 1 ? [gridColumn({ id: 'brand', header: t('segments.brand'), value: (row: Segment) => brandName(row.brandId), desktopOnly: true })] : []),
    { id: 'updated', header: t('segments.col.updated'), value: (row) => formatDate(t, row.updatedAt, props.timeZone), desktopOnly: true },
  ];

  return (
    <>
      <PageHeader
        linkAs={Link}
        title={t(segment ? 'segments.segmentsTitle' : 'segments.listsTitle')}
        count={props.items?.length}
        subtitle={t(segment ? 'segments.segmentsSubtitle' : 'segments.listsSubtitle')}
        actions={
          props.canEdit && props.status === 'active' ? (
            segment ? (
              <Link className="btn btn-primary" href="/audience/segments/new">
                {t('segments.newSegment')}
              </Link>
            ) : (
              <Button variant="primary" icon="add" onClick={() => (setName(''), setError(undefined), setCreating(true))}>
                {t('segments.newList')}
              </Button>
            )
          ) : undefined
        }
      />
      <AudienceTabs selected={segment ? 'segments' : 'lists'} showContacts={props.showContactsTab} />
      <Card className="contacts-card">
        {props.items === null ? (
          <ErrorState title={t('segments.loadFailed')} />
        ) : props.items.length === 0 && props.status === 'active' ? (
          <EmptyState icon="customers" title={t(segment ? 'segments.emptySegmentsTitle' : 'segments.emptyListsTitle')} text={t(segment ? 'segments.emptySegmentsText' : 'segments.emptyListsText')} />
        ) : (
          <DataGrid
            label={t(segment ? 'segments.segmentsTitle' : 'segments.listsTitle')}
            columns={columns}
            rows={props.items}
            rowKey={(row) => row.id}
            rowLabel={(row) => row.name}
            onRowOpen={(row) => router.push(`${base}/${row.id}`)}
            filters={
              <FilterSelect
                label={t('segments.show')}
                value={props.status}
                options={[
                  { value: 'active', label: t('segments.showActive') },
                  { value: 'archived', label: t('segments.showArchived') },
                ]}
                onChange={(e) => router.push(e.target.value === 'archived' ? `${base}?status=archived` : base)}
              />
            }
            total={props.items.length}
          />
        )}
      </Card>
      <Modal
        open={creating}
        onClose={() => setCreating(false)}
        title={t('segments.newList')}
        footer={
          <>
            <Button onClick={() => setCreating(false)}>{t('segments.cancel')}</Button>
            <Button variant="primary" disabled={!name.trim()} onClick={() => void createList()}>
              {t('segments.create')}
            </Button>
          </>
        }
      >
        <TextField label={t('segments.name')} required value={name} maxLength={120} error={error} onChange={(e) => (setName(e.target.value), setError(undefined))} />
        {(props.brands.length > 1 || props.brandRequired) && (
          <FilterSelect
            label={t('segments.brand')}
            value={brandId}
            placeholder={props.brandRequired ? undefined : t('segments.allBrands')}
            options={props.brands.map((brand) => ({ value: brand.id, label: brand.name }))}
            onChange={(e) => setBrandId(e.target.value)}
          />
        )}
      </Modal>
    </>
  );
}
