'use client';

import { buttonClass, KpiCard, KpiStrip, PageHeader, TabPanel, Tabs } from '@whinora/whin-ui';
import Link from 'next/link';
import { useState } from 'react';
import { type Grouping, formatNumber } from '@/i18n/format';
import { useI18n } from '@/i18n/i18n-provider';
import type { AccountsAnswer, PostsAnswer } from '@/lib/social';
import type { InboxList, ListeningOverview, MentionsAnswer } from '@/lib/social-inbox';
import { AccountsPanel } from './accounts-panel';
import { InboxPanel } from './inbox-panel';
import { ListeningPanel } from './listening-panel';
import { PostsPanel } from './posts-panel';

export type SocialTab = 'posts' | 'inbox' | 'listening' | 'accounts';

/**
 * M12: Social. Posts (M12-02): every post with its networks, status and campaign; New post opens the
 * composer. Accounts (M12-01): each brand's connected accounts, their access and who may post.
 * Inbox (M12-03): comments, direct messages and mentions in one place. Listening (M12-04): keywords,
 * mentions with sentiment, spike alerts and the weekly summary.
 * channels:view opens it; sends:send writes posts; integrations:manage connects accounts.
 */
export function SocialHome(props: { tab: SocialTab; accounts: AccountsAnswer; posts: PostsAnswer; inbox: InboxList | null; listening: ListeningOverview | null; mentions: MentionsAnswer | null; timeZone: string; grouping: Grouping; connected: string | null }) {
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
          ...(props.inbox ? [{ id: 'inbox', label: t('social.tab.inbox'), count: props.inbox.counts.open }] : []),
          ...(props.listening ? [{ id: 'listening', label: t('social.tab.listening'), count: props.listening.alerts.length }] : []),
          { id: 'accounts', label: t('social.tab.accounts'), count: props.accounts.items.length },
        ]}
        selected={tab}
        onSelect={(id) => setTab(id as SocialTab)}
      />
      <TabPanel tabsId="social" id="posts" selected={tab === 'posts'}>
        <PostsPanel initial={props.posts} timeZone={props.timeZone} />
      </TabPanel>
      {props.inbox && (
        <TabPanel tabsId="social" id="inbox" selected={tab === 'inbox'}>
          <InboxPanel initial={props.inbox} brands={props.accounts.brands} timeZone={props.timeZone} />
        </TabPanel>
      )}
      {props.listening && props.mentions && (
        <TabPanel tabsId="social" id="listening" selected={tab === 'listening'}>
          <ListeningPanel initial={props.listening} mentions={props.mentions} timeZone={props.timeZone} grouping={props.grouping} />
        </TabPanel>
      )}
      <TabPanel tabsId="social" id="accounts" selected={tab === 'accounts'}>
        <AccountsPanel initial={props.accounts} timeZone={props.timeZone} connected={props.connected} />
      </TabPanel>
    </>
  );
}
