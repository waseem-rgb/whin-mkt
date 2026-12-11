'use client';

import { Button, Card, DataGrid, EmptyState, FilterSelect, SelectField, SideSheet, StatusChip, TextAreaField, TextField, useToast } from '@whinora/whin-ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { api, fieldErrors, type ApiProblem } from '@/lib/api-client';
import { kindKey, LANGUAGE_NATIVE, problemCodeKey, violationKey, type Piece, type PieceKind, queryString, STATUS_TONE, statusKey, type StudioOverview, type WriteResult } from '@/lib/studio';

type Brief = { goal: string; audience: string; offer: string; keyPoints: string; tone: string };
const EMPTY_BRIEF: Brief = { goal: '', audience: '', offer: '', keyPoints: '', tone: '' };

/**
 * M23-01: the studio's pieces (filters by kind and status) and "Write with AI": a brief, a brand,
 * a language and a kind → a Draft piece with the AI chip, or the reasons nothing was saved.
 */
export function PiecesTab(props: { overview: StudioOverview; pieces: Piece[]; query: { kind?: string; status?: string }; timeZone: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const { overview } = props;
  const [open, setOpen] = useState(false);
  const [brandId, setBrandId] = useState(overview.brands[0]?.id ?? '');
  const [kind, setKind] = useState<PieceKind>('ad_copy');
  const [language, setLanguage] = useState(overview.brands[0]?.defaultLanguage ?? 'en');
  const [brief, setBrief] = useState<Brief>(EMPTY_BRIEF);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const [failed, setFailed] = useState<Extract<WriteResult, { status: 'failed' }> | null>(null);
  const errors = fieldErrors(problem);
  const go = (next: { kind?: string; status?: string }) => router.push(`/content/studio${queryString({ tab: 'pieces', ...props.query, ...next })}`);

  async function write() {
    setBusy(true);
    setProblem(null);
    setFailed(null);
    const result = await api<WriteResult>('/v1/studio/pieces/write', { method: 'POST', body: { brandId, kind, language, brief } });
    setBusy(false);
    if (!result.ok) {
      setProblem(result.problem);
      if (!result.problem.fields.length) toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    if (result.data.status === 'failed') return setFailed(result.data);
    toast.show({ tone: 'success', message: t('studio.write.created') });
    router.push(`/content/studio/pieces/${result.data.pieceId}`);
  }

  const field = (key: keyof Brief, multiline = false) => {
    const common = { label: t(`studio.brief.${key}`), value: brief[key], error: errors[`brief.${key}`], onChange: (event: { target: { value: string } }) => setBrief({ ...brief, [key]: event.target.value }) };
    return multiline ? <TextAreaField {...common} rows={3} /> : <TextField {...common} required={key === 'goal'} />;
  };

  return (
    <div className="studio-stack">
      <Card
        title={t('studio.pieces.title')}
        titleAs="h2"
        actions={
          overview.can.write && (
            <Button variant="primary" icon="ai" onClick={() => setOpen(true)}>
              {t('studio.write.open')}
            </Button>
          )
        }
      >
        <div className="studio-filters">
          <FilterSelect label={t('studio.filter.kind')} value={props.query.kind ?? ''} onChange={(event) => go({ kind: event.target.value })} options={[{ value: '', label: t('studio.filter.allKinds') }, ...['ad_copy', 'blog_post', 'landing_page', 'video_script', 'product_description'].map((value) => ({ value, label: t(kindKey(value)) }))]} />
          <FilterSelect label={t('studio.filter.status')} value={props.query.status ?? ''} onChange={(event) => go({ status: event.target.value })} options={[{ value: '', label: t('studio.filter.active') }, ...['draft', 'ready', 'archived'].map((value) => ({ value, label: t(statusKey(value)) }))]} />
        </div>
        {props.pieces.length === 0 ? (
          <EmptyState title={t('studio.pieces.empty')} text={t('studio.pieces.emptyText')} />
        ) : (
          <DataGrid
            label={t('studio.pieces.title')}
            rows={props.pieces}
            rowKey={(row) => row.id}
            columns={[
              { id: 'name', header: t('studio.col.name'), value: (row) => row.name, render: (row) => <Link href={`/content/studio/pieces/${row.id}`}><bdi>{row.name}</bdi></Link>, mobile: 'title' },
              { id: 'kind', header: t('studio.col.kind'), value: (row) => t(kindKey(row.kind)), mobile: 'subtitle' },
              { id: 'language', header: t('studio.col.language'), value: (row) => LANGUAGE_NATIVE[row.language] ?? row.language, render: (row) => <bdi lang={row.language}>{LANGUAGE_NATIVE[row.language] ?? row.language}</bdi>, desktopOnly: true },
              { id: 'brand', header: t('studio.col.brand'), value: (row) => row.brandName, desktopOnly: true },
              { id: 'status', header: t('studio.col.status'), value: (row) => row.status, render: (row) => <StatusChip tone={row.checks.blocking && row.status === 'draft' ? 'warning' : STATUS_TONE[row.status]}>{t(statusKey(row.status))}</StatusChip>, mobile: true },
              { id: 'updated', header: t('studio.col.updated'), value: (row) => row.updatedAt, render: (row) => formatDateTime(t, row.updatedAt, props.timeZone), desktopOnly: true },
            ]}
          />
        )}
      </Card>
      <SideSheet
        open={open}
        onClose={() => setOpen(false)}
        title={t('studio.write.title')}
        description={t('studio.write.text')}
        icon="ai"
        size="lg"
        footer={
          <>
            <Button onClick={() => setOpen(false)}>{t('studio.cancel')}</Button>
            <Button variant="primary" icon="ai" loading={busy} onClick={() => void write()}>
              {t('studio.write.submit')}
            </Button>
          </>
        }
      >
        <div className="studio-form">
          <SelectField label={t('studio.col.brand')} value={brandId} error={errors.brandId} onChange={(event) => setBrandId(event.target.value)} options={overview.brands.map((brand) => ({ value: brand.id, label: brand.name }))} />
          <SelectField label={t('studio.col.kind')} value={kind} error={errors.kind} onChange={(event) => setKind(event.target.value as PieceKind)} options={overview.kinds.map((value) => ({ value, label: t(kindKey(value)) }))} />
          <SelectField label={t('studio.col.language')} value={language} error={errors.language} onChange={(event) => setLanguage(event.target.value)} options={overview.languages.map((value) => ({ value, label: LANGUAGE_NATIVE[value] ?? value }))} help={t('studio.write.languageHelp')} />
          {field('goal')}
          {field('audience')}
          {field('offer')}
          {field('keyPoints', true)}
          {field('tone')}
          {failed && (
            <div className="studio-failed" role="alert">
              <p>{t('studio.write.failed')}</p>
              <ul className="studio-list">
                {failed.reasons.map((reason, index) => (
                  <li key={index}>
                    <bdi>{reason.message ?? t(reason.field ? problemCodeKey(reason.code) : violationKey(reason.code), { term: reason.term ?? '', field: reason.field ?? '' })}</bdi>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </SideSheet>
    </div>
  );
}
