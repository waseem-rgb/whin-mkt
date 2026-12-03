'use client';

import { Button, Card, EmptyState, FactList, IconButton, SelectField, StatusChip, SupportBanner, TextField, useToast } from '@whinora/whin-ui';
import { AiChip } from '@whinora/whin-ui/mkt';
import { useCallback, useEffect, useState } from 'react';
import type { Suggestion } from '@/components/ai/contact-tag-suggestion';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { type ApiProblem, api, fieldErrors } from '@/lib/api-client';
import { BEHAVIOUR_EVENTS, type BehaviourRule, FIT_FIELDS, FIT_OPERATORS, type FitRule, ruleIdFrom, type ScoringModel, type ScoringRule, signed } from '@/lib/scoring';

type Brand = { id: string; name: string };
// Any of a fit or behaviour rule's parts.
type RuleChange = { [part in keyof FitRule | keyof BehaviourRule]?: unknown };

/**
 * Settings › Lead scoring (M08-04): the company's model (and any brand's own), its fit and
 * behaviour rules with points, caps and decay, the MQL threshold, "Score everyone now", and the
 * Lead agent's "Suggest weights" from won and lost deals (the AI chip). Everyone with
 * campaigns:view reads it; company:edit changes it.
 */
export function ScoringSettings(props: { models: ScoringModel[]; canEdit: boolean; canAi: boolean; brands: Brand[]; timeZone: string }) {
  const { t } = useI18n();
  const toast = useToast();
  const [models, setModels] = useState(props.models);
  const [selected, setSelected] = useState(props.models[0]?.id ?? '');
  const [newBrand, setNewBrand] = useState('');
  const [busy, setBusy] = useState(false);
  const model = models.find((item) => item.id === selected) ?? null;
  const free = props.brands.filter((brand) => !models.some((item) => item.brand?.id === brand.id));
  const hasCompany = models.some((item) => item.brand === null);

  async function create(brandId: string | null) {
    setBusy(true);
    const result = await api<ScoringModel>('/v1/scoring/models', { method: 'POST', body: { brandId, name: brandId ? `${props.brands.find((brand) => brand.id === brandId)?.name ?? ''} · ${t('scoring.title')}` : t('scoring.title') } });
    setBusy(false);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    setModels((current) => [...current, result.data]);
    setSelected(result.data.id);
    setNewBrand('');
    toast.show({ tone: 'success', message: t('scoring.created') });
  }

  const replace = (next: ScoringModel) => setModels((current) => current.map((item) => (item.id === next.id ? next : item)));

  return (
    <div className="settings-stack">
      <p className="muted">{t('scoring.intro')}</p>
      {models.length === 0 ? (
        <EmptyState
          title={t('scoring.emptyTitle')}
          text={t('scoring.emptyText')}
          action={
            props.canEdit ? (
              <Button variant="primary" icon="add" loading={busy} onClick={() => void create(null)}>
                {t('scoring.createCompany')}
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="scoring-models">
          <SelectField
            label={t('scoring.model')}
            value={selected}
            options={models.map((item) => ({ value: item.id, label: item.brand ? t('scoring.brandModel', { brand: item.brand.name }) : t('scoring.companyModel') }))}
            onChange={(event) => setSelected(event.target.value)}
          />
          {props.canEdit && (free.length > 0 || !hasCompany) && (
            <div className="scoring-new">
              <SelectField
                label={t('scoring.addFor')}
                value={newBrand}
                options={[{ value: '', label: t('scoring.chooseBrand') }, ...(hasCompany ? [] : [{ value: 'company', label: t('scoring.companyModel') }]), ...free.map((brand) => ({ value: brand.id, label: brand.name }))]}
                onChange={(event) => setNewBrand(event.target.value)}
              />
              <Button icon="add" disabled={!newBrand} loading={busy} onClick={() => void create(newBrand === 'company' ? null : newBrand)}>
                {t('scoring.add')}
              </Button>
            </div>
          )}
        </div>
      )}
      {model && <ModelEditor key={`${model.id}-${model.version}`} model={model} canEdit={props.canEdit} canAi={props.canAi} timeZone={props.timeZone} onSaved={replace} />}
    </div>
  );
}

function ModelEditor(props: { model: ScoringModel; canEdit: boolean; canAi: boolean; timeZone: string; onSaved: (model: ScoringModel) => void }) {
  const { t } = useI18n();
  const tk = (key: string, values?: Record<string, string | number>) => t(key.replace(/_/g, "-") as MessageKey, values);
  const toast = useToast();
  const [name, setName] = useState(props.model.name);
  const [threshold, setThreshold] = useState(String(props.model.mqlThreshold));
  const [rules, setRules] = useState<ScoringRule[]>(props.model.rules);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState('');
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const errors = fieldErrors(problem);
  const readOnly = !props.canEdit;

  const update = (index: number, change: RuleChange) => {
    setRules((current) => current.map((rule, at) => (at === index ? ({ ...rule, ...change } as ScoringRule) : rule)));
    setDirty(true);
  };

  function add(kind: 'fit' | 'behaviour') {
    const taken = rules.map((rule) => rule.id);
    const rule: ScoringRule =
      kind === 'fit'
        ? { id: ruleIdFrom('fit', taken), kind, label: '', field: 'country', operator: 'equals', value: '', points: 10 }
        : { id: ruleIdFrom('activity', taken), kind, label: '', event: 'form_submitted', points: 10, cap: 30, windowDays: 90, decay: { kind: 'half_life', days: 30 } };
    setRules((current) => [...current, rule]);
    setDirty(true);
  }

  async function save() {
    setBusy('save');
    setProblem(null);
    const result = await api<ScoringModel>(`/v1/scoring/models/${props.model.id}`, { method: 'PUT', body: { name, mqlThreshold: Number(threshold), rules, version: props.model.version } });
    setBusy('');
    if (!result.ok) {
      setProblem(result.problem);
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    toast.show({ tone: 'success', message: t('scoring.saved') });
    props.onSaved(result.data);
  }

  async function recompute() {
    setBusy('recompute');
    const result = await api<{ scored: number; changed: number; becameMql: number }>(`/v1/scoring/models/${props.model.id}/recompute`, { method: 'POST' });
    setBusy('');
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    toast.show({ tone: 'success', message: t('scoring.recomputed', result.data) });
    const fresh = await api<ScoringModel>(`/v1/scoring/models/${props.model.id}`);
    if (fresh.ok) props.onSaved(fresh.data);
  }

  const problems = (problem?.fields ?? []).map((item) => {
    const match = /^rules\.(\d+)\.?(.*)$/.exec(item.field);
    const rule = match ? rules[Number(match[1])] : undefined;
    return rule ? `${rule.label || rule.id}: ${item.message}` : item.message;
  });
  const fit = rules.map((rule, index) => ({ rule, index })).filter((item) => item.rule.kind === 'fit');
  const behaviour = rules.map((rule, index) => ({ rule, index })).filter((item) => item.rule.kind === 'behaviour');

  return (
    <>
      <Card
        title={props.model.brand ? t('scoring.brandModel', { brand: props.model.brand.name }) : t('scoring.companyModel')}
        titleAs="h2"
        actions={
          props.canEdit && (
            <Button icon="refresh" loading={busy === 'recompute'} disabled={dirty} onClick={() => void recompute()}>
              {t('scoring.recompute')}
            </Button>
          )
        }
      >
        <FactList
          facts={[
            { id: 'scored', label: t('scoring.scored'), value: String(props.model.counts.scored) },
            { id: 'mql', label: t('scoring.mqlCount'), value: String(props.model.counts.mql) },
            { id: 'run', label: t('scoring.lastRun'), value: props.model.lastRunAt ? formatDateTime(t, props.model.lastRunAt, props.timeZone) : t('scoring.never') },
            { id: 'by', label: t('scoring.updatedBy'), value: `${props.model.updatedBy} · ${formatDateTime(t, props.model.updatedAt, props.timeZone)}` },
          ]}
        />
        <div className="scoring-grid">
          <TextField label={t('scoring.name')} required value={name} readOnly={readOnly} error={errors.name} onChange={(event) => (setName(event.target.value), setDirty(true))} />
          <TextField
            label={t('scoring.threshold')}
            help={t('scoring.thresholdHelp')}
            required
            type="number"
            min={1}
            max={1000}
            dir="ltr"
            value={threshold}
            readOnly={readOnly}
            error={errors.mqlThreshold}
            onChange={(event) => (setThreshold(event.target.value), setDirty(true))}
          />
        </div>
        {readOnly && <p className="muted">{t('scoring.readOnly')}</p>}
      </Card>

      {problems.length > 0 && (
        <SupportBanner
          title={problem?.message ?? ''}
          text={
            <ul className="scoring-problems">
              {problems.map((text) => (
                <li key={text}>{text}</li>
              ))}
            </ul>
          }
        />
      )}

      <Card title={t('scoring.fitTitle')} titleAs="h2">
        <p className="muted">{t('scoring.fitHelp')}</p>
        <ol className="scoring-rules">
          {fit.map(({ rule, index }) => {
            const item = rule as FitRule;
            const custom = item.field.startsWith('custom:');
            return (
              <li key={`${item.id}-${index}`} className="scoring-rule">
                <TextField label={t('scoring.ruleLabel')} value={item.label} readOnly={readOnly} onChange={(event) => update(index, { label: event.target.value })} />
                <SelectField
                  label={t('scoring.field')}
                  value={custom ? 'custom' : item.field}
                  disabled={readOnly}
                  options={[...FIT_FIELDS.map((field) => ({ value: field, label: tk(`scoring.fitField.${field}`) })), { value: 'custom', label: t('scoring.fitField.custom') }]}
                  onChange={(event) => update(index, { field: event.target.value === 'custom' ? 'custom:job_title' : event.target.value })}
                />
                {custom && <TextField label={t('scoring.customKey')} dir="ltr" value={item.field.slice(7)} readOnly={readOnly} onChange={(event) => update(index, { field: `custom:${event.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '')}` })} />}
                <SelectField label={t('scoring.operator')} value={item.operator} disabled={readOnly} options={FIT_OPERATORS.map((operator) => ({ value: operator, label: tk(`scoring.op.${operator}`) }))} onChange={(event) => update(index, { operator: event.target.value as FitRule['operator'], value: event.target.value === 'is_set' ? null : event.target.value === 'in' ? [] : '' })} />
                {item.operator !== 'is_set' && (
                  <TextField
                    label={item.operator === 'in' ? t('scoring.values') : t('scoring.value')}
                    help={item.operator === 'in' ? t('scoring.valuesHelp') : undefined}
                    value={Array.isArray(item.value) ? item.value.join(', ') : (item.value ?? '')}
                    readOnly={readOnly}
                    onChange={(event) => update(index, { value: item.operator === 'in' ? event.target.value.split(',').map((value) => value.trim()).filter(Boolean) : event.target.value })}
                  />
                )}
                <PointsField value={item.points} readOnly={readOnly} onChange={(points) => update(index, { points })} />
                {!readOnly && <IconButton icon="delete" label={t('scoring.removeRule')} onClick={() => (setRules((current) => current.filter((_, at) => at !== index)), setDirty(true))} />}
              </li>
            );
          })}
        </ol>
        {!readOnly && (
          <Button size="sm" icon="add" onClick={() => add('fit')}>
            {t('scoring.addFit')}
          </Button>
        )}
      </Card>

      <Card title={t('scoring.behaviourTitle')} titleAs="h2">
        <p className="muted">{t('scoring.behaviourHelp')}</p>
        <ol className="scoring-rules">
          {behaviour.map(({ rule, index }) => {
            const item = rule as BehaviourRule;
            return (
              <li key={`${item.id}-${index}`} className="scoring-rule">
                <TextField label={t('scoring.ruleLabel')} value={item.label} readOnly={readOnly} onChange={(event) => update(index, { label: event.target.value })} />
                <SelectField label={t('scoring.event')} value={item.event} disabled={readOnly} options={BEHAVIOUR_EVENTS.map((event) => ({ value: event, label: tk(`scoring.eventName.${event}`) }))} onChange={(event) => update(index, { event: event.target.value as BehaviourRule['event'] })} />
                <PointsField value={item.points} readOnly={readOnly} onChange={(points) => update(index, { points })} />
                <TextField label={t('scoring.cap')} type="number" min={1} max={1000} dir="ltr" value={String(item.cap)} readOnly={readOnly} onChange={(event) => update(index, { cap: Number(event.target.value) })} />
                <TextField label={t('scoring.window')} type="number" min={1} max={730} dir="ltr" value={String(item.windowDays)} readOnly={readOnly} onChange={(event) => update(index, { windowDays: Number(event.target.value) })} />
                <SelectField
                  label={t('scoring.decay')}
                  value={item.decay.kind}
                  disabled={readOnly}
                  options={[
                    { value: 'none', label: t('scoring.decayNone') },
                    { value: 'half_life', label: t('scoring.decayHalfLife') },
                    { value: 'step', label: t('scoring.decayStep') },
                  ]}
                  onChange={(event) => update(index, { decay: event.target.value === 'half_life' ? { kind: 'half_life', days: 30 } : event.target.value === 'step' ? { kind: 'step', lose: 1, everyDays: 7 } : { kind: 'none' } })}
                />
                {item.decay.kind === 'half_life' && <TextField label={t('scoring.halfLifeDays')} type="number" min={1} dir="ltr" value={String(item.decay.days)} readOnly={readOnly} onChange={(event) => update(index, { decay: { kind: 'half_life', days: Number(event.target.value) } })} />}
                {item.decay.kind === 'step' && (
                  <>
                    <TextField label={t('scoring.stepLose')} type="number" min={1} dir="ltr" value={String(item.decay.lose)} readOnly={readOnly} onChange={(event) => update(index, { decay: { ...(item.decay as { kind: 'step'; lose: number; everyDays: number }), lose: Number(event.target.value) } })} />
                    <TextField label={t('scoring.stepEvery')} type="number" min={1} dir="ltr" value={String(item.decay.everyDays)} readOnly={readOnly} onChange={(event) => update(index, { decay: { ...(item.decay as { kind: 'step'; lose: number; everyDays: number }), everyDays: Number(event.target.value) } })} />
                  </>
                )}
                {!readOnly && <IconButton icon="delete" label={t('scoring.removeRule')} onClick={() => (setRules((current) => current.filter((_, at) => at !== index)), setDirty(true))} />}
              </li>
            );
          })}
        </ol>
        {!readOnly && (
          <Button size="sm" icon="add" onClick={() => add('behaviour')}>
            {t('scoring.addBehaviour')}
          </Button>
        )}
      </Card>

      {!readOnly && (
        <div className="scoring-actions">
          <Button variant="primary" icon="save" loading={busy === 'save'} disabled={!dirty} onClick={() => void save()}>
            {t('scoring.save')}
          </Button>
          <span className="muted">{t('scoring.saveHelp')}</span>
        </div>
      )}

      {props.canEdit && props.canAi && <WeightsSuggestion model={props.model} onApplied={props.onSaved} />}
    </>
  );
}

function PointsField(props: { value: number; readOnly: boolean; onChange: (points: number) => void }) {
  const { t } = useI18n();
  return <TextField label={t('scoring.points')} help={t('scoring.pointsHelp')} type="number" min={-100} max={100} dir="ltr" value={String(props.value)} readOnly={props.readOnly} onChange={(event) => props.onChange(Number(event.target.value))} />;
}

type Weight = { ruleId: string; points: number };
const weightsOf = (value: unknown): Weight[] => (Array.isArray(value) ? value.filter((item): item is Weight => typeof item?.ruleId === 'string' && typeof item?.points === 'number') : []);

/** The Lead agent's "Suggest weights" (AI chip): from won vs lost deals; Accept, Change, Dismiss, Undo for 30 s. */
function WeightsSuggestion(props: { model: ScoringModel; onApplied: (model: ScoringModel) => void }) {
  const { t } = useI18n();
  const tk = (key: string, values?: Record<string, string | number>) => t(key.replace(/_/g, "-") as MessageKey, values);
  const toast = useToast();
  const [suggestion, setSuggestion] = useState<Suggestion | null>(null);
  const [editing, setEditing] = useState<Weight[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');

  const load = useCallback(async () => {
    const result = await api<{ items: Suggestion[] }>(`/v1/ai/suggestions?targetType=scoring_weights&targetId=${encodeURIComponent(props.model.id)}`);
    if (result.ok) setSuggestion(result.data.items[0] ?? null);
  }, [props.model.id]);

  useEffect(() => {
    void load();
  }, [load]);

  async function call(path: string, body: Record<string, unknown> = {}): Promise<Suggestion | null> {
    setBusy(true);
    setProblem('');
    const result = await api<Suggestion>(path, { method: 'POST', body });
    setBusy(false);
    if (!result.ok) {
      setProblem(result.problem.message || t('scoring.ai.failed'));
      return null;
    }
    return result.data;
  }

  async function refresh() {
    const fresh = await api<ScoringModel>(`/v1/scoring/models/${props.model.id}`);
    if (fresh.ok) props.onApplied(fresh.data);
  }

  async function decide(action: 'accept' | 'dismiss' | 'undo' | 'change', value?: Weight[]) {
    if (!suggestion) return;
    const decided = await call(`/v1/ai/suggestions/${suggestion.id}/${action}`, value ? { value } : {});
    if (!decided) return;
    setEditing(null);
    if (decided.status === 'dismissed' || decided.status === 'undone') {
      setSuggestion(null);
      toast.show({ tone: 'info', message: decided.status === 'undone' ? t('copilot.chip.undone') : t('copilot.chip.dismissed') });
    } else setSuggestion(decided);
    if (decided.status !== 'dismissed') await refresh();
  }

  const ruleName = (id: string) => {
    const rule = props.model.rules.find((item) => item.id === id);
    return rule ? rule.label || (rule.kind === 'fit' ? rule.field : tk(`scoring.eventName.${rule.event}`)) : id;
  };
  const current = (id: string) => props.model.rules.find((item) => item.id === id)?.points ?? 0;
  const shown = suggestion && (suggestion.status === 'proposed' || suggestion.undoSecondsLeft > 0);
  const weights = weightsOf(suggestion?.status === 'proposed' ? suggestion.proposed : suggestion?.finalValue);
  const labels = {
    level: { high: t('copilot.chip.level.high'), medium: t('copilot.chip.level.medium'), low: t('copilot.chip.level.low') },
    why: t('copilot.chip.why'),
    accept: t('copilot.chip.accept'),
    change: t('copilot.chip.change'),
    dismiss: t('copilot.chip.dismiss'),
    accepted: t('copilot.chip.accepted'),
    undoFor: (seconds: number) => t('copilot.chip.undoFor', { seconds }),
  };
  const reasons = (suggestion?.reasons ?? []).map((reason) => tk(`scoring.reason.${reason.code.replace(/_/g, '-')}`, reason.params));

  return (
    <Card title={t('scoring.ai.title')} icon="ai" titleAs="h2">
      <p className="muted">{t('scoring.ai.help')}</p>
      {shown ? (
        <AiChip
          title={t('scoring.ai.title')}
          confidence={suggestion.confidence}
          reasons={reasons}
          labels={labels}
          state={suggestion.status === 'proposed' ? 'open' : 'accepted'}
          busy={busy}
          undoSeconds={suggestion.status === 'proposed' ? 30 : suggestion.undoSecondsLeft}
          onAccept={editing === null ? () => void decide('accept') : undefined}
          onChange={() => setEditing(weights)}
          onDismiss={() => void decide('dismiss')}
          onUndo={() => void decide('undo')}
        >
          <ul className="scoring-weights">
            {weights.map((weight) => (
              <li key={weight.ruleId}>
                <bdi>{ruleName(weight.ruleId)}</bdi>: {t('scoring.ai.fromTo', { from: signed(suggestion.status === 'proposed' ? current(weight.ruleId) : weight.points), to: signed(weight.points) })}
              </li>
            ))}
          </ul>
        </AiChip>
      ) : (
        <Button icon="ai" loading={busy} onClick={() => void call('/v1/ai/suggestions/scoring-weights', { modelId: props.model.id }).then((made) => made && setSuggestion(made))}>
          {t('scoring.ai.suggest')}
        </Button>
      )}
      {editing && suggestion?.status === 'proposed' && (
        <div className="scoring-grid">
          {editing.map((weight, at) => (
            <TextField key={weight.ruleId} label={ruleName(weight.ruleId)} type="number" min={-100} max={100} dir="ltr" value={String(weight.points)} onChange={(event) => setEditing((list) => (list ?? []).map((item, index) => (index === at ? { ...item, points: Number(event.target.value) } : item)))} />
          ))}
          <div className="scoring-actions">
            <Button variant="primary" size="sm" loading={busy} onClick={() => void decide('change', editing)}>
              {t('scoring.ai.saveChange')}
            </Button>
            <Button size="sm" onClick={() => setEditing(null)}>
              {t('scoring.ai.cancel')}
            </Button>
          </div>
        </div>
      )}
      {problem && (
        <p className="field-error" role="alert">
          {problem}
        </p>
      )}
      {suggestion?.status === 'accepted' && <StatusChip tone="success">{t('copilot.chip.accepted')}</StatusChip>}
    </Card>
  );
}
