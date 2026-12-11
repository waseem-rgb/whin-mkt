'use client';

import { Breadcrumbs, Button, Card, Chip, FactList, HistoryList, PageHeader, StatusChip, TextField, useToast } from '@whinora/whin-ui';
import { AiChip } from '@whinora/whin-ui/mkt';
import Link from 'next/link';
import { type ReactNode, useState } from 'react';
import { ContentNav } from '@/components/content/content-nav';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { api, fieldErrors, type ApiProblem } from '@/lib/api-client';
import { kindKey, LANGUAGE_NATIVE, type PieceDetail, productOf, STATUS_TONE, statusKey, type StudioOverview } from '@/lib/studio';
import { PieceChecksList } from './piece-checks';
import { PieceFields } from './piece-fields';

/**
 * M23-01: one studio piece — its fields in its own language, the checks, the AI chip of an AI
 * draft, Save (a new version), Mark ready, Archive / Restore and the versions.
 */
export function PieceEditor(props: { piece: PieceDetail; overview: StudioOverview; timeZone: string; extra?: ReactNode }) {
  const { t } = useI18n();
  const toast = useToast();
  const [piece, setPiece] = useState(props.piece);
  const [body, setBody] = useState(props.piece.body);
  const [name, setName] = useState(props.piece.name);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const dirty = JSON.stringify(body) !== JSON.stringify(piece.body) || name !== piece.name;
  const product = productOf(piece);

  async function act(key: string, path: string, method: 'POST' | 'PUT', payload: unknown, done: string) {
    setBusy(key);
    setProblem(null);
    const result = await api<PieceDetail>(path, { method, body: payload });
    setBusy(null);
    if (!result.ok) {
      setProblem(result.problem);
      return toast.show({ tone: 'error', message: result.problem.message });
    }
    const fresh = await api<PieceDetail>(`/v1/studio/pieces/${piece.id}`);
    const next = fresh.ok ? fresh.data : { ...piece, ...result.data };
    setPiece(next);
    setBody(next.body);
    setName(next.name);
    toast.show({ tone: 'success', message: t(done as MessageKey) });
  }

  const ai = piece.ai;
  return (
    <div className="studio-page">
      <ContentNav />
      <Breadcrumbs linkAs={Link} items={[{ label: t('studio.title'), href: '/content/studio' }, { label: piece.name }]} />
      <PageHeader title={piece.name} subtitle={t(kindKey(piece.kind))} />
      <div className="studio-inline">
        <StatusChip tone={STATUS_TONE[piece.status]}>{t(statusKey(piece.status))}</StatusChip>
        {ai && <Chip icon="ai">{t('studio.ai.marker')}</Chip>}
        <Chip>
          <bdi lang={piece.language}>{LANGUAGE_NATIVE[piece.language] ?? piece.language}</bdi>
        </Chip>
        <span className="studio-muted">{t('studio.piece.version', { version: piece.version, at: formatDateTime(t, piece.updatedAt, props.timeZone), by: piece.updatedBy || piece.createdBy })}</span>
      </div>
      {ai && ai.review === 'proposed' && (
        <AiChip
          title={t('studio.ai.chip')}
          confidence={ai.confidence}
          reasons={ai.reasons}
          labels={{ level: { high: t('copilot.chip.level.high'), medium: t('copilot.chip.level.medium'), low: t('copilot.chip.level.low') }, why: t('copilot.chip.why'), accept: t('studio.ai.accept'), dismiss: t('copilot.chip.dismiss') }}
          busy={busy === 'ai'}
          onAccept={piece.can.decideAi ? () => void act('ai', `/v1/studio/pieces/${piece.id}/ai`, 'POST', { decision: 'accepted' }, 'studio.ai.accepted') : undefined}
          onDismiss={piece.can.decideAi ? () => void act('ai', `/v1/studio/pieces/${piece.id}/ai`, 'POST', { decision: 'dismissed' }, 'studio.ai.dismissed') : undefined}
        >
          <p className="studio-muted">{t('studio.ai.chipText')}</p>
        </AiChip>
      )}
      {props.extra}
      <div className="studio-detail">
        <Card title={t('studio.piece.content')} titleAs="h2">
          <TextField label={t('studio.col.name')} value={name} onChange={(event) => setName(event.target.value)} readOnly={!piece.can.edit} error={fieldErrors(problem).name} />
          <PieceFields kind={piece.kind} body={body} onChange={setBody} language={piece.language} direction={piece.direction} readOnly={!piece.can.edit} callsToAction={props.overview.callsToAction} errors={{}} />
          <div className="studio-actions">
            {piece.can.edit && (
              <Button variant="primary" icon="save" disabled={!dirty} loading={busy === 'save'} onClick={() => void act('save', `/v1/studio/pieces/${piece.id}`, 'PUT', { name, body, version: piece.version }, 'studio.piece.saved')}>
                {t('studio.piece.save')}
              </Button>
            )}
            {piece.can.ready && (
              <Button icon="check" disabled={dirty} loading={busy === 'ready'} onClick={() => void act('ready', `/v1/studio/pieces/${piece.id}/ready`, 'POST', {}, 'studio.piece.readyDone')}>
                {t('studio.piece.ready')}
              </Button>
            )}
            {piece.status === 'ready' && piece.can.archive && (
              <Button icon="edit" loading={busy === 'draft'} onClick={() => void act('draft', `/v1/studio/pieces/${piece.id}/draft`, 'POST', {}, 'studio.piece.backToDraftDone')}>
                {t('studio.piece.backToDraft')}
              </Button>
            )}
            {piece.can.archive && (
              <Button variant="tertiary" icon="delete" loading={busy === 'archive'} onClick={() => void act('archive', `/v1/studio/pieces/${piece.id}/archive`, 'POST', {}, 'studio.piece.archived')}>
                {t('studio.piece.archive')}
              </Button>
            )}
            {piece.can.restore && (
              <Button icon="undo" loading={busy === 'restore'} onClick={() => void act('restore', `/v1/studio/pieces/${piece.id}/restore`, 'POST', {}, 'studio.piece.restored')}>
                {t('studio.piece.restore')}
              </Button>
            )}
          </div>
          {dirty && <p className="studio-muted">{t('studio.piece.unsaved')}</p>}
        </Card>
        <div className="studio-stack">
          <Card title={t('studio.checks.title')} titleAs="h2" icon="check">
            <PieceChecksList checks={piece.checks} />
          </Card>
          <Card title={t('studio.piece.about')} titleAs="h2">
            <FactList
              facts={[
                { id: 'brand', label: t('studio.col.brand'), value: piece.brandName },
                { id: 'kind', label: t('studio.col.kind'), value: t(kindKey(piece.kind)) },
                ...(product ? [{ id: 'product', label: t('studio.products.linked'), value: <bdi>{product.name}</bdi> }, { id: 'source', label: t('studio.col.source'), value: product.source === 'store' ? (product.store ?? '') : t('studio.products.fromCatalogue') }] : []),
                { id: 'created', label: t('studio.piece.created'), value: formatDateTime(t, piece.createdAt, props.timeZone) },
              ]}
            />
          </Card>
          <Card title={t('studio.piece.versions')} titleAs="h2">
            <HistoryList
              entries={piece.versions.map((version) => ({
                id: String(version.version),
                who: version.madeBy === 'ai' ? t('studio.piece.byAi') : version.by,
                what: t('studio.piece.versionLine', { version: version.version }),
                when: formatDateTime(t, version.at, props.timeZone),
              }))}
            />
          </Card>
        </div>
      </div>
    </div>
  );
}
