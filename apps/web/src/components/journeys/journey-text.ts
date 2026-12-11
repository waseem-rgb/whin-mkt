// M09: the words for triggers, steps and conditions, built from t() (shared by the flow and the editor).
import type { MessageKey } from '@/i18n/catalogue';
import type { Translate } from '@/i18n/translate';
import { camel, type Condition, type Entry, type JourneyNode, type JourneyOptions, type Trigger } from '@/lib/journeys';

const key = (value: string) => value as MessageKey;

export function triggerLabel(t: Translate, kind: string): string {
  return t(key(`journeys.trigger.${camel(kind)}`));
}

export function nodeLabel(t: Translate, type: string): string {
  return t(key(`journeys.node.${camel(type)}`));
}

export function entryLabel(t: Translate, entry: Entry): string {
  if (entry.reEntry === 'after_days') return t('journeys.entry.afterDays', { n: entry.days ?? 1 });
  return t(entry.reEntry === 'after_exit' ? 'journeys.entry.afterExit' : 'journeys.entry.never');
}

/** What a trigger listens to, in words ("Diwali gift enquiry", "Birthday at 10:00"). */
export function triggerDetail(t: Translate, trigger: Trigger, options: JourneyOptions | null): string {
  const named = (list: { id: string; name: string }[] | undefined, id: string | null | undefined) => (id ? (list?.find((item) => item.id === id)?.name ?? '') : '');
  switch (trigger.kind) {
    case 'form_submitted':
      return named(options?.forms, trigger.formId) || t('journeys.editor.anyForm');
    case 'page_visit':
      return named(options?.pages, trigger.pageId) || t('journeys.editor.anyPage');
    case 'segment_joined':
      return named(options?.segments, trigger.segmentId);
    case 'lead_stage_changed':
      return trigger.stage ? t(key(`journeys.stage.${trigger.stage}`)) : t('journeys.editor.anyStage');
    case 'crm_stage_changed':
      return trigger.stage ?? t('journeys.editor.anyStage');
    case 'score_changed':
      return `≥ ${trigger.atLeast ?? ''}`;
    case 'purchase':
      return [t(key(`journeys.editor.source.${trigger.source ?? 'any'}`)), trigger.minAmount ? `≥ ${trigger.minAmount}` : ''].filter(Boolean).join(' · ');
    case 'event_registered':
    case 'event_waitlisted':
    case 'event_cancelled':
    case 'event_attended':
    case 'event_no_show':
      return named(options?.events, trigger.eventId) || t('journeys.editor.anyEvent');
    case 'date': {
      const field = options?.dateFields.find((item) => item.key === trigger.field)?.label ?? trigger.field ?? '';
      const offset = trigger.offsetDays ? ` ${trigger.offsetDays > 0 ? '+' : ''}${trigger.offsetDays}` : '';
      return `${field}${offset} · ${trigger.time ?? '10:00'}`;
    }
    default:
      return '';
  }
}

export function conditionLabel(t: Translate, condition: Condition | undefined, options: JourneyOptions | null): string {
  if (!condition) return t('journeys.summary.missing');
  switch (condition.kind) {
    case 'event':
      return t('journeys.summary.event', { event: t(key(`journeys.event.${camel(condition.event)}`)) }) + (condition.happened ? '' : ` (${t('journeys.editor.didNotHappen')})`);
    case 'consent':
      return t('journeys.summary.consent', { purpose: t(key(`journeys.purpose.${condition.purpose}`)) }) + (condition.given ? '' : ` (${t('journeys.editor.notGiven')})`);
    case 'score':
      return t('journeys.summary.score', { op: t(condition.op === 'gte' ? 'journeys.editor.op.gte' : 'journeys.editor.op.lt'), value: condition.value });
    case 'tag':
      return t('journeys.summary.tag', { tag: condition.tag }) + (condition.has ? '' : ` (${t('journeys.editor.hasNot')})`);
    case 'prediction':
      return t('journeys.summary.prediction', { measure: t(key(`journeys.prediction.${camel(condition.measure)}`)), value: t(key(`journeys.prediction.${camel(condition.measure)}.${camel(condition.value)}`)) });
    case 'field': {
      const field = condition.field.startsWith('custom.') ? (options?.customFields.find((item) => `custom.${item.key}` === condition.field)?.label ?? condition.field) : t(key(`journeys.field.${camel(condition.field)}`));
      return t('journeys.summary.field', { field, op: t(key(`journeys.editor.op.${camel(condition.op)}`)), value: condition.value ?? '' });
    }
  }
}

/** One line about a step's settings ("Thanks for your enquiry (EN)", "2 days", "Opened an email?"). */
export function nodeSummary(t: Translate, node: JourneyNode, options: JourneyOptions | null): string {
  const c = node.config;
  const missing = t('journeys.summary.missing');
  switch (node.type) {
    case 'send_email':
    case 'send_sms':
      return options?.templates.find((item) => item.id === c.templateId)?.name ?? (c.templateId ? String(c.templateId) : missing);
    case 'send_whatsapp':
      return c.template ? (options?.whatsapp.find((item) => item.name === c.template && item.language === c.language)?.label ?? `${String(c.template)} (${String(c.language ?? '')})`) : missing;
    case 'send_push':
      return typeof c.title === 'string' && c.title ? c.title : missing;
    case 'wait': {
      const base = c.mode === 'until' ? t('journeys.summary.waitUntil', { time: String(c.time ?? '') }) : t('journeys.summary.wait', { amount: Number(c.amount ?? 1), unit: t(key(`journeys.editor.unit.${String(c.unit ?? 'days')}`)) });
      return c.quietHours === false ? base : `${base} · ${t('journeys.summary.quiet')}`;
    }
    case 'branch':
      return conditionLabel(t, c.condition as Condition | undefined, options);
    case 'update_field':
      return c.field ? `${String(c.field)} → ${String(c.value ?? '')}` : missing;
    case 'tag': {
      const add = (c.add as string[] | undefined) ?? [];
      const remove = (c.remove as string[] | undefined) ?? [];
      return [...add.map((tag) => `+${tag}`), ...remove.map((tag) => `−${tag}`)].join(', ') || missing;
    }
    case 'list':
      return options?.lists.find((item) => item.id === c.listId)?.name ?? missing;
    case 'lead_stage':
      return c.status ? t(key(`journeys.stage.${String(c.status)}`)) : missing;
    case 'assign_owner':
    case 'notify':
      return options?.members.find((item) => item.id === c.userId)?.name ?? (c.userId ? '' : missing);
    case 'create_task':
      return typeof c.title === 'string' && c.title ? c.title : missing;
    case 'ad_audience':
      return c.audience ? `${String(c.platform)} · ${String(c.audience)}` : missing;
    case 'webhook':
      return typeof c.url === 'string' ? c.url : missing;
    case 'crm':
      return t('journeys.editor.crmHelp');
    case 'exit':
      return t('journeys.editor.exitHelp');
  }
}
