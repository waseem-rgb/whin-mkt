'use client';

import { Breadcrumbs, Button, Card, DataGrid, FactList, PageHeader, SelectField, SideSheet, StatusChip, TextAreaField, TextField, useToast } from '@whinora/whin-ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type ReactNode, useEffect, useState } from 'react';
import { ContentNav } from '@/components/content/content-nav';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { api, fieldErrors, type ApiProblem } from '@/lib/api-client';
import { type A11yFix, aspectKey, formatKey, logoPositionKey, type MediaDetail, type MediaSetup, MEDIA_STATUS_TONE, mediaStatusKey, positionKey, rotateKey } from '@/lib/studio';
import { A11yCard, AltTextCard } from './a11y-card';
import { AiMediaLabel, MediaCheckChip, MediaCheckList } from './media-bits';

/**
 * M23-03: one studio media — the preview, the AI label, the brand check, the files (original and
 * the ad formats) to download, and Edit, Resize to every ad format, Save to library, Archive.
 * M23-04/05 pass `player` for a video or a voice-over.
 */
export function MediaDetailView(props: { media: MediaDetail; setup: MediaSetup; timeZone: string; player?: ReactNode }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const router = useRouter();
  const [media, setMedia] = useState(props.media);
  const [busy, setBusy] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const [edit, setEdit] = useState({ aspect: '', rotate: '0', brightness: '1', contrast: '1', background: '', overlay: String((media.spec.overlay as { text?: string } | null)?.text ?? ''), position: String((media.spec.overlay as { position?: string } | null)?.position ?? 'bottom'), logo: String(media.spec.logo ?? 'none'), instruction: '' });
  const errors = fieldErrors(problem);
  // A video being rendered: the page follows it.
  const pending = media.status === 'queued' || media.status === 'rendering';
  useEffect(() => {
    if (!pending) return;
    const timer = setInterval(() => {
      void api<MediaDetail>(`/v1/studio/media/${media.id}`).then((result) => result.ok && setMedia(result.data));
    }, 3000);
    return () => clearInterval(timer);
  }, [pending, media.id]);
  const original = media.files.find((file) => file.variant === 'original');
  const captions = media.files.find((file) => file.variant === 'captions');
  // M23-10: the alt text the person accepted or changed (else a plain description of the file).
  const altText = media.alt && media.altState !== 'dismissed' && media.altState !== 'suggested' ? (media.alt[locale] ?? media.alt.en ?? Object.values(media.alt)[0]) : undefined;
  const alt = altText ?? t('studio.media.alt', { name: media.name });

  /** M23-10: a one-click accessibility fix; the contrast fix makes a new image and opens it. */
  async function fixMedia(fix: A11yFix) {
    const made = await act(`fix-${fix}`, `/v1/studio/media/${media.id}/fix`, { fix }, `studio.a11y.fixed.${fix}`);
    if (!made) return;
    if (made.id !== media.id) router.push(`/content/studio/media/${made.id}`);
    else setMedia(made);
  }

  async function act(key: string, path: string, body: unknown, done: string) {
    setBusy(key);
    setProblem(null);
    const result = await api<MediaDetail>(path, { method: 'POST', body });
    setBusy(null);
    if (!result.ok) {
      setProblem(result.problem);
      if (!result.problem.fields.length) toast.show({ tone: 'error', message: result.problem.message });
      return null;
    }
    toast.show({ tone: 'success', message: t(done as MessageKey) });
    return result.data;
  }

  async function saveEdit() {
    const made = await act(
      'edit',
      `/v1/studio/media/${media.id}/edit`,
      {
        aspect: edit.aspect || null,
        rotate: Number(edit.rotate),
        brightness: Number(edit.brightness),
        contrast: Number(edit.contrast),
        background: edit.background || null,
        overlay: edit.overlay.trim() ? { text: edit.overlay, position: edit.position } : null,
        logo: edit.logo,
        ...(edit.instruction.trim() ? { instruction: edit.instruction } : {}),
      },
      'studio.media.edited',
    );
    if (made) {
      setEditing(false);
      router.push(`/content/studio/media/${made.id}`);
    }
  }

  const set = (key: keyof typeof edit) => (event: { target: { value: string } }) => setEdit({ ...edit, [key]: event.target.value });

  return (
    <div className="studio-page">
      <ContentNav />
      <Breadcrumbs items={[{ label: t('studio.title'), href: '/content/studio?tab=images' }, { label: media.name }]} />
      <PageHeader title={media.name} subtitle={media.brandName} />
      <div className="studio-chips">
        <AiMediaLabel ai={media.ai} withText />
        {media.status !== 'ready' && <StatusChip tone={MEDIA_STATUS_TONE[media.status]}>{t(mediaStatusKey(media.status))}</StatusChip>}
        <MediaCheckChip checks={media.checks} />
      </div>
      <div className="studio-detail">
        <Card title={t('studio.col.preview')} titleAs="h2">
          {props.player ??
            (pending ? (
              <p className="studio-muted" role="status">{t('studio.videos.rendering')}</p>
            ) : media.status === 'failed' ? (
              <p className="studio-error" role="alert">{t('studio.videos.failed')}</p>
            ) : media.kind === 'voice' && original ? (
              <figure className="studio-audio">
                <p className="studio-note" role="note">{t('studio.voices.aiVoice')}</p>
                <audio controls preload="none" src={`/api${original.url}&inline=1`} />
                <figcaption>
                  <strong>{t('studio.voices.transcript')}</strong>
                  <p lang={String(media.spec.language ?? '')} dir="auto">{String(media.spec.transcript ?? '')}</p>
                </figcaption>
              </figure>
            ) : media.kind === 'video' && original?.contentType === 'video/mp4' ? (
              <video className="studio-preview" controls preload="none" aria-label={alt} poster={`/api/v1/studio/media/${media.id}/file?variant=poster&inline=1`} src={`/api${original.url}&inline=1`}>
                {captions && <track kind="captions" src={`/api${captions.url}&inline=1`} srcLang={String(media.spec.language ?? 'en')} label={t('studio.videos.captions')} default />}
              </video>
            ) : media.kind === 'video' && original ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img className="studio-preview" src={`/api${original.url}&inline=1`} alt={alt} />
            ) : (
              media.previewUrl && (
                // eslint-disable-next-line @next/next/no-img-element
                <img className="studio-preview" src={`/api${media.previewUrl}`} alt={alt} />
              )
            ))}
          <div className="studio-actions">
            {media.can.edit && (
              <Button icon="edit" onClick={() => setEditing(true)}>
                {t('studio.media.edit')}
              </Button>
            )}
            {media.can.edit && media.kind === 'image' && (
              <Button icon="split" loading={busy === 'formats'} onClick={() => void act('formats', `/v1/studio/media/${media.id}/formats`, {}, 'studio.media.formatsDone').then((made) => made && setMedia(made))}>
                {t('studio.media.formats')}
              </Button>
            )}
            {media.can.library && (
              <Button variant="primary" icon="save" loading={busy === 'library'} onClick={() => void act('library', `/v1/studio/media/${media.id}/library`, {}, 'studio.media.librarySaved').then((made) => made && setMedia(made))}>
                {t('studio.media.library')}
              </Button>
            )}
            {media.assetId && (
              <Link href={`/content/assets/${media.assetId}`} className="studio-muted">
                {t('studio.media.inLibrary')}
              </Link>
            )}
            {media.can.archive && (
              <Button variant="tertiary" icon="delete" loading={busy === 'archive'} onClick={() => void act('archive', `/v1/studio/media/${media.id}/archive`, {}, 'studio.media.archived').then((made) => made && setMedia({ ...media, ...made }))}>
                {t('studio.media.archive')}
              </Button>
            )}
          </div>
        </Card>
        <div className="studio-stack">
          <Card title={t('studio.media.check')} titleAs="h2">
            <MediaCheckList checks={media.checks} />
          </Card>
          {media.kind !== 'voice' && media.status === 'ready' && <AltTextCard media={media} onChange={setMedia} />}
          {media.status === 'ready' && <A11yCard report={media.a11y ?? null} canFix={Boolean(media.can.fix)} onFix={fixMedia} />}
          <Card title={t('studio.piece.about')} titleAs="h2">
            <FactList
              facts={[
                { id: 'brand', label: t('studio.col.brand'), value: media.brandName },
                { id: 'size', label: t('studio.images.aspect'), value: media.width ? <bdi>{t('studio.media.size', { width: media.width, height: media.height ?? 0 })}</bdi> : '' },
                { id: 'provider', label: t('studio.media.provider'), value: media.provider },
                ...(media.parentId ? [{ id: 'parent', label: t('studio.media.editedFrom'), value: <Link href={`/content/studio/media/${media.parentId}`}>{t('studio.products.open')}</Link> }] : []),
                { id: 'created', label: t('studio.piece.created'), value: formatDateTime(t, media.createdAt, props.timeZone) },
              ]}
            />
          </Card>
        </div>
      </div>
      {media.kind === 'video' && Array.isArray(media.spec.scenes) && (
        <Card title={t('studio.videos.captions')} titleAs="h2">
          <ol className="studio-list">
            {(media.spec.scenes as { onScreenText: string; voiceover: string; seconds: number }[]).map((scene, index) => (
              <li key={index}>
                <bdi>{scene.voiceover || scene.onScreenText}</bdi> <span className="studio-muted">{t('studio.videos.seconds', { n: scene.seconds })}</span>
              </li>
            ))}
          </ol>
        </Card>
      )}
      <Card title={t('studio.media.files')} titleAs="h2">
        <DataGrid
          label={t('studio.media.files')}
          rows={media.files}
          rowKey={(row) => row.variant}
          columns={[
            { id: 'variant', header: t('studio.col.name'), value: (row) => row.variant, render: (row) => t(formatKey(row.variant)), mobile: 'title' },
            { id: 'size', header: t('studio.images.aspect'), value: (row) => `${row.width}×${row.height}`, render: (row) => (row.width ? <bdi>{t('studio.media.size', { width: row.width, height: row.height ?? 0 })}</bdi> : ''), mobile: 'subtitle' },
            { id: 'download', header: t('studio.media.download'), value: () => '', render: (row) => <a href={`/api${row.url}`} download>{t('studio.media.download')}</a>, mobile: true },
          ]}
        />
      </Card>
      <SideSheet
        open={editing}
        onClose={() => setEditing(false)}
        title={t('studio.media.editTitle')}
        description={t('studio.media.editText')}
        icon="edit"
        size="lg"
        footer={
          <>
            <Button onClick={() => setEditing(false)}>{t('studio.cancel')}</Button>
            <Button variant="primary" loading={busy === 'edit'} onClick={() => void saveEdit()}>
              {t('studio.media.saveEdit')}
            </Button>
          </>
        }
      >
        <div className="studio-form">
          <SelectField label={t('studio.media.crop')} value={edit.aspect} error={errors.aspect} onChange={set('aspect')} options={[{ value: '', label: t('studio.media.keepShape') }, ...props.setup.aspects.map((item) => ({ value: item.key, label: t(aspectKey(item.key)) }))]} />
          <SelectField label={t('studio.media.rotate')} value={edit.rotate} error={errors.rotate} onChange={set('rotate')} options={['0', '90', '180', '270'].map((value) => ({ value, label: t(rotateKey(value)) }))} />
          <TextField label={t('studio.media.brightness')} inputMode="decimal" value={edit.brightness} error={errors.brightness} onChange={set('brightness')} />
          <TextField label={t('studio.media.contrast')} inputMode="decimal" value={edit.contrast} error={errors.contrast} onChange={set('contrast')} />
          <TextField label={t('studio.media.background')} value={edit.background} error={errors.background} onChange={set('background')} />
          <TextField label={t('studio.images.overlay')} value={edit.overlay} error={errors['overlay.text']} onChange={set('overlay')} />
          <SelectField label={t('studio.images.position')} value={edit.position} onChange={set('position')} options={props.setup.positions.map((value) => ({ value, label: t(positionKey(value)) }))} />
          <SelectField label={t('studio.images.logo')} value={edit.logo} error={errors.logo} onChange={set('logo')} options={props.setup.logoPositions.map((value) => ({ value, label: t(logoPositionKey(value)) }))} />
          {media.can.aiEdit && <TextAreaField label={t('studio.media.instruction')} rows={2} value={edit.instruction} error={errors.instruction} onChange={set('instruction')} />}
        </div>
      </SideSheet>
    </div>
  );
}
