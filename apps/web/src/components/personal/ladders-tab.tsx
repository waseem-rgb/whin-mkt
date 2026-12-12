'use client';

import { Button, Card, DataGrid, EmptyState, type GridColumn, SelectField, StatusChip, TextField, useToast } from '@whinora/whin-ui';
import { useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { useI18n } from '@/i18n/i18n-provider';
import { type ApiProblem, api, fieldErrors } from '@/lib/api-client';
import { type Ladder, type LadderResults, type LadderTry, NEXT_STATUS, type PersonalOptions, STATUS_TONE } from '@/lib/personal';

type Draft = { brandId: string; slot: string; name: string; levels: string; codes: Record<string, string>; defaultLevel: string; explorePct: string; tolerancePct: string; holdoutPct: string };
const blank = (brandId: string): Draft => ({ brandId, slot: '', name: '', levels: '0, 5, 10, 15', codes: {}, defaultLevel: '0', explorePct: '20', tolerancePct: '90', holdoutPct: '10' });
const toDraft = (ladder: Ladder): Draft => ({ brandId: ladder.brandId, slot: ladder.slot, name: ladder.name, levels: ladder.levels.join(', '), codes: ladder.codes, defaultLevel: String(ladder.defaultLevel), explorePct: String(ladder.explorePct), tolerancePct: String(ladder.tolerancePct), holdoutPct: String(ladder.holdoutPct) });
const levelsOf = (text: string) => text.split(/[,\s]+/).filter(Boolean).map(Number);
const points = (value: number) => `${Math.round(value * 1000) / 10}`;

/** M26-05: the smallest discount that still converts, per discount-sensitivity band. */
export function LaddersTab(props: { items: Ladder[]; options: PersonalOptions }) {
  const { t } = useI18n();
  const toast = useToast();
  const [items, setItems] = useState(props.items);
  const [editing, setEditing] = useState<{ id: string | null; draft: Draft } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const [results, setResults] = useState<LadderResults | null>(null);
  const [trying, setTrying] = useState<{ ladder: Ladder; contact: string; answer: LadderTry | null; problem: ApiProblem | null } | null>(null);
  const errors = fieldErrors(problem);
  const canEdit = props.options.can.edit;

  function replace(ladder: Ladder) {
    setItems((list) => {
      if (ladder.status === 'archived') return list.filter((item) => item.id !== ladder.id);
      const known = list.some((item) => item.id === ladder.id);
      return known ? list.map((item) => (item.id === ladder.id ? ladder : item)) : [ladder].concat(list);
    });
  }

  async function save() {
    if (!editing) return;
    const draft = editing.draft;
    setBusy('save');
    setProblem(null);
    const body = {
      ...(editing.id ? {} : { brandId: draft.brandId, slot: draft.slot }),
      name: draft.name,
      levels: levelsOf(draft.levels),
      codes: draft.codes,
      defaultLevel: Number(draft.defaultLevel),
      explorePct: Number(draft.explorePct),
      tolerancePct: Number(draft.tolerancePct),
      holdoutPct: Number(draft.holdoutPct),
    };
    const result = await api<Ladder>(editing.id ? `/v1/personal/ladders/${editing.id}` : '/v1/personal/ladders', { method: editing.id ? 'PUT' : 'POST', body });
    setBusy(null);
    if (!result.ok) {
      setProblem(result.problem);
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    replace(result.data);
    setEditing(null);
    toast.show({ tone: 'success', message: t('personal.saved') });
  }

  async function move(ladder: Ladder, status: Exclude<Ladder['status'], 'draft'>) {
    setBusy(`${ladder.id}:${status}`);
    const result = await api<Ladder>(`/v1/personal/ladders/${ladder.id}/status`, { method: 'POST', body: { status } });
    setBusy(null);
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message });
    replace(result.data);
  }

  async function showResults(ladder: Ladder) {
    setBusy(`results:${ladder.id}`);
    const result = await api<LadderResults>(`/v1/personal/ladders/${ladder.id}/results`);
    setBusy(null);
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message });
    setResults(result.data);
  }

  async function tryNow() {
    if (!trying) return;
    setBusy('try');
    const result = await api<LadderTry>(`/v1/personal/ladders/${trying.ladder.id}/try?contact=${encodeURIComponent(trying.contact)}`);
    setBusy(null);
    setTrying({ ...trying, answer: result.ok ? result.data : null, problem: result.ok ? null : result.problem });
  }

  const columns: GridColumn<Ladder>[] = [
    { id: 'name', header: t('personal.col.name'), value: (row) => row.name, mobile: 'title', pinned: true },
    { id: 'variable', header: t('personal.col.variable'), value: (row) => row.variable, render: (row) => <span className="personal-code">{row.variable}</span>, desktopOnly: true },
    { id: 'levels', header: t('personal.ladder.levels'), value: (row) => row.levels.join(' '), render: (row) => row.levels.map((level) => `${level}%`).join(' · ') },
    { id: 'shares', header: t('personal.ladder.shares'), value: (row) => row.holdoutPct, render: (row) => t('personal.ladder.sharesValue', { holdout: row.holdoutPct, explore: row.explorePct, tolerance: row.tolerancePct }), desktopOnly: true },
    { id: 'status', header: t('personal.col.status'), value: (row) => row.status, render: (row) => <StatusChip tone={STATUS_TONE[row.status]}>{t(`personal.status.${row.status}` as MessageKey)}</StatusChip>, mobile: 'subtitle' },
    {
      id: 'actions',
      header: t('personal.col.actions'),
      render: (row) => (
        <span className="personal-actions">
          <Button size="sm" variant="outline" loading={busy === `results:${row.id}`} onClick={() => void showResults(row)}>
            {t('personal.ladder.results')}
          </Button>
          {props.options.can.preview && (
            <Button size="sm" variant="tertiary" onClick={() => setTrying({ ladder: row, contact: '', answer: null, problem: null })}>
              {t('personal.offers.try')}
            </Button>
          )}
          {canEdit && (
            <Button size="sm" variant="tertiary" onClick={() => setEditing({ id: row.id, draft: toDraft(row) })}>
              {t('personal.edit')}
            </Button>
          )}
          {canEdit &&
            NEXT_STATUS[row.status].map((status) => (
              <Button key={status} size="sm" variant="outline" loading={busy === `${row.id}:${status}`} onClick={() => void move(row, status)}>
                {t(`personal.to.${status}` as MessageKey)}
              </Button>
            ))}
        </span>
      ),
    },
  ];

  const draft = editing?.draft;
  const set = (change: Partial<Draft>) => setEditing((current) => (current ? { ...current, draft: { ...current.draft, ...change } } : current));
  const draftLevels = draft ? levelsOf(draft.levels).filter((level) => Number.isInteger(level)) : [];
  return (
    <div className="personal-stack">
      <Card
        title={t('personal.ladder.title')}
        titleAs="h2"
        actions={
          canEdit && !editing && props.options.brands.length > 0 ? (
            <Button variant="primary" onClick={() => setEditing({ id: null, draft: blank(props.options.brands[0]!.id) })}>
              {t('personal.ladder.new')}
            </Button>
          ) : undefined
        }
      >
        <p className="personal-muted">{t('personal.ladder.intro')}</p>
        {items.length === 0 ? <EmptyState title={t('personal.ladder.empty')} text={t('personal.ladder.emptyText')} /> : <DataGrid label={t('personal.ladder.title')} columns={columns} rows={items} rowKey={(row) => row.id} total={items.length} />}
      </Card>

      {results && (
        <Card title={t('personal.ladder.resultsTitle', { name: results.ladder.name })} titleAs="h2" actions={<Button size="sm" variant="tertiary" onClick={() => setResults(null)}>{t('personal.close')}</Button>}>
          <p className="personal-muted">{t('personal.ladder.resultsAbout', { n: results.minPerLevel })}</p>
          {results.bands.map((band) => (
            <section key={band.band} className="personal-version">
              <h3>
                {t(`personal.ladder.band.${band.band}` as MessageKey)}{' '}
                {band.status === 'chosen' ? <StatusChip tone="success">{t('personal.ladder.chosen', { level: band.chosen ?? 0 })}</StatusChip> : <StatusChip tone="warning">{t('personal.offers.stillLearning')}</StatusChip>}
              </h3>
              <ul className="personal-list">
                {band.levels.map((level) => (
                  <li key={level.level}>
                    {t('personal.ladder.levelLine', { level: level.level, people: level.people, bought: level.bought, rate: level.rate === null ? '–' : `${points(level.rate)}%` })}
                    {level.uplift && <span className="personal-muted"> · {t('personal.ladder.uplift', { diff: points(level.uplift.diff), low: points(level.uplift.low), high: points(level.uplift.high) })}</span>}
                  </li>
                ))}
              </ul>
              {band.holdout && <p className="personal-muted">{t('personal.ladder.holdoutLine', { people: band.holdout.people, bought: band.holdout.bought, rate: band.holdout.rate === null ? '–' : `${points(band.holdout.rate)}%` })}</p>}
              {band.status === 'learning' ? (
                <p className="personal-muted">{t('personal.ladder.missing', { levels: band.missing.map((item) => t('personal.ladder.missingOne', { level: item.level, have: item.have, need: item.need })).join('; ') })}</p>
              ) : (
                band.savedPoints !== null && <p>{t('personal.ladder.saved', { n: band.savedPoints })}</p>
              )}
            </section>
          ))}
        </Card>
      )}

      {trying && (
        <Card title={t('personal.ladder.tryTitle', { name: trying.ladder.name })} titleAs="h2">
          <div className="personal-form">
            <div className="personal-row">
              <TextField label={t('personal.preview.contact')} value={trying.contact} onChange={(event) => setTrying({ ...trying, contact: event.target.value })} error={trying.problem ? trying.problem.message : undefined} />
            </div>
            <div className="personal-actions">
              <Button variant="tertiary" onClick={() => setTrying(null)}>
                {t('personal.close')}
              </Button>
              <Button variant="primary" loading={busy === 'try'} disabled={!trying.contact.trim()} onClick={() => void tryNow()}>
                {t('personal.preview.run')}
              </Button>
            </div>
            {trying.answer && (
              <div className="personal-version" aria-live="polite">
                <p>
                  <strong>{t('personal.ladder.gets', { level: trying.answer.level })}</strong> <StatusChip tone={trying.answer.arm === 'personal' ? 'success' : 'neutral'}>{t(`personal.arm.${trying.answer.arm}` as MessageKey)}</StatusChip>
                </p>
                <p className="personal-muted">{t(`personal.ladder.how.${trying.answer.how}` as MessageKey, { band: t(`personal.ladder.band.${trying.answer.band}` as MessageKey) })}</p>
                {trying.answer.code && <p>{t('personal.ladder.codeIs', { code: trying.answer.code })}</p>}
              </div>
            )}
          </div>
        </Card>
      )}

      {editing && draft && (
        <Card title={editing.id ? t('personal.ladder.editTitle') : t('personal.ladder.new')} titleAs="h2">
          <div className="personal-form">
            <div className="personal-row">
              {!editing.id && <SelectField label={t('personal.col.brand')} value={draft.brandId} onChange={(event) => set({ brandId: event.target.value })} options={props.options.brands.map((brand) => ({ value: brand.id, label: brand.name }))} error={errors.brandId} />}
              {!editing.id && <TextField label={t('personal.offer.slot')} help={t('personal.ladder.slotHint')} value={draft.slot} maxLength={30} onChange={(event) => set({ slot: event.target.value.toLowerCase() })} error={errors.slot} />}
              <TextField label={t('personal.col.name')} value={draft.name} maxLength={120} onChange={(event) => set({ name: event.target.value })} error={errors.name} />
              <TextField label={t('personal.ladder.levels')} help={t('personal.ladder.levelsHint')} value={draft.levels} onChange={(event) => set({ levels: event.target.value })} error={errors.levels} />
            </div>
            <div className="personal-row">
              <TextField type="number" min={5} max={100} label={t('personal.ladder.explore')} value={draft.explorePct} onChange={(event) => set({ explorePct: event.target.value })} error={errors.explorePct} />
              <TextField type="number" min={50} max={100} label={t('personal.ladder.tolerance')} help={t('personal.ladder.toleranceHint')} value={draft.tolerancePct} onChange={(event) => set({ tolerancePct: event.target.value })} error={errors.tolerancePct} />
              <TextField type="number" min={5} max={50} label={t('personal.ladder.holdout')} value={draft.holdoutPct} onChange={(event) => set({ holdoutPct: event.target.value })} error={errors.holdoutPct} />
              <SelectField label={t('personal.ladder.default')} help={t('personal.ladder.defaultHint')} value={draft.defaultLevel} onChange={(event) => set({ defaultLevel: event.target.value })} options={draftLevels.map((level) => ({ value: String(level), label: `${level}%` }))} error={errors.defaultLevel} />
            </div>
            <div className="personal-row">
              {draftLevels
                .filter((level) => level > 0)
                .map((level) => (
                  <TextField key={level} label={t('personal.ladder.codeFor', { level })} value={draft.codes[String(level)] ?? ''} maxLength={40} onChange={(event) => set({ codes: { ...draft.codes, [String(level)]: event.target.value } })} error={errors[`codes.${level}`]} />
                ))}
            </div>
            <div className="personal-actions">
              <Button variant="tertiary" onClick={() => setEditing(null)}>
                {t('personal.cancel')}
              </Button>
              <Button variant="primary" loading={busy === 'save'} onClick={() => void save()}>
                {t('personal.save')}
              </Button>
            </div>
          </div>
        </Card>
      )}
    </div>
  );
}
