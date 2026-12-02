'use client';

import { Amount, CheckboxField, DataGrid, DateField, EmptyState, FilterSelect, type GridColumn, PageHeader, StatusChip } from '@whinora/whin-ui';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { formatDateTime } from '@/i18n/dates';
import { amountDigits, formatNumber, type Grouping } from '@/i18n/format';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';
import { type CurrencyTotal, type ReportList, type ReportRow, reportQuery } from '@/lib/email-reports';
import { SEND_TONE, type SendStatus, sendStatusKey } from '@/lib/sends';

/** "12.3%" (one decimal, the company's digit grouping), or a dash when there is nothing to divide by. */
export function percent(grouping: Grouping, value: string | null): string {
  return value === null ? '–' : `${formatNumber(Number(value), grouping, 1)}%`;
}

/** Revenue per currency, one line each (currencies are never added together). */
export function RevenueCell(props: { totals: CurrencyTotal[]; grouping: Grouping; perRecipient?: boolean }) {
  if (!props.totals.length) return <>–</>;
  return (
    <span className="report-money">
      {props.totals.map((total) => {
        const value = props.perRecipient ? total.perRecipient : total.revenue;
        return value === null ? null : <Amount key={total.currency} value={amountDigits(value, total.currency, props.grouping)} currency={total.currency} />;
      })}
    </span>
  );
}

type Filters = { brandId: string; campaignId: string; from: string; to: string; mpp: boolean };

/** Campaigns › Email sends › Email reports: every send that started, with its headline figures. */
export function EmailReportList(props: { first: ReportList; timeZone: string; grouping: Grouping }) {
  const { t } = useI18n();
  const [data, setData] = useState(props.first);
  const [filters, setFilters] = useState<Filters>({
    brandId: props.first.filters.brandId ?? '',
    campaignId: props.first.filters.campaignId ?? '',
    from: props.first.filters.from ?? '',
    to: props.first.filters.to ?? '',
    mpp: props.first.includeMpp,
  });
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    let live = true;
    const query = reportQuery(filters);
    void api<ReportList>(`/v1/email/reports${query}`).then((result) => {
      if (live && result.ok) setData(result.data);
    });
    window.history.replaceState(null, '', `/campaigns/sends/reports${query}`);
    return () => {
      live = false;
    };
  }, [filters]);
  const n = (value: number) => formatNumber(value, props.grouping);
  const mppQuery = filters.mpp ? '?mpp=include' : '';
  const columns: GridColumn<ReportRow>[] = [
    { id: 'name', header: t('emailReports.col.send'), value: (row) => row.name, render: (row) => <Link href={`/campaigns/sends/${row.id}/report${mppQuery}`}>{row.name}</Link>, mobile: 'title', pinned: true },
    { id: 'status', header: t('sends.col.status'), value: (row) => row.status, render: (row) => <StatusChip tone={SEND_TONE[row.status as SendStatus] ?? 'neutral'}>{t(sendStatusKey(row.status))}</StatusChip>, mobile: 'subtitle' },
    { id: 'brand', header: t('sends.col.brand'), value: (row) => row.brand.name, desktopOnly: true },
    { id: 'campaign', header: t('sends.col.campaign'), value: (row) => row.campaign?.name ?? '', render: (row) => row.campaign?.name ?? '–', desktopOnly: true },
    { id: 'started', header: t('emailReports.col.started'), value: (row) => row.startedAt ?? '', render: (row) => (row.startedAt ? formatDateTime(t, row.startedAt, row.timeZone || props.timeZone) : '–'), desktopOnly: true },
    { id: 'sent', header: t('emailReports.sent'), value: (row) => row.counts.sent, render: (row) => n(row.counts.sent), align: 'end' },
    { id: 'delivered', header: t('emailReports.delivered'), value: (row) => row.counts.delivered, render: (row) => `${n(row.counts.delivered)} · ${percent(props.grouping, row.rates.delivery)}`, align: 'end', desktopOnly: true },
    { id: 'opened', header: t('emailReports.opened'), value: (row) => row.counts.opened, render: (row) => `${n(row.counts.opened)} · ${percent(props.grouping, row.rates.open)}`, align: 'end', mobile: true },
    { id: 'clicked', header: t('emailReports.clicked'), value: (row) => row.counts.clicked, render: (row) => `${n(row.counts.clicked)} · ${percent(props.grouping, row.rates.click)}`, align: 'end', mobile: true },
    { id: 'unsubscribed', header: t('emailReports.unsubscribed'), value: (row) => row.counts.unsubscribed, render: (row) => n(row.counts.unsubscribed), align: 'end', desktopOnly: true },
    { id: 'revenue', header: t('emailReports.revenue'), value: (row) => row.revenue.currencies.map((total) => `${total.currency} ${total.revenue}`).join(' · '), render: (row) => <RevenueCell totals={row.revenue.currencies} grouping={props.grouping} />, align: 'end', mobile: true },
  ];
  const set = (change: Partial<Filters>) => setFilters((current) => ({ ...current, ...change }));
  return (
    <>
      <PageHeader
        linkAs={Link}
        title={t('emailReports.list.title')}
        breadcrumbs={[{ label: t('campaigns.title'), href: '/campaigns' }, { label: t('sends.list.title'), href: '/campaigns/sends' }, { label: t('emailReports.list.title') }]}
      />
      <div className="report-intro">
        <p className="send-muted">{t('emailReports.list.intro')}</p>
        <CheckboxField label={t('emailReports.mpp.include')} checked={filters.mpp} onChange={(e) => set({ mpp: e.target.checked })} />
      </div>
      <DataGrid
        label={t('emailReports.list.title')}
        columns={columns}
        rows={data.items}
        rowKey={(row) => row.id}
        total={data.items.length}
        exportCsv
        csvFileName="email-reports.csv"
        filters={
          <>
            <FilterSelect label={t('sends.col.brand')} value={filters.brandId} onChange={(e) => set({ brandId: e.target.value })} options={[{ value: '', label: t('emailReports.filter.allBrands') }, ...data.brands.map((brand) => ({ value: brand.id, label: brand.name }))]} />
            <FilterSelect label={t('sends.col.campaign')} value={filters.campaignId} onChange={(e) => set({ campaignId: e.target.value })} options={[{ value: '', label: t('emailReports.filter.allCampaigns') }, ...data.campaigns.map((campaign) => ({ value: campaign.id, label: campaign.name }))]} />
          </>
        }
        moreFilters={
          <div className="report-dates">
            <DateField label={t('emailReports.filter.from')} value={filters.from} onChange={(e) => set({ from: e.target.value })} />
            <DateField label={t('emailReports.filter.to')} value={filters.to} onChange={(e) => set({ to: e.target.value })} />
          </div>
        }
        moreFiltersActive={(filters.from ? 1 : 0) + (filters.to ? 1 : 0)}
      />
      {data.items.length === 0 && <EmptyState title={t('emailReports.list.empty')} text={t('emailReports.list.emptyText')} />}
    </>
  );
}
