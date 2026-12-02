'use client';

import { Button, Card, EmptyState, ErrorState, Modal, SearchField, Skeleton, useToast } from '@whinora/whin-ui';
import { AssetGrid, AssetTile } from '@whinora/whin-ui/mkt';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';
import { type Asset, fileSize, fileUrl, kindKey } from '@/lib/content';

/**
 * M05-02: a campaign's Assets tab (M04-01): the assets attached to it (each then shows the campaign
 * under "Used in"), Add from the asset library (the campaign's brand or all brands), Remove.
 */
export function CampaignAssets(props: { campaignId: string }) {
  const { t } = useI18n();
  const toast = useToast();
  const [data, setData] = useState<{ items: Asset[]; canEdit: boolean; brandId: string | null } | null | 'error'>(null);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const result = await api<{ items: Asset[]; canEdit: boolean; brandId: string | null }>(`/v1/campaigns/${props.campaignId}/assets`);
    setData(result.ok ? result.data : 'error');
  }, [props.campaignId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function change(method: 'POST' | 'DELETE', asset: Asset) {
    setBusy(true);
    const result = method === 'POST' ? await api(`/v1/campaigns/${props.campaignId}/assets`, { method, body: { assetId: asset.id } }) : await api(`/v1/campaigns/${props.campaignId}/assets/${asset.id}`, { method });
    setBusy(false);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    toast.show({ tone: 'success', message: t(method === 'POST' ? 'content.campaign.added' : 'content.campaign.removed', { name: asset.name }) });
    setAdding(false);
    void load();
  }

  if (data === null) return <Skeleton lines={3} />;
  if (data === 'error') return <ErrorState title={t('content.loadFailed')} />;
  return (
    <Card
      title={t('content.campaign.title')}
      actions={
        data.canEdit && (
          <Button size="sm" icon="add" onClick={() => setAdding(true)}>
            {t('content.campaign.add')}
          </Button>
        )
      }
    >
      {data.items.length === 0 ? (
        <EmptyState icon="folder" title={t('content.campaign.emptyTitle')} text={t(data.canEdit ? 'content.campaign.emptyText' : 'content.campaign.emptyTextReadOnly')} />
      ) : (
        <AssetGrid label={t('content.campaign.title')}>
          {data.items.map((asset) => (
            <AssetTile
              key={asset.id}
              linkAs={Link}
              href={`/content/assets/${asset.id}`}
              name={asset.name}
              thumbUrl={asset.thumbUrl ? fileUrl(asset.thumbUrl) : null}
              alt={asset.altText.en ?? ''}
              meta={`${t(kindKey(asset.kind))} · ${fileSize(asset.size)}`}
              chips={
                data.canEdit && (
                  <Button size="sm" variant="tertiary" icon="close" disabled={busy} onClick={() => void change('DELETE', asset)}>
                    {t('content.campaign.remove')}
                  </Button>
                )
              }
            />
          ))}
        </AssetGrid>
      )}
      {adding && <AssetPicker brandId={data.brandId} attached={data.items.map((item) => item.id)} onClose={() => setAdding(false)} onPick={(asset) => void change('POST', asset)} />}
    </Card>
  );
}

function AssetPicker(props: { brandId: string | null; attached: string[]; onClose: () => void; onPick: (asset: Asset) => void }) {
  const { t } = useI18n();
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<Asset[] | null>(null);
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void api<{ items: Asset[] }>(`/v1/assets${query.trim() ? `?q=${encodeURIComponent(query.trim())}` : ''}`).then((result) =>
        setItems(result.ok ? result.data.items.filter((asset) => !props.attached.includes(asset.id) && (props.brandId === null || asset.brandId === null || asset.brandId === props.brandId)) : []),
      );
    }, 250);
    return () => window.clearTimeout(timer);
  }, [query, props.attached, props.brandId]);
  return (
    <Modal open onClose={props.onClose} title={t('content.campaign.pickTitle')} description={t('content.campaign.pickHelp')}>
      <SearchField label={t('content.search')} placeholder={t('content.searchPlaceholder')} value={query} onChange={(event) => setQuery(event.target.value)} />
      {items === null ? (
        <p className="content-muted">{t('content.loading')}</p>
      ) : items.length === 0 ? (
        <EmptyState icon="folder" title={t('content.noResults')} />
      ) : (
        <AssetGrid label={t('content.title')}>
          {items.map((asset) => (
            <AssetTile key={asset.id} name={asset.name} thumbUrl={asset.thumbUrl ? fileUrl(asset.thumbUrl) : null} meta={asset.brandName ?? t('content.allBrands')} onSelect={() => props.onPick(asset)} />
          ))}
        </AssetGrid>
      )}
    </Modal>
  );
}
