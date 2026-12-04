'use client';

import { DataGrid, EmptyState, SelectField, StatusChip } from '@whinora/whin-ui';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';
import { codePart, NETWORKS, POST_ICONS, POST_STATUSES, POST_TONES, type PostsAnswer, type SocialPost } from '@/lib/social';

/** M12-02: every post, newest time first, with its networks, campaign, time and status. */
export function PostsPanel(props: { initial: PostsAnswer; timeZone: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const [answer, setAnswer] = useState(props.initial);
  const [status, setStatus] = useState('');
  const [network, setNetwork] = useState('');
  const networkName = (one: string) => t(`social.network.${one}` as MessageKey);
  const statusName = (one: string) => t(`social.status.${codePart(one)}` as MessageKey);

  async function reload(next: { status?: string; network?: string }) {
    const query = new URLSearchParams();
    const s = next.status ?? status;
    const n = next.network ?? network;
    if (s) query.set('status', s);
    if (n) query.set('network', n);
    const result = await api<PostsAnswer>(`/v1/social/posts?${query.toString()}`);
    if (result.ok) setAnswer(result.data);
  }

  const when = (post: SocialPost) => {
    const at = post.publishedAt ?? post.scheduledAt;
    return at ? formatDateTime(t, at, props.timeZone) : t('social.posts.noTime');
  };

  return (
    <div className="social-stack social-section">
      <div className="social-toolbar">
        <SelectField
          label={t('social.posts.status')}
          value={status}
          options={[{ value: '', label: t('social.posts.allStatuses') }, ...POST_STATUSES.map((one) => ({ value: one, label: `${statusName(one)} (${answer.counts[one] ?? 0})` }))]}
          onChange={(event) => {
            setStatus(event.target.value);
            void reload({ status: event.target.value });
          }}
        />
        <SelectField
          label={t('social.account.network')}
          value={network}
          options={[{ value: '', label: t('social.posts.allNetworks') }, ...NETWORKS.map((one) => ({ value: one, label: networkName(one) }))]}
          onChange={(event) => {
            setNetwork(event.target.value);
            void reload({ network: event.target.value });
          }}
        />
      </div>
      {answer.items.length === 0 ? (
        <EmptyState title={t('social.posts.emptyTitle')} text={t(answer.canCreate ? 'social.posts.emptyText' : 'social.posts.emptyTextReadOnly')} />
      ) : (
        <DataGrid
          label={t('social.tab.posts')}
          rows={answer.items}
          rowKey={(row) => row.id}
          onRowOpen={(row) => router.push(`/social/posts/${row.id}`)}
          columns={[
            { id: 'name', header: t('social.posts.name'), value: (row) => row.name, mobile: 'title', sortable: true },
            { id: 'networks', header: t('social.posts.networks'), value: (row) => [...new Set(row.targets.map((target) => networkName(target.network)))].join(', '), mobile: 'subtitle' },
            { id: 'campaign', header: t('social.posts.campaign'), value: (row) => row.campaign?.name ?? '', desktopOnly: true, sortable: true },
            { id: 'brand', header: t('social.brand'), value: (row) => row.brand.name, desktopOnly: true, sortable: true },
            { id: 'when', header: t('social.posts.when'), value: (row) => row.publishedAt ?? row.scheduledAt ?? '', render: (row) => when(row), sortable: true },
            { id: 'status', header: t('social.posts.status'), value: (row) => statusName(row.status), render: (row) => <StatusChip tone={POST_TONES[row.status]} icon={POST_ICONS[row.status]}>{statusName(row.status)}</StatusChip>, mobile: true },
          ]}
        />
      )}
    </div>
  );
}
