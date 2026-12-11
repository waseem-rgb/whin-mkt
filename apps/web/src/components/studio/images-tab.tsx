'use client';

import { Button, Card, DataGrid, EmptyState, SelectField, SideSheet, TextAreaField, TextField, useToast } from '@whinora/whin-ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { api, fieldErrors, type ApiProblem } from '@/lib/api-client';
import { aspectKey, LANGUAGE_NATIVE, logoPositionKey, type Media, type MediaSetup, positionKey, styleKey, type StudioOverview } from '@/lib/studio';
import { AiMediaLabel, MediaCheckChip } from './media-bits';

/**
 * M23-03: the studio's images and "Generate image" (prompt, brand, style, shape, text on the
 * image, logo). The provider state says whether images can be made here (practice, off, needs a
 * key, outside the data region).
 */
export function ImagesTab(props: { overview: StudioOverview; setup: MediaSetup; items: Media[]; timeZone: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const { overview, setup } = props;
  const [open, setOpen] = useState(false);
  const [brandId, setBrandId] = useState(overview.brands[0]?.id ?? '');
  const [language, setLanguage] = useState(overview.brands[0]?.defaultLanguage ?? 'en');
  const [prompt, setPrompt] = useState('');
  const [style, setStyle] = useState('photo');
  const [aspect, setAspect] = useState('square');
  const [overlay, setOverlay] = useState('');
  const [position, setPosition] = useState('bottom');
  const [logo, setLogo] = useState('bottom_start');
  const [busy, setBusy] = useState(false);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [library, setLibrary] = useState<{ id: string; name: string }[] | null>(null);
  const [assetId, setAssetId] = useState('');
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const errors = fieldErrors(problem);
  const usable = setup.image.provider !== 'off' && setup.image.ready && setup.image.allowed;
  const state = setup.image.provider === 'off' ? t('studio.images.off') : !setup.image.ready ? t('studio.images.notReady') : !setup.image.allowed ? t('studio.images.regionBlocked') : setup.image.practice ? t('studio.images.practice') : t('studio.images.provider', { provider: setup.image.provider });

  async function generate() {
    setBusy(true);
    setProblem(null);
    const result = await api<Media>('/v1/studio/media/images', { method: 'POST', body: { brandId, language, prompt, style, aspect, logo, ...(overlay.trim() ? { overlay: { text: overlay, position } } : {}) } });
    setBusy(false);
    if (!result.ok) {
      setProblem(result.problem);
      if (!result.problem.fields.length) toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    toast.show({ tone: 'success', message: t('studio.images.made') });
    router.push(`/content/studio/media/${result.data.id}`);
  }

  async function openLibrary() {
    setLibraryOpen(true);
    const result = await api<{ items: { id: string; name: string; contentType: string }[] }>('/v1/assets?type=image');
    const items = result.ok ? result.data.items.filter((item) => ['image/png', 'image/jpeg', 'image/webp'].includes(item.contentType)) : [];
    setLibrary(items);
    setAssetId(items[0]?.id ?? '');
  }

  async function fromLibrary() {
    setBusy(true);
    const result = await api<Media>('/v1/studio/media/from-asset', { method: 'POST', body: { assetId } });
    setBusy(false);
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message });
    router.push(`/content/studio/media/${result.data.id}`);
  }

  return (
    <div className="studio-stack">
      <Card
        title={t('studio.images.title')}
        titleAs="h2"
        actions={
          <>
            {setup.can.edit && (
              <Button icon="folder" onClick={() => void openLibrary()}>
                {t('studio.images.fromLibrary')}
              </Button>
            )}
            {setup.can.make && (
              <Button variant="primary" icon="ai" disabled={!usable} onClick={() => setOpen(true)}>
                {t('studio.images.generate')}
              </Button>
            )}
          </>
        }
      >
        <p className="studio-muted">{t('studio.images.intro')}</p>
        <p className="studio-note" role="note">
          {state}
        </p>
        {props.items.length === 0 ? (
          <EmptyState title={t('studio.images.empty')} text={t('studio.images.emptyText')} />
        ) : (
          <DataGrid
            label={t('studio.images.title')}
            rows={props.items}
            rowKey={(row) => row.id}
            columns={[
              {
                id: 'preview',
                header: t('studio.col.preview'),
                value: (row) => row.name,
                // eslint-disable-next-line @next/next/no-img-element
                render: (row) => (row.previewUrl ? <img className="studio-thumb" src={`/api${row.previewUrl}`} alt={t('studio.media.alt', { name: row.name })} /> : null),
                desktopOnly: true,
              },
              { id: 'name', header: t('studio.col.name'), value: (row) => row.name, render: (row) => <Link href={`/content/studio/media/${row.id}`}><bdi>{row.name}</bdi></Link>, mobile: 'title' },
              { id: 'ai', header: t('studio.media.aiLabel'), value: (row) => (row.ai ? 1 : 0), render: (row) => <AiMediaLabel ai={row.ai} />, mobile: 'subtitle' },
              { id: 'check', header: t('studio.col.check'), value: (row) => (row.checks as { status?: string }).status ?? '', render: (row) => <MediaCheckChip checks={row.checks} />, mobile: true },
              { id: 'size', header: t('studio.images.aspect'), value: (row) => `${row.width ?? ''}×${row.height ?? ''}`, render: (row) => <bdi>{t('studio.media.size', { width: row.width ?? 0, height: row.height ?? 0 })}</bdi>, desktopOnly: true },
              { id: 'made', header: t('studio.col.made'), value: (row) => row.createdAt, render: (row) => formatDateTime(t, row.createdAt, props.timeZone), desktopOnly: true },
            ]}
          />
        )}
      </Card>
      <SideSheet
        open={open}
        onClose={() => setOpen(false)}
        title={t('studio.images.generateTitle')}
        description={t('studio.images.generateText')}
        icon="ai"
        size="lg"
        footer={
          <>
            <Button onClick={() => setOpen(false)}>{t('studio.cancel')}</Button>
            <Button variant="primary" icon="ai" loading={busy} onClick={() => void generate()}>
              {t('studio.images.generate')}
            </Button>
          </>
        }
      >
        <div className="studio-form">
          <SelectField label={t('studio.col.brand')} value={brandId} error={errors.brandId} onChange={(event) => setBrandId(event.target.value)} options={overview.brands.map((brand) => ({ value: brand.id, label: brand.name }))} />
          <TextAreaField label={t('studio.images.prompt')} value={prompt} rows={3} required error={errors.prompt} onChange={(event) => setPrompt(event.target.value)} />
          <SelectField label={t('studio.images.style')} value={style} error={errors.style} onChange={(event) => setStyle(event.target.value)} options={setup.styles.map((value) => ({ value, label: t(styleKey(value)) }))} />
          <SelectField label={t('studio.images.aspect')} value={aspect} error={errors.aspect} onChange={(event) => setAspect(event.target.value)} options={setup.aspects.map((item) => ({ value: item.key, label: t(aspectKey(item.key)) }))} />
          <SelectField label={t('studio.col.language')} value={language} error={errors.language} onChange={(event) => setLanguage(event.target.value)} options={overview.languages.map((value) => ({ value, label: LANGUAGE_NATIVE[value] ?? value }))} />
          <TextField label={t('studio.images.overlay')} value={overlay} error={errors['overlay.text']} onChange={(event) => setOverlay(event.target.value)} lang={language} />
          <SelectField label={t('studio.images.position')} value={position} onChange={(event) => setPosition(event.target.value)} options={setup.positions.map((value) => ({ value, label: t(positionKey(value)) }))} />
          <SelectField label={t('studio.images.logo')} value={logo} error={errors.logo} onChange={(event) => setLogo(event.target.value)} options={setup.logoPositions.map((value) => ({ value, label: t(logoPositionKey(value)) }))} />
        </div>
      </SideSheet>
      <SideSheet
        open={libraryOpen}
        onClose={() => setLibraryOpen(false)}
        title={t('studio.images.libraryTitle')}
        description={t('studio.images.libraryText')}
        icon="folder"
        footer={
          <>
            <Button onClick={() => setLibraryOpen(false)}>{t('studio.cancel')}</Button>
            <Button variant="primary" loading={busy} disabled={!assetId} onClick={() => void fromLibrary()}>
              {t('studio.images.open')}
            </Button>
          </>
        }
      >
        {library && library.length === 0 ? (
          <p className="studio-muted">{t('studio.images.noLibrary')}</p>
        ) : (
          <SelectField label={t('studio.images.assetId')} value={assetId} onChange={(event) => setAssetId(event.target.value)} options={(library ?? []).map((item) => ({ value: item.id, label: item.name }))} />
        )}
      </SideSheet>
    </div>
  );
}
