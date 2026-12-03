'use client';

import { Card, DataGrid, EmptyState, KpiCard, KpiStrip, LineChart, PageHeader, SegmentedControl, SelectField, StatusChip, TabPanel, Tabs } from '@whinora/whin-ui';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDate, formatDateTime } from '@/i18n/dates';
import { type Grouping, formatNumber } from '@/i18n/format';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';
import { codePart, INSTALL_TONES, type LinkOptions, type LinksAnswer, type SitesAnswer, type SiteStats, type UtmRulesAnswer } from '@/lib/tracking';
import { LinksPanel } from './links-panel';
import { LivePanel } from './live-panel';
import { PagesPanel } from './pages-panel';
import { SeoPanel } from './seo-panel';
import { UtmRulesPanel } from './utm-rules-panel';

export type WebsiteTab = 'overview' | 'pages' | 'live' | 'seo' | 'links' | 'rules';

/**
 * M11: Website & UTM. Overview: the brand's site numbers from the tracking script (no person is
 * shown); Pages (M11-04): pages, sources and campaigns with conversions, export; Live (M11-04): the
 * last 30 minutes; SEO (M11-05): the latest SEO check with fixes and AI titles; Links: short links
 * with UTM tags per campaign, their clicks and QR codes; UTM rules: the company's naming rules and a
 * checker for typed tags. analytics:view opens the app; the site tabs need content:view; the links
 * need campaigns:view (campaigns:edit makes them).
 */
export function WebsiteHome(props: {
  tab: WebsiteTab;
  sites: SitesAnswer | null;
  stats: SiteStats | null;
  links: LinksAnswer | null;
  options: LinkOptions | null;
  rules: UtmRulesAnswer | null;
  campaignId: string | null;
  timeZone: string;
  grouping: Grouping;
}) {
  const { t } = useI18n();
  const [tab, setTab] = useState<WebsiteTab>(props.tab);
  // The brand chosen on Pages, Live and SEO (one choice for the three).
  const [brandId, setBrandId] = useState(props.stats?.brand.id ?? props.sites?.items[0]?.brand.id ?? '');
  const sites = props.sites && props.sites.items.length > 0;
  const tabs = [
    { id: 'overview', label: t('tracking.tab.overview') },
    ...(sites ? [{ id: 'pages', label: t('tracking.tab.pages') }, { id: 'live', label: t('tracking.tab.live') }, { id: 'seo', label: t('tracking.tab.seo') }] : []),
    ...(props.links && props.options ? [{ id: 'links', label: t('tracking.tab.links'), count: props.links.items.length }] : []),
    ...(props.rules ? [{ id: 'rules', label: t('tracking.tab.rules') }] : []),
  ];
  return (
    <>
      <PageHeader title={t('tracking.app.title')} subtitle={t('tracking.app.subtitle')} />
      <Tabs id="website" label={t('tracking.app.tabs')} items={tabs} selected={tab} onSelect={(id) => setTab(id as WebsiteTab)} />
      <TabPanel tabsId="website" id="overview" selected={tab === 'overview'}>
        <Overview sites={props.sites} first={props.stats} timeZone={props.timeZone} grouping={props.grouping} />
      </TabPanel>
      {sites && (
        <>
          <TabPanel tabsId="website" id="pages" selected={tab === 'pages'}>
            {tab === 'pages' && <PagesPanel sites={props.sites} brandId={brandId} onBrand={setBrandId} grouping={props.grouping} />}
          </TabPanel>
          <TabPanel tabsId="website" id="live" selected={tab === 'live'}>
            {tab === 'live' && <LivePanel sites={props.sites} brandId={brandId} onBrand={setBrandId} timeZone={props.timeZone} grouping={props.grouping} />}
          </TabPanel>
          <TabPanel tabsId="website" id="seo" selected={tab === 'seo'}>
            {tab === 'seo' && <SeoPanel sites={props.sites} brandId={brandId} onBrand={setBrandId} timeZone={props.timeZone} grouping={props.grouping} />}
          </TabPanel>
        </>
      )}
      {props.links && props.options && (
        <TabPanel tabsId="website" id="links" selected={tab === 'links'}>
          <LinksPanel initial={props.links} options={props.options} campaignId={props.campaignId} timeZone={props.timeZone} grouping={props.grouping} />
        </TabPanel>
      )}
      {props.rules && (
        <TabPanel tabsId="website" id="rules" selected={tab === 'rules'}>
          <UtmRulesPanel initial={props.rules} />
        </TabPanel>
      )}
    </>
  );
}

const levelOf = (value: number, max: number) => (max > 0 ? ((value * 100) / max).toFixed(2) : '0.00');

function Overview(props: { sites: SitesAnswer | null; first: SiteStats | null; timeZone: string; grouping: Grouping }) {
  const { t } = useI18n();
  const [brandId, setBrandId] = useState(props.first?.brand.id ?? props.sites?.items[0]?.brand.id ?? '');
  const [days, setDays] = useState<'7' | '30' | '90'>(String(props.first?.days ?? 30) as '7' | '30' | '90');
  const [stats, setStats] = useState<SiteStats | null>(props.first);
  const [failed, setFailed] = useState(false);
  const n = (value: number) => formatNumber(value, props.grouping);

  useEffect(() => {
    if (!brandId || (stats && stats.brand.id === brandId && String(stats.days) === days)) return;
    let live = true;
    void api<SiteStats>(`/v1/tracking/sites/${brandId}/stats?days=${days}`).then((result) => {
      if (!live) return;
      setFailed(!result.ok);
      if (result.ok) setStats(result.data);
    });
    return () => {
      live = false;
    };
  }, [brandId, days, stats]);

  if (!props.sites || props.sites.items.length === 0) return <EmptyState title={t('tracking.overview.noSites')} text={t('tracking.overview.noSitesText')} />;
  const site = props.sites.items.find((item) => item.brand.id === brandId);
  const max = Math.max(0, ...(stats?.series ?? []).map((point) => point.views));
  return (
    <div className="tracking-stack tracking-section">
      <div className="tracking-toolbar">
        <SelectField label={t('tracking.brand')} value={brandId} options={props.sites.items.map((item) => ({ value: item.brand.id, label: item.brand.name }))} onChange={(event) => setBrandId(event.target.value)} />
        <SegmentedControl
          label={t('tracking.overview.period')}
          value={days}
          onChange={setDays}
          options={(['7', '30', '90'] as const).map((value) => ({ value, label: t('tracking.overview.days', { days: value }) }))}
        />
      </div>
      {site && (
        <div className="tracking-inline">
          <StatusChip tone={INSTALL_TONES[site.status]}>{t(`tracking.install.status.${codePart(site.status)}` as MessageKey)}</StatusChip>
          <span className="muted">{site.lastSeenAt ? t('tracking.install.lastSeen', { at: formatDateTime(t, site.lastSeenAt, props.timeZone), host: site.lastSeenHost ?? '—' }) : t('tracking.install.neverSeen')}</span>
          <Link href={`/settings/website-tracking?brand=${site.brand.id}`}>{t('tracking.overview.installLink')}</Link>
        </div>
      )}
      {failed && <p className="field-error">{t('tracking.overview.failed')}</p>}
      {stats && (
        <>
          <KpiStrip label={t('tracking.overview.numbers')}>
            <KpiCard label={t('tracking.overview.views')} value={n(stats.totals.views)} icon="view" />
            <KpiCard label={t('tracking.overview.consentedViews')} value={n(stats.totals.consentedViews)} icon="check" />
            <KpiCard label={t('tracking.overview.visitors')} value={n(stats.totals.visitors)} icon="person" />
            <KpiCard label={t('tracking.overview.events')} value={n(stats.totals.events)} icon="star" />
            <KpiCard label={t('tracking.overview.identified')} value={n(stats.totals.identified)} icon="customers" />
          </KpiStrip>
          <p className="muted">{t('tracking.overview.filtered', { bots: n(stats.totals.bots), blocked: n(stats.totals.blocked) })}</p>
          <Card title={t('tracking.overview.chartTitle')} titleAs="h2">
            {stats.series.length === 0 ? (
              <p className="muted">{t('tracking.overview.noData')}</p>
            ) : (
              <LineChart
                label={t('tracking.overview.chartLabel', { days: stats.days })}
                tableLabel={t('tracking.overview.day')}
                categories={stats.series.map((point) => ({ id: point.day, label: formatDate(t, `${point.day}T12:00:00Z`, 'UTC') }))}
                series={[
                  { id: 'views', label: t('tracking.overview.views'), tone: 'brand', points: stats.series.map((point) => ({ level: levelOf(point.views, max), valueText: n(point.views) })) },
                  { id: 'consented', label: t('tracking.overview.consentedViews'), tone: 'accent', points: stats.series.map((point) => ({ level: levelOf(point.consentedViews, max), valueText: n(point.consentedViews) })) },
                ]}
                highText={n(max)}
                lowText={n(0)}
              />
            )}
            <p className="muted">{t('tracking.overview.chartNote')}</p>
          </Card>
          <div className="tracking-grid">
            <Card title={t('tracking.overview.topPages')} titleAs="h2">
              <DataGrid
                label={t('tracking.overview.topPages')}
                rows={stats.topPages}
                rowKey={(row) => row.path}
                empty={<p className="muted">{t('tracking.overview.noData')}</p>}
                columns={[
                  { id: 'path', header: t('tracking.overview.page'), value: (row) => row.path, render: (row) => <bdi dir="ltr">{row.path}</bdi>, mobile: 'title' },
                  { id: 'views', header: t('tracking.overview.views'), value: (row) => n(row.views), align: 'end', mobile: true },
                ]}
              />
            </Card>
            <Card title={t('tracking.overview.topSources')} titleAs="h2">
              <DataGrid
                label={t('tracking.overview.topSources')}
                rows={stats.topSources}
                rowKey={(row) => row.source}
                empty={<p className="muted">{t('tracking.overview.noData')}</p>}
                columns={[
                  { id: 'source', header: t('tracking.overview.source'), value: (row) => (row.source === 'direct' ? t('tracking.overview.direct') : row.source), mobile: 'title' },
                  { id: 'views', header: t('tracking.overview.views'), value: (row) => n(row.views), align: 'end', mobile: true },
                ]}
              />
            </Card>
            <Card title={t('tracking.overview.topEvents')} titleAs="h2">
              <DataGrid
                label={t('tracking.overview.topEvents')}
                rows={stats.topEvents}
                rowKey={(row) => row.name}
                empty={<p className="muted">{t('tracking.overview.noEvents')}</p>}
                columns={[
                  { id: 'name', header: t('tracking.overview.event'), value: (row) => row.name, render: (row) => <bdi dir="ltr">{row.name}</bdi>, mobile: 'title' },
                  { id: 'count', header: t('tracking.overview.count'), value: (row) => n(row.count), align: 'end', mobile: true },
                ]}
              />
            </Card>
          </div>
          <Card title={t('tracking.overview.recent')} titleAs="h2">
            {stats.recent.length === 0 ? (
              <p className="muted">{t('tracking.overview.noRecent')}</p>
            ) : (
              <ul className="tracking-recent">
                {stats.recent.map((row, index) => (
                  <li key={`${row.at}-${index}`}>
                    <span>{row.kind === 'event' ? t('tracking.overview.recentEvent', { name: row.name ?? '' }) : t('tracking.overview.recentView')}</span>{' '}
                    <bdi dir="ltr">{row.path}</bdi>
                    {row.source && <span className="muted"> · {row.source}</span>}
                    <span className="muted"> · {formatDateTime(t, row.at, props.timeZone)}</span>
                  </li>
                ))}
              </ul>
            )}
            <p className="muted">{t('tracking.overview.recentNote')}</p>
          </Card>
        </>
      )}
    </div>
  );
}
