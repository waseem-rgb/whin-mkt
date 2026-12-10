'use client';

import { Button, buttonClass, ConfirmDialog, DataGrid, EmptyState, ErrorState, FilterSelect, PageHeader, StatusChip, SupportBanner, useToast } from '@whinora/whin-ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { formatDate } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';
import { type Prospect, type ProspectList, PROSPECT_STATUSES, STATUS_TONES, statusKey } from '@/lib/prospects';
import { PlaceRating, PlaceWebsite, PoweredByGoogle } from './place-bits';

/**
 * M18-01 (WD-230): Leads › Prospects. The businesses saved from the finder, 25 a page; name,
 * address, phone and website are read from Google Maps each time (only the place ID is kept).
 * campaigns:edit removes one (not once it became a lead).
 */
export function ProspectListPage(props: { initial: ProspectList; canEdit: boolean; timeZone: string }) {
  const { t } = useI18n();
  const toast = useToast();
  const router = useRouter();
  const [list, setList] = useState(props.initial);
  const [status, setStatus] = useState('');
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<Prospect | null>(null);

  async function load(nextStatus: string, page: number) {
    setBusy(true);
    const params = new URLSearchParams();
    if (nextStatus) params.set('status', nextStatus);
    params.set('page', String(page));
    const result = await api<ProspectList>('/v1/prospects?' + params.toString());
    setBusy(false);
    setFailed(!result.ok);
    if (result.ok) setList(result.data);
  }

  async function remove() {
    if (!removing) return;
    setBusy(true);
    const result = await api<void>('/v1/prospects/' + removing.id, { method: 'DELETE' });
    setBusy(false);
    setRemoving(null);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message || t('prospects.list.removeFailed') });
      return;
    }
    toast.show({ tone: 'success', message: t('prospects.list.removed') });
    await load(status, list.items.length === 1 && list.page > 1 ? list.page - 1 : list.page);
  }

  const pages = Math.max(1, Math.ceil(list.total / list.pageSize));
  const name = (row: Prospect) => row.place?.name ?? t('prospects.list.gone');

  return (
    <div className="prospects-page">
      <PageHeader
        title={t('prospects.list.title')}
        subtitle={t('prospects.list.subtitle')}
        count={list.total}
        actions={
          <>
            <Link className={buttonClass('primary')} href="/leads/find">
              {t('prospects.finder.open')}
            </Link>
            <Link className={buttonClass()} href="/leads">
              {t('prospects.list.back')}
            </Link>
          </>
        }
      />
      {list.mode === 'mock' && <SupportBanner tone="warning" title={t('prospects.finder.practiceTitle')} text={t('prospects.finder.practiceText')} />}
      {failed ? (
        <ErrorState title={t('prospects.list.failed')} />
      ) : !list.total && !status ? (
        <EmptyState
          title={t('prospects.list.emptyTitle')}
          text={t('prospects.list.emptyText')}
          action={
            <Link className={buttonClass('primary')} href="/leads/find">
              {t('prospects.finder.open')}
            </Link>
          }
        />
      ) : (
        <>
          <DataGrid
            label={t('prospects.list.title')}
            rows={list.items}
            rowKey={(row) => row.id}
            rowLabel={name}
            onRowOpen={(row) => router.push('/leads/prospects/' + row.id)}
            loading={busy}
            filters={
              <FilterSelect
                label={t('prospects.list.filterStatus')}
                placeholder={t('prospects.list.anyStatus')}
                value={status}
                options={PROSPECT_STATUSES.map((value) => ({ value, label: t(statusKey(value)) }))}
                onChange={(event) => {
                  setStatus(event.target.value);
                  void load(event.target.value, 1);
                }}
              />
            }
            rowActions={props.canEdit ? (row) => (row.status === 'converted' || row.status === 'do_not_contact' ? [] : [{ id: 'remove', label: t('prospects.list.remove'), icon: 'delete', danger: true, onSelect: () => setRemoving(row) }]) : undefined}
            columns={[
              { id: 'name', header: t('prospects.col.name'), value: name, render: (row) => (
                  <Link href={'/leads/prospects/' + row.id}>
                    <bdi>{name(row)}</bdi>
                  </Link>
                ), mobile: 'title' },
              { id: 'status', header: t('prospects.col.status'), value: (row) => t(statusKey(row.status)), render: (row) => <StatusChip tone={STATUS_TONES[row.status]}>{t(statusKey(row.status))}</StatusChip>, mobile: 'subtitle' },
              { id: 'phone', header: t('prospects.col.phone'), value: (row) => row.place?.phone ?? '', render: (row) => <span dir="ltr" className="prospect-phone">{row.place?.phone ?? ''}</span>, mobile: true },
              { id: 'address', header: t('prospects.col.address'), value: (row) => row.place?.address ?? '', mobile: true },
              { id: 'website', header: t('prospects.col.website'), value: (row) => row.place?.website ?? '', render: (row) => <PlaceWebsite url={row.place?.website ?? null} />, desktopOnly: true },
              { id: 'rating', header: t('prospects.col.rating'), value: (row) => row.place?.rating ?? 0, render: (row) => (row.place ? <PlaceRating place={row.place} /> : null), align: 'end', desktopOnly: true },
              { id: 'owner', header: t('prospects.col.owner'), value: (row) => row.owner?.name ?? '' },
              { id: 'brand', header: t('prospects.col.brand'), value: (row) => row.brand?.name ?? '', desktopOnly: true },
              { id: 'campaign', header: t('prospects.col.campaign'), value: (row) => row.campaign?.name ?? '', desktopOnly: true },
              { id: 'saved', header: t('prospects.col.saved'), value: (row) => formatDate(t, row.createdAt, props.timeZone), desktopOnly: true },
            ]}
          />
          <PoweredByGoogle />
          {pages > 1 && (
            <div className="prospects-pager">
              <Button disabled={busy || list.page <= 1} onClick={() => void load(status, list.page - 1)}>
                {t('prospects.list.prev')}
              </Button>
              <span className="muted">{t('prospects.list.page', { page: list.page, pages })}</span>
              <Button disabled={busy || list.page >= pages} onClick={() => void load(status, list.page + 1)}>
                {t('prospects.list.next')}
              </Button>
            </div>
          )}
        </>
      )}
      <ConfirmDialog open={!!removing} busy={busy} title={t('prospects.list.removeTitle')} description={t('prospects.list.removeText')} confirmLabel={t('prospects.list.removeConfirm')} onCancel={() => setRemoving(null)} onConfirm={() => void remove()} />
    </div>
  );
}
