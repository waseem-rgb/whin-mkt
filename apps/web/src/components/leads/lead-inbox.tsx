'use client';

import { Button, buttonClass, DataGrid, DateField, EmptyState, ErrorState, FilterSelect, KpiCard, KpiStrip, NoResults, PageHeader, SelectField, SupportBanner, TextField, useToast } from '@whinora/whin-ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { formatDateTime } from '@/i18n/dates';
import type { MessageKey } from '@/i18n/catalogue';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';
import { COLUMNS, type LeadItem, type LeadList, type PipelineSettings, keyPart } from '@/lib/leads';
import { AddLeadDialog } from './add-lead';
import { CsvUpload } from './csv-upload';
import { AiLine, ColumnChip, SlaTimer, useSourceLabel } from './lead-bits';
import { QualityChip, qualityLabel } from './quality-bits';

export type InboxFilters = { brandId: string; source: string; status: string; ownerId: string; sla: string; grade: string; minScore: string; campaignId: string; from: string; to: string; q: string };
const EMPTY: InboxFilters = { brandId: '', source: '', status: '', ownerId: '', sla: '', grade: '', minScore: '', campaignId: '', from: '', to: '', q: '' };

function pathOf(filters: InboxFilters) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) if (value) params.set(key, value);
  const text = params.toString();
  return `/v1/leads${text ? `?${text}` : ''}`;
}

/**
 * M08-09: one lead inbox for every source. Filters (source, status, owner, score, brand, campaign,
 * date, SLA), assign one or many, the SLA timer, and the Lead agent's one-line summary (need,
 * budget, urgency) in the reader's language. Names and numbers are masked without contacts:view.
 */
export function LeadInbox(props: {
  initial: LeadList;
  settings: PipelineSettings;
  campaigns: { id: string; name: string }[];
  canAi: boolean;
  /** M08-10: analytics:view opens Cost per lead & ROI. */
  canRoi?: boolean;
  /** M18-03: sources that brought leads in 90 days without a passport. */
  passportsMissing?: number;
  /** M18-04: leads waiting for consent proof. */
  proofsPending?: number;
  /** M18-07: doubtful leads waiting for a person. */
  qualityPending?: number;
  timeZone: string;
}) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const sourceLabel = useSourceLabel();
  const [filters, setFilters] = useState<InboxFilters>(EMPTY);
  const [list, setList] = useState<LeadList>(props.initial);
  const [failed, setFailed] = useState(false);
  const [selection, setSelection] = useState<string[]>([]);
  const [bulkOwner, setBulkOwner] = useState('');
  const [busy, setBusy] = useState(false);
  const [linesLoading, setLinesLoading] = useState(false);
  const [csvOpen, setCsvOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const asked = useRef(new Set<string>());
  const first = useRef(true);

  const load = useCallback(async (next: InboxFilters) => {
    const result = await api<LeadList>(pathOf(next));
    if (!result.ok) {
      setFailed(true);
      return;
    }
    setFailed(false);
    setList(result.data);
    setSelection([]);
  }, []);

  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    void load(filters);
  }, [filters, load]);

  // The one-line summaries the visible leads have not got yet (at most 25 a call, each lead once).
  useEffect(() => {
    if (!props.canAi) return;
    const missing = list.items.filter((item) => !item.line && !asked.current.has(item.id)).slice(0, 25);
    if (!missing.length) return;
    for (const item of missing) asked.current.add(item.id);
    setLinesLoading(true);
    void api<{ items: Record<string, NonNullable<LeadItem['line']>> }>('/v1/leads/lines', { method: 'POST', body: { ids: missing.map((item) => item.id), language: locale } }).then((result) => {
      setLinesLoading(false);
      if (!result.ok) return;
      setList((current) => ({ ...current, items: current.items.map((item) => (result.data.items[item.id] ? { ...item, line: result.data.items[item.id]! } : item)) }));
    });
  }, [list.items, props.canAi, locale]);

  const set = (change: Partial<InboxFilters>) => setFilters((current) => ({ ...current, ...change }));

  async function bulkAssign() {
    if (!bulkOwner || !selection.length) return;
    setBusy(true);
    const result = await api<{ assigned: number }>('/v1/leads/assign', { method: 'POST', body: { ids: selection, ownerId: bulkOwner } });
    setBusy(false);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message || t('leads.failed') });
      return;
    }
    toast.show({ tone: 'success', message: t('leads.assigned', { count: result.data.assigned }) });
    await load(filters);
  }

  const people = props.settings.members.map((member) => ({ value: member.id, label: member.name }));
  const activeFilters = Object.entries(filters).filter(([key, value]) => value && key !== 'q').length;
  const header = (
    <PageHeader
      title={t('leads.title')}
      subtitle={t('leads.subtitle')}
      count={list.items.length}
      actions={
        <>
          {list.canEdit && (
            <Button variant="primary" icon="add" onClick={() => setAddOpen(true)}>
              {t('leads.add.open')}
            </Button>
          )}
          <Link className={buttonClass()} href="/leads/board">
            {t('leads.board.open')}
          </Link>
          <Link className={buttonClass()} href="/leads/find">
            {t('prospects.finder.open')}
          </Link>
          <Link className={buttonClass()} href="/leads/prospects">
            {t('prospects.list.open')}
          </Link>
          <Link className={buttonClass()} href="/leads/quality">
            {(props.qualityPending ?? 0) > 0 ? t('qualityReview.openCount', { count: props.qualityPending ?? 0 }) : t('qualityReview.open')}
          </Link>
          <Link className={buttonClass()} href="/leads/sources">
            {t('passports.open')}
          </Link>
          {(props.proofsPending ?? 0) > 0 && (
            <Link className={buttonClass()} href="/leads/proofs">
              {t('proofs.openCount', { count: props.proofsPending ?? 0 })}
            </Link>
          )}
          {props.canRoi && (
            <Link className={buttonClass()} href="/leads/roi">
              {t('leads.roi.open')}
            </Link>
          )}
          {list.canEdit && (
            <Button icon="upload" onClick={() => setCsvOpen(true)}>
              {t('leads.csv.open')}
            </Button>
          )}
          <Link className={buttonClass()} href="/settings/lead-pipeline">
            {t('leads.settings.open')}
          </Link>
        </>
      }
    />
  );

  return (
    <div className="leads-page">
      {header}
      <KpiStrip label={t('leads.kpi.label')}>
        <KpiCard label={t('leads.kpi.open')} value={list.counts.open} />
        <KpiCard label={t('leads.kpi.breached')} value={list.counts.breached} />
        <KpiCard label={t('leads.kpi.mine')} value={list.counts.mine} />
        <KpiCard label={t('leads.kpi.unassigned')} value={list.counts.unassigned} />
      </KpiStrip>
      {(props.passportsMissing ?? 0) > 0 && (
        <SupportBanner
          tone="warning"
          title={t('passports.missingTitle')}
          text={t('passports.missingText', { count: props.passportsMissing ?? 0 })}
          action={
            <Link className={buttonClass()} href="/leads/sources">
              {t('passports.open')}
            </Link>
          }
        />
      )}
      {list.masked && <p className="muted">{t('leads.masked')}</p>}
      {failed ? (
        <ErrorState title={t('leads.failed')} />
      ) : props.initial.items.length === 0 && activeFilters === 0 && !filters.q ? (
        <EmptyState title={t('leads.emptyTitle')} text={t('leads.emptyText')} />
      ) : (
        <DataGrid
          label={t('leads.title')}
          rows={list.items}
          rowKey={(row) => row.id}
          onRowOpen={(row) => router.push(`/leads/${row.id}`)}
          selection={list.canEdit ? selection : undefined}
          onSelectionChange={list.canEdit ? setSelection : undefined}
          bulkActions={
            <span className="leads-bulk">
              <FilterSelect label={t('leads.bulk.owner')} placeholder={t('leads.bulk.choose')} value={bulkOwner} options={people} onChange={(event) => setBulkOwner(event.target.value)} />
              <Button variant="primary" loading={busy} disabled={!bulkOwner} onClick={() => void bulkAssign()}>
                {t('leads.bulk.assign', { count: selection.length })}
              </Button>
            </span>
          }
          search={list.masked ? undefined : { value: filters.q, onChange: (q) => set({ q }), placeholder: t('leads.search') }}
          filters={
            <>
              <FilterSelect label={t('leads.filter.status')} placeholder={t('leads.filter.anyStatus')} value={filters.status} options={[{ value: 'open', label: t('leads.filter.open') }, ...COLUMNS.map((column) => ({ value: column, label: t(`leads.column.${keyPart(column)}` as MessageKey) }))]} onChange={(event) => set({ status: event.target.value })} />
              <FilterSelect label={t('leads.filter.source')} placeholder={t('leads.filter.anySource')} value={filters.source} options={props.settings.sources.map((source) => ({ value: source, label: sourceLabel(source) }))} onChange={(event) => set({ source: event.target.value })} />
              <FilterSelect label={t('leads.filter.owner')} placeholder={t('leads.filter.anyOwner')} value={filters.ownerId} options={[{ value: 'me', label: t('leads.filter.me') }, { value: 'none', label: t('leads.filter.unassigned') }, ...people]} onChange={(event) => set({ ownerId: event.target.value })} />
            </>
          }
          moreFiltersActive={[filters.brandId, filters.sla, filters.grade, filters.minScore, filters.campaignId, filters.from, filters.to].filter(Boolean).length}
          moreFilters={
            <div className="leads-more-filters">
              <SelectField label={t('leads.filter.brand')} value={filters.brandId} options={[{ value: '', label: t('leads.filter.anyBrand') }, ...props.settings.brands.map((brand) => ({ value: brand.id, label: brand.name }))]} onChange={(event) => set({ brandId: event.target.value })} />
              <SelectField label={t('leads.filter.sla')} value={filters.sla} options={[{ value: '', label: t('leads.filter.anySla') }, { value: 'breached', label: t('leads.filter.slaBreached') }, { value: 'running', label: t('leads.filter.slaRunning') }]} onChange={(event) => set({ sla: event.target.value })} />
              <SelectField label={t('quality.filter')} value={filters.grade} options={[{ value: '', label: t('quality.anyGrade') }, ...(['A', 'B', 'C', 'D'] as const).map((grade) => ({ value: grade, label: t(`quality.grade.${grade.toLowerCase() as 'a' | 'b' | 'c' | 'd'}`) }))]} onChange={(event) => set({ grade: event.target.value })} />
              <TextField label={t('leads.filter.minScore')} inputMode="numeric" value={filters.minScore} onChange={(event) => set({ minScore: event.target.value.replace(/[^0-9]/g, '') })} />
              <SelectField label={t('leads.filter.campaign')} value={filters.campaignId} options={[{ value: '', label: t('leads.filter.anyCampaign') }, ...props.campaigns.map((campaign) => ({ value: campaign.id, label: campaign.name }))]} onChange={(event) => set({ campaignId: event.target.value })} />
              <DateField label={t('leads.filter.from')} value={filters.from} onChange={(event) => set({ from: event.target.value })} />
              <DateField label={t('leads.filter.to')} value={filters.to} onChange={(event) => set({ to: event.target.value })} />
              <Button onClick={() => setFilters(EMPTY)}>{t('leads.filter.clear')}</Button>
            </div>
          }
          noResults={<NoResults title={t('leads.noResults')} clearLabel={t('leads.filter.clear')} onClear={() => setFilters(EMPTY)} />}
          columns={[
            {
              id: 'name',
              header: t('leads.col.lead'),
              value: (row) => row.contact?.name || row.title,
              render: (row) => (
                <span className="lead-cell-name">
                  <Link href={`/leads/${row.id}`}>
                    <bdi>{row.contact?.name || row.title}</bdi>
                  </Link>
                  <span className="muted" dir="ltr">
                    {row.contact?.email ?? row.contact?.phone ?? ''}
                  </span>
                </span>
              ),
              mobile: 'title',
              sortable: true,
            },
            { id: 'line', header: t('leads.col.line'), value: (row) => row.line?.text ?? '', render: (row) => <AiLine line={row.line} loading={linesLoading} />, mobile: true },
            { id: 'status', header: t('leads.col.status'), value: (row) => t(`leads.column.${keyPart(row.column)}` as MessageKey), render: (row) => <ColumnChip column={row.column} />, mobile: 'subtitle' },
            { id: 'sla', header: t('leads.col.sla'), value: (row) => row.sla.dueAt ?? '', render: (row) => <SlaTimer sla={row.sla} />, mobile: true, sortable: true },
            { id: 'owner', header: t('leads.col.owner'), value: (row) => row.owner?.name ?? t('leads.unassigned') },
            { id: 'quality', header: t('quality.col'), value: (row) => qualityLabel(t, row.quality), render: (row) => <QualityChip quality={row.quality} />, mobile: true },
            { id: 'score', header: t('leads.col.score'), value: (row) => row.score, align: 'end', sortable: true },
            { id: 'source', header: t('leads.col.source'), value: (row) => sourceLabel(row.source), desktopOnly: true },
            { id: 'brand', header: t('leads.col.brand'), value: (row) => row.brand.name, desktopOnly: true },
            { id: 'campaign', header: t('leads.col.campaign'), value: (row) => row.campaign?.name ?? '', desktopOnly: true },
            { id: 'created', header: t('leads.col.created'), value: (row) => formatDateTime(t, row.createdAt, props.timeZone), desktopOnly: true },
          ]}
        />
      )}
      {list.more && <p className="muted">{t('leads.more')}</p>}
      {addOpen && (
        <AddLeadDialog
          brands={props.settings.brands}
          members={props.settings.members}
          onClose={() => setAddOpen(false)}
          onDone={(leadId) => {
            setAddOpen(false);
            toast.show({ tone: 'success', message: t('leads.add.done') });
            router.push(`/leads/${leadId}`);
          }}
        />
      )}
      <CsvUpload
        open={csvOpen}
        brands={props.settings.brands}
        onClose={() => setCsvOpen(false)}
        onDone={() => {
          setCsvOpen(false);
          void load(filters);
        }}
      />
    </div>
  );
}
