'use client';

import { DataGrid, EmptyState, type GridColumn, PageHeader, StatusChip } from '@whinora/whin-ui';
import Link from 'next/link';
import { formatDateTime } from '@/i18n/dates';
import { formatNumber, type Grouping } from '@/i18n/format';
import { useI18n } from '@/i18n/i18n-provider';
import { SEND_TONE, type SendSummary, sendStatusKey } from '@/lib/sends';

/** Campaigns › Email sends: every send with its state and how far it got. */
export function EmailSendList(props: { items: SendSummary[]; canSend: boolean; timeZone: string; grouping: Grouping }) {
  const { t } = useI18n();
  const columns: GridColumn<SendSummary>[] = [
    { id: 'name', header: t('sends.col.name'), value: (row) => row.name, render: (row) => <Link href={`/campaigns/sends/${row.id}`}>{row.name}</Link>, mobile: 'title', pinned: true },
    { id: 'status', header: t('sends.col.status'), value: (row) => row.status, render: (row) => <StatusChip tone={SEND_TONE[row.status]}>{t(sendStatusKey(row.status))}</StatusChip>, mobile: 'subtitle' },
    { id: 'brand', header: t('sends.col.brand'), value: (row) => row.brand.name },
    { id: 'campaign', header: t('sends.col.campaign'), value: (row) => row.campaign?.name ?? '', render: (row) => (row.campaign ? <Link href={`/campaigns/${row.campaign.id}?tab=activities`}>{row.campaign.name}</Link> : '–'), desktopOnly: true },
    { id: 'when', header: t('sends.col.when'), value: (row) => row.scheduledAt ?? '', render: (row) => (row.scheduledAt ? formatDateTime(t, row.scheduledAt, row.timeZone || props.timeZone) : '–') },
    { id: 'sent', header: t('sends.col.sent'), value: (row) => row.sent, render: (row) => t('sends.list.sentOf', { sent: formatNumber(row.sent, props.grouping), total: formatNumber(row.total, props.grouping) }), align: 'end' },
  ];
  return (
    <>
      <PageHeader
        linkAs={Link}
        title={t('sends.list.title')}
        breadcrumbs={[{ label: t('campaigns.title'), href: '/campaigns' }, { label: t('sends.list.title') }]}
        actions={
          <>
            <Link className="btn btn-outline" href="/campaigns/sends/reports">
              {t('emailReports.list.title')}
            </Link>
            {props.canSend && (
              <Link className="btn btn-primary" href="/campaigns/sends/new">
                {t('sends.list.new')}
              </Link>
            )}
          </>
        }
      />
      {props.items.length === 0 ? (
        <EmptyState title={t('sends.list.empty')} text={t('sends.list.emptyText')} />
      ) : (
        <DataGrid label={t('sends.list.title')} columns={columns} rows={props.items} rowKey={(row) => row.id} total={props.items.length} />
      )}
    </>
  );
}
