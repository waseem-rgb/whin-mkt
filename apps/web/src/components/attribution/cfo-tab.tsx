'use client';

import { Button, Card, DataGrid, EmptyState, type GridColumn, KpiCard, KpiStrip, TextField, useToast } from '@whinora/whin-ui';
import { useCallback, useEffect, useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDateTime } from '@/i18n/dates';
import { formatMoney } from '@/i18n/format';
import { useI18n } from '@/i18n/i18n-provider';
import { downloadCsv } from '@/lib/analytics';
import { api } from '@/lib/api-client';
import type { CfoPreview, CfoReport, CfoSaved, CostRow } from '@/lib/attribution';
import type { MeasureProps } from './measure-home';
import { useChannelName } from './measure-bits';

/**
 * M28-07: the one-click CFO report: spend, revenue (WHIN-Finance's when linked), ROAS, CAC, payback,
 * the mix model's channel ROI and the lift tests that ended. Print it, export CSV or keep a copy.
 */
export function CfoTab(props: MeasureProps) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const channelName = useChannelName();
  const [range, setRange] = useState<{ from: string; to: string } | null>(null);
  const [data, setData] = useState<CfoPreview | null>(null);
  const [opened, setOpened] = useState<(CfoSaved & { report: CfoReport; canDelete: boolean }) | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const allowed = props.canMoney && props.allBrands;
  const number = (value: number) => new Intl.NumberFormat(locale).format(value);

  const load = useCallback(async (wanted: { from: string; to: string } | null) => {
    const result = await api<CfoPreview>(`/v1/attribution/cfo${wanted ? `?from=${wanted.from}&to=${wanted.to}` : ''}`);
    if (!result.ok) return setFailed(result.problem.message);
    setFailed(null);
    setData(result.data);
    setRange({ from: result.data.report.from, to: result.data.report.to });
  }, []);
  useEffect(() => {
    if (allowed) void load(null);
  }, [allowed, load]);

  if (!allowed) return <EmptyState title={t('attribution.cfo.noAccess')} text={t('attribution.mix.noAccessHelp')} />;
  if (failed && !data) return <EmptyState title={t('attribution.cfo.failed')} text={failed} />;
  if (!data || !range) return <p className="muted">{t('analytics.loading')}</p>;
  const report = opened?.report ?? data.report;
  const money = (value: string | null) => (value === null ? '–' : formatMoney(value, report.currency, props.grouping));
  const percent = (value: number) => `${(value * 100).toFixed(1)}%`;

  async function open(id: string) {
    const result = await api<CfoSaved & { report: CfoReport; canDelete: boolean }>(`/v1/attribution/cfo/reports/${id}`);
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message });
    setOpened(result.data);
  }

  async function save() {
    if (!range) return;
    setBusy(true);
    const result = await api<CfoSaved>('/v1/attribution/cfo/reports', { method: 'POST', body: { title: title.trim(), from: range.from, to: range.to } });
    setBusy(false);
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.fields[0]?.message ?? result.problem.message });
    toast.show({ tone: 'success', message: t('attribution.cfo.saved') });
    setTitle('');
    await load(range);
  }

  async function remove() {
    if (!opened) return;
    setBusy(true);
    const result = await api(`/v1/attribution/cfo/reports/${opened.id}`, { method: 'DELETE' });
    setBusy(false);
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message });
    toast.show({ tone: 'success', message: t('attribution.cfo.deleted') });
    setOpened(null);
    await load(range);
  }

  async function exportCsv() {
    const path = opened ? `/v1/attribution/cfo/export.csv?reportId=${opened.id}` : `/v1/attribution/cfo/export.csv?from=${report.from}&to=${report.to}`;
    if (!(await downloadCsv(path, `cfo-report-${report.from}-${report.to}.csv`))) toast.show({ tone: 'error', message: t('analytics.exportFailed') });
  }

  const head = report.headline;
  const columns: GridColumn<CostRow>[] = [
    { id: 'channel', header: t('attribution.mix.col.channel'), value: (row) => channelName(row.key), mobile: 'title', pinned: true },
    { id: 'spend', header: t('attribution.mix.col.spend'), value: (row) => Number(row.spend), render: (row) => <bdi className="ltr">{money(row.spend)}</bdi>, align: 'end' },
    { id: 'customers', header: t('attribution.costs.col.customers'), value: (row) => row.customers, render: (row) => <span className="ltr">{number(row.customers)}</span>, align: 'end', desktopOnly: true },
    { id: 'cac', header: t('attribution.costs.col.cac'), value: (row) => Number(row.cac ?? -1), render: (row) => <bdi className="ltr">{money(row.cac)}</bdi>, align: 'end', mobile: 'subtitle' },
    { id: 'roas', header: t('attribution.costs.col.roas'), value: (row) => Number(row.roas ?? -1), render: (row) => <span className="ltr">{row.roas === null ? '–' : `${row.roas}×`}</span>, align: 'end' },
    { id: 'payback', header: t('attribution.costs.col.payback'), value: (row) => Number(row.paybackMonths ?? -1), render: (row) => (row.paybackMonths === null ? '–' : t('attribution.costs.months', { months: row.paybackMonths })), align: 'end', desktopOnly: true },
  ];

  return (
    <div className="analytics-page cfo-report">
      <Card
        title={opened ? opened.title : t('attribution.cfo.title')}
        titleAs="h2"
        actions={
          <div className="dash-actions no-print">
            <Button variant="outline" onClick={() => window.print()}>
              {t('attribution.cfo.print')}
            </Button>
            <Button variant="outline" onClick={() => void exportCsv()}>
              {t('attribution.cfo.export')}
            </Button>
            {opened?.canDelete && (
              <Button variant="danger" loading={busy} onClick={() => void remove()}>
                {t('attribution.cfo.delete')}
              </Button>
            )}
            {opened && (
              <Button variant="tertiary" onClick={() => setOpened(null)}>
                {t('attribution.cfo.backToLive')}
              </Button>
            )}
          </div>
        }
      >
        <p className="muted">
          {t('attribution.cfo.period', { from: report.from, to: report.to })}
          {opened && ` · ${t('attribution.cfo.savedBy', { name: opened.createdBy ?? '', when: formatDateTime(t, opened.createdAt, props.timeZone) })}`}
        </p>
        <p>{report.revenueSource === 'finance' ? t('attribution.cfo.fromFinance') : t(`attribution.cfo.note.${report.revenueNote === 'finance_unavailable' ? 'financeUnavailable' : 'mktRevenue'}` as MessageKey)}</p>
        {report.revenueNote === 'finance_partial' && (
          <p className="field-error" role="status">
            {t('attribution.cfo.note.financePartial')}
          </p>
        )}
        {report.mktRevenue && <p className="muted">{t('attribution.cfo.mktParts', { won: formatMoney(report.mktRevenue.wonDeals, report.currency, props.grouping), purchases: formatMoney(report.mktRevenue.purchases, report.currency, props.grouping) })}</p>}
        {!opened && (
          <div className="analytics-grid no-print">
            <TextField label={t('attribution.costs.from')} type="date" dir="ltr" value={range.from} max={range.to} onChange={(event) => event.target.value && void load({ ...range, from: event.target.value })} />
            <TextField label={t('attribution.costs.to')} type="date" dir="ltr" value={range.to} min={range.from} onChange={(event) => event.target.value && void load({ ...range, to: event.target.value })} />
          </div>
        )}
        {failed && (
          <p className="field-error" role="alert">
            {failed}
          </p>
        )}
      </Card>

      <KpiStrip label={t('attribution.cfo.title')}>
        <KpiCard label={t('attribution.costs.kpi.spend')} value={<bdi className="ltr">{money(head.spend)}</bdi>} />
        <KpiCard label={t('attribution.cfo.kpi.revenue')} value={<bdi className="ltr">{money(head.revenue)}</bdi>} unit={head.marketingShare === null ? undefined : t('attribution.cfo.kpi.share', { pct: head.marketingShare, total: money(head.totalRevenue) })} />
        <KpiCard label={t('attribution.costs.col.roas')} value={<span className="ltr">{head.roas === null ? '–' : `${head.roas}×`}</span>} />
        <KpiCard label={t('attribution.costs.col.cac')} value={<bdi className="ltr">{money(head.cac)}</bdi>} unit={t('attribution.costs.kpi.customers', { count: number(head.customers) })} />
        <KpiCard label={t('attribution.costs.col.payback')} value={head.paybackMonths === null ? '–' : t('attribution.costs.months', { months: head.paybackMonths })} unit={head.grossMarginPct === null ? t('attribution.costs.noMargin') : t('attribution.costs.atMargin', { pct: head.grossMarginPct })} />
      </KpiStrip>

      <Card title={t('attribution.costs.byChannel')} titleAs="h2">
        {report.channels.length === 0 ? <EmptyState title={t('attribution.costs.none')} text={t('attribution.costs.noneHelp')} /> : <DataGrid label={t('attribution.costs.byChannel')} columns={columns} rows={report.channels} rowKey={(row) => row.key} />}
      </Card>

      <Card title={t('attribution.cfo.proof')} titleAs="h2">
        {report.mmm ? (
          <>
            <p className="muted">{t(report.mmm.source === 'practice' ? 'attribution.cfo.mmmPractice' : 'attribution.cfo.mmm', { weeks: number(report.mmm.weeks), when: formatDateTime(t, report.mmm.finishedAt, props.timeZone) })}</p>
            <ul>
              {report.mmm.channels.map((item) => (
                <li key={item.key}>
                  {channelName(item.key)}: {item.roi ? <bdi className="ltr">{t('attribution.cfo.roi', { mean: item.roi.mean.toFixed(2), low: item.roi.low.toFixed(2), high: item.roi.high.toFixed(2) })}</bdi> : '–'}
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p className="muted">{t('attribution.cfo.noMmm')}</p>
        )}
        {report.lift.length === 0 ? (
          <p className="muted">{t('attribution.cfo.noLift')}</p>
        ) : (
          <ul>
            {report.lift.map((item) => (
              <li key={item.id}>
                {item.name}: {t(`attribution.lift.verdict.${item.verdict === 'not_enough_data' ? 'notEnough' : item.verdict === 'not_proven' ? 'notProven' : 'proven'}` as MessageKey)}
                {item.relative && (
                  <>
                    {' '}
                    <bdi className="ltr">
                      {percent(item.relative.estimate)} ({percent(item.relative.low)} – {percent(item.relative.high)})
                    </bdi>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>

      {!opened && (
        <Card title={t('attribution.cfo.copies')} titleAs="h2" className="no-print">
          {data.canSave && (
            <div className="analytics-grid">
              <TextField label={t('attribution.cfo.copyTitle')} value={title} maxLength={200} onChange={(event) => setTitle(event.target.value)} />
              <div className="dash-actions">
                <Button variant="primary" loading={busy} disabled={!title.trim()} onClick={() => void save()}>
                  {t('attribution.cfo.save')}
                </Button>
              </div>
            </div>
          )}
          {data.saved.length === 0 ? (
            <p className="muted">{t('attribution.cfo.noCopies')}</p>
          ) : (
            <ul>
              {data.saved.map((item) => (
                <li key={item.id}>
                  <Button variant="link" onClick={() => void open(item.id)}>
                    {item.title}
                  </Button>{' '}
                  <span className="muted">
                    {t('attribution.cfo.period', { from: item.from, to: item.to })} · {formatDateTime(t, item.createdAt, props.timeZone)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}
    </div>
  );
}
