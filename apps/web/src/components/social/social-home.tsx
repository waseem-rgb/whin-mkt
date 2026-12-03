'use client';

import { buttonClass, KpiCard, KpiStrip, PageHeader, TabPanel, Tabs } from '@whinora/whin-ui';
import Link from 'next/link';
import { useState } from 'react';
import { type Grouping, formatNumber } from '@/i18n/format';
import { useI18n } from '@/i18n/i18n-provider';
import type { AccountsAnswer, PostsAnswer } from '@/lib/social';
import { AccountsPanel } from './accounts-panel';
import { PostsPanel } from './posts-panel';

export type SocialTab = 'posts' | 'accounts';

/**
 * M12: Social. Posts (M12-02): every post with its networks, status and campaign; New post opens the
 * composer. Accounts (M12-01): each brand's connected accounts, their access and who may post.
 * channels:view opens it; sends:send writes posts; integrations:manage connects accounts.
 */
export function SocialHome(props: { tab: SocialTab; accounts: AccountsAnswer; posts: PostsAnswer; timeZone: string; grouping: Grouping; connected: string | null }) {
  const { t } = useI18n();
  const [tab, setTab] = useState<SocialTab>(props.tab);
  const n = (value: number) => formatNumber(value, props.grouping);
  const counts = props.posts.counts;
  const attention = props.accounts.items.filter((account) => account.state === 'expiring' || account.state === 'needs_reconnect').length;
  return (
    <>
      <PageHeader
        title={t('social.app.title')}
        subtitle={t('social.app.subtitle')}
        actions={
          props.posts.canCreate ? (
            <Link className={buttonClass('primary')} href="/social/posts/new">
              {t('social.posts.new')}
            </Link>
          ) : undefined
        }
      />
      <KpiStrip label={t('social.kpi.label')}>
        <KpiCard label={t('social.kpi.scheduled')} value={n(counts.scheduled ?? 0)} icon="clock" />
        <KpiCard label={t('social.kpi.waiting')} value={n(counts.awaiting_approval ?? 0)} icon="inbox" />
        <KpiCard label={t('social.kpi.published')} value={n(counts.published ?? 0)} icon="check" />
        <KpiCard label={t('social.kpi.failed')} value={n(counts.failed ?? 0)} icon="warning" />
        <KpiCard label={t('social.kpi.attention')} value={n(attention)} icon="mkt-social" />
      </KpiStrip>
      <Tabs
        id="social"
        label={t('social.app.tabs')}
        items={[
          { id: 'posts', label: t('social.tab.posts'), count: props.posts.items.length },
          { id: 'accounts', label: t('social.tab.accounts'), count: props.accounts.items.length },
        ]}
        selected={tab}
        onSelect={(id) => setTab(id as SocialTab)}
      />
      <TabPanel tabsId="social" id="posts" selected={tab === 'posts'}>
        <PostsPanel initial={props.posts} timeZone={props.timeZone} />
      </TabPanel>
      <TabPanel tabsId="social" id="accounts" selected={tab === 'accounts'}>
        <AccountsPanel initial={props.accounts} timeZone={props.timeZone} connected={props.connected} />
      </TabPanel>
    </>
  );
}
