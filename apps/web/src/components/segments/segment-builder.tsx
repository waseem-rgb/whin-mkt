'use client';

import { COMMITTEE_ROLES, ROLE_KEYS } from '@/lib/accounts';
import { Button, Card, CheckboxField, ConfirmDialog, FilterSelect, IconButton, PageHeader, SegmentedControl, StatusChip, TextAreaField, TextField, useToast } from '@whinora/whin-ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { formatNumber, type Grouping } from '@/i18n/format';
import { useI18n } from '@/i18n/i18n-provider';
import { SegmentAiDraft } from './segment-ai-draft';
import { LANGUAGE_NAMES } from '@/i18n/locale-basics';
import { api } from '@/lib/api-client';
import { consentKey, type CustomField, fieldLabel, PURPOSES, type Purpose, purposeKey } from '@/lib/contacts';
import {
  type Condition,
  CONTACT_FIELDS,
  type PredictionCondition,
  type PredictionMeasure,
  countConditions,
  defaultValue,
  emptyRules,
  eventTypeKey,
  fieldKey,
  isGroup,
  kindOfCondition,
  MAX_CONDITIONS,
  MAX_DEPTH,
  newCondition,
  OPERATORS_OF,
  operatorKey,
  PAGE_EVENTS,
  type RealtimeStats,
  REALTIME_MAX_MINUTES,
  type Preview,
  listOf,
  RULE_CHANNELS,
  RULE_EVENTS,
  type RuleDocument,
  type RuleGroup,
  type RuleValue,
  type Segment,
  splitList,
} from '@/lib/segments';

export type BuilderContext = {
  fields: CustomField[];
  brands: { id: string; name: string }[];
  owners: { id: string; name: string }[];
  /** Lists and segments a rule may reference. */
  references: Pick<Segment, 'id' | 'kind' | 'name'>[];
  /** WD-222: a score condition needs scores:view (false: not offered). */
  scores?: boolean;
};

type Change<T> = (next: T) => void;

/** One condition: what (field / event / consent / list), how (operator) and the value. */
function ConditionRow(props: { condition: Condition; context: BuilderContext; onChange: Change<Condition>; onRemove: () => void; readOnly: boolean }) {
  const { t, locale } = useI18n();
  const { condition, context } = props;
  const whatValue = condition.type === 'field' ? `field:${condition.field}` : condition.type === 'custom' ? `custom:${condition.key}` : condition.type;
  const pickWhat = (value: string) => {
    if (value.startsWith('field:')) {
      const field = value.slice(6);
      const spec = CONTACT_FIELDS.find((item) => item.id === field)!;
      const operator = OPERATORS_OF[spec.kind][0]!;
      return props.onChange({ type: 'field', field, operator, value: defaultValue(spec.kind, operator) });
    }
    if (value.startsWith('custom:')) {
      const key = value.slice(7);
      const kind = kindOfCondition({ type: 'custom', key, operator: '' }, context.fields);
      const operator = OPERATORS_OF[kind][0]!;
      return props.onChange({ type: 'custom', key, operator, value: defaultValue(kind, operator) });
    }
    if (value === 'event') return props.onChange({ type: 'event', event: 'purchase', did: true });
    if (value === 'consent') return props.onChange({ type: 'consent', purpose: 'email', status: 'given' });
    if (value === 'survey') return props.onChange({ type: 'survey', did: true, category: ['detractor'] });
    if (value === 'score') return props.onChange({ type: 'score', model: 'churn', band: ['high'] });
    if (value === 'prediction') return props.onChange({ type: 'prediction', measure: 'clv', band: ['top'] });
    if (value === 'account') return props.onChange({ type: 'account', role: ['decision_maker'] });
    if (value === 'member' && context.references[0]) return props.onChange({ type: 'member', of: context.references[0].id, member: true });
  };
  const disabled = props.readOnly;
  const activeFields = context.fields.filter((field) => field.status === 'active');

  let how: React.ReactNode = null;
  if (condition.type === 'field' || condition.type === 'custom') {
    const kind = kindOfCondition(condition, context.fields);
    const custom = condition.type === 'custom' ? context.fields.find((field) => field.key === condition.key) : undefined;
    how = (
      <>
        <FilterSelect
          label={t('segments.operator')}
          value={condition.operator}
          disabled={disabled}
          options={OPERATORS_OF[kind].map((operator) => ({ value: operator, label: t(operatorKey(operator)) }))}
          onChange={(e) => props.onChange({ ...condition, operator: e.target.value, value: defaultValue(kind, e.target.value) })}
        />
        <ValueInput kind={kind} operator={condition.operator} value={condition.value} options={custom?.options ?? []} context={context} disabled={disabled} onChange={(value) => props.onChange({ ...condition, value })} />
      </>
    );
  } else if (condition.type === 'event') {
    how = (
      <>
        <FilterSelect
          label={t('segments.didOrNot')}
          value={condition.did ? 'did' : 'not'}
          disabled={disabled}
          options={[
            { value: 'did', label: t('segments.did') },
            { value: 'not', label: t('segments.didNot') },
          ]}
          onChange={(e) => props.onChange({ ...condition, did: e.target.value === 'did' })}
        />
        <FilterSelect
          label={t('segments.eventType')}
          value={condition.event}
          disabled={disabled}
          options={RULE_EVENTS.map((event) => ({ value: event, label: t(eventTypeKey(event)) }))}
          onChange={(e) =>
            props.onChange({
              ...condition,
              event: e.target.value,
              amountAtLeast: e.target.value === 'purchase' ? condition.amountAtLeast : undefined,
              pathStartsWith: PAGE_EVENTS.includes(e.target.value) ? condition.pathStartsWith : undefined,
              name: e.target.value === 'site_event' ? condition.name : undefined,
              property: e.target.value === 'site_event' || PAGE_EVENTS.includes(e.target.value) ? condition.property : undefined,
            })
          }
        />
        <FilterSelect
          label={t('segments.channel')}
          value={condition.channel ?? ''}
          placeholder={t('segments.anyChannel')}
          disabled={disabled}
          options={RULE_CHANNELS.map((channel) => ({ value: channel, label: t(purposeKey(channel)) }))}
          onChange={(e) => props.onChange({ ...condition, channel: e.target.value || undefined })}
        />
        <TextField
          className="rule-number"
          label={t('segments.atLeastTimes')}
          type="number"
          min={1}
          inputMode="numeric"
          value={condition.atLeast ?? 1}
          disabled={disabled}
          onChange={(e) => props.onChange({ ...condition, atLeast: Math.max(1, Number(e.target.value) || 1) })}
        />
        <TextField
          className="rule-number"
          label={t('segments.inLastDays')}
          type="number"
          min={1}
          inputMode="numeric"
          placeholder={t('segments.ever')}
          value={condition.lastDays ?? ''}
          disabled={disabled || condition.lastMinutes !== undefined}
          onChange={(e) => props.onChange({ ...condition, lastDays: Number(e.target.value) > 0 ? Number(e.target.value) : undefined })}
        />
        <TextField
          className="rule-number"
          label={t('segments.inLastMinutes')}
          help={t('segments.inLastMinutesHint')}
          type="number"
          min={1}
          max={REALTIME_MAX_MINUTES}
          inputMode="numeric"
          value={condition.lastMinutes ?? ''}
          disabled={disabled}
          onChange={(e) => {
            const minutes = Math.min(REALTIME_MAX_MINUTES, Math.floor(Number(e.target.value)));
            props.onChange({ ...condition, lastMinutes: minutes > 0 ? minutes : undefined, ...(minutes > 0 ? { lastDays: undefined, from: undefined, to: undefined } : {}) });
          }}
        />
        {PAGE_EVENTS.includes(condition.event) && (
          <TextField
            label={t('segments.pathStartsWith')}
            placeholder={t('segments.pathPlaceholder')}
            dir="ltr"
            value={condition.pathStartsWith ?? ''}
            disabled={disabled}
            onChange={(e) => {
              const path = e.target.value.trim();
              props.onChange({ ...condition, pathStartsWith: path ? (path.startsWith('/') ? path : `/${path}`) : undefined });
            }}
          />
        )}
        {condition.event === 'site_event' && (
          <TextField label={t('segments.eventName')} dir="ltr" value={condition.name ?? ''} disabled={disabled} onChange={(e) => props.onChange({ ...condition, name: e.target.value.trim() || undefined })} />
        )}
        {(condition.event === 'site_event' || PAGE_EVENTS.includes(condition.event)) && (
          <>
            <TextField
              label={t('segments.propertyKey')}
              dir="ltr"
              value={condition.property?.key ?? ''}
              disabled={disabled}
              onChange={(e) => {
                const key = e.target.value.trim();
                props.onChange({ ...condition, property: key ? { key, value: condition.property?.value ?? '' } : undefined });
              }}
            />
            {condition.property && (
              <TextField
                label={t('segments.propertyValue')}
                dir="ltr"
                value={String(condition.property.value)}
                disabled={disabled}
                onChange={(e) => props.onChange({ ...condition, property: { key: condition.property!.key, value: e.target.value } })}
              />
            )}
          </>
        )}
        {condition.event === 'purchase' && (
          <TextField
            className="rule-number"
            label={t('segments.amountAtLeast')}
            inputMode="decimal"
            dir="ltr"
            value={condition.amountAtLeast ?? ''}
            disabled={disabled}
            onChange={(e) => props.onChange({ ...condition, amountAtLeast: e.target.value.trim() || undefined })}
          />
        )}
      </>
    );
  } else if (condition.type === 'consent') {
    how = (
      <>
        <FilterSelect
          label={t('segments.purpose')}
          value={condition.purpose}
          disabled={disabled}
          options={PURPOSES.map((purpose) => ({ value: purpose, label: t(purposeKey(purpose)) }))}
          onChange={(e) => props.onChange({ ...condition, purpose: e.target.value as Purpose })}
        />
        <FilterSelect
          label={t('segments.consentStatus')}
          value={condition.status}
          disabled={disabled}
          options={(['given', 'withdrawn', 'objected', 'none'] as const).map((status) => ({ value: status, label: t(consentKey(status === 'none' ? null : status)) }))}
          onChange={(e) => props.onChange({ ...condition, status: e.target.value as typeof condition.status })}
        />
      </>
    );
  } else if (condition.type === 'account') {
    // M21-05: in a B2B account with a committee role and an account score, or not in one.
    const notIn = condition.inAccount === false;
    how = (
      <>
        <FilterSelect
          label={t('accounts.segment.role')}
          value={notIn ? 'none' : (condition.role?.[0] ?? '')}
          disabled={disabled}
          options={[
            { value: '', label: t('accounts.segment.anyRole') },
            ...COMMITTEE_ROLES.map((role) => ({ value: role, label: t(ROLE_KEYS[role]) })),
            { value: 'none', label: t('accounts.segment.notIn') },
          ]}
          onChange={(e) =>
            props.onChange(
              e.target.value === 'none'
                ? { type: 'account', inAccount: false }
                : { type: 'account', ...(e.target.value ? { role: [e.target.value] } : {}), ...(condition.scoreAtLeast !== undefined ? { scoreAtLeast: condition.scoreAtLeast } : {}) },
            )
          }
        />
        {!notIn && (
          <FilterSelect
            label={t('accounts.segment.scoreAtLeast')}
            value={condition.scoreAtLeast === undefined ? '' : String(condition.scoreAtLeast)}
            disabled={disabled}
            options={[{ value: '', label: t('accounts.filter.any') }, ...['20', '40', '60', '80'].map((value) => ({ value, label: value }))]}
            onChange={(e) => {
              const { scoreAtLeast: _old, ...rest } = condition;
              props.onChange(e.target.value ? { ...rest, scoreAtLeast: Number(e.target.value) } : rest);
            }}
          />
        )}
      </>
    );
  } else if (condition.type === 'prediction') {
    // M24-07: an M24 prediction (profiling consent is always required).
    const fresh: Record<PredictionMeasure, PredictionCondition> = {
      clv: { type: 'prediction', measure: 'clv', band: ['top'] },
      p_alive: { type: 'prediction', measure: 'p_alive', atLeast: 50 },
      next_purchase: { type: 'prediction', measure: 'next_purchase', withinDays: 30 },
      discount: { type: 'prediction', measure: 'discount', band: ['high'] },
      best_channel: { type: 'prediction', measure: 'best_channel', channel: ['email'] },
      affinity: { type: 'prediction', measure: 'affinity', product: '' },
    };
    const m = condition.measure;
    how = (
      <>
        <FilterSelect
          label={t('segments.prediction.measure')}
          value={m}
          disabled={disabled}
          options={(Object.keys(fresh) as PredictionMeasure[]).map((one) => ({ value: one, label: t(`segments.prediction.${one === 'p_alive' ? 'pAlive' : one === 'next_purchase' ? 'nextPurchase' : one === 'best_channel' ? 'bestChannel' : one}` as MessageKey) }))}
          onChange={(e) => props.onChange(fresh[e.target.value as PredictionMeasure])}
        />
        {(m === 'clv' || m === 'discount') && (
          <FilterSelect
            label={t('segments.prediction.band')}
            value={condition.band?.[0] ?? ''}
            disabled={disabled}
            options={(m === 'clv' ? (['top', 'middle', 'low'] as const) : (['high', 'medium', 'low'] as const)).map((band) => ({ value: band, label: t(`segments.prediction.${m}.${band}` as MessageKey) }))}
            onChange={(e) => props.onChange({ type: 'prediction', measure: m, band: [e.target.value as 'top'] })}
          />
        )}
        {m === 'p_alive' && (
          <FilterSelect
            label={t('segments.prediction.atLeast')}
            value={String(condition.atLeast ?? 50)}
            disabled={disabled}
            options={['25', '50', '75', '90'].map((value) => ({ value, label: t('segments.prediction.percent', { n: value }) }))}
            onChange={(e) => props.onChange({ type: 'prediction', measure: 'p_alive', atLeast: Number(e.target.value) })}
          />
        )}
        {m === 'next_purchase' && (
          <FilterSelect
            label={t('segments.prediction.when')}
            value={condition.overdue ? 'overdue' : String(condition.withinDays ?? 30)}
            disabled={disabled}
            options={[...['7', '14', '30', '60'].map((value) => ({ value, label: t('segments.prediction.within', { n: value }) })), { value: 'overdue', label: t('segments.prediction.overdue') }]}
            onChange={(e) => props.onChange(e.target.value === 'overdue' ? { type: 'prediction', measure: 'next_purchase', overdue: true } : { type: 'prediction', measure: 'next_purchase', withinDays: Number(e.target.value) })}
          />
        )}
        {m === 'best_channel' && (
          <FilterSelect
            label={t('segments.prediction.channel')}
            value={condition.channel?.[0] ?? 'email'}
            disabled={disabled}
            options={(['email', 'whatsapp', 'sms', 'push'] as const).map((channel) => ({ value: channel, label: t(`predict.channel.${channel}` as MessageKey) }))}
            onChange={(e) => props.onChange({ type: 'prediction', measure: 'best_channel', channel: [e.target.value as 'email'] })}
          />
        )}
        {m === 'affinity' && (
          <TextField label={t('segments.prediction.product')} value={condition.product ?? ''} disabled={disabled} maxLength={200} onChange={(e) => props.onChange({ type: 'prediction', measure: 'affinity', product: e.target.value })} />
        )}
      </>
    );
  } else if (condition.type === 'score') {
    // M17-03: a predicted score in a band (profiling consent is always required).
    how = (
      <>
        <FilterSelect
          label={t('segments.score.model')}
          value={condition.model}
          disabled={disabled}
          options={[
            { value: 'churn', label: t('segments.score.churn') },
            { value: 'conversion', label: t('segments.score.conversion') },
          ]}
          onChange={(e) => props.onChange({ ...condition, model: e.target.value as 'churn' | 'conversion' })}
        />
        <FilterSelect
          label={t('segments.score.band')}
          value={condition.band?.[0] ?? 'high'}
          disabled={disabled}
          options={(['high', 'medium', 'low'] as const).map((band) => ({ value: band, label: t(`segments.score.${band}` as MessageKey) }))}
          onChange={(e) => props.onChange({ type: 'score', model: condition.model, band: [e.target.value as 'high' | 'medium' | 'low'] })}
        />
      </>
    );
  } else if (condition.type === 'survey') {
    // M16-03: the latest survey category, or an answer to one question.
    const mode = condition.category ? 'category' : condition.question !== undefined ? 'answer' : 'any';
    how = (
      <>
        <FilterSelect
          label={t('segments.didOrNot')}
          value={condition.did ? 'did' : 'not'}
          disabled={disabled}
          options={[
            { value: 'did', label: t('segments.survey.is') },
            { value: 'not', label: t('segments.survey.isNot') },
          ]}
          onChange={(e) => props.onChange({ ...condition, did: e.target.value === 'did' })}
        />
        <FilterSelect
          label={t('segments.survey.what')}
          value={mode === 'category' ? condition.category![0]! : mode}
          disabled={disabled}
          options={[
            { value: 'promoter', label: t('segments.survey.promoter') },
            { value: 'passive', label: t('segments.survey.passive') },
            { value: 'detractor', label: t('segments.survey.detractor') },
            { value: 'answer', label: t('segments.survey.answer') },
            { value: 'any', label: t('segments.survey.any') },
          ]}
          onChange={(e) => {
            const { category: _c, question: _q, answer: _a, ...rest } = condition;
            const value = e.target.value;
            if (value === 'answer') return props.onChange({ ...rest, question: '', answer: '' });
            if (value === 'any') return props.onChange(rest);
            props.onChange({ ...rest, category: [value as 'promoter' | 'passive' | 'detractor'] });
          }}
        />
        {mode === 'answer' && (
          <>
            <TextField label={t('segments.survey.question')} dir="ltr" value={condition.question ?? ''} disabled={disabled} onChange={(e) => props.onChange({ ...condition, question: e.target.value.trim() })} />
            <TextField label={t('segments.survey.value')} value={condition.answer ?? ''} disabled={disabled} onChange={(e) => props.onChange({ ...condition, answer: e.target.value })} />
          </>
        )}
        <TextField
          className="rule-number"
          label={t('segments.inLastDays')}
          type="number"
          min={1}
          inputMode="numeric"
          placeholder={t('segments.ever')}
          value={condition.lastDays ?? ''}
          disabled={disabled}
          onChange={(e) => props.onChange({ ...condition, lastDays: Number(e.target.value) > 0 ? Number(e.target.value) : undefined })}
        />
      </>
    );
  } else {
    how = (
      <>
        <FilterSelect
          label={t('segments.memberOrNot')}
          value={condition.member ? 'in' : 'out'}
          disabled={disabled}
          options={[
            { value: 'in', label: t('segments.isMember') },
            { value: 'out', label: t('segments.isNotMember') },
          ]}
          onChange={(e) => props.onChange({ ...condition, member: e.target.value === 'in' })}
        />
        <FilterSelect
          label={t('segments.listOrSegment')}
          value={condition.of}
          disabled={disabled}
          options={context.references.map((item) => ({ value: item.id, label: `${item.name} · ${t(item.kind === 'list' ? 'segments.kindList' : 'segments.kindSegment')}` }))}
          onChange={(e) => props.onChange({ ...condition, of: e.target.value })}
        />
      </>
    );
  }

  return (
    <div className="rule-row" role="group" aria-label={t('segments.condition')}>
      <FilterSelect
        label={t('segments.what')}
        value={whatValue}
        disabled={disabled}
        options={[]}
        groups={[
          { label: t('segments.group.contact'), options: CONTACT_FIELDS.map((field) => ({ value: `field:${field.id}`, label: t(fieldKey(field.id)) })) },
          ...(activeFields.length ? [{ label: t('segments.group.custom'), options: activeFields.map((field) => ({ value: `custom:${field.key}`, label: fieldLabel(field, locale) })) }] : []),
          {
            label: t('segments.group.other'),
            options: [
              { value: 'event', label: t('segments.what.event') },
              { value: 'consent', label: t('segments.what.consent') },
              { value: 'survey', label: t('segments.what.survey') },
              { value: 'score', label: t('segments.what.score'), disabled: context.scores === false },
              { value: 'prediction', label: t('segments.what.prediction'), disabled: context.scores === false },
              { value: 'account', label: t('accounts.segment.what') },
              { value: 'member', label: t('segments.what.member'), disabled: !context.references.length },
            ],
          },
        ]}
        onChange={(e) => pickWhat(e.target.value)}
      />
      {how}
      {!props.readOnly && <IconButton icon="close" label={t('segments.removeCondition')} onClick={props.onRemove} />}
    </div>
  );
}

function ValueInput(props: { kind: keyof typeof OPERATORS_OF; operator: string; value: RuleValue | undefined; options: string[]; context: BuilderContext; disabled: boolean; onChange: Change<RuleValue> }) {
  const { t } = useI18n();
  const { kind, operator, value } = props;
  if (operator === 'is_empty' || operator === 'is_not_empty') return null;
  if (operator === 'within_last_days' || operator === 'more_than_days_ago') {
    return <TextField className="rule-number" label={t('segments.days')} type="number" min={1} inputMode="numeric" value={typeof value === 'number' ? value : ''} disabled={props.disabled} onChange={(e) => props.onChange(Math.max(1, Number(e.target.value) || 1))} />;
  }
  if (operator === 'between') {
    const range = (value as { from: string; to: string }) ?? { from: '', to: '' };
    return (
      <>
        <TextField label={t('segments.from')} type="date" value={range.from} disabled={props.disabled} onChange={(e) => props.onChange({ ...range, from: e.target.value })} />
        <TextField label={t('segments.to')} type="date" value={range.to} disabled={props.disabled} onChange={(e) => props.onChange({ ...range, to: e.target.value })} />
      </>
    );
  }
  if (operator === 'before' || operator === 'after') return <TextField label={t('segments.date')} type="date" value={String(value ?? '')} disabled={props.disabled} onChange={(e) => props.onChange(e.target.value)} />;
  const list = Array.isArray(value) ? value : [];
  const pick = (options: { value: string; label: string }[]) => (
    <FilterSelect label={t('segments.value')} value={list[0] ?? ''} placeholder={t('segments.choose')} disabled={props.disabled} options={options} onChange={(e) => props.onChange(e.target.value ? [e.target.value] : [])} />
  );
  if (kind === 'language') return pick((['en', 'ar', 'hi'] as const).map((code) => ({ value: code, label: LANGUAGE_NAMES[code] })));
  if (kind === 'brand') return pick(props.context.brands.map((brand) => ({ value: brand.id, label: brand.name })));
  if (kind === 'owner') return pick(props.context.owners.map((owner) => ({ value: owner.id, label: owner.name })));
  if (kind === 'custom_select') return pick(props.options.map((option) => ({ value: option, label: option })));
  if (Array.isArray(value)) {
    return (
      <TextField
        label={kind === 'codes' ? t('segments.countryCodes') : t('segments.listValues')}
        dir={kind === 'codes' ? 'ltr' : undefined}
        value={list.join(', ')}
        disabled={props.disabled}
        onChange={(e) => props.onChange(splitList(kind === 'codes' ? e.target.value.toUpperCase() : e.target.value))}
      />
    );
  }
  return (
    <TextField
      label={t('segments.value')}
      type={kind === 'custom_number' ? 'number' : 'text'}
      value={value === undefined ? '' : String(value)}
      disabled={props.disabled}
      onChange={(e) => props.onChange(kind === 'custom_number' ? Number(e.target.value) : e.target.value)}
    />
  );
}

/** An AND / OR group: its rows, nested groups (up to 3 levels), add and remove. */
function GroupEditor(props: { group: RuleGroup; depth: number; context: BuilderContext; total: number; onChange: Change<RuleGroup>; onRemove?: () => void; readOnly: boolean }) {
  const { t } = useI18n();
  const { group } = props;
  const set = (index: number, rule: RuleGroup | Condition) => props.onChange({ ...group, rules: group.rules.map((item, at) => (at === index ? rule : item)) });
  const remove = (index: number) => props.onChange({ ...group, rules: group.rules.filter((_item, at) => at !== index) });
  const full = props.total >= MAX_CONDITIONS;
  return (
    <div className={`rule-group depth-${props.depth}`}>
      <div className="rule-group-head">
        <SegmentedControl
          label={t('segments.match')}
          value={group.op}
          options={[
            { value: 'and', label: t('segments.and') },
            { value: 'or', label: t('segments.or') },
          ]}
          onChange={(op) => !props.readOnly && props.onChange({ ...group, op })}
        />
        <span className="muted small">{t(group.op === 'and' ? 'segments.matchAll' : 'segments.matchAny')}</span>
        {props.onRemove && !props.readOnly && (
          <Button size="sm" variant="tertiary" icon="close" onClick={props.onRemove}>
            {t('segments.removeGroup')}
          </Button>
        )}
      </div>
      {group.rules.map((rule, index) => (
        <div key={index} className="rule-item">
          {index > 0 && <span className="rule-joiner">{t(group.op === 'and' ? 'segments.and' : 'segments.or')}</span>}
          {isGroup(rule) ? (
            <GroupEditor group={rule} depth={props.depth + 1} context={props.context} total={props.total} readOnly={props.readOnly} onChange={(next) => set(index, next)} onRemove={() => remove(index)} />
          ) : (
            <ConditionRow condition={rule} context={props.context} readOnly={props.readOnly} onChange={(next) => set(index, next)} onRemove={() => remove(index)} />
          )}
        </div>
      ))}
      {!props.readOnly && (
        <div className="rule-group-actions">
          <Button size="sm" icon="add" disabled={full} onClick={() => props.onChange({ ...group, rules: [...group.rules, newCondition()] })}>
            {t('segments.addCondition')}
          </Button>
          {props.depth < MAX_DEPTH && (
            <Button size="sm" icon="add" disabled={full} onClick={() => props.onChange({ ...group, rules: [...group.rules, { op: group.op === 'and' ? 'or' : 'and', rules: [newCondition()] }] })}>
              {t('segments.addGroup')}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * The segment builder (M01-06): readable rule rows, AND / OR groups, the live count with the
 * "left out" line and a sample, the consent filter, save / rename / duplicate / archive.
 */
/** M21-06: members now, joins and leaves in the last hour, and the time from event to membership. */
function RealtimeCard(props: { segmentId: string; initial: RealtimeStats | null; grouping: Grouping }) {
  const { t } = useI18n();
  const [stats, setStats] = useState<RealtimeStats | null>(props.initial);
  useEffect(() => {
    const timer = window.setInterval(async () => {
      const result = await api<RealtimeStats>(`/v1/segments/${props.segmentId}/realtime`);
      if (result.ok) setStats(result.data);
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [props.segmentId]);
  const seconds = (ms: number | null) => (ms === null ? '–' : t('segments.rt.seconds', { value: (ms / 1000).toFixed(1) }));
  return (
    <Card title={t('segments.rt.title')} aria-live="polite">
      <p className="muted small">{t('segments.rt.hint')}</p>
      {stats ? (
        <dl className="segment-rt">
          <div>
            <dt>{t('segments.rt.members')}</dt>
            <dd>{formatNumber(stats.members, props.grouping)}</dd>
          </div>
          <div>
            <dt>{t('segments.rt.joined')}</dt>
            <dd>{formatNumber(stats.joinedLastHour, props.grouping)}</dd>
          </div>
          <div>
            <dt>{t('segments.rt.left')}</dt>
            <dd>{formatNumber(stats.leftLastHour, props.grouping)}</dd>
          </div>
          <div>
            <dt>{t('segments.rt.p50')}</dt>
            <dd>{seconds(stats.latency.p50)}</dd>
          </div>
          <div>
            <dt>{t('segments.rt.p95')}</dt>
            <dd>{seconds(stats.latency.p95)}</dd>
          </div>
        </dl>
      ) : (
        <p className="muted">{t('segments.rt.none')}</p>
      )}
    </Card>
  );
}

export function SegmentBuilder(props: {
  segment: Segment | null;
  context: BuilderContext;
  canEdit: boolean;
  canIncludeNonConsented: boolean;
  canViewContacts: boolean;
  /** Agency: segments belong to one of their brands. */
  brandRequired: boolean;
  grouping: Grouping;
  /** M02-02: values filled in by a WHIN AI button (a new segment only); the person saves. */
  prefill?: { rules?: RuleDocument; name?: string; describe?: string };
  /** M01-07: may ask the Audience agent for a draft (agents:use). */
  canDraft?: boolean;
  /** M21-06: a real-time segment's figures (refreshed every 15 seconds on the page). */
  realtime?: RealtimeStats | null;
}) {
  const { t, locale } = useI18n();
  const count = (value: number) => formatNumber(value, props.grouping);
  const router = useRouter();
  const toast = useToast();
  const existing = props.segment;
  const [name, setName] = useState(existing?.name ?? props.prefill?.name ?? '');
  const [description, setDescription] = useState(existing?.description ?? '');
  const [brandId, setBrandId] = useState(existing?.brandId ?? (props.brandRequired ? (props.context.brands[0]?.id ?? '') : ''));
  const [rules, setRules] = useState<RuleDocument>(existing?.rules ?? props.prefill?.rules ?? emptyRules());
  const [marketableFor, setMarketableFor] = useState<Purpose[]>(existing?.marketableFor ?? ['email']);
  const [includeAll, setIncludeAll] = useState(existing?.includeNonConsented ?? false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewState, setPreviewState] = useState<'loading' | 'ready' | 'incomplete' | 'failed'>('loading');
  const [nameError, setNameError] = useState<string | undefined>();
  const [saving, setSaving] = useState(false);
  const [confirmArchive, setConfirmArchive] = useState(false);
  const sequence = useRef(0);
  const readOnly = !props.canEdit || existing?.status === 'archived';
  const total = countConditions(rules.root);

  useEffect(() => {
    const ticket = ++sequence.current;
    setPreviewState('loading');
    const timer = window.setTimeout(async () => {
      const result = await api<Preview>('/v1/segments/preview', {
        method: 'POST',
        body: { rules, marketableFor, includeNonConsented: includeAll, brandId: brandId || null, ...(existing ? { segmentId: existing.id } : {}) },
      });
      if (ticket !== sequence.current) return;
      if (result.ok) {
        setPreview(result.data);
        setPreviewState('ready');
      } else setPreviewState(result.problem.status === 400 ? 'incomplete' : 'failed');
    }, 400);
    return () => window.clearTimeout(timer);
  }, [rules, marketableFor, includeAll, brandId, existing]);

  const purposesText = listOf(locale, marketableFor.map((purpose) => t(purposeKey(purpose))));

  async function save() {
    if (!name.trim()) {
      setNameError(t('segments.nameRequired'));
      return;
    }
    setSaving(true);
    const body = { name: name.trim(), description: description.trim() || null, rules, marketableFor, includeNonConsented: includeAll, ...(existing ? {} : { brandId: brandId || null }) };
    const result = existing ? await api<Segment>(`/v1/segments/${existing.id}`, { method: 'PATCH', body }) : await api<Segment>('/v1/segments', { method: 'POST', body });
    setSaving(false);
    if (!result.ok) {
      const nameProblem = result.problem.fields.find((field) => field.field === 'name');
      if (nameProblem) setNameError(nameProblem.message);
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    toast.show({ tone: 'success', message: t('segments.savedToast', { name: result.data.name }) });
    if (!existing) router.push(`/audience/segments/${result.data.id}`);
    else router.refresh();
  }

  async function duplicate() {
    if (!existing) return;
    const result = await api<Segment>(`/v1/segments/${existing.id}/duplicate`, { method: 'POST', body: { name: t('segments.copyName', { name: existing.name }).slice(0, 120) } });
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message });
    toast.show({ tone: 'success', message: t('segments.duplicatedToast') });
    router.push(`/audience/segments/${result.data.id}`);
  }

  async function setStatus(status: 'active' | 'archived') {
    if (!existing) return;
    setConfirmArchive(false);
    const result = await api<Segment>(`/v1/segments/${existing.id}/status`, { method: 'POST', body: { status } });
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message });
    toast.show({ tone: 'success', message: t(status === 'archived' ? 'segments.archivedToast' : 'segments.restoredToast') });
    router.refresh();
  }

  return (
    <>
      <PageHeader
        linkAs={Link}
        breadcrumbs={[{ label: t('segments.tab.segments'), href: '/audience/segments' }]}
        title={existing ? existing.name : t('segments.newTitle')}
        subtitle={
          existing?.status === 'archived' ? (
            <StatusChip tone="neutral">{t('segments.archived')}</StatusChip>
          ) : existing?.realtime ? (
            <StatusChip tone="info">{t('segments.realtime')}</StatusChip>
          ) : (
            t('segments.builderSubtitle')
          )
        }
        actions={
          <>
            {existing && props.canViewContacts && (
              <Link className="btn btn-outline" href={`/audience?segment=${existing.id}`}>
                {t('segments.viewMembers')}
              </Link>
            )}
            {existing && props.canEdit && existing.status === 'active' && (
              <Button icon="copy" onClick={() => void duplicate()}>
                {t('segments.duplicate')}
              </Button>
            )}
            {existing && props.canEdit && (
              <Button onClick={() => (existing.status === 'active' ? setConfirmArchive(true) : void setStatus('active'))}>{t(existing.status === 'active' ? 'segments.archive' : 'segments.restore')}</Button>
            )}
            {!readOnly && (
              <Button variant="primary" loading={saving} onClick={() => void save()}>
                {t('segments.save')}
              </Button>
            )}
          </>
        }
      />
      <div className="segment-layout">
        <div className="segment-main">
          <Card title={t('segments.details')}>
            <div className="segment-details">
              <TextField label={t('segments.name')} required value={name} maxLength={120} readOnly={readOnly} error={nameError} onChange={(e) => (setName(e.target.value), setNameError(undefined))} />
              {(props.context.brands.length > 1 || props.brandRequired) && (
                <div className="field">
                  <span className="label-text">{t('segments.brand')}</span>
                  <FilterSelect
                    label={t('segments.brand')}
                    value={brandId}
                    disabled={Boolean(existing) || readOnly}
                    placeholder={props.brandRequired ? undefined : t('segments.allBrands')}
                    options={props.context.brands.map((brand) => ({ value: brand.id, label: brand.name }))}
                    onChange={(e) => setBrandId(e.target.value)}
                  />
                </div>
              )}
              <TextAreaField label={t('segments.description')} wide value={description} maxLength={500} rows={2} readOnly={readOnly} onChange={(e) => setDescription(e.target.value)} />
            </div>
          </Card>
          {props.canDraft && !readOnly && (
            <SegmentAiDraft
              brandId={brandId}
              grouping={props.grouping}
              initialPrompt={props.prefill?.describe}
              onLoad={(next, purposes) => {
                const before = { rules, marketableFor };
                setRules(next);
                setMarketableFor(purposes.length ? purposes : ['email']);
                return before;
              }}
              onRestore={(before) => {
                setRules(before.rules);
                setMarketableFor(before.marketableFor);
              }}
            />
          )}
          <Card className="segment-rules-card" title={t('segments.rules')} actions={<span className="muted small">{t('segments.conditionCount', { count: total, max: MAX_CONDITIONS })}</span>}>
            <GroupEditor group={rules.root} depth={1} context={props.context} total={total} readOnly={readOnly} onChange={(root) => setRules({ version: 1, root })} />
          </Card>
          <Card title={t('segments.consentTitle')}>
            <p className="muted">{t('segments.consentText')}</p>
            <div className="segment-purposes" role="group" aria-label={t('segments.marketableFor')}>
              {PURPOSES.filter((purpose) => purpose !== 'profiling').map((purpose) => (
                <CheckboxField
                  key={purpose}
                  label={t(purposeKey(purpose))}
                  checked={marketableFor.includes(purpose)}
                  disabled={readOnly || (marketableFor.length === 1 && marketableFor[0] === purpose)}
                  onChange={(e) => setMarketableFor(e.target.checked ? [...marketableFor, purpose] : marketableFor.filter((item) => item !== purpose))}
                />
              ))}
            </div>
            {(props.canIncludeNonConsented || includeAll) && (
              <div className="segment-include-all">
                <CheckboxField label={t('segments.includeAll')} checked={includeAll} disabled={readOnly || !props.canIncludeNonConsented} onChange={(e) => setIncludeAll(e.target.checked)} />
                {includeAll && (
                  <p className="segment-warning" role="alert">
                    {t('segments.includeAllWarning')}
                  </p>
                )}
              </div>
            )}
          </Card>
        </div>
        <aside className="segment-side">
          {existing?.realtime && existing.status === 'active' && <RealtimeCard segmentId={existing.id} initial={props.realtime ?? null} grouping={props.grouping} />}
          <Card title={t('segments.preview')} aria-live="polite">
            {previewState === 'incomplete' ? (
              <p className="muted">{t('segments.previewIncomplete')}</p>
            ) : previewState === 'failed' ? (
              <p className="muted">{t('segments.previewFailed')}</p>
            ) : (
              <div className={previewState === 'loading' ? 'segment-count loading' : 'segment-count'}>
                <strong className="segment-count-number">{preview ? count(preview.count) : '…'}</strong>
                <span>{t('segments.contactsIn')}</span>
                {preview && preview.excluded > 0 && !includeAll && <p className="segment-left-out">{t('segments.leftOut', { count: count(preview.excluded), purposes: purposesText })}</p>}
                {preview && includeAll && <p className="segment-left-out">{t('segments.noneLeftOut')}</p>}
              </div>
            )}
            {preview && previewState !== 'incomplete' && preview.sample.length > 0 && (
              <>
                <h3 className="segment-sample-title">{t('segments.sample')}</h3>
                <ul className="segment-sample">
                  {preview.sample.map((row, index) => (
                    <li key={row.id ?? index}>
                      {row.id && props.canViewContacts ? (
                        <Link href={`/audience/${row.id}`}>
                          <bdi>{row.displayName}</bdi>
                        </Link>
                      ) : (
                        <bdi>{row.displayName}</bdi>
                      )}
                      <span className="muted small" dir="ltr">
                        {row.email ?? row.city ?? ''}
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </Card>
        </aside>
      </div>
      <ConfirmDialog
        open={confirmArchive}
        title={t('segments.archiveTitle')}
        description={t('segments.archiveText')}
        confirmLabel={t('segments.archive')}
        onCancel={() => setConfirmArchive(false)}
        onConfirm={() => void setStatus('archived')}
      />
    </>
  );
}
