'use client';

import { Button, Card, CheckboxField, Chip, DataGrid, DateField, EmptyState, ErrorState, FilterSelect, type GridColumn, Modal, NoResults, PageHeader, StatusChip, TextField, useToast } from '@whinora/whin-ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { formatNumber, type Grouping } from '@/i18n/format';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';
import { CAMPAIGN_STATUSES, CAMPAIGN_TONE, type CampaignQuery, type CampaignSummary, campaignStatusKey, queryString, type SavedView } from '@/lib/campaigns';
import { CHANNELS, channelKey } from '@/lib/plans';
import { Money } from '../plans/plan-editors';
import { DateRange } from './campaign-record';

type BulkResult = { id: string; ok: boolean; status?: string; code?: string; message?: string };

/** M04-06: the campaign list — search, filters, saved views, export, bulk Pause / Archive, phone cards. */
export function CampaignsList(props: {
  items: CampaignSummary[] | null;
  query: CampaignQuery;
  views: SavedView[];
  plans: { id: string; name: string }[];
  brands: { id: string; name: string }[];
  canEdit: boolean;
  grouping: Grouping;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const { query } = props;
  const [search, setSearch] = useState(query.q ?? '');
  const [selection, setSelection] = useState<string[]>([]);
  const [results, setResults] = useState<BulkResult[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [viewName, setViewName] = useState('');
  const [viewShared, setViewShared] = useState(false);
  const [busy, setBusy] = useState(false);
  const go = (next: CampaignQuery) => router.push(`/campaigns${queryString(next)}`);
  const set = (change: CampaignQuery) => go({ ...query, ...change });
  const filtered = Object.values(query).some(Boolean);
  const current = props.views.find((view) => queryString(view.query) === queryString(query)) ?? null;

  useEffect(() => {
    if (search === (query.q ?? '')) return;
    const timer = window.setTimeout(() => set({ q: search.trim() || undefined }), 350);
    return () => window.clearTimeout(timer);
    // Only the typed text starts a new search.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  const rows = props.items ?? [];
  const owners = [...new Map(rows.map((row) => [row.owner.id, row.owner.name])).entries()];
  const money = (value: string | null, currency: string) => (value === null ? '–' : <Money value={value} currency={currency} grouping={props.grouping} />);
  const name = (id: string) => rows.find((row) => row.id === id)?.name ?? id;

  const columns: GridColumn<CampaignSummary>[] = [
    {
      id: 'name',
      header: t('campaigns.col.name'),
      value: (row) => row.name,
      render: (row) => (
        <span className="contact-name-cell">
          <Link href={`/campaigns/${row.id}`}>
            <bdi>{row.name}</bdi>
          </Link>
          {row.sample && <Chip>{t('campaigns.sample')}</Chip>}
        </span>
      ),
      mobile: 'title',
      pinned: true,
      sortable: true,
    },
    { id: 'status', header: t('campaigns.col.status'), value: (row) => t(campaignStatusKey(row.status)), render: (row) => <StatusChip tone={CAMPAIGN_TONE[row.status]}>{t(campaignStatusKey(row.status))}</StatusChip>, mobile: 'subtitle', sortable: true },
    { id: 'channels', header: t('campaigns.col.channels'), value: (row) => row.channels.map((channel) => t(channelKey(channel))).join(' · '), mobile: true },
    { id: 'dates', header: t('campaigns.col.dates'), value: (row) => row.startsOn ?? '', render: (row) => <DateRange startsOn={row.startsOn} endsOn={row.endsOn} />, sortable: true, desktopOnly: true },
    { id: 'budget', header: t('campaigns.col.budget'), value: (row) => row.budget ?? '', render: (row) => money(row.budget, row.currency), align: 'end', mobile: true, sortable: true },
    {
      id: 'spent',
      header: t('campaigns.col.spent'),
      value: (row) => row.spent ?? '',
      render: (row) => (
        <span className="campaign-figure">
          {money(row.spent, row.currency)}
          {row.spentSource && <span className="campaign-source">{t(row.spentSource === 'activities' ? 'campaigns.source.activities' : 'campaigns.source.budgetLine')}</span>}
        </span>
      ),
      align: 'end',
    },
    {
      id: 'leads',
      header: t('campaigns.col.leads'),
      value: (row) => row.leads ?? '',
      render: (row) =>
        row.leads === null ? (
          <span className="campaign-muted">{t('campaigns.notTracked')}</span>
        ) : (
          <span className="campaign-figure">
            {formatNumber(row.leads, props.grouping)}
            {row.leadsSource && <span className="campaign-source">{t(row.leadsSource === 'activities' ? 'campaigns.source.activities' : 'campaigns.source.leadSource')}</span>}
          </span>
        ),
      align: 'end',
    },
    { id: 'roi', header: t('campaigns.col.roi'), value: (row) => row.roi ?? '', render: (row) => (row.roi === null ? '–' : t('campaigns.percent', { value: row.roi })), align: 'end', mobile: true },
    { id: 'owner', header: t('campaigns.col.owner'), value: (row) => row.owner.name, desktopOnly: true },
    { id: 'brand', header: t('campaigns.col.brand'), value: (row) => row.brandName ?? t('campaigns.allBrands'), hidden: true },
    { id: 'plan', header: t('campaigns.col.plan'), value: (row) => row.planName ?? '', hidden: true },
  ];

  async function bulk(action: 'pause' | 'archive') {
    setBusy(true);
    const result = await api<{ results: BulkResult[] }>('/v1/campaigns/bulk', { method: 'POST', body: { action, ids: selection } });
    setBusy(false);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    setResults(result.data.results);
    setSelection([]);
    router.refresh();
  }

  async function saveView() {
    const result = await api<SavedView>('/v1/campaigns/views', { method: 'POST', body: { name: viewName.trim(), query, shared: props.canEdit && viewShared } });
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    setSaving(false);
    setViewName('');
    toast.show({ tone: 'success', message: t('campaigns.views.saved') });
    router.refresh();
  }

  async function deleteView(id: string) {
    const result = await api(`/v1/campaigns/views/${id}`, { method: 'DELETE' });
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    toast.show({ tone: 'success', message: t('campaigns.views.deleted') });
    go({});
    router.refresh();
  }

  async function exportCsv() {
    try {
      const response = await fetch(`/api/v1/campaigns/export${queryString(query)}`, { cache: 'no-store' });
      if (!response.ok) throw new Error(String(response.status));
      const file = /filename="([^"]+)"/.exec(response.headers.get('content-disposition') ?? '')?.[1] ?? 'campaigns.csv';
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = file;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      toast.show({ tone: 'error', message: t('campaigns.loadFailed') });
    }
  }

  const mine = props.views.filter((view) => view.mine);
  const shared = props.views.filter((view) => !view.mine);
  const savedViews = (
    <div className="campaign-actions">
      <FilterSelect
        label={t('campaigns.views.label')}
        value={current?.id ?? ''}
        options={[{ value: '', label: t('campaigns.views.all') }]}
        groups={[
          ...(mine.length ? [{ label: t('campaigns.views.mine'), options: mine.map((view) => ({ value: view.id, label: view.name })) }] : []),
          ...(shared.length ? [{ label: t('campaigns.views.shared'), options: shared.map((view) => ({ value: view.id, label: view.name })) }] : []),
        ]}
        onChange={(e) => go(props.views.find((view) => view.id === e.target.value)?.query ?? {})}
      />
      {filtered && !current && (
        <Button size="sm" onClick={() => setSaving(true)}>
          {t('campaigns.views.save')}
        </Button>
      )}
      {current?.mine && (
        <Button size="sm" variant="tertiary" icon="delete" onClick={() => void deleteView(current.id)}>
          {t('campaigns.views.delete')}
        </Button>
      )}
    </div>
  );

  return (
    <>
      <PageHeader
        linkAs={Link}
        title={t('campaigns.title')}
        count={props.items?.length}
        subtitle={t('campaigns.subtitle')}
        actions={
          <div className="campaign-actions">
            <Link className="btn btn-outline" href="/campaigns/calendar">
              {t('campaigns.calendarLink')}
            </Link>
            <Link className="btn btn-outline" href="/campaigns/sends">
              {t('sends.list.title')}
            </Link>
            <Link className="btn btn-outline" href="/campaigns/broadcasts">
              {t('broadcasts.list.title')}
            </Link>
            <Link className="btn btn-outline" href="/campaigns/push">
              {t('push.list.title')}
            </Link>
            <Link className="btn btn-outline" href="/campaigns/in-app">
              {t('sending.inapp.title')}
            </Link>
            {props.canEdit && (
              <Link className="btn btn-primary" href="/campaigns/new">
                {t('campaigns.new')}
              </Link>
            )}
          </div>
        }
      />
      <Card className="contacts-card">
        {props.items === null ? (
          <ErrorState title={t('campaigns.loadFailed')} />
        ) : (
          <DataGrid
            label={t('campaigns.title')}
            columns={columns}
            rows={rows}
            rowKey={(row) => row.id}
            rowLabel={(row) => row.name}
            onRowOpen={(row) => router.push(`/campaigns/${row.id}`)}
            search={{ value: search, onChange: setSearch, placeholder: t('campaigns.filter.search') }}
            filters={
              <>
                <FilterSelect
                  label={t('campaigns.filter.status')}
                  value={query.status ?? ''}
                  options={[{ value: '', label: t('campaigns.filter.anyStatus') }, ...CAMPAIGN_STATUSES.map((status) => ({ value: status, label: t(campaignStatusKey(status)) }))]}
                  onChange={(e) => set({ status: e.target.value || undefined })}
                />
                <FilterSelect
                  label={t('campaigns.filter.channel')}
                  value={query.channel ?? ''}
                  options={[{ value: '', label: t('campaigns.filter.anyChannel') }, ...CHANNELS.map((channel) => ({ value: channel, label: t(channelKey(channel)) }))]}
                  onChange={(e) => set({ channel: e.target.value || undefined })}
                />
              </>
            }
            moreFilters={
              <div className="campaign-more-filters">
                <FilterSelect label={t('campaigns.filter.brand')} value={query.brand ?? ''} options={[{ value: '', label: t('campaigns.filter.anyBrand') }, ...props.brands.map((brand) => ({ value: brand.id, label: brand.name }))]} onChange={(e) => set({ brand: e.target.value || undefined })} />
                <FilterSelect label={t('campaigns.filter.plan')} value={query.plan ?? ''} options={[{ value: '', label: t('campaigns.filter.anyPlan') }, ...props.plans.map((plan) => ({ value: plan.id, label: plan.name }))]} onChange={(e) => set({ plan: e.target.value || undefined })} />
                <FilterSelect label={t('campaigns.filter.owner')} value={query.owner ?? ''} options={[{ value: '', label: t('campaigns.filter.anyOwner') }, ...owners.map(([id, owner]) => ({ value: id, label: owner }))]} onChange={(e) => set({ owner: e.target.value || undefined })} />
                <DateField label={t('campaigns.filter.from')} value={query.from ?? ''} onChange={(e) => set({ from: e.target.value || undefined })} />
                <DateField label={t('campaigns.filter.to')} value={query.to ?? ''} onChange={(e) => set({ to: e.target.value || undefined })} />
              </div>
            }
            moreFiltersActive={[query.brand, query.plan, query.owner, query.from, query.to].filter(Boolean).length}
            savedViews={savedViews}
            exportCsv={() => void exportCsv()}
            columnChooser
            selection={props.canEdit ? selection : undefined}
            onSelectionChange={props.canEdit ? setSelection : undefined}
            bulkActions={
              props.canEdit && selection.length > 0 ? (
                <div className="campaign-actions">
                  <span>{t('campaigns.bulk.selected', { n: String(selection.length) })}</span>
                  <Button size="sm" disabled={busy} onClick={() => void bulk('pause')}>
                    {t('campaigns.bulk.pause')}
                  </Button>
                  <Button size="sm" disabled={busy} onClick={() => void bulk('archive')}>
                    {t('campaigns.bulk.archive')}
                  </Button>
                </div>
              ) : undefined
            }
            total={rows.length}
            empty={<EmptyState icon="empty" title={t('campaigns.emptyTitle')} text={t('campaigns.emptyText')} />}
            noResults={filtered ? <NoResults title={t('campaigns.noResults')} clearLabel={t('campaigns.filter.clear')} onClear={() => { setSearch(''); go({}); }} /> : undefined}
          />
        )}
      </Card>
      <Modal
        open={results !== null}
        onClose={() => setResults(null)}
        title={t('campaigns.bulk.resultTitle')}
        footer={
          <Button variant="primary" onClick={() => setResults(null)}>
            {t('campaigns.bulk.close')}
          </Button>
        }
      >
        <ul className="campaign-list">
          {(results ?? []).map((result) => (
            <li key={result.id}>
              <bdi>{name(result.id)}</bdi> ·{' '}
              {result.ok ? (
                <StatusChip tone="success">{t('campaigns.bulk.ok', { status: t(campaignStatusKey(result.status ?? '')) })}</StatusChip>
              ) : (
                <StatusChip tone="error">{result.message ?? result.code ?? ''}</StatusChip>
              )}
            </li>
          ))}
        </ul>
      </Modal>
      <Modal
        open={saving}
        onClose={() => setSaving(false)}
        title={t('campaigns.views.save')}
        footer={
          <Button variant="primary" disabled={!viewName.trim()} onClick={() => void saveView()}>
            {t('campaigns.views.save')}
          </Button>
        }
      >
        <TextField label={t('campaigns.views.name')} value={viewName} maxLength={60} required onChange={(e) => setViewName(e.target.value)} />
        {/* CW5: only people who may edit campaigns share a view with the whole company. */}
        {props.canEdit && <CheckboxField label={t('campaigns.views.shareToggle')} checked={viewShared} onChange={(e) => setViewShared(e.target.checked)} />}
      </Modal>
    </>
  );
}
