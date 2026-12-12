'use client';

import { Button, Card, CheckboxField, SelectField, SideSheet, SupportBanner, TextAreaField, TextField, TimeField, useToast } from '@whinora/whin-ui';
import { useMemo, useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { useI18n } from '@/i18n/i18n-provider';
import { type ApiProblem, api, fieldErrors } from '@/lib/api-client';
import {
  AD_PLATFORMS,
  camel,
  CONDITION_KINDS,
  type Condition,
  CONSENT_PURPOSES,
  CONTACT_FIELDS,
  type Definition,
  defaultConfig,
  EVENT_KINDS,
  type JourneyDetail,
  type JourneyNode,
  type JourneyOptions,
  keepPositions,
  placedIds,
  LEAD_STAGES,
  newNodeId,
  nextOf,
  NODE_TYPES,
  type NodeType,
  PREDICTION_VALUES,
  PUSH_CATEGORIES,
  SETTABLE_FIELDS,
  SETTABLE_LEAD_STATUSES,
  EVENT_TRIGGER_KINDS,
  TRIGGER_KINDS,
  type TriggerKind,
} from '@/lib/journeys';
import { nodeLabel, triggerLabel } from './journey-text';

const k = (value: string) => value as MessageKey;
export type Errors = Record<string, string>;

/**
 * The form-based step editor (M09-02, M09-03): the trigger, entry rule, goal and the steps, each
 * with its settings and where it goes next (an If / else has a yes and a no path). It saves the
 * same canvas-ready definition the canvas (M09-01) will draw. A live journey saves as a new version.
 */
export function JourneyEditor(props: { journey: JourneyDetail; options: JourneyOptions; onClose: () => void; onSaved: (detail: JourneyDetail) => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [definition, setDefinition] = useState<Definition>(() => structuredClone(props.journey.definition));
  const [newType, setNewType] = useState<NodeType>('send_email');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const [dirty, setDirty] = useState(false);
  const errors = fieldErrors(problem);
  const brandId = props.journey.brand.id;
  const live = props.journey.status !== 'draft';

  const change = (next: Definition) => {
    setDefinition(next);
    setDirty(true);
  };
  const setNode = (id: string, update: (node: JourneyNode) => JourneyNode) => change({ ...definition, nodes: definition.nodes.map((node) => (node.id === id ? update(node) : node)) });
  const setConfig = (id: string, patch: Record<string, unknown>) => setNode(id, (node) => ({ ...node, config: { ...node.config, ...patch } }));
  const setNext = (from: string, to: string, branch?: 'yes' | 'no') => {
    const edges = definition.edges.filter((edge) => !(edge.from === from && (branch ? edge.branch === branch : !edge.branch)));
    if (to) edges.push({ from, to, ...(branch ? { branch } : {}) });
    change({ ...definition, edges });
  };

  function addStep() {
    const id = newNodeId(definition, newType);
    const node: JourneyNode = { id, type: newType, position: { x: 0, y: 0 }, config: defaultConfig(newType) };
    // Linked after the last step that has no next step yet (the usual way to build a sequence).
    const tail = [...definition.nodes].reverse().find((item) => item.type !== 'branch' && item.type !== 'exit' && !nextOf(definition, item.id));
    change({
      ...definition,
      start: definition.start ?? id,
      nodes: [...definition.nodes, node],
      edges: tail && definition.start ? [...definition.edges, { from: tail.id, to: id }] : definition.edges,
    });
  }

  function removeStep(id: string) {
    const after = nextOf(definition, id);
    change({
      ...definition,
      start: definition.start === id ? after : definition.start,
      nodes: definition.nodes.filter((node) => node.id !== id),
      edges: definition.edges.filter((edge) => edge.from !== id && edge.to !== id),
    });
  }

  async function save() {
    setBusy(true);
    setProblem(null);
    const clean: Definition = {
      ...definition,
      nodes: definition.nodes.map((node) =>
        node.type === 'tag' ? { ...node, config: { ...node.config, add: ((node.config.add as string[]) ?? []).filter(Boolean), remove: ((node.config.remove as string[]) ?? []).filter(Boolean) } } : node,
      ),
    };
    const result = await api<JourneyDetail>(`/v1/journeys/${props.journey.id}`, { method: 'PUT', body: { definition: keepPositions(clean, placedIds(props.journey.definition)) } });
    setBusy(false);
    if (!result.ok) return setProblem(result.problem);
    toast.show({ tone: 'success', message: t('journeys.savedToast') });
    props.onSaved(result.data);
  }

  const nodeChoices = (except: string) => [{ value: '', label: t('journeys.editor.endHere') }, ...definition.nodes.filter((node) => node.id !== except).map((node, index) => ({ value: node.id, label: `${definition.nodes.indexOf(node) + 1 || index + 1}. ${nodeLabel(t, node.type)}` }))];
  const general = (problem?.fields ?? []).filter((field) => !/^definition\.(nodes\.\d+\.config|trigger|entry|goal)/.test(field.field));

  return (
    <SideSheet
      open
      size="lg"
      dirty={dirty}
      onClose={props.onClose}
      title={t('journeys.editor.title')}
      footer={(requestClose) => (
        <>
          <Button onClick={requestClose}>{t('journeys.cancel')}</Button>
          <Button variant="primary" loading={busy} onClick={() => void save()}>
            {t('journeys.save')}
          </Button>
        </>
      )}
    >
      <div className="journey-stack">
        {live && <SupportBanner title={t('journeys.detail.liveVersion', { n: props.journey.liveVersion ?? 1 })} text={t('journeys.detail.liveEditNote')} />}
        {general.length > 0 && (
          <SupportBanner
            tone="warning"
            title={t('journeys.editor.problems')}
            text={
              <ul className="journey-problems">
                {general.map((field) => (
                  <li key={field.field}>{field.message}</li>
                ))}
              </ul>
            }
          />
        )}
        <TriggerEditor definition={definition} options={props.options} brandId={brandId} errors={errors} onChange={change} />
        <Card title={t('journeys.editor.entry')}>
          <div className="journey-grid">
            <SelectField
              label={t('journeys.editor.entry')}
              value={definition.entry.reEntry}
              options={[
                { value: 'never', label: t('journeys.entry.never') },
                { value: 'after_exit', label: t('journeys.entry.afterExit') },
                { value: 'after_days', label: t('journeys.entry.afterDays', { n: definition.entry.days ?? 30 }) },
              ]}
              onChange={(event) => change({ ...definition, entry: { reEntry: event.target.value as Definition['entry']['reEntry'], days: event.target.value === 'after_days' ? (definition.entry.days ?? 30) : undefined } })}
            />
            {definition.entry.reEntry === 'after_days' && (
              <TextField label={t('journeys.editor.entryDays')} inputMode="numeric" value={String(definition.entry.days ?? '')} error={errors['definition.entry.days']} onChange={(event) => change({ ...definition, entry: { ...definition.entry, days: Number(event.target.value) || 0 } })} />
            )}
          </div>
          <CheckboxField label={t('journeys.editor.hasGoal')} checked={definition.goal !== null} onChange={(event) => change({ ...definition, goal: event.target.checked ? { condition: { kind: 'event', event: 'purchase', happened: true } } : null })} />
          {definition.goal && <ConditionEditor condition={definition.goal.condition} options={props.options} errors={errors} path="definition.goal.condition" onChange={(condition) => change({ ...definition, goal: { condition } })} />}
        </Card>
        <h3>{t('journeys.editor.steps')}</h3>
        {definition.nodes.length > 0 && (
          <SelectField label={t('journeys.editor.start')} value={definition.start ?? ''} error={errors['definition.start']} options={nodeChoices('').slice(1)} onChange={(event) => change({ ...definition, start: event.target.value })} />
        )}
        {definition.nodes.map((node, index) => (
          <Card
            key={node.id}
            title={t('journeys.editor.stepLabel', { n: index + 1, type: nodeLabel(t, node.type) })}
            actions={
              <Button size="sm" variant="tertiary" icon="delete" onClick={() => removeStep(node.id)}>
                {t('journeys.editor.remove')}
              </Button>
            }
          >
            <div className="journey-stack">
              <StepConfig node={node} index={index} options={props.options} brandId={brandId} errors={errors} onConfig={(patch) => setConfig(node.id, patch)} />
              {node.type === 'branch' ? (
                <div className="journey-grid">
                  <SelectField label={t('journeys.editor.ifYes')} value={nextOf(definition, node.id, 'yes') ?? ''} options={nodeChoices(node.id)} onChange={(event) => setNext(node.id, event.target.value, 'yes')} />
                  <SelectField label={t('journeys.editor.ifNo')} value={nextOf(definition, node.id, 'no') ?? ''} options={nodeChoices(node.id)} onChange={(event) => setNext(node.id, event.target.value, 'no')} />
                </div>
              ) : node.type !== 'exit' ? (
                <SelectField label={t('journeys.editor.next')} value={nextOf(definition, node.id) ?? ''} options={nodeChoices(node.id)} onChange={(event) => setNext(node.id, event.target.value)} />
              ) : null}
            </div>
          </Card>
        ))}
        <div className="journey-add">
          <SelectField label={t('journeys.editor.stepType')} value={newType} options={NODE_TYPES.map((type) => ({ value: type, label: nodeLabel(t, type) }))} onChange={(event) => setNewType(event.target.value as NodeType)} />
          <Button icon="add" onClick={addStep}>
            {t('journeys.editor.addStep')}
          </Button>
        </div>
      </div>
    </SideSheet>
  );
}

export function TriggerEditor(props: { definition: Definition; options: JourneyOptions; brandId: string; errors: Errors; onChange: (definition: Definition) => void }) {
  const { t } = useI18n();
  const { trigger } = props.definition;
  const set = (patch: Partial<Definition['trigger']>) => props.onChange({ ...props.definition, trigger: { ...trigger, ...patch } });
  const ofBrand = <T extends { brandId: string | null }>(list: T[]) => list.filter((item) => item.brandId === null || item.brandId === props.brandId);
  const err = (field: string): string | undefined => {
    return props.errors[`definition.trigger.${field}`];
  };
  return (
    <Card title={t('journeys.editor.trigger')}>
      <div className="journey-grid">
        <SelectField label={t('journeys.editor.triggerKind')} value={trigger.kind} error={err('kind')} options={TRIGGER_KINDS.map((kind) => ({ value: kind, label: triggerLabel(t, kind) }))} onChange={(event) => props.onChange({ ...props.definition, trigger: { kind: event.target.value as TriggerKind } })} />
        {trigger.kind === 'form_submitted' && (
          <SelectField label={t('journeys.editor.form')} value={trigger.formId ?? ''} error={err('formId')} options={[{ value: '', label: t('journeys.editor.anyForm') }, ...ofBrand(props.options.forms).map((item) => ({ value: item.id, label: item.name }))]} onChange={(event) => set({ formId: event.target.value || null })} />
        )}
        {trigger.kind === 'page_visit' && (
          <SelectField label={t('journeys.editor.page')} value={trigger.pageId ?? ''} error={err('pageId')} options={[{ value: '', label: t('journeys.editor.anyPage') }, ...ofBrand(props.options.pages).map((item) => ({ value: item.id, label: item.name }))]} onChange={(event) => set({ pageId: event.target.value || null })} />
        )}
        {trigger.kind === 'segment_joined' && (
          <SelectField label={t('journeys.editor.segment')} required value={trigger.segmentId ?? ''} error={err('segmentId')} placeholder={t('journeys.editor.choose')} options={ofBrand(props.options.segments).map((item) => ({ value: item.id, label: item.name }))} onChange={(event) => set({ segmentId: event.target.value || null })} />
        )}
        {trigger.kind === 'lead_stage_changed' && (
          <SelectField label={t('journeys.editor.stage')} value={trigger.stage ?? ''} error={err('stage')} options={[{ value: '', label: t('journeys.editor.anyStage') }, ...LEAD_STAGES.map((stage) => ({ value: stage, label: t(k(`journeys.stage.${stage}`)) }))]} onChange={(event) => set({ stage: event.target.value || null })} />
        )}
        {EVENT_TRIGGER_KINDS.includes(trigger.kind) && (
          <SelectField label={t('journeys.editor.event')} value={trigger.eventId ?? ''} error={err('eventId')} options={[{ value: '', label: t('journeys.editor.anyEvent') }, ...(props.options.events ?? []).filter((item) => item.brandId === props.brandId).map((item) => ({ value: item.id, label: item.name }))]} onChange={(event) => set({ eventId: event.target.value || null })} />
        )}
        {trigger.kind === 'crm_stage_changed' && <TextField label={t('journeys.editor.crmStage')} value={trigger.stage ?? ''} error={err('stage')} maxLength={60} onChange={(event) => set({ stage: event.target.value || null })} />}
        {trigger.kind === 'score_changed' && <TextField label={t('journeys.editor.atLeast')} required inputMode="numeric" value={trigger.atLeast ? String(trigger.atLeast) : ''} error={err('atLeast')} onChange={(event) => set({ atLeast: Number(event.target.value) || null })} />}
        {trigger.kind === 'purchase' && (
          <>
            <SelectField label={t('journeys.editor.purchaseSource')} value={trigger.source ?? 'any'} options={(['any', 'finance', 'manual'] as const).map((source) => ({ value: source, label: t(k(`journeys.editor.source.${source}`)) }))} onChange={(event) => set({ source: event.target.value as 'any' })} />
            <TextField label={t('journeys.editor.minAmount')} inputMode="decimal" dir="ltr" value={trigger.minAmount ?? ''} error={err('minAmount')} onChange={(event) => set({ minAmount: event.target.value.trim() || null })} />
          </>
        )}
        {trigger.kind === 'date' &&
          (props.options.dateFields.length === 0 ? (
            <p className="muted">{t('journeys.editor.noDateFields')}</p>
          ) : (
            <>
              <SelectField label={t('journeys.editor.dateField')} required value={trigger.field ?? ''} error={err('field')} placeholder={t('journeys.editor.choose')} options={props.options.dateFields.map((field) => ({ value: field.key, label: field.label }))} onChange={(event) => set({ field: event.target.value || null })} />
              <TextField label={t('journeys.editor.offsetDays')} inputMode="numeric" dir="ltr" value={String(trigger.offsetDays ?? 0)} error={err('offsetDays')} onChange={(event) => set({ offsetDays: Number(event.target.value) || 0 })} />
              <TimeField label={t('journeys.editor.time')} value={trigger.time ?? '10:00'} error={err('time')} onChange={(event) => set({ time: event.target.value })} />
            </>
          ))}
      </div>
    </Card>
  );
}

export function ConditionEditor(props: { condition: Condition; options: JourneyOptions; errors: Errors; path: string; onChange: (condition: Condition) => void }) {
  const { t } = useI18n();
  const c = props.condition;
  const err = (field: string): string | undefined => {
    return props.errors[`${props.path}.${field}`];
  };
  const fields = [...CONTACT_FIELDS.map((field) => ({ value: field, label: t(k(`journeys.field.${camel(field)}`)) })), ...props.options.customFields.map((field) => ({ value: `custom.${field.key}`, label: field.label }))];
  const switchKind = (kind: Condition['kind']) => {
    const fresh: Record<Condition['kind'], Condition> = {
      event: { kind: 'event', event: 'email_opened', happened: true },
      consent: { kind: 'consent', purpose: 'whatsapp', given: true },
      field: { kind: 'field', field: 'city', op: 'equals', value: '' },
      score: { kind: 'score', op: 'gte', value: 50 },
      tag: { kind: 'tag', tag: '', has: true },
      prediction: { kind: 'prediction', measure: 'clv_band', value: 'top' },
    };
    props.onChange(fresh[kind]);
  };
  return (
    <div className="journey-grid">
      <SelectField label={t('journeys.editor.condition')} value={c.kind} options={CONDITION_KINDS.map((kind) => ({ value: kind, label: t(k(`journeys.editor.cond.${kind}`)), disabled: kind === 'prediction' && props.options.predictions === false }))} onChange={(event) => switchKind(event.target.value as Condition['kind'])} />
      {c.kind === 'event' && (
        <>
          <SelectField label={t('journeys.editor.event')} value={c.event} error={err('event')} options={EVENT_KINDS.map((event) => ({ value: event, label: t(k(`journeys.event.${camel(event)}`)) }))} onChange={(event) => props.onChange({ ...c, event: event.target.value })} />
          <SelectField label={t('journeys.editor.op')} value={c.happened ? 'yes' : 'no'} options={[{ value: 'yes', label: t('journeys.editor.happened') }, { value: 'no', label: t('journeys.editor.didNotHappen') }]} onChange={(event) => props.onChange({ ...c, happened: event.target.value === 'yes' })} />
        </>
      )}
      {c.kind === 'consent' && (
        <>
          <SelectField label={t('journeys.editor.purpose')} value={c.purpose} error={err('purpose')} options={CONSENT_PURPOSES.map((purpose) => ({ value: purpose, label: t(k(`journeys.purpose.${purpose}`)) }))} onChange={(event) => props.onChange({ ...c, purpose: event.target.value })} />
          <SelectField label={t('journeys.editor.op')} value={c.given ? 'yes' : 'no'} options={[{ value: 'yes', label: t('journeys.editor.given') }, { value: 'no', label: t('journeys.editor.notGiven') }]} onChange={(event) => props.onChange({ ...c, given: event.target.value === 'yes' })} />
        </>
      )}
      {c.kind === 'field' && (
        <>
          <SelectField label={t('journeys.editor.field')} value={c.field} error={err('field')} options={fields} onChange={(event) => props.onChange({ ...c, field: event.target.value })} />
          <SelectField label={t('journeys.editor.op')} value={c.op} options={(['equals', 'not_equals', 'contains', 'is_set', 'is_not_set'] as const).map((op) => ({ value: op, label: t(k(`journeys.editor.op.${camel(op)}`)) }))} onChange={(event) => props.onChange({ ...c, op: event.target.value as 'equals' })} />
          {c.op !== 'is_set' && c.op !== 'is_not_set' && <TextField label={t('journeys.editor.value')} value={c.value ?? ''} error={err('value')} maxLength={200} onChange={(event) => props.onChange({ ...c, value: event.target.value })} />}
        </>
      )}
      {c.kind === 'score' && (
        <>
          <SelectField label={t('journeys.editor.op')} value={c.op} options={[{ value: 'gte', label: t('journeys.editor.op.gte') }, { value: 'lt', label: t('journeys.editor.op.lt') }]} onChange={(event) => props.onChange({ ...c, op: event.target.value as 'gte' })} />
          <TextField label={t('journeys.editor.value')} inputMode="numeric" value={String(c.value)} error={err('value')} onChange={(event) => props.onChange({ ...c, value: Number(event.target.value) || 0 })} />
        </>
      )}
      {c.kind === 'prediction' && (
        <>
          <SelectField
            label={t('journeys.editor.prediction')}
            value={c.measure}
            error={err('measure')}
            options={(Object.keys(PREDICTION_VALUES) as (keyof typeof PREDICTION_VALUES)[]).map((measure) => ({ value: measure, label: t(k(`journeys.prediction.${camel(measure)}`)) }))}
            onChange={(event) => {
              const measure = event.target.value as keyof typeof PREDICTION_VALUES;
              props.onChange({ kind: 'prediction', measure, value: PREDICTION_VALUES[measure][0] });
            }}
          />
          <SelectField
            label={t('journeys.editor.value')}
            value={c.value}
            error={err('value')}
            options={PREDICTION_VALUES[c.measure].map((value) => ({ value, label: t(k(`journeys.prediction.${camel(c.measure)}.${camel(value)}`)) }))}
            onChange={(event) => props.onChange({ ...c, value: event.target.value })}
          />
        </>
      )}
      {c.kind === 'tag' && (
        <>
          <TextField label={t('journeys.editor.tag')} value={c.tag} error={err('tag')} maxLength={40} onChange={(event) => props.onChange({ ...c, tag: event.target.value })} />
          <SelectField label={t('journeys.editor.op')} value={c.has ? 'yes' : 'no'} options={[{ value: 'yes', label: t('journeys.editor.has') }, { value: 'no', label: t('journeys.editor.hasNot') }]} onChange={(event) => props.onChange({ ...c, has: event.target.value === 'yes' })} />
        </>
      )}
    </div>
  );
}

export function StepConfig(props: { node: JourneyNode; index: number; options: JourneyOptions; brandId: string; errors: Errors; onConfig: (patch: Record<string, unknown>) => void }) {
  const { t } = useI18n();
  const { node, options } = props;
  const c = node.config;
  const at = `definition.nodes.${props.index}.config`;
  const err = (field: string): string | undefined => {
    return props.errors[`${at}.${field}`];
  };
  const str = (value: unknown) => (typeof value === 'string' ? value : '');
  const members = options.members.map((member) => ({ value: member.id, label: member.name }));
  const templates = useMemo(() => options.templates.filter((item) => item.brandId === props.brandId), [options.templates, props.brandId]);
  const offer = (c.offer ?? {}) as Record<string, string>;
  const offerFields = (
    <div className="journey-grid">
      <TextField label={t('journeys.editor.offerCode')} value={offer.offer_code ?? ''} error={err('offer.offer_code')} maxLength={200} onChange={(event) => props.onConfig({ offer: { ...offer, offer_code: event.target.value } })} />
      <TextField label={t('journeys.editor.offerEndDate')} value={offer.offer_end_date ?? ''} error={err('offer.offer_end_date')} maxLength={200} onChange={(event) => props.onConfig({ offer: { ...offer, offer_end_date: event.target.value } })} />
      <TextField label={t('journeys.editor.storeLink')} dir="ltr" value={offer.store_link ?? ''} error={err('offer.store_link')} maxLength={200} onChange={(event) => props.onConfig({ offer: { ...offer, store_link: event.target.value } })} />
    </div>
  );
  switch (node.type) {
    case 'send_email':
    case 'send_sms':
      return (
        <>
          <SelectField
            label={t('journeys.editor.template')}
            required
            value={str(c.templateId)}
            error={err('templateId')}
            placeholder={t('journeys.editor.chooseTemplate')}
            options={templates.filter((item) => item.channel === (node.type === 'send_email' ? 'email' : 'sms')).map((item) => ({ value: item.id, label: item.name }))}
            onChange={(event) => props.onConfig({ templateId: event.target.value || null })}
          />
          {node.type === 'send_email' && templates.some((item) => item.id === c.templateId && item.personal) && <SupportBanner tone="warning" title={t('journeys.editor.personalFallbacksTitle')} text={t('journeys.editor.personalFallbacks')} />}
          {node.type === 'send_sms' && offerFields}
        </>
      );
    case 'send_whatsapp': {
      const choices = options.whatsapp.filter((item) => item.brandId === props.brandId);
      return (
        <>
          <SelectField
            label={t('journeys.editor.template')}
            required
            value={c.template ? `${str(c.template)}|${str(c.language)}` : ''}
            error={err('template') ?? err('language')}
            placeholder={t('journeys.editor.chooseTemplate')}
            options={choices.map((item) => ({ value: `${item.name}|${item.language}`, label: `${item.label} (${item.language})` }))}
            onChange={(event) => {
              const [template, language] = event.target.value.split('|');
              props.onConfig({ template: template || null, language: language || null });
            }}
          />
          {offerFields}
        </>
      );
    }
    case 'send_push':
      return (
        <div className="journey-grid">
          <TextField label={t('journeys.editor.pushTitle')} required value={str(c.title)} error={err('title')} maxLength={60} onChange={(event) => props.onConfig({ title: event.target.value })} />
          <TextField label={t('journeys.editor.pushBody')} required value={str(c.body)} error={err('body')} maxLength={180} onChange={(event) => props.onConfig({ body: event.target.value })} />
          <TextField label={t('journeys.editor.pushUrl')} dir="ltr" value={str(c.url)} error={err('url')} onChange={(event) => props.onConfig({ url: event.target.value || null })} />
          <SelectField label={t('journeys.editor.category')} value={str(c.category) || 'promotional'} options={PUSH_CATEGORIES.map((category) => ({ value: category, label: t(k(`journeys.editor.category.${category}`)) }))} onChange={(event) => props.onConfig({ category: event.target.value })} />
        </div>
      );
    case 'wait':
      return (
        <>
          <div className="journey-grid">
            <SelectField label={t('journeys.editor.waitMode')} value={c.mode === 'until' ? 'until' : 'duration'} options={[{ value: 'duration', label: t('journeys.editor.waitDuration') }, { value: 'until', label: t('journeys.editor.waitUntil') }]} onChange={(event) => props.onConfig(event.target.value === 'until' ? { mode: 'until', time: '10:00' } : { mode: 'duration', amount: 1, unit: 'days' })} />
            {c.mode === 'until' ? (
              <TimeField label={t('journeys.editor.untilTime')} value={str(c.time)} error={err('time')} onChange={(event) => props.onConfig({ time: event.target.value })} />
            ) : (
              <>
                <TextField label={t('journeys.editor.amount')} inputMode="numeric" value={String(c.amount ?? '')} error={err('amount')} onChange={(event) => props.onConfig({ amount: Number(event.target.value) || null })} />
                <SelectField label={t('journeys.editor.unit')} value={str(c.unit) || 'days'} options={(['minutes', 'hours', 'days'] as const).map((unit) => ({ value: unit, label: t(k(`journeys.editor.unit.${unit}`)) }))} onChange={(event) => props.onConfig({ unit: event.target.value })} />
              </>
            )}
          </div>
          <CheckboxField label={t('journeys.editor.quietHours')} checked={c.quietHours !== false} onChange={(event) => props.onConfig({ quietHours: event.target.checked })} />
        </>
      );
    case 'branch':
      return <ConditionEditor condition={(c.condition as Condition) ?? { kind: 'event', event: 'email_opened', happened: true }} options={options} errors={props.errors} path={`${at}.condition`} onChange={(condition) => props.onConfig({ condition })} />;
    case 'update_field':
      return (
        <div className="journey-grid">
          <SelectField
            label={t('journeys.editor.updateField')}
            required
            value={str(c.field)}
            error={err('field')}
            placeholder={t('journeys.editor.choose')}
            options={[...SETTABLE_FIELDS.map((field) => ({ value: field, label: t(k(`journeys.field.${camel(field)}`)) })), ...options.customFields.map((field) => ({ value: `custom.${field.key}`, label: field.label }))]}
            onChange={(event) => props.onConfig({ field: event.target.value || null })}
          />
          <TextField label={t('journeys.editor.updateValue')} value={str(c.value)} error={err('value')} maxLength={200} onChange={(event) => props.onConfig({ value: event.target.value })} />
        </div>
      );
    case 'tag':
      return (
        <>
          <div className="journey-grid">
            <TextField label={t('journeys.editor.tagsAdd')} value={((c.add as string[]) ?? []).join(', ')} error={err('add')} onChange={(event) => props.onConfig({ add: event.target.value.split(',').map((tag) => tag.trimStart()) })} />
            <TextField label={t('journeys.editor.tagsRemove')} value={((c.remove as string[]) ?? []).join(', ')} error={err('remove')} onChange={(event) => props.onConfig({ remove: event.target.value.split(',').map((tag) => tag.trimStart()) })} />
          </div>
          <CheckboxField label={t('journeys.editor.rescore')} checked={c.rescore !== false} onChange={(event) => props.onConfig({ rescore: event.target.checked })} />
        </>
      );
    case 'list':
      return (
        <div className="journey-grid">
          <SelectField label={t('journeys.editor.list')} required value={str(c.listId)} error={err('listId')} placeholder={t('journeys.editor.choose')} options={options.lists.filter((item) => item.brandId === null || item.brandId === props.brandId).map((item) => ({ value: item.id, label: item.name }))} onChange={(event) => props.onConfig({ listId: event.target.value || null })} />
          <SelectField label={t('journeys.editor.listAction')} value={str(c.action) || 'add'} options={[{ value: 'add', label: t('journeys.editor.listAdd') }, { value: 'remove', label: t('journeys.editor.listRemove') }]} onChange={(event) => props.onConfig({ action: event.target.value })} />
        </div>
      );
    case 'lead_stage':
      return <SelectField label={t('journeys.editor.leadStatus')} required value={str(c.status)} error={err('status')} placeholder={t('journeys.editor.choose')} options={SETTABLE_LEAD_STATUSES.map((status) => ({ value: status, label: t(k(`journeys.stage.${status}`)) }))} onChange={(event) => props.onConfig({ status: event.target.value || null })} />;
    case 'assign_owner':
      return <SelectField label={t('journeys.editor.member')} required value={str(c.userId)} error={err('userId')} placeholder={t('journeys.editor.chooseMember')} options={members} onChange={(event) => props.onConfig({ userId: event.target.value || null })} />;
    case 'create_task':
      return (
        <div className="journey-grid">
          <TextField label={t('journeys.editor.taskTitle')} required value={str(c.title)} error={err('title')} maxLength={200} onChange={(event) => props.onConfig({ title: event.target.value })} />
          <TextField label={t('journeys.editor.dueInDays')} inputMode="numeric" value={String(c.dueInDays ?? 1)} error={err('dueInDays')} onChange={(event) => props.onConfig({ dueInDays: Number(event.target.value) || 0 })} />
          <SelectField label={t('journeys.editor.taskOwner')} value={str(c.ownerId)} error={err('ownerId')} options={[{ value: '', label: '—' }, ...members]} onChange={(event) => props.onConfig({ ownerId: event.target.value || null })} />
        </div>
      );
    case 'notify':
      return (
        <div className="journey-grid">
          <SelectField label={t('journeys.editor.member')} required value={str(c.userId)} error={err('userId')} placeholder={t('journeys.editor.chooseMember')} options={members} onChange={(event) => props.onConfig({ userId: event.target.value || null })} />
          <TextAreaField label={t('journeys.editor.note')} value={str(c.note)} error={err('note')} maxLength={300} onChange={(event) => props.onConfig({ note: event.target.value })} />
        </div>
      );
    case 'ad_audience':
      return (
        <>
          <div className="journey-grid">
            <SelectField label={t('journeys.editor.platform')} value={str(c.platform) || 'meta'} options={AD_PLATFORMS.map((platform) => ({ value: platform, label: t(k(`journeys.platform.${platform}`)) }))} onChange={(event) => props.onConfig({ platform: event.target.value })} />
            <TextField label={t('journeys.editor.audience')} required value={str(c.audience)} error={err('audience')} maxLength={80} onChange={(event) => props.onConfig({ audience: event.target.value })} />
            <SelectField label={t('journeys.editor.adAction')} value={str(c.action) || 'add'} options={[{ value: 'add', label: t('journeys.editor.adAdd') }, { value: 'remove', label: t('journeys.editor.adRemove') }]} onChange={(event) => props.onConfig({ action: event.target.value })} />
          </div>
          <p className="muted">{t('journeys.editor.adHelp')}</p>
        </>
      );
    case 'webhook':
      return (
        <>
          <TextField label={t('journeys.editor.webhookUrl')} required dir="ltr" value={str(c.url)} error={err('url')} maxLength={500} onChange={(event) => props.onConfig({ url: event.target.value })} />
          <p className="muted">{t('journeys.editor.webhookHelp')}</p>
        </>
      );
    case 'crm':
      return <p className="muted">{t('journeys.editor.crmHelp')}</p>;
    case 'exit':
      return <p className="muted">{t('journeys.editor.exitHelp')}</p>;
  }
}
