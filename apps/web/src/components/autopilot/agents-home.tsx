'use client';

import { Button, buttonClass, Card, ColumnChart, DataGrid, EmptyState, FactList, KpiCard, KpiStrip, PageHeader, SegmentedControl, SelectField, StatusChip, TabPanel, Tabs, useToast } from '@whinora/whin-ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDate, formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';
import { type AutopilotView, bandTone, DRIFT_TONE, hourText, type Mode, MODES, type ModeInfo, type Proposal, type ScoreReason, type ScoresOverview, type SendTimesOverview } from '@/lib/autopilot';
import { ProposalCards } from './proposal-cards';

type Tab = 'plan' | 'sendTimes' | 'scores';

/** "Opened 4 emails in the last 90 days — raises the score". */
export function useScoreReason() {
  const { t } = useI18n();
  return (reason: ScoreReason) => `${t(`autopilot.feature.${reason.feature}` as MessageKey, { value: reason.value })} — ${t(reason.direction === 'up' ? 'autopilot.raises' : 'autopilot.lowers')}`;
}

/** The person's own mode, with the company default as the fallback (R-MODE-1). Changes no data (R-MODE-2). */
export function ModeSwitch(props: { initial: ModeInfo }) {
  const { t } = useI18n();
  const toast = useToast();
  const router = useRouter();
  const [info, setInfo] = useState(props.initial);
  async function save(mode: Mode | null) {
    const result = await api<ModeInfo>('/v1/autopilot/mode', { method: 'PUT', body: { mode } });
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message });
    setInfo(result.data);
    toast.show({ tone: 'success', message: t('autopilot.mode.saved') });
    router.refresh();
  }
  return (
    <Card title={t('autopilot.mode.title')} titleAs="h2">
      <p className="muted">{t('autopilot.mode.hint')}</p>
      <div className="autopilot-inline">
        <SegmentedControl label={t('autopilot.mode.title')} value={info.mode} options={MODES.map((mode) => ({ value: mode, label: t(`autopilot.mode.${mode}` as MessageKey) }))} onChange={(mode) => void save(mode)} />
        {info.own ? (
          <Button variant="tertiary" size="sm" onClick={() => void save(null)}>
            {t('autopilot.mode.useDefault', { mode: t(`autopilot.mode.${info.companyDefault}` as MessageKey) })}
          </Button>
        ) : (
          <span className="muted">{t('autopilot.mode.fromCompany')}</span>
        )}
      </div>
      <p className="muted">{t(`autopilot.mode.about.${info.mode}` as MessageKey)}</p>
    </Card>
  );
}

/**
 * M17: the AI agents page — the weekly agent plan (approve / edit / skip, outcome reports, the
 * kill switch and settings), send-time optimisation and predicted scores. The API decides who may
 * do what; this page only hides what the person cannot do.
 */
export function AgentsHome(props: { view: AutopilotView; sendTimes: SendTimesOverview | null; scores: ScoresOverview | null; timeZone: string; initialTab?: string }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const [view, setView] = useState(props.view);
  const [sendTimes, setSendTimes] = useState(props.sendTimes);
  const [scores, setScores] = useState(props.scores);
  const [tab, setTab] = useState<Tab>(props.initialTab === 'sendTimes' && props.sendTimes ? 'sendTimes' : props.initialTab === 'scores' && props.scores ? 'scores' : 'plan');
  const [busy, setBusy] = useState<string | null>(null);
  const language = locale.slice(0, 2);
  const textIn = (texts: Record<string, string>) => texts[language] ?? texts.en ?? Object.values(texts)[0] ?? '';

  async function call(key: string, path: string, method: string, body: unknown, done: MessageKey, apply: (data: AutopilotView) => void) {
    setBusy(key);
    const result = await api<AutopilotView>(path, { method, body });
    setBusy(null);
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message });
    apply(result.data);
    toast.show({ tone: 'success', message: t(done) });
  }
  const saveSettings = (body: Record<string, unknown>) => call('settings', '/v1/autopilot/settings', 'PATCH', body, 'autopilot.settings.saved', setView);
  const prepare = () => call('prepare', '/v1/autopilot/plan', 'POST', {}, 'autopilot.plan.prepared', setView);
  const togglePause = () => call('pause', '/v1/autopilot/pause', 'POST', { paused: !view.settings.paused }, view.settings.paused ? 'autopilot.resumed' : 'autopilot.pausedDone', setView);
  const onProposal = (proposal: Proposal) => setView((current) => (current.plan ? { ...current, plan: { ...current.plan, proposals: current.plan.proposals.map((one) => (one.id === proposal.id ? proposal : one)) } } : current));

  const tabs = [
    { id: 'plan', label: t('autopilot.tab.plan'), count: view.plan?.proposals.filter((p) => p.status === 'proposed').length },
    ...(sendTimes ? [{ id: 'sendTimes', label: t('autopilot.tab.sendTimes') }] : []),
    ...(scores ? [{ id: 'scores', label: t('autopilot.tab.scores') }] : []),
  ];
  const plan = view.plan;
  const lastOutcome = [plan, ...view.history].find((one) => one?.outcome) ?? null;
  const weekdays = [1, 2, 3, 4, 5, 6, 7];

  return (
    <div className="autopilot-page">
      <PageHeader
        title={t('autopilot.title')}
        subtitle={t('autopilot.subtitle')}
        actions={
          <Link href="/agents/team" className={buttonClass('outline')}>
            {t('agentTeam.openTeam')}
          </Link>
        }
      />
      <ModeSwitch initial={view.mode} />
      <Tabs id="agents" label={t('autopilot.tab.label')} items={tabs} selected={tab} onSelect={(id) => setTab(id as Tab)} />

      <TabPanel tabsId="agents" id="plan" selected={tab === 'plan'}>
        <div className="autopilot-stack">
          {view.settings.paused && (
            <Card title={t('autopilot.paused.title')} titleAs="h2" className="autopilot-paused">
              <p>{t('autopilot.paused.text', { name: view.settings.pausedBy ?? '—', at: view.settings.pausedAt ? formatDateTime(t, view.settings.pausedAt, props.timeZone) : '—' })}</p>
            </Card>
          )}
          <Card
            title={plan ? t('autopilot.plan.title', { from: formatDate(t, plan.weekStart, 'UTC'), to: formatDate(t, plan.weekEnd, 'UTC') }) : t('autopilot.plan.none')}
            titleAs="h2"
            actions={
              view.can.configure && (
                <Button icon="ai" loading={busy === 'prepare'} disabled={view.settings.paused} onClick={() => void prepare()}>
                  {t('autopilot.plan.prepare')}
                </Button>
              )
            }
          >
            {plan ? (
              <>
                {plan.status === 'ready' && textIn(plan.summary) && <p>{textIn(plan.summary)}</p>}
                {plan.status !== 'ready' && <p className="muted">{t(`autopilot.plan.status.${plan.status}` as MessageKey)}{plan.code ? ` (${plan.code})` : ''}</p>}
                <p className="muted">{t('autopilot.plan.by', { name: plan.onBehalfOf, how: t(plan.trigger === 'schedule' ? 'autopilot.plan.weekly' : 'autopilot.plan.manual') })}</p>
                <p className="muted">{t('autopilot.plan.safety')}</p>
                {plan.proposals.length > 0 ? (
                  <ProposalCards proposals={plan.proposals} canDecide={view.can.decide && !view.settings.paused} timeZone={props.timeZone} onChanged={onProposal} />
                ) : (
                  <EmptyState title={t('autopilot.plan.noProposals')} />
                )}
              </>
            ) : (
              <EmptyState title={t('autopilot.plan.empty')} text={t('autopilot.plan.emptyHint')} />
            )}
          </Card>

          {lastOutcome?.outcome && (
            <Card title={t('autopilot.outcome.title', { from: formatDate(t, lastOutcome.weekStart, 'UTC'), to: formatDate(t, lastOutcome.weekEnd, 'UTC') })} titleAs="h2">
              {textIn(lastOutcome.outcome.summary) && <p>{textIn(lastOutcome.outcome.summary)}</p>}
              <KpiStrip label={t('autopilot.outcome.title', { from: lastOutcome.weekStart, to: lastOutcome.weekEnd })}>
                <KpiCard label={t('autopilot.outcome.approved')} value={<bdi>{lastOutcome.outcome.counts.approved}</bdi>} icon="success" />
                <KpiCard label={t('autopilot.outcome.skipped')} value={<bdi>{lastOutcome.outcome.counts.skipped}</bdi>} icon="cancel" />
                <KpiCard label={t('autopilot.outcome.open')} value={<bdi>{lastOutcome.outcome.counts.open}</bdi>} icon="clock" />
                <KpiCard label={t('autopilot.outcome.made')} value={<bdi>{lastOutcome.outcome.counts.made}</bdi>} icon="add" />
              </KpiStrip>
              {lastOutcome.outcome.results.length > 0 && (
                <ul className="autopilot-list">
                  {lastOutcome.outcome.results.map((result) => (
                    <li key={result.id}>
                      <Link href={result.type === 'segment' ? `/audience/segments/${result.id}` : `/campaigns/${result.id}`}>
                        <bdi>{result.name}</bdi>
                      </Link>{' '}
                      · {t(`autopilot.result.${result.type}` as MessageKey)} · {t(`autopilot.resultStatus.${result.status.replaceAll('_', '-')}` as MessageKey)}
                      {result.members !== undefined && <> · {t('autopilot.result.members', { count: result.members })}</>}
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          )}

          {view.can.configure && (
            <Card title={t('autopilot.settings.title')} titleAs="h2">
              <div className="autopilot-inline">
                <Button
                  variant={view.settings.paused ? 'primary' : 'danger'}
                  loading={busy === 'pause'}
                  onClick={() => void togglePause()}
                >
                  {t(view.settings.paused ? 'autopilot.resume' : 'autopilot.pause')}
                </Button>
                <span className="muted">{t('autopilot.pauseHint')}</span>
              </div>
              <div className="autopilot-form">
                <SelectField
                  label={t('autopilot.settings.defaultMode')}
                  value={view.settings.defaultMode}
                  options={MODES.map((mode) => ({ value: mode, label: t(`autopilot.mode.${mode}` as MessageKey) }))}
                  onChange={(event) => void saveSettings({ defaultMode: event.target.value })}
                />
                <SelectField
                  label={t('autopilot.settings.weekday')}
                  value={String(view.settings.planWeekday)}
                  options={weekdays.map((day) => ({ value: String(day), label: t(`autopilot.weekday.${day}` as MessageKey) }))}
                  onChange={(event) => void saveSettings({ planWeekday: Number(event.target.value) })}
                />
                <SelectField
                  label={t('autopilot.settings.hour')}
                  value={String(view.settings.planHour)}
                  options={Array.from({ length: 24 }, (_, hour) => ({ value: String(hour), label: hourText(hour) }))}
                  onChange={(event) => void saveSettings({ planHour: Number(event.target.value) })}
                />
                <SelectField
                  label={t('autopilot.settings.max')}
                  value={String(view.settings.maxProposals)}
                  options={Array.from({ length: 10 }, (_, index) => ({ value: String(index + 1), label: String(index + 1) }))}
                  onChange={(event) => void saveSettings({ maxProposals: Number(event.target.value) })}
                />
              </div>
            </Card>
          )}

          {view.history.length > 0 && (
            <Card title={t('autopilot.history.title')} titleAs="h2">
              <ul className="autopilot-list">
                {view.history.map((one) => (
                  <li key={one.id}>
                    <bdi>{formatDate(t, one.weekStart, 'UTC')}</bdi> – <bdi>{formatDate(t, one.weekEnd, 'UTC')}</bdi> ·{' '}
                    {one.outcome ? t('autopilot.history.outcome', { approved: one.outcome.counts.approved, skipped: one.outcome.counts.skipped }) : t(`autopilot.plan.status.${one.status}` as MessageKey)}
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      </TabPanel>

      {sendTimes && (
        <TabPanel tabsId="agents" id="sendTimes" selected={tab === 'sendTimes'}>
          <SendTimesPanel overview={sendTimes} canConfigure={view.can.configure} onChanged={setSendTimes} timeZone={props.timeZone} />
        </TabPanel>
      )}
      {scores && (
        <TabPanel tabsId="agents" id="scores" selected={tab === 'scores'}>
          <ScoresPanel overview={scores} onChanged={setScores} timeZone={props.timeZone} />
        </TabPanel>
      )}
    </div>
  );
}

/** M17-02: coverage per channel, the busiest hours, the lift against the control group. */
function SendTimesPanel(props: { overview: SendTimesOverview; canConfigure: boolean; onChanged: (overview: SendTimesOverview) => void; timeZone: string }) {
  const { t } = useI18n();
  const toast = useToast();
  const { overview } = props;
  const lift = overview.lift;
  async function setControl(value: number) {
    const result = await api<{ controlPercent: number }>('/v1/send-times/settings', { method: 'PATCH', body: { controlPercent: value } });
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message });
    props.onChanged({ ...overview, controlPercent: result.data.controlPercent });
    toast.show({ tone: 'success', message: t('autopilot.settings.saved') });
  }
  return (
    <div className="autopilot-stack">
      <Card title={t('autopilot.sto.title')} titleAs="h2">
        <p className="muted">{t('autopilot.sto.hint')}</p>
        <KpiStrip label={t('autopilot.sto.lift')}>
          <KpiCard label={t('autopilot.sto.lift')} value={lift.points === null ? '—' : <bdi>{`${Number(lift.points) > 0 ? '+' : ''}${lift.points}`}</bdi>} unit={lift.points === null ? t('autopilot.sto.notEnough') : t('autopilot.sto.points')} icon="reports" />
          <KpiCard label={t('autopilot.sto.optimised')} value={lift.optimised.rate === null ? '—' : <bdi>{`${lift.optimised.rate}%`}</bdi>} unit={t('autopilot.sto.ofSent', { opened: lift.optimised.opened, sent: lift.optimised.sent })} icon="clock" />
          <KpiCard label={t('autopilot.sto.control')} value={lift.control.rate === null ? '—' : <bdi>{`${lift.control.rate}%`}</bdi>} unit={t('autopilot.sto.ofSent', { opened: lift.control.opened, sent: lift.control.sent })} icon="neutral" />
        </KpiStrip>
        {props.canConfigure && (
          <SelectField
            label={t('autopilot.sto.controlPercent')}
            value={String(overview.controlPercent)}
            options={[0, 5, 10, 15, 20, 25, 30, 40, 50].map((value) => ({ value: String(value), label: `${value}%` }))}
            onChange={(event) => void setControl(Number(event.target.value))}
          />
        )}
      </Card>
      <div className="autopilot-grid">
        {overview.channels.map((channel) => (
          <Card key={channel.channel} title={t(`autopilot.channel.${channel.channel}` as MessageKey)} titleAs="h3">
            <FactList
              facts={[
                { id: 'ready', label: t('autopilot.sto.ready'), value: t('autopilot.sto.readyOf', { ready: channel.ready, profiles: channel.profiles }) },
                { id: 'best', label: t('autopilot.sto.best'), value: channel.bestHour === null ? t('autopilot.sto.noBest') : hourText(channel.bestHour) },
              ]}
            />
            {channel.hours.some((value) => value > 0) && (
              <ColumnChart label={t('autopilot.sto.hours', { channel: t(`autopilot.channel.${channel.channel}` as MessageKey) })} columns={channel.hours.map((value, hour) => ({ id: String(hour), label: hour % 6 === 0 ? hourText(hour) : '', value, valueText: String(value) }))} />
            )}
          </Card>
        ))}
      </div>
      <Card title={t('autopilot.sto.sends')} titleAs="h2">
        {overview.sends.length ? (
          <DataGrid
            label={t('autopilot.sto.sends')}
            rows={overview.sends}
            rowKey={(row) => row.id}
            columns={[
              { id: 'name', header: t('autopilot.sto.send'), value: (row) => row.name, render: (row) => <Link href={`/campaigns/sends/${row.id}`}>{row.name}</Link>, mobile: 'title' },
              { id: 'optimised', header: t('autopilot.sto.optimised'), value: (row) => (row.optimised.rate === null ? '—' : `${row.optimised.rate}%`), align: 'end', mobile: true },
              { id: 'control', header: t('autopilot.sto.control'), value: (row) => (row.control.rate === null ? '—' : `${row.control.rate}%`), align: 'end', mobile: true },
              { id: 'points', header: t('autopilot.sto.lift'), value: (row) => row.points ?? t('autopilot.sto.notEnough'), align: 'end', mobile: true },
            ]}
          />
        ) : (
          <EmptyState title={t('autopilot.sto.noSends')} text={t('autopilot.sto.noSendsHint')} />
        )}
      </Card>
    </div>
  );
}

/** M17-03: each model — how it was made, how good it is, drift, what matters — and the people with the highest scores. */
function ScoresPanel(props: { overview: ScoresOverview; onChanged: (overview: ScoresOverview) => void; timeZone: string }) {
  const { t } = useI18n();
  const toast = useToast();
  const reasonText = useScoreReason();
  const [busy, setBusy] = useState<string | null>(null);
  const { overview } = props;

  async function retrain() {
    setBusy('train');
    const result = await api<ScoresOverview>('/v1/scores/train', { method: 'POST', body: {} });
    setBusy(null);
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message });
    props.onChanged(result.data);
    toast.show({ tone: 'success', message: t('autopilot.scores.trained') });
  }
  async function segments() {
    setBusy('segments');
    const result = await api<{ items: { created: boolean }[] }>('/v1/scores/segments', { method: 'POST', body: {} });
    setBusy(null);
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message });
    toast.show({ tone: 'success', message: t('autopilot.scores.segmentsMade', { count: result.data.items.filter((item) => item.created).length }) });
  }

  return (
    <div className="autopilot-stack">
      <Card
        title={t('autopilot.scores.title')}
        titleAs="h2"
        actions={
          <div className="autopilot-inline">
            {overview.can.segments && (
              <Button icon="customers" loading={busy === 'segments'} onClick={() => void segments()}>
                {t('autopilot.scores.makeSegments')}
              </Button>
            )}
            {overview.can.train && (
              <Button icon="refresh" loading={busy === 'train'} onClick={() => void retrain()}>
                {t('autopilot.scores.retrain')}
              </Button>
            )}
          </div>
        }
      >
        <p className="muted">{t('autopilot.scores.hint')}</p>
      </Card>
      <div className="autopilot-grid">
        {overview.items.map((item) => (
          <Card key={item.kind} title={t(`autopilot.scores.kind.${item.kind}` as MessageKey)} titleAs="h3">
            {item.model ? (
              <>
                <p className="autopilot-inline">
                  <StatusChip tone={item.model.method === 'trained' ? 'success' : 'info'}>{t(`autopilot.scores.method.${item.model.method}` as MessageKey)}</StatusChip>
                  {item.model.drift && <StatusChip tone={DRIFT_TONE[item.model.drift.level] ?? 'neutral'}>{t(`autopilot.scores.drift.${item.model.drift.level}` as MessageKey)}</StatusChip>}
                </p>
                <FactList
                  facts={[
                    { id: 'version', label: t('autopilot.scores.version'), value: t('autopilot.scores.versionText', { version: item.model.version, at: formatDateTime(t, item.model.trainedAt, props.timeZone) }) },
                    { id: 'examples', label: t('autopilot.scores.examples'), value: t('autopilot.scores.examplesText', { examples: item.model.metrics.examples, positives: item.model.metrics.positives }) },
                    { id: 'auc', label: t('autopilot.scores.auc'), value: item.model.metrics.auc ?? '—' },
                    { id: 'next', label: t('autopilot.scores.next'), value: formatDate(t, item.model.nextRetrainOn, 'UTC') },
                    { id: 'bands', label: t('autopilot.scores.bands'), value: t('autopilot.scores.bandsText', item.bands) },
                  ]}
                />
                <h4>{t('autopilot.scores.matters')}</h4>
                <ul className="autopilot-list">
                  {item.model.importance.slice(0, 4).map((one) => (
                    <li key={one.feature}>
                      {t(`autopilot.featureName.${one.feature}` as MessageKey)} · {t(one.weight >= 0 ? 'autopilot.raises' : 'autopilot.lowers')}
                    </li>
                  ))}
                </ul>
                {item.segment && (
                  <p>
                    <Link href={`/audience/segments/${item.segment.id}`}>{t('autopilot.scores.segment', { count: item.segment.members })}</Link>
                  </p>
                )}
                {item.top && item.top.length > 0 && (
                  <>
                    <h4>{t('autopilot.scores.top')}</h4>
                    <ul className="autopilot-list">
                      {item.top.slice(0, 5).map((person) => (
                        <li key={person.id}>
                          <Link href={`/audience/${person.id}`}>
                            <bdi>{person.name ?? '—'}</bdi>
                          </Link>{' '}
                          <StatusChip tone={bandTone(item.kind, person.band)}>{t('autopilot.scores.scoreBand', { score: person.score, band: t(`autopilot.band.${person.band}` as MessageKey) })}</StatusChip>
                          {person.reasons[0] && <span className="muted"> {reasonText(person.reasons[0])}</span>}
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </>
            ) : (
              <EmptyState title={t('autopilot.scores.noModel')} />
            )}
          </Card>
        ))}
      </div>
    </div>
  );
}
