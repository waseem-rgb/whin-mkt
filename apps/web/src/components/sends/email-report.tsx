'use client';

import { BarChart, Button, Card, CheckboxField, DataGrid, type GridColumn, KpiCard, KpiStrip, PageHeader, SegmentedControl, StatusChip, useToast } from '@whinora/whin-ui';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { formatDate, formatDateTime } from '@/i18n/dates';
import { amountDigits, formatNumber, type Grouping } from '@/i18n/format';
import type { MessageKey } from '@/i18n/catalogue';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';
import { levelOf, type ReportLink, reportQuery, type SendReport } from '@/lib/email-reports';
import { SEND_TONE, type SendStatus, sendStatusKey } from '@/lib/sends';
import { percent, RevenueCell } from './email-report-list';

/** /campaigns/sends/<id>/report (M06-05): one email send's results. */
export function EmailReportPage(props: { first: SendReport; grouping: Grouping }) {
  const { t } = useI18n();
  const toast = useToast();
  const [report, setReport] = useState(props.first);
  const [mpp, setMpp] = useState(props.first.includeMpp);
  const [bucket, setBucket] = useState<'hour' | 'day'>(props.first.timeline.bucket);
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0);
  const first = useRef(true);
  const send = report.send;
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    let live = true;
    void api<SendReport>(`/v1/email/sends/${send.id}/report${reportQuery({ mpp, bucket })}`).then((result) => {
      if (live && result.ok) setReport(result.data);
    });
    window.history.replaceState(null, '', `/campaigns/sends/${send.id}/report${reportQuery({ mpp })}`);
    return () => {
      live = false;
    };
  }, [send.id, mpp, bucket, version]);

  async function simulate() {
    setBusy(true);
    const result = await api<{ events: number; clicks: number; orders: number }>(`/v1/email/sends/${send.id}/simulate-engagement`, { method: 'POST' });
    setBusy(false);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    toast.show({ tone: 'success', message: t('emailReports.simulate.done', { events: result.data.events, clicks: result.data.clicks, orders: result.data.orders }) });
    setVersion((value) => value + 1);
  }

  const n = (value: number) => formatNumber(value, props.grouping);
  const c = report.counts;
  const r = report.rates;
  const of = (rate: string | null, base: 'sent' | 'delivered' | 'opened') => t(`emailReports.rateOf.${base}` as MessageKey, { rate: percent(props.grouping, rate) });
  function exportHref(part: string): string {
    return `/api/v1/email/sends/${send.id}/report/export${reportQuery({ part, mpp })}`;
  }

  // Over time: one scale for opens and clicks.
  const points = report.timeline.points;
  const max = Math.max(1, ...points.map((point) => Math.max(point.opens, point.clicks)));
  const label = (at: string) => (report.timeline.bucket === 'hour' ? formatDateTime(t, `${at}:00Z`, 'UTC') : formatDate(t, `${at.slice(0, 10)}T00:00:00Z`, 'UTC'));

  const linkColumns: GridColumn<ReportLink>[] = [
    { id: 'position', header: t('emailReports.links.position'), value: (row) => row.position, align: 'end', desktopOnly: true },
    { id: 'url', header: t('emailReports.links.url'), value: (row) => row.url, render: (row) => <bdi dir="ltr" className="report-url">{row.url}</bdi>, mobile: 'title' },
    { id: 'unique', header: t('emailReports.links.unique'), value: (row) => row.uniqueClicks, render: (row) => n(row.uniqueClicks), align: 'end', mobile: true },
    { id: 'total', header: t('emailReports.links.total'), value: (row) => row.totalClicks, render: (row) => n(row.totalClicks), align: 'end', mobile: true },
  ];

  return (
    <>
      <PageHeader
        linkAs={Link}
        title={send.name}
        breadcrumbs={[
          { label: t('campaigns.title'), href: '/campaigns' },
          ...(send.campaign ? [{ label: send.campaign.name, href: `/campaigns/${send.campaign.id}?tab=activities` }] : []),
          { label: t('emailReports.list.title'), href: '/campaigns/sends/reports' },
          { label: send.name },
        ]}
        subtitle={
          <span className="report-subtitle">
            <StatusChip tone={SEND_TONE[send.status as SendStatus] ?? 'neutral'}>{t(sendStatusKey(send.status))}</StatusChip>
            <span className="send-muted">{t('emailReports.startedOn', { when: formatDateTime(t, send.startedAt, send.timeZone), brand: send.brand.name })}</span>
          </span>
        }
        actions={
          <>
            <Link className="btn btn-outline" href={`/campaigns/sends/${send.id}`}>
              {t('emailReports.openSend')}
            </Link>
            {report.can.simulate && (
              <Button variant="outline" icon="refresh" loading={busy} onClick={() => void simulate()}>
                {t('emailReports.simulate.button')}
              </Button>
            )}
          </>
        }
      />
      <div className="report-intro">
        <CheckboxField label={t('emailReports.mpp.include')} checked={mpp} onChange={(e) => setMpp(e.target.checked)} />
        <p className="send-muted">{mpp ? t('emailReports.mpp.included') : t('emailReports.mpp.excluded')}</p>
      </div>
      <div className="send-stack">
        <KpiStrip label={t('emailReports.headline')}>
          <KpiCard label={t('emailReports.delivered')} value={n(c.delivered)} icon="mail" unit={of(r.delivery, 'sent')} />
          <KpiCard label={mpp ? t('emailReports.openedAll') : t('emailReports.opened')} value={n(c.opened)} icon="view" unit={of(r.open, 'delivered')} />
          <KpiCard label={t('emailReports.clicked')} value={n(c.clicked)} icon="external" unit={of(r.click, 'delivered')} />
          <KpiCard label={t('emailReports.clickToOpen')} value={percent(props.grouping, r.clickToOpen)} icon="percent" unit={t('emailReports.clickToOpenOf')} />
          <KpiCard label={t('emailReports.revenue')} value={<RevenueCell totals={report.revenue.currencies} grouping={props.grouping} />} icon="invoices" unit={t('emailReports.ordersCount', { count: n(report.revenue.orders) })} />
        </KpiStrip>

        <div className="report-grid">
          <Card title={t('emailReports.delivery.title')} titleAs="h2">
            <dl className="report-facts">
              <Fact label={t('emailReports.sent')} value={n(c.sent)} />
              <Fact label={t('emailReports.delivered')} value={n(c.delivered)} note={of(r.delivery, 'sent')} />
              <Fact label={t('emailReports.hardBounced')} value={n(c.hardBounced)} />
              <Fact label={t('emailReports.softBounced')} value={n(c.softBounced)} note={of(r.bounce, 'sent')} />
              <Fact label={t('emailReports.unsubscribed')} value={n(c.unsubscribed)} note={of(r.unsubscribe, 'delivered')} />
              <Fact label={t('emailReports.complained')} value={n(c.complained)} note={of(r.complaint, 'delivered')} />
            </dl>
          </Card>
          <Card title={t('emailReports.opens.title')} titleAs="h2">
            <dl className="report-facts">
              <Fact label={t('emailReports.opens.likelyReal')} value={n(c.openedLikelyReal)} />
              <Fact label={t('emailReports.opens.machineOnly')} value={n(c.openedMachineOnly)} />
              <Fact label={t('emailReports.opens.total')} value={n(c.totalOpens)} />
              <Fact label={t('emailReports.opens.machine')} value={n(c.machineOpens)} />
              <Fact label={t('emailReports.clicked')} value={n(c.clicked)} note={of(r.clickToOpen, 'opened')} />
              <Fact label={t('emailReports.totalClicks')} value={n(c.totalClicks)} />
            </dl>
            <p className="send-muted">{t('emailReports.opens.note')}</p>
          </Card>
        </div>

        <Card
          title={t('emailReports.time.title')}
          titleAs="h2"
          actions={
            <SegmentedControl
              label={t('emailReports.time.by')}
              value={bucket}
              onChange={(value) => setBucket(value)}
              options={[
                { value: 'hour', label: t('emailReports.time.hour') },
                { value: 'day', label: t('emailReports.time.day') },
              ]}
            />
          }
        >
          <BarChart
            label={t('emailReports.time.label', { zone: send.timeZone })}
            tableLabel={report.timeline.bucket === 'hour' ? t('emailReports.time.hour') : t('emailReports.time.day')}
            categories={points.map((point) => ({ id: point.at, label: label(point.at) }))}
            series={[
              { id: 'opens', label: mpp ? t('emailReports.time.opensAll') : t('emailReports.time.opens'), tone: 'brand', points: points.map((point) => ({ level: levelOf(point.opens, max), valueText: n(point.opens) })) },
              { id: 'clicks', label: t('emailReports.time.clicks'), tone: 'accent', points: points.map((point) => ({ level: levelOf(point.clicks, max), valueText: n(point.clicks) })) },
            ]}
            highText={n(max)}
            lowText={n(0)}
          />
          <p className="send-muted">{t('emailReports.time.note', { zone: send.timeZone })}</p>
        </Card>

        <Card title={t('emailReports.links.title')} titleAs="h2">
          {report.links.length ? (
            <DataGrid label={t('emailReports.links.title')} columns={linkColumns} rows={report.links} rowKey={(row) => row.id} total={report.links.length} />
          ) : (
            <p className="send-muted">{t('emailReports.links.none')}</p>
          )}
        </Card>

        <Card title={t('emailReports.revenue.title')} titleAs="h2">
          {report.revenue.currencies.length ? (
            <dl className="report-facts">
              <Fact label={t('emailReports.revenue.orders')} value={n(report.revenue.orders)} />
              <Fact label={t('emailReports.revenue')} value={<RevenueCell totals={report.revenue.currencies} grouping={props.grouping} />} />
              <Fact label={t('emailReports.revenue.perRecipient')} value={<RevenueCell totals={report.revenue.currencies} grouping={props.grouping} perRecipient />} />
            </dl>
          ) : (
            <p className="send-muted">{t('emailReports.revenue.none')}</p>
          )}
          <p className="send-muted">{t('emailReports.revenue.rule', { days: report.revenue.windowDays })}</p>
        </Card>

        <Card title={t('emailReports.export.title')} titleAs="h2">
          <div className="send-actions">
            <a className="btn btn-outline" href={exportHref('summary')} download>
              {t('emailReports.export.summary')}
            </a>
            <a className="btn btn-outline" href={exportHref('links')} download>
              {t('emailReports.export.links')}
            </a>
            {report.can.exportRecipients && (
              <a className="btn btn-outline" href={exportHref('recipients')} download>
                {t('emailReports.export.recipients')}
              </a>
            )}
          </div>
          <p className="send-muted">{report.can.exportRecipients ? (report.can.fullAddresses ? t('emailReports.export.noteFull') : t('emailReports.export.noteMasked')) : t('emailReports.export.noteNoRecipients')}</p>
        </Card>
      </div>
    </>
  );
}

function Fact(props: { label: string; value: React.ReactNode; note?: string }) {
  return (
    <div>
      <dt>{props.label}</dt>
      <dd>
        <span className="report-value">{props.value}</span>
        {props.note && <span className="report-note">{props.note}</span>}
      </dd>
    </div>
  );
}
