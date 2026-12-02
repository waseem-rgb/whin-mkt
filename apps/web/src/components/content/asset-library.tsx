'use client';

import { Button, Card, Chip, EmptyState, ErrorState, FilterSelect, Modal, NoResults, PageHeader, SearchField, SelectField, StatusChip, TextField, useToast } from '@whinora/whin-ui';
import { AssetGrid, AssetTile, FolderTree } from '@whinora/whin-ui/mkt';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useI18n } from '@/i18n/i18n-provider';
import { api, fieldErrors } from '@/lib/api-client';
import { ASSET_KINDS, type AssetList, type AssetQuery, assetQueryString, descendantsOf, type Folder, fileSize, fileUrl, folderTree, kindKey } from '@/lib/content';
import { AssetUpload } from './asset-upload';
import { ContentNav } from './content-nav';

type FolderDialog = { mode: 'new' | 'rename' | 'move'; folder: Folder | null } | null;

/**
 * M05-02: the asset library — folders on the side, search by name or tag, filters by type, brand
 * and tag, a grid of tiles (picture, name, size, "Used in" count) and Upload.
 */
export function AssetLibrary(props: { list: AssetList | null; folders: Folder[]; canManageFolders: boolean; canCreateFolders?: boolean; brands: { id: string; name: string }[]; brandScoped: boolean; query: AssetQuery }) {
  const { t } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const { query } = props;
  const [search, setSearch] = useState(query.q ?? '');
  const [uploading, setUploading] = useState(false);
  const [dialog, setDialog] = useState<FolderDialog>(null);
  const [folderName, setFolderName] = useState('');
  const [parentId, setParentId] = useState('');
  const [folderErrors, setFolderErrors] = useState<Record<string, string>>({});
  const [confirmDelete, setConfirmDelete] = useState<Folder | null>(null);
  const go = (next: AssetQuery) => router.push(`/content${assetQueryString(next)}`);
  const set = (change: AssetQuery) => go({ ...query, ...change });
  const selectedFolder = props.folders.find((folder) => folder.id === query.folder) ?? null;
  const filtered = Boolean(query.q || query.tag || query.type || query.brand || query.status);

  useEffect(() => {
    if (search === (query.q ?? '')) return;
    const timer = window.setTimeout(() => set({ q: search.trim() || undefined }), 350);
    return () => window.clearTimeout(timer);
    // Only the typed text starts a new search.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  function openDialog(mode: 'new' | 'rename' | 'move', folder: Folder | null) {
    setDialog({ mode, folder });
    setFolderName(mode === 'rename' && folder ? folder.name : '');
    setParentId(mode === 'move' && folder ? (folder.parentId ?? '') : mode === 'new' && selectedFolder ? selectedFolder.id : '');
    setFolderErrors({});
  }

  async function saveFolder() {
    if (!dialog) return;
    const body = dialog.mode === 'new' ? { name: folderName, parentId: parentId || null } : dialog.mode === 'rename' ? { name: folderName } : { parentId: parentId || null };
    const result = dialog.mode === 'new' ? await api<Folder>('/v1/asset-folders', { method: 'POST', body }) : await api<Folder>(`/v1/asset-folders/${dialog.folder!.id}`, { method: 'PATCH', body });
    if (!result.ok) {
      const fields = fieldErrors(result.problem);
      setFolderErrors(Object.keys(fields).length ? fields : { name: result.problem.message });
      return;
    }
    setDialog(null);
    toast.show({ tone: 'success', message: t(dialog.mode === 'new' ? 'content.folder.created' : 'content.folder.saved') });
    router.refresh();
  }

  async function deleteFolder(folder: Folder) {
    const result = await api(`/v1/asset-folders/${folder.id}`, { method: 'DELETE' });
    setConfirmDelete(null);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    toast.show({ tone: 'success', message: t('content.folder.deleted') });
    go({ ...query, folder: undefined });
    router.refresh();
  }

  const tree = folderTree(props.folders);
  const blocked = dialog?.mode === 'move' && dialog.folder ? descendantsOf(props.folders, dialog.folder.id) : new Set<string>();
  const items = props.list?.items ?? [];
  const canEdit = props.list?.canEdit ?? false;

  return (
    <>
      <PageHeader
        linkAs={Link}
        title={t('content.title')}
        count={props.list ? items.length : undefined}
        subtitle={t('content.subtitle')}
        actions={
          canEdit && (
            <Button variant="primary" icon="upload" onClick={() => setUploading(true)}>
              {t('content.upload.button')}
            </Button>
          )
        }
      />
      <ContentNav />
      <div className="content-layout">
        <Card title={t('content.folders')} icon="folder" className="content-folders">
          <FolderTree
            label={t('content.folders')}
            allLabel={t('content.folder.all')}
            noneLabel={t('content.folder.none')}
            folders={tree.map(({ folder, depth }) => ({ id: folder.id, name: folder.name, depth, count: folder.assetCount }))}
            selected={query.folder ?? ''}
            onSelect={(id) => set({ folder: id || undefined })}
            countLabel={(count) => t('content.folder.count', { n: count })}
          />
          {(props.canManageFolders || props.canCreateFolders) && (
            <div className="content-folder-actions">
              <Button size="sm" icon="add" onClick={() => openDialog('new', null)}>
                {t('content.folder.new')}
              </Button>
              {props.canManageFolders && selectedFolder && (
                <>
                  <Button size="sm" variant="tertiary" icon="edit" onClick={() => openDialog('rename', selectedFolder)}>
                    {t('content.folder.rename')}
                  </Button>
                  <Button size="sm" variant="tertiary" icon="forward" onClick={() => openDialog('move', selectedFolder)}>
                    {t('content.folder.move')}
                  </Button>
                  <Button size="sm" variant="tertiary" icon="delete" onClick={() => setConfirmDelete(selectedFolder)}>
                    {t('content.folder.delete')}
                  </Button>
                </>
              )}
            </div>
          )}
        </Card>
        <Card className="content-assets">
          <div className="content-filters">
            <SearchField label={t('content.search')} placeholder={t('content.searchPlaceholder')} value={search} onChange={(event) => setSearch(event.target.value)} />
            <FilterSelect label={t('content.filter.type')} value={query.type ?? ''} options={[{ value: '', label: t('content.filter.anyType') }, ...ASSET_KINDS.map((kind) => ({ value: kind, label: t(kindKey(kind)) }))]} onChange={(event) => set({ type: event.target.value || undefined })} />
            <FilterSelect
              label={t('content.filter.brand')}
              value={query.brand ?? ''}
              options={[{ value: '', label: t('content.filter.anyBrand') }, ...(props.brandScoped ? [] : [{ value: 'company', label: t('content.allBrands') }]), ...props.brands.map((brand) => ({ value: brand.id, label: brand.name }))]}
              onChange={(event) => set({ brand: event.target.value || undefined })}
            />
            <FilterSelect label={t('content.filter.tag')} value={query.tag ?? ''} options={[{ value: '', label: t('content.filter.anyTag') }, ...(props.list?.tags ?? []).map((tag) => ({ value: tag, label: tag }))]} onChange={(event) => set({ tag: event.target.value || undefined })} />
            <FilterSelect
              label={t('content.filter.status')}
              value={query.status ?? ''}
              options={[
                { value: '', label: t('content.status.active') },
                { value: 'archived', label: t('content.status.archived') },
                { value: 'all', label: t('content.filter.anyStatus') },
              ]}
              onChange={(event) => set({ status: event.target.value || undefined })}
            />
          </div>
          {props.list === null ? (
            <ErrorState title={t('content.loadFailed')} />
          ) : items.length === 0 ? (
            filtered ? (
              <NoResults title={t('content.noResults')} clearLabel={t('content.filter.clear')} onClear={() => { setSearch(''); go({ folder: query.folder }); }} />
            ) : (
              <EmptyState icon="folder" title={t('content.emptyTitle')} text={t(canEdit ? 'content.emptyText' : 'content.emptyTextReadOnly')} />
            )
          ) : (
            <AssetGrid label={t('content.title')}>
              {items.map((asset) => (
                <AssetTile
                  key={asset.id}
                  linkAs={Link}
                  href={`/content/assets/${asset.id}`}
                  name={asset.name}
                  thumbUrl={asset.thumbUrl ? fileUrl(asset.thumbUrl) : null}
                  icon={asset.kind === 'document' ? 'document' : 'attach'}
                  alt={asset.altText.en ?? ''}
                  meta={
                    <>
                      {t(kindKey(asset.kind))} · {asset.width && asset.height ? <bdi dir="ltr">{`${asset.width} × ${asset.height}`}</bdi> : null}
                      {asset.width && asset.height ? ' · ' : null}
                      <bdi dir="ltr">{fileSize(asset.size)}</bdi>
                    </>
                  }
                  chips={
                    <>
                      {asset.status === 'archived' && <StatusChip tone="neutral">{t('content.status.archived')}</StatusChip>}
                      {asset.usageCount > 0 && <Chip>{t('content.usedCount', { n: asset.usageCount })}</Chip>}
                      {asset.brandName ? <Chip>{asset.brandName}</Chip> : <Chip>{t('content.allBrands')}</Chip>}
                      {asset.sample && <Chip>{t('content.sample')}</Chip>}
                    </>
                  }
                />
              ))}
            </AssetGrid>
          )}
        </Card>
      </div>
      {uploading && (
        <AssetUpload
          open
          onClose={() => setUploading(false)}
          onUploaded={(asset) => {
            setUploading(false);
            toast.show({ tone: 'success', message: t('content.upload.done', { name: asset.name }) });
            router.push(`/content/assets/${asset.id}`);
          }}
          brands={props.brands}
          folders={props.folders}
          folderId={query.folder ?? ''}
          brandRequired={props.brandScoped}
        />
      )}
      <Modal
        open={dialog !== null}
        onClose={() => setDialog(null)}
        title={t(dialog?.mode === 'rename' ? 'content.folder.rename' : dialog?.mode === 'move' ? 'content.folder.move' : 'content.folder.new')}
        footer={
          <>
            <Button onClick={() => setDialog(null)}>{t('content.cancel')}</Button>
            <Button variant="primary" onClick={() => void saveFolder()}>
              {t('content.save')}
            </Button>
          </>
        }
      >
        <div className="content-form">
          {dialog?.mode !== 'move' && <TextField label={t('content.folder.name')} value={folderName} maxLength={80} required error={folderErrors.name} onChange={(event) => setFolderName(event.target.value)} />}
          {dialog?.mode !== 'rename' && (
            <SelectField
              label={t('content.folder.parent')}
              value={parentId}
              error={folderErrors.parentId}
              options={[{ value: '', label: t('content.folder.top') }, ...tree.filter(({ folder }) => !blocked.has(folder.id)).map(({ folder, depth }) => ({ value: folder.id, label: `${'— '.repeat(depth)}${folder.name}` }))]}
              onChange={(event) => setParentId(event.target.value)}
            />
          )}
          {dialog?.mode === 'move' && folderErrors.name && (
            <p className="field-error" role="alert">
              {folderErrors.name}
            </p>
          )}
        </div>
      </Modal>
      <Modal
        open={confirmDelete !== null}
        onClose={() => setConfirmDelete(null)}
        title={t('content.folder.deleteTitle')}
        footer={
          <>
            <Button onClick={() => setConfirmDelete(null)}>{t('content.cancel')}</Button>
            <Button variant="danger" onClick={() => confirmDelete && void deleteFolder(confirmDelete)}>
              {t('content.folder.delete')}
            </Button>
          </>
        }
      >
        <p>{t('content.folder.deleteText', { name: confirmDelete?.name ?? '' })}</p>
      </Modal>
    </>
  );
}
