'use client';

import { Button, Card, CheckboxField, DataGrid, EmptyState, SelectField, SideSheet, StatusChip, TextAreaField, TextField, useToast } from '@whinora/whin-ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { api, fieldErrors, type ApiProblem } from '@/lib/api-client';
import { type Media, MEDIA_STATUS_TONE, mediaStatusKey, type MediaSetup, type Piece, type StudioOverview, videoFormatKey } from '@/lib/studio';
import { AiMediaLabel, MediaCheckChip } from './media-bits';

/**
 * M23-04: short videos — reels, square, landscape, UGC-style and animated banners — from a video
 * script piece or a few lines. Renders are queued and the list follows their status.
 */
export function VideosTab(props: { overview: StudioOverview; setup: MediaSetup; items: Media[]; scripts: Piece[]; images: Media[]; timeZone: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const { overview, setup } = props;
  const video = setup.video ?? { provider: 'off', ready: false, location: null, allowed: false, practice: false };
  const [open, setOpen] = useState(false);
  const [brandId, setBrandId] = useState(overview.brands[0]?.id ?? '');
  const [format, setFormat] = useState('reel');
  const [source, setSource] = useState<'script' | 'lines'>(props.scripts.length ? 'script' : 'lines');
  const [pieceId, setPieceId] = useState(props.scripts[0]?.id ?? '');
  const [lines, setLines] = useState('');
  const [seconds, setSeconds] = useState('3');
  const [imageId, setImageId] = useState(props.images[0]?.id ?? '');
  const [logo, setLogo] = useState(true);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const errors = fieldErrors(problem);
  const usable = video.provider !== 'off' && video.ready && video.allowed;
  const state = video.provider === 'off' ? t('studio.videos.off') : !video.ready ? t('studio.images.notReady') : !video.allowed ? t('studio.images.regionBlocked') : video.practice ? t('studio.videos.practice') : t('studio.images.provider', { provider: video.provider });

  // While a render is queued or running, the list follows it.
  const pending = props.items.some((item) => item.status === 'queued' || item.status === 'rendering');
  useEffect(() => {
    if (!pending) return;
    const timer = setInterval(() => router.refresh(), 4000);
    return () => clearInterval(timer);
  }, [pending, router]);

  async function make() {
    setBusy(true);
    setProblem(null);
    const body = {
      format,
      logo,
      ...(source === 'script' ? { pieceId } : { brandId, brief: { lines: lines.split('\n').map((line) => line.trim()).filter(Boolean), secondsPerLine: Number(seconds) } }),
      ...(format === 'ugc' ? { imageId } : {}),
    };
    const result = await api<Media>('/v1/studio/media/videos', { method: 'POST', body });
    setBusy(false);
    if (!result.ok) {
      setProblem(result.problem);
      if (!result.problem.fields.length) toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    toast.show({ tone: 'success', message: t('studio.videos.queued') });
    router.push(`/content/studio/media/${result.data.id}`);
  }

  return (
    <div className="studio-stack">
      <Card
        title={t('studio.videos.title')}
        titleAs="h2"
        actions={
          setup.can.make && (
            <Button variant="primary" icon="ai" disabled={!usable} onClick={() => setOpen(true)}>
              {t('studio.videos.make')}
            </Button>
          )
        }
      >
        <p className="studio-muted">{t('studio.videos.intro')}</p>
        <p className="studio-note" role="note">
          {state}
        </p>
        {props.items.length === 0 ? (
          <EmptyState title={t('studio.videos.empty')} text={t('studio.videos.emptyText')} />
        ) : (
          <DataGrid
            label={t('studio.videos.title')}
            rows={props.items}
            rowKey={(row) => row.id}
            columns={[
              { id: 'name', header: t('studio.col.name'), value: (row) => row.name, render: (row) => <Link href={`/content/studio/media/${row.id}`}><bdi>{row.name}</bdi></Link>, mobile: 'title' },
              { id: 'format', header: t('studio.videos.format'), value: (row) => String(row.spec.format ?? ''), render: (row) => t(videoFormatKey(String(row.spec.format ?? 'reel'))), mobile: 'subtitle' },
              { id: 'status', header: t('studio.col.status'), value: (row) => row.status, render: (row) => <StatusChip tone={MEDIA_STATUS_TONE[row.status]}>{t(mediaStatusKey(row.status))}</StatusChip>, mobile: true },
              { id: 'check', header: t('studio.col.check'), value: (row) => (row.checks as { status?: string }).status ?? '', render: (row) => <MediaCheckChip checks={row.checks} />, desktopOnly: true },
              { id: 'ai', header: t('studio.media.aiLabel'), value: (row) => (row.ai ? 1 : 0), render: (row) => <AiMediaLabel ai={row.ai} />, desktopOnly: true },
              { id: 'length', header: t('studio.videos.length'), value: (row) => row.durationMs ?? 0, render: (row) => t('studio.videos.seconds', { n: Math.round((row.durationMs ?? 0) / 1000) }), align: 'end', desktopOnly: true },
              { id: 'made', header: t('studio.col.made'), value: (row) => row.createdAt, render: (row) => formatDateTime(t, row.createdAt, props.timeZone), desktopOnly: true },
            ]}
          />
        )}
      </Card>
      <SideSheet
        open={open}
        onClose={() => setOpen(false)}
        title={t('studio.videos.makeTitle')}
        description={t('studio.videos.makeText')}
        icon="ai"
        size="lg"
        footer={
          <>
            <Button onClick={() => setOpen(false)}>{t('studio.cancel')}</Button>
            <Button variant="primary" icon="ai" loading={busy} onClick={() => void make()}>
              {t('studio.videos.make')}
            </Button>
          </>
        }
      >
        <div className="studio-form">
          <SelectField label={t('studio.videos.format')} value={format} error={errors.format} onChange={(event) => setFormat(event.target.value)} options={(setup.videoFormats ?? []).map((item) => ({ value: item.key, label: t(videoFormatKey(item.key)) }))} />
          <SelectField label={t('studio.videos.source')} value={source} onChange={(event) => setSource(event.target.value as 'script' | 'lines')} options={[{ value: 'script', label: t('studio.videos.fromScript') }, { value: 'lines', label: t('studio.videos.fromLines') }]} />
          {source === 'script' ? (
            <SelectField label={t('studio.kind.videoScript')} value={pieceId} error={errors.pieceId} onChange={(event) => setPieceId(event.target.value)} options={props.scripts.map((piece) => ({ value: piece.id, label: piece.name }))} help={props.scripts.length ? undefined : t('studio.videos.noScripts')} />
          ) : (
            <>
              <SelectField label={t('studio.col.brand')} value={brandId} error={errors.brandId} onChange={(event) => setBrandId(event.target.value)} options={overview.brands.map((brand) => ({ value: brand.id, label: brand.name }))} />
              <TextAreaField label={t('studio.videos.lines')} rows={5} value={lines} error={errors['brief.lines']} onChange={(event) => setLines(event.target.value)} />
              <TextField label={t('studio.videos.secondsPerLine')} inputMode="numeric" value={seconds} error={errors['brief.secondsPerLine']} onChange={(event) => setSeconds(event.target.value.replace(/\D/g, ''))} />
            </>
          )}
          {format === 'ugc' && <SelectField label={t('studio.videos.photo')} value={imageId} error={errors.imageId} onChange={(event) => setImageId(event.target.value)} options={props.images.map((image) => ({ value: image.id, label: image.name }))} />}
          <CheckboxField label={t('studio.videos.logo')} checked={logo} onChange={(event) => setLogo(event.target.checked)} />
        </div>
      </SideSheet>
    </div>
  );
}
