'use client';

import { Button, Card, DataGrid, EmptyState, type GridColumn, KpiCard, KpiStrip, Modal, SegmentedControl, TextField, useToast } from '@whinora/whin-ui';
import { useCallback, useEffect, useState } from 'react';
import { formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';
import type { BudgetScenario, SimForecast, SimOverview } from '@/lib/attribution';
import type { MeasureProps } from './measure-home';
import { moneyText, ratioText, useBandText, useChannelName } from './measure-bits';

type Row = { key: string; weeklyMean: number; weeklyMax: number; limit: number };

/**
 * M28-08: the budget simulator on the latest mix model. Type a weekly budget per channel; the model
 * answers with the revenue it expects (and its range), next to the current spend and the best split
 * of the same total. Nothing changes until a scenario is saved (plan:edit).
 */
export function SimulatorTab(props: MeasureProps & { onOpenMix: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const band = useBandText();
  const channelName = useChannelName();
  const [source, setSource] = useState<'company' | 'practice'>('practice');
  const [data, setData] = useState<SimOverview | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [inputs, setInputs] = useState<Record<string, string>>({});
  const [forecast, setForecast] = useState<SimForecast | null>(null);
  const [busy, setBusy] = useState(false);
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState('');
  const allowed = props.canMoney && props.allBrands;

  const load = useCallback(async (which: 'company' | 'practice') => {
    const result = await api<SimOverview>(`/v1/attribution/simulator?source=${which}`);
    if (!result.ok) return setFailed(result.problem.message);
    setFailed(null);
    setData(result.data);
    setForecast(null);
    if (result.data.status === 'ready') setInputs(Object.fromEntries(Object.entries(result.data.current.budget).map(([key, value]) => [key, String(Math.round(value))])));
  }, []);

  useEffect(() => {
    if (allowed) void load(source);
  }, [allowed, source, load]);

  if (!allowed) return <EmptyState title={t('attribution.mix.noAccess')} text={t('attribution.mix.noAccessHelp')} />;

  const ready = data?.status === 'ready' ? data : null;
  const currency = ready?.currency ?? '';
  const money = (value: number) => moneyText(value, currency, props.grouping);
  /** A change in money with its sign ("+1,200", "−300"). */
  const signed = (value: number) => {
    if (value === 0) return money(0);
    return (value > 0 ? '+' : '−') + money(Math.abs(value));
  };
  const budget = (): Record<string, number> | null => {
    const out: Record<string, number> = {};
    for (const [key, text] of Object.entries(inputs)) {
      const value = Number(text.trim() === '' ? '0' : text.replace(/[ ,]/g, ''));
      if (!Number.isFinite(value) || value < 0) return null;
      out[key] = value;
    }
    return out;
  };
  const wanted = budget();

  async function run() {
    if (!wanted) return;
    setBusy(true);
    const result = await api<SimForecast>('/v1/attribution/simulator/forecast', { method: 'POST', body: { source, budget: wanted } });
    setBusy(false);
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message });
    setForecast(result.data);
  }

  async function save() {
    if (!wanted) return;
    setBusy(true);
    const result = await api<BudgetScenario>('/v1/attribution/simulator/scenarios', { method: 'POST', body: { source, name, budget: wanted } });
    setBusy(false);
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message });
    toast.show({ tone: 'success', message: t('attribution.sim.saved') });
    setNaming(false);
    setName('');
    setData((before) => (before ? { ...before, scenarios: [result.data, ...before.scenarios] } : before));
  }

  async function remove(item: BudgetScenario) {
    const result = await api<void>(`/v1/attribution/simulator/scenarios/${item.id}`, { method: 'DELETE' });
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message });
    toast.show({ tone: 'success', message: t('attribution.sim.deleted') });
    setData((before) => (before ? { ...before, scenarios: before.scenarios.filter((other) => other.id !== item.id) } : before));
  }

  const use = (values: Record<string, number>) => {
    setInputs(Object.fromEntries(Object.entries(values).map(([key, value]) => [key, String(Math.round(value))])));
    setForecast(null);
  };
  const expectedOf = (key: string) => forecast?.expected.perChannel.find((item) => item.key === key) ?? null;

  const columns: GridColumn<Row>[] = [
    { id: 'channel', header: t('attribution.mix.col.channel'), value: (row) => channelName(row.key), mobile: 'title', pinned: true },
    { id: 'now', header: t('attribution.sim.col.now'), value: (row) => row.weeklyMean, render: (row) => <bdi className="ltr">{money(row.weeklyMean)}</bdi>, align: 'end' },
    { id: 'max', header: t('attribution.sim.col.max'), value: (row) => row.weeklyMax, render: (row) => <bdi className="ltr">{money(row.weeklyMax)}</bdi>, align: 'end', desktopOnly: true },
    { id: 'plan', header: t('attribution.sim.col.plan'), value: (row) => forecast?.budget[row.key] ?? 0, render: (row) => <bdi className="ltr">{forecast ? money(forecast.budget[row.key] ?? 0) : '–'}</bdi>, align: 'end', mobile: true },
    { id: 'expected', header: t('attribution.sim.col.expected'), value: (row) => expectedOf(row.key)?.mean ?? -1, render: (row) => <bdi className="ltr">{forecast ? band(expectedOf(row.key), money) : '–'}</bdi>, align: 'end', mobile: 'subtitle' },
  ];

  const scenarioColumns: GridColumn<BudgetScenario>[] = [
    { id: 'name', header: t('attribution.sim.col.name'), value: (row) => row.name, mobile: 'title', pinned: true },
    { id: 'total', header: t('attribution.sim.col.total'), value: (row) => row.weeklyTotal, render: (row) => <bdi className="ltr">{moneyText(row.weeklyTotal, row.currency, props.grouping)}</bdi>, align: 'end' },
    { id: 'expected', header: t('attribution.sim.col.expected'), value: (row) => row.expected.total.mean, render: (row) => <bdi className="ltr">{band(row.expected.total, (value) => moneyText(value, row.currency, props.grouping))}</bdi>, align: 'end', mobile: 'subtitle' },
    { id: 'model', header: t('attribution.sim.col.model'), value: (row) => (row.current ? 1 : 0), render: (row) => (row.current ? t('attribution.sim.latestModel') : t('attribution.sim.olderModel')), desktopOnly: true },
    { id: 'by', header: t('attribution.sim.col.by'), value: (row) => row.createdAt, render: (row) => `${row.createdBy ?? ''} · ${formatDateTime(t, row.createdAt, props.timeZone)}`, desktopOnly: true },
  ];

  return (
    <div className="analytics-page">
      <Card title={t('attribution.sim.title')} titleAs="h2">
        <p className="muted">{t('attribution.sim.help')}</p>
        <SegmentedControl
          label={t('attribution.mix.source')}
          value={source}
          options={[
            { value: 'company', label: t('attribution.mix.source.company') },
            { value: 'practice', label: t('attribution.mix.source.practice') },
          ]}
          onChange={setSource}
        />
        {failed && (
          <p className="field-error" role="alert">
            {failed}
          </p>
        )}
      </Card>

      {data?.status === 'no_model' ? (
        <EmptyState title={t('attribution.sim.noModel')} text={t('attribution.sim.noModelHelp')} action={<Button onClick={props.onOpenMix}>{t('attribution.sim.openMix')}</Button>} />
      ) : ready ? (
        <>
          <p className="muted">{t('attribution.sim.modelOf', { from: ready.run.from, to: ready.run.to, at: formatDateTime(t, ready.run.finishedAt, props.timeZone) })}</p>
          <KpiStrip label={t('attribution.sim.summary')}>
            <KpiCard label={t('attribution.sim.kpi.current', { total: money(ready.current.total) })} value={<bdi className="ltr">{money(ready.current.expected.total.mean)}</bdi>} unit={band(ready.current.expected.total, money)} />
            <KpiCard label={t('attribution.sim.kpi.best', { total: money(ready.best.total) })} value={<bdi className="ltr">{money(ready.best.expected.total.mean)}</bdi>} unit={band(ready.best.expected.total, money)} />
            <KpiCard
              label={forecast ? t('attribution.sim.kpi.plan', { total: money(forecast.total) }) : t('attribution.sim.kpi.planEmpty')}
              value={<bdi className="ltr">{forecast ? money(forecast.expected.total.mean) : '–'}</bdi>}
              unit={forecast ? band(forecast.expected.total, money) : t('attribution.sim.kpi.planHelp')}
            />
            <KpiCard label={t('attribution.sim.kpi.bestVs')} value={<bdi className="ltr">{signed(ready.best.vsCurrent.mean)}</bdi>} unit={<bdi className="ltr">{band(ready.best.vsCurrent, signed)}</bdi>} />
            <KpiCard label={t('attribution.sim.kpi.baseline')} value={<bdi className="ltr">{money(ready.baseline.mean)}</bdi>} unit={t('attribution.sim.kpi.baselineHelp')} />
          </KpiStrip>
          <Card
            title={t('attribution.sim.planTitle')}
            titleAs="h2"
            actions={
              <>
                <Button variant="outline" onClick={() => use(ready.current.budget)}>
                  {t('attribution.sim.useCurrent')}
                </Button>
                <Button variant="outline" onClick={() => use(forecast?.best.budget ?? ready.best.budget)}>
                  {t('attribution.sim.useBest')}
                </Button>
              </>
            }
          >
            <p className="muted">{t('attribution.sim.planHelp', { times: ready.stretch })}</p>
            <div className="analytics-grid">
              {ready.channels.map((row) => (
                <TextField
                  key={row.key}
                  label={channelName(row.key)}
                  inputMode="decimal"
                  dir="ltr"
                  value={inputs[row.key] ?? ''}
                  help={t('attribution.sim.fieldHelp', { now: money(row.weeklyMean), most: money(row.weeklyMax) })}
                  error={forecast?.beyond.includes(row.key) ? t('attribution.sim.beyond', { most: money(row.limit) }) : undefined}
                  onChange={(event) => {
                    setInputs((before) => ({ ...before, [row.key]: event.target.value }));
                    setForecast(null);
                  }}
                />
              ))}
            </div>
            {!wanted && (
              <p className="field-error" role="alert">
                {t('attribution.sim.badAmount')}
              </p>
            )}
            {forecast && forecast.best.expected.total.mean > forecast.expected.total.mean * 1.01 && (
              <p role="status">{t('attribution.sim.bestHint', { more: money(forecast.best.expected.total.mean - forecast.expected.total.mean) })}</p>
            )}
            <div className="dash-actions">
              <Button variant="primary" loading={busy} disabled={!wanted} onClick={() => void run()}>
                {t('attribution.sim.forecast')}
              </Button>
              {ready.canSave && (
                <Button variant="outline" disabled={!wanted || !forecast} onClick={() => setNaming(true)}>
                  {t('attribution.sim.save')}
                </Button>
              )}
            </div>
          </Card>
          {forecast && (
            <Card title={t('attribution.sim.resultTitle')} titleAs="h2">
              <ul className="muted">
                <li>
                  {t('attribution.sim.vsCurrent')}: <bdi className="ltr">{band(forecast.vsCurrent, signed)}</bdi>
                </li>
                <li>
                  {t('attribution.sim.roi')}: <bdi className="ltr">{band(forecast.roi, ratioText)}</bdi>
                </li>
              </ul>
              <DataGrid label={t('attribution.sim.resultTitle')} columns={columns} rows={ready.channels} rowKey={(row) => row.key} />
            </Card>
          )}
        </>
      ) : null}

      {data && data.scenarios.length > 0 && (
        <Card title={t('attribution.sim.scenarios')} titleAs="h2">
          <DataGrid
            label={t('attribution.sim.scenarios')}
            columns={scenarioColumns}
            rows={data.scenarios}
            rowKey={(row) => row.id}
            rowActions={(row) => [
              { id: 'use', label: t('attribution.sim.useScenario'), onSelect: () => use(row.budget) },
              ...(data.canSave ? [{ id: 'delete', label: t('attribution.sim.delete'), danger: true, onSelect: () => void remove(row) }] : []),
            ]}
          />
        </Card>
      )}

      <Modal
        open={naming}
        onClose={() => setNaming(false)}
        title={t('attribution.sim.saveTitle')}
        footer={
          <>
            <Button variant="outline" onClick={() => setNaming(false)}>
              {t('ui.cancel')}
            </Button>
            <Button variant="primary" loading={busy} disabled={!name.trim()} onClick={() => void save()}>
              {t('attribution.sim.save')}
            </Button>
          </>
        }
      >
        <TextField label={t('attribution.sim.name')} value={name} maxLength={100} onChange={(event) => setName(event.target.value)} />
      </Modal>
    </div>
  );
}
