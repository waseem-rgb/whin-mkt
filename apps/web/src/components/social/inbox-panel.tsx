'use client';

import { Button, DataGrid, EmptyState, FilterSelect, type GridColumn, SegmentedControl, SelectField, StatusChip, useToast } from '@whinora/whin-ui';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';
import { NETWORKS } from '@/lib/social';
import { INBOX_VIEWS, type InboxItem, type InboxList, ITEM_KINDS, SENTIMENT_TONES, SENTIMENTS } from '@/lib/social-inbox';

type Translate = (key: MessageKey) => string;
type HasAuthor = { author: InboxItem['author'] };

/** The person an item came from, or "hidden" for a direct message the reader may not see. */
export function authorText(t: Translate, item: HasAuthor): string {
  return item.author ? item.author.name || item.author.handle : t('social.inbox.hiddenPerson');
}

/**
 * M12-03: the unified social inbox — comments, direct messages and mentions of every connected
 * account, newest first, with their sentiment; views (all, mine, unassigned) and filters. Opening
 * one shows its thread, the answer box, the AI draft and Create lead.
 */
export function InboxPanel(props: { initial: InboxList; brands: { id: string; name: string }[]; timeZone: string }) {
  const { t } = useI18n();
  const toast = useToast();
  const [data, setData] = useState(props.initial);
  const [view, setView] = useState<(typeof INBOX_VIEWS)[number]>('all');
  const [status, setStatus] = useState('open');
  const [kind, setKind] = useState('');
  const [network, setNetwork] = useState('');
  const [sentiment, setSentiment] = useState('');
  const [brandId, setBrandId] = useState('');
  const [tag, setTag] = useState('');
  const [loading, setLoading] = useState(false);
  const [simAccount, setSimAccount] = useState(props.initial.simulateAccounts[0]?.id ?? '');
  const [simKind, setSimKind] = useState('comment');
  const [simBusy, setSimBusy] = useState(false);
  const [tick, setTick] = useState(0);
  const networkName = (one: string) => t(`social.network.${one}` as MessageKey);

  useEffect(() => {
    const query = new URLSearchParams({ view, status, ...(kind ? { kind } : {}), ...(network ? { network } : {}), ...(sentiment ? { sentiment } : {}), ...(brandId ? { brandId } : {}), ...(tag ? { tag } : {}) });
    if (tick === 0 && view === 'all' && status === 'open' && !kind && !network && !sentiment && !brandId && !tag) {
      setData(props.initial);
      return;
    }
    let live = true;
    setLoading(true);
    void api<InboxList>(`/v1/social/inbox?${query.toString()}`).then((result) => {
      if (!live) return;
      setLoading(false);
      if (result.ok) setData(result.data);
    });
    return () => {
      live = false;
    };
  }, [view, status, kind, network, sentiment, brandId, tag, tick, props.initial]);

  async function simulate() {
    setSimBusy(true);
    const result = await api<{ stored: number }>(`/v1/social/accounts/${simAccount}/simulate`, { method: 'POST', body: { kind: simKind } });
    setSimBusy(false);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    toast.show({ tone: 'success', message: t('social.inbox.simulated') });
    setTick((value) => value + 1);
  }

  const columns: GridColumn<InboxItem>[] = [
    {
      id: 'from',
      header: t('social.inbox.col.from'),
      value: (row) => authorText(t, row),
      render: (row) => (
        <span className="conv-person social-person">
          <Link href={`/social/inbox/${row.id}`}>{authorText(t, row)}</Link>
          <span className="conv-muted">
            {t(`social.inbox.kind.${row.kind}` as MessageKey)} · {networkName(row.network)}
            {row.author ? (
              <>
                {' · '}
                <bdi dir="ltr">{row.author.handle}</bdi>
              </>
            ) : null}
          </span>
        </span>
      ),
      mobile: 'title',
      pinned: true,
    },
    {
      id: 'text',
      header: t('social.inbox.col.text'),
      value: (row) => row.text ?? '',
      render: (row) => (row.text ? <bdi className="conv-preview">{row.text}</bdi> : <span className="conv-muted">{t('social.inbox.hiddenText')}</span>),
      mobile: 'subtitle',
    },
    {
      id: 'sentiment',
      header: t('social.inbox.col.sentiment'),
      value: (row) => row.sentiment,
      render: (row) => (
        <span className="social-inline">
          <StatusChip tone={SENTIMENT_TONES[row.sentiment]}>{t(`social.sentiment.${row.sentiment}` as MessageKey)}</StatusChip>
          {row.instructionLike && <StatusChip tone="warning" icon="warning">{t('social.inbox.flagged')}</StatusChip>}
        </span>
      ),
      mobile: true,
    },
    { id: 'brand', header: t('social.brand'), value: (row) => row.brand.name, desktopOnly: true },
    { id: 'assigned', header: t('social.inbox.col.assigned'), value: (row) => row.assignedTo?.name ?? '', render: (row) => row.assignedTo?.name ?? t('social.inbox.unassigned'), desktopOnly: true },
    { id: 'tags', header: t('social.inbox.col.tags'), value: (row) => row.tags.join(' '), render: (row) => (row.tags.length ? row.tags.map((item) => <span key={item} className="conv-tag">{item}</span>) : '–'), desktopOnly: true },
    {
      id: 'when',
      header: t('social.inbox.col.when'),
      value: (row) => row.receivedAt,
      render: (row) => (
        <span className="conv-when">
          {formatDateTime(t, row.receivedAt, props.timeZone)}
          {row.unread && <StatusChip tone="info">{t('social.inbox.new')}</StatusChip>}
          {row.lead && <StatusChip tone="success">{t('social.inbox.hasLead')}</StatusChip>}
          {row.status === 'closed' && <StatusChip tone="neutral">{t('social.inbox.status.closed')}</StatusChip>}
        </span>
      ),
      align: 'end',
    },
  ];

  return (
    <div className="social-stack social-section">
      <p className="social-muted">{t('social.inbox.intro')}</p>
      <div className="social-toolbar">
        <SegmentedControl
          label={t('social.inbox.view.label')}
          value={view}
          onChange={(value) => setView(value)}
          options={INBOX_VIEWS.map((item) => ({ value: item, label: `${t(`social.inbox.view.${item}` as MessageKey)} · ${item === 'all' ? data.counts.open : item === 'mine' ? data.counts.mine : data.counts.unassigned}` }))}
        />
        <Button variant={sentiment === 'negative' ? 'primary' : 'outline'} icon="warning" onClick={() => setSentiment(sentiment === 'negative' ? '' : 'negative')}>
          {t('social.inbox.negativeOnly', { count: data.counts.negative })}
        </Button>
      </div>
      {data.canSimulate && data.simulateAccounts.length > 0 && (
        <div className="social-toolbar social-mock-box">
          <SelectField label={t('social.inbox.simulate.account')} value={simAccount} onChange={(event) => setSimAccount(event.target.value)} options={data.simulateAccounts.map((account) => ({ value: account.id, label: `${networkName(account.network)} · \u2066${account.handle}\u2069` }))} />
          <SelectField label={t('social.inbox.simulate.kind')} value={simKind} onChange={(event) => setSimKind(event.target.value)} options={ITEM_KINDS.map((item) => ({ value: item, label: t(`social.inbox.kind.${item}` as MessageKey) }))} />
          <Button variant="outline" icon="comment" loading={simBusy} onClick={() => void simulate()}>
            {t('social.inbox.simulate.button')}
          </Button>
          <span className="social-muted">{t('social.inbox.simulate.note')}</span>
        </div>
      )}
      <DataGrid
        label={t('social.tab.inbox')}
        columns={columns}
        rows={data.items}
        rowKey={(row) => row.id}
        total={data.items.length}
        loading={loading}
        empty={<EmptyState title={t('social.inbox.emptyTitle')} text={t('social.inbox.emptyText')} />}
        filters={
          <>
            <FilterSelect
              label={t('social.inbox.filter.status')}
              value={status}
              onChange={(event) => setStatus(event.target.value)}
              options={(['open', 'closed', 'all'] as const).map((item) => ({ value: item, label: t(`social.inbox.status.${item}` as MessageKey) }))}
            />
            <FilterSelect label={t('social.inbox.filter.kind')} value={kind} onChange={(event) => setKind(event.target.value)} options={[{ value: '', label: t('social.inbox.filter.allKinds') }, ...ITEM_KINDS.map((item) => ({ value: item, label: t(`social.inbox.kind.${item}` as MessageKey) }))]} />
            <FilterSelect label={t('social.account.network')} value={network} onChange={(event) => setNetwork(event.target.value)} options={[{ value: '', label: t('social.posts.allNetworks') }, ...NETWORKS.map((item) => ({ value: item, label: networkName(item) }))]} />
            <FilterSelect label={t('social.inbox.filter.sentiment')} value={sentiment} onChange={(event) => setSentiment(event.target.value)} options={[{ value: '', label: t('social.inbox.filter.allSentiments') }, ...SENTIMENTS.map((item) => ({ value: item, label: t(`social.sentiment.${item}` as MessageKey) }))]} />
            {props.brands.length > 1 && <FilterSelect label={t('social.brand')} value={brandId} onChange={(event) => setBrandId(event.target.value)} options={[{ value: '', label: t('social.allBrands') }, ...props.brands.map((brand) => ({ value: brand.id, label: brand.name }))]} />}
            <FilterSelect label={t('social.inbox.filter.tag')} value={tag} onChange={(event) => setTag(event.target.value)} options={[{ value: '', label: t('social.inbox.filter.allTags') }, ...data.tags.map((item) => ({ value: item, label: item }))]} />
          </>
        }
      />
    </div>
  );
}
