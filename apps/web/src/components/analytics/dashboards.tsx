'use client';

import { Amount, Button, Card, CheckboxField, ConfirmDialog, EmptyState, PageHeader, SelectField, TextField, useToast } from '@whinora/whin-ui';
import { useEffect, useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { amountDigits, formatNumber, type Grouping } from '@/i18n/format';
import { useI18n } from '@/i18n/i18n-provider';
import { type BuiltInWidget, type Dashboard, type DashboardList, type HomeFigures, partsOf, type Widget, WIDGET_TYPES, type WidgetType } from '@/lib/analytics';
import { api } from '@/lib/api-client';
import { AnalyticsBarChart, AnalyticsNav, keyPart, useChannelLabel } from './analytics-bits';
import { InsightWidgetView } from '@/components/insights/insight-widget';
import { FunnelFigures, MoneyFigures, RangeBar, ReachFigures, useFigures } from './home-figures';

const DEFAULT_SIZE: Record<WidgetType, Widget['size']> = { figures: 'wide', money: 'wide', reach: 'wide', spend_revenue: 'wide', top_campaigns: 'small', funnel: 'small', attribution: 'small' };
type Draft = { id: string | null; name: string; shared: boolean; widgets: Widget[] };

/**
 * M10-01: saved dashboards. Pick built-in widgets (figures, money, reach, a spend and revenue chart,
 * top campaigns, a small funnel, a small attribution), put them in order in a two-column grid (wide
 * widgets take the whole row), save them for yourself, and share one with the company if you see
 * every brand. Every widget's data is read with the reader's own rights.
 */
export function DashboardsPage(props: { first: DashboardList; figures: HomeFigures; grouping: Grouping }) {
  const { t } = useI18n();
  const toast = useToast();
  const [list, setList] = useState(props.first);
  const [selected, setSelected] = useState<string | null>(props.first.items[0]?.id ?? null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<Dashboard | null>(null);
  const current = list.items.find((item) => item.id === selected) ?? null;
  const widgets = draft?.widgets ?? current?.widgets ?? [];
  const figures = useFigures(props.figures, partsOf(widgets));
  const parts = partsOf(widgets);

  // Load the parts the shown widgets need.
  useEffect(() => {
    void figures.load(figures.range, false, parts);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parts]);

  async function reload(focus?: string | null) {
    const result = await api<DashboardList>('/v1/analytics/dashboards');
    if (result.ok) {
      setList(result.data);
      setSelected(focus === undefined ? (result.data.items[0]?.id ?? null) : focus);
    }
  }

  async function save() {
    if (!draft) return;
    setSaving(true);
    setProblem(null);
    const body = { name: draft.name, widgets: draft.widgets, shared: draft.shared };
    const result = draft.id ? await api<Dashboard>(`/v1/analytics/dashboards/${draft.id}`, { method: 'PUT', body }) : await api<Dashboard>('/v1/analytics/dashboards', { method: 'POST', body });
    setSaving(false);
    if (!result.ok) {
      setProblem(result.problem.fields[0]?.message ?? result.problem.message);
      return;
    }
    toast.show({ tone: 'success', message: t('dash.saved', { name: result.data.name }) });
    setDraft(null);
    await reload(result.data.id);
  }

  async function remove(item: Dashboard) {
    const result = await api(`/v1/analytics/dashboards/${item.id}`, { method: 'DELETE' });
    setDeleting(null);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    toast.show({ tone: 'success', message: t('dash.deleted', { name: item.name }) });
    await reload();
  }

  const typeLabel = (type: WidgetType) => t(`dash.widget.${keyPart(type)}` as MessageKey);
  const widgetLabel = (widget: Widget) => (widget.type === 'insight' ? widget.title : typeLabel(widget.type));
  const move = (index: number, by: number) => {
    if (!draft) return;
    const next = [...draft.widgets];
    const [item] = next.splice(index, 1);
    next.splice(Math.max(0, Math.min(next.length, index + by)), 0, item!);
    setDraft({ ...draft, widgets: next });
  };

  return (
    <div className="analytics-page">
      <PageHeader
        title={t('analytics.title')}
        subtitle={t('dash.subtitle')}
        actions={
          list.canCreate && !draft ? (
            <Button variant="primary" icon="add" onClick={() => setDraft({ id: null, name: '', shared: false, widgets: [{ id: 'w1', type: 'figures', size: 'wide' }, { id: 'w2', type: 'money', size: 'wide' }] })}>
              {t('dash.new')}
            </Button>
          ) : undefined
        }
      />
      <AnalyticsNav current="dashboards" />
      <div className="dash-layout">
        <Card title={t('dash.listTitle')}>
          {list.items.length === 0 ? (
            <p className="muted">{t('dash.none')}</p>
          ) : (
            <ul className="dash-list">
              {list.items.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    aria-current={item.id === selected && !draft ? 'true' : undefined}
                    onClick={() => {
                      setDraft(null);
                      setSelected(item.id);
                    }}
                  >
                    <bdi>{item.name}</bdi>
                    <span className="muted">{item.mine ? (item.shared ? t('dash.mineShared') : t('dash.minePrivate')) : t('dash.sharedBy', { name: item.owner.name })}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {!list.canCreate && <p className="muted">{t('dash.readOnly')}</p>}
        </Card>
        <div className="analytics-page">
          {draft ? (
            <Card title={draft.id ? t('dash.editTitle') : t('dash.newTitle')}>
              <div className="dash-editor">
                <TextField label={t('dash.name')} value={draft.name} maxLength={80} onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
                {list.canShare ? <CheckboxField label={t('dash.share')} checked={draft.shared} onChange={(event) => setDraft({ ...draft, shared: event.target.checked })} /> : <p className="muted">{t('dash.shareNotAllowed')}</p>}
                <ol className="dash-bars" aria-label={t('dash.widgets')}>
                  {draft.widgets.map((widget, index) => (
                    <li key={widget.id} className="dash-editor-row">
                      {widget.type === 'insight' ? (
                        <p className="dash-insight-title">
                          <span className="muted">{t('dash.widget.insight')}</span> <bdi>{widget.title}</bdi>
                        </p>
                      ) : (
                        <SelectField label={t('dash.widgetType', { n: index + 1 })} value={widget.type} options={WIDGET_TYPES.map((type) => ({ value: type, label: typeLabel(type) }))} onChange={(event) => setDraft({ ...draft, widgets: draft.widgets.map((item) => (item.id === widget.id ? { id: item.id, size: item.size, type: event.target.value as WidgetType } : item)) })} />
                      )}
                      <SelectField label={t('dash.size')} value={widget.size} options={[{ value: 'small', label: t('dash.sizeSmall') }, { value: 'wide', label: t('dash.sizeWide') }]} onChange={(event) => setDraft({ ...draft, widgets: draft.widgets.map((item) => (item.id === widget.id ? { ...item, size: event.target.value as Widget['size'] } : item)) })} />
                      <Button size="sm" icon="up" disabled={index === 0} onClick={() => move(index, -1)} aria-label={t('dash.moveUp', { name: widgetLabel(widget) })}>
                        {t('dash.up')}
                      </Button>
                      <Button size="sm" icon="down" disabled={index === draft.widgets.length - 1} onClick={() => move(index, 1)} aria-label={t('dash.moveDown', { name: widgetLabel(widget) })}>
                        {t('dash.down')}
                      </Button>
                      <Button size="sm" variant="tertiary" icon="delete" onClick={() => setDraft({ ...draft, widgets: draft.widgets.filter((item) => item.id !== widget.id) })} aria-label={t('dash.removeWidget', { name: widgetLabel(widget) })}>
                        {t('dash.remove')}
                      </Button>
                    </li>
                  ))}
                </ol>
                <div className="dash-actions">
                  <Button
                    icon="add"
                    disabled={draft.widgets.length >= list.maxWidgets}
                    onClick={() => {
                      const used = new Set(draft.widgets.map((item) => item.id));
                      let n = draft.widgets.length + 1;
                      while (used.has(`w${n}`)) n += 1;
                      const type: WidgetType = WIDGET_TYPES.find((each) => !draft.widgets.some((item) => item.type === each)) ?? 'figures';
                      setDraft({ ...draft, widgets: [...draft.widgets, { id: `w${n}`, type, size: DEFAULT_SIZE[type] }] });
                    }}
                  >
                    {t('dash.addWidget')}
                  </Button>
                </div>
                {problem && (
                  <p className="field-error" role="alert">
                    {problem}
                  </p>
                )}
                <div className="dash-actions">
                  <Button variant="primary" icon="save" loading={saving} onClick={() => void save()}>
                    {t('dash.save')}
                  </Button>
                  <Button variant="tertiary" onClick={() => setDraft(null)}>
                    {t('dash.cancel')}
                  </Button>
                </div>
              </div>
            </Card>
          ) : (
            current && (
              <Card
                title={current.name}
                actions={
                  current.canEdit ? (
                    <div className="dash-actions">
                      <Button size="sm" icon="edit" onClick={() => setDraft({ id: current.id, name: current.name, shared: current.shared, widgets: current.widgets })}>
                        {t('dash.edit')}
                      </Button>
                      <Button size="sm" variant="tertiary" icon="delete" onClick={() => setDeleting(current)}>
                        {t('dash.delete')}
                      </Button>
                    </div>
                  ) : undefined
                }
              >
                <p className="muted">{current.mine ? (current.shared ? t('dash.mineShared') : t('dash.minePrivate')) : t('dash.sharedBy', { name: current.owner.name })}</p>
              </Card>
            )
          )}
          {!current && !draft ? (
            <EmptyState title={t('dash.emptyTitle')} text={list.canCreate ? t('dash.emptyText') : t('dash.emptyReadOnly')} />
          ) : (
            <>
              <Card title={t('dash.period')}>
                <RangeBar range={figures.range} data={figures.data} busy={figures.busy} failed={figures.failed} onChange={(next, refresh) => void figures.load(next, refresh, parts)} />
              </Card>
              {widgets.length === 0 ? (
                <p className="muted">{t('dash.noWidgets')}</p>
              ) : (
                <div className="dash-grid">
                  {widgets.map((widget) => (
                    <section key={widget.id} className="dash-widget" data-size={widget.size} aria-label={widgetLabel(widget)}>
                      {widget.type === 'insight' ? <InsightWidgetView widget={widget} /> : <WidgetView widget={widget} data={figures.data} grouping={props.grouping} title={typeLabel(widget.type)} />}
                    </section>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </div>
      <ConfirmDialog
        open={deleting !== null}
        title={t('dash.deleteTitle')}
        description={t('dash.deleteText', { name: deleting?.name ?? '' })}
        confirmLabel={t('dash.delete')}
        onConfirm={() => deleting && void remove(deleting)}
        onCancel={() => setDeleting(null)}
      />
    </div>
  );
}

/** One widget, drawn from the figures (and the parts it asked for). */
function WidgetView(props: { widget: BuiltInWidget; data: HomeFigures; grouping: Grouping; title: string }) {
  const { t } = useI18n();
  const channel = useChannelLabel();
  const { data, grouping } = props;
  const count = (value: number | null) => (value === null ? '—' : formatNumber(value, grouping));
  switch (props.widget.type) {
    case 'figures':
      return (
        <Card title={props.title}>
          <FunnelFigures data={data} grouping={grouping} />
        </Card>
      );
    case 'money':
      return (
        <Card title={props.title}>
          <MoneyFigures data={data} grouping={grouping} />
        </Card>
      );
    case 'reach':
      return (
        <Card title={props.title}>
          <ReachFigures data={data} grouping={grouping} />
        </Card>
      );
    case 'top_campaigns': {
      const rows = data.campaigns?.rows ?? [];
      const currency = data.campaigns?.currency ?? null;
      return (
        <Card title={props.title}>
          {rows.length === 0 ? (
            <p className="muted">{t('dash.noData')}</p>
          ) : (
            <div className="analytics-scroll">
              <table className="analytics-table">
                <caption className="sr-only">{props.title}</caption>
                <thead>
                  <tr>
                    <th scope="col">{t('analytics.col.campaign')}</th>
                    <th scope="col">{t('analytics.col.leads')}</th>
                    <th scope="col">{t('analytics.col.sqls')}</th>
                    <th scope="col">{t('analytics.col.won')}</th>
                    {currency && <th scope="col">{t('analytics.col.revenue', { currency })}</th>}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.key}>
                      <th scope="row">
                        <bdi>{row.label ?? row.key}</bdi>
                      </th>
                      <td className="ltr">{count(row.leads)}</td>
                      <td className="ltr">{count(row.sqls)}</td>
                      <td className="ltr">{count(row.won)}</td>
                      {currency && <td>{row.revenue ? <Amount value={amountDigits(row.revenue, currency, grouping)} currency={currency} showCurrency={false} /> : '—'}</td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      );
    }
    case 'spend_revenue': {
      const currency = data.campaigns?.currency ?? null;
      const rows = (data.campaigns?.rows ?? []).filter((row) => Number(row.spend ?? 0) > 0 || Number(row.revenue ?? 0) > 0);
      if (!currency) {
        return (
          <Card title={props.title}>
            <p className="muted">{t('home.figures.noMoney')}</p>
          </Card>
        );
      }
      const max = rows.reduce((top, row) => Math.max(top, Number(row.spend ?? 0), Number(row.revenue ?? 0)), 0);
      const level = (value: string | undefined) => (max > 0 ? ((Number(value ?? 0) * 100) / max).toFixed(2) : '0');
      const money = (value: string | undefined) => `${currency} ${amountDigits(value ?? '0', currency, grouping)}`;
      return (
        <Card title={t('dash.spendRevenueTitle', { currency })}>
          {rows.length === 0 ? (
            <p className="muted">{t('dash.noData')}</p>
          ) : (
            <AnalyticsBarChart
              label={t('dash.spendRevenueTitle', { currency })}
              tableLabel={t('analytics.col.campaign')}
              categories={rows.map((row) => ({ id: row.key, label: row.label ?? row.key }))}
              series={[
                { id: 'spend', label: t('analytics.chart.spend'), tone: 'accent', points: rows.map((row) => ({ level: level(row.spend), valueText: money(row.spend) })) },
                { id: 'revenue', label: t('analytics.chart.revenue'), tone: 'brand', points: rows.map((row) => ({ level: level(row.revenue), valueText: money(row.revenue) })) },
              ]}
              highText={money(String(max))}
              lowText={`${currency} 0`}
            />
          )}
        </Card>
      );
    }
    case 'funnel':
      return (
        <Card title={props.title}>
          <ul className="dash-bars">
            {(data.funnel?.stages ?? []).map((stage) => (
              <li key={stage.key}>
                <span className="dash-bar-head">
                  <span>{t(`analytics.stage.${stage.key}` as MessageKey)}</span>
                  <span className="ltr">
                    {count(stage.count)}
                    {stage.rate !== null && ` · ${t('analytics.percent', { value: stage.rate })}`}
                  </span>
                </span>
                <span className="dash-bar" aria-hidden="true">
                  <span style={{ inlineSize: `${stage.level}%` }} />
                </span>
              </li>
            ))}
          </ul>
        </Card>
      );
    case 'attribution':
      return (
        <Card title={props.title}>
          {(data.attribution?.rows ?? []).length === 0 ? (
            <p className="muted">{t('dash.noData')}</p>
          ) : (
            <ul className="dash-bars">
              {(data.attribution?.rows ?? []).map((row) => (
                <li key={row.key}>
                  <span className="dash-bar-head">
                    <span>{row.key.startsWith('_') ? t('analytics.noTouch') : channel(row.key)}</span>
                    <span className="ltr">{row.leads}</span>
                  </span>
                  <span className="dash-bar" aria-hidden="true">
                    <span style={{ inlineSize: `${row.level}%` }} />
                  </span>
                </li>
              ))}
            </ul>
          )}
          <p className="muted">{t('dash.attributionNote')}</p>
        </Card>
      );
    default:
      return null;
  }
}
