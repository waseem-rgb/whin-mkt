'use client';

import { Button, Card, DataGrid, EmptyState, KpiCard, KpiStrip, PageHeader, SearchField, SupportBanner, TabPanel, Tabs, useToast } from '@whinora/whin-ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { formatDate } from '@/i18n/dates';
import { formatNumber, type Grouping } from '@/i18n/format';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';
import { type LoyaltyOverview, type MemberRow, type ReferralReport, textIn } from '@/lib/loyalty';
import { MemberSheet } from './member-sheet';
import { ReferralsPanel } from './referrals-panel';
import { RewardsPanel } from './rewards-panel';
import { RulesPanel } from './rules-panel';
import { SettingsPanel } from './settings-panel';

/**
 * Loyalty & referrals (M15): the programme's figures, then Members, Rewards, Earn rules & tiers,
 * Referrals and Settings. What each person may do comes from the API (`can`).
 */
export function LoyaltyHome(props: { overview: LoyaltyOverview; members: MemberRow[] | null; referrals: ReferralReport | null; grouping: Grouping; openMember?: string | null }) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const { overview } = props;
  const programme = overview.programme;
  const [tab, setTab] = useState(props.openMember ? 'members' : programme ? 'members' : 'settings');
  const [memberId, setMemberId] = useState<string | null>(props.openMember ?? null);
  const [query, setQuery] = useState('');
  const [running, setRunning] = useState(false);
  const number = (value: number) => formatNumber(value, props.grouping);

  async function runNow() {
    setRunning(true);
    const result = await api<{ purchases: number; invoices: number; expired: number }>('/v1/loyalty/run', { method: 'POST' });
    setRunning(false);
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message });
    toast.show({ tone: 'success', message: t('loyalty.ran', { purchases: result.data.purchases, invoices: result.data.invoices, expired: result.data.expired }) });
    router.refresh();
  }

  if (!programme) {
    return (
      <>
        <PageHeader title={t('loyalty.title')} subtitle={t('loyalty.subtitle')} />
        <EmptyState icon="mkt-loyalty" title={t('loyalty.empty.title')} text={overview.can.manage ? t('loyalty.empty.text') : t('loyalty.empty.noRights')} />
        {overview.can.manage && <SettingsPanel overview={overview} />}
      </>
    );
  }

  const tiersById = new Map(overview.tiers.map((tier) => [tier.id, tier]));
  const shown = (props.members ?? []).filter((member) => {
    const q = query.trim().toLowerCase();
    return !q || member.name.toLowerCase().includes(q) || (member.email ?? '').toLowerCase().includes(q);
  });
  const tabs = [
    { id: 'members', label: t('loyalty.tab.members'), count: overview.kpis?.members },
    { id: 'rewards', label: t('loyalty.tab.rewards'), count: overview.rewards.length },
    { id: 'rules', label: t('loyalty.tab.rules') },
    { id: 'referrals', label: t('loyalty.tab.referrals'), count: overview.kpis?.flagged || undefined },
    { id: 'settings', label: t('loyalty.tab.settings') },
  ];
  const sourceText = `${t(programme.source === 'mkt' ? 'loyalty.source.mkt' : 'loyalty.source.finance')} · ${t('loyalty.source.since', { date: formatDate(t, programme.sourceSince, programme.timeZone) })}`;

  return (
    <>
      <PageHeader
        title={textIn(programme.name, locale) || t('loyalty.title')}
        subtitle={sourceText}
        actions={
          overview.can.manage && (
            <Button icon="refresh" loading={running} onClick={() => void runNow()}>
              {t('loyalty.runNow')}
            </Button>
          )
        }
      />
      {programme.source === 'finance' && !overview.financeConnected && <SupportBanner tone="warning" title={t('loyalty.source.finance')} text={t('loyalty.source.financeDown')} />}
      {overview.kpis && (
        <KpiStrip label={t('loyalty.kpi.label')}>
          <KpiCard label={t('loyalty.kpi.members')} value={number(overview.kpis.members)} unit={t('loyalty.kpi.activeUnit', { count: number(overview.kpis.active) })} icon="customers" />
          <KpiCard label={t('loyalty.kpi.outstanding')} value={number(overview.kpis.outstanding)} icon="mkt-loyalty" />
          <KpiCard label={t('loyalty.kpi.issued')} value={number(overview.kpis.issued)} icon="star" />
          <KpiCard label={t('loyalty.kpi.referrals')} value={number(overview.kpis.rewarded)} icon="team" />
        </KpiStrip>
      )}
      <Tabs id="loyalty" label={t('loyalty.tab.label')} items={tabs} selected={tab} onSelect={setTab} />
      <TabPanel tabsId="loyalty" id="members" selected={tab === 'members'}>
        {!props.members ? (
          <SupportBanner title={t('loyalty.tab.members')} text={t('loyalty.members.noAccess')} />
        ) : (
          <Card>
            <div className="loyalty-search">
              <SearchField label={t('loyalty.members.search')} value={query} onChange={(event) => setQuery(event.target.value)} />
            </div>
            {shown.length === 0 ? (
              <EmptyState icon="customers" title={t('loyalty.members.emptyTitle')} text={t('loyalty.members.emptyText')} />
            ) : (
              <DataGrid
                label={t('loyalty.tab.members')}
                rows={shown}
                rowKey={(row) => row.id}
                onRowOpen={(row) => setMemberId(row.id)}
                columns={[
                  { id: 'name', header: t('loyalty.members.name'), value: (row) => row.name, render: (row) => (
                      <Link href={`/loyalty?member=${row.id}`} onClick={(event) => { event.preventDefault(); setMemberId(row.id); }}>
                        {row.name}
                      </Link>
                    ), mobile: 'title', sortable: true },
                  { id: 'tier', header: t('loyalty.members.tier'), value: (row) => textIn(tiersById.get(row.tierId ?? '')?.name, locale), mobile: 'subtitle', sortable: true },
                  { id: 'balance', header: t('loyalty.members.balance'), value: (row) => row.balance, render: (row) => <bdi>{number(row.balance)}</bdi>, align: 'end', mobile: true, sortable: true },
                  { id: 'expiring', header: t('loyalty.members.expiring'), value: (row) => row.expiringSoon ?? 0, render: (row) => (row.expiringSoon ? <bdi className="loyalty-warn">{number(row.expiringSoon)}</bdi> : '—'), align: 'end', sortable: true, desktopOnly: true },
                  { id: 'last', header: t('loyalty.members.last'), value: (row) => row.lastActivityAt ?? '', render: (row) => (row.lastActivityAt ? formatDate(t, row.lastActivityAt, programme.timeZone) : '—'), sortable: true, desktopOnly: true },
                ]}
              />
            )}
          </Card>
        )}
      </TabPanel>
      <TabPanel tabsId="loyalty" id="rewards" selected={tab === 'rewards'}>
        <RewardsPanel overview={overview} grouping={props.grouping} />
      </TabPanel>
      <TabPanel tabsId="loyalty" id="rules" selected={tab === 'rules'}>
        <RulesPanel overview={overview} grouping={props.grouping} />
      </TabPanel>
      <TabPanel tabsId="loyalty" id="referrals" selected={tab === 'referrals'}>
        {props.referrals && <ReferralsPanel report={props.referrals} programme={programme} grouping={props.grouping} onOpenMember={(id) => (props.members ? setMemberId(id) : undefined)} />}
      </TabPanel>
      <TabPanel tabsId="loyalty" id="settings" selected={tab === 'settings'}>
        <SettingsPanel overview={overview} />
      </TabPanel>
      {memberId && props.members && <MemberSheet memberId={memberId} overview={overview} grouping={props.grouping} onClose={() => setMemberId(null)} />}
    </>
  );
}
