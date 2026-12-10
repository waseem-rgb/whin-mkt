'use client';

import { Button, buttonClass, Card, ConfirmDialog, EmptyState, ErrorState, FactList, HistoryList, Icon, PageHeader, Skeleton, StatusChip, Tabs, TextAreaField, useToast, Modal } from '@whinora/whin-ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { formatDateTime } from '@/i18n/dates';
import { formatMoney, type Grouping } from '@/i18n/format';
import { useI18n } from '@/i18n/i18n-provider';
import { api, fieldErrors } from '@/lib/api-client';
import { channelKey, keyPart, sourceKey, type Goal, type Hierarchy, type HistoryItem, type Line, type Plan, STATUS_TONE, statusKey } from '@/lib/plans';
import { PlanSpend } from '../spend/plan-spend';
import { BudgetSplitEditor, GoalProgress, GoalsEditor, goalName, LinesTable, Money, PeriodText, RemainingToAllocate, SplitGrid, useTargetText } from './plan-editors';

export type PlanTab = 'goals' | 'budget' | 'history' | 'hierarchy';
const TABS: PlanTab[] = ['goals', 'budget', 'history', 'hierarchy'];

/** M03-01, M03-02: one plan — header, Goals, Budget (split editor), History, Hierarchy. */
export function PlanDetail(props: { plan: Plan; tab: PlanTab; grouping: Grouping; timeZone: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const [plan, setPlan] = useState(props.plan);
  const [tab, setTab] = useState<PlanTab>(props.tab);
  const editable = plan.editing === 'pending' ? plan.pending! : plan.editing === 'current' ? plan.version : null;
  const [goals, setGoals] = useState<Goal[]>(editable?.goals ?? []);
  const [split, setSplit] = useState({ total: editable?.total ?? '', taxNote: editable?.taxNote ?? '', lines: (editable?.lines ?? []) as Line[] });
  const [editingGoals, setEditingGoals] = useState(false);
  const [editingBudget, setEditingBudget] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState<'change' | 'close' | 'archive' | 'discard' | null>(null);
  const [reason, setReason] = useState('');

  function load(next: Plan) {
    setPlan(next);
    const version = next.editing === 'pending' ? next.pending! : next.editing === 'current' ? next.version : null;
    setGoals(version?.goals ?? []);
    setSplit({ total: version?.total ?? '', taxNote: version?.taxNote ?? '', lines: version?.lines ?? [] });
    setEditingGoals(false);
    setEditingBudget(false);
    setErrors({});
  }

  async function call(path: string, method: 'POST' | 'PATCH', body: unknown, done: string) {
    setBusy(true);
    const result = await api<Plan>(`/v1/plans/${plan.id}${path}`, { method, body });
    setBusy(false);
    if (!result.ok) {
      setErrors(fieldErrors(result.problem));
      toast.show({ tone: 'error', message: result.problem.message });
      return false;
    }
    load(result.data);
    toast.show({ tone: 'success', message: done });
    router.refresh();
    return true;
  }

  const select = (id: string) => {
    setTab(id as PlanTab);
    window.history.replaceState(null, '', `/plan/${plan.id}?tab=${id}`);
  };
  const shown = plan.version;
  const facts = [
    { id: 'status', label: t('planning.col.status'), value: <StatusChip tone={STATUS_TONE[plan.status]}>{t(statusKey(plan.status))}</StatusChip> },
    { id: 'total', label: t('planning.col.total'), value: <Money value={shown.total} currency={plan.currency} grouping={props.grouping} /> },
    { id: 'period', label: t('planning.col.period'), value: <PeriodText startsOn={plan.startsOn} endsOn={plan.endsOn} /> },
    { id: 'tax', label: t('planning.field.taxNote'), value: shown.taxNote || t('planning.taxDefault', { tax: plan.taxLabel }) },
    { id: 'brand', label: t('planning.col.brand'), value: plan.brandName ?? t('planning.allBrands') },
    { id: 'owner', label: t('planning.col.owner'), value: plan.owner.name },
    { id: 'version', label: t('planning.version'), value: t('planning.versionNumber', { n: String(shown.number) }) },
  ];

  return (
    <>
      <PageHeader
        linkAs={Link}
        title={plan.name}
        breadcrumbs={[{ label: t('planning.listTitle'), href: '/plan' }, { label: plan.name }]}
        actions={
          <div className="plan-actions-row">
            {plan.can.submit && (
              <Button variant="primary" icon="submit" disabled={busy} onClick={() => void call('/submit', 'POST', {}, t('planning.toast.submitted'))}>
                {plan.editing === 'pending' ? t('planning.action.submitChange') : t('planning.action.submit')}
              </Button>
            )}
            {plan.can.requestChange && (
              <Button icon="edit" onClick={() => (setReason(''), setAsking('change'))}>
                {t('planning.action.requestChange')}
              </Button>
            )}
            {plan.can.discardChange && <Button onClick={() => setAsking('discard')}>{t('planning.action.discardChange')}</Button>}
            {plan.can.close && <Button onClick={() => setAsking('close')}>{t('planning.action.close')}</Button>}
            {plan.can.archive && <Button onClick={() => setAsking('archive')}>{t('planning.action.archive')}</Button>}
          </div>
        }
      />
      {plan.locked && (
        <p className="plan-banner" role="note">
          {plan.pending ? t('planning.banner.change', { n: String(plan.pending.number), status: t(statusKey(plan.pending.status === 'awaiting_approval' ? 'awaiting_approval' : 'draft')) }) : t('planning.banner.locked')}
          {plan.pending?.inboxRequestId && plan.pending.status === 'awaiting_approval' && (
            <>
              {' '}
              <Link href={`/inbox/${plan.pending.inboxRequestId}`}>{t('planning.openRequest')}</Link>
            </>
          )}
        </p>
      )}
      {/* The approver's decision and note on a plan (or change) sent back or rejected in the Inbox. */}
      {[plan.pending, plan.version].map((version) => {
        const returned = version?.returned;
        if (!returned) return null;
        const values = { name: returned.by, when: formatDateTime(t, returned.at, props.timeZone) };
        return (
          <div key={version!.id} className="plan-banner plan-banner-returned" role="alert">
            <strong>{returned.event === 'sent_back' ? t('planning.returned.sentBack', values) : t('planning.returned.rejected', values)}</strong>
            {returned.comment && <blockquote className="plan-returned-note">{returned.comment}</blockquote>}
            {returned.event === 'sent_back' && <span>{t('planning.returned.next')}</span>}
            {returned.event === 'sent_back' && (plan.can.editBudget || plan.can.edit) && (
              <div className="plan-actions-row">
                {plan.can.editBudget && (
                  <Button icon="edit" onClick={() => (select('budget'), setEditingBudget(true))}>
                    {t('planning.returned.editBudget')}
                  </Button>
                )}
                {plan.can.edit && (
                  <Button icon="edit" onClick={() => (select('goals'), setEditingGoals(true))}>
                    {t('planning.returned.editGoals')}
                  </Button>
                )}
                {/* Replan with AI: a new draft from the same goal, budget and period plus the note; using it archives this plan. */}
                {version === plan.version && plan.status === 'draft' && plan.can.archive && (
                  <Link href={`/plan/draft?replace=${plan.id}`} className={buttonClass('outline', 'md')}>
                    <Icon name="ai" size={16} /> {t('planning.returned.replan')}
                  </Link>
                )}
              </div>
            )}
          </div>
        );
      })}
      {(plan.removedLinesWithSpend ?? []).map((line) => (
        <p key={line.slotId} className="plan-banner" role="alert">
          {t('planning.removedSpendWarning', { line: line.label, spent: formatMoney(line.spent, plan.currency, props.grouping) })}
        </p>
      ))}
      {plan.status === 'awaiting_approval' && plan.version.inboxRequestId && (
        <p className="plan-banner" role="note">
          {t('planning.banner.awaiting')} <Link href={`/inbox/${plan.version.inboxRequestId}`}>{t('planning.openRequest')}</Link>
        </p>
      )}
      <Card className="plan-header-card">
        <FactList facts={facts} />
      </Card>
      <Tabs id="plan" className="plan-tabs" label={t('planning.tabsLabel')} items={TABS.map((id) => ({ id, label: t(`planning.tab.${id}` as const) }))} selected={tab} onSelect={select} />
      <div role="tabpanel" id={`plan-panel-${tab}`} aria-labelledby={`plan-tab-${tab}`}>
        {tab === 'goals' && (
          <Card
            title={t('planning.tab.goals')}
            actions={plan.can.edit && !editingGoals ? <Button icon="edit" onClick={() => setEditingGoals(true)}>{plan.editing === 'pending' ? t('planning.action.editChange') : t('planning.action.edit')}</Button> : undefined}
          >
            {editingGoals ? (
              <>
                <GoalsEditor goals={goals} onChange={setGoals} startsOn={plan.startsOn} endsOn={plan.endsOn} currency={plan.currency} errors={errors} />
                <div className="plan-actions-row plan-save-row">
                  <Button onClick={() => load(plan)}>{t('planning.cancel')}</Button>
                  <Button variant="primary" icon="save" disabled={busy} onClick={() => void call('', 'PATCH', { goals }, t('planning.toast.saved'))}>
                    {t('planning.save')}
                  </Button>
                </div>
              </>
            ) : shown.goals.length === 0 ? (
              <EmptyState icon="empty" title={t('planning.goal.emptyTitle')} text={t('planning.goal.emptyText')} />
            ) : (
              <div className="plan-goals">
                {shown.goals.map((goal) => (
                  <GoalProgress key={goal.id} goal={goal} progress={plan.progress.find((item) => item.goalId === goal.id) ?? null} currency={plan.currency} grouping={props.grouping} />
                ))}
              </div>
            )}
          </Card>
        )}
        {tab === 'budget' && (
          <Card
            title={t('planning.tab.budget')}
            actions={plan.can.editBudget && !editingBudget ? <Button icon="edit" onClick={() => setEditingBudget(true)}>{plan.editing === 'pending' ? t('planning.action.editChange') : t('planning.action.edit')}</Button> : undefined}
          >
            <p className="plan-muted">{t('planning.budget.inCurrency', { currency: plan.currency, tax: (editingBudget ? split.taxNote : shown.taxNote) || t('planning.taxDefault', { tax: plan.taxLabel }) })}</p>
            {editingBudget ? (
              <>
                <BudgetSplitEditor
                  total={split.total}
                  taxNote={split.taxNote}
                  taxLabel={plan.taxLabel}
                  lines={split.lines}
                  quarters={plan.quarters}
                  currency={plan.currency}
                  grouping={props.grouping}
                  errors={errors}
                  onChange={(change) => setSplit((current) => ({ ...current, ...change }))}
                />
                <SplitGrid quarters={plan.quarters} lines={split.lines} total={split.total} currency={plan.currency} grouping={props.grouping} />
                <div className="plan-actions-row plan-save-row">
                  <Button onClick={() => load(plan)}>{t('planning.cancel')}</Button>
                  <Button variant="primary" icon="save" disabled={busy} onClick={() => void call('', 'PATCH', split, t('planning.toast.saved'))}>
                    {t('planning.save')}
                  </Button>
                </div>
              </>
            ) : (
              <>
                <RemainingToAllocate total={(editable ?? shown).total} lines={(editable ?? shown).lines} currency={plan.currency} grouping={props.grouping} />
                <SplitGrid quarters={plan.quarters} lines={shown.lines} total={shown.total} currency={plan.currency} grouping={props.grouping} />
                <LinesTable lines={shown.lines} currency={plan.currency} grouping={props.grouping} />
                {(plan.status === 'approved' || plan.status === 'closed') && <PlanSpend planId={plan.id} grouping={props.grouping} timeZone={props.timeZone} />}
                {plan.pending && (
                  <div className="plan-pending">
                    <h3>{t('planning.pendingTitle', { n: String(plan.pending.number) })}</h3>
                    <RemainingToAllocate total={plan.pending.total} lines={plan.pending.lines} currency={plan.currency} grouping={props.grouping} />
                    <SplitGrid quarters={plan.quarters} lines={plan.pending.lines} total={plan.pending.total} currency={plan.currency} grouping={props.grouping} />
                  </div>
                )}
              </>
            )}
          </Card>
        )}
        {tab === 'history' && <PlanHistory planId={plan.id} timeZone={props.timeZone} currency={plan.currency} grouping={props.grouping} />}
        {tab === 'hierarchy' && <PlanHierarchy planId={plan.id} grouping={props.grouping} />}
      </div>
      <Modal
        open={asking === 'change'}
        onClose={() => setAsking(null)}
        title={t('planning.action.requestChange')}
        footer={
          <>
            <Button onClick={() => setAsking(null)}>{t('planning.cancel')}</Button>
            <Button variant="primary" disabled={busy} onClick={() => void call('/change-request', 'POST', { reason }, t('planning.toast.changeOpened')).then((ok) => ok && setAsking(null))}>
              {t('planning.action.startChange')}
            </Button>
          </>
        }
      >
        <p>{t('planning.changeText')}</p>
        <TextAreaField label={t('planning.changeReason')} value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
      </Modal>
      <ConfirmDialog
        open={asking === 'close' || asking === 'archive' || asking === 'discard'}
        title={asking ? t(`planning.confirm.${asking === 'change' ? 'close' : asking}Title` as const) : ''}
        description={asking ? t(`planning.confirm.${asking === 'change' ? 'close' : asking}Text` as const) : ''}
        confirmLabel={asking ? t(`planning.action.${asking === 'discard' ? 'discardChange' : asking === 'change' ? 'close' : asking}` as const) : ''}
        onCancel={() => setAsking(null)}
        onConfirm={() => {
          const which = asking;
          setAsking(null);
          if (which === 'discard') void call('/change-request/discard', 'POST', {}, t('planning.toast.discarded'));
          else if (which === 'close' || which === 'archive') void call('/status', 'POST', { status: which === 'close' ? 'closed' : 'archived' }, t('planning.toast.status'));
        }}
      />
    </>
  );
}

const EVENTS = ['created', 'updated', 'submitted', 'approved', 'sent_back', 'rejected', 'withdrawn', 'change_requested', 'change_discarded', 'closed', 'archived'];

/** History: every change with who, when, and before → after of what changed. */
function PlanHistory(props: { planId: string; timeZone: string; currency: string; grouping: Grouping }) {
  const { t } = useI18n();
  const [items, setItems] = useState<HistoryItem[] | null | 'error'>(null);
  useEffect(() => {
    void api<{ items: HistoryItem[] }>(`/v1/plans/${props.planId}/history`).then((result) => setItems(result.ok ? result.data.items : 'error'));
  }, [props.planId]);
  if (items === null) return <Skeleton lines={4} />;
  if (items === 'error') return <ErrorState title={t('planning.loadFailed')} />;
  const describe = (item: HistoryItem): string | undefined => {
    const keys = Object.keys(item.after ?? item.before ?? {}).filter((key) => ['name', 'total', 'taxNote', 'goals', 'lines', 'reason', 'status'].includes(key));
    if (!keys.length || item.event === 'created' || item.event === 'submitted') return undefined;
    return keys
      .map((key) => {
        const show = (value: unknown) =>
          Array.isArray(value) ? t(key === 'goals' ? 'planning.history.goals' : 'planning.history.lines', { n: String(value.length) }) : key === 'total' && typeof value === 'string' ? `${props.currency} ${value}` : key === 'status' && typeof value === 'string' ? t(statusKey(value)) : String(value ?? '—');
        const before = item.before && key in item.before ? show(item.before[key]) : null;
        const after = item.after && key in item.after ? show(item.after[key]) : null;
        const label = t(`planning.history.field.${key}` as 'planning.history.field.name');
        return before !== null && after !== null ? t('planning.history.change', { field: label, before, after }) : `${label}: ${after ?? before}`;
      })
      .join(' · ');
  };
  return (
    <Card title={t('planning.tab.history')}>
      {items.length === 0 ? (
        <p className="plan-muted">{t('planning.history.empty')}</p>
      ) : (
        <HistoryList
          label={t('planning.tab.history')}
          entries={items.map((item) => ({
            id: item.id,
            who: item.actor?.name ?? t('planning.history.system'),
            what: `${EVENTS.includes(item.event) ? t(`planning.history.event.${keyPart(item.event)}` as 'planning.history.event.created') : item.event}${item.version ? ` · ${t('planning.versionNumber', { n: String(item.version) })}` : ''}`,
            when: formatDateTime(t, item.occurredAt, props.timeZone),
            comment: [describe(item), item.comment].filter(Boolean).join(' — ') || undefined,
          }))}
        />
      )}
    </Card>
  );
}

/** Company → brand → plan → goals → budget (quarters → lines) → campaigns. */
function PlanHierarchy(props: { planId: string; grouping: Grouping }) {
  const { t } = useI18n();
  const [tree, setTree] = useState<Hierarchy | null | 'error'>(null);
  useEffect(() => {
    void api<Hierarchy>(`/v1/plans/${props.planId}/hierarchy`).then((result) => setTree(result.ok ? result.data : 'error'));
  }, [props.planId]);
  const currency = tree && tree !== 'error' ? tree.plan.currency : '';
  const text = useTargetText(currency, props.grouping);
  if (tree === null) return <Skeleton lines={6} />;
  if (tree === 'error') return <ErrorState title={t('planning.loadFailed')} />;
  const money = (value: string) => <Money value={value} currency={currency} grouping={props.grouping} />;
  return (
    <Card title={t('planning.tab.hierarchy')}>
      <ul className="plan-tree" aria-label={t('planning.tab.hierarchy')}>
        <li>
          <span className="plan-node">
            <span className="plan-kind">{t('planning.tree.company')}</span> <bdi>{tree.company.name}</bdi>
          </span>
          <ul>
            <li>
              <span className="plan-node">
                <span className="plan-kind">{t('planning.tree.brand')}</span> {tree.brand ? <bdi>{tree.brand.name}</bdi> : t('planning.allBrands')}
              </span>
              <ul>
                <li>
                  <span className="plan-node">
                    <span className="plan-kind">{t('planning.tree.plan')}</span> <bdi>{tree.plan.name}</bdi> · {money(tree.plan.total)} · <StatusChip tone={STATUS_TONE[tree.plan.status]}>{t(statusKey(tree.plan.status))}</StatusChip>
                  </span>
                  <ul>
                    <li>
                      <span className="plan-node">
                        <span className="plan-kind">{t('planning.tree.goals')}</span>
                      </span>
                      <ul>
                        {tree.goals.map((goal) => (
                          <li key={goal.id}>
                            <span className="plan-node">
                              {goalName(t, goal)}: {text(goal.metric, goal.target)} ·{' '}
                              {goal.progress?.value === null || !goal.progress ? t(sourceKey(goal.progress?.source ?? 'no_live_source')) : t('planning.tree.progress', { value: text(goal.metric, goal.progress.value), percent: String(goal.progress.percent ?? 0) })}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </li>
                    <li>
                      <span className="plan-node">
                        <span className="plan-kind">{t('planning.tree.budget')}</span> {money(tree.budget.total)}
                      </span>
                      <ul>
                        {tree.budget.quarters.map((quarter) => (
                          <li key={quarter.label}>
                            <span className="plan-node">
                              {quarter.label} · {money(quarter.amount)}
                            </span>
                            {quarter.lines.length > 0 && (
                              <ul>
                                {quarter.lines.map((line) => (
                                  <li key={line.id}>
                                    <span className="plan-node">
                                      <bdi>{line.campaignName}</bdi> · {t(channelKey(line.channel))} · {money(line.amount)}
                                    </span>
                                    <ul>
                                      {(line.campaigns ?? []).length > 0 ? (
                                        (line.campaigns ?? []).map((campaign) => (
                                          <li key={campaign.id}>
                                            <span className="plan-node">
                                              <span className="plan-kind">{t('planning.tree.campaign')}</span>{' '}
                                              <Link href={`/campaigns/${campaign.id}`}>
                                                <bdi>{campaign.name}</bdi>
                                              </Link>
                                            </span>
                                          </li>
                                        ))
                                      ) : (
                                        <li>
                                          <span className="plan-node plan-muted">
                                            <span className="plan-kind">{t('planning.tree.campaign')}</span> {t('planning.budget.slotEmpty')}
                                          </span>
                                        </li>
                                      )}
                                    </ul>
                                  </li>
                                ))}
                              </ul>
                            )}
                          </li>
                        ))}
                      </ul>
                    </li>
                  </ul>
                </li>
              </ul>
            </li>
          </ul>
        </li>
      </ul>
    </Card>
  );
}

