'use client';

import { Button, Card, DataGrid, EmptyState, type GridColumn, KpiCard, KpiStrip, SelectField, TextField, useToast } from '@whinora/whin-ui';
import { useCallback, useEffect, useState } from 'react';
import { formatMoney } from '@/i18n/format';
import { useI18n } from '@/i18n/i18n-provider';
import { downloadCsv } from '@/lib/analytics';
import { api } from '@/lib/api-client';
import type { AdCampaignCostRow, CostReason, CostRow, CostsReport } from '@/lib/attribution';
import type { MeasureProps } from './measure-home';
import { useChannelName } from './measure-bits';

/**
 * M28-05: cost per lead, CAC, ROAS and payback by channel, ad platform and ad campaign, from the
 * company's spend and leads, for every brand or one. Each spend says where it came from (ad sync or
 * entered) and a figure that cannot be worked out says why. The gross margin (a company setting)
 * turns CAC into a payback period; without it payback is on revenue and says so.
 */
export function CostsTab(props: MeasureProps) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const channelName = useChannelName();
  const [range, setRange] = useState<{ from: string; to: string; brandId: string } | null>(null);
  const [data, setData] = useState<CostsReport | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [margin, setMargin] = useState('');
  const [busy, setBusy] = useState(false);
  const allowed = props.canMoney && props.allBrands;
  const number = (value: number) => new Intl.NumberFormat(locale).format(value);

  const load = useCallback(async (wanted: { from: string; to: string; brandId: string } | null) => {
    const result = await api<CostsReport>(`/v1/attribution/costs${wanted ? `?from=${wanted.from}&to=${wanted.to}${wanted.brandId ? `&brandId=${wanted.brandId}` : ''}` : ''}`);
    if (!result.ok) return setFailed(result.problem.message);
    setFailed(null);
    setData(result.data);
    setRange({ from: result.data.from, to: result.data.to, brandId: result.data.brandId ?? '' });
    setMargin(result.data.grossMarginPct === null ? '' : String(result.data.grossMarginPct));
  }, []);
  useEffect(() => {
    if (allowed) void load(null);
  }, [allowed, load]);

  if (!allowed) return <EmptyState title={t('attribution.costs.noAccess')} text={t('attribution.mix.noAccessHelp')} />;
  if (failed && !data) return <EmptyState title={t('attribution.costs.failed')} text={failed} />;
  if (!data || !range) return <p className="muted">{t('analytics.loading')}</p>;
  const money = (value: string | null) => (value === null ? '–' : formatMoney(value, data.currency, props.grouping));
  const reasonText = (reason: CostReason | null | undefined) => (reason ? t(`attribution.costs.reason.${reason === 'no_spend' ? 'noSpend' : reason === 'no_leads' ? 'noLeads' : reason === 'no_customers' ? 'noCustomers' : 'noRevenue'}`) : null);
  /** A figure, or "–" with the reason it cannot be worked out. */
  const figure = (value: string | null, reason: CostReason | null | undefined, show: (value: string) => string) =>
    value === null ? (
      <span>
        –{reasonText(reason) && <span className="muted"> {reasonText(reason)}</span>}
      </span>
    ) : (
      <bdi className="ltr">{show(value)}</bdi>
    );
  const sourceText = (row: CostRow) => (row.spendSources ?? []).map((source) => t(source === 'ad_sync' ? 'attribution.costs.source.adSync' : 'attribution.costs.source.entered')).join(' + ') || '–';
  const months = (value: string) => t('attribution.costs.months', { months: value });

  async function saveMargin() {
    const value = margin.trim() === '' ? null : Number(margin.replace(',', '.'));
    setBusy(true);
    const result = await api<{ grossMarginPct: number | null }>('/v1/attribution/settings', { method: 'PUT', body: { grossMarginPct: value } });
    setBusy(false);
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message });
    toast.show({ tone: 'success', message: t('attribution.costs.marginSaved') });
    await load(range);
  }

  async function exportCsv() {
    if (!range) return;
    if (!(await downloadCsv(`/v1/attribution/costs/export.csv?from=${range.from}&to=${range.to}${range.brandId ? `&brandId=${range.brandId}` : ''}`, `marketing-costs-${range.from}-${range.to}.csv`))) toast.show({ tone: 'error', message: t('analytics.exportFailed') });
  }

  function columnsOf<Row extends CostRow>(first: GridColumn<Row>): GridColumn<Row>[] {
    return [
      first,
      { id: 'spend', header: t('attribution.mix.col.spend'), value: (row) => Number(row.spend), render: (row) => <bdi className="ltr">{money(row.spend)}</bdi>, align: 'end' },
      { id: 'source', header: t('attribution.costs.col.source'), value: (row) => sourceText(row), desktopOnly: true },
      { id: 'leads', header: t('attribution.costs.col.leads'), value: (row) => row.leads, render: (row) => <span className="ltr">{number(row.leads)}</span>, align: 'end', desktopOnly: true },
      { id: 'customers', header: t('attribution.costs.col.customers'), value: (row) => row.customers, render: (row) => <span className="ltr">{number(row.customers)}</span>, align: 'end', desktopOnly: true },
      { id: 'revenue', header: t('attribution.costs.col.revenue'), value: (row) => Number(row.revenue), render: (row) => <bdi className="ltr">{money(row.revenue)}</bdi>, align: 'end' },
      { id: 'cpl', header: t('attribution.costs.col.cpl'), value: (row) => Number(row.cpl ?? -1), render: (row) => figure(row.cpl, row.reasons?.cpl, (value) => money(value)), align: 'end', mobile: true },
      { id: 'cac', header: t('attribution.costs.col.cac'), value: (row) => Number(row.cac ?? -1), render: (row) => figure(row.cac, row.reasons?.cac, (value) => money(value)), align: 'end', mobile: 'subtitle' },
      { id: 'roas', header: t('attribution.costs.col.roas'), value: (row) => Number(row.roas ?? -1), render: (row) => figure(row.roas, row.reasons?.roas, (value) => `${value}×`), align: 'end' },
      { id: 'payback', header: t('attribution.costs.col.payback'), value: (row) => Number(row.paybackMonths ?? -1), render: (row) => figure(row.paybackMonths, row.reasons?.payback, months), align: 'end' },
    ];
  }
  const channelColumns = columnsOf<CostRow>({ id: 'channel', header: t('attribution.mix.col.channel'), value: (row) => channelName(row.key), mobile: 'title', pinned: true });
  const platformColumns = columnsOf<CostRow>({ id: 'platform', header: t('attribution.costs.col.platform'), value: (row) => channelName(`ads_${row.key}`), mobile: 'title', pinned: true });
  const campaignColumns = columnsOf<AdCampaignCostRow>({ id: 'campaign', header: t('attribution.costs.col.adCampaign'), value: (row) => `${row.name} · ${channelName(`ads_${row.platform}`)}`, render: (row) => <bdi>{`${row.name} · ${channelName(`ads_${row.platform}`)}`}</bdi>, mobile: 'title', pinned: true });

  return (
    <div className="analytics-page">
      <Card
        title={t('attribution.costs.title')}
        titleAs="h2"
        actions={
          <Button variant="outline" onClick={() => void exportCsv()}>
            {t('attribution.costs.export')}
          </Button>
        }
      >
        <p className="muted">{t('attribution.costs.help')}</p>
        <div className="analytics-grid">
          <TextField label={t('attribution.costs.from')} type="date" dir="ltr" value={range.from} max={range.to} onChange={(event) => event.target.value && void load({ ...range, from: event.target.value })} />
          <TextField label={t('attribution.costs.to')} type="date" dir="ltr" value={range.to} min={range.from} onChange={(event) => event.target.value && void load({ ...range, to: event.target.value })} />
          <SelectField label={t('attribution.costs.brand')} value={range.brandId} options={[{ value: '', label: t('attribution.costs.allBrands') }, ...data.brands.map((brand) => ({ value: brand.id, label: brand.name }))]} onChange={(event) => void load({ ...range, brandId: event.target.value })} />
        </div>
        {failed && (
          <p className="field-error" role="alert">
            {failed}
          </p>
        )}
      </Card>
      <KpiStrip label={t('attribution.costs.title')}>
        <KpiCard label={t('attribution.costs.kpi.spend')} value={<bdi className="ltr">{money(data.total.spend)}</bdi>} />
        <KpiCard label={t('attribution.costs.col.cpl')} value={<bdi className="ltr">{money(data.total.cpl)}</bdi>} unit={t('attribution.costs.kpi.leads', { count: number(data.total.leads) })} />
        <KpiCard label={t('attribution.costs.col.cac')} value={<bdi className="ltr">{money(data.total.cac)}</bdi>} unit={t('attribution.costs.kpi.customers', { count: number(data.total.customers) })} />
        <KpiCard label={t('attribution.costs.col.roas')} value={<span className="ltr">{data.total.roas === null ? '–' : `${data.total.roas}×`}</span>} />
        <KpiCard label={t('attribution.costs.col.payback')} value={data.total.paybackMonths === null ? `– ${reasonText(data.total.reasons?.payback) ?? ''}`.trim() : months(data.total.paybackMonths)} unit={data.grossMarginPct === null ? t('attribution.costs.noMargin') : t('attribution.costs.atMargin', { pct: data.grossMarginPct })} />
      </KpiStrip>
      <Card title={t('attribution.costs.byChannel')} titleAs="h2">
        {data.rows.length === 0 ? <EmptyState title={t('attribution.costs.none')} text={t('attribution.costs.noneHelp')} /> : <DataGrid label={t('attribution.costs.byChannel')} columns={channelColumns} rows={data.rows} rowKey={(row) => row.key} />}
        <p className="muted">{t('attribution.costs.paybackBasis', { months: number(data.paybackValueMonths) })}</p>
      </Card>
      {data.platforms.length > 0 && (
        <Card title={t('attribution.costs.byPlatform')} titleAs="h2">
          <p className="muted">{t('attribution.costs.byPlatformHelp')}</p>
          <DataGrid label={t('attribution.costs.byPlatform')} columns={platformColumns} rows={data.platforms} rowKey={(row) => row.key} />
        </Card>
      )}
      {data.adCampaigns.length > 0 && (
        <Card title={t('attribution.costs.byAdCampaign')} titleAs="h2">
          <p className="muted">{t('attribution.costs.byAdCampaignHelp')}</p>
          <DataGrid label={t('attribution.costs.byAdCampaign')} columns={campaignColumns} rows={data.adCampaigns} rowKey={(row) => row.key} />
        </Card>
      )}
      <Card title={t('attribution.costs.marginTitle')} titleAs="h2">
        <p className="muted">{t('attribution.costs.marginHelp')}</p>
        {data.canEditMargin ? (
          <div className="analytics-grid">
            <TextField label={t('attribution.costs.margin')} inputMode="decimal" dir="ltr" value={margin} onChange={(event) => setMargin(event.target.value)} />
            <div className="dash-actions">
              <Button variant="primary" loading={busy} onClick={() => void saveMargin()}>
                {t('attribution.costs.saveMargin')}
              </Button>
            </div>
          </div>
        ) : (
          <p>{data.grossMarginPct === null ? t('attribution.costs.noMargin') : t('attribution.costs.atMargin', { pct: data.grossMarginPct })}</p>
        )}
      </Card>
    </div>
  );
}
