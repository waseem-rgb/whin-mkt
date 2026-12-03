'use client';

import { AnalyticsBarChart } from '@/components/analytics/analytics-bits';
import { Amount, Button, buttonClass, Card, DateField, Modal, PageHeader, SelectField, TextField, useToast } from '@whinora/whin-ui';
import Link from 'next/link';
import { useState } from 'react';
import { formatDate } from '@/i18n/dates';
import { amountDigits, type Grouping } from '@/i18n/format';
import { useI18n } from '@/i18n/i18n-provider';
import { type ApiProblem, api, fieldErrors } from '@/lib/api-client';
import type { RoiReport, RoiRow, RoiTable, SourceCost } from '@/lib/site-leads';
import { useSourceLabel } from './lead-bits';

type Filters = { from: string; to: string; brandId: string; by: 'source' | 'campaign' };

export const roiQuery = (filters: Filters) => new URLSearchParams(Object.entries(filters).filter(([, value]) => value) as [string, string][]).toString();

/**
 * M08-10: Leads › Cost per lead & ROI. Per lead source or campaign, for a date range and a brand:
 * leads, MQLs, SQLs, won deals, cost (campaign spend, message costs, typed costs), revenue (won
 * amounts, or WHIN-Finance's paid invoices when it is linked) and ROI. One table per currency —
 * amounts in different currencies are never added together.
 */
export function LeadRoiPage(props: { first: RoiReport; costs: SourceCost[]; grouping: Grouping }) {
  const { t } = useI18n();
  const toast = useToast();
  const sourceLabel = useSourceLabel();
  const [report, setReport] = useState(props.first);
  const [filters, setFilters] = useState<Filters>({ from: props.first.from, to: props.first.to, brandId: props.first.brandId ?? '', by: props.first.by });
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function load(next: Filters) {
    setFilters(next);
    setBusy(true);
    const result = await api<RoiReport>(`/v1/lead-roi?${roiQuery(next)}`);
    setBusy(false);
    setFailed(!result.ok);
    if (result.ok) setReport(result.data);
  }

  /** Downloads the CSV (fetched, so a failure can say so). The API masks names for Viewers and audits it. */
  async function exportCsv() {
    try {
      const response = await fetch(`/api/v1/lead-roi/export.csv?${roiQuery(filters)}`, { cache: 'no-store' });
      if (!response.ok) throw new Error(String(response.status));
      const name = /filename="([^"]+)"/.exec(response.headers.get('content-disposition') ?? '')?.[1] ?? 'lead-roi.csv';
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = name;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      toast.show({ tone: 'error', message: t('roi.exportFailed') });
    }
  }

  // MF-1: without budget:view the API sends no amounts; the page says so, as Home does.
  const moneyVisible = report.moneyVisible !== false;

  const rowLabel = (row: RoiRow) => {
    if (row.key === '_none') return t('roi.noCampaign');
    if (row.key === '_unattributed') return t('roi.unattributed');
    if (row.key === '_total') return t('roi.total');
    return report.by === 'source' ? sourceLabel(row.key) : (row.label ?? row.key);
  };

  return (
    <div className="leads-settings">
      <PageHeader
        title={t('roi.title')}
        subtitle={t('roi.subtitle')}
        actions={
          <>
            <Link className={buttonClass()} href="/leads">
              {t('roi.backToLeads')}
            </Link>
            <Button icon="export" onClick={() => void exportCsv()}>
              {t('roi.export')}
            </Button>
          </>
        }
      />
      <Card title={t('roi.filters')}>
        <div className="leads-grid">
          <DateField label={t('roi.from')} value={filters.from} onChange={(event) => void load({ ...filters, from: event.target.value })} />
          <DateField label={t('roi.to')} value={filters.to} onChange={(event) => void load({ ...filters, to: event.target.value })} />
          <SelectField label={t('roi.brand')} value={filters.brandId} options={[{ value: '', label: t('roi.allBrands') }, ...report.brands.map((brand) => ({ value: brand.id, label: brand.name }))]} onChange={(event) => void load({ ...filters, brandId: event.target.value })} />
          <SelectField
            label={t('roi.by')}
            value={filters.by}
            options={[
              { value: 'source', label: t('roi.bySource') },
              { value: 'campaign', label: t('roi.byCampaign') },
            ]}
            onChange={(event) => void load({ ...filters, by: event.target.value as Filters['by'] })}
          />
        </div>
        <p className="muted" role="status" aria-live="polite">
          {busy ? t('roi.loading') : t('roi.cohort', { zone: report.timeZone })}
        </p>
        {failed && (
          <p className="field-error" role="alert">
            {t('roi.failed')}
          </p>
        )}
        <p className="muted">{report.revenueSource === 'finance' ? t('roi.revenueFinance') : t('roi.revenueMkt')}</p>
        {report.financeNote && <p className="field-error">{t('roi.financeUnavailable')}</p>}
        {report.wonWithoutAmount > 0 && <p className="muted">{t('roi.wonWithoutAmount', { count: report.wonWithoutAmount })}</p>}
        {report.countsAllCurrencies && <p className="muted">{t('roi.countsAllCurrencies')}</p>}
        {!moneyVisible && <p className="muted">{t('home.figures.noMoney')}</p>}
      </Card>

      {report.tables.map((table) => (
        <RoiTableCard key={table.currency} table={table} rowLabel={rowLabel} grouping={props.grouping} by={report.by} moneyVisible={moneyVisible} />
      ))}

      {moneyVisible && <Costs initial={props.costs} report={report} grouping={props.grouping} onChanged={() => void load(filters)} />}

      <Card title={t('roi.wonDeals')}>
        {report.wonDeals.length === 0 ? (
          <p className="muted">{t('roi.noWonDeals')}</p>
        ) : (
          <table className="leads-calls">
            <thead>
              <tr>
                <th scope="col">{t('roi.col.lead')}</th>
                <th scope="col">{t('roi.col.source')}</th>
                <th scope="col">{t('roi.col.created')}</th>
                {moneyVisible && <th scope="col">{t('roi.col.amount')}</th>}
              </tr>
            </thead>
            <tbody>
              {report.wonDeals.map((deal) => (
                <tr key={deal.id}>
                  <td>
                    <Link href={`/leads/${deal.id}`}>
                      <bdi>{deal.name}</bdi>
                    </Link>
                  </td>
                  <td>{sourceLabel(deal.source)}</td>
                  <td>{formatDate(t, deal.at, report.timeZone)}</td>
                  {moneyVisible && <td>{deal.amount && deal.currency ? <Amount value={amountDigits(deal.amount, deal.currency, props.grouping)} currency={deal.currency} /> : t('roi.noAmount')}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}

function RoiTableCard(props: { table: RoiTable; rowLabel: (row: RoiRow) => string; grouping: Grouping; by: 'source' | 'campaign'; moneyVisible: boolean }) {
  const { t } = useI18n();
  const { table } = props;
  const show = props.moneyVisible;
  const chart = show ? table.chart : null;
  const money = (value: string | null | undefined) => (value == null ? '—' : <Amount value={amountDigits(value, table.currency, props.grouping)} currency={table.currency} showCurrency={false} />);
  const roi = (value: string | null | undefined) => (value == null ? '—' : t('roi.percent', { value }));
  const rows = [...table.rows, table.total];
  return (
    <Card title={t('roi.tableTitle', { currency: table.currency })}>
      <div className="roi-scroll">
        <table className="roi-table">
          <caption className="sr-only">{t('roi.tableTitle', { currency: table.currency })}</caption>
          <thead>
            <tr>
              <th scope="col">{props.by === 'source' ? t('roi.col.source') : t('roi.col.campaign')}</th>
              <th scope="col">{t('roi.col.leads')}</th>
              <th scope="col">{t('roi.col.mqls')}</th>
              <th scope="col">{t('roi.col.sqls')}</th>
              <th scope="col">{t('roi.col.won')}</th>
              <th scope="col">{t('roi.col.sqlRate')}</th>
              {show && (
                <>
                  <th scope="col">{t('roi.col.cost', { currency: table.currency })}</th>
                  <th scope="col">{t('roi.col.perLead')}</th>
                  <th scope="col">{t('roi.col.perMql')}</th>
                  <th scope="col">{t('roi.col.perSql')}</th>
                  <th scope="col">{t('roi.col.perWon')}</th>
                  <th scope="col">{t('roi.col.revenue', { currency: table.currency })}</th>
                  <th scope="col">{t('roi.col.roi')}</th>
                </>
              )}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.key} className={row.key === '_total' ? 'roi-total' : undefined}>
                <th scope="row">{props.rowLabel(row)}</th>
                <td>{row.leads}</td>
                <td>{row.mqls}</td>
                <td>{row.sqls}</td>
                <td>{row.won}</td>
                <td>{row.sqlRate === null ? '—' : t('roi.percent', { value: row.sqlRate })}</td>
                {show && (
                  <>
                    <td>{money(row.cost)}</td>
                    <td>{money(row.costPerLead)}</td>
                    <td>{money(row.costPerMql)}</td>
                    <td>{money(row.costPerSql)}</td>
                    <td>{money(row.costPerWon)}</td>
                    <td>{money(row.revenue)}</td>
                    <td>{roi(row.roi)}</td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!show ? null : chart && chart.items.length > 0 ? (
        <AnalyticsBarChart
          label={t('roi.chartLabel', { currency: table.currency })}
          tableLabel={props.by === 'source' ? t('roi.col.source') : t('roi.col.campaign')}
          categories={chart.items.map((item) => ({ id: item.key, label: props.rowLabel({ key: item.key, label: item.label } as RoiRow) }))}
          series={[
            { id: 'cost', label: t('roi.chartCost'), tone: 'accent', points: chart.items.map((item) => ({ level: item.costLevel, valueText: `${table.currency} ${amountDigits(item.cost, table.currency, props.grouping)}` })) },
            { id: 'revenue', label: t('roi.chartRevenue'), tone: 'brand', points: chart.items.map((item) => ({ level: item.revenueLevel, valueText: `${table.currency} ${amountDigits(item.revenue, table.currency, props.grouping)}` })) },
          ]}
          highText={`${table.currency} ${amountDigits(chart.max, table.currency, props.grouping)}`}
          lowText={`${table.currency} 0`}
        />
      ) : (
        <p className="muted">{t('roi.noChart')}</p>
      )}
    </Card>
  );
}

const thisMonth = () => new Date().toISOString().slice(0, 7);

/** Costs typed per lead source and month (subscriptions, listing fees). budget:edit adds, changes, removes; audited. */
function Costs(props: { initial: SourceCost[]; report: RoiReport; grouping: Grouping; onChanged: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const sourceLabel = useSourceLabel();
  const { report } = props;
  const [items, setItems] = useState(props.initial);
  const [editing, setEditing] = useState<SourceCost | null>(null);
  const [open, setOpen] = useState(false);
  const blank = { brandId: report.brands[0]?.id ?? '', source: report.sources[0] ?? 'manual', month: thisMonth(), amount: '', currency: report.companyCurrency, note: '' };
  const [draft, setDraft] = useState(blank);
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const errors = fieldErrors(problem);

  async function reload() {
    const result = await api<{ items: SourceCost[] }>('/v1/lead-roi/costs');
    if (result.ok) setItems(result.data.items);
    props.onChanged();
  }

  function start(item: SourceCost | null) {
    setEditing(item);
    setProblem(null);
    setDraft(item ? { brandId: item.brand.id, source: item.source, month: item.month, amount: item.amount, currency: item.currency, note: item.note } : blank);
    setOpen(true);
  }

  async function save() {
    setBusy('save');
    setProblem(null);
    const { brandId, ...rest } = draft;
    const result = editing ? await api(`/v1/lead-roi/costs/${editing.id}`, { method: 'PUT', body: rest }) : await api('/v1/lead-roi/costs', { method: 'POST', body: { brandId, ...rest } });
    setBusy(null);
    if (!result.ok) {
      setProblem(result.problem);
      if (!result.problem.fields.length) toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    setOpen(false);
    toast.show({ tone: 'success', message: t('roi.costSaved') });
    await reload();
  }

  async function remove(item: SourceCost) {
    setBusy(item.id);
    const result = await api(`/v1/lead-roi/costs/${item.id}`, { method: 'PUT', body: { removed: true } });
    setBusy(null);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    toast.show({ tone: 'success', message: t('roi.costRemoved') });
    await reload();
  }

  return (
    <Card title={t('roi.costsTitle')}>
      <p className="muted">{t('roi.costsHelp')}</p>
      {items.length === 0 ? (
        <p className="muted">{t('roi.noCosts')}</p>
      ) : (
        <table className="leads-calls">
          <thead>
            <tr>
              <th scope="col">{t('roi.col.month')}</th>
              <th scope="col">{t('roi.brand')}</th>
              <th scope="col">{t('roi.col.source')}</th>
              <th scope="col">{t('roi.col.amount')}</th>
              <th scope="col">{t('roi.col.note')}</th>
              {report.canEditCosts && <th scope="col">{t('roi.col.actions')}</th>}
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <tr key={item.id}>
                <td className="ltr">{item.month}</td>
                <td>{item.brand.name}</td>
                <td>{sourceLabel(item.source)}</td>
                <td>
                  <Amount value={amountDigits(item.amount, item.currency, props.grouping)} currency={item.currency} />
                </td>
                <td>{item.note || '—'}</td>
                {report.canEditCosts && (
                  <td>
                    <div className="leads-source-actions">
                      <Button size="sm" icon="edit" onClick={() => start(item)}>
                        {t('roi.edit')}
                      </Button>
                      <Button size="sm" icon="delete" loading={busy === item.id} onClick={() => void remove(item)}>
                        {t('roi.remove')}
                      </Button>
                    </div>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {report.canEditCosts && report.brands.length > 0 && (
        <Button icon="add" onClick={() => start(null)}>
          {t('roi.addCost')}
        </Button>
      )}
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={editing ? t('roi.editCost') : t('roi.addCost')}
        footer={
          <>
            <Button onClick={() => setOpen(false)}>{t('roi.cancel')}</Button>
            <Button variant="primary" loading={busy === 'save'} onClick={() => void save()}>
              {t('roi.save')}
            </Button>
          </>
        }
      >
        <div className="leads-stack">
          <SelectField label={t('roi.brand')} required disabled={editing !== null} error={errors.brandId} value={draft.brandId} options={report.brands.map((brand) => ({ value: brand.id, label: brand.name }))} onChange={(event) => setDraft({ ...draft, brandId: event.target.value })} />
          <SelectField label={t('roi.col.source')} required error={errors.source} value={draft.source} options={report.sources.map((source) => ({ value: source, label: sourceLabel(source) }))} onChange={(event) => setDraft({ ...draft, source: event.target.value })} />
          <TextField label={t('roi.col.month')} required type="month" dir="ltr" error={errors.month} value={draft.month} onChange={(event) => setDraft({ ...draft, month: event.target.value })} />
          <TextField label={t('roi.col.amount')} required inputMode="decimal" dir="ltr" error={errors.amount} value={draft.amount} onChange={(event) => setDraft({ ...draft, amount: event.target.value })} />
          <TextField label={t('roi.currency')} required dir="ltr" maxLength={3} error={errors.currency} value={draft.currency} onChange={(event) => setDraft({ ...draft, currency: event.target.value.toUpperCase() })} />
          <TextField label={t('roi.col.note')} maxLength={300} error={errors.note} value={draft.note} onChange={(event) => setDraft({ ...draft, note: event.target.value })} />
        </div>
      </Modal>
    </Card>
  );
}
