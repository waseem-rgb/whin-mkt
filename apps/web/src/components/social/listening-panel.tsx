'use client';

import { Button, Card, DataGrid, EmptyState, FilterSelect, KpiCard, KpiStrip, SelectField, StatusChip, TextField, useToast } from '@whinora/whin-ui';
import { useEffect, useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDateTime } from '@/i18n/dates';
import { type Grouping, formatNumber } from '@/i18n/format';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';
import { LISTEN_NETWORKS, type ListeningOverview, type MentionsAnswer, SENTIMENT_TONES, SENTIMENTS } from '@/lib/social-inbox';

/** Mentions shown at a time (the API returns the newest 100). */
const PAGE = 25;

/**
 * M12-04: basic listening — keywords per brand (at most 10), the mentions the listening source
 * found with their sentiment, spike alerts (also in the Inbox) and the weekly summary.
 */
export function ListeningPanel(props: { initial: ListeningOverview; mentions: MentionsAnswer; timeZone: string; grouping: Grouping }) {
  const { t } = useI18n();
  const toast = useToast();
  const [data, setData] = useState(props.initial);
  const [feed, setFeed] = useState(props.mentions);
  const [brandId, setBrandId] = useState(props.initial.brands[0]?.id ?? '');
  const [keyword, setKeyword] = useState('');
  const [busy, setBusy] = useState('');
  const [keywordId, setKeywordId] = useState('');
  const [sentiment, setSentiment] = useState('');
  const [network, setNetwork] = useState('');
  const [tick, setTick] = useState(0);
  const [shown, setShown] = useState(PAGE);
  const n = (value: number) => formatNumber(value, props.grouping);
  const networkName = (one: string) => (one === 'web' ? t('social.listening.network.web') : t(`social.network.${one}` as MessageKey));
  const brandKeywords = data.keywords.filter((item) => item.brand.id === brandId);

  useEffect(() => {
    setShown(PAGE);
    if (tick === 0 && !keywordId && !sentiment && !network) {
      setFeed(props.mentions);
      return;
    }
    let live = true;
    const query = new URLSearchParams({ ...(keywordId ? { keywordId } : {}), ...(sentiment ? { sentiment } : {}), ...(network ? { network } : {}) });
    void api<MentionsAnswer>(`/v1/social/listening/mentions?${query.toString()}`).then((result) => {
      if (live && result.ok) setFeed(result.data);
    });
    return () => {
      live = false;
    };
  }, [keywordId, sentiment, network, tick, props.mentions]);

  async function add() {
    setBusy('add');
    const result = await api<ListeningOverview>('/v1/social/listening/keywords', { method: 'POST', body: { brandId, keyword } });
    setBusy('');
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    setData(result.data);
    setKeyword('');
    setTick((value) => value + 1);
    toast.show({ tone: 'success', message: t('social.listening.added') });
  }

  async function remove(id: string) {
    setBusy(`remove-${id}`);
    const result = await api<ListeningOverview>(`/v1/social/listening/keywords/${id}`, { method: 'DELETE' });
    setBusy('');
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    setData(result.data);
    if (keywordId === id) setKeywordId('');
    toast.show({ tone: 'success', message: t('social.listening.removed') });
  }

  async function spike(id: string) {
    setBusy(`spike-${id}`);
    const result = await api<{ stored: number; alerts: number; overview: ListeningOverview }>(`/v1/social/listening/keywords/${id}/simulate-spike`, { method: 'POST' });
    setBusy('');
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    setData(result.data.overview);
    setTick((value) => value + 1);
    toast.show({ tone: result.data.alerts ? 'warning' : 'info', message: result.data.alerts ? t('social.listening.spikeRaised', { count: result.data.alerts }) : t('social.listening.spikeNone') });
  }

  const summary = data.summaries.find((item) => item.brand.id === brandId) ?? null;

  return (
    <div className="social-stack social-section">
      <p className="social-muted">{t('social.listening.intro', { minMentions: data.rule.minMentions, minNegative: data.rule.minNegative, factor: data.rule.factor, days: data.rule.baselineDays })}</p>
      <KpiStrip label={t('social.listening.kpi.label')}>
        {SENTIMENTS.map((item) => (
          <KpiCard key={item} label={t(`social.listening.kpi.${item}` as MessageKey)} value={n(feed.week[item] ?? 0)} icon={item === 'negative' ? 'warning' : item === 'positive' ? 'check' : 'info'} />
        ))}
        <KpiCard label={t('social.listening.kpi.alerts')} value={n(data.alerts.length)} icon="bell" />
      </KpiStrip>
      <div className="social-listening-grid">
        <Card title={t('social.listening.keywords')} titleAs="h2">
          <div className="social-stack">
            {data.brands.length > 1 && <SelectField label={t('social.brand')} value={brandId} onChange={(event) => setBrandId(event.target.value)} options={data.brands.map((brand) => ({ value: brand.id, label: brand.name }))} />}
            <p className="social-muted">{t('social.listening.count', { count: brandKeywords.length, max: data.maxKeywords })}</p>
            {brandKeywords.length === 0 ? (
              <EmptyState title={t('social.listening.noKeywords')} text={t(data.canEdit ? 'social.listening.noKeywordsText' : 'social.listening.noKeywordsReadOnly')} />
            ) : (
              <ul className="social-keywords">
                {brandKeywords.map((item) => (
                  <li key={item.id}>
                    <div className="social-stack">
                      <strong>
                        <bdi>{item.keyword}</bdi>
                      </strong>
                      <span className="social-muted">{t('social.listening.keywordFigures', { day: n(item.day), week: n(item.week), negative: n(item.negative) })}</span>
                    </div>
                    <div className="social-inline">
                      {data.canSimulate && (
                        <Button variant="tertiary" size="sm" loading={busy === `spike-${item.id}`} onClick={() => void spike(item.id)}>
                          {t('social.listening.simulateSpike')}
                        </Button>
                      )}
                      {data.canEdit && (
                        <Button variant="tertiary" size="sm" icon="delete" loading={busy === `remove-${item.id}`} onClick={() => void remove(item.id)}>
                          {t('social.listening.remove')}
                        </Button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {data.canEdit && brandId && (
              <div className="social-toolbar">
                <TextField label={t('social.listening.newKeyword')} help={t('social.listening.newKeywordHint')} value={keyword} maxLength={60} onChange={(event) => setKeyword(event.target.value)} />
                <Button variant="primary" icon="add" loading={busy === 'add'} disabled={keyword.trim().length < 2 || brandKeywords.length >= data.maxKeywords} onClick={() => void add()}>
                  {t('social.listening.add')}
                </Button>
              </div>
            )}
            {data.canSimulate && <p className="social-muted">{t('social.listening.mockNote')}</p>}
          </div>
        </Card>
        <div className="social-stack">
          <Card title={t('social.listening.alerts')} titleAs="h2">
            {data.alerts.length === 0 ? (
              <p className="social-muted">{t('social.listening.noAlerts')}</p>
            ) : (
              <ul className="social-keywords">
                {data.alerts.slice(0, 6).map((alert) => (
                  <li key={alert.id}>
                    <div className="social-stack">
                      <span className="social-inline">
                        <StatusChip tone={alert.kind === 'negative' ? 'error' : 'warning'} icon="warning">
                          {t(`social.listening.alertKind.${alert.kind}` as MessageKey)}
                        </StatusChip>
                        <strong>
                          <bdi>{alert.keyword}</bdi>
                        </strong>
                      </span>
                      <span className="social-muted">{t('social.listening.alertText', { count: n(alert.count), usual: alert.baseline, brand: alert.brand.name, when: formatDateTime(t, alert.createdAt, props.timeZone) })}</span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card title={t('social.listening.summary')} titleAs="h2">
            {!summary ? (
              <p className="social-muted">{t('social.listening.noSummary')}</p>
            ) : (
              <div className="social-stack">
                <span className="social-muted">{t('social.listening.summaryWeek', { from: summary.weekStart, to: summary.weekEnd, brand: summary.brand.name })}</span>
                <p>
                  {summary.figures.changePercent === null
                    ? t('social.listening.summaryTextFirst', { total: n(summary.figures.total), positive: n(summary.figures.sentiment.positive), negative: n(summary.figures.sentiment.negative) })
                    : t('social.listening.summaryText', {
                        total: n(summary.figures.total),
                        positive: n(summary.figures.sentiment.positive),
                        negative: n(summary.figures.sentiment.negative),
                        change: `${summary.figures.changePercent > 0 ? '+' : ''}${summary.figures.changePercent}%`,
                      })}
                </p>
                {summary.figures.keywords.length > 0 && (
                  <p className="social-muted">
                    {t('social.listening.summaryTop')} {summary.figures.keywords.slice(0, 3).map((item) => `${item.keyword} (${n(item.mentions)})`).join(' · ')}
                  </p>
                )}
                <p className="social-muted">{t('social.listening.summaryWhen')}</p>
              </div>
            )}
          </Card>
        </div>
      </div>
      <DataGrid
        label={t('social.listening.feed')}
        rows={feed.items.slice(0, shown)}
        rowKey={(row) => row.id}
        total={feed.items.length}
        pageSize={PAGE}
        onShowMore={() => setShown((value) => value + PAGE)}
        empty={<EmptyState title={t('social.listening.emptyFeed')} text={t('social.listening.emptyFeedText')} />}
        filters={
          <>
            <FilterSelect label={t('social.listening.keyword')} value={keywordId} onChange={(event) => setKeywordId(event.target.value)} options={[{ value: '', label: t('social.listening.allKeywords') }, ...data.keywords.map((item) => ({ value: item.id, label: `${item.keyword} · ${item.brand.name}` }))]} />
            <FilterSelect label={t('social.inbox.filter.sentiment')} value={sentiment} onChange={(event) => setSentiment(event.target.value)} options={[{ value: '', label: t('social.inbox.filter.allSentiments') }, ...SENTIMENTS.map((item) => ({ value: item, label: t(`social.sentiment.${item}` as MessageKey) }))]} />
            <FilterSelect label={t('social.account.network')} value={network} onChange={(event) => setNetwork(event.target.value)} options={[{ value: '', label: t('social.posts.allNetworks') }, ...LISTEN_NETWORKS.map((item) => ({ value: item, label: networkName(item) }))]} />
          </>
        }
        columns={[
          {
            id: 'text',
            header: t('social.listening.mention'),
            value: (row) => row.text,
            render: (row) => (
              <span className="conv-person">
                <bdi className="conv-preview">{row.text}</bdi>
                <span className="conv-muted">
                  {row.author.name} · <bdi dir="ltr">{row.author.handle}</bdi>
                  {row.url ? (
                    <>
                      {' · '}
                      <a href={row.url} target="_blank" rel="noreferrer noopener">
                        {t('social.listening.open')}
                      </a>
                    </>
                  ) : null}
                </span>
              </span>
            ),
            mobile: 'title',
          },
          { id: 'keyword', header: t('social.listening.keyword'), value: (row) => row.keyword.text, render: (row) => <bdi>{row.keyword.text}</bdi>, mobile: 'subtitle' },
          { id: 'network', header: t('social.account.network'), value: (row) => networkName(row.network), desktopOnly: true },
          {
            id: 'sentiment',
            header: t('social.inbox.col.sentiment'),
            value: (row) => row.sentiment,
            render: (row) => (
              <span className="social-inline">
                <StatusChip tone={SENTIMENT_TONES[row.sentiment]}>{t(`social.sentiment.${row.sentiment}` as MessageKey)}</StatusChip>
                {row.instructionLike && <StatusChip tone="warning">{t('social.inbox.flagged')}</StatusChip>}
              </span>
            ),
            mobile: true,
          },
          { id: 'when', header: t('social.inbox.col.when'), value: (row) => row.publishedAt, render: (row) => formatDateTime(t, row.publishedAt, props.timeZone), align: 'end', sortable: true },
        ]}
      />
    </div>
  );
}
