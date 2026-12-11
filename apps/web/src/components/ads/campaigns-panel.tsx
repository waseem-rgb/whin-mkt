'use client';

import { Button, DataGrid, EmptyState, FactList, SelectField, SideSheet, StatusChip, useToast } from '@whinora/whin-ui';
import { useEffect, useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDate, formatDateTime } from '@/i18n/dates';
import { type Grouping, formatMoney, formatNumber } from '@/i18n/format';
import { useI18n } from '@/i18n/i18n-provider';
import { type AdCampaign, type CampaignDetail, type CampaignsAnswer, codePart } from '@/lib/ads';
import { api } from '@/lib/api-client';

/**
 * M13-01: the ad campaigns of the visible accounts (last 30 days): spend, results and cost per
 * result, the WHIN campaign each is mapped to (its spend then counts there), and per-campaign sync
 * errors. Money only with budget:view; mapping needs campaigns:edit.
 */
export function CampaignsPanel(props: { initial: CampaignsAnswer; brands: { id: string; name: string }[]; timeZone: string; grouping: Grouping }) {
  const { t } = useI18n();
  const [answer, setAnswer] = useState(props.initial);
  const [brandId, setBrandId] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const money = (amount: string | null, currency: string) => (amount === null ? '' : formatMoney(amount, currency, props.grouping));
  const n = (value: number) => formatNumber(value, props.grouping);
  const day = (value: string) => formatDate(t, value, 'UTC');

  async function reload() {
    const result = await api<CampaignsAnswer>('/v1/ads/campaigns');
    if (result.ok) setAnswer(result.data);
  }

  const shown = brandId ? answer.items.filter((item) => item.brand.id === brandId) : answer.items;
  const status = (row: AdCampaign) => (row.error ? 'error' : row.platformStatus);
  const statusText = (row: AdCampaign) => (row.error ? t('ads.campaign.syncError') : t(`ads.campaign.platformStatus.${row.platformStatus}` as MessageKey));
  return (
    <div className="ads-stack ads-section">
      <div className="ads-toolbar">
        <SelectField
          label={t('ads.brand')}
          value={brandId}
          options={[{ value: '', label: t('ads.allBrands') }, ...props.brands.map((brand) => ({ value: brand.id, label: brand.name }))]}
          onChange={(event) => setBrandId(event.target.value)}
        />
      </div>
      <p className="ads-muted">
        {t('ads.campaigns.range', { from: day(answer.from), to: day(answer.to) })} {answer.canSeeSpend ? t('ads.campaigns.note') : t('ads.campaigns.noMoney')}
      </p>
      {shown.length === 0 ? (
        <EmptyState title={t('ads.campaigns.emptyTitle')} text={t('ads.campaigns.emptyText')} />
      ) : (
        <DataGrid
          label={t('ads.tab.campaigns')}
          rows={shown}
          rowKey={(row) => row.id}
          onRowOpen={(row) => setOpenId(row.id)}
          columns={[
            { id: 'name', header: t('ads.campaign.name'), value: (row) => row.name, render: (row) => <bdi>{row.name}</bdi>, mobile: 'title', sortable: true },
            { id: 'account', header: t('ads.campaign.account'), value: (row) => `${t(row.channel === 'youtube' ? 'ads.platform.youtube' : (`ads.platform.${row.account.platform}` as MessageKey))} · ${row.account.name}`, mobile: 'subtitle', sortable: true },
            { id: 'mapped', header: t('ads.campaign.mappedTo'), value: (row) => row.campaign?.name ?? t('ads.campaign.notMapped'), render: (row) => (row.campaign ? <bdi>{row.campaign.name}</bdi> : <span className="ads-muted">{t('ads.campaign.notMapped')}</span>), sortable: true },
            ...(answer.canSeeSpend
              ? [
                  { id: 'spend', header: t('ads.campaign.spend'), value: (row: AdCampaign) => Number(row.spend ?? 0), render: (row: AdCampaign) => <span className="ads-number">{money(row.spend, row.currency)}</span>, sortable: true, align: 'end' as const },
                  { id: 'cpr', header: t('ads.campaign.costPerResult'), value: (row: AdCampaign) => Number(row.costPerResult ?? 0), render: (row: AdCampaign) => <span className="ads-number">{money(row.costPerResult, row.currency)}</span>, desktopOnly: true, align: 'end' as const },
                ]
              : []),
            { id: 'results', header: t('ads.campaign.results'), value: (row) => row.results, render: (row) => <span className="ads-number">{`${n(row.results)} ${t(`ads.campaign.result.${row.resultType}` as MessageKey)}`}</span>, sortable: true, desktopOnly: true },
            {
              id: 'status',
              header: t('ads.campaign.status'),
              value: statusText,
              render: (row) => <StatusChip tone={status(row) === 'error' ? 'error' : status(row) === 'active' ? 'success' : 'neutral'}>{statusText(row)}</StatusChip>,
              mobile: true,
            },
          ]}
        />
      )}
      {openId && <CampaignSheet id={openId} timeZone={props.timeZone} grouping={props.grouping} onClose={() => setOpenId(null)} onChanged={() => void reload()} />}
    </div>
  );
}

function CampaignSheet(props: { id: string; timeZone: string; grouping: Grouping; onClose: () => void; onChanged: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [item, setItem] = useState<CampaignDetail | null>(null);
  const [failed, setFailed] = useState(false);
  const [target, setTarget] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const money = (amount: string | null, currency: string) => (amount === null ? '' : formatMoney(amount, currency, props.grouping));
  const n = (value: number) => formatNumber(value, props.grouping);

  useEffect(() => {
    void api<CampaignDetail>(`/v1/ads/campaigns/${props.id}`).then((result) => {
      if (!result.ok) return setFailed(true);
      setItem(result.data);
      setTarget(result.data.campaign?.id ?? '');
    });
  }, [props.id]);

  const dirty = item !== null && target !== (item.campaign?.id ?? '');

  async function save() {
    if (!item) return;
    setBusy(true);
    setProblem(null);
    const result = await api<AdCampaign>(`/v1/ads/campaigns/${item.id}/mapping`, { method: 'PUT', body: { campaignId: target || null } });
    setBusy(false);
    if (!result.ok) return setProblem(result.problem.fields[0]?.message ?? result.problem.message);
    toast.show({ tone: 'success', message: t('ads.campaign.mapped') });
    props.onChanged();
    props.onClose();
  }

  return (
    <SideSheet
      open
      onClose={props.onClose}
      title={item ? item.name : t('ads.loading')}
      dirty={dirty}
      footer={(requestClose) =>
        item?.canMap ? (
          <>
            <Button onClick={requestClose}>{t('ads.close')}</Button>
            <Button variant="primary" loading={busy} disabled={!dirty} onClick={() => void save()}>
              {t('ads.save')}
            </Button>
          </>
        ) : (
          <Button onClick={requestClose}>{t('ads.close')}</Button>
        )
      }
    >
      {failed && <p role="alert">{t('ads.loadFailed')}</p>}
      {item && (
        <div className="ads-stack">
          {item.error && (
            <p className="ads-banner" role="status">
              {t('ads.campaign.errorText', { error: t(`ads.error.${codePart(item.error)}` as MessageKey) })}
            </p>
          )}
          <FactList
            facts={[
              { id: 'account', label: t('ads.campaign.account'), value: `${t(item.channel === 'youtube' ? 'ads.platform.youtube' : (`ads.platform.${item.account.platform}` as MessageKey))} · ${item.account.name}` },
              { id: 'brand', label: t('ads.brand'), value: item.brand.name },
              { id: 'objective', label: t('ads.campaign.objective'), value: item.objective },
              { id: 'status', label: t('ads.campaign.status'), value: t(`ads.campaign.platformStatus.${item.platformStatus}` as MessageKey) },
              ...(item.spend !== null ? [{ id: 'spend', label: t('ads.campaign.spend'), value: <span className="ads-number">{money(item.spend, item.currency)}</span> }] : []),
              { id: 'results', label: t('ads.campaign.results'), value: `${n(item.results)} ${t(`ads.campaign.result.${item.resultType}` as MessageKey)}` },
              { id: 'clicks', label: t('ads.campaign.clicks'), value: n(item.clicks) },
              { id: 'impressions', label: t('ads.campaign.impressions'), value: n(item.impressions) },
              { id: 'synced', label: t('ads.campaign.lastSynced'), value: item.lastSyncedAt ? formatDateTime(t, item.lastSyncedAt, props.timeZone) : '' },
            ]}
          />
          {item.canMap ? (
            <SelectField
              label={t('ads.campaign.mappedTo')}
              help={t('ads.campaign.mapHelp')}
              value={target}
              options={[{ value: '', label: t('ads.campaign.notMapped') }, ...item.options.map((option) => ({ value: option.id, label: option.name }))]}
              onChange={(event) => setTarget(event.target.value)}
            />
          ) : (
            <p className="ads-muted">{t('ads.campaign.mappedTo')}: {item.campaign?.name ?? t('ads.campaign.notMapped')}</p>
          )}
          <h3>{t('ads.campaign.days')}</h3>
          {item.days.length === 0 ? (
            <p className="ads-muted">{t('ads.campaign.noDays')}</p>
          ) : (
            <ul className="ads-list">
              {item.days
                .slice()
                .reverse()
                .map((one) => (
                  <li key={one.day} className="ads-inline">
                    <span>{formatDate(t, one.day, 'UTC')}</span>
                    {one.spend !== null && <span className="ads-number">{money(one.spend, item.currency)}</span>}
                    <span className="ads-muted">{t('ads.campaign.dayLine', { clicks: n(one.clicks), results: n(one.results) })}</span>
                  </li>
                ))}
            </ul>
          )}
          {problem && (
            <p role="alert" className="field-error">
              {problem}
            </p>
          )}
        </div>
      )}
    </SideSheet>
  );
}
