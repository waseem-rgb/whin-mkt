'use client';

import { DecisionNote } from '@/components/inbox/decision-note';
import { Button, Card, ErrorState, FactList, HistoryList, KpiCard, KpiStrip, PageHeader, Skeleton, StatusChip, Tabs, useToast } from '@whinora/whin-ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { formatDate, formatDateTime } from '@/i18n/dates';
import { amountDigits, formatNumber, type Grouping } from '@/i18n/format';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';
import { type Audience, type Campaign, RECORD_TABS, type RecordTab, CAMPAIGN_TONE, campaignStatusKey, EVENTS, eventKey, type Move, objectiveKey, roiSourceKey } from '@/lib/campaigns';
import { channelKey, metricKey } from '@/lib/plans';
import { Money } from '../plans/plan-editors';
import { CampaignAssets } from '../content/campaign-assets';
import { CampaignAbTests } from './campaign-ab-tests';
import { CampaignActivities } from './campaign-activities';
import { AudienceCounts } from './campaign-wizard';


/** Spent as a whole percent of the budget (exact decimals, capped at 100). */
export function spentPercent(spent: string, budget: string): number | null {
  const units = (value: string) => {
    const [whole = '0', fraction = ''] = value.split('.');
    return BigInt(whole || '0') * 10_000n + BigInt((fraction + '0000').slice(0, 4));
  };
  const b = units(budget);
  if (b <= 0n) return null;
  const p = (units(spent) * 100n) / b;
  return Number(p > 100n ? 100n : p);
}

export function DateRange(props: { startsOn: string | null; endsOn: string | null }) {
  const { t } = useI18n();
  if (!props.startsOn || !props.endsOn) return <>{t('campaigns.noDates')}</>;
  return <>{t('campaigns.dateRange', { from: formatDate(t, props.startsOn, 'UTC'), to: formatDate(t, props.endsOn, 'UTC') })}</>;
}

/** M04-01: one campaign — header with status, budget vs spent, leads and ROI; tabs. */
export function CampaignRecord(props: { campaign: Campaign; tab: RecordTab; userId?: string | null }) {
  const { t } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const c = props.campaign;
  const grouping = c.numberFormat as Grouping;
  const [tab, setTab] = useState<RecordTab>(props.tab);
  const [busy, setBusy] = useState(false);
  const money = (value: string) => <Money value={value} currency={c.currency} grouping={grouping} />;

  function select(id: string) {
    setTab(id as RecordTab);
    router.replace(`/campaigns/${c.id}?tab=${id}`, { scroll: false });
  }

  async function act(path: string, body: unknown) {
    setBusy(true);
    const result = await api<Campaign>(path, { method: 'POST', body });
    setBusy(false);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    toast.show({ tone: 'success', message: t('campaigns.toast.moved', { status: t(campaignStatusKey(result.data.status)) }) });
    router.refresh();
  }

  // A change waiting for re-approval reads as waiting, not as the earlier approval (WF review).
  const approval = c.status === 'awaiting_approval'
    ? t('campaigns.approval.waiting')
    : c.approval
    ? c.approval.mode === 'inbox'
      ? t('campaigns.approval.inbox', { name: c.approval.by?.name ?? '', at: formatDateTime(t, c.approval.at, c.timeZone) })
      : t('campaigns.approval.withinRules', { at: formatDateTime(t, c.approval.at, c.timeZone) })
    : t('campaigns.approval.none');

  return (
    <>
      <PageHeader
        linkAs={Link}
        title={c.name}
        breadcrumbs={[{ label: t('campaigns.title'), href: '/campaigns' }, { label: c.name }]}
        actions={
          <div className="campaign-actions">
            <StatusChip tone={CAMPAIGN_TONE[c.status]}>{t(campaignStatusKey(c.status))}</StatusChip>
            {c.can.edit && (
              <Link className="btn btn-outline" href={`/campaigns/${c.id}/edit`}>
                {t('campaigns.edit')}
              </Link>
            )}
            {c.can.moves.map((move: Move) => (
              <Button key={move} disabled={busy} onClick={() => void act(`/v1/campaigns/${c.id}/status`, { action: move })}>
                {t(`campaigns.move.${move}` as const)}
              </Button>
            ))}
            {c.can.submit && (
              <Button variant="primary" icon="submit" disabled={busy} onClick={() => void act(`/v1/campaigns/${c.id}/submit`, {})}>
                {t('campaigns.submit')}
              </Button>
            )}
          </div>
        }
      />
      {c.status === 'draft' && <DecisionNote recordType="campaign" recordId={c.id} refreshKey={c.updatedAt} />}
      {/* The KPI figures shrink and wrap inside their cards on phones (e.g. INR 1,80,000.00). */}
      <div className="campaign-kpis">
      <KpiStrip label={c.name}>
        <KpiCard
          label={t('campaigns.kpi.budget')}
          value={c.budget ? money(c.budget) : '–'}
          progress={
            c.budget && c.spent !== null && spentPercent(c.spent, c.budget) !== null
              ? {
                  value: spentPercent(c.spent, c.budget)!,
                  valueText: t('campaigns.kpi.spentOf', { spent: `${c.currency} ${amountDigits(c.spent, c.currency, grouping)}`, budget: `${c.currency} ${amountDigits(c.budget, c.currency, grouping)}` }),
                }
              : undefined
          }
          action={
            <span className="campaign-muted">
              {c.spent !== null && c.budget
                ? `${t('campaigns.kpi.spentOf', { spent: `${c.currency} ${amountDigits(c.spent, c.currency, grouping)}`, budget: `${c.currency} ${amountDigits(c.budget, c.currency, grouping)}` })} · ${t(c.spentSource === 'activities' ? 'campaigns.spendFromActivities' : 'campaigns.spendSource')}`
                : t('campaigns.kpi.noSlot')}
            </span>
          }
        />
        <KpiCard
          label={t('campaigns.kpi.leads')}
          value={c.leads === null ? t('campaigns.notTracked') : formatNumber(c.leads, grouping)}
          action={c.leadsSource ? <span className="campaign-muted">{t(c.leadsSource === 'activities' ? 'campaigns.leadsFromActivities' : 'campaigns.leadsFromSource')}</span> : undefined}
        />
        {c.activityCount > 0 && (
          <KpiCard
            label={t('campaigns.kpi.reach')}
            value={c.reach === null ? '–' : formatNumber(c.reach, grouping)}
            action={<span className="campaign-muted">{t('campaigns.kpi.clicks', { clicks: c.clicks === null ? '–' : formatNumber(c.clicks, grouping), n: String(c.activityCount) })}</span>}
          />
        )}
        <KpiCard label={t('campaigns.kpi.roi')} value={c.roi === null ? '–' : t('campaigns.percent', { value: c.roi })} action={<span className="campaign-muted">{t(roiSourceKey(c.roiSource))}</span>} />
      </KpiStrip>
      </div>
      <Card className="campaign-facts">
        <FactList
          facts={[
            { id: 'objective', label: t('campaigns.facts.objective'), value: t(objectiveKey(c.objective)) },
            { id: 'dates', label: t('campaigns.facts.dates'), value: <DateRange startsOn={c.startsOn} endsOn={c.endsOn} /> },
            { id: 'channels', label: t('campaigns.facts.channels'), value: c.channels.map((channel) => t(channelKey(channel))).join(' · ') },
            { id: 'plan', label: t('campaigns.facts.plan'), value: c.planId ? <Link href={`/plan/${c.planId}?tab=hierarchy`}><bdi>{c.planName}</bdi></Link> : t('campaigns.none') },
            { id: 'goal', label: t('campaigns.facts.goal'), value: c.goal ? (c.goal.label ?? t(metricKey(c.goal.metric))) : t('campaigns.none') },
            { id: 'slot', label: t('campaigns.facts.slot'), value: c.slot ? <>{c.slot.name} · {t(channelKey(c.slot.channel))} · {c.slot.period} · {money(c.slot.amount)}</> : t('campaigns.none') },
            { id: 'owner', label: t('campaigns.facts.owner'), value: c.owner.name },
            {
              id: 'approval',
              label: t('campaigns.facts.approval'),
              value: (
                <>
                  {approval}
                  {c.status === 'awaiting_approval' && c.inboxRequestId && (
                    <>
                      {' · '}
                      <Link href={`/inbox/${c.inboxRequestId}`}>{t('campaigns.approval.openInbox')}</Link>
                    </>
                  )}
                </>
              ),
            },
            { id: 'version', label: t('campaigns.facts.version'), value: t('campaigns.versionNumber', { n: String(c.version) }) },
            { id: 'message', label: t('campaigns.facts.message'), value: c.message },
          ]}
        />
      </Card>
      <Tabs id="campaign" className="campaign-tabs" label={t('campaigns.tabsLabel')} items={RECORD_TABS.map((id) => ({ id, label: t(`campaigns.tab.${id}` as const) }))} selected={tab} onSelect={select} />
      <div role="tabpanel" id={`campaign-panel-${tab}`} aria-labelledby={`campaign-tab-${tab}`}>
        {tab === 'activities' && <CampaignActivities campaignId={c.id} userId={props.userId ?? null} />}
        {tab === 'abTests' && <CampaignAbTests campaignId={c.id} />}
        {tab === 'audience' && <AudienceTab campaign={c} />}
        {/* M05-02: the assets attached from the asset library. */}
        {tab === 'assets' && <CampaignAssets campaignId={c.id} />}
        {tab === 'log' && <ActivityLog campaign={c} />}
      </div>
    </>
  );
}

function AudienceTab(props: { campaign: Campaign }) {
  const { t } = useI18n();
  const c = props.campaign;
  const [audience, setAudience] = useState<Audience | null | 'error'>(null);
  useEffect(() => {
    if (!c.segmentIds.length) {
      setAudience({ total: 0, reachable: 0, leftOut: 0, segments: [] });
      return;
    }
    void api<Audience>('/v1/campaigns/audience-preview', { method: 'POST', body: { segmentIds: c.segmentIds, channels: c.channels } }).then((result) => setAudience(result.ok ? result.data : 'error'));
  }, [c.segmentIds, c.channels]);
  const grouping = c.numberFormat as Grouping;
  return (
    <Card title={t('campaigns.tab.audience')}>
      {audience === 'error' ? (
        // Viewers may not count (campaigns:edit): the list of lists and segments still shows.
        <ul className="campaign-list">
          {c.segments.map((segment) => (
            <li key={segment.id}>
              <Link href={segment.kind === 'list' ? `/audience/lists/${segment.id}` : `/audience/segments/${segment.id}`}>
                <bdi>{segment.name}</bdi>
              </Link>
            </li>
          ))}
        </ul>
      ) : audience === null ? (
        <Skeleton lines={3} />
      ) : (
        <>
          <AudienceCounts audience={audience} counting={false} grouping={grouping} />
          <ul className="campaign-list">
            {audience.segments.map((segment) => (
              <li key={segment.id}>
                <Link href={segment.kind === 'list' ? `/audience/lists/${segment.id}` : `/audience/segments/${segment.id}`}>
                  <bdi>{segment.name}</bdi>
                </Link>{' '}
                · {t(segment.kind === 'list' ? 'campaigns.field.list' : 'campaigns.field.segment')} · {t('campaigns.audience.reachable')}: {formatNumber(segment.reachable, grouping)} · {t('campaigns.audience.leftOut')}:{' '}
                {formatNumber(segment.total - segment.reachable, grouping)}
              </li>
            ))}
          </ul>
        </>
      )}
    </Card>
  );
}

type LogItem = { id: string; version: number | null; event: string; actor: { id: string; name: string } | null; occurredAt: string };

function ActivityLog(props: { campaign: Campaign }) {
  const { t } = useI18n();
  const [items, setItems] = useState<LogItem[] | null | 'error'>(null);
  useEffect(() => {
    void api<{ items: LogItem[] }>(`/v1/campaigns/${props.campaign.id}/activity`).then((result) => setItems(result.ok ? result.data.items : 'error'));
  }, [props.campaign.id, props.campaign.updatedAt]);
  if (items === null) return <Skeleton lines={4} />;
  if (items === 'error') return <ErrorState title={t('campaigns.loadFailed')} />;
  return (
    <Card title={t('campaigns.tab.log')}>
      {items.length === 0 ? (
        <p className="campaign-muted">{t('campaigns.log.empty')}</p>
      ) : (
        <HistoryList
          label={t('campaigns.tab.log')}
          entries={items.map((item) => ({
            id: item.id,
            who: item.actor?.name ?? t('campaigns.log.system'),
            what: `${EVENTS.includes(item.event) ? t(eventKey(item.event)) : item.event}${item.version ? ` · ${t('campaigns.versionNumber', { n: String(item.version) })}` : ''}`,
            when: formatDateTime(t, item.occurredAt, props.campaign.timeZone),
          }))}
        />
      )}
    </Card>
  );
}
