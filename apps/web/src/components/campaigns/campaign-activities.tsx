'use client';

import { Button, Card, CheckboxField, ConfirmDialog, DataGrid, DateField, EmptyState, ErrorState, type GridColumn, SelectField, SideSheet, Skeleton, StatusChip, TextAreaField, TextField, TimeField, useToast } from '@whinora/whin-ui';
import { CopyValue } from '@whinora/whin-ui/mkt';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { formatDate } from '@/i18n/dates';
import { formatNumber, type Grouping } from '@/i18n/format';
import { useI18n } from '@/i18n/i18n-provider';
import type { Translate } from '@/i18n/translate';
import { type ApiProblem, api, fieldErrors } from '@/lib/api-client';
import { ACTIVITY_STATUSES, ACTIVITY_TONE, ACTIVITY_TYPES, type ActivitiesPage, type Activity, type ActivityType, activityStatusKey, activityTypeKey, MESSAGING_CHANNEL, type Utm } from '@/lib/campaigns';
import { channelKey } from '@/lib/plans';
import { Money } from '../plans/plan-editors';

/** "5 Nov 2026, 10:00" from a wall-clock time in the company's time zone. */
export function localTimeText(t: Translate, value: string): string {
  return t('date.dateTime', { date: formatDate(t, value.slice(0, 10), 'UTC'), time: value.slice(11, 16) });
}

export function LocalTime(props: { value: string }) {
  const { t } = useI18n();
  return <>{localTimeText(t, props.value)}</>;
}

/** The destination with the UTM tags added (the server builds the same link). */
export function buildTrackedUrl(destination: string, utm: Utm): string | null {
  try {
    const url = new URL(destination);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    url.searchParams.set('utm_source', utm.source);
    url.searchParams.set('utm_medium', utm.medium);
    url.searchParams.set('utm_campaign', utm.campaign);
    url.searchParams.set('utm_content', utm.content);
    return url.toString();
  } catch {
    return null;
  }
}

type Draft = {
  type: ActivityType;
  name: string;
  status: string;
  startDate: string;
  startTime: string;
  endDate: string;
  endTime: string;
  ownerId: string;
  cost: string;
  destinationUrl: string;
  customUtm: boolean;
  utm: Utm;
  reach: string;
  clicks: string;
  leads: string;
  resultNote: string;
};

const count = (value: number | null) => (value === null ? '' : String(value));
const whole = (value: string) => (value.trim() === '' ? null : /^\d{1,10}$/.test(value.trim()) ? Number(value.trim()) : Number.NaN);

function draftOf(activity: Activity | null, page: ActivitiesPage, userId: string | null): Draft {
  if (activity) {
    return {
      type: activity.type,
      name: activity.name,
      status: activity.status,
      startDate: activity.startsAt.slice(0, 10),
      startTime: activity.startsAt.slice(11, 16),
      endDate: activity.endsAt.slice(0, 10),
      endTime: activity.endsAt.slice(11, 16),
      ownerId: activity.owner.id,
      cost: activity.cost ?? '',
      destinationUrl: activity.destinationUrl ?? '',
      customUtm: activity.utmCustom,
      utm: activity.utm,
      reach: count(activity.reach),
      clicks: count(activity.clicks),
      leads: count(activity.leads),
      resultNote: activity.resultNote,
    };
  }
  const first = page.campaign.startsOn && page.campaign.startsOn > page.today ? page.campaign.startsOn : page.today;
  const day = page.campaign.endsOn && first > page.campaign.endsOn ? (page.campaign.startsOn ?? first) : first;
  const type = (ACTIVITY_TYPES.find((item) => page.campaign.channels.includes(MESSAGING_CHANNEL[item] ?? '')) ?? 'social') as ActivityType;
  return { type, name: '', status: 'draft', startDate: day, startTime: '10:00', endDate: day, endTime: '11:00', ownerId: userId ?? '', cost: '', destinationUrl: '', customUtm: false, utm: { source: '', medium: '', campaign: '', content: '' }, reach: '', clicks: '', leads: '', resultNote: '' };
}

/** M04-02: the Activities tab — what the campaign does, when, who owns it, its cost, UTM tags and results. */
export function CampaignActivities(props: { campaignId: string; userId: string | null; onChanged?: () => void }) {
  const { t } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const [page, setPage] = useState<ActivitiesPage | null | 'error'>(null);
  const [open, setOpen] = useState<Activity | 'new' | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    void api<ActivitiesPage>(`/v1/campaigns/${props.campaignId}/activities`).then((result) => setPage(result.ok ? result.data : 'error'));
  }, [props.campaignId, reload]);

  if (page === null) return <Skeleton lines={4} />;
  if (page === 'error') return <ErrorState title={t('campaigns.loadFailed')} />;
  const grouping = page.numberFormat as Grouping;
  const money = (value: string | null) => (value === null ? '–' : <Money value={value} currency={page.currency} grouping={grouping} />);
  const number = (value: number | null) => (value === null ? '–' : formatNumber(value, grouping));

  const columns: GridColumn<Activity>[] = [
    {
      id: 'name',
      header: t('campaigns.activity.col.name'),
      value: (row) => row.name,
      render: (row) => (
        <span className="campaign-activity-name">
          <bdi>{row.name}</bdi>
          <span className="campaign-muted">{t(activityTypeKey(row.type))}</span>
        </span>
      ),
      mobile: 'title',
      pinned: true,
      sortable: true,
    },
    { id: 'status', header: t('campaigns.activity.col.status'), value: (row) => t(activityStatusKey(row.status)), render: (row) => (
        <span className="campaign-activity-name">
          <StatusChip tone={ACTIVITY_TONE[row.status]}>{t(activityStatusKey(row.status))}</StatusChip>
          {row.contentNotApproved && row.contentNotApproved.length > 0 && (
            <span title={row.contentNotApproved.map((item) => `${item.name} · v${item.version}`).join(', ')}>
              <StatusChip tone="warning">{t('campaigns.activity.contentNotApproved')}</StatusChip>
            </span>
          )}
        </span>
      ), mobile: 'subtitle' },
    { id: 'when', header: t('campaigns.activity.col.when'), value: (row) => row.startsAt, render: (row) => <LocalTime value={row.startsAt} />, sortable: true, mobile: true },
    { id: 'owner', header: t('campaigns.activity.col.owner'), value: (row) => row.owner.name, desktopOnly: true },
    { id: 'cost', header: t('campaigns.activity.col.cost', { currency: page.currency }), value: (row) => row.cost ?? '', render: (row) => money(row.cost), align: 'end', mobile: true },
    { id: 'reach', header: t('campaigns.activity.col.reach'), value: (row) => row.reach ?? '', render: (row) => number(row.reach), align: 'end' },
    { id: 'clicks', header: t('campaigns.activity.col.clicks'), value: (row) => row.clicks ?? '', render: (row) => number(row.clicks), align: 'end' },
    { id: 'leads', header: t('campaigns.activity.col.leads'), value: (row) => row.leads ?? '', render: (row) => number(row.leads), align: 'end', mobile: true },
  ];

  function saved(message: string) {
    toast.show({ tone: 'success', message });
    setOpen(null);
    setReload((n) => n + 1);
    props.onChanged?.();
    router.refresh();
  }

  return (
    <Card
      title={t('campaigns.tab.activities')}
      actions={
        page.can.edit ? (
          <Button variant="primary" icon="add" onClick={() => setOpen('new')}>
            {t('campaigns.activity.add')}
          </Button>
        ) : undefined
      }
    >
      <p className="campaign-banner campaign-banner-info">{t('campaigns.activity.handEntered')}</p>
      {page.items.length === 0 ? (
        <EmptyState icon="empty" title={t('campaigns.activities.emptyTitle')} text={page.campaign.startsOn ? t('campaigns.activities.emptyText') : t('campaigns.activity.needDates')} />
      ) : (
        <>
          <dl className="campaign-slot campaign-totals" aria-label={t('campaigns.activity.totals')}>
            <div>
              <dt>{t('campaigns.activity.totalCost')}</dt>
              <dd>{money(page.totals.cost)}</dd>
            </div>
            <div>
              <dt>{t('campaigns.activity.col.reach')}</dt>
              <dd className="num">{number(page.totals.reach)}</dd>
            </div>
            <div>
              <dt>{t('campaigns.activity.col.clicks')}</dt>
              <dd className="num">{number(page.totals.clicks)}</dd>
            </div>
            <div>
              <dt>{t('campaigns.activity.col.leads')}</dt>
              <dd className="num">{number(page.totals.leads)}</dd>
            </div>
          </dl>
          <DataGrid label={t('campaigns.tab.activities')} columns={columns} rows={page.items} rowKey={(row) => row.id} rowLabel={(row) => row.name} onRowOpen={(row) => setOpen(row)} total={page.items.length} />
        </>
      )}
      {open !== null && <ActivitySheet key={open === 'new' ? 'new' : open.id} page={page} activity={open === 'new' ? null : open} userId={props.userId} onClose={() => setOpen(null)} onSaved={saved} />}
    </Card>
  );
}

function ActivitySheet(props: { page: ActivitiesPage; activity: Activity | null; userId: string | null; onClose: () => void; onSaved: (message: string) => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const { page, activity } = props;
  const [draft, setDraft] = useState<Draft>(() => draftOf(activity, page, props.userId));
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [generated, setGenerated] = useState<Utm | null>(activity && !activity.utmCustom ? activity.utm : null);
  const full = page.can.edit;
  const resultsOnly = !full && page.can.results;
  const readOnly = !full && !resultsOnly;
  // CW3: while the campaign waits in the Inbox only the results proper (not cost or status) may change.
  const waiting = page.campaign.status === 'awaiting_approval';
  const errors = fieldErrors(problem);
  const set = (change: Partial<Draft>) => {
    setDraft((current) => ({ ...current, ...change }));
    setDirty(true);
  };

  // The generated tags for a new activity (or after "back to generated"): the server makes them.
  useEffect(() => {
    if (activity && !draft.customUtm && generated && activity.type === draft.type) return;
    if (!full) return;
    const timer = window.setTimeout(() => {
      void api<{ generated: Utm }>(`/v1/campaigns/${page.campaign.id}/activities/utm-preview`, { method: 'POST', body: { type: draft.type, name: draft.name, ...(activity ? { activityId: activity.id } : {}) } }).then((result) => {
        if (result.ok) setGenerated(result.data.generated);
      });
    }, 300);
    return () => window.clearTimeout(timer);
    // Only the type and name change the generated tags.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft.type, draft.customUtm, activity ? '' : draft.name]);

  const utm = draft.customUtm ? draft.utm : (generated ?? draft.utm);
  const tracked = draft.destinationUrl.trim() && utm.source ? buildTrackedUrl(draft.destinationUrl.trim(), utm) : null;
  const channel = MESSAGING_CHANNEL[draft.type];
  const channelMissing = channel !== undefined && !page.campaign.channels.includes(channel);

  async function save() {
    const numbers = { reach: whole(draft.reach), clicks: whole(draft.clicks), leads: whole(draft.leads) };
    const bad = Object.entries(numbers).filter(([, value]) => Number.isNaN(value));
    if (bad.length) {
      setProblem({ status: 400, code: 'validation_failed', message: '', fields: bad.map(([field]) => ({ field, code: 'field_invalid', message: t('campaigns.activity.wholeNumber') })) });
      return;
    }
    const results = { status: draft.status, cost: draft.cost.trim() || null, ...numbers, resultNote: draft.resultNote };
    const body = resultsOnly
      ? results
      : {
          ...results,
          type: draft.type,
          name: draft.name,
          startsAt: `${draft.startDate}T${draft.startTime}`,
          endsAt: `${draft.endDate}T${draft.endTime}`,
          ...(draft.ownerId ? { ownerId: draft.ownerId } : {}),
          destinationUrl: draft.destinationUrl.trim() || null,
          ...(draft.customUtm ? { utm: draft.utm } : activity?.utmCustom ? { utm: null } : {}),
        };
    setBusy(true);
    const result = activity
      ? await api<Activity>(`/v1/campaigns/${page.campaign.id}/activities/${activity.id}`, { method: 'PATCH', body })
      : await api<Activity>(`/v1/campaigns/${page.campaign.id}/activities`, { method: 'POST', body });
    setBusy(false);
    if (!result.ok) {
      setProblem(result.problem);
      if (!result.problem.fields.length) toast.show({ tone: 'error', message: result.problem.message || t('campaigns.loadFailed') });
      return;
    }
    props.onSaved(t(activity ? 'campaigns.activity.updated' : 'campaigns.activity.added'));
  }

  async function remove() {
    if (!activity) return;
    setBusy(true);
    const result = await api(`/v1/campaigns/${page.campaign.id}/activities/${activity.id}`, { method: 'DELETE' });
    setBusy(false);
    setRemoving(false);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    props.onSaved(t('campaigns.activity.removed'));
  }

  const copyLabels = { copyLabel: t('campaigns.activity.copy'), copiedLabel: t('campaigns.activity.copied'), failedLabel: t('campaigns.activity.copyFailed') };
  const schedule = readOnly || resultsOnly;

  return (
    <SideSheet
      open
      size="lg"
      dirty={dirty && !readOnly}
      onClose={props.onClose}
      title={activity ? activity.name : t('campaigns.activity.add')}
      description={page.campaign.startsOn && page.campaign.endsOn ? t('campaigns.activity.within', { from: formatDate(t, page.campaign.startsOn, 'UTC'), to: formatDate(t, page.campaign.endsOn, 'UTC'), tz: page.timeZone }) : t('campaigns.activity.needDates')}
      footer={(requestClose) => (
        <>
          <Button onClick={requestClose}>{readOnly ? t('campaigns.bulk.close') : t('campaigns.activity.cancel')}</Button>
          {activity && activity.type === 'email' && (
            <Link className="btn btn-outline" href={`/campaigns/sends/new?activity=${activity.id}`}>
              {t('sends.fromActivity')}
            </Link>
          )}
          {activity && (activity.type === 'whatsapp' || activity.type === 'sms') && (
            <Link className="btn btn-outline" href={`/campaigns/broadcasts/new?activity=${activity.id}`}>
              {t('broadcasts.fromActivity')}
            </Link>
          )}
          {activity && activity.type === 'email' && (
            <Link className="btn btn-outline" href={`/campaigns/sends/reports?campaignId=${page.campaign.id}`}>
              {t('emailReports.campaignReports')}
            </Link>
          )}
          {activity && full && (
            <Button variant="tertiary" icon="delete" disabled={busy} onClick={() => setRemoving(true)}>
              {t('campaigns.activity.remove')}
            </Button>
          )}
          {!readOnly && (
            <Button variant="primary" loading={busy} onClick={() => void save()}>
              {t('campaigns.activity.save')}
            </Button>
          )}
        </>
      )}
    >
      <div className="campaign-form">
        {problem && !problem.fields.length && problem.message && <p className="campaign-error" role="alert">{problem.message}</p>}
        {resultsOnly && <p className="campaign-banner">{t(waiting ? 'campaigns.activity.waitingResults' : 'campaigns.activity.resultsOnly')}</p>}
        <div className="campaign-row">
          <SelectField label={t('campaigns.activity.field.type')} value={draft.type} readOnly={schedule} required options={ACTIVITY_TYPES.map((type) => ({ value: type, label: t(activityTypeKey(type)) }))} onChange={(e) => set({ type: e.target.value as ActivityType })} error={errors.type} />
          <SelectField label={t('campaigns.activity.field.status')} value={draft.status} readOnly={readOnly || waiting} options={ACTIVITY_STATUSES.map((status) => ({ value: status, label: t(activityStatusKey(status)) }))} onChange={(e) => set({ status: e.target.value })} error={errors.status} />
        </div>
        {channel !== undefined && (
          <p className={channelMissing ? 'campaign-banner' : 'campaign-muted'}>
            {channelMissing ? t('campaigns.activity.channelMissing', { channel: t(channelKey(channel)) }) : t('campaigns.activity.consent', { channel: t(channelKey(channel)) })}
          </p>
        )}
        <TextField label={t('campaigns.activity.field.name')} value={draft.name} maxLength={120} required readOnly={schedule} placeholder={t('campaigns.activity.field.namePlaceholder')} onChange={(e) => set({ name: e.target.value })} error={errors.name} />
        <div className="campaign-row">
          <DateField label={t('campaigns.activity.field.startDate')} value={draft.startDate} required readOnly={schedule} onChange={(e) => set({ startDate: e.target.value, ...(draft.endDate < e.target.value ? { endDate: e.target.value } : {}) })} error={errors.startsAt} />
          <TimeField label={t('campaigns.activity.field.startTime')} value={draft.startTime} required readOnly={schedule} onChange={(e) => set({ startTime: e.target.value })} />
        </div>
        <div className="campaign-row">
          <DateField label={t('campaigns.activity.field.endDate')} value={draft.endDate} required readOnly={schedule} onChange={(e) => set({ endDate: e.target.value })} error={errors.endsAt} />
          <TimeField label={t('campaigns.activity.field.endTime')} value={draft.endTime} required readOnly={schedule} onChange={(e) => set({ endTime: e.target.value })} />
        </div>
        <p className="campaign-muted">{t('campaigns.field.tz', { tz: page.timeZone })}</p>
        <div className="campaign-row">
          {full ? (
            <SelectField label={t('campaigns.activity.field.owner')} value={draft.ownerId} options={page.owners.map((person) => ({ value: person.id, label: person.name }))} onChange={(e) => set({ ownerId: e.target.value })} error={errors.ownerId} />
          ) : (
            <TextField label={t('campaigns.activity.field.owner')} value={activity?.owner.name ?? ''} readOnly />
          )}
          <TextField label={t('campaigns.activity.field.cost', { currency: page.currency })} value={draft.cost} inputMode="decimal" readOnly={readOnly || waiting} help={t('campaigns.activity.costHelp')} onChange={(e) => set({ cost: e.target.value })} error={errors.cost} />
        </div>
        <TextField label={t('campaigns.activity.field.destination')} value={draft.destinationUrl} inputMode="url" readOnly={schedule} placeholder={t('campaigns.activity.field.destinationPlaceholder')} onChange={(e) => set({ destinationUrl: e.target.value })} error={errors.destinationUrl} />
        <fieldset className="campaign-fieldset">
          <legend className="h3">{t('campaigns.activity.utm.title')}</legend>
          <p className="campaign-muted">{t(draft.customUtm ? 'campaigns.activity.utm.custom' : 'campaigns.activity.utm.generated')}</p>
          {draft.customUtm ? (
            <div className="campaign-row">
              {(['source', 'medium', 'campaign', 'content'] as const).map((key) => (
                <TextField key={key} label={t(`campaigns.activity.utm.${key}` as const)} value={draft.utm[key]} maxLength={100} required className="ltr" help={key === 'source' ? t('campaigns.activity.utm.rule') : undefined} onChange={(e) => set({ utm: { ...draft.utm, [key]: e.target.value } })} error={errors[`utm.${key}`]} />
              ))}
            </div>
          ) : (
            utm.source && (
              <div className="campaign-utm">
                {(['source', 'medium', 'campaign', 'content'] as const).map((key) => (
                  <CopyValue key={key} label={t(`campaigns.activity.utm.${key}` as const)} value={utm[key]} {...copyLabels} />
                ))}
              </div>
            )
          )}
          {full && (
            <CheckboxField label={t('campaigns.activity.utm.override')} checked={draft.customUtm} onChange={(e) => set({ customUtm: e.target.checked, utm: e.target.checked ? { ...utm } : draft.utm })} />
          )}
          {tracked ? <CopyValue label={t('campaigns.activity.trackedUrl')} value={tracked} {...copyLabels} /> : <p className="campaign-muted">{t('campaigns.activity.noDestination')}</p>}
        </fieldset>
        <fieldset className="campaign-fieldset">
          <legend className="h3">{t('campaigns.activity.results')}</legend>
          <p className="campaign-muted">{t('campaigns.activity.resultsHelp')}</p>
          <div className="campaign-row">
            <TextField label={t('campaigns.activity.col.reach')} value={draft.reach} inputMode="numeric" readOnly={readOnly} onChange={(e) => set({ reach: e.target.value })} error={errors.reach} />
            <TextField label={t('campaigns.activity.col.clicks')} value={draft.clicks} inputMode="numeric" readOnly={readOnly} onChange={(e) => set({ clicks: e.target.value })} error={errors.clicks} />
            <TextField label={t('campaigns.activity.col.leads')} value={draft.leads} inputMode="numeric" readOnly={readOnly} onChange={(e) => set({ leads: e.target.value })} error={errors.leads} />
          </div>
          <TextAreaField label={t('campaigns.activity.field.note')} value={draft.resultNote} maxLength={1000} readOnly={readOnly} onChange={(e) => set({ resultNote: e.target.value })} error={errors.resultNote} />
        </fieldset>
      </div>
      <ConfirmDialog open={removing} onCancel={() => setRemoving(false)} onConfirm={() => void remove()} busy={busy} title={t('campaigns.activity.removeTitle')} description={t('campaigns.activity.removeText')} confirmLabel={t('campaigns.activity.remove')} />
    </SideSheet>
  );
}
