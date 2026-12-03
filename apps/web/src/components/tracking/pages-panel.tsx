'use client';

import { Button, Card, DataGrid, DateField, EmptyState, KpiCard, KpiStrip, SelectField, TextField, useToast } from '@whinora/whin-ui';
import { useEffect, useState } from 'react';
import { formatDate } from '@/i18n/dates';
import { formatNumber, type Grouping } from '@/i18n/format';
import { useI18n } from '@/i18n/i18n-provider';
import { downloadCsv } from '@/lib/analytics';
import { api, fieldErrors } from '@/lib/api-client';
import type { GoalsAnswer, PageCounts, PagesReport, SitesAnswer } from '@/lib/tracking';

const query = (filters: { from: string; to: string; campaign: string }) => {
  const params = new URLSearchParams();
  if (filters.from) params.set('from', filters.from);
  if (filters.to) params.set('to', filters.to);
  if (filters.campaign) params.set('campaign', filters.campaign);
  return params.toString();
};

/**
 * M11-04: Website & UTM › Pages. Which pages work: page views, visitors and visits (visitors who
 * agreed to analytics), where visits start, and conversions (form answers and the brand's goal
 * events) by page, source and campaign, for the company's dates. Export gives the same numbers as
 * CSV. No person is ever shown. content:edit chooses the goal events.
 */
export function PagesPanel(props: { sites: SitesAnswer | null; brandId: string; onBrand: (id: string) => void; grouping: Grouping }) {
  const { t } = useI18n();
  const toast = useToast();
  const [filters, setFilters] = useState({ from: '', to: '', campaign: '' });
  const [report, setReport] = useState<PagesReport | null>(null);
  const [campaigns, setCampaigns] = useState<PagesReport['campaigns']>([]);
  const [failed, setFailed] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const n = (value: number) => formatNumber(value, props.grouping);

  useEffect(() => {
    if (!props.brandId) return;
    let live = true;
    void api<PagesReport>(`/v1/tracking/sites/${props.brandId}/pages?${query(filters)}`).then((result) => {
      if (!live) return;
      if (!result.ok) {
        setFailed(result.problem.message || t('tracking.pages.failed'));
        return;
      }
      setFailed(null);
      setReport(result.data);
      // The campaign list comes from the unfiltered report (a filtered one shows only its own).
      if (!filters.campaign) setCampaigns(result.data.campaigns.filter((row) => row.key));
      if (!filters.from) setFilters((current) => ({ ...current, from: result.data.from, to: result.data.to }));
    });
    return () => {
      live = false;
    };
  }, [props.brandId, filters, t]);

  if (!props.sites || props.sites.items.length === 0) return <EmptyState title={t('tracking.overview.noSites')} text={t('tracking.overview.noSitesText')} />;

  const campaignName = (row: { campaignId: string | null; name: string | null; utmCampaign: string | null; key: string | null }) =>
    row.key === null ? t('tracking.pages.noCampaign') : row.name ? row.name : row.utmCampaign ? t('tracking.pages.utmCampaign', { tag: row.utmCampaign }) : t('tracking.pages.unknownCampaign');
  const sourceName = (source: string) => (source === 'direct' ? t('tracking.overview.direct') : source);
  const rate = (row: PageCounts) => (row.goalRate === null ? '—' : `${formatNumber(row.goalRate, props.grouping)} %`);
  const countColumns = () => [
    { id: 'views', header: t('tracking.overview.views'), value: (row: PageCounts) => n(row.views), align: 'end' as const, mobile: true },
    { id: 'visitors', header: t('tracking.pages.visitors'), value: (row: PageCounts) => n(row.visitors), align: 'end' as const },
    { id: 'visits', header: t('tracking.pages.visits'), value: (row: PageCounts) => n(row.visits), align: 'end' as const },
    { id: 'goals', header: t('tracking.pages.goals'), value: (row: PageCounts) => n(row.goals), align: 'end' as const },
    { id: 'forms', header: t('tracking.pages.forms'), value: (row: PageCounts) => n(row.forms), align: 'end' as const },
    { id: 'conversions', header: t('tracking.pages.conversions'), value: (row: PageCounts) => n(row.conversions), align: 'end' as const, mobile: true },
    { id: 'rate', header: t('tracking.pages.goalRate'), value: (row: PageCounts) => rate(row), align: 'end' as const },
  ];

  async function exportCsv() {
    setExporting(true);
    const ok = await downloadCsv(`/v1/tracking/sites/${props.brandId}/pages/export.csv?${query(filters)}`, 'page-analytics.csv');
    setExporting(false);
    toast.show({ tone: ok ? 'success' : 'error', message: t(ok ? 'tracking.pages.exported' : 'tracking.pages.exportFailed') });
  }

  return (
    <div className="tracking-stack tracking-section">
      <div className="tracking-toolbar">
        <SelectField label={t('tracking.brand')} value={props.brandId} options={props.sites.items.map((item) => ({ value: item.brand.id, label: item.brand.name }))} onChange={(event) => props.onBrand(event.target.value)} />
        <DateField label={t('tracking.pages.from')} value={filters.from} onChange={(event) => event.target.value && setFilters({ ...filters, from: event.target.value })} />
        <DateField label={t('tracking.pages.to')} value={filters.to} onChange={(event) => event.target.value && setFilters({ ...filters, to: event.target.value })} />
        <SelectField
          label={t('tracking.pages.campaign')}
          value={filters.campaign}
          options={[{ value: '', label: t('tracking.pages.allCampaigns') }, ...campaigns.map((row) => ({ value: row.key!, label: campaignName(row) }))]}
          onChange={(event) => setFilters({ ...filters, campaign: event.target.value })}
        />
        <div className="tracking-toolbar-actions">
          <Button icon="export" onClick={() => void exportCsv()} loading={exporting} disabled={!report}>
            {t('tracking.pages.export')}
          </Button>
        </div>
      </div>
      {failed && (
        <p className="field-error" role="alert">
          {failed}
        </p>
      )}
      {report && (
        <>
          <p className="muted">{t('tracking.pages.range', { from: formatDate(t, `${report.from}T12:00:00Z`, 'UTC'), to: formatDate(t, `${report.to}T12:00:00Z`, 'UTC'), zone: report.timeZone })}</p>
          <KpiStrip label={t('tracking.pages.numbers')}>
            <KpiCard label={t('tracking.pages.consentedViews')} value={n(report.totals.views)} icon="view" />
            <KpiCard label={t('tracking.pages.visitors')} value={n(report.totals.visitors)} icon="person" />
            <KpiCard label={t('tracking.pages.visits')} value={n(report.totals.visits)} icon="check" />
            <KpiCard label={t('tracking.pages.conversions')} value={n(report.totals.conversions)} icon="star" />
            <KpiCard label={t('tracking.pages.goalRate')} value={rate(report.totals)} icon="customers" />
          </KpiStrip>
          <p className="muted">
            {report.totals.allViews !== null ? t('tracking.pages.allViewsNote', { views: n(report.totals.allViews) }) : t('tracking.pages.campaignNote')} {t('tracking.pages.conversionsNote')}
          </p>
          <Card title={t('tracking.pages.topPages')} titleAs="h2">
            <DataGrid
              label={t('tracking.pages.topPages')}
              rows={report.pages}
              rowKey={(row) => row.path ?? '_unknown'}
              empty={<p className="muted">{t('tracking.overview.noData')}</p>}
              columns={[
                { id: 'path', header: t('tracking.overview.page'), value: (row) => row.path ?? t('tracking.pages.unknownPage'), render: (row) => (row.path ? <bdi dir="ltr">{row.path}</bdi> : t('tracking.pages.unknownPage')), mobile: 'title' },
                { id: 'entries', header: t('tracking.pages.entries'), value: (row) => n(row.entries), align: 'end' },
                ...countColumns(),
              ]}
            />
          </Card>
          <div className="tracking-grid tracking-grid-wide">
            <Card title={t('tracking.pages.sources')} titleAs="h2">
              <DataGrid
                label={t('tracking.pages.sources')}
                rows={report.sources}
                rowKey={(row) => row.source}
                empty={<p className="muted">{t('tracking.overview.noData')}</p>}
                columns={[{ id: 'source', header: t('tracking.overview.source'), value: (row) => sourceName(row.source), render: (row) => <bdi dir="ltr">{sourceName(row.source)}</bdi>, mobile: 'title' }, ...countColumns()]}
              />
            </Card>
            <Card title={t('tracking.pages.byCampaign')} titleAs="h2">
              <DataGrid
                label={t('tracking.pages.byCampaign')}
                rows={report.campaigns}
                rowKey={(row) => row.key ?? '_none'}
                empty={<p className="muted">{t('tracking.overview.noData')}</p>}
                columns={[
                  { id: 'campaign', header: t('tracking.pages.campaign'), value: (row) => campaignName(row), mobile: 'title' },
                  { id: 'clicks', header: t('tracking.pages.linkClicks'), value: (row) => n(row.linkClicks), align: 'end' },
                  ...countColumns(),
                ]}
              />
            </Card>
          </div>
          <GoalEvents brandId={props.brandId} goals={report.goalEvents} canEdit={report.canEditGoals} onSaved={() => setFilters({ ...filters })} />
        </>
      )}
    </div>
  );
}

/** The custom events this brand counts as conversions (content:edit changes them). */
function GoalEvents(props: { brandId: string; goals: string[]; canEdit: boolean; onSaved: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [answer, setAnswer] = useState<GoalsAnswer | null>(null);
  const [text, setText] = useState(props.goals.join(', '));
  const [error, setError] = useState<string | undefined>(undefined);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let live = true;
    void api<GoalsAnswer>(`/v1/tracking/sites/${props.brandId}/goals`).then((result) => {
      if (live && result.ok) {
        setAnswer(result.data);
        setText(result.data.goalEvents.join(', '));
      }
    });
    return () => {
      live = false;
    };
  }, [props.brandId]);

  async function save() {
    setSaving(true);
    setError(undefined);
    const goalEvents = text
      .split(/[\s,]+/)
      .map((name) => name.trim())
      .filter(Boolean);
    const result = await api<GoalsAnswer>(`/v1/tracking/sites/${props.brandId}/goals`, { method: 'PUT', body: { goalEvents } });
    setSaving(false);
    if (!result.ok) {
      const fields = fieldErrors(result.problem);
      setError(Object.values(fields)[0] ?? result.problem.message);
      return;
    }
    setAnswer(result.data);
    setText(result.data.goalEvents.join(', '));
    toast.show({ tone: 'success', message: t('tracking.pages.goalsSaved') });
    props.onSaved();
  }

  return (
    <Card title={t('tracking.pages.goalsTitle')} titleAs="h2">
      <div className="tracking-stack">
        <p className="muted">{t('tracking.pages.goalsIntro')}</p>
        {props.canEdit ? (
          <div className="tracking-toolbar">
            <TextField label={t('tracking.pages.goalsField')} help={t('tracking.pages.goalsHelp')} value={text} error={error} onChange={(event) => setText(event.target.value)} dir="ltr" />
            <Button variant="primary" onClick={() => void save()} loading={saving}>
              {t('tracking.pages.goalsSave')}
            </Button>
          </div>
        ) : (
          <p>
            <bdi dir="ltr">{props.goals.join(', ')}</bdi>
          </p>
        )}
        {answer && answer.seen.length > 0 && <p className="muted">{t('tracking.pages.goalsSeen', { names: answer.seen.join(', ') })}</p>}
      </div>
    </Card>
  );
}
