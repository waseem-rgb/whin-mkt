'use client';

import {
  Avatar,
  Button,
  Card,
  Chip,
  EmptyState,
  ErrorState,
  FilterSelect,
  Icon,
  NoResults,
  PageHeader,
  StatusChip,
  TabPanel,
  Tabs,
  useToast,
} from '@whinora/whin-ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useShell } from '@/components/app-shell';
import type { MessageKey } from '@/i18n/catalogue';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';
import { type InboxItem, type InboxPage, type InboxQuery, type InboxView, inboxHref, REQUEST_STATUSES, STATUS_TONES, statusKey } from '@/lib/inbox';
import { type InboxFormat, requesterText, useInboxFormat } from './inbox-format';

const TABS_ID = 'inbox-views';
const VIEWS: InboxView[] = ['waiting', 'raised', 'all'];

/**
 * The Inbox (M00-08, handbook §10, as WHIN-Finance's UI-05): "Waiting for me", "Raised by me" and
 * "All"; filters by status and type; newest or oldest first. Each row: who asked (an AI chip for
 * an agent's proposal), "type · title", audience and spend, the status. Only low-risk requests get
 * a checkbox for "Approve selected".
 */
export function InboxList(props: { query: InboxQuery; page: InboxPage | null; format: InboxFormat }) {
  const { t } = useI18n();
  const router = useRouter();
  const shell = useShell();
  const toast = useToast();
  const format = useInboxFormat(props.format);
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const { query, page } = props;
  const go = (next: Partial<InboxQuery>) => router.push(inboxHref({ ...query, ...next }));
  const waiting = query.view === 'waiting';
  const rows = page?.items ?? [];
  const pickable = (row: InboxItem) => waiting && row.risk === 'low' && row.status === 'awaiting_approval';
  const anyPickable = rows.some(pickable);
  const filtered = Boolean(query.type || (query.status && !waiting));

  async function approveSelected() {
    setBusy(true);
    const result = await api<{ approved: string[]; refused: { id: string; message: string }[] }>('/v1/inbox/bulk-approve', {
      method: 'POST',
      body: { ids: selected },
    });
    setBusy(false);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message || t('inbox.failed') });
      return;
    }
    setSelected([]);
    const { approved, refused } = result.data;
    toast.show(
      refused.length > 0
        ? { tone: 'warning', message: t('inbox.bulkSome', { done: approved.length, refused: refused.length }) }
        : { tone: 'success', message: t('inbox.bulkDone', { count: approved.length }) },
    );
    shell?.refreshInbox();
    router.refresh();
  }

  const empty = (
    <EmptyState
      icon={waiting ? 'success' : 'inbox'}
      title={t(`inbox.empty.${query.view}Title` as MessageKey)}
      text={t(`inbox.empty.${query.view}Text` as MessageKey)}
    />
  );

  return (
    <>
      <PageHeader linkAs={Link} title={t('inbox.title')} count={page ? page.counts.waiting : undefined} subtitle={t('inbox.subtitle')} />
      <Tabs
        id={TABS_ID}
        label={t('inbox.tabsLabel')}
        items={VIEWS.map((view) => ({
          id: view,
          label: t(`inbox.tab.${view}` as MessageKey),
          count: view === 'waiting' ? page?.counts.waiting : view === 'raised' ? page?.counts.raisedOpen : undefined,
        }))}
        selected={query.view}
        onSelect={(view) => go({ view: view as InboxView, status: '' })}
      />
      <TabPanel tabsId={TABS_ID} id={query.view} selected>
        <Card className="inbox-card" aria-label={t(`inbox.tab.${query.view}` as MessageKey)}>
          <div className="inbox-toolbar">
            {!waiting && (
              <FilterSelect
                label={t('inbox.filterStatus')}
                placeholder={t('inbox.anyStatus')}
                value={query.status}
                options={REQUEST_STATUSES.map((status) => ({ value: status, label: t(statusKey(status)) }))}
                onChange={(event) => go({ status: event.target.value as InboxQuery['status'] })}
              />
            )}
            <FilterSelect
              label={t('inbox.filterType')}
              placeholder={t('inbox.anyType')}
              value={query.type}
              options={(page?.types ?? []).map((type) => ({ value: type.code, label: type.name }))}
              onChange={(event) => go({ type: event.target.value })}
            />
            <FilterSelect
              label={t('inbox.sort')}
              value={query.sort}
              options={[
                { value: 'newest', label: t('inbox.sortNewest') },
                { value: 'oldest', label: t('inbox.sortOldest') },
              ]}
              onChange={(event) => go({ sort: event.target.value === 'oldest' ? 'oldest' : 'newest' })}
            />
            {anyPickable && (
              <Button variant="primary" icon="check" disabled={selected.length === 0} loading={busy} onClick={() => void approveSelected()}>
                {t('inbox.approveSelected', { count: selected.length })}
              </Button>
            )}
          </div>
          {page === null ? (
            <ErrorState title={t('inbox.loadFailed')} />
          ) : rows.length === 0 ? (
            filtered ? (
              <NoResults
                title={t('inbox.noResultsTitle')}
                text={t('inbox.noResultsText')}
                clearLabel={t('inbox.clearFilters')}
                onClear={() => go({ type: '', status: '' })}
              />
            ) : (
              empty
            )
          ) : (
            <ul className="inbox-rows">
              {rows.map((row) => {
                const checked = selected.includes(row.id);
                return (
                  <li key={row.id} className={`inbox-row${checked ? ' is-selected' : ''}`}>
                    {anyPickable && (
                      // R3 #6: the whole 44 px cell ticks the box (a label), not only the 20 px box.
                      <label className="inbox-pick">
                        {pickable(row) && (
                          <input
                            type="checkbox"
                            checked={checked}
                            aria-label={t('inbox.select', { title: row.title })}
                            onChange={() => setSelected((before) => (checked ? before.filter((id) => id !== row.id) : [...before, row.id]))}
                          />
                        )}
                      </label>
                    )}
                    <Link className="inbox-open" href={`/inbox/${row.id}`}>
                      {row.requestedBy.type === 'agent' ? (
                        <span className="inbox-agent-icon" aria-hidden="true">
                          <Icon name="ai" size={18} />
                        </span>
                      ) : (
                        <Avatar name={row.requestedBy.name} size="sm" />
                      )}
                      <span className="inbox-text">
                        <span className="inbox-title">
                          <bdi>{row.title}</bdi>
                        </span>
                        <span className="inbox-summary">
                          {/* Each part isolated, so English names and numbers keep their order in Arabic. */}
                          {[row.typeName, requesterText(t, row.requestedBy), format.reach(row), format.when(row.requestedAt)]
                            .filter(Boolean)
                            .map((part, index) => (
                              <span key={part}>
                                {index > 0 && ' · '}
                                <bdi>{part}</bdi>
                              </span>
                            ))}
                        </span>
                      </span>
                      <span className="inbox-end">
                        {row.sample && <Chip icon="info">{t('inbox.sample')}</Chip>}
                        {row.risk !== 'normal' && (
                          <StatusChip tone={row.risk === 'high' ? 'error' : 'neutral'}>{t(`inbox.risk.${row.risk}` as MessageKey)}</StatusChip>
                        )}
                        {!waiting && <StatusChip tone={STATUS_TONES[row.status]} icon={row.status === 'awaiting_approval' ? 'clock' : undefined}>{t(statusKey(row.status))}</StatusChip>}
                        <Icon name="next" />
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </TabPanel>
    </>
  );
}
