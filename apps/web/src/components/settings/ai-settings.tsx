'use client';

import {
  Amount,
  Button,
  Card,
  CheckboxField,
  DataGrid,
  Fieldset,
  type GridColumn,
  type MenuItem,
  ProgressMeter,
  ReadOnlyField,
  SelectField,
  SideSheet,
  StatusChip,
  TextAreaField,
  TextField,
  type Tone,
  useToast,
} from '@whinora/whin-ui';
import { type FormEvent, useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { amountDigits, formatNumber, type NumberFormat } from '@/i18n/format';
import { useI18n } from '@/i18n/i18n-provider';
import { api, fieldErrors } from '@/lib/api-client';

export type Autonomy = 'suggest' | 'approve' | 'limits';
export type AgentRow = {
  agent: string;
  name: string;
  enabled: boolean;
  autonomy: Autonomy;
  dailyActions: number;
  dailySends: number;
  dailySpend: string;
  locked: boolean;
  isDefault: boolean;
};
export type UsageRow = { agent: string; calls: number; inputTokens: number; outputTokens: number; cost: string };
export type AiSettingsAnswer = {
  provider: { id: string; model: string; region: string; fallbacks: string[] };
  companyCountry: string;
  currency: string;
  timeZone: string;
  settings: { piiRedaction: boolean; aiProcessing: 'in-region-only' | 'allow-outside-region'; monthlyBudget: string; budgetIsDefault: boolean };
  agents: AgentRow[];
  usage: { month: string; total: UsageRow; byAgent: UsageRow[] };
};
export type RunStep = { seq: number; kind: 'model' | 'tool'; tool: string | null; outcome: string; outcomeCode: string | null; inputTokens: number; outputTokens: number; cost: string; output: unknown };
export type RunAnswer = { id: string; status: string; dryRun: boolean; outcomeCode: string | null; answer: { summary?: string } | null; cost: string; steps: RunStep[] };

const BUDGET = /^\d{1,10}(\.\d{1,2})?$/;
const WHOLE = /^\d{1,8}$/;

const AGENT_KEYS: Record<string, MessageKey> = {
  strategist: 'ai.agent.strategist',
  content: 'ai.agent.content',
  audience: 'ai.agent.audience',
  journey: 'ai.agent.journey',
  compliance: 'ai.agent.compliance',
  ads: 'ai.agent.ads',
  lead: 'ai.agent.lead',
  analyst: 'ai.agent.analyst',
  social: 'ai.agent.social',
  // M17-04: an outside assistant through the MCP server (Settings → Assistants).
  assistant: 'ai.agent.assistant',
};
const AUTONOMY_KEYS: Record<Autonomy, { label: MessageKey; help: MessageKey }> = {
  suggest: { label: 'ai.autonomy.suggest', help: 'ai.autonomy.suggestHelp' },
  approve: { label: 'ai.autonomy.approve', help: 'ai.autonomy.approveHelp' },
  limits: { label: 'ai.autonomy.limits', help: 'ai.autonomy.limitsHelp' },
};
const OUTCOME_KEYS: Record<string, MessageKey> = {
  ok: 'ai.outcome.ok',
  executed: 'ai.outcome.executed',
  dry_run: 'ai.outcome.dryRun',
  suggested: 'ai.outcome.suggested',
  approval_requested: 'ai.outcome.approvalRequested',
  approved: 'ai.outcome.approved',
  rejected: 'ai.outcome.rejected',
  refused: 'ai.outcome.refused',
};
const RUN_KEYS: Record<string, MessageKey> = { running: 'ai.run.running', done: 'ai.run.done', failed: 'ai.run.failed', stopped: 'ai.run.stopped' };
const agentKey = (agent: string): MessageKey => AGENT_KEYS[agent] ?? 'ai.agents.agent';
const autonomyKey = (autonomy: Autonomy): MessageKey => AUTONOMY_KEYS[autonomy].label;
const outcomeKey = (outcome: string): MessageKey => OUTCOME_KEYS[outcome] ?? 'ai.outcome.refused';

const OUTCOME_TONES: Record<string, Tone> = {
  ok: 'success',
  executed: 'success',
  approved: 'success',
  dry_run: 'info',
  suggested: 'info',
  approval_requested: 'warning',
  rejected: 'error',
  refused: 'error',
};

/** Micro-dollars to "0.0123" (4 decimals for small AI costs). */
function usd(value: string): string {
  const [whole, fraction = ''] = value.split('.');
  return `${whole}.${(fraction + '0000').slice(0, 4)}`;
}

/** "$0.0121" kept left to right inside Arabic text (Unicode isolates). */
const dollars = (value: string) => `⁦$${value}⁩`;

function budgetShare(used: string, budget: string): number {
  const units = (value: string) => {
    const [whole, fraction = ''] = value.split('.');
    return Number(whole) * 10_000 + Number((fraction + '0000').slice(0, 4));
  };
  const total = units(budget);
  return total === 0 ? 100 : Math.min(100, Math.round((units(used) / total) * 100));
}

/**
 * Settings → AI & agents (M02-01, M02-04, M02-05): the provider in use, the company's AI settings,
 * this month's usage, each agent's autonomy and daily caps (the Compliance guard always on) and,
 * for Owners, "Run a test agent" (a dry run by default).
 */
export function AiSettings(props: { initial: AiSettingsAnswer; canEdit: boolean; numberFormat: NumberFormat }) {
  const { t } = useI18n();
  const toast = useToast();
  const [data, setData] = useState(props.initial);
  const [draft, setDraft] = useState({ ...props.initial.settings, monthlyBudget: props.initial.settings.monthlyBudget });
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<AgentRow | null>(null);
  const readOnly = !props.canEdit;
  const number = (value: number) => formatNumber(value, props.numberFormat);

  async function save(event?: FormEvent) {
    event?.preventDefault();
    if (!BUDGET.test(draft.monthlyBudget.trim())) {
      setErrors({ monthlyBudget: t('ai.settings.budgetInvalid') });
      return;
    }
    setBusy(true);
    const result = await api<AiSettingsAnswer>('/v1/ai/settings', {
      method: 'PATCH',
      body: { piiRedaction: draft.piiRedaction, aiProcessing: draft.aiProcessing, monthlyBudget: draft.monthlyBudget.trim() },
    });
    setBusy(false);
    if (!result.ok) {
      setErrors(fieldErrors(result.problem));
      toast.show({ tone: 'error', message: result.problem.message || t('ai.saveFailed') });
      return;
    }
    setErrors({});
    setData(result.data);
    setDraft(result.data.settings);
    toast.show({ tone: 'success', message: t('ai.settings.saved') });
  }

  const providerName = data.provider.id === 'off' ? t('ai.provider.off') : data.provider.id === 'fake' ? t('ai.provider.fake') : data.provider.id;
  const used = data.usage.total.cost;
  const share = budgetShare(used, data.settings.monthlyBudget);

  const status = (row: AgentRow) =>
    row.locked ? (
      <StatusChip tone="success" icon="lock">
        {t('ai.agents.alwaysOn')}
      </StatusChip>
    ) : row.enabled ? (
      <StatusChip tone="success">{t('ai.agents.on')}</StatusChip>
    ) : (
      <StatusChip tone="neutral">{t('ai.agents.off')}</StatusChip>
    );

  const agentColumns: GridColumn<AgentRow>[] = [
    { id: 'agent', header: t('ai.agents.agent'), value: (row) => t(agentKey(row.agent)), mobile: 'title' },
    { id: 'status', header: t('ai.agents.status'), value: (row) => (row.enabled ? 1 : 0), render: status, mobile: 'subtitle' },
    { id: 'autonomy', header: t('ai.agents.autonomy'), value: (row) => (row.locked ? t('ai.agents.gate') : t(autonomyKey(row.autonomy))), mobile: true },
    { id: 'actions', header: t('ai.agents.dailyActions'), value: (row) => row.dailyActions, render: (row) => (row.locked ? '–' : number(row.dailyActions)), align: 'end', mobile: true },
    { id: 'sends', header: t('ai.agents.dailySends'), value: (row) => row.dailySends, render: (row) => (row.locked ? '–' : number(row.dailySends)), align: 'end', mobile: true },
    {
      id: 'spend',
      header: t('ai.agents.dailySpend'),
      value: (row) => row.dailySpend,
      render: (row) => (row.locked ? '–' : <Amount value={amountDigits(row.dailySpend, data.currency, props.numberFormat)} currency={data.currency} />),
      align: 'end',
      mobile: true,
    },
  ];

  // Only agents that made calls this month (phones would otherwise show 8 empty cards).
  const usageRows = data.usage.byAgent;
  const usageColumns: GridColumn<UsageRow>[] = [
    { id: 'agent', header: t('ai.agents.agent'), value: (row) => t(agentKey(row.agent)), mobile: 'title' },
    { id: 'calls', header: t('ai.usage.calls'), value: (row) => row.calls, render: (row) => number(row.calls), align: 'end', mobile: true },
    { id: 'tokens', header: t('ai.usage.tokens'), value: (row) => row.inputTokens + row.outputTokens, render: (row) => number(row.inputTokens + row.outputTokens), align: 'end', mobile: true },
    { id: 'cost', header: t('ai.usage.cost'), value: (row) => row.cost, render: (row) => <span className="num ltr">{`$${usd(row.cost)}`}</span>, align: 'end', mobile: 'subtitle' },
  ];

  return (
    <div className="settings-stack">
      <form className="settings-form" noValidate onSubmit={(event) => void save(event)}>
        <Card title={t('ai.settings.title')} icon="settings">
          <p className="muted settings-note">{readOnly ? t('ai.ownerOnly') : t('ai.settings.intro')}</p>
          <Fieldset legend={t('ai.provider.title')}>
            <ReadOnlyField label={t('ai.provider.inUse')} value={providerName} help={t('ai.provider.help')} />
            <ReadOnlyField
              label={t('ai.provider.region')}
              value={data.provider.region === 'local' ? t('ai.region.local') : data.provider.region.toUpperCase()}
              help={t('ai.provider.regionHelp', { country: data.companyCountry })}
            />
          </Fieldset>
          <Fieldset legend={t('ai.settings.privacy')}>
            <SelectField
              label={t('ai.settings.processing')}
              value={draft.aiProcessing}
              readOnly={readOnly}
              help={t('ai.settings.processingHelp')}
              options={[
                { value: 'in-region-only', label: t('ai.processing.inRegion') },
                { value: 'allow-outside-region', label: t('ai.processing.outside') },
              ]}
              onChange={(event) => setDraft({ ...draft, aiProcessing: event.target.value as AiSettingsAnswer['settings']['aiProcessing'] })}
            />
            <TextField
              label={t('ai.settings.budget')}
              help={t('ai.settings.budgetHelp')}
              inputMode="decimal"
              dir="ltr"
              value={draft.monthlyBudget}
              readOnly={readOnly}
              error={errors.monthlyBudget}
              onChange={(event) => setDraft({ ...draft, monthlyBudget: event.target.value })}
            />
            <CheckboxField
              label={t('ai.settings.redaction')}
              checked={draft.piiRedaction}
              disabled={readOnly}
              onChange={(event) => setDraft({ ...draft, piiRedaction: event.target.checked })}
            />
          </Fieldset>
          <p className="muted settings-note">{t('ai.settings.redactionHelp')}</p>
          {!readOnly && (
            <div className="settings-actions">
              <Button type="submit" variant="primary" icon="check" loading={busy}>
                {t('ai.save')}
              </Button>
            </div>
          )}
        </Card>
      </form>

      <Card title={t('ai.usage.title', { month: data.usage.month })} icon="reports">
        <ProgressMeter
          label={t('ai.usage.budget')}
          value={share}
          valueText={t('ai.usage.ofBudget', { used: dollars(usd(used)), budget: dollars(data.settings.monthlyBudget) })}
          tone={share >= 100 ? 'error' : share >= 80 ? 'warning' : undefined}
        />
        {usageRows.length ? (
          <DataGrid label={t('ai.usage.title', { month: data.usage.month })} columns={usageColumns} rows={usageRows} rowKey={(row) => row.agent} rowLabel={(row) => t(agentKey(row.agent))} />
        ) : (
          <p className="muted settings-note">{t('ai.usage.none')}</p>
        )}
      </Card>

      <Card title={t('ai.agents.title')} icon="users-roles">
        <p className="muted settings-note">{t('ai.agents.intro')}</p>
        <DataGrid
          label={t('ai.agents.title')}
          columns={agentColumns}
          rows={data.agents}
          rowKey={(row) => row.agent}
          rowLabel={(row) => t(agentKey(row.agent))}
          rowActions={props.canEdit ? (row): MenuItem[] => (row.locked ? [] : [{ id: 'edit', label: t('ai.agents.edit'), icon: 'edit', onSelect: () => setEditing(row) }]) : undefined}
        />
        <p className="muted settings-note">{t('ai.agents.guardNote')}</p>
      </Card>

      {props.canEdit && <TestRun agents={data.agents} />}

      {editing && (
        <AgentSheet
          row={editing}
          currency={data.currency}
          onClose={() => setEditing(null)}
          onSaved={(answer) => {
            setData(answer);
            setEditing(null);
            toast.show({ tone: 'success', message: t('ai.agents.saved', { agent: t(agentKey(editing.agent)) }) });
          }}
        />
      )}
    </div>
  );
}

/** An Owner sets one agent's on/off, autonomy and daily caps. */
function AgentSheet(props: { row: AgentRow; currency: string; onClose: () => void; onSaved: (answer: AiSettingsAnswer) => void }) {
  const { t } = useI18n();
  const { row } = props;
  const [enabled, setEnabled] = useState(row.enabled);
  const [autonomy, setAutonomy] = useState<Autonomy>(row.autonomy);
  const [actions, setActions] = useState(String(row.dailyActions));
  const [sends, setSends] = useState(String(row.dailySends));
  const [spend, setSpend] = useState(row.dailySpend);
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [busy, setBusy] = useState(false);
  const dirty = enabled !== row.enabled || autonomy !== row.autonomy || actions !== String(row.dailyActions) || sends !== String(row.dailySends) || spend !== row.dailySpend;

  async function submit(event?: FormEvent) {
    event?.preventDefault();
    const problems: Record<string, string> = {};
    if (!WHOLE.test(actions.trim())) problems.dailyActions = t('ai.agents.wholeNumber');
    if (!WHOLE.test(sends.trim())) problems.dailySends = t('ai.agents.wholeNumber');
    if (!BUDGET.test(spend.trim())) problems.dailySpend = t('ai.agents.amount');
    if (Object.keys(problems).length) {
      setErrors(problems);
      return;
    }
    setBusy(true);
    const result = await api<AiSettingsAnswer>(`/v1/ai/agents/${row.agent}`, {
      method: 'PATCH',
      body: { enabled, autonomy, dailyActions: Number(actions.trim()), dailySends: Number(sends.trim()), dailySpend: spend.trim() },
    });
    setBusy(false);
    if (!result.ok) {
      setErrors({ ...fieldErrors(result.problem), form: result.problem.message });
      return;
    }
    props.onSaved(result.data);
  }

  return (
    <SideSheet
      open
      dirty={dirty}
      onClose={props.onClose}
      title={t('ai.agents.editTitle', { agent: t(agentKey(row.agent)) })}
      description={t('ai.agents.editText')}
      footer={(requestClose) => (
        <>
          <Button onClick={requestClose}>{t('ai.cancel')}</Button>
          <Button variant="primary" icon="check" loading={busy} onClick={() => void submit()}>
            {t('ai.save')}
          </Button>
        </>
      )}
    >
      <form className="settings-sheet-form" noValidate onSubmit={(event) => void submit(event)}>
        {errors.form && <p className="settings-problem">{errors.form}</p>}
        <CheckboxField label={t('ai.agents.enabled')} checked={enabled} onChange={(event) => setEnabled(event.target.checked)} />
        <SelectField
          label={t('ai.agents.autonomy')}
          value={autonomy}
          help={t(AUTONOMY_KEYS[autonomy].help)}
          options={(['suggest', 'approve', 'limits'] as const).map((value) => ({ value, label: t(autonomyKey(value)) }))}
          onChange={(event) => setAutonomy(event.target.value as Autonomy)}
        />
        <TextField label={t('ai.agents.dailyActions')} inputMode="numeric" dir="ltr" value={actions} error={errors.dailyActions} onChange={(event) => setActions(event.target.value)} />
        <TextField label={t('ai.agents.dailySends')} inputMode="numeric" dir="ltr" value={sends} error={errors.dailySends} onChange={(event) => setSends(event.target.value)} />
        <TextField
          label={t('ai.agents.dailySpendIn', { currency: props.currency })}
          inputMode="decimal"
          dir="ltr"
          value={spend}
          error={errors.dailySpend}
          help={t('ai.agents.capsHelp')}
          onChange={(event) => setSpend(event.target.value)}
        />
      </form>
    </SideSheet>
  );
}

/** Owners: try an agent through the runtime. A dry run (the default) changes nothing. */
function TestRun(props: { agents: AgentRow[] }) {
  const { t } = useI18n();
  // M17-04: the outside assistant is driven from the assistant itself, never run here.
  const runnable = props.agents.filter((row) => !row.locked && row.agent !== 'assistant');
  const [agent, setAgent] = useState('audience');
  const [input, setInput] = useState('');
  const [dryRun, setDryRun] = useState(true);
  const [busy, setBusy] = useState(false);
  const [run, setRun] = useState<RunAnswer | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  async function start(event: FormEvent) {
    event.preventDefault();
    if (!input.trim()) {
      setProblem(t('ai.test.inputNeeded'));
      return;
    }
    setBusy(true);
    setProblem(null);
    const result = await api<RunAnswer>('/v1/ai/test-run', { method: 'POST', body: { agent, input: input.trim(), dryRun } });
    setBusy(false);
    if (!result.ok) {
      setRun(null);
      setProblem(result.problem.message || t('ai.saveFailed'));
      return;
    }
    setRun(result.data);
  }

  const stepColumns: GridColumn<RunStep>[] = [
    { id: 'seq', header: t('ai.test.step'), value: (step) => step.seq, align: 'end' },
    { id: 'what', header: t('ai.test.what'), value: (step) => (step.kind === 'model' ? t('ai.test.model') : (step.tool ?? '')), render: (step) => (step.kind === 'model' ? t('ai.test.model') : <span className="ltr">{step.tool}</span>), mobile: 'title' },
    {
      id: 'outcome',
      header: t('ai.test.outcome'),
      value: (step) => step.outcome,
      render: (step) => <StatusChip tone={OUTCOME_TONES[step.outcome] ?? 'neutral'}>{t(outcomeKey(step.outcome))}</StatusChip>,
      mobile: 'subtitle',
    },
    { id: 'tokens', header: t('ai.usage.tokens'), value: (step) => step.inputTokens + step.outputTokens, align: 'end', mobile: true },
  ];

  return (
    <Card title={t('ai.test.title')} icon="ai">
      <p className="muted settings-note">{t('ai.test.intro')}</p>
      <form className="settings-sheet-form" noValidate onSubmit={(event) => void start(event)}>
        <SelectField label={t('ai.test.agent')} value={agent} options={runnable.map((row) => ({ value: row.agent, label: t(agentKey(row.agent)) }))} onChange={(event) => setAgent(event.target.value)} />
        <TextAreaField label={t('ai.test.request')} help={t('ai.test.requestHelp')} value={input} maxLength={2000} rows={3} error={problem ?? undefined} onChange={(event) => setInput(event.target.value)} />
        <CheckboxField label={t('ai.test.dryRun')} checked={dryRun} onChange={(event) => setDryRun(event.target.checked)} />
        <div className="settings-actions">
          <Button type="submit" variant="primary" icon="ai" loading={busy}>
            {dryRun ? t('ai.test.preview') : t('ai.test.run')}
          </Button>
        </div>
      </form>
      {run && (
        <div className="ai-run" aria-live="polite">
          <p className="settings-note">
            <StatusChip tone={run.status === 'done' ? 'success' : 'warning'}>{t(RUN_KEYS[run.status] ?? 'ai.run.failed')}</StatusChip>{' '}
            {run.dryRun ? t('ai.test.wasDryRun') : t('ai.test.wasLive')}
          </p>
          {run.answer?.summary && <p className="ai-run-summary">{run.answer.summary}</p>}
          <DataGrid label={t('ai.test.steps')} columns={stepColumns} rows={run.steps} rowKey={(step) => String(step.seq)} />
          <p className="muted settings-note">{t('ai.test.cost', { cost: dollars(usd(run.cost)) })}</p>
        </div>
      )}
    </Card>
  );
}
