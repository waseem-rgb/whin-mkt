'use client';

import { Amount, Button, Card, CheckboxField, PageHeader, SegmentedControl, SelectField, TextField, useToast } from '@whinora/whin-ui';
import { useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDate } from '@/i18n/dates';
import { amountDigits, type Grouping } from '@/i18n/format';
import { useI18n } from '@/i18n/i18n-provider';
import { type AnalyticsSettings, type AttributionReport, type CreditRow, MODELS, type Model, queryOf } from '@/lib/analytics';
import { type ApiProblem, api, fieldErrors } from '@/lib/api-client';
import { DataDrivenCard } from '@/components/attribution/data-driven-card';
import { AnalyticsBarChart, AnalyticsNav, ModelField, RangeFields, useChannelLabel, useKeyLabel, useModelLabel, keyPart } from './analytics-bits';

type Filters = { from: string; to: string; brandId: string; by: 'campaign' | 'channel'; model: Model; lookbackDays: string };
type Metric = 'leads' | 'mqls' | 'sqls' | 'won' | 'revenue';

/**
 * M10-04: Analytics › Attribution. Touchpoints from every channel (UTM / campaign on page views,
 * forms, ad leads, click-to-WhatsApp, email / WhatsApp / SMS clicks, journeys and, when counted,
 * sends) share each conversion by the chosen model; a comparison shows every model side by side,
 * and a few won deals show their path. Owners and managers set the lookback window.
 */
export function AttributionPage(props: { first: AttributionReport; settings: AnalyticsSettings; grouping: Grouping }) {
  const { t } = useI18n();
  const modelLabel = useModelLabel();
  const channelLabel = useChannelLabel();
  const [report, setReport] = useState(props.first);
  const [filters, setFilters] = useState<Filters>({ from: props.first.from, to: props.first.to, brandId: props.first.brandId ?? '', by: props.first.by, model: props.first.model, lookbackDays: String(props.first.lookbackDays) });
  // MF-1: without budget:view the API sends no revenue: the page compares counts only.
  const moneyVisible = props.first.moneyVisible !== false;
  const [metric, setMetric] = useState<Metric>(moneyVisible ? 'revenue' : 'leads');
  const [currency, setCurrency] = useState(props.first.companyCurrency);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const keyLabel = useKeyLabel(report.by, report.labels);

  async function load(next: Filters) {
    setFilters(next);
    setBusy(true);
    const result = await api<AttributionReport>(`/v1/analytics/attribution?${queryOf(next)}`);
    setBusy(false);
    setFailed(!result.ok);
    if (result.ok) setReport(result.data);
  }

  const selected = report.models.find((item) => item.model === report.model)!;
  // M28-01: each won deal's path also shows the data-driven shares when the model could learn.
  const pathModels: (Model | 'data_driven')[] = [...MODELS.filter((model) => model !== 'recorded'), ...(report.models.some((item) => item.model === 'data_driven') ? (['data_driven'] as const) : [])];
  const money = (value: string | undefined, code: string) => <Amount value={amountDigits(value ?? '0', code, props.grouping)} currency={code} showCurrency={false} />;
  const revenueOf = (row: Omit<CreditRow, 'key'>, code: string) => row.revenue?.[code];
  const value = (row: Omit<CreditRow, 'key'>, which: Metric) => (which === 'revenue' ? money(revenueOf(row, currency), currency) : which === 'won' ? <span className="ltr">{row.won[currency] ?? '0.00'}</span> : <span className="ltr">{row[which]}</span>);
  const chartRows = moneyVisible ? selected.rows.filter((row) => cents(revenueOf(row, report.companyCurrency) ?? '0') > 0n) : [];
  const max = chartRows.reduce((top, row) => (cents(revenueOf(row, report.companyCurrency)!) > top ? cents(revenueOf(row, report.companyCurrency)!) : top), 0n);

  return (
    <div className="analytics-page">
      <PageHeader title={t('analytics.title')} subtitle={t('analytics.attribution.subtitle')} />
      <AnalyticsNav current="attribution" />
      <Card title={t('analytics.filters')}>
        <div className="analytics-grid">
          <RangeFields from={filters.from} to={filters.to} brandId={filters.brandId} brands={report.brands} onChange={(next) => void load({ ...filters, ...next })} />
          <SelectField
            label={t('analytics.by')}
            value={filters.by}
            options={[
              { value: 'campaign', label: t('analytics.byCampaign') },
              { value: 'channel', label: t('analytics.byChannel') },
            ]}
            onChange={(event) => void load({ ...filters, by: event.target.value as Filters['by'] })}
          />
          <ModelField value={filters.model} onChange={(model) => void load({ ...filters, model })} />
          <TextField label={t('analytics.lookback')} inputMode="numeric" dir="ltr" value={filters.lookbackDays} onChange={(event) => setFilters({ ...filters, lookbackDays: event.target.value.replace(/\D/g, '').slice(0, 3) })} onBlur={() => void load(filters)} help={t('analytics.lookbackHelp')} />
        </div>
        <p className="muted" role="status" aria-live="polite">
          {busy ? t('analytics.loading') : t('analytics.attribution.summary', { touchpoints: report.touchpoints, leads: report.conversions.leads, won: report.conversions.won, days: report.lookbackDays, zone: report.timeZone })}
        </p>
        {failed && (
          <p className="field-error" role="alert">
            {t('analytics.failed')}
          </p>
        )}
        {moneyVisible ? <p className="muted">{report.revenueSource === 'finance' ? t('analytics.revenueFinance') : t('analytics.revenueMkt')}</p> : <p className="muted">{t('home.figures.noMoney')}</p>}
        {report.financeNote && <p className="field-error">{t('analytics.financeUnavailable')}</p>}
        {report.includeSends && <p className="muted">{t('analytics.attribution.sendsCounted')}</p>}
      </Card>

      <Card title={t('analytics.attribution.models')}>
        <ul className="analytics-models">
          {MODELS.map((model) => (
            <li key={model} aria-current={model === report.model ? 'true' : undefined}>
              <strong>{modelLabel(model)}</strong>
              <span className="muted">{t(`analytics.modelHelp.${keyPart(model)}` as MessageKey, { days: report.halfLifeDays })}</span>
            </li>
          ))}
        </ul>
        <p className="muted">{t('analytics.attribution.exact')}</p>
      </Card>

      <Card title={t('analytics.attribution.creditTitle', { model: modelLabel(report.model) })}>
        <div className="analytics-scroll">
          <table className="analytics-table">
            <caption className="sr-only">{t('analytics.attribution.creditTitle', { model: modelLabel(report.model) })}</caption>
            <thead>
              <tr>
                <th scope="col">{report.by === 'campaign' ? t('analytics.col.campaign') : t('analytics.col.channel')}</th>
                <th scope="col">{t('analytics.col.leads')}</th>
                <th scope="col">{t('analytics.col.mqls')}</th>
                <th scope="col">{t('analytics.col.sqls')}</th>
                {report.currencies.map((code) => (
                  <th scope="col" key={`won-${code}`}>
                    {t('analytics.col.wonIn', { currency: code })}
                  </th>
                ))}
                {moneyVisible &&
                  report.currencies.map((code) => (
                    <th scope="col" key={`rev-${code}`}>
                      {t('analytics.col.revenue', { currency: code })}
                    </th>
                  ))}
              </tr>
            </thead>
            <tbody>
              {[...selected.rows, { key: '_total', ...selected.total }].map((row) => (
                <tr key={row.key} className={row.key === '_total' ? 'analytics-total' : undefined}>
                  <th scope="row">
                    <bdi>{keyLabel(row.key)}</bdi>
                  </th>
                  <td className="ltr">{row.leads}</td>
                  <td className="ltr">{row.mqls}</td>
                  <td className="ltr">{row.sqls}</td>
                  {report.currencies.map((code) => (
                    <td className="ltr" key={`won-${code}`}>
                      {row.won[code] ?? '0.00'}
                    </td>
                  ))}
                  {moneyVisible && report.currencies.map((code) => <td key={`rev-${code}`}>{money(revenueOf(row, code), code)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!moneyVisible ? null : chartRows.length > 0 ? (
          <AnalyticsBarChart
            label={t('analytics.attribution.chartLabel', { currency: report.companyCurrency, model: modelLabel(report.model) })}
            tableLabel={report.by === 'campaign' ? t('analytics.col.campaign') : t('analytics.col.channel')}
            categories={chartRows.slice(0, 8).map((row) => ({ id: row.key, label: keyLabel(row.key) }))}
            series={[
              {
                id: 'revenue',
                label: t('analytics.chart.revenue'),
                tone: 'brand',
                points: chartRows.slice(0, 8).map((row) => ({ level: level(cents(revenueOf(row, report.companyCurrency)!), max), valueText: `${report.companyCurrency} ${amountDigits(revenueOf(row, report.companyCurrency)!, report.companyCurrency, props.grouping)}` })),
              },
            ]}
            highText={`${report.companyCurrency} ${amountDigits(fromCents(max), report.companyCurrency, props.grouping)}`}
            lowText={`${report.companyCurrency} 0`}
          />
        ) : (
          <p className="muted">{t('analytics.noChart')}</p>
        )}
      </Card>

      <Card
        title={t('analytics.attribution.compare')}
        actions={
          <SegmentedControl
            label={t('analytics.attribution.metric')}
            value={metric}
            options={(moneyVisible ? (['leads', 'mqls', 'sqls', 'won', 'revenue'] as const) : (['leads', 'mqls', 'sqls', 'won'] as const)).map((item) => ({ value: item, label: t(`analytics.metric.${item}` as MessageKey) }))}
            onChange={setMetric}
          />
        }
      >
        {(metric === 'revenue' || metric === 'won') && report.currencies.length > 1 && (
          <SelectField label={t('analytics.currency')} value={currency} options={report.currencies.map((code) => ({ value: code, label: code }))} onChange={(event) => setCurrency(event.target.value)} />
        )}
        <div className="analytics-scroll">
          <table className="analytics-table">
            <caption className="sr-only">{t('analytics.attribution.compare')}</caption>
            <thead>
              <tr>
                <th scope="col">{report.by === 'campaign' ? t('analytics.col.campaign') : t('analytics.col.channel')}</th>
                {report.models.map((item) => (
                  <th scope="col" key={item.model} aria-current={item.model === report.model ? 'true' : undefined}>
                    {modelLabel(item.model)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {selected.rows.map((row) => (
                <tr key={row.key}>
                  <th scope="row">
                    <bdi>{keyLabel(row.key)}</bdi>
                  </th>
                  {report.models.map((item) => (
                    <td key={item.model}>{value(item.rows.find((other) => other.key === row.key) ?? row, metric)}</td>
                  ))}
                </tr>
              ))}
              <tr className="analytics-total">
                <th scope="row">{t('analytics.total')}</th>
                {report.models.map((item) => (
                  <td key={item.model}>{value(item.total, metric)}</td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
      </Card>

      {report.dataDriven && <DataDrivenCard info={report.dataDriven} keyLabel={keyLabel} />}

      <Card title={t('analytics.attribution.paths')}>
        {report.paths.length === 0 ? (
          <p className="muted">{t('analytics.attribution.noPaths')}</p>
        ) : (
          <ol className="analytics-paths">
            {report.paths.map((path) => (
              <li key={path.id}>
                <p>
                  <strong>
                    <bdi>{path.name ?? t('analytics.masked')}</bdi>
                  </strong>{' '}
                  <span className="muted">{t('analytics.attribution.wonOn', { date: formatDate(t, path.wonAt, report.timeZone) })}</span>{' '}
                  {path.revenue && <Amount value={amountDigits(path.revenue.amount, path.revenue.currency, props.grouping)} currency={path.revenue.currency} />}
                </p>
                {path.touches.length === 0 ? (
                  <p className="muted">{t('analytics.noTouch')}</p>
                ) : (
                  <div className="analytics-scroll">
                    <table className="analytics-table">
                      <caption className="sr-only">{t('analytics.attribution.pathOf', { name: path.name ?? t('analytics.masked') })}</caption>
                      <thead>
                        <tr>
                          <th scope="col">{t('analytics.col.touch')}</th>
                          {pathModels.map((model) => (
                            <th scope="col" key={model}>
                              {modelLabel(model)}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {path.touches.map((touch, index) => (
                          <tr key={`${touch.at}-${index}`}>
                            <th scope="row">
                              <span>{t(`analytics.touch.${keyPart(touch.kind)}` as MessageKey)}</span> <span className="muted">{channelLabel(touch.channel)}</span> <bdi className="muted">{touch.campaign ?? t('analytics.noCampaign')}</bdi>{' '}
                              <span className="muted">{formatDate(t, touch.at, report.timeZone)}</span>
                            </th>
                            {pathModels.map((model) => (
                              <td key={model}>{t('analytics.percent', { value: path.shares[model]?.[index] ?? '0.00' })}</td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </li>
            ))}
          </ol>
        )}
      </Card>

      <SettingsCard initial={props.settings} onSaved={(saved) => void load({ ...filters, lookbackDays: String(saved.lookbackDays), model: saved.defaultModel })} />
    </div>
  );
}

/** Settings › attribution (company:edit): the lookback window, whether sends count, the default model. Audited by the API. */
function SettingsCard(props: { initial: AnalyticsSettings; onSaved: (settings: AnalyticsSettings) => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const modelLabel = useModelLabel();
  const [draft, setDraft] = useState({ lookbackDays: String(props.initial.lookbackDays), includeSends: props.initial.includeSends, defaultModel: props.initial.defaultModel });
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const [busy, setBusy] = useState(false);
  const errors = fieldErrors(problem);
  const edit = props.initial.canEdit;

  async function save() {
    setBusy(true);
    setProblem(null);
    const result = await api<AnalyticsSettings>('/v1/analytics/settings', { method: 'PUT', body: { lookbackDays: Number(draft.lookbackDays), includeSends: draft.includeSends, defaultModel: draft.defaultModel } });
    setBusy(false);
    if (!result.ok) {
      setProblem(result.problem);
      if (!result.problem.fields.length) toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    toast.show({ tone: 'success', message: t('analytics.settings.saved') });
    props.onSaved(result.data);
  }

  return (
    <Card title={t('analytics.settings.title')}>
      <p className="muted">{edit ? t('analytics.settings.help') : t('analytics.settings.readOnly')}</p>
      <div className="analytics-grid">
        <TextField label={t('analytics.lookback')} inputMode="numeric" dir="ltr" disabled={!edit} error={errors.lookbackDays} value={draft.lookbackDays} onChange={(event) => setDraft({ ...draft, lookbackDays: event.target.value.replace(/\D/g, '').slice(0, 3) })} help={t('analytics.lookbackHelp')} />
        <SelectField label={t('analytics.settings.defaultModel')} disabled={!edit} error={errors.defaultModel} value={draft.defaultModel} options={MODELS.map((model) => ({ value: model, label: modelLabel(model) }))} onChange={(event) => setDraft({ ...draft, defaultModel: event.target.value as Model })} />
        <CheckboxField label={t('analytics.settings.includeSends')} disabled={!edit} checked={draft.includeSends} onChange={(event) => setDraft({ ...draft, includeSends: event.target.checked })} />
      </div>
      {props.initial.updatedBy && props.initial.updatedAt && <p className="muted">{t('analytics.settings.updated', { name: props.initial.updatedBy })}</p>}
      {edit && (
        <Button variant="primary" loading={busy} onClick={() => void save()}>
          {t('analytics.settings.save')}
        </Button>
      )}
    </Card>
  );
}

/** "90000.00" → 9000000n (two decimals; amounts here are shown, never added). */
function cents(text: string): bigint {
  const [whole = '0', fraction = ''] = text.split('.');
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0').slice(0, 2));
}

function fromCents(value: bigint): string {
  return `${value / 100n}.${(value % 100n).toString().padStart(2, '0')}`;
}

/** A height 0-100 ("42.50") from integers. */
function level(value: bigint, max: bigint): string {
  if (max <= 0n || value <= 0n) return '0';
  const hundredths = (value * 10_000n) / max;
  return `${hundredths / 100n}.${(hundredths % 100n).toString().padStart(2, '0')}`;
}
