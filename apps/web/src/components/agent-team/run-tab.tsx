'use client';

import { Button, Card, DateField, EmptyState, SelectField, StatusChip, TextField, useToast } from '@whinora/whin-ui';
import { useEffect, useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';
import { type LoopAgent, type LoopRun, SCHEDULE_HOURS } from '@/lib/agent-team';
import { formatDateTime } from '@/i18n/dates';
import { RunDetail, useAgentWords } from './run-detail';

/**
 * M29-09: run one agent of the team — as a **simulation** first (shows exactly what it would do;
 * sends, spends and changes nothing), or for real. The API checks every step.
 */
export function RunTab(props: { timeZone: string }) {
  const { t } = useI18n();
  const toast = useToast();
  const words = useAgentWords();
  const [agents, setAgents] = useState<LoopAgent[] | null>(null);
  const [stopped, setStopped] = useState(false);
  const [canSchedule, setCanSchedule] = useState(false);
  const [hours, setHours] = useState<Record<string, string>>({});
  const [failed, setFailed] = useState<string | null>(null);
  const [agent, setAgent] = useState('');
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<'simulate' | 'run' | null>(null);
  const [run, setRun] = useState<LoopRun | null>(null);

  useEffect(() => {
    void api<{ items: LoopAgent[]; stopped: boolean; canSchedule?: boolean }>('/v1/agents/loops').then((result) => {
      if (!result.ok) return setFailed(result.problem.message);
      setAgents(result.data.items);
      setStopped(result.data.stopped);
      setCanSchedule(result.data.canSchedule === true);
      if (result.data.items[0]) setAgent(result.data.items[0].agent);
    });
  }, []);

  if (failed) return <EmptyState title={t('agentTeam.loadFailed')} text={failed} />;
  if (!agents) return <p className="muted">{t('agentTeam.loading')}</p>;
  if (!agents.length) return <EmptyState title={t('agentTeam.runAgent.none')} text={t('agentTeam.runAgent.noneHelp')} />;
  const chosen = agents.find((one) => one.agent === agent) ?? agents[0]!;

  async function start(simulation: boolean) {
    setBusy(simulation ? 'simulate' : 'run');
    const params: Record<string, unknown> = {};
    for (const field of chosen.fields) {
      const value = values[`${chosen.agent}.${field.key}`] ?? field.default ?? '';
      if (value === '') continue;
      params[field.key] = field.kind === 'number' ? Number(value) : value;
    }
    const result = await api<LoopRun>(`/v1/agents/${chosen.agent}/runs`, { method: 'POST', body: { params, simulation } });
    setBusy(null);
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message });
    setRun(result.data);
  }

  async function saveSchedule(enabled: boolean) {
    const everyHours = Number(hours[chosen.agent] ?? chosen.schedule?.everyHours ?? 24);
    const result = await api<{ items: LoopAgent[]; stopped: boolean }>(`/v1/agents/${chosen.agent}/schedule`, { method: 'PUT', body: { enabled, everyHours } });
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message });
    setAgents(result.data.items);
    toast.show({ tone: 'success', message: t(enabled ? 'agentTeam.schedule.on' : 'agentTeam.schedule.off') });
  }

  const label = (field: { key: string }) => t(`agentTeam.field.${chosen.agent}.${field.key}` as MessageKey);
  return (
    <div className="agent-team-stack">
      <Card title={t('agentTeam.runAgent.title')} titleAs="h2">
        <div className="agent-team-form">
          <p className="muted">{t('agentTeam.runAgent.help')}</p>
          {stopped && <StatusChip tone="error">{t('agentTeam.runAgent.stopped')}</StatusChip>}
          <SelectField
            label={t('agentTeam.runAgent.agent')}
            value={chosen.agent}
            onChange={(event) => {
              setAgent(event.target.value);
              setRun(null);
            }}
            options={agents.map((one) => ({ value: one.agent, label: words.agent(one.agent, one.name) }))}
          />
          {words.help(chosen.agent) && <p className="muted">{words.help(chosen.agent)}</p>}
          {chosen.fields.map((field) => {
            const id = `${chosen.agent}.${field.key}`;
            const value = values[id] ?? field.default ?? '';
            const set = (next: string) => setValues((current) => ({ ...current, [id]: next }));
            return field.kind === 'select' ? (
              <SelectField
                key={id}
                label={label(field)}
                value={value}
                onChange={(event) => set(event.target.value)}
                options={(field.options ?? []).map((option) => ({ value: option, label: t(`agentTeam.option.${chosen.agent}.${field.key}.${option}` as MessageKey) }))}
              />
            ) : field.kind === 'date' ? (
              <DateField key={id} label={label(field)} value={value} onChange={(event) => set(event.target.value)} />
            ) : (
              <TextField key={id} label={label(field)} value={value} required={field.required} type={field.kind === 'number' ? 'number' : 'text'} onChange={(event) => set(event.target.value)} />
            );
          })}
          <div className="agent-team-row">
            <Button variant="primary" loading={busy === 'simulate'} disabled={busy !== null} onClick={() => void start(true)}>
              {t('agentTeam.runAgent.simulate')}
            </Button>
            <Button variant="outline" loading={busy === 'run'} disabled={busy !== null || stopped} onClick={() => void start(false)}>
              {t('agentTeam.runAgent.run')}
            </Button>
          </div>
        </div>
      </Card>
      {chosen.schedule && (
        <Card title={t('agentTeam.schedule.title')} titleAs="h2">
          <div className="agent-team-form">
            <p>
              <StatusChip tone={chosen.schedule.enabled ? 'success' : 'neutral'}>{t(chosen.schedule.enabled ? 'agentTeam.schedule.enabled' : 'agentTeam.schedule.disabled')}</StatusChip>{' '}
              {chosen.schedule.enabled && t('agentTeam.schedule.every', { hours: chosen.schedule.everyHours, name: chosen.schedule.runAs ?? '' })}
            </p>
            {chosen.schedule.lastRunAt && <p className="muted">{t('agentTeam.schedule.lastRun', { at: formatDateTime(t, chosen.schedule.lastRunAt, props.timeZone) })}</p>}
            {chosen.schedule.lastError && <p className="field-error">{words.reason(chosen.schedule.lastError)}</p>}
            {canSchedule && (
              <>
                <SelectField
                  label={t('agentTeam.schedule.hours')}
                  value={hours[chosen.agent] ?? String(chosen.schedule.everyHours)}
                  onChange={(event) => setHours((current) => ({ ...current, [chosen.agent]: event.target.value }))}
                  options={SCHEDULE_HOURS.map((value) => ({ value: String(value), label: t('agentTeam.schedule.hoursOption', { hours: value }) }))}
                />
                <div className="agent-team-row">
                  <Button variant="primary" onClick={() => void saveSchedule(true)}>
                    {t(chosen.schedule.enabled ? 'agentTeam.schedule.save' : 'agentTeam.schedule.switchOn')}
                  </Button>
                  {chosen.schedule.enabled && (
                    <Button variant="outline" onClick={() => void saveSchedule(false)}>
                      {t('agentTeam.schedule.switchOff')}
                    </Button>
                  )}
                </div>
              </>
            )}
          </div>
        </Card>
      )}
      {run && <RunDetail run={run} timeZone={props.timeZone} onChange={setRun} />}
    </div>
  );
}
