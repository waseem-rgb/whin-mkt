'use client';

import { Button, Card, DataGrid, EmptyState, SelectField, SideSheet, TextAreaField, TextField, useToast } from '@whinora/whin-ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { api, fieldErrors, type ApiProblem } from '@/lib/api-client';
import { genderKey, LANGUAGE_NATIVE, type Media, type MediaSetup, type Piece, speedKey, type StudioOverview } from '@/lib/studio';
import { AiMediaLabel } from './media-bits';

/**
 * M23-05: voice-overs from a video script's voice-over lines or from text, in a language the
 * provider speaks, with one of its stock voices (no cloning) and a speed.
 */
export function VoicesTab(props: { overview: StudioOverview; setup: MediaSetup; items: Media[]; scripts: Piece[]; timeZone: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const { overview, setup } = props;
  const state = setup.voice ?? { provider: 'off', ready: false, location: null, allowed: false, practice: false };
  const offer = setup.voiceOffer ?? { languages: [], voices: [], speeds: ['slow', 'normal', 'fast'], maxCharacters: 3000 };
  const [open, setOpen] = useState(false);
  const [source, setSource] = useState<'script' | 'text'>(props.scripts.length ? 'script' : 'text');
  const [brandId, setBrandId] = useState(overview.brands[0]?.id ?? '');
  const [pieceId, setPieceId] = useState(props.scripts[0]?.id ?? '');
  const [text, setText] = useState('');
  const [language, setLanguage] = useState(offer.languages[0] ?? 'en');
  const [voice, setVoice] = useState(offer.voices[0]?.id ?? '');
  const [speed, setSpeed] = useState('normal');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const errors = fieldErrors(problem);
  const usable = state.provider !== 'off' && state.ready && state.allowed;
  const note = state.provider === 'off' ? t('studio.voices.off') : !state.ready ? t('studio.images.notReady') : !state.allowed ? t('studio.images.regionBlocked') : state.practice ? t('studio.voices.practice') : t('studio.images.provider', { provider: state.provider });

  function pickScript(id: string) {
    setPieceId(id);
    const piece = props.scripts.find((item) => item.id === id);
    if (piece && offer.languages.includes(piece.language)) setLanguage(piece.language);
  }

  async function make() {
    setBusy(true);
    setProblem(null);
    const body = { language, voice, speed, ...(name.trim() ? { name: name.trim() } : {}), ...(source === 'script' ? { pieceId } : { brandId, text }) };
    const result = await api<Media>('/v1/studio/media/voices', { method: 'POST', body });
    setBusy(false);
    if (!result.ok) {
      setProblem(result.problem);
      if (!result.problem.fields.length) toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    toast.show({ tone: 'success', message: t('studio.voices.made') });
    router.push(`/content/studio/media/${result.data.id}`);
  }

  return (
    <div className="studio-stack">
      <Card
        title={t('studio.voices.title')}
        titleAs="h2"
        actions={
          setup.can.make && (
            <Button variant="primary" icon="ai" disabled={!usable} onClick={() => setOpen(true)}>
              {t('studio.voices.make')}
            </Button>
          )
        }
      >
        <p className="studio-muted">{t('studio.voices.intro')}</p>
        <p className="studio-note" role="note">
          {note}
        </p>
        {props.items.length === 0 ? (
          <EmptyState title={t('studio.voices.empty')} text={t('studio.voices.emptyText')} />
        ) : (
          <DataGrid
            label={t('studio.voices.title')}
            rows={props.items}
            rowKey={(row) => row.id}
            columns={[
              { id: 'name', header: t('studio.col.name'), value: (row) => row.name, render: (row) => <Link href={`/content/studio/media/${row.id}`}><bdi>{row.name}</bdi></Link>, mobile: 'title' },
              { id: 'language', header: t('studio.voices.language'), value: (row) => String(row.spec.language ?? ''), render: (row) => <bdi lang={String(row.spec.language ?? '')}>{LANGUAGE_NATIVE[String(row.spec.language ?? '')] ?? String(row.spec.language ?? '')}</bdi>, mobile: 'subtitle' },
              { id: 'voice', header: t('studio.voices.voice'), value: (row) => String((row.spec.voice as { label?: string } | undefined)?.label ?? ''), render: (row) => <bdi>{String((row.spec.voice as { label?: string } | undefined)?.label ?? '')}</bdi>, desktopOnly: true },
              { id: 'ai', header: t('studio.media.aiLabel'), value: (row) => (row.ai ? 1 : 0), render: (row) => <AiMediaLabel ai={row.ai} />, mobile: true },
              { id: 'length', header: t('studio.videos.length'), value: (row) => row.durationMs ?? 0, render: (row) => t('studio.videos.seconds', { n: Math.round((row.durationMs ?? 0) / 1000) }), align: 'end', desktopOnly: true },
              { id: 'made', header: t('studio.col.made'), value: (row) => row.createdAt, render: (row) => formatDateTime(t, row.createdAt, props.timeZone), desktopOnly: true },
            ]}
          />
        )}
      </Card>
      <SideSheet
        open={open}
        onClose={() => setOpen(false)}
        title={t('studio.voices.makeTitle')}
        description={t('studio.voices.makeText')}
        icon="ai"
        size="lg"
        footer={
          <>
            <Button onClick={() => setOpen(false)}>{t('studio.cancel')}</Button>
            <Button variant="primary" icon="ai" loading={busy} onClick={() => void make()}>
              {t('studio.voices.make')}
            </Button>
          </>
        }
      >
        <div className="studio-form">
          <SelectField label={t('studio.videos.source')} value={source} onChange={(event) => setSource(event.target.value as 'script' | 'text')} options={[{ value: 'script', label: t('studio.videos.fromScript') }, { value: 'text', label: t('studio.voices.fromText') }]} />
          {source === 'script' ? (
            <SelectField label={t('studio.kind.videoScript')} value={pieceId} error={errors.pieceId} onChange={(event) => pickScript(event.target.value)} options={props.scripts.map((piece) => ({ value: piece.id, label: piece.name }))} help={props.scripts.length ? undefined : t('studio.videos.noScripts')} />
          ) : (
            <>
              <SelectField label={t('studio.col.brand')} value={brandId} error={errors.brandId} onChange={(event) => setBrandId(event.target.value)} options={overview.brands.map((brand) => ({ value: brand.id, label: brand.name }))} />
              <TextAreaField label={t('studio.voices.text')} rows={6} value={text} error={errors.text} dir="auto" lang={language} help={t('studio.voices.textHelp', { n: text.length, max: offer.maxCharacters })} onChange={(event) => setText(event.target.value)} />
            </>
          )}
          <SelectField label={t('studio.voices.language')} value={language} error={errors.language} onChange={(event) => setLanguage(event.target.value)} options={offer.languages.map((code) => ({ value: code, label: LANGUAGE_NATIVE[code] ?? code }))} />
          <SelectField label={t('studio.voices.voice')} value={voice} error={errors.voice} help={t('studio.voices.stockOnly')} onChange={(event) => setVoice(event.target.value)} options={offer.voices.map((item) => ({ value: item.id, label: `${item.label} · ${t(genderKey(item.gender))}` }))} />
          <SelectField label={t('studio.voices.speed')} value={speed} error={errors.speed} onChange={(event) => setSpeed(event.target.value)} options={offer.speeds.map((item) => ({ value: item, label: t(speedKey(item)) }))} />
          <TextField label={t('studio.voices.name')} value={name} onChange={(event) => setName(event.target.value)} />
        </div>
      </SideSheet>
    </div>
  );
}
