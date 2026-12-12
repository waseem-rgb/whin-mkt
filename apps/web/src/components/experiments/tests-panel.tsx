'use client';

import { Button, CheckboxField, DataGrid, EmptyState, ErrorState, FactList, SelectField, SideSheet, Skeleton, StatusChip, TextField, useToast } from '@whinora/whin-ui';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { useI18n } from '@/i18n/i18n-provider';
import { type ApiProblem, api, fieldErrors } from '@/lib/api-client';
import { type AbSummary, type Assessment, choicesOf, type TestIdea, type ExperimentTest, groupOf, keyPart, type Method, METHODS, type TestKind, TEST_KINDS, type TestOptions, type TestsPage } from '@/lib/experiments';
import { AssessmentView } from './assessment-view';
import { BanditSteps } from './bandit-steps';
import { TestIdeasButton } from './test-ideas';

const STATUS_TONE = { draft: 'neutral', scheduled: 'info', running: 'info', needs_decision: 'warning', completed: 'success', stopped: 'neutral', cancelled: 'neutral' } as const;
const pct = (value: number | null) => (value === null ? '–' : `${(Math.round(value * 1000) / 10).toFixed(1)}%`);

/** One row of the list: an A/B (or multivariate) test of a campaign, or a journey, page or offer test. */
type Row = { id: string; kind: 'ab' | TestKind; name: string; where: string; status: string; method: Method; assessment: Assessment | null; href: string | null; test: ExperimentTest | null; ab: AbSummary | null };

/** M27-02: every test of the company, and journey, page and offer tests made here. */
export function TestsPanel() {
  const { t, locale } = useI18n();
  const [page, setPage] = useState<TestsPage | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState<ExperimentTest | 'new' | null>(null);
  // M27-06: "Use this idea" opens a new Draft with the idea's kind and name.
  const [preset, setPreset] = useState<{ kind: TestKind; name: string } | null>(null);
  const number = (value: number) => new Intl.NumberFormat(locale).format(value);

  const load = useCallback(async () => {
    const answer = await api<TestsPage>('/v1/experiments/tests');
    if (!answer.ok) return setFailed(true);
    setFailed(false);
    setPage(answer.data);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  if (failed) return <ErrorState title={t('experiments.loadFailed')} />;
  if (!page) return <Skeleton lines={4} />;
  const rows: Row[] = [
    ...page.items.map((test) => ({ id: test.id, kind: test.kind, name: test.name, where: test.arms.map((arm) => `${arm.label}: ${arm.name}`).join(' · '), status: test.status, method: test.method, assessment: test.assessment, href: null, test, ab: null })),
    ...page.abTests.map((ab) => ({ id: ab.id, kind: 'ab' as const, name: ab.name, where: ab.campaignName, status: ab.status, method: ab.method, assessment: ab.assessment, href: `/campaigns/${ab.campaignId}?tab=abTests`, test: null, ab })),
  ];
  const kindText = (row: Row) => (row.kind === 'ab' ? t(row.ab?.variable === 'multivariate' ? 'experiments.kind.multivariate' : 'experiments.kind.ab', { n: String(row.ab?.cells ?? 2) }) : t(`experiments.kind.${row.kind}` as MessageKey));
  return (
    <div className="experiments-stack">
      <div className="experiments-toolbar">
        <p className="experiments-muted">{t('experiments.tests.intro')}</p>
        {page.can.create && (
          <Button variant="primary" onClick={() => { setPreset(null); setOpen('new'); }}>
            {t('experiments.tests.new')}
          </Button>
        )}
      </div>
      {page.can.create && (
        <TestIdeasButton
          canUse={(idea: TestIdea) => idea.kind === 'journey' || idea.kind === 'page'}
          onUse={(idea: TestIdea) => {
            setPreset({ kind: idea.kind as TestKind, name: idea.hypothesis.slice(0, 120) });
            setOpen('new');
          }}
        />
      )}
      {rows.length === 0 ? (
        <EmptyState title={t('experiments.tests.emptyTitle')} text={t('experiments.tests.emptyText')} />
      ) : (
        <DataGrid
          label={t('experiments.tab.tests')}
          rows={rows}
          rowKey={(row) => `${row.kind}:${row.id}`}
          onRowOpen={(row) => (row.test ? setOpen(row.test) : row.href ? window.location.assign(row.href) : undefined)}
          columns={[
            { id: 'name', header: t('experiments.col.name'), value: (row) => row.name, render: (row) => (row.href ? <Link href={row.href}><bdi>{row.name}</bdi></Link> : <bdi>{row.name}</bdi>), mobile: 'title', sortable: true },
            { id: 'kind', header: t('experiments.col.kind'), value: kindText, mobile: 'subtitle', sortable: true },
            { id: 'where', header: t('experiments.col.where'), value: (row) => row.where, render: (row) => <bdi>{row.where}</bdi>, desktopOnly: true },
            { id: 'status', header: t('experiments.col.status'), value: (row) => row.status, render: (row) => <StatusChip tone={STATUS_TONE[row.status as keyof typeof STATUS_TONE] ?? 'neutral'}>{t(`experiments.status.${keyPart(row.status)}` as MessageKey)}</StatusChip>, mobile: true },
            {
              id: 'confidence',
              header: t('experiments.col.confidence'),
              value: (row) => row.assessment?.confidence ?? -1,
              render: (row) => <span className="experiments-number">{pct(row.assessment?.confidence ?? null)}</span>,
              sortable: true,
              align: 'end' as const,
            },
            { id: 'lift', header: t('experiments.col.lift'), value: (row) => row.assessment?.lift?.relative ?? 0, render: (row) => <span className="experiments-number">{row.assessment?.lift?.relative == null ? '–' : `${row.assessment.lift.relative > 0 ? '+' : ''}${pct(row.assessment.lift.relative)}`}</span>, desktopOnly: true, align: 'end' as const },
            { id: 'action', header: t('experiments.col.action'), value: (row) => (row.assessment ? t(`experiments.recShort.${keyPart(row.assessment.recommendation.code)}` as MessageKey) : '–') },
          ]}
        />
      )}
      {open && <TestSheet test={open === 'new' ? null : open} preset={open === 'new' ? preset : null} number={number} onClose={() => setOpen(null)} onChanged={(test) => { setOpen(test); void load(); }} />}
    </div>
  );
}

type Draft = { name: string; kind: TestKind; arms: string[]; method: Method; outcomeDays: string; bandit: boolean };

function TestSheet(props: { test: ExperimentTest | null; preset?: { kind: TestKind; name: string } | null; number: (value: number) => string; onClose: () => void; onChanged: (test: ExperimentTest) => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const test = props.test;
  const [options, setOptions] = useState<TestOptions | null>(null);
  const [draft, setDraft] = useState<Draft>(test ? { name: test.name, kind: test.kind, arms: test.arms.map((arm) => arm.ref), method: test.method, outcomeDays: String(test.outcomeDays), bandit: test.bandit } : { name: props.preset?.name ?? '', kind: props.preset?.kind ?? 'journey', arms: ['', ''], method: 'fixed', outcomeDays: '7', bandit: false });
  const [winner, setWinner] = useState(test?.assessment?.leader ?? test?.arms[0]?.label ?? 'A');
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const [busy, setBusy] = useState(false);
  const editing = !test || test.can.edit;
  const errors = fieldErrors(problem);

  useEffect(() => {
    if (editing) void api<TestOptions>('/v1/experiments/options').then((answer) => answer.ok && setOptions(answer.data));
  }, [editing]);

  const set = (change: Partial<Draft>) => setDraft((current) => ({ ...current, ...change }));
  async function call(path: string, method: 'POST' | 'PUT', body?: unknown, done?: MessageKey) {
    setBusy(true);
    const answer = await api<ExperimentTest>(path, { method, body });
    setBusy(false);
    if (!answer.ok) {
      setProblem(answer.problem);
      return;
    }
    setProblem(null);
    if (done) toast.show({ tone: 'success', message: t(done) });
    props.onChanged(answer.data);
  }
  const save = () => {
    const days = /^\d{1,2}$/.test(draft.outcomeDays.trim()) ? Number(draft.outcomeDays.trim()) : -1;
    const body = { name: draft.name, arms: draft.arms.filter(Boolean), method: draft.method, outcomeDays: days, bandit: draft.bandit };
    return test ? call(`/v1/experiments/tests/${test.id}`, 'PUT', body, 'experiments.tests.saved') : call('/v1/experiments/tests', 'POST', { ...body, kind: draft.kind }, 'experiments.tests.saved');
  };
  const choices = options ? choicesOf(options, draft.kind) : [];
  const group = options && draft.arms[0] ? groupOf(options, draft.kind, draft.arms[0]) : null;

  return (
    <SideSheet
      open
      onClose={props.onClose}
      title={test ? test.name : t('experiments.tests.new')}
      footer={(requestClose) => (
        <>
          <Button onClick={requestClose}>{t('experiments.close')}</Button>
          {editing && (
            <Button variant="primary" loading={busy} onClick={() => void save()}>
              {t('experiments.save')}
            </Button>
          )}
        </>
      )}
    >
      <div className="experiments-stack">
        {problem && !problem.fields.length && <p role="alert" className="experiments-alert">{problem.message}</p>}
        {test && (
          <FactList
            facts={[
              { id: 'kind', label: t('experiments.col.kind'), value: t(`experiments.kind.${test.kind}` as MessageKey) },
              { id: 'status', label: t('experiments.col.status'), value: <StatusChip tone={STATUS_TONE[test.status]}>{t(`experiments.status.${test.status}` as MessageKey)}</StatusChip> },
              { id: 'method', label: t('experiments.field.method'), value: test.bandit ? t('experiments.bandit.mode') : t(`experiments.method.${test.method}` as MessageKey) },
              { id: 'days', label: t('experiments.field.outcomeDays'), value: test.kind === 'page' ? t('experiments.tests.pageOutcome') : t('experiments.tests.days', { n: String(test.outcomeDays) }) },
              ...(test.winner ? [{ id: 'winner', label: t('experiments.tests.winner'), value: `${test.winner.label}${test.applied ? ` · ${t('experiments.tests.applied')}` : ''}` }] : []),
            ]}
          />
        )}
        {test && test.status !== 'draft' && (
          <table className="experiments-table">
            <caption className="experiments-muted">{t(test.kind === 'page' ? 'experiments.tests.figuresPage' : 'experiments.tests.figures')}</caption>
            <thead>
              <tr>
                <th scope="col">{t('experiments.col.arm')}</th>
                <th scope="col">{t(test.kind === 'page' ? 'experiments.col.visitors' : 'experiments.col.people')}</th>
                <th scope="col">{t(test.kind === 'page' ? 'experiments.col.answers' : 'experiments.col.buyers')}</th>
                <th scope="col">{t('experiments.col.rate')}</th>
              </tr>
            </thead>
            <tbody>
              {test.arms.map((arm) => (
                <tr key={arm.label}>
                  <th scope="row">
                    {arm.label} · <bdi>{arm.name}</bdi>
                  </th>
                  <td className="experiments-number">{props.number(arm.n)}</td>
                  <td className="experiments-number">{props.number(arm.x)}</td>
                  <td className="experiments-number">{pct(arm.rate)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {test?.assessment && <AssessmentView assessment={test.assessment} armName={(label) => `${label} · ${test.arms.find((arm) => arm.label === label)?.name ?? ''}`} bandit={test.bandit} />}
        {test?.banditSteps && <BanditSteps steps={test.banditSteps} labels={test.arms.map((arm) => arm.label)} />}
        {editing && (
          <>
            <TextField label={t('experiments.field.name')} value={draft.name} maxLength={120} required onChange={(e) => set({ name: e.target.value })} error={errors.name} />
            {!test && (
              <SelectField
                label={t('experiments.field.kind')}
                value={draft.kind}
                options={TEST_KINDS.map((kind) => ({ value: kind, label: t(`experiments.kind.${kind}` as MessageKey) }))}
                onChange={(e) => set({ kind: e.target.value as TestKind, arms: ['', ''] })}
                help={t(`experiments.kindHelp.${draft.kind}` as MessageKey)}
              />
            )}
            {draft.arms.map((ref, index) => (
              <SelectField
                key={index}
                label={t('experiments.field.arm', { label: 'ABCD'[index]! })}
                value={ref}
                required
                options={[{ value: '', label: t('experiments.field.choose') }, ...choices.filter((c) => index === 0 || !group || c.group === group).map((c) => ({ value: c.id, label: c.name }))]}
                onChange={(e) => set({ arms: draft.arms.map((value, i) => (i === index ? e.target.value : value)) })}
                error={index === 0 ? errors.arms : undefined}
              />
            ))}
            <div className="experiments-row">
              {draft.arms.length < 4 && <Button onClick={() => set({ arms: [...draft.arms, ''] })}>{t('experiments.tests.addArm')}</Button>}
              {draft.arms.length > 2 && <Button onClick={() => set({ arms: draft.arms.slice(0, -1) })}>{t('experiments.tests.removeArm')}</Button>}
            </div>
            <SelectField label={t('experiments.field.method')} value={draft.method} options={METHODS.map((m) => ({ value: m, label: t(`experiments.method.${m}` as MessageKey) }))} onChange={(e) => set({ method: e.target.value as Method })} help={t('experiments.methodHelp')} error={errors.method} />
            {draft.kind !== 'journey' && <CheckboxField label={t('experiments.bandit.toggle')} checked={draft.bandit} onChange={(e) => set({ bandit: e.target.checked })} />}
            {draft.bandit && draft.kind !== 'journey' && <p className="campaign-muted">{t('experiments.bandit.helpTests')}</p>}
            {draft.kind !== 'page' && <TextField label={t('experiments.field.outcomeDays')} value={draft.outcomeDays} inputMode="numeric" required onChange={(e) => set({ outcomeDays: e.target.value })} help={t('experiments.outcomeHelp')} error={errors.outcomeDays} />}
          </>
        )}
        {test && (
          <div className="experiments-row">
            {test.can.start && (
              <Button variant="primary" loading={busy} onClick={() => void call(`/v1/experiments/tests/${test.id}/status`, 'POST', { action: 'start' }, 'experiments.tests.started')}>
                {t('experiments.tests.start')}
              </Button>
            )}
            {test.can.complete && (
              <>
                <SelectField label={t('experiments.tests.winner')} value={winner} options={test.arms.map((arm) => ({ value: arm.label, label: `${arm.label} · ${arm.name}` }))} onChange={(e) => setWinner(e.target.value)} error={errors.winner} />
                <Button variant="primary" loading={busy} onClick={() => void call(`/v1/experiments/tests/${test.id}/status`, 'POST', { action: 'complete', winner }, 'experiments.tests.completed')}>
                  {t('experiments.tests.complete')}
                </Button>
              </>
            )}
            {test.can.stop && (
              <Button loading={busy} onClick={() => void call(`/v1/experiments/tests/${test.id}/status`, 'POST', { action: 'stop' }, 'experiments.tests.stopped')}>
                {t('experiments.tests.stop')}
              </Button>
            )}
            {test.can.apply && (
              <Button variant="primary" loading={busy} onClick={() => void call(`/v1/experiments/tests/${test.id}/apply`, 'POST', undefined, 'experiments.tests.appliedDone')}>
                {t(`experiments.tests.apply.${test.kind}` as MessageKey)}
              </Button>
            )}
          </div>
        )}
      </div>
    </SideSheet>
  );
}
