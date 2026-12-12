'use client';

import { buttonClass, PageHeader, TabPanel, Tabs } from '@whinora/whin-ui';
import Link from 'next/link';
import { useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { useI18n } from '@/i18n/i18n-provider';
import { MemoryTab } from './memory-tab';
import { PoliciesTab } from './policies-tab';
import { HygieneTab } from './hygiene-tab';
import { ResearchTab } from './research-tab';
import { RunTab } from './run-tab';
import { RunsTab } from './runs-tab';
import { ToolsTab } from './tools-tab';

export type TeamProps = { timeZone: string; canConfigure: boolean };
type Tab = 'run' | 'runs' | 'research' | 'hygiene' | 'memory' | 'policies' | 'tools';
const TABS: readonly Tab[] = ['run', 'runs', 'research', 'hygiene', 'memory', 'policies', 'tools'];

/**
 * M29 Agents › Agent team: the agent platform — runs with their plan, steps and review (M29-08),
 * policies and the kill switch (M29-07), the typed tools (M29-08). The API
 * decides who may do what; this page only hides what the person cannot do.
 */
export function TeamHome(props: TeamProps & { initialTab?: string }) {
  const { t } = useI18n();
  const [tab, setTab] = useState<Tab>(TABS.includes(props.initialTab as Tab) ? (props.initialTab as Tab) : TABS[0]!);
  return (
    <div className="agent-team-page">
      <PageHeader
        title={t('agentTeam.title')}
        subtitle={t('agentTeam.subtitle')}
        actions={
          <Link href="/agents" className={buttonClass('outline')}>
            {t('agentTeam.weeklyPlan')}
          </Link>
        }
      />
      <Tabs id="agent-team" label={t('agentTeam.tab.label')} items={TABS.map((id) => ({ id, label: t(`agentTeam.tab.${id}` as MessageKey) }))} selected={tab} onSelect={(id) => setTab(id as Tab)} />
      <TabPanel tabsId="agent-team" id="run" selected={tab === 'run'}>
        {tab === 'run' && <RunTab timeZone={props.timeZone} />}
      </TabPanel>
      <TabPanel tabsId="agent-team" id="research" selected={tab === 'research'}>
        {tab === 'research' && <ResearchTab timeZone={props.timeZone} />}
      </TabPanel>
      <TabPanel tabsId="agent-team" id="hygiene" selected={tab === 'hygiene'}>
        {tab === 'hygiene' && <HygieneTab onRun={() => setTab('run')} />}
      </TabPanel>
      <TabPanel tabsId="agent-team" id="memory" selected={tab === 'memory'}>
        {tab === 'memory' && <MemoryTab timeZone={props.timeZone} />}
      </TabPanel>
      <TabPanel tabsId="agent-team" id="policies" selected={tab === 'policies'}>
        {tab === 'policies' && <PoliciesTab timeZone={props.timeZone} />}
      </TabPanel>
      <TabPanel tabsId="agent-team" id="runs" selected={tab === 'runs'}>
        {tab === 'runs' && <RunsTab timeZone={props.timeZone} />}
      </TabPanel>
      <TabPanel tabsId="agent-team" id="tools" selected={tab === 'tools'}>
        {tab === 'tools' && <ToolsTab />}
      </TabPanel>
    </div>
  );
}
