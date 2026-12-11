'use client';

import { Card, PageHeader, TabPanel, Tabs } from '@whinora/whin-ui';
import { useState } from 'react';
import { useI18n } from '@/i18n/i18n-provider';
import type { Block, PersonalOptions } from '@/lib/personal';
import { BlocksTab } from './blocks-tab';

export type PersonalData = { options: PersonalOptions; blocks: Block[] };
type Tab = 'blocks';
const TABS: readonly Tab[] = ['blocks'];

/**
 * M26: the Personalise page — what each person sees, decided in-house per person, always measured
 * against a control group. The API decides who may do what; this page only hides it.
 */
export function PersonalHome(props: { data: PersonalData; initialTab?: string }) {
  const { t } = useI18n();
  const [tab, setTab] = useState<Tab>(TABS.includes(props.initialTab as Tab) ? (props.initialTab as Tab) : 'blocks');
  const items = TABS.map((id) => ({ id, label: t(`personal.tab.${id}`) }));
  return (
    <div className="personal-page">
      <PageHeader title={t('personal.title')} subtitle={t('personal.subtitle')} />
      <Card title={t('personal.intro.title')} titleAs="h2">
        <p className="personal-muted">{t('personal.intro.text')}</p>
      </Card>
      <Tabs id="personal" label={t('personal.tab.label')} items={items} selected={tab} onSelect={(id) => setTab(id as Tab)} />
      <TabPanel tabsId="personal" id="blocks" selected={tab === 'blocks'}>
        <BlocksTab items={props.data.blocks} options={props.data.options} />
      </TabPanel>
    </div>
  );
}
