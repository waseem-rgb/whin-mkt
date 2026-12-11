'use client';

import { Card, PageHeader, TabPanel, Tabs } from '@whinora/whin-ui';
import { useRouter } from 'next/navigation';
import { type ReactNode, useState } from 'react';
import { ContentNav } from '@/components/content/content-nav';
import type { MessageKey } from '@/i18n/catalogue';
import { useI18n } from '@/i18n/i18n-provider';

/**
 * M23: the Content Studio — one tab per thing it makes. Each story adds its tab (the page passes
 * the tabs it has data for); the URL keeps the open tab (?tab=).
 */
export function StudioHome(props: { tabs: { id: string; content: ReactNode }[]; initialTab?: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const ids = props.tabs.map((tab) => tab.id);
  const [tab, setTab] = useState(ids.includes(props.initialTab ?? '') ? props.initialTab! : ids[0]!);
  return (
    <div className="studio-page">
      <ContentNav />
      <PageHeader title={t('studio.title')} subtitle={t('studio.subtitle')} />
      <Card title={t('studio.intro.title')} titleAs="h2" icon="ai">
        <p className="studio-muted">{t('studio.intro.text')}</p>
      </Card>
      <Tabs
        id="studio"
        label={t('studio.tab.label')}
        items={props.tabs.map((item) => ({ id: item.id, label: t(`studio.tab.${item.id}` as MessageKey) }))}
        selected={tab}
        onSelect={(id) => {
          setTab(id);
          router.replace(`/content/studio?tab=${id}`, { scroll: false });
        }}
      />
      {props.tabs.map((item) => (
        <TabPanel key={item.id} tabsId="studio" id={item.id} selected={tab === item.id}>
          {tab === item.id && item.content}
        </TabPanel>
      ))}
    </div>
  );
}
