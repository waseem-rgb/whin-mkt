'use client';

import { BarChart, Button, Card, DataGrid, EmptyState, KpiCard, KpiStrip, SelectField } from '@whinora/whin-ui';
import { useCallback, useEffect, useState } from 'react';
import { formatDateTime } from '@/i18n/dates';
import { formatNumber, type Grouping } from '@/i18n/format';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';
import { LIVE_REFRESH_MS, type LiveAnswer, type SitesAnswer } from '@/lib/tracking';

const levelOf = (value: number, max: number) => (max > 0 ? ((value * 100) / max).toFixed(2) : '0.00');

/**
 * M11-04: Website & UTM › Live. The last 30 minutes of the brand's site (visitors who agreed to
 * analytics): who is on the site now, page views per minute, the pages and sources, the latest
 * hits. Asked again every 15 seconds while the page is visible. No person is ever shown.
 */
export function LivePanel(props: { sites: SitesAnswer | null; brandId: string; onBrand: (id: string) => void; timeZone: string; grouping: Grouping }) {
  const { t } = useI18n();
  const [live, setLive] = useState<LiveAnswer | null>(null);
  const [failed, setFailed] = useState(false);
  const n = (value: number) => formatNumber(value, props.grouping);

  const load = useCallback(async () => {
    if (!props.brandId) return;
    const result = await api<LiveAnswer>(`/v1/tracking/sites/${props.brandId}/live`);
    setFailed(!result.ok);
    if (result.ok) setLive(result.data);
  }, [props.brandId]);

  useEffect(() => {
    void load();
    const timer = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') void load();
    }, LIVE_REFRESH_MS);
    return () => clearInterval(timer);
  }, [load]);

  if (!props.sites || props.sites.items.length === 0) return <EmptyState title={t('tracking.overview.noSites')} text={t('tracking.overview.noSitesText')} />;
  const max = Math.max(0, ...(live?.perMinute ?? []));
  return (
    <div className="tracking-stack tracking-section">
      <div className="tracking-toolbar">
        <SelectField label={t('tracking.brand')} value={props.brandId} options={props.sites.items.map((item) => ({ value: item.brand.id, label: item.brand.name }))} onChange={(event) => props.onBrand(event.target.value)} />
        <div className="tracking-toolbar-actions tracking-inline">
          {live && (
            <span className="muted" aria-live="polite">
              {t('tracking.live.updated', { at: formatDateTime(t, live.at, props.timeZone) })}
            </span>
          )}
          <Button icon="refresh" onClick={() => void load()}>
            {t('tracking.live.refresh')}
          </Button>
        </div>
      </div>
      <p className="muted">{t('tracking.live.intro')}</p>
      {failed && (
        <p className="field-error" role="alert">
          {t('tracking.live.failed')}
        </p>
      )}
      {live && (
        <>
          <KpiStrip label={t('tracking.live.numbers')}>
            <KpiCard label={t('tracking.live.activeNow')} value={n(live.activeNow)} icon="person" />
            <KpiCard label={t('tracking.live.views')} value={n(live.views)} icon="view" />
            <KpiCard label={t('tracking.live.visitors')} value={n(live.visitors)} icon="customers" />
            <KpiCard label={t('tracking.live.conversions')} value={n(live.goals + live.forms)} icon="star" />
          </KpiStrip>
          <Card title={t('tracking.live.chartTitle')} titleAs="h2">
            <BarChart
              label={t('tracking.live.chartLabel')}
              tableLabel={t('tracking.live.minute')}
              categories={live.perMinute.map((_, index) => ({ id: String(index), label: index === live.perMinute.length - 1 ? t('tracking.live.now') : t('tracking.live.minutesAgo', { minutes: live.perMinute.length - 1 - index }) }))}
              series={[{ id: 'views', label: t('tracking.live.views'), tone: 'brand', points: live.perMinute.map((value) => ({ level: levelOf(value, max), valueText: n(value) })) }]}
              highText={n(max)}
              lowText={n(0)}
            />
          </Card>
          <div className="tracking-grid">
            <Card title={t('tracking.live.pages')} titleAs="h2">
              <DataGrid
                label={t('tracking.live.pages')}
                rows={live.pages}
                rowKey={(row) => row.path}
                empty={<p className="muted">{t('tracking.live.none')}</p>}
                columns={[
                  { id: 'path', header: t('tracking.overview.page'), value: (row) => row.path, render: (row) => <bdi dir="ltr">{row.path}</bdi>, mobile: 'title' },
                  { id: 'views', header: t('tracking.overview.views'), value: (row) => n(row.views), align: 'end', mobile: true },
                  { id: 'visitors', header: t('tracking.pages.visitors'), value: (row) => n(row.visitors), align: 'end' },
                ]}
              />
            </Card>
            <Card title={t('tracking.live.sources')} titleAs="h2">
              <DataGrid
                label={t('tracking.live.sources')}
                rows={live.sources}
                rowKey={(row) => row.source}
                empty={<p className="muted">{t('tracking.live.none')}</p>}
                columns={[
                  { id: 'source', header: t('tracking.overview.source'), value: (row) => (row.source === 'direct' ? t('tracking.overview.direct') : row.source), mobile: 'title' },
                  { id: 'views', header: t('tracking.overview.views'), value: (row) => n(row.views), align: 'end', mobile: true },
                ]}
              />
            </Card>
          </div>
          <Card title={t('tracking.live.recent')} titleAs="h2">
            {live.recent.length === 0 ? (
              <p className="muted">{t('tracking.live.none')}</p>
            ) : (
              <ul className="tracking-recent">
                {live.recent.map((row, index) => (
                  <li key={`${row.at}-${index}`}>
                    <span>{row.kind === 'event' ? t(row.goal ? 'tracking.live.goalEvent' : 'tracking.overview.recentEvent', { name: row.name ?? '' }) : t('tracking.overview.recentView')}</span> <bdi dir="ltr">{row.path}</bdi>
                    {row.source && <span className="muted"> · {row.source}</span>}
                    <span className="muted"> · {formatDateTime(t, row.at, props.timeZone)}</span>
                  </li>
                ))}
              </ul>
            )}
            <p className="muted">{t('tracking.live.formsNote', { forms: n(live.forms) })}</p>
          </Card>
        </>
      )}
    </div>
  );
}
