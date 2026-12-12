'use client';

import { Button, Card, CheckboxField, DataGrid, EmptyState, type GridColumn, Modal, SelectField, StatusChip, TextField, useToast } from '@whinora/whin-ui';
import { useCallback, useEffect, useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { type ApiProblem, api, fieldErrors } from '@/lib/api-client';
import type { LiftList, LiftResults, LiftTest } from '@/lib/attribution';
import type { MeasureProps } from './measure-home';
import { moneyText, shareText } from './measure-bits';

const STATUS_TONES = { draft: 'neutral', running: 'info', ended: 'success' } as const;
const VERDICT_TONES = { proven: 'success', not_proven: 'neutral', not_enough_data: 'warning' } as const;
type Draft = { brandId: string; name: string; kind: 'audience' | 'geo'; metric: 'purchases' | 'leads'; holdoutPct: string; sourceId: string; testCities: string[]; controlCities: string[]; preDays: string };

/**
 * M28-03: lift tests. An audience test holds out part of a list or segment (send the campaign to the
 * treatment list only); a geo test compares test cities with control cities. Results say "proven"
 * only when the whole 95% interval is above zero.
 */
export function LiftTab(props: MeasureProps) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const [data, setData] = useState<LiftList | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string | null; draft: Draft } | null>(null);
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<LiftResults | null>(null);
  const number = (value: number) => new Intl.NumberFormat(locale).format(value);

  const load = useCallback(async () => {
    const result = await api<LiftList>('/v1/attribution/lift-tests');
    if (!result.ok) return setFailed(result.problem.message);
    setFailed(null);
    setData(result.data);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  if (failed) return <EmptyState title={t('attribution.lift.failed')} text={failed} />;
  if (!data) return <p className="muted">{t('analytics.loading')}</p>;
  const errors = fieldErrors(problem);
  const brandName = (id: string) => data.options.brands.find((brand) => brand.id === id)?.name ?? '';

  function open(test: LiftTest | null) {
    setProblem(null);
    setEditing({
      id: test?.id ?? null,
      draft: test
        ? { brandId: test.brandId, name: test.name, kind: test.kind, metric: test.metric, holdoutPct: String(test.holdoutPct), sourceId: test.sourceId ?? '', testCities: test.testCities, controlCities: test.controlCities, preDays: String(test.preDays) }
        : { brandId: data?.options.brands[0]?.id ?? '', name: '', kind: 'audience', metric: 'purchases', holdoutPct: '10', sourceId: '', testCities: [], controlCities: [], preDays: '28' },
    });
  }

  async function save() {
    if (!editing) return;
    const d = editing.draft;
    setBusy(true);
    const body = { brandId: d.brandId, name: d.name, kind: d.kind, metric: d.metric, holdoutPct: Number(d.holdoutPct), preDays: Number(d.preDays), ...(d.kind === 'audience' ? { sourceId: d.sourceId } : { testCities: d.testCities, controlCities: d.controlCities }) };
    const result = await api<LiftTest>(editing.id ? `/v1/attribution/lift-tests/${editing.id}` : '/v1/attribution/lift-tests', { method: editing.id ? 'PUT' : 'POST', body });
    setBusy(false);
    if (!result.ok) {
      setProblem(result.problem);
      if (!result.problem.fields.length) toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    toast.show({ tone: 'success', message: t('attribution.lift.saved') });
    setEditing(null);
    await load();
  }

  async function act(test: LiftTest, action: 'start' | 'end' | 'delete') {
    setBusy(true);
    const result = await api<unknown>(action === 'delete' ? `/v1/attribution/lift-tests/${test.id}` : `/v1/attribution/lift-tests/${test.id}/${action}`, { method: action === 'delete' ? 'DELETE' : 'POST' });
    setBusy(false);
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message });
    toast.show({ tone: 'success', message: t(`attribution.lift.done.${action}` as MessageKey) });
    await load();
  }

  async function show(test: LiftTest) {
    const result = await api<LiftResults>(`/v1/attribution/lift-tests/${test.id}/results`);
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message });
    setResults(result.data);
  }

  const columns: GridColumn<LiftTest>[] = [
    { id: 'name', header: t('attribution.lift.col.name'), value: (row) => row.name, mobile: 'title', pinned: true },
    { id: 'brand', header: t('attribution.lift.col.brand'), value: (row) => brandName(row.brandId), desktopOnly: true },
    { id: 'kind', header: t('attribution.lift.col.kind'), value: (row) => row.kind, render: (row) => t(`attribution.lift.kind.${row.kind}` as MessageKey) },
    {
      id: 'what',
      header: t('attribution.lift.col.what'),
      value: (row) => (row.kind === 'audience' ? (row.sourceName ?? '') : row.testCities.join(', ')),
      render: (row) => (row.kind === 'audience' ? t('attribution.lift.audienceOf', { name: row.sourceName ?? '–', pct: row.holdoutPct }) : t('attribution.lift.geoOf', { test: row.testCities.join(', '), control: row.controlCities.join(', ') })),
    },
    { id: 'status', header: t('attribution.lift.col.status'), value: (row) => row.status, render: (row) => <StatusChip tone={STATUS_TONES[row.status]}>{t(`attribution.lift.status.${row.status}` as MessageKey)}</StatusChip>, mobile: 'subtitle' },
  ];
  const actions = (row: LiftTest) => [
    { id: 'results', label: t('attribution.lift.results'), onSelect: () => void show(row) },
    ...(data.canEdit && row.status === 'draft' ? [{ id: 'edit', label: t('attribution.lift.edit'), onSelect: () => open(row) }, { id: 'start', label: t('attribution.lift.start'), onSelect: () => void act(row, 'start') }] : []),
    ...(data.canEdit && row.status === 'running' ? [{ id: 'end', label: t('attribution.lift.end'), onSelect: () => void act(row, 'end') }] : []),
    ...(data.canEdit && row.status !== 'running' ? [{ id: 'delete', label: t('attribution.lift.delete'), danger: true, onSelect: () => void act(row, 'delete') }] : []),
  ];
  const draft = editing?.draft;
  const audiences = draft ? data.options.audiences.filter((item) => item.brandId === null || item.brandId === draft.brandId) : [];
  const toggleCity = (which: 'testCities' | 'controlCities', city: string, on: boolean) =>
    editing && setEditing({ ...editing, draft: { ...editing.draft, [which]: on ? [...editing.draft[which], city] : editing.draft[which].filter((item) => item !== city) } });

  return (
    <div className="analytics-page">
      <Card
        title={t('attribution.lift.title')}
        titleAs="h2"
        actions={
          data.canEdit ? (
            <Button variant="primary" onClick={() => open(null)}>
              {t('attribution.lift.new')}
            </Button>
          ) : undefined
        }
      >
        <p className="muted">{t('attribution.lift.help')}</p>
        {data.items.length === 0 ? (
          <EmptyState title={t('attribution.lift.none')} text={t('attribution.lift.noneHelp')} />
        ) : (
          <DataGrid label={t('attribution.lift.title')} columns={columns} rows={data.items} rowKey={(row) => row.id} rowActions={actions} onRowOpen={(row) => void show(row)} />
        )}
      </Card>

      {results && <LiftResultsCard results={results} grouping={props.grouping} timeZone={props.timeZone} onClose={() => setResults(null)} number={number} />}

      {editing && draft && (
        <Modal
          open
          title={editing.id ? t('attribution.lift.editTitle') : t('attribution.lift.newTitle')}
          onClose={() => setEditing(null)}
          footer={
            <>
              <Button variant="outline" onClick={() => setEditing(null)}>
                {t('attribution.lift.cancel')}
              </Button>
              <Button variant="primary" loading={busy} onClick={() => void save()}>
                {t('attribution.lift.save')}
              </Button>
            </>
          }
        >
          <div className="analytics-grid">
            <SelectField label={t('attribution.lift.col.brand')} value={draft.brandId} error={errors.brandId} options={data.options.brands.map((brand) => ({ value: brand.id, label: brand.name }))} onChange={(event) => setEditing({ ...editing, draft: { ...draft, brandId: event.target.value, sourceId: '' } })} />
            <TextField label={t('attribution.lift.col.name')} value={draft.name} error={errors.name} maxLength={100} onChange={(event) => setEditing({ ...editing, draft: { ...draft, name: event.target.value } })} />
            <SelectField
              label={t('attribution.lift.col.kind')}
              value={draft.kind}
              error={errors.kind}
              options={(['audience', 'geo'] as const).map((kind) => ({ value: kind, label: t(`attribution.lift.kind.${kind}` as MessageKey) }))}
              onChange={(event) => setEditing({ ...editing, draft: { ...draft, kind: event.target.value as Draft['kind'] } })}
            />
            <SelectField
              label={t('attribution.lift.metric')}
              value={draft.metric}
              error={errors.metric}
              options={(['purchases', 'leads'] as const).map((metric) => ({ value: metric, label: t(`attribution.lift.metric.${metric}` as MessageKey) }))}
              onChange={(event) => setEditing({ ...editing, draft: { ...draft, metric: event.target.value as Draft['metric'] } })}
            />
          </div>
          {draft.kind === 'audience' ? (
            <div className="analytics-grid">
              <SelectField
                label={t('attribution.lift.source')}
                value={draft.sourceId}
                error={errors.sourceId}
                options={[{ value: '', label: t('attribution.lift.pick') }, ...audiences.map((item) => ({ value: item.id, label: t('attribution.lift.sourceOption', { name: item.name, members: number(item.members) }) }))]}
                onChange={(event) => setEditing({ ...editing, draft: { ...draft, sourceId: event.target.value } })}
              />
              <TextField label={t('attribution.lift.holdout')} inputMode="numeric" dir="ltr" value={draft.holdoutPct} error={errors.holdoutPct} help={t('attribution.lift.holdoutHelp')} onChange={(event) => setEditing({ ...editing, draft: { ...draft, holdoutPct: event.target.value.replace(/\D/g, '').slice(0, 2) } })} />
            </div>
          ) : (
            <>
              <TextField label={t('attribution.lift.preDays')} inputMode="numeric" dir="ltr" value={draft.preDays} error={errors.preDays} help={t('attribution.lift.preDaysHelp')} onChange={(event) => setEditing({ ...editing, draft: { ...draft, preDays: event.target.value.replace(/\D/g, '').slice(0, 2) } })} />
              {data.options.cities.length === 0 ? (
                <p className="muted">{t('attribution.lift.noCities')}</p>
              ) : (
                <div className="analytics-grid">
                  <fieldset>
                    <legend>{t('attribution.lift.testCities')}</legend>
                    {errors.testCities && <p className="field-error">{errors.testCities}</p>}
                    {data.options.cities.map((city) => (
                      <CheckboxField key={`t-${city.city}`} label={t('attribution.lift.cityOption', { city: city.city, people: number(city.people) })} checked={draft.testCities.includes(city.city)} onChange={(event) => toggleCity('testCities', city.city, event.target.checked)} />
                    ))}
                  </fieldset>
                  <fieldset>
                    <legend>{t('attribution.lift.controlCities')}</legend>
                    {errors.controlCities && <p className="field-error">{errors.controlCities}</p>}
                    {data.options.cities.map((city) => (
                      <CheckboxField key={`c-${city.city}`} label={t('attribution.lift.cityOption', { city: city.city, people: number(city.people) })} checked={draft.controlCities.includes(city.city)} onChange={(event) => toggleCity('controlCities', city.city, event.target.checked)} />
                    ))}
                  </fieldset>
                </div>
              )}
            </>
          )}
        </Modal>
      )}
      {busy && <span className="sr-only" role="status" aria-live="polite">{t('analytics.loading')}</span>}
    </div>
  );
}

function LiftResultsCard(props: { results: LiftResults; grouping: MeasureProps['grouping']; timeZone: string; number: (value: number) => string; onClose: () => void }) {
  const { t } = useI18n();
  const r = props.results;
  const money = (value: number | null) => (value === null ? '–' : moneyText(value, r.currency ?? '', props.grouping));
  const verdict = r.audience?.verdict ?? r.geo?.verdict ?? null;
  const missing = r.audience?.missing ?? r.geo?.missing ?? [];
  const verdictKey = (value: string) => (value === 'not_enough_data' ? 'notEnough' : value === 'not_proven' ? 'notProven' : 'proven');
  return (
    <Card
      title={t('attribution.lift.resultsOf', { name: r.test.name })}
      titleAs="h2"
      actions={
        <Button variant="outline" onClick={props.onClose}>
          {t('attribution.lift.close')}
        </Button>
      }
    >
      {r.status === 'not_started' ? (
        <p className="muted">{t('attribution.lift.notStarted')}</p>
      ) : (
        <>
          <p className="muted">{t('attribution.lift.window', { from: formatDateTime(t, r.from!, props.timeZone), to: formatDateTime(t, r.to!, props.timeZone) })}</p>
          {verdict && <StatusChip tone={VERDICT_TONES[verdict]}>{t(`attribution.lift.verdict.${verdictKey(verdict)}` as MessageKey)}</StatusChip>}
          {missing.length > 0 && (
            <ul>
              {missing.map((item) => (
                <li key={item.what}>{t(`attribution.lift.missing.${item.what.replace(/_(\w)/g, (_m, letter: string) => letter.toUpperCase())}` as MessageKey, { have: props.number(item.have), need: props.number(item.need) })}</li>
              ))}
            </ul>
          )}
          {r.audience && (
            <div className="analytics-scroll">
              <table className="analytics-table">
                <caption className="sr-only">{t('attribution.lift.groups')}</caption>
                <thead>
                  <tr>
                    <th scope="col">{t('attribution.lift.group')}</th>
                    <th scope="col">{t('attribution.lift.people')}</th>
                    <th scope="col">{t('attribution.lift.converters')}</th>
                    <th scope="col">{t('attribution.lift.rate')}</th>
                    {r.moneyVisible && <th scope="col">{t('attribution.lift.revenuePerPerson')}</th>}
                  </tr>
                </thead>
                <tbody>
                  {(['treatment', 'holdout'] as const).map((arm) => (
                    <tr key={arm}>
                      <th scope="row">{t(`attribution.lift.arm.${arm}` as MessageKey)}</th>
                      <td className="ltr">{props.number(r.audience![arm].people)}</td>
                      <td className="ltr">{props.number(r.audience![arm].converters)}</td>
                      <td className="ltr">{shareText(r.audience![arm].rate)}</td>
                      {r.moneyVisible && (
                        <td>
                          <bdi className="ltr">{money(r.audience![arm].revenuePerPerson)}</bdi>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {r.audience?.difference && (
            <p>
              {t('attribution.lift.audienceLift', {
                diff: shareText(r.audience.difference.estimate),
                low: shareText(r.audience.difference.low),
                high: shareText(r.audience.difference.high),
                relative: shareText(r.audience.relative?.estimate ?? null),
                extra: props.number(Math.round(r.audience.extraConverters!.estimate)),
              })}
            </p>
          )}
          {r.geo && (
            <>
              <p>{t('attribution.lift.geoFigures', { actual: props.number(r.geo.actual), testPre: props.number(r.geo.testPre), controlPre: props.number(r.geo.controlPre), controlDuring: props.number(r.geo.controlDuring), preDays: r.geo.preDays, testDays: r.geo.testDays })}</p>
              {r.geo.lift && (
                <p>
                  {t('attribution.lift.geoLift', {
                    counterfactual: props.number(Math.round(r.geo.counterfactual!)),
                    lift: props.number(Math.round(r.geo.lift.estimate)),
                    low: props.number(Math.round(r.geo.lift.low)),
                    high: props.number(Math.round(r.geo.lift.high)),
                    relative: shareText(r.geo.relative?.estimate ?? null),
                  })}
                </p>
              )}
            </>
          )}
        </>
      )}
    </Card>
  );
}
