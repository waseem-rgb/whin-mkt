'use client';

import { Button, Card, PageHeader, TabPanel, Tabs, useToast } from '@whinora/whin-ui';
import { useState } from 'react';
import type { Grouping } from '@/i18n/format';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';
import type { PredictionsOverview } from '@/lib/predictions';
import { AccuracyTab } from './accuracy-tab';
import { ChannelTab } from './channel-tab';
import { ForecastTab } from './forecast-tab';
import { LookalikesTab } from './lookalikes-tab';
import { NextTab } from './next-tab';
import { ProductsTab } from './products-tab';
import { ValueTab } from './value-tab';

type Tab = 'value' | 'next' | 'products' | 'channel' | 'forecast' | 'lookalikes' | 'accuracy';
const TABS: readonly Tab[] = ['value', 'next', 'products', 'channel', 'forecast', 'lookalikes', 'accuracy'];

/**
 * M24: the Predictions page — every model made in-house from the company's own data, with its
 * holdout figures or why it refused. The API decides who may do what; this page only hides it.
 */
export function PredictionsHome(props: { overview: PredictionsOverview; timeZone: string; grouping: Grouping; initialTab?: string }) {
  const { t } = useI18n();
  const toast = useToast();
  const [overview, setOverview] = useState(props.overview);
  const shown = TABS.filter((one) => one !== 'lookalikes' || props.overview.can.lookalikes);
  const [tab, setTab] = useState<Tab>(shown.includes(props.initialTab as Tab) ? (props.initialTab as Tab) : 'value');
  const [busy, setBusy] = useState(false);
  // A recompute refits every model: the Accuracy tab reloads.
  const [fits, setFits] = useState(0);

  async function recompute() {
    setBusy(true);
    const result = await api<PredictionsOverview>('/v1/predictions/recompute', { method: 'POST', body: {} });
    setBusy(false);
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message });
    setOverview(result.data);
    setFits((n) => n + 1);
    toast.show({ tone: 'success', message: t('predict.recomputed') });
  }

  const tabs = [
    { id: 'value', label: t('predict.tab.value') },
    { id: 'next', label: t('predict.tab.next') },
    { id: 'products', label: t('predict.tab.products') },
    { id: 'channel', label: t('predict.tab.channel') },
    { id: 'forecast', label: t('predict.tab.forecast') },
    ...(overview.can.lookalikes ? [{ id: 'lookalikes', label: t('predict.tab.lookalikes') }] : []),
    { id: 'accuracy', label: t('predict.tab.accuracy') },
  ];
  return (
    <div className="predict-page">
      <PageHeader title={t('predict.title')} subtitle={t('predict.subtitle')} />
      <Card
        title={t('predict.intro.title')}
        titleAs="h2"
        actions={
          overview.can.recompute && (
            <Button icon="refresh" loading={busy} onClick={() => void recompute()}>
              {t('predict.recompute')}
            </Button>
          )
        }
      >
        <p className="muted">{t('predict.intro.text')}</p>
      </Card>
      <Tabs id="predictions" label={t('predict.tab.label')} items={tabs} selected={tab} onSelect={(id) => setTab(id as Tab)} />
      <TabPanel tabsId="predictions" id="value" selected={tab === 'value'}>
        <ValueTab overview={overview} timeZone={props.timeZone} grouping={props.grouping} />
      </TabPanel>
      <TabPanel tabsId="predictions" id="next" selected={tab === 'next'}>
        <NextTab overview={overview} timeZone={props.timeZone} grouping={props.grouping} />
      </TabPanel>
      <TabPanel tabsId="predictions" id="products" selected={tab === 'products'}>
        <ProductsTab overview={overview} timeZone={props.timeZone} grouping={props.grouping} />
      </TabPanel>
      <TabPanel tabsId="predictions" id="channel" selected={tab === 'channel'}>
        <ChannelTab overview={overview} timeZone={props.timeZone} grouping={props.grouping} />
      </TabPanel>
      <TabPanel tabsId="predictions" id="forecast" selected={tab === 'forecast'}>
        {tab === 'forecast' && <ForecastTab grouping={props.grouping} canCampaign={overview.can.campaignForecast ?? false} />}
      </TabPanel>
      {overview.can.lookalikes && (
        <TabPanel tabsId="predictions" id="lookalikes" selected={tab === 'lookalikes'}>
          {tab === 'lookalikes' && <LookalikesTab overview={overview} timeZone={props.timeZone} grouping={props.grouping} />}
        </TabPanel>
      )}
      <TabPanel tabsId="predictions" id="accuracy" selected={tab === 'accuracy'}>
        {tab === 'accuracy' && <AccuracyTab key={fits} timeZone={props.timeZone} grouping={props.grouping} />}
      </TabPanel>
    </div>
  );
}
