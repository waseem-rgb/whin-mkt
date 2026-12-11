'use client';

import { Button, Card, DataGrid, EmptyState, SelectField, SideSheet, StatusChip, TextAreaField, TextField, useToast } from '@whinora/whin-ui';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { api, fieldErrors, type ApiProblem } from '@/lib/api-client';
import { A11Y_TONE, type Kit, type KitItem, KIT_STATUS_TONE, type KitSummary, LANGUAGE_NATIVE, type StudioOverview } from '@/lib/studio';
import { channelKey } from '@/lib/templates';

const seconds = (ms: number | null) => (ms === null ? '' : (ms / 1000).toFixed(1));
const BRAND_TONE = { pass: 'success', warn: 'warning', block: 'error' } as const;
const camel = (value: string) => value.replace(/_([a-z0-9])/g, (_match, letter: string) => letter.toUpperCase());

/** Where an item's result opens: its template, its image or video, or the carousel's first card. */
function itemLink(item: KitItem): string | null {
  const result = item.result as { templateId?: string; mediaId?: string; mediaIds?: string[] };
  if (result.templateId) return `/content/templates/${result.templateId}`;
  if (result.mediaId) return `/content/studio/media/${result.mediaId}`;
  if (result.mediaIds?.[0]) return `/content/studio/media/${result.mediaIds[0]}`;
  return null;
}

/** One item of a kit: what it is, its status as it changes, its checks and score, and Retry. */
function KitItemLine(props: { kitId: string; item: KitItem; canRetry: boolean; onRetried: (kit: Kit) => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const { item } = props;
  const result = item.result as { brand?: string | null; a11y?: string | null; sizes?: number; captions?: string[]; score?: { rate?: number; percentile?: number; available?: boolean } | null };
  const link = itemLink(item);
  const label = ['hero', 'carousel', 'reel'].includes(item.key) ? t(`studio.kits.item.${item.key}` as MessageKey) : t(channelKey(item.key as never));

  async function retry() {
    setBusy(true);
    const answer = await api<Kit>(`/v1/studio/kits/${props.kitId}/items/${item.key}/retry`, { method: 'POST', body: {} });
    setBusy(false);
    if (!answer.ok) return toast.show({ tone: 'error', message: answer.problem.message });
    props.onRetried(answer.data);
  }

  return (
    <li className="studio-a11y-line">
      <div className="studio-inline">
        <strong>{label}</strong>
        <StatusChip tone={KIT_STATUS_TONE[item.status]}>{t(`studio.kits.status.${camel(item.status)}` as MessageKey)}</StatusChip>
        {result.brand && <StatusChip tone={BRAND_TONE[result.brand as keyof typeof BRAND_TONE] ?? 'neutral'}>{t('studio.kits.brand', { status: t(`studio.kits.check.${result.brand}` as MessageKey) })}</StatusChip>}
        {result.a11y && <StatusChip tone={A11Y_TONE[result.a11y as keyof typeof A11Y_TONE] ?? 'neutral'}>{t('studio.kits.a11y', { status: t(`studio.a11y.status.${result.a11y}` as MessageKey) })}</StatusChip>}
      </div>
      {item.key === 'hero' && result.sizes ? <p className="studio-muted">{t('studio.kits.sizes', { n: result.sizes })}</p> : null}
      {item.key === 'carousel' && result.captions ? <p className="studio-muted" dir="auto">{result.captions.join(' · ')}</p> : null}
      {result.score && result.score.rate !== undefined && <p className="studio-muted">{t('studio.kits.score', { rate: `${(result.score.rate * 100).toFixed(1)}%`, p: result.score.percentile ?? 0 })}</p>}
      {result.score && result.score.available === false && <p className="studio-muted">{t('studio.kits.noScore')}</p>}
      {item.error && (
        <p className="studio-error" role="note">
          {item.error}
        </p>
      )}
      <div className="studio-inline">
        {link && item.status === 'ready' && <Link href={link}>{t('studio.kits.open')}</Link>}
        {props.canRetry && (item.status === 'failed' || item.status === 'timed_out') && (
          <Button variant="outline" icon="refresh" loading={busy} onClick={() => void retry()}>
            {t('studio.kits.retry')}
          </Button>
        )}
      </div>
    </li>
  );
}

/** A kit as it is made: polled every 2 seconds until it finishes. */
function KitView(props: { kit: Kit; onChange: (kit: Kit) => void; timeZone: string }) {
  const { t } = useI18n();
  const { kit } = props;
  const running = !kit.finishedAt;
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => {
      void api<Kit>(`/v1/studio/kits/${kit.id}`).then((answer) => answer.ok && props.onChange(answer.data));
    }, 2000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running, kit.id]);
  const ready = kit.items.filter((item) => item.status === 'ready').length;
  return (
    <div className="studio-stack">
      <div className="studio-note" role="status" aria-live="polite">
        <div className="studio-inline">
          <StatusChip tone={KIT_STATUS_TONE[kit.status]}>{t(`studio.kits.status.${kit.status}` as MessageKey)}</StatusChip>
          <span>{t('studio.kits.progress', { ready, total: kit.items.length })}</span>
        </div>
        <p className="studio-muted">
          {kit.finishedAt ? t('studio.kits.took', { s: seconds(kit.elapsedMs) }) : t('studio.kits.since', { s: seconds(kit.elapsedMs) })} · {formatDateTime(t, kit.startedAt, props.timeZone)}
        </p>
        <p className="studio-muted">{t('studio.kits.nothingSent')}</p>
      </div>
      <ul className="studio-list">
        {kit.items.map((item) => (
          <KitItemLine key={item.key} kitId={kit.id} item={item} canRetry={kit.can.retry} onRetried={props.onChange} />
        ))}
      </ul>
    </div>
  );
}

/** What the up-front checks found short, in words. */
function shortLines(problem: ApiProblem, t: ReturnType<typeof useI18n>['t']): string[] {
  const short = (problem.details?.short ?? []) as { check: string; need?: number | string; have?: number | string; feature?: string }[];
  return short.map((item) => t(`studio.kits.short.${camel(item.check)}` as MessageKey, { need: item.need ?? '', have: item.have ?? '', feature: item.feature ? t(`studio.kits.feature.${camel(item.feature.replace('.', '_'))}` as MessageKey) : '' }));
}

/**
 * M23-11: the one-click campaign kit — one brief, a brand and a language become five Draft
 * templates, a hero image in 10 sizes, a 4-card carousel and a reel, each item's status shown as
 * it changes. Nothing is sent or approved.
 */
export function KitsTab(props: { overview: StudioOverview; items: KitSummary[]; canMake: boolean; timeZone: string }) {
  const { t } = useI18n();
  const toast = useToast();
  const { overview } = props;
  const [items, setItems] = useState(props.items);
  const [open, setOpen] = useState(false);
  const [brandId, setBrandId] = useState(overview.brands[0]?.id ?? '');
  const [language, setLanguage] = useState(['en', 'ar', 'hi'].includes(overview.brands[0]?.defaultLanguage ?? '') ? overview.brands[0]!.defaultLanguage : 'en');
  const [brief, setBrief] = useState({ goal: '', audience: '', offer: '', keyPoints: '' });
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const [shown, setShown] = useState<Kit | null>(null);
  const errors = fieldErrors(problem);
  const short = problem?.code === 'studio_kit_short' ? shortLines(problem, t) : [];

  function update(kit: Kit) {
    setShown(kit);
    const ready = kit.items.filter((item) => item.status === 'ready').length;
    setItems((current) => [{ id: kit.id, name: kit.name, brandName: kit.brandName, language: kit.language, status: kit.status, ready, total: kit.items.length, startedAt: kit.startedAt, elapsedMs: kit.finishedAt ? kit.elapsedMs : null, createdBy: kit.createdBy }, ...current.filter((item) => item.id !== kit.id)]);
  }

  async function make() {
    setBusy(true);
    setProblem(null);
    const answer = await api<Kit>('/v1/studio/kits', { method: 'POST', body: { brandId, language, brief, ...(name.trim() ? { name: name.trim() } : {}) } });
    setBusy(false);
    if (!answer.ok) {
      setProblem(answer.problem);
      if (!answer.problem.fields.length && answer.problem.code !== 'studio_kit_short') toast.show({ tone: 'error', message: answer.problem.message });
      return;
    }
    setOpen(false);
    update(answer.data);
    toast.show({ tone: 'success', message: t('studio.kits.started') });
  }

  async function show(id: string) {
    const answer = await api<Kit>(`/v1/studio/kits/${id}`);
    if (!answer.ok) return toast.show({ tone: 'error', message: answer.problem.message });
    setShown(answer.data);
  }

  return (
    <div className="studio-stack">
      <Card
        title={t('studio.kits.title')}
        titleAs="h2"
        icon="ai"
        actions={
          props.canMake && (
            <Button variant="primary" icon="ai" onClick={() => setOpen(true)}>
              {t('studio.kits.make')}
            </Button>
          )
        }
      >
        <p className="studio-muted">{t('studio.kits.intro')}</p>
        {items.length === 0 ? (
          <EmptyState title={t('studio.kits.empty')} text={t('studio.kits.emptyText')} />
        ) : (
          <DataGrid
            label={t('studio.kits.title')}
            rows={items}
            rowKey={(row) => row.id}
            columns={[
              { id: 'name', header: t('studio.col.name'), value: (row) => row.name, render: (row) => <Button variant="link" onClick={() => void show(row.id)}><bdi>{row.name}</bdi></Button>, mobile: 'title' },
              { id: 'brand', header: t('studio.col.brand'), value: (row) => row.brandName, render: (row) => <bdi>{row.brandName}</bdi>, desktopOnly: true },
              { id: 'status', header: t('studio.col.status'), value: (row) => row.status, render: (row) => <StatusChip tone={KIT_STATUS_TONE[row.status]}>{t(`studio.kits.status.${row.status}` as MessageKey)}</StatusChip>, mobile: 'subtitle' },
              { id: 'ready', header: t('studio.kits.readyCol'), value: (row) => row.ready, render: (row) => t('studio.kits.progress', { ready: row.ready, total: row.total }) },
              { id: 'took', header: t('studio.kits.tookCol'), value: (row) => row.elapsedMs ?? 0, render: (row) => (row.elapsedMs === null ? '' : t('studio.kits.seconds', { s: seconds(row.elapsedMs) })), desktopOnly: true },
              { id: 'made', header: t('studio.col.made'), value: (row) => row.startedAt, render: (row) => formatDateTime(t, row.startedAt, props.timeZone), desktopOnly: true },
            ]}
          />
        )}
      </Card>

      <SideSheet
        open={open}
        onClose={() => setOpen(false)}
        title={t('studio.kits.makeTitle')}
        description={t('studio.kits.makeText')}
        icon="ai"
        size="lg"
        footer={
          <>
            <Button onClick={() => setOpen(false)}>{t('studio.cancel')}</Button>
            <Button variant="primary" icon="ai" loading={busy} onClick={() => void make()}>
              {t('studio.kits.make')}
            </Button>
          </>
        }
      >
        <div className="studio-form">
          {short.length > 0 && (
            <div className="studio-failed" role="alert">
              <strong>{t('studio.kits.shortTitle')}</strong>
              <ul className="studio-list">
                {short.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </div>
          )}
          <SelectField label={t('studio.col.brand')} value={brandId} error={errors.brandId} onChange={(event) => setBrandId(event.target.value)} options={overview.brands.map((brand) => ({ value: brand.id, label: brand.name }))} />
          <SelectField label={t('studio.voices.language')} value={language} error={errors.language} onChange={(event) => setLanguage(event.target.value)} options={['en', 'ar', 'hi'].map((code) => ({ value: code, label: LANGUAGE_NATIVE[code] ?? code }))} />
          <TextField label={t('studio.kits.goal')} value={brief.goal} error={errors['brief.goal']} dir="auto" required onChange={(event) => setBrief({ ...brief, goal: event.target.value })} />
          <TextField label={t('studio.kits.audience')} value={brief.audience} error={errors['brief.audience']} dir="auto" onChange={(event) => setBrief({ ...brief, audience: event.target.value })} />
          <TextField label={t('studio.kits.offer')} value={brief.offer} error={errors['brief.offer']} dir="auto" onChange={(event) => setBrief({ ...brief, offer: event.target.value })} />
          <TextAreaField label={t('studio.kits.keyPoints')} rows={4} value={brief.keyPoints} error={errors['brief.keyPoints']} dir="auto" help={t('studio.kits.keyPointsHelp')} onChange={(event) => setBrief({ ...brief, keyPoints: event.target.value })} />
          <TextField label={t('studio.voices.name')} value={name} onChange={(event) => setName(event.target.value)} />
        </div>
      </SideSheet>

      <SideSheet open={shown !== null} onClose={() => setShown(null)} title={shown?.name ?? ''} description={t('studio.kits.kitText')} size="lg">
        {shown && <KitView kit={shown} onChange={update} timeZone={props.timeZone} />}
      </SideSheet>
    </div>
  );
}
