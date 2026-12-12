'use client';

import { Card, PageHeader, TabPanel, Tabs } from '@whinora/whin-ui';
import { useState } from 'react';
import { useI18n } from '@/i18n/i18n-provider';
import type { Block, Ladder, LiveList, Offer, Results, OfferSlot, PersonalOptions, Placement, RecoOverview } from '@/lib/personal';
import { BlocksTab } from './blocks-tab';
import { LaddersTab } from './ladders-tab';
import { LiveTab } from './live-tab';
import { OffersTab } from './offers-tab';
import { ResultsTab } from './results-tab';
import { PlacementsTab } from './placements-tab';
import { ProductsTab } from './products-tab';

export type PersonalData = { options: PersonalOptions; blocks: Block[]; offers: { items: Offer[]; slots: OfferSlot[] }; reco: RecoOverview; placements: Placement[]; ladders: Ladder[]; live: LiveList; results: Results };
type Tab = 'blocks' | 'offers' | 'products' | 'placements' | 'ladders' | 'live' | 'results';
const TABS: readonly Tab[] = ['blocks', 'offers', 'products', 'placements', 'ladders', 'live', 'results'];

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
      <TabPanel tabsId="personal" id="offers" selected={tab === 'offers'}>
        <OffersTab items={props.data.offers.items} slots={props.data.offers.slots} options={props.data.options} />
      </TabPanel>
      <TabPanel tabsId="personal" id="products" selected={tab === 'products'}>
        <ProductsTab data={props.data.reco} />
      </TabPanel>
      <TabPanel tabsId="personal" id="placements" selected={tab === 'placements'}>
        <PlacementsTab items={props.data.placements} blocks={props.data.blocks} options={props.data.options} />
      </TabPanel>
      <TabPanel tabsId="personal" id="ladders" selected={tab === 'ladders'}>
        <LaddersTab items={props.data.ladders} options={props.data.options} />
      </TabPanel>
      <TabPanel tabsId="personal" id="live" selected={tab === 'live'}>
        <LiveTab list={props.data.live} products={props.data.reco.products} options={props.data.options} />
      </TabPanel>
      <TabPanel tabsId="personal" id="results" selected={tab === 'results'}>
        <ResultsTab data={props.data.results} />
      </TabPanel>
    </div>
  );
}
