'use client';

import { Button, buttonClass, Card, CheckboxField, DateField, Fieldset, PageHeader, SelectField, Stepper, TextAreaField, TextField, useToast } from '@whinora/whin-ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { amountDigits, formatNumber, type Grouping } from '@/i18n/format';
import { useI18n } from '@/i18n/i18n-provider';
import { api, fieldErrors } from '@/lib/api-client';
import { type Audience, type Campaign, type CampaignOptions, LEAD_SOURCE_LABELS, objectiveKey, OBJECTIVES } from '@/lib/campaigns';
import { channelKey, isMoney, metricKey } from '@/lib/plans';
import { Money } from '../plans/plan-editors';

type Form = {
  name: string;
  objective: string;
  brandId: string;
  planId: string;
  goalId: string;
  slotId: string;
  segmentIds: string[];
  channels: string[];
  message: string;
  startsOn: string;
  endsOn: string;
  budget: string;
  leadSource: string;
};

const STEP_FIELDS: string[][] = [
  ['name', 'objective', 'brandId', 'planId', 'goalId', 'slotId'],
  ['segmentIds'],
  ['channels', 'message'],
  ['startsOn', 'endsOn', 'budget', 'leadSource'],
];

function formOf(campaign: Campaign | null, options: CampaignOptions): Form {
  return {
    name: campaign?.name ?? '',
    objective: campaign?.objective ?? 'sales',
    brandId: campaign?.brandId ?? (options.brandRequired ? (options.brands[0]?.id ?? '') : ''),
    planId: campaign?.planId ?? '',
    goalId: campaign?.goalId ?? '',
    slotId: campaign?.slotId ?? '',
    segmentIds: campaign?.segmentIds ?? [],
    channels: campaign?.channels ?? [],
    message: campaign?.message ?? '',
    startsOn: campaign?.startsOn ?? '',
    endsOn: campaign?.endsOn ?? '',
    budget: campaign?.budget ?? '',
    leadSource: campaign?.leadSource ?? '',
  };
}

/** Units of a decimal string, for comparing exactly (4 decimals). */
function units(value: string): bigint {
  const [whole = '0', fraction = ''] = value.replace(/^-/, '').split('.');
  const n = BigInt(whole || '0') * 10_000n + BigInt((fraction + '0000').slice(0, 4));
  return value.startsWith('-') ? -n : n;
}

/** M04-01: the guided create (Goal → Audience → Message → Schedule & budget), also used to edit. */
export function CampaignWizard(props: { options: CampaignOptions; campaign?: Campaign | null }) {
  const { t } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const { options } = props;
  const grouping = options.numberFormat as Grouping;
  const editing = props.campaign ?? null;
  const [form, setForm] = useState<Form>(() => formOf(editing, options));
  const [step, setStep] = useState(0);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [audience, setAudience] = useState<Audience | null>(null);
  const [counting, setCounting] = useState(false);
  const set = (change: Partial<Form>) => setForm((current) => ({ ...current, ...change }));

  const plan = options.plans.find((item) => item.id === form.planId) ?? null;
  const slot = plan?.slots.find((item) => item.slotId === form.slotId) ?? null;
  const overSlot = Boolean(slot && isMoney(form.budget) && units(form.budget) > units(slot.remaining));

  useEffect(() => {
    if (!form.segmentIds.length) {
      setAudience(null);
      return;
    }
    setCounting(true);
    const timer = window.setTimeout(() => {
      void api<Audience>('/v1/campaigns/audience-preview', { method: 'POST', body: { segmentIds: form.segmentIds, channels: form.channels } }).then((result) => {
        setCounting(false);
        if (result.ok) setAudience(result.data);
      });
    }, 300);
    return () => window.clearTimeout(timer);
  }, [form.segmentIds, form.channels]);

  function body() {
    return {
      name: form.name.trim(),
      objective: form.objective,
      brandId: form.brandId || null,
      planId: form.planId || null,
      goalId: form.goalId || null,
      slotId: form.slotId || null,
      segmentIds: form.segmentIds,
      channels: form.channels,
      message: form.message,
      startsOn: form.startsOn || null,
      endsOn: form.endsOn || null,
      budget: form.budget.trim() || null,
      leadSource: form.leadSource.trim() || null,
    };
  }

  function showProblems(problem: { message: string; fields: { field: string }[] }) {
    const fields = fieldErrors(problem as Parameters<typeof fieldErrors>[0]);
    setErrors(fields);
    const first = Object.keys(fields)[0];
    if (first) {
      const index = STEP_FIELDS.findIndex((list) => list.includes(first));
      if (index >= 0) setStep(index);
    }
    toast.show({ tone: 'error', message: problem.message });
  }

  async function save(submit: boolean) {
    setBusy(true);
    setErrors({});
    const saved = editing ? await api<Campaign>(`/v1/campaigns/${editing.id}`, { method: 'PATCH', body: body() }) : await api<Campaign>('/v1/campaigns', { method: 'POST', body: body() });
    if (!saved.ok) {
      setBusy(false);
      showProblems(saved.problem);
      return;
    }
    if (submit) {
      const sent = await api<Campaign>(`/v1/campaigns/${saved.data.id}/submit`, { method: 'POST', body: {} });
      if (!sent.ok) {
        setBusy(false);
        showProblems(sent.problem);
        if (!editing) router.replace(`/campaigns/${saved.data.id}/edit`);
        return;
      }
      toast.show({ tone: 'success', message: t('campaigns.toast.submitted') });
    } else {
      toast.show({ tone: 'success', message: editing ? t('campaigns.toast.updated') : t('campaigns.toast.saved') });
    }
    router.push(`/campaigns/${saved.data.id}`);
    router.refresh();
  }

  const steps = [
    { id: 'goal', label: t('campaigns.step.goal') },
    { id: 'audience', label: t('campaigns.step.audience') },
    { id: 'message', label: t('campaigns.step.message') },
    { id: 'schedule', label: t('campaigns.step.schedule') },
  ];
  const canNext = step !== 0 || Boolean(form.name.trim());
  const title = editing ? t('campaigns.editTitle') : t('campaigns.new');
  const money = (value: string) => <Money value={value} currency={options.currency} grouping={grouping} />;
  const approved = editing && ['scheduled', 'running', 'paused'].includes(editing.status);

  return (
    <>
      <PageHeader
        linkAs={Link}
        title={title}
        breadcrumbs={[{ label: t('campaigns.title'), href: '/campaigns' }, ...(editing ? [{ label: editing.name, href: `/campaigns/${editing.id}` }] : []), { label: title }]}
      />
      <Stepper label={t('campaigns.wizard.stepsLabel')} steps={steps} current={step} className="campaign-stepper" />
      {approved && (
        <p className="campaign-banner" role="note">
          {t('campaigns.reapprovalNote')}
        </p>
      )}
      <Card title={steps[step]!.label}>
        {step === 0 && (
          <div className="campaign-form">
            <TextField label={t('campaigns.field.name')} value={form.name} required maxLength={120} placeholder={t('campaigns.field.namePlaceholder')} error={errors.name} onChange={(e) => set({ name: e.target.value })} />
            <SelectField label={t('campaigns.field.objective')} value={form.objective} options={OBJECTIVES.map((value) => ({ value, label: t(objectiveKey(value)) }))} error={errors.objective} onChange={(e) => set({ objective: e.target.value })} />
            {(options.brands.length > 1 || options.brandRequired) && (
              <SelectField
                label={t('campaigns.field.brand')}
                value={form.brandId}
                required={options.brandRequired}
                placeholder={options.brandRequired ? undefined : t('campaigns.allBrands')}
                options={options.brands.map((brand) => ({ value: brand.id, label: brand.name }))}
                error={errors.brandId}
                onChange={(e) => set({ brandId: e.target.value })}
              />
            )}
            <SelectField
              label={t('campaigns.field.plan')}
              value={form.planId}
              placeholder={t('campaigns.field.noPlan')}
              options={options.plans.map((item) => ({ value: item.id, label: item.name }))}
              error={errors.planId}
              onChange={(e) => set({ planId: e.target.value, goalId: '', slotId: '' })}
            />
            {plan && (
              <>
                <SelectField
                  label={t('campaigns.field.goal')}
                  value={form.goalId}
                  placeholder={t('campaigns.field.noGoal')}
                  options={plan.goals.map((goal) => ({ value: goal.id, label: goal.label ?? t(metricKey(goal.metric)) }))}
                  error={errors.goalId}
                  onChange={(e) => set({ goalId: e.target.value })}
                />
                <SelectField
                  label={t('campaigns.field.slot')}
                  value={form.slotId}
                  placeholder={t('campaigns.field.noSlot')}
                  options={plan.slots.map((item) => ({
                    value: item.slotId,
                    label: t('campaigns.field.slotOption', { name: item.name, channel: t(channelKey(item.channel)), period: item.period, remaining: `${options.currency} ${amountDigits(item.remaining, options.currency, grouping)}` }),
                  }))}
                  error={errors.slotId}
                  onChange={(e) => set({ slotId: e.target.value })}
                />
              </>
            )}
          </div>
        )}
        {step === 1 && (
          <div className="campaign-form">
            <Fieldset legend={t('campaigns.field.segments')}>
              <p className="campaign-muted">{t('campaigns.field.segmentsHelp')}</p>
              {options.segments.length === 0 && (
                <div className="campaign-banner campaign-banner-info campaign-empty-audience" role="note">
                  <p>
                    <b>{t('campaigns.audience.noneTitle')}</b> {t('campaigns.audience.noneText')}
                  </p>
                  <ul>
                    <li>{t('campaigns.audience.noneImport')}</li>
                    <li>{t('campaigns.audience.noneLeads')}</li>
                    <li>{t('campaigns.audience.noneSegment')}</li>
                  </ul>
                  <div className="campaign-actions">
                    <Link className={buttonClass()} href="/audience/import">
                      {t('campaigns.audience.importLink')}
                    </Link>
                    <Link className={buttonClass()} href="/audience/segments/new">
                      {t('campaigns.audience.segmentLink')}
                    </Link>
                  </div>
                  <p className="campaign-muted">{t('campaigns.audience.noneDraft')}</p>
                </div>
              )}
              <div className="campaign-checks">
                {options.segments.map((segment) => (
                  <CheckboxField
                    key={segment.id}
                    label={`${segment.name} · ${t(segment.kind === 'list' ? 'campaigns.field.list' : 'campaigns.field.segment')}`}
                    checked={form.segmentIds.includes(segment.id)}
                    onChange={(e) => set({ segmentIds: e.target.checked ? [...form.segmentIds, segment.id] : form.segmentIds.filter((id) => id !== segment.id) })}
                  />
                ))}
              </div>
              {errors.segmentIds && (
                <p className="campaign-error" role="alert">
                  {errors.segmentIds}
                </p>
              )}
            </Fieldset>
            <AudienceCounts audience={audience} counting={counting} grouping={grouping} />
          </div>
        )}
        {step === 2 && (
          <div className="campaign-form">
            <Fieldset legend={t('campaigns.field.channels')}>
              <div className="campaign-checks">
                {options.channels.map((channel) => (
                  <CheckboxField
                    key={channel}
                    label={t(channelKey(channel))}
                    checked={form.channels.includes(channel)}
                    onChange={(e) => set({ channels: e.target.checked ? [...form.channels, channel] : form.channels.filter((item) => item !== channel) })}
                  />
                ))}
              </div>
              {errors.channels && (
                <p className="campaign-error" role="alert">
                  {errors.channels}
                </p>
              )}
            </Fieldset>
            <TextAreaField label={t('campaigns.field.message')} value={form.message} maxLength={2000} rows={4} help={t('campaigns.field.messageHelp')} error={errors.message} onChange={(e) => set({ message: e.target.value })} />
            {form.segmentIds.length > 0 && <AudienceCounts audience={audience} counting={counting} grouping={grouping} />}
          </div>
        )}
        {step === 3 && (
          <div className="campaign-form">
            <p className="campaign-muted">{t('campaigns.field.tz', { tz: options.timeZone })}</p>
            <div className="campaign-row">
              <DateField label={t('campaigns.field.startsOn')} value={form.startsOn} error={errors.startsOn} onChange={(e) => set({ startsOn: e.target.value })} />
              <DateField label={t('campaigns.field.endsOn')} value={form.endsOn} min={form.startsOn || undefined} error={errors.endsOn} onChange={(e) => set({ endsOn: e.target.value })} />
            </div>
            <TextField
              label={t('campaigns.field.budget', { currency: options.currency })}
              value={form.budget}
              inputMode="decimal"
              dir="ltr"
              error={errors.budget}
              help={isMoney(form.budget) ? money(form.budget) : undefined}
              onChange={(e) => set({ budget: e.target.value.trim() })}
            />
            {slot && (
              <dl className="campaign-slot">
                <div>
                  <dt>{t('campaigns.slot.amount')}</dt>
                  <dd>{money(slot.amount)}</dd>
                </div>
                <div>
                  <dt>{t('campaigns.slot.used')}</dt>
                  <dd>{money(slot.used)}</dd>
                </div>
                <div>
                  <dt>{t('campaigns.slot.remaining')}</dt>
                  <dd>{money(slot.remaining)}</dd>
                </div>
              </dl>
            )}
            {overSlot && (
              <p className="campaign-banner" role="note">
                {t('campaigns.slot.over')}
              </p>
            )}
            <SelectField
              label={t('campaigns.field.leadSource')}
              value={form.leadSource}
              help={t('campaigns.field.leadSourceHelp')}
              error={errors.leadSource}
              options={[
                { value: '', label: t('campaigns.leadSource.none') },
                ...[...options.leadSources, ...(form.leadSource && !options.leadSources.includes(form.leadSource) ? [form.leadSource] : [])].map((code) => ({
                  value: code,
                  label: LEAD_SOURCE_LABELS[code] ? t(LEAD_SOURCE_LABELS[code]) : code,
                })),
              ]}
              onChange={(e) => set({ leadSource: e.target.value })}
            />
          </div>
        )}
        <div className="campaign-actions campaign-save-row">
          {step > 0 && (
            <Button icon="back" onClick={() => setStep(step - 1)}>
              {t('campaigns.back')}
            </Button>
          )}
          <Button disabled={busy || !form.name.trim()} onClick={() => void save(false)}>
            {editing ? t('campaigns.saveChanges') : t('campaigns.saveDraft')}
          </Button>
          {step < 3 ? (
            <Button variant="primary" disabled={!canNext} onClick={() => setStep(step + 1)}>
              {t('campaigns.next')}
            </Button>
          ) : (
            (!editing || editing.status === 'draft') && (
              <Button variant="primary" icon="submit" disabled={busy || !form.name.trim()} onClick={() => void save(true)}>
                {t('campaigns.submit')}
              </Button>
            )
          )}
        </div>
      </Card>
    </>
  );
}

export function AudienceCounts(props: { audience: Audience | null; counting: boolean; grouping: Grouping }) {
  const { t } = useI18n();
  const n = (value: number | undefined) => (props.audience ? formatNumber(value ?? 0, props.grouping) : '–');
  return (
    <dl className="campaign-slot" aria-live="polite" aria-busy={props.counting}>
      <div>
        <dt>{t('campaigns.audience.reachable')}</dt>
        <dd>{props.counting ? t('campaigns.audience.counting') : n(props.audience?.reachable)}</dd>
      </div>
      <div>
        <dt>{t('campaigns.audience.total')}</dt>
        <dd>{n(props.audience?.total)}</dd>
      </div>
      <div>
        <dt>{t('campaigns.audience.leftOut')}</dt>
        <dd>{n(props.audience?.leftOut)}</dd>
      </div>
    </dl>
  );
}
