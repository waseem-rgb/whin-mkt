'use client';

import { Card, PageHeader, TabPanel, Tabs } from '@whinora/whin-ui';
import { useState } from 'react';
import { AnalyticsNav } from '@/components/analytics/analytics-bits';
import type { MessageKey } from '@/i18n/catalogue';
import type { Grouping } from '@/i18n/format';
import { useI18n } from '@/i18n/i18n-provider';
import { CfoTab } from './cfo-tab';
import { CostsTab } from './costs-tab';
import { LiftTab } from './lift-tab';
import { MixTab } from './mix-tab';
import { OfflineTab } from './offline-tab';
import { PipelineTab } from './pipeline-tab';
import { SimulatorTab } from './simulator-tab';

export type MeasureProps = { canMoney: boolean; allBrands: boolean; grouping: Grouping; timeZone: string };
type Tab = 'mix' | 'simulator' | 'lift' | 'pipeline' | 'costs' | 'offline' | 'cfo';
const TABS: readonly Tab[] = ['mix', 'simulator', 'lift', 'pipeline', 'costs', 'offline', 'cfo'];

/**
 * M28 Analytics › Measure: what marketing really adds, computed in-house — the mix model and the
 * other Attribution 2 tools, each honest about thin data. The API decides who may see what.
 */
export function MeasureHome(props: MeasureProps & { initialTab?: string }) {
  const { t } = useI18n();
  const [tab, setTab] = useState<Tab>(TABS.includes(props.initialTab as Tab) ? (props.initialTab as Tab) : 'mix');
  return (
    <div className="analytics-page">
      <PageHeader title={t('analytics.title')} subtitle={t('attribution.subtitle')} />
      <AnalyticsNav current="measure" />
      <Card title={t('attribution.intro.title')} titleAs="h2">
        <p className="muted">{t('attribution.intro.text')}</p>
      </Card>
      <Tabs id="measure" label={t('attribution.tab.label')} items={TABS.map((id) => ({ id, label: t(`attribution.tab.${id}` as MessageKey) }))} selected={tab} onSelect={(id) => setTab(id as Tab)} />
      <TabPanel tabsId="measure" id="mix" selected={tab === 'mix'}>
        <MixTab {...props} />
      </TabPanel>
      <TabPanel tabsId="measure" id="simulator" selected={tab === 'simulator'}>
        {tab === 'simulator' && <SimulatorTab {...props} onOpenMix={() => setTab('mix')} />}
      </TabPanel>
      <TabPanel tabsId="measure" id="lift" selected={tab === 'lift'}>
        {tab === 'lift' && <LiftTab {...props} />}
      </TabPanel>
      <TabPanel tabsId="measure" id="pipeline" selected={tab === 'pipeline'}>
        {tab === 'pipeline' && <PipelineTab {...props} />}
      </TabPanel>
      <TabPanel tabsId="measure" id="costs" selected={tab === 'costs'}>
        {tab === 'costs' && <CostsTab {...props} />}
      </TabPanel>
      <TabPanel tabsId="measure" id="offline" selected={tab === 'offline'}>
        {tab === 'offline' && <OfflineTab {...props} />}
      </TabPanel>
      <TabPanel tabsId="measure" id="cfo" selected={tab === 'cfo'}>
        {tab === 'cfo' && <CfoTab {...props} />}
      </TabPanel>
    </div>
  );
}
