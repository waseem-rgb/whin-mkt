'use client';

import { KpiCard, KpiStrip, PageHeader, TabPanel, Tabs } from '@whinora/whin-ui';
import { useState } from 'react';
import { type Grouping, formatMoney, formatNumber } from '@/i18n/format';
import { useI18n } from '@/i18n/i18n-provider';
import type { AccountsAnswer, AudiencesAnswer, CampaignsAnswer } from '@/lib/ads';
import { AccountsPanel } from './accounts-panel';
import { AudiencesPanel } from './audiences-panel';
import { CampaignsPanel } from './campaigns-panel';

export type AdsTab = 'campaigns' | 'audiences' | 'accounts';

/**
 * M13: Ads. Campaigns (M13-01): ad campaigns with spend and results, mapped to WHIN campaigns.
 * Accounts (M13-01): connected Google, Meta and LinkedIn ad accounts and their daily sync.
 * Audiences (M13-02): consent-checked, hashed audiences from segments, and look-alikes.
 * campaigns:view opens it; money only with budget:view; Agency users see only their brands.
 */
export function AdsHome(props: { tab: AdsTab; accounts: AccountsAnswer; campaigns: CampaignsAnswer; audiences: AudiencesAnswer | null; currency: string; country: string; timeZone: string; grouping: Grouping; connected: string | null }) {
  const { t } = useI18n();
  const [tab, setTab] = useState<AdsTab>(props.tab);
  const [version, setVersion] = useState(0);
  const n = (value: number) => formatNumber(value, props.grouping);
  const items = props.campaigns.items;
  const sameCurrency = items.filter((item) => item.currency === props.currency);
  const spend = sameCurrency.reduce((sum, item) => sum + Number(item.spend ?? 0), 0);
  const results = items.reduce((sum, item) => sum + item.results, 0);
  const attention = props.accounts.items.filter((account) => account.state !== 'connected' || account.sync.status === 'failed').length;
  const refresh = () => setVersion((now) => now + 1);
  void version;
  return (
    <>
      <PageHeader title={t('ads.app.title')} subtitle={t('ads.app.subtitle')} />
      <KpiStrip label={t('ads.kpi.label')}>
        {props.campaigns.canSeeSpend && <KpiCard label={t('ads.kpi.spend')} value={formatMoney(spend.toFixed(2), props.currency, props.grouping)} icon="expenses" />}
        <KpiCard label={t('ads.kpi.results')} value={n(results)} icon="check" />
        <KpiCard label={t('ads.kpi.unmapped')} value={n(items.filter((item) => !item.campaign).length)} icon="mkt-plan" />
        <KpiCard label={t('ads.kpi.attention')} value={n(attention)} icon="warning" />
      </KpiStrip>
      <Tabs
        id="ads"
        label={t('ads.app.tabs')}
        items={[
          { id: 'campaigns', label: t('ads.tab.campaigns'), count: items.length },
          ...(props.audiences ? [{ id: 'audiences', label: t('ads.tab.audiences'), count: props.audiences.items.length }] : []),
          { id: 'accounts', label: t('ads.tab.accounts'), count: props.accounts.items.length },
        ]}
        selected={tab}
        onSelect={(id) => setTab(id as AdsTab)}
      />
      <TabPanel tabsId="ads" id="campaigns" selected={tab === 'campaigns'}>
        <CampaignsPanel initial={props.campaigns} brands={props.accounts.brands} timeZone={props.timeZone} grouping={props.grouping} />
      </TabPanel>
      {props.audiences && (
        <TabPanel tabsId="ads" id="audiences" selected={tab === 'audiences'}>
          <AudiencesPanel initial={props.audiences} country={props.country} timeZone={props.timeZone} grouping={props.grouping} onChanged={refresh} />
        </TabPanel>
      )}
      <TabPanel tabsId="ads" id="accounts" selected={tab === 'accounts'}>
        <AccountsPanel initial={props.accounts} currency={props.currency} timeZone={props.timeZone} grouping={props.grouping} connected={props.connected} onChanged={refresh} />
      </TabPanel>
    </>
  );
}
