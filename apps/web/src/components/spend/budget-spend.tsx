'use client';

import { Button, Card, ConfirmDialog, DataGrid, EmptyState, ErrorState, type GridColumn, KpiCard, KpiStrip, Modal, PageHeader, SelectField, Skeleton, StatusChip, Tabs, useToast } from '@whinora/whin-ui';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { formatDate, formatDateTime } from '@/i18n/dates';
import { formatMoney, type Grouping } from '@/i18n/format';
import { PacingAlerts, PacingChip, type Pacing, usePacing } from './pacing';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';
import { channelKey } from '@/lib/plans';
import { KNOWN_REASONS, type GroupTotals, type LineTotals, type Overview, type PlanTotals, reasonKey, type SourceView, SYNC_TONE, syncKey, type Target, type UntaggedItem } from '@/lib/spend';
import { Money } from '../plans/plan-editors';
import { SpendEntries } from './spend-entries';

export type SpendTab = 'overview' | 'entries' | 'untagged';
const TABS: SpendTab[] = ['overview', 'entries', 'untagged'];

/** M03-04, M03-03: Budget & spend — overview per plan, spend entries, untagged spend. */
export function BudgetSpend(props: { initial: Overview | null; tab: SpendTab; grouping: Grouping; timeZone: string; canSwitchSource: boolean }) {
  const { t } = useI18n();
  const toast = useToast();
  const [data, setData] = useState<Overview | null | 'error'>(props.initial ?? 'error');
  const [tab, setTab] = useState<SpendTab>(props.tab);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState<'finance' | 'builtin' | null>(null);

  const load = useCallback(async (planId?: string) => {
    const result = await api<Overview>(`/v1/spend/overview${planId ? `?planId=${encodeURIComponent(planId)}` : ''}`);
    setData(result.ok ? result.data : 'error');
  }, []);

  if (data === 'error' || data === null) return <ErrorState title={t('spend.loadFailed')} />;
  const planId = data.plan?.planId;

  async function act(path: string, body: unknown, done: string) {
    setBusy(true);
    const result = await api<SourceView>(path, { method: 'POST', body });
    setBusy(false);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    if (result.data.refreshStatus === 'failed') toast.show({ tone: 'error', message: t('spend.source.failed', { reason: t(reasonKey(result.data.refreshReason)) }) });
    else toast.show({ tone: 'success', message: done });
    await load(planId);
  }

  const select = (id: string) => {
    setTab(id as SpendTab);
    window.history.replaceState(null, '', `/budget?tab=${id}`);
  };

  return (
    <>
      <PageHeader
        linkAs={Link}
        title={t('spend.title')}
        subtitle={t('spend.subtitle')}
        actions={
          <div className="spend-actions">
            {data.can.refresh && data.source === 'finance' && (
              <Button icon="refresh" disabled={busy} onClick={() => void act('/v1/spend/refresh', {}, t('spend.refreshed'))}>
                {t('spend.refresh')}
              </Button>
            )}
            {props.canSwitchSource && data.can.switchSource && (
              <Button disabled={busy} onClick={() => setAsking(data.source === 'finance' ? 'builtin' : 'finance')}>
                {data.source === 'finance' ? t('spend.source.useBuiltin') : t('spend.source.useFinance')}
              </Button>
            )}
          </div>
        }
      />
      <SourceLine view={data} timeZone={props.timeZone} />
      <Tabs id="spend" className="spend-tabs" label={t('spend.tabsLabel')} items={TABS.map((id) => ({ id, label: t(`spend.tab.${id}` as const) }))} selected={tab} onSelect={select} />
      <div role="tabpanel" id={`spend-panel-${tab}`} aria-labelledby={`spend-tab-${tab}`}>
        {tab === 'overview' && <OverviewPanel data={data} grouping={props.grouping} onPlan={(id) => void load(id)} onChanged={() => void load(planId)} />}
        {tab === 'entries' && <SpendEntries currency={data.currency} source={data.source} canEdit={data.can.edit} targets={data.targets} grouping={props.grouping} />}
        {tab === 'untagged' && <UntaggedPanel targets={data.targets} canEdit={data.can.edit} grouping={props.grouping} onChanged={() => void load(planId)} />}
      </div>
      <ConfirmDialog
        open={asking !== null}
        title={asking === 'finance' ? t('spend.source.confirmFinanceTitle') : t('spend.source.confirmBuiltinTitle')}
        description={asking === 'finance' ? t('spend.source.confirmFinanceText') : t('spend.source.confirmBuiltinText')}
        confirmLabel={asking === 'finance' ? t('spend.source.useFinance') : t('spend.source.useBuiltin')}
        onCancel={() => setAsking(null)}
        onConfirm={() => {
          const to = asking;
          setAsking(null);
          void act('/v1/spend/source', { source: to }, t('spend.source.switched'));
        }}
      />
    </>
  );
}

/** "Spend: from WHIN-Finance · refreshed 10:42" — shown above every figure. */
export function SourceLine(props: { view: Pick<SourceView, 'source' | 'refreshedAt' | 'refreshStatus' | 'refreshReason' | 'financeConnected'>; timeZone: string }) {
  const { t } = useI18n();
  const { view } = props;
  const finance = view.source === 'finance';
  return (
    <div className="spend-source" role="status">
      <StatusChip tone={finance ? "info" : "neutral"}>{finance ? t('spend.source.finance') : t('spend.source.builtin')}</StatusChip>
      {finance && <span className="spend-muted">{view.refreshedAt ? t('spend.source.refreshed', { time: formatDateTime(t, view.refreshedAt, props.timeZone) }) : t('spend.source.never')}</span>}
      {finance && view.refreshStatus === 'failed' && <StatusChip tone="error">{t('spend.source.failed', { reason: t(reasonKey(KNOWN_REASONS.includes(view.refreshReason ?? '') ? view.refreshReason : 'not_reachable')) })}</StatusChip>}
      {finance && !view.financeConnected && <span className="spend-muted">{t('spend.source.notConnected')}</span>}
    </div>
  );
}

function OverviewPanel(props: { data: Overview; grouping: Grouping; onPlan: (id: string) => void; onChanged: () => void }) {
  const { t } = useI18n();
  const { data } = props;
  if (!data.plans.length || !data.plan) return <EmptyState icon="empty" title={t('spend.noPlans')} text={t('spend.noPlansText')} />;
  const plan = data.plan;
  const status = data.plans.find((item) => item.id === plan.planId)?.status;
  return <OverviewBody {...props} plan={plan} status={status} />;
}

function OverviewBody(props: { data: Overview; plan: PlanTotals; status: string | undefined; grouping: Grouping; onPlan: (id: string) => void; onChanged: () => void }) {
  const { t } = useI18n();
  const { data, plan, status } = props;
  // M03-06: pacing chips and alerts for the chosen plan.
  const { pacing, reload } = usePacing(plan.planId);
  return (
    <div className="spend-overview">
      <div className="spend-plan-pick">
        <SelectField label={t('spend.plan')} value={plan.planId} options={data.plans.map((item) => ({ value: item.id, label: item.name }))} onChange={(e) => props.onPlan(e.target.value)} />
      </div>
      <PlanFigures plan={plan} grouping={props.grouping} />
      {pacing && pacing.alerts.length > 0 && <PacingAlerts pacing={pacing} grouping={props.grouping} onChanged={() => void reload()} />}
      <LineTable plan={plan} grouping={props.grouping} financeConnected={data.financeConnected} canSync={data.can.edit && (status === 'approved' || status === 'closed')} onChanged={props.onChanged} pacing={pacing} />
      <div className="spend-two">
        <GroupTable title={t('spend.byQuarter')} first={t('spend.col.quarter')} rows={plan.byQuarter} label={(key) => (key === 'removed_lines' ? t('spend.removedLines') : key)} plan={plan} grouping={props.grouping} />
        <GroupTable title={t('spend.byChannel')} first={t('spend.col.channel')} rows={plan.byChannel} label={(key) => (key === 'removed_lines' ? t('spend.removedLines') : t(channelKey(key)))} plan={plan} grouping={props.grouping} />
      </div>
    </div>
  );
}

/** Budget · committed · actual · remaining for one plan (also on the plan's Budget tab). */
export function PlanFigures(props: { plan: PlanTotals; grouping: Grouping }) {
  const { t } = useI18n();
  const { plan } = props;
  const money = (value: string) => <Money value={value} currency={plan.currency} grouping={props.grouping} />;
  const used = Number(plan.budget) > 0 ? Math.round(((Number(plan.committed) + Number(plan.actual)) / Number(plan.budget)) * 100) : 0;
  return (
    <>
      <div className="spend-kpis">
      <KpiStrip label={t('spend.byLine')}>
        <KpiCard label={t('spend.kpi.budget')} icon="expenses" value={money(plan.budget)} />
        <KpiCard label={t('spend.kpi.committed')} value={money(plan.committed)} />
        <KpiCard label={t('spend.kpi.actual')} value={money(plan.actual)} progress={{ value: Math.min(used, 100), valueText: t('spend.kpi.spentOf', { percent: String(used) }), tone: used > 100 ? 'error' : used > 85 ? 'warning' : 'brand' }} />
        <KpiCard label={t('spend.kpi.remaining')} value={money(plan.remaining)} />
      </KpiStrip>
      </div>
      {plan.removedLines && (
        <p className="spend-muted spend-untagged-note" role="note">
          {t('spend.removedLinesNote', { committed: formatMoney(plan.removedLines.committed, plan.currency, props.grouping), actual: formatMoney(plan.removedLines.actual, plan.currency, props.grouping) })}
        </p>
      )}
      <p className="spend-muted spend-untagged-note">{t('spend.untaggedTotal', { committed: formatMoney(plan.untagged.committed, plan.currency, props.grouping), actual: formatMoney(plan.untagged.actual, plan.currency, props.grouping) })}</p>
    </>
  );
}

export function LineTable(props: { plan: PlanTotals; grouping: Grouping; financeConnected: boolean; canSync: boolean; onChanged: () => void; pacing?: Pacing | null }) {
  const { t } = useI18n();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const { plan } = props;
  const money = (value: string) => <Money value={value} currency={plan.currency} grouping={props.grouping} />;
  const showSync = props.financeConnected || plan.byLine.some((line) => line.sync);
  async function sync() {
    setBusy(true);
    const result = await api<PlanTotals>(`/v1/spend/plans/${plan.planId}/finance-sync`, { method: 'POST', body: {} });
    setBusy(false);
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message });
    const failed = result.data.byLine.some((line) => line.sync?.status === 'failed');
    toast.show({ tone: failed ? 'error' : 'success', message: failed ? t('spend.sync.someFailed') : t('spend.sync.done') });
    props.onChanged();
  }
  const columns: GridColumn<LineTotals>[] = [
    {
      id: 'line',
      header: t('spend.col.line'),
      value: (row) => row.campaignName,
      render: (row) => (
        <span className="spend-line-cell">
          <bdi>{row.campaignName}</bdi>
          <span className="spend-muted spend-small">
            {row.period} · {t(channelKey(row.channel))} · <bdi dir="ltr">{row.code}</bdi>
          </span>
        </span>
      ),
      mobile: 'title',
      pinned: true,
    },
    { id: 'budget', header: t('spend.col.budget'), value: (row) => row.budget, render: (row) => money(row.budget), align: 'end', mobile: true },
    { id: 'committed', header: t('spend.col.committed'), value: (row) => row.committed, render: (row) => money(row.committed), align: 'end' },
    { id: 'actual', header: t('spend.col.actual'), value: (row) => row.actual, render: (row) => money(row.actual), align: 'end', mobile: true },
    { id: 'remaining', header: t('spend.col.remaining'), value: (row) => row.remaining, render: (row) => <span className={row.remaining.startsWith('-') ? 'spend-over' : undefined}>{money(row.remaining)}</span>, align: 'end', mobile: true },
  ];
  // M03-06: the pacing chip of each line (approved plans).
  if (props.pacing?.lines.length) {
    const pacing = props.pacing;
    columns.push({ id: 'pacing', header: t('pacing.col'), value: (row) => pacing.lines.find((line) => line.slotId === row.slotId)?.levels.join(',') ?? '', render: (row) => <PacingChip line={pacing.lines.find((line) => line.slotId === row.slotId)} />, mobile: true });
  }
  if (showSync) {
    columns.push({
      id: 'finance',
      header: t('spend.col.finance'),
      value: (row) => row.sync?.status ?? 'none',
      render: (row) => (
        <span className="spend-sync">
          <StatusChip tone={SYNC_TONE[row.sync?.status ?? 'none'] ?? 'neutral'}>{t(syncKey(row.sync?.status ?? 'none'))}</StatusChip>
          {row.sync?.status === 'failed' && <span className="spend-muted spend-small">{t(reasonKey(KNOWN_REASONS.includes(row.sync.reason ?? '') ? row.sync.reason : 'not_reachable'))}</span>}
        </span>
      ),
    });
  }
  const failed = plan.byLine.some((line) => line.sync?.status === 'failed');
  return (
    <Card
      title={t('spend.byLine')}
      actions={
        props.canSync && props.financeConnected ? (
          <Button icon="refresh" disabled={busy} onClick={() => void sync()}>
            {failed ? t('spend.sync.retry') : t('spend.sync.all')}
          </Button>
        ) : undefined
      }
    >
      {plan.byLine.length === 0 ? <p className="spend-muted">{t('spend.planSpendNone')}</p> : <DataGrid label={t('spend.byLine')} columns={columns} rows={plan.byLine} rowKey={(row) => row.slotId} rowLabel={(row) => row.campaignName} />}
    </Card>
  );
}

function GroupTable(props: { title: string; first: string; rows: GroupTotals[]; label: (key: string) => string; plan: PlanTotals; grouping: Grouping }) {
  const { t } = useI18n();
  const money = (value: string) => <Money value={value} currency={props.plan.currency} grouping={props.grouping} />;
  return (
    <Card title={props.title}>
      <div className="plan-grid-wrap">
        <table className="plan-grid spend-group">
          <thead>
            <tr>
              <th scope="col">{props.first}</th>
              <th scope="col" className="num">{t('spend.col.budget')}</th>
              <th scope="col" className="num">{t('spend.col.committed')}</th>
              <th scope="col" className="num">{t('spend.col.actual')}</th>
              <th scope="col" className="num">{t('spend.col.remaining')}</th>
            </tr>
          </thead>
          <tbody>
            {props.rows.map((row) => (
              <tr key={row.key}>
                <th scope="row" data-label={props.first}>{props.label(row.key)}</th>
                <td className="num" data-label={t('spend.col.budget')}>{money(row.budget)}</td>
                <td className="num" data-label={t('spend.col.committed')}>{money(row.committed)}</td>
                <td className="num" data-label={t('spend.col.actual')}>{money(row.actual)}</td>
                <td className="num" data-label={t('spend.col.remaining')}>{money(row.remaining)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

/** Spend with no budget line, from the active source; tag each to a line. */
function UntaggedPanel(props: { targets: Target[]; canEdit: boolean; grouping: Grouping; onChanged: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [items, setItems] = useState<UntaggedItem[] | null | 'error'>(null);
  const [tagging, setTagging] = useState<UntaggedItem | null>(null);
  const [target, setTarget] = useState('');
  const reload = useCallback(() => {
    void api<{ items: UntaggedItem[] }>('/v1/spend/untagged').then((result) => setItems(result.ok ? result.data.items : 'error'));
  }, []);
  useEffect(reload, [reload]);
  if (items === null) return <Skeleton lines={4} />;
  if (items === 'error') return <ErrorState title={t('spend.loadFailed')} />;
  async function save() {
    const chosen = props.targets.find((item) => `${item.planId}|${item.slotId}` === target);
    if (!tagging || !chosen) return;
    const result = await api('/v1/spend/tag', { method: 'POST', body: { origin: tagging.origin, id: tagging.id, planId: chosen.planId, slotId: chosen.slotId } });
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message });
    toast.show({ tone: 'success', message: t('spend.tagged') });
    setTagging(null);
    reload();
    props.onChanged();
  }
  const columns: GridColumn<UntaggedItem>[] = [
    { id: 'vendor', header: t('spend.col.vendor'), value: (row) => row.vendor, render: (row) => <bdi>{row.vendor}</bdi>, mobile: 'title', pinned: true },
    { id: 'reference', header: t('spend.col.reference'), value: (row) => row.reference, render: (row) => <span className="spend-line-cell"><bdi>{row.reference}</bdi><span className="spend-muted spend-small">{t(`spend.kind.${row.kind.replace(/_(\w)/g, (_m, c: string) => c.toUpperCase())}` as 'spend.kind.bill')}</span>{row.removedLine && <StatusChip tone="warning">{t('spend.onRemovedLine')}</StatusChip>}</span>, mobile: 'subtitle' },
    { id: 'date', header: t('spend.col.date'), value: (row) => row.date, render: (row) => formatDate(t, `${row.date}T12:00:00Z`, 'UTC'), mobile: true },
    { id: 'status', header: t('spend.col.status'), value: (row) => t(`spend.status.${row.status}` as const), render: (row) => <StatusChip tone={row.status === 'actual' ? 'success' : 'warning'}>{t(`spend.status.${row.status}` as const)}</StatusChip>, desktopOnly: true },
    { id: 'code', header: t('spend.col.code'), value: (row) => row.costCentreCode ?? '', render: (row) => (row.costCentreCode ? <bdi dir="ltr">{row.costCentreCode}</bdi> : '—'), desktopOnly: true },
    { id: 'amount', header: t('spend.col.amount'), value: (row) => row.amount, render: (row) => <Money value={row.amount} currency={row.currency} grouping={props.grouping} />, align: 'end', mobile: true },
  ];
  return (
    <Card title={t('spend.untaggedTitle')}>
      <p className="spend-muted">{t('spend.untaggedText')}</p>
      {items.length === 0 ? (
        <EmptyState icon="empty" title={t('spend.untaggedEmpty')} text={t('spend.untaggedEmptyText')} />
      ) : (
        <DataGrid
          label={t('spend.untaggedTitle')}
          columns={columns}
          rows={items}
          rowKey={(row) => row.id}
          rowLabel={(row) => row.vendor}
          total={items.length}
          rowActions={props.canEdit ? (row) => [{ id: 'tag', label: t('spend.tagAction'), icon: 'edit', onSelect: () => (setTarget(''), setTagging(row)) }] : undefined}
        />
      )}
      <Modal
        open={tagging !== null}
        onClose={() => setTagging(null)}
        title={t('spend.tagTitle')}
        description={tagging ? `${tagging.vendor} · ${tagging.currency} ${tagging.amount}` : undefined}
        footer={
          <>
            <Button onClick={() => setTagging(null)}>{t('spend.cancel')}</Button>
            <Button variant="primary" disabled={!target} onClick={() => void save()}>
              {t('spend.tagAction')}
            </Button>
          </>
        }
      >
        <TargetSelect targets={props.targets} value={target} onChange={setTarget} />
      </Modal>
    </Card>
  );
}

/** A budget line in force: "FY plan · Q3 · Diwali offer · Ads". value = "<planId>|<slotId>", "" = untagged. */
export function TargetSelect(props: { targets: Target[]; value: string; onChange: (value: string) => void; allowNone?: boolean; error?: string }) {
  const { t } = useI18n();
  return (
    <SelectField
      label={t('spend.form.line')}
      value={props.value}
      error={props.error}
      placeholder={props.allowNone ? t('spend.form.noLine') : t('spend.tagTitle')}
      options={props.targets.map((item) => ({ value: `${item.planId}|${item.slotId}`, label: `${item.planName} · ${item.period} · ${item.campaignName} · ${t(channelKey(item.channel))}` }))}
      onChange={(e) => props.onChange(e.target.value)}
    />
  );
}
