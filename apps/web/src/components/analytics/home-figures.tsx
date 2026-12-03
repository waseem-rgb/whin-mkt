'use client';

import { Amount, Button, buttonClass, Card, DateField, EmptyState, KpiCard, KpiStrip, SelectField } from '@whinora/whin-ui';
import Link from 'next/link';
import { useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { amountDigits, formatNumber, type Grouping } from '@/i18n/format';
import { useI18n } from '@/i18n/i18n-provider';
import { type Figure, type HomeFigures, type MoneyBlock, queryOf } from '@/lib/analytics';
import { api } from '@/lib/api-client';

/** Where each figure's detail report is. */
export const FIGURE_LINKS = {
  leads: '/analytics/funnel',
  mqls: '/analytics/funnel',
  sqls: '/analytics/funnel',
  mqlToSql: '/analytics/funnel',
  won: '/analytics/funnel',
  spend: '/analytics',
  costPerLead: '/leads/roi',
  revenue: '/analytics',
  roi: '/analytics',
  budgetUsed: '/budget',
  emailSent: '/campaigns/sends',
  emailOpenRate: '/campaigns/sends',
  emailClickRate: '/campaigns/sends',
  whatsappSent: '/campaigns/broadcasts',
  whatsappReadRate: '/campaigns/broadcasts',
  activeJourneys: '/journeys',
} as const;
type FigureKey = keyof typeof FIGURE_LINKS;

/** "▲ 200.0 % vs the 30 days before" / "No figure for the period before". */
function ChangeLine(props: { figure: Figure }) {
  const { t } = useI18n();
  const { figure } = props;
  if (figure.previous === null && figure.change === null && figure.direction === null) return <span className="figure-change">{t('home.figures.now')}</span>;
  if (figure.change === null) return <span className="figure-change" data-direction={figure.direction ?? 'none'}>{figure.direction === 'up' ? t('home.figures.newSince') : t('home.figures.noCompare')}</span>;
  const value = figure.change.replace('-', '');
  const key = figure.unit === 'percent' ? 'home.figures.changePoints' : 'home.figures.changePercent';
  const arrow = figure.direction === 'up' ? '▲' : figure.direction === 'down' ? '▼' : '•';
  return (
    <span className="figure-change" data-direction={figure.direction ?? 'none'}>
      <span aria-hidden="true">{arrow}</span> {t(`${key}.${figure.direction ?? 'flat'}` as MessageKey, { value })}
    </span>
  );
}

/** One figure as a KPI card that links to its report. */
function FigureCard(props: { id: FigureKey; figure: Figure; currency?: string; grouping: Grouping; extra?: string }) {
  const { t } = useI18n();
  const { figure } = props;
  const label = t(`home.figure.${props.id}` as MessageKey);
  const value =
    figure.value === null ? (
      '—'
    ) : figure.unit === 'money' && props.currency ? (
      <Amount value={amountDigits(figure.value, props.currency, props.grouping)} currency={props.currency} />
    ) : figure.unit === 'percent' ? (
      <span className="ltr">{t('analytics.percent', { value: figure.value })}</span>
    ) : (
      <span className="ltr">{formatNumber(Number(figure.value), props.grouping)}</span>
    );
  return (
    <KpiCard
      label={label}
      value={value}
      unit={
        <>
          <ChangeLine figure={figure} />
          {props.extra && <span className="figure-extra">{props.extra}</span>}
        </>
      }
      action={
        <Link href={FIGURE_LINKS[props.id]} className="figure-link" aria-label={t('home.figures.openReport', { figure: label })}>
          {t('home.figures.details')}
        </Link>
      }
    />
  );
}

/** Leads, MQL, SQL, MQL → SQL and won deals (no currency). */
export function FunnelFigures(props: { data: HomeFigures; grouping: Grouping }) {
  const { t } = useI18n();
  const ids: FigureKey[] = ['leads', 'mqls', 'sqls', 'mqlToSql', 'won'];
  return (
    <KpiStrip label={t('home.figures.funnelLabel')}>
      {ids.map((id) => (
        <FigureCard key={id} id={id} figure={props.data.counts[id as keyof HomeFigures['counts']]} grouping={props.grouping} />
      ))}
    </KpiStrip>
  );
}

/** Email and WhatsApp reach and engagement, live journeys. */
export function ReachFigures(props: { data: HomeFigures; grouping: Grouping }) {
  const { t } = useI18n();
  const ids: FigureKey[] = ['emailSent', 'emailOpenRate', 'emailClickRate', 'whatsappSent', 'whatsappReadRate', 'activeJourneys'];
  return (
    <KpiStrip label={t('home.figures.reachLabel')}>
      {ids.map((id) => (
        <FigureCard key={id} id={id} figure={props.data.counts[id as keyof HomeFigures['counts']]} grouping={props.grouping} />
      ))}
    </KpiStrip>
  );
}

/** Spend, cost per lead, revenue, ROI and budget used: one strip per currency, never mixed. */
export function MoneyFigures(props: { data: HomeFigures; grouping: Grouping }) {
  const { t } = useI18n();
  if (!props.data.moneyVisible) return <p className="muted">{t('home.figures.noMoney')}</p>;
  return (
    <>
      {props.data.money.map((block: MoneyBlock) => (
        <div key={block.currency} className="figure-currency">
          <h3 className="figure-currency-title">{t(block.currency === props.data.companyCurrency ? 'home.figures.amountsInCompany' : 'home.figures.amountsIn', { currency: block.currency })}</h3>
          <KpiStrip label={t('home.figures.amountsIn', { currency: block.currency })}>
            <FigureCard id="spend" figure={block.spend} currency={block.currency} grouping={props.grouping} />
            {block.costPerLead && <FigureCard id="costPerLead" figure={block.costPerLead} currency={block.currency} grouping={props.grouping} />}
            <FigureCard id="revenue" figure={block.revenue} currency={block.currency} grouping={props.grouping} />
            <FigureCard id="roi" figure={block.roi} grouping={props.grouping} />
            <FigureCard id="budgetUsed" figure={block.budgetUsed} grouping={props.grouping} extra={block.budget === null ? t('home.figures.noBudget') : t('home.figures.ofBudget', { amount: `${block.currency} ${amountDigits(block.budget, block.currency, props.grouping)}` })} />
          </KpiStrip>
        </div>
      ))}
      <p className="muted">{t(props.data.revenueSource === 'finance' ? 'home.figures.revenueFinance' : 'home.figures.revenueMkt')}</p>
    </>
  );
}

export type Range = { from: string; to: string; brandId: string };

/** The period and brand filters with Refresh; loads /v1/analytics/home with the given parts. */
export function useFigures(first: HomeFigures, parts = '') {
  const [data, setData] = useState(first);
  const [range, setRange] = useState<Range>({ from: first.from, to: first.to, brandId: first.brandId ?? '' });
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  async function load(next: Range, refresh = false, nextParts = parts) {
    setRange(next);
    setBusy(true);
    const result = await api<HomeFigures>(`/v1/analytics/home?${queryOf({ ...next, parts: nextParts, refresh: refresh ? '1' : '' })}`);
    setBusy(false);
    setFailed(!result.ok);
    if (result.ok) setData(result.data);
  }
  return { data, range, busy, failed, load };
}

export function RangeBar(props: { range: Range; data: HomeFigures; busy: boolean; failed: boolean; onChange: (range: Range, refresh?: boolean) => void }) {
  const { t } = useI18n();
  const { range, data } = props;
  return (
    <div className="figure-filters">
      <div className="analytics-grid">
        <DateField label={t('home.figures.from')} value={range.from} onChange={(event) => props.onChange({ ...range, from: event.target.value })} />
        <DateField label={t('home.figures.to')} value={range.to} onChange={(event) => props.onChange({ ...range, to: event.target.value })} />
        <SelectField label={t('analytics.brand')} value={range.brandId} options={[{ value: '', label: t('analytics.allBrands') }, ...data.brands.map((brand) => ({ value: brand.id, label: brand.name }))]} onChange={(event) => props.onChange({ ...range, brandId: event.target.value })} />
        <Button icon="refresh" loading={props.busy} onClick={() => props.onChange(range, true)}>
          {t('home.figures.refresh')}
        </Button>
      </div>
      <p className="muted" role="status" aria-live="polite">
        {props.busy ? t('analytics.loading') : t('home.figures.compared', { from: `\u2066${data.previous.from}\u2069`, to: `\u2066${data.previous.to}\u2069`, zone: `\u2066${data.timeZone}\u2069` })}
      </p>
      {props.failed && (
        <p className="field-error" role="alert">
          {t('home.figures.failed')}
        </p>
      )}
      {data.financeNote && <p className="field-error">{t('analytics.financeUnavailable')}</p>}
    </div>
  );
}

/**
 * M10-01: Home's key figures for the chosen period and brand(s), each with the change against the
 * period before and a link to its report. Money only for people with budget:view, one strip per
 * currency (never added across currencies). A company with nothing yet sees where to start.
 */
export function HomeFiguresCard(props: { first: HomeFigures; grouping: Grouping }) {
  const { t } = useI18n();
  const { data, range, busy, failed, load } = useFigures(props.first);
  return (
    <Card
      title={t('home.figures.title')}
      icon="reports"
      actions={
        <Link href="/analytics/dashboards" className={buttonClass('outline', 'sm')}>
          {t('home.figures.dashboards')}
        </Link>
      }
    >
      <RangeBar range={range} data={data} busy={busy} failed={failed} onChange={(next, refresh) => void load(next, refresh)} />
      {data.empty ? (
        <EmptyState
          title={t('home.figures.emptyTitle')}
          text={t('home.figures.emptyText')}
          action={
            <Link href="/campaigns/new" className={buttonClass('primary')}>
              {t('home.figures.emptyAction')}
            </Link>
          }
        />
      ) : (
        <div className="figure-sections">
          <FunnelFigures data={data} grouping={props.grouping} />
          <MoneyFigures data={data} grouping={props.grouping} />
          <ReachFigures data={data} grouping={props.grouping} />
        </div>
      )}
    </Card>
  );
}
