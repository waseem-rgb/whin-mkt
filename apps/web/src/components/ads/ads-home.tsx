'use client';

import { KpiCard, KpiStrip, PageHeader, TabPanel, Tabs } from '@whinora/whin-ui';
import { useState } from 'react';
import { type Grouping, formatMoney, formatNumber } from '@/i18n/format';
import { useI18n } from '@/i18n/i18n-provider';
import type { AccountsAnswer, AudiencesAnswer, CampaignsAnswer, ConversionsAnswer, PacingAnswer } from '@/lib/ads';
import { AccountsPanel } from './accounts-panel';
import { AudiencesPanel } from './audiences-panel';
import { CampaignsPanel } from './campaigns-panel';
import { ConversionsPanel } from './conversions-panel';
import { PacingPanel } from './pacing-panel';

export type AdsTab = 'campaigns' | 'pacing' | 'audiences' | 'conversions' | 'accounts';

/**
 * M13: Ads. Campaigns (M13-01): ad campaigns with spend and results, mapped to WHIN campaigns.
 * Accounts (M13-01): connected Google, Meta and LinkedIn ad accounts and their daily sync.
 * Audiences (M13-02): consent-checked, hashed audiences from segments, and look-alikes.
 * Conversions (M13-03): lead, qualified, won and paid events sent back to the platforms, with the upload log.
 * Pacing (M13-04, budget:view): the Ads agent's daily budget check, suggestions, changes and undo.
 * campaigns:view opens it; money only with budget:view; Agency users see only their brands.
 */
export function AdsHome(props: { tab: AdsTab; accounts: AccountsAnswer; campaigns: CampaignsAnswer; audiences: AudiencesAnswer | null; conversions: ConversionsAnswer | null; pacing: PacingAnswer | null; currency: string; country: string; timeZone: string; grouping: Grouping; connected: string | null }) {
  const { t } = useI18n();
  const [tab, setTab] = useState<AdsTab>(props.tab);
  const [version, setVersion] = useState(0);
  const n = (value: number) => formatNumber(value, props.grouping);
  const items = props.campaigns.items;
  const sameCurrency = items.filter((item) => item.currency === props.currency);
  const spend = sameCurrency.reduce((sum, item) => sum + Number(item.spend ?? 0), 0);
  // CW9: results are of different kinds (leads, conversions, clicks): never added into one number.
  const resultsOf = (type: 'leads' | 'conversions' | 'clicks') => items.filter((item) => item.resultType === type).reduce((sum, item) => sum + item.results, 0);
  const leftOut = sameCurrency.reduce((sum, item) => sum + Number(item.spendLeftOut ?? 0), 0);
  const attention = props.accounts.items.filter((account) => account.state !== 'connected' || account.sync.status === 'failed').length;
  const refresh = () => setVersion((now) => now + 1);
  void version;
  return (
    <>
      <PageHeader title={t('ads.app.title')} subtitle={t('ads.app.subtitle')} />
      <KpiStrip label={t('ads.kpi.label')}>
        {props.campaigns.canSeeSpend && (
          <KpiCard
            label={t('ads.kpi.spend')}
            value={formatMoney(spend.toFixed(2), props.currency, props.grouping)}
            unit={leftOut > 0 ? t('ads.kpi.spendLeftOut', { amount: formatMoney(leftOut.toFixed(2), props.currency, props.grouping) }) : undefined}
            icon="expenses"
          />
        )}
        <KpiCard label={t('ads.kpi.leads')} value={n(resultsOf('leads'))} unit={t('ads.kpi.resultsOther', { conversions: n(resultsOf('conversions')), clicks: n(resultsOf('clicks')) })} icon="check" />
        <KpiCard label={t('ads.kpi.unmapped')} value={n(items.filter((item) => !item.campaign).length)} icon="mkt-plan" />
        <KpiCard label={t('ads.kpi.attention')} value={n(attention)} icon="warning" />
      </KpiStrip>
      <Tabs
        id="ads"
        label={t('ads.app.tabs')}
        items={[
          { id: 'campaigns', label: t('ads.tab.campaigns'), count: items.length },
          ...(props.pacing ? [{ id: 'pacing', label: t('ads.tab.pacing'), count: props.pacing.changes.filter((change) => change.status === 'suggested').length }] : []),
          ...(props.audiences ? [{ id: 'audiences', label: t('ads.tab.audiences'), count: props.audiences.items.length }] : []),
          ...(props.conversions ? [{ id: 'conversions', label: t('ads.tab.conversions'), count: props.conversions.accounts.filter((account) => account.enabled).length }] : []),
          { id: 'accounts', label: t('ads.tab.accounts'), count: props.accounts.items.length },
        ]}
        selected={tab}
        onSelect={(id) => setTab(id as AdsTab)}
      />
      <TabPanel tabsId="ads" id="campaigns" selected={tab === 'campaigns'}>
        <CampaignsPanel initial={props.campaigns} brands={props.accounts.brands} timeZone={props.timeZone} grouping={props.grouping} />
      </TabPanel>
      {props.pacing && (
        <TabPanel tabsId="ads" id="pacing" selected={tab === 'pacing'}>
          <PacingPanel initial={props.pacing} timeZone={props.timeZone} grouping={props.grouping} />
        </TabPanel>
      )}
      {props.conversions && (
        <TabPanel tabsId="ads" id="conversions" selected={tab === 'conversions'}>
          <ConversionsPanel initial={props.conversions} timeZone={props.timeZone} grouping={props.grouping} />
        </TabPanel>
      )}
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
