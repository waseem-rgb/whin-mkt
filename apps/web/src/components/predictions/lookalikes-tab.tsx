'use client';

import { Button, Card, DataGrid, EmptyState, FactList, Modal, SelectField, StatusChip, TextField, useToast } from '@whinora/whin-ui';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDate } from '@/i18n/dates';
import { formatNumber, type Grouping } from '@/i18n/format';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';
import { type Lookalike, type LookalikeDetail, type LookalikeSignal, percent, type PredictionsOverview } from '@/lib/predictions';

type Named = { id: string; name: string };
type SeedChoice = 'top10' | 'top20' | 'list' | 'segment';

/**
 * M24-03: lookalike audiences — the people most like a seed (top customers by lifetime value, or a
 * list or segment), saved as a list, with what made them alike and how well a held-out quarter
 * of the seed was found. Needs segments:edit and scores:view (checked in the API).
 */
export function LookalikesTab(props: { overview: PredictionsOverview; timeZone: string; grouping: Grouping }) {
  const { t } = useI18n();
  const toast = useToast();
  const [items, setItems] = useState<Lookalike[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [creating, setCreating] = useState(false);
  const [open, setOpen] = useState<LookalikeDetail | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    const result = await api<{ items: Lookalike[] }>('/v1/predictions/lookalikes');
    if (!result.ok) return setFailed(true);
    setItems(result.data.items);
  }, []);
  useEffect(() => void load(), [load]);

  const signal = (one: LookalikeSignal) => t(`predict.lookalike.signal.${one.direction}` as MessageKey, { feature: t(`autopilot.featureName.${one.feature}` as MessageKey) });
  const n = (value: number, digits = 0) => <bdi className="num">{formatNumber(value, props.grouping, digits)}</bdi>;
  const seedText = (row: Lookalike) =>
    row.seed.kind === 'top_clv' ? t('predict.lookalike.seedTop', { share: percent(row.seed.share) }) : t(`predict.lookalike.seed.${row.seed.kind}` as MessageKey, { name: row.seed.name ?? '' });

  async function show(id: string) {
    const result = await api<LookalikeDetail>(`/v1/predictions/lookalikes/${id}`);
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message });
    setOpen(result.data);
  }

  async function refresh(id: string) {
    setBusy(id);
    const result = await api<LookalikeDetail>(`/v1/predictions/lookalikes/${id}/refresh`, { method: 'POST', body: {} });
    setBusy(null);
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message });
    toast.show({ tone: 'success', message: t('predict.lookalike.refreshed') });
    if (open?.id === id) setOpen(result.data);
    void load();
  }

  async function remove(id: string) {
    setBusy(id);
    const result = await api<null>(`/v1/predictions/lookalikes/${id}`, { method: 'DELETE' });
    setBusy(null);
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message });
    toast.show({ tone: 'success', message: t('predict.lookalike.deleted') });
    setOpen(null);
    void load();
  }

  return (
    <div className="predict-stack">
      <Card
        title={t('predict.lookalike.title')}
        titleAs="h2"
        icon="customers"
        actions={
          <Button variant="primary" icon="add" onClick={() => setCreating(true)}>
            {t('predict.lookalike.new')}
          </Button>
        }
      >
        <p className="muted">{t('predict.lookalike.about')}</p>
        {failed && <p role="alert">{t('predict.loadFailed')}</p>}
        {items && items.length === 0 && <EmptyState title={t('predict.lookalike.none')} text={t('predict.lookalike.noneText')} />}
        {items && items.length > 0 && (
          <DataGrid
            label={t('predict.lookalike.title')}
            rows={items}
            rowKey={(row) => row.id}
            columns={[
              { id: 'name', header: t('predict.col.name'), value: (row) => row.name, render: (row) => <Link href={`/audience/lists/${row.listId}`}><bdi>{row.name}</bdi></Link>, mobile: 'title' },
              { id: 'seed', header: t('predict.lookalike.seedCol'), value: (row) => seedText(row), render: (row) => <bdi>{seedText(row)}</bdi>, mobile: 'subtitle' },
              { id: 'members', header: t('predict.lookalike.members'), value: (row) => row.members, render: (row) => n(row.members), align: 'end', mobile: true },
              {
                id: 'lift',
                header: t('predict.lookalike.lift'),
                value: (row) => row.metrics.lift ?? 0,
                render: (row) => (row.metrics.lift === null ? t('predict.lookalike.noLift') : t('predict.lookalike.liftText', { lift: formatNumber(row.metrics.lift, props.grouping, 1) })),
                align: 'end',
                desktopOnly: true,
              },
              { id: 'refreshed', header: t('predict.lookalike.refreshedAt'), value: (row) => row.refreshedAt, render: (row) => formatDate(t, row.refreshedAt, props.timeZone), desktopOnly: true },
              {
                id: 'actions',
                header: t('predict.col.actions'),
                value: () => '',
                render: (row) => (
                  <span className="predict-inline">
                    <Button size="sm" onClick={() => void show(row.id)}>
                      {t('predict.lookalike.open')}
                    </Button>
                    <Button size="sm" icon="refresh" loading={busy === row.id} onClick={() => void refresh(row.id)}>
                      {t('predict.lookalike.refresh')}
                    </Button>
                  </span>
                ),
              },
            ]}
          />
        )}
      </Card>
      {open && (
        <Card title={open.name} titleAs="h2" icon="customers" actions={<Button variant="danger" loading={busy === open.id} onClick={() => void remove(open.id)}>{t('predict.lookalike.delete')}</Button>}>
          <FactList
            facts={[
              { id: 'seed', label: t('predict.lookalike.seedCol'), value: t('predict.lookalike.seedText', { seed: seedText(open), people: open.metrics.seed }) },
              { id: 'pool', label: t('predict.lookalike.pool'), value: t('predict.lookalike.poolText', { candidates: open.metrics.candidates, size: open.metrics.size }) },
              { id: 'signals', label: t('predict.lookalike.signals'), value: open.metrics.signals.length ? open.metrics.signals.map(signal).join(' · ') : t('predict.lookalike.noSignals') },
              {
                id: 'holdout',
                label: t('predict.holdout.title'),
                value:
                  open.metrics.lift === null
                    ? t('predict.lookalike.noLift')
                    : t('predict.lookalike.holdoutText', { heldOut: open.metrics.heldOut, found: open.metrics.foundInAudience, recall: percent(open.metrics.recall), chance: percent(open.metrics.chance), lift: formatNumber(open.metrics.lift, props.grouping, 1) }),
              },
            ]}
          />
          {open.top && open.top.length > 0 && (
            <DataGrid
              label={t('predict.lookalike.top')}
              rows={open.top}
              rowKey={(row) => row.id}
              columns={[
                { id: 'rank', header: t('predict.lookalike.rank'), value: (row) => row.rank, render: (row) => n(row.rank), align: 'end', desktopOnly: true },
                { id: 'name', header: t('predict.col.name'), value: (row) => row.name ?? '', render: (row) => <Link href={`/audience/${row.id}`}><bdi>{row.name ?? t('predict.noName')}</bdi></Link>, mobile: 'title' },
                { id: 'similarity', header: t('predict.lookalike.similarity'), value: (row) => row.similarity, render: (row) => <StatusChip tone="info">{t('predict.percentText', { value: percent(row.similarity) })}</StatusChip>, align: 'end', mobile: true },
                { id: 'why', header: t('predict.lookalike.why'), value: (row) => row.reasons.length, render: (row) => (row.reasons.length ? row.reasons.map(signal).join(' · ') : t('predict.lookalike.overall')), mobile: 'subtitle' },
              ]}
            />
          )}
        </Card>
      )}
      {creating && (
        <CreateLookalike
          clvReady={props.overview.models.clv?.outcome === 'fitted'}
          onClose={() => setCreating(false)}
          onCreated={(detail) => {
            setCreating(false);
            setOpen(detail);
            toast.show({ tone: 'success', message: t('predict.lookalike.created') });
            void load();
          }}
        />
      )}
    </div>
  );
}

function CreateLookalike(props: { clvReady: boolean; onClose: () => void; onCreated: (detail: LookalikeDetail) => void }) {
  const { t } = useI18n();
  const [choice, setChoice] = useState<SeedChoice>(props.clvReady ? 'top10' : 'list');
  const [lists, setLists] = useState<Named[]>([]);
  const [segments, setSegments] = useState<Named[]>([]);
  const [seedId, setSeedId] = useState('');
  const [name, setName] = useState('');
  const [size, setSize] = useState('1000');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    void api<{ items: Named[] }>('/v1/lists').then((result) => result.ok && setLists(result.data.items));
    void api<{ items: Named[] }>('/v1/segments').then((result) => result.ok && setSegments(result.data.items));
  }, []);

  const pickable = choice === 'list' ? lists : choice === 'segment' ? segments : [];
  const sizeNumber = Number(size);
  const ready = name.trim() && Number.isInteger(sizeNumber) && sizeNumber >= 1 && sizeNumber <= 5000 && (choice === 'top10' || choice === 'top20' || seedId);

  async function create() {
    setBusy(true);
    setProblem(null);
    const seed = choice === 'top10' ? { kind: 'top_clv', share: 0.1 } : choice === 'top20' ? { kind: 'top_clv', share: 0.2 } : { kind: choice, id: seedId };
    const result = await api<LookalikeDetail>('/v1/predictions/lookalikes', { method: 'POST', body: { name: name.trim(), seed, size: sizeNumber } });
    setBusy(false);
    if (!result.ok) return setProblem(result.problem.fields[0]?.message ?? result.problem.message);
    props.onCreated(result.data);
  }

  return (
    <Modal
      open
      onClose={props.onClose}
      title={t('predict.lookalike.new')}
      description={t('predict.lookalike.newText')}
      footer={
        <>
          <Button onClick={props.onClose}>{t('predict.cancel')}</Button>
          <Button variant="primary" loading={busy} disabled={!ready} onClick={() => void create()}>
            {t('predict.lookalike.create')}
          </Button>
        </>
      }
    >
      <div className="predict-stack">
        <SelectField
          label={t('predict.lookalike.seedCol')}
          value={choice}
          required
          options={[
            { value: 'top10', label: t('predict.lookalike.choice.top10'), disabled: !props.clvReady },
            { value: 'top20', label: t('predict.lookalike.choice.top20'), disabled: !props.clvReady },
            { value: 'list', label: t('predict.lookalike.choice.list') },
            { value: 'segment', label: t('predict.lookalike.choice.segment') },
          ]}
          onChange={(event) => (setChoice(event.target.value as SeedChoice), setSeedId(''))}
        />
        {!props.clvReady && <p className="muted">{t('predict.lookalike.needsClv')}</p>}
        {(choice === 'list' || choice === 'segment') && (
          <SelectField
            label={t(`predict.lookalike.choice.${choice}` as MessageKey)}
            value={seedId}
            required
            placeholder={t('predict.lookalike.pick')}
            options={pickable.map((one) => ({ value: one.id, label: one.name }))}
            onChange={(event) => setSeedId(event.target.value)}
          />
        )}
        <TextField label={t('predict.lookalike.name')} value={name} required maxLength={200} onChange={(event) => setName(event.target.value)} />
        <TextField label={t('predict.lookalike.size')} help={t('predict.lookalike.sizeHelp')} value={size} required inputMode="numeric" onChange={(event) => setSize(event.target.value.replace(/\D/g, ''))} />
        {problem && (
          <p role="alert" className="field-error">
            {problem}
          </p>
        )}
      </div>
    </Modal>
  );
}
