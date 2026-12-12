'use client';

import { Card, PageHeader, TabPanel, Tabs } from '@whinora/whin-ui';
import { useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { useI18n } from '@/i18n/i18n-provider';
import { HoldoutsPanel } from './holdouts-panel';
import { SampleSizeCalculator } from './sample-size-calculator';
import { TestsPanel } from './tests-panel';

type Tab = 'tests' | 'holdouts' | 'calculator';
const TABS: readonly Tab[] = ['tests', 'holdouts', 'calculator'];

/** M27: the Experiments page. The API decides who may do what; this page only hides it. */
export function ExperimentsHome(props: { initialTab?: string }) {
  const { t } = useI18n();
  const [tab, setTab] = useState<Tab>(TABS.includes(props.initialTab as Tab) ? (props.initialTab as Tab) : TABS[0]!);
  const items = TABS.map((id) => ({ id, label: t(`experiments.tab.${id}` as MessageKey) }));
  return (
    <div className="experiments-page">
      <PageHeader title={t('experiments.title')} subtitle={t('experiments.subtitle')} />
      <Tabs id="experiments" label={t('experiments.tab.label')} items={items} selected={tab} onSelect={(id) => setTab(id as Tab)} />
      <TabPanel tabsId="experiments" id="tests" selected={tab === 'tests'}>
        {tab === 'tests' && <TestsPanel />}
      </TabPanel>
      <TabPanel tabsId="experiments" id="holdouts" selected={tab === 'holdouts'}>
        {tab === 'holdouts' && <HoldoutsPanel />}
      </TabPanel>
      <TabPanel tabsId="experiments" id="calculator" selected={tab === 'calculator'}>
        <Card title={t('experiments.calc.title')} titleAs="h2">
          <SampleSizeCalculator />
        </Card>
      </TabPanel>
    </div>
  );
}
