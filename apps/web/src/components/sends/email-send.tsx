'use client';

import { DecisionNote } from '@/components/inbox/decision-note';
import {
  Button,
  Card,
  CheckboxField,
  ConfirmDialog,
  DataGrid,
  DateField,
  FactList,
  FilterSelect,
  type GridColumn,
  KpiCard,
  KpiStrip,
  PageHeader,
  SegmentedControl,
  SelectField,
  StatusChip,
  SupportBanner,
  TextField,
  TimeField,
  useToast,
} from '@whinora/whin-ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { formatDateTime } from '@/i18n/dates';
import { formatNumber, type Grouping } from '@/i18n/format';
import { useI18n } from '@/i18n/i18n-provider';
import type { Translate } from '@/i18n/translate';
import { type ApiProblem, api, fieldErrors } from '@/lib/api-client';
import { type Breakdown, MESSAGE_TONE, messageStatusKey, outcomeKey, reasonKey, type Send, SEND_TONE, type SendMessage, type SendOptions, sendStatusKey } from '@/lib/sends';

/** A reason code in words (the code itself when there is no sentence for it). */
export function reasonText(t: Translate, code: string): string {
  return code
    .split(', ')
    .map((part) => {
      const key = reasonKey(part);
      const text = t(key);
      return text === key ? part : text;
    })
    .join(' · ');
}

type Draft = {
  name: string;
  brandId: string;
  templateId: string;
  domainId: string;
  fromLocal: string;
  fromName: string;
  replyTo: string;
  segmentId: string;
  offerCode: string;
  offerEnd: string;
  storeLink: string;
};

const ZONES = ['Asia/Kolkata', 'Asia/Dubai', 'Asia/Riyadh', 'Europe/London', 'UTC'];

function initialDraft(options: SendOptions, send: Send | null): Draft {
  if (send) {
    return {
      name: send.name,
      brandId: send.brand.id,
      templateId: send.template.id,
      domainId: send.from.domainId,
      fromLocal: send.from.local,
      fromName: send.from.name,
      replyTo: send.replyTo ?? '',
      segmentId: send.audience.id,
      offerCode: send.offer.offer_code ?? '',
      offerEnd: send.offer.offer_end_date ?? '',
      storeLink: send.offer.store_link ?? '',
    };
  }
  const activity = options.activity;
  const brandId = activity?.campaign.brandId ?? options.brands[0]?.id ?? '';
  const brand = options.brands.find((item) => item.id === brandId);
  const template = options.templates.find((item) => item.id === activity?.templateId) ?? options.templates.find((item) => item.brandId === brandId);
  const domain = brand?.domains.find((item) => item.status === 'verified') ?? brand?.domains[0];
  const segment = options.audiences.find((item) => activity?.campaign.segmentIds.includes(item.id) && (item.brandId === null || item.brandId === brandId));
  return {
    name: activity?.name ?? '',
    brandId,
    templateId: template?.id ?? '',
    domainId: domain?.id ?? '',
    fromLocal: 'offers',
    fromName: brand?.name ?? '',
    replyTo: '',
    segmentId: segment?.id ?? '',
    offerCode: '',
    offerEnd: '',
    storeLink: '',
  };
}

/** The set-up form: new (POST) or a draft (PATCH). */
export function SendSetup(props: { options: SendOptions; send: Send | null; readOnly: boolean }) {
  const { t } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const { options } = props;
  const [draft, setDraft] = useState<Draft>(() => initialDraft(options, props.send));
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const [busy, setBusy] = useState(false);
  const errors = fieldErrors(problem);
  const set = (change: Partial<Draft>) => setDraft((current) => ({ ...current, ...change }));
  const brand = options.brands.find((item) => item.id === draft.brandId);
  const templates = options.templates.filter((item) => item.brandId === draft.brandId);
  const template = options.templates.find((item) => item.id === draft.templateId);
  const audiences = options.audiences.filter((item) => item.brandId === null || item.brandId === draft.brandId);
  const domain = brand?.domains.find((item) => item.id === draft.domainId);

  function changeBrand(brandId: string) {
    const next = options.brands.find((item) => item.id === brandId);
    set({
      brandId,
      templateId: options.templates.find((item) => item.brandId === brandId)?.id ?? '',
      domainId: (next?.domains.find((item) => item.status === 'verified') ?? next?.domains[0])?.id ?? '',
      fromName: next?.name ?? draft.fromName,
      segmentId: '',
    });
  }

  async function save() {
    setBusy(true);
    setProblem(null);
    const body = {
      ...(props.send ? {} : options.activity ? { activityId: options.activity.id } : {}),
      name: draft.name,
      brandId: draft.brandId,
      templateId: draft.templateId,
      templateVersion: template?.version ?? props.send?.template.version ?? 1,
      domainId: draft.domainId,
      fromLocal: draft.fromLocal,
      fromName: draft.fromName,
      replyTo: draft.replyTo || null,
      segmentId: draft.segmentId,
      offer: { offer_code: draft.offerCode, offer_end_date: draft.offerEnd, store_link: draft.storeLink },
    };
    const result = props.send ? await api<Send>(`/v1/email/sends/${props.send.id}`, { method: 'PATCH', body }) : await api<Send>('/v1/email/sends', { method: 'POST', body });
    setBusy(false);
    if (!result.ok) {
      setProblem(result.problem);
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    toast.show({ tone: 'success', message: t('sends.toast.saved') });
    if (props.send) router.refresh();
    else router.push(`/campaigns/sends/${result.data.id}`);
  }

  const ro = props.readOnly;
  return (
    <Card title={t('sends.setup.title')} titleAs="h2">
      <div className="send-form">
        {options.activity && <p className="send-muted">{t('sends.setup.fromActivity', { activity: options.activity.name, campaign: options.activity.campaign.name })}</p>}
        <TextField label={t('sends.field.name')} value={draft.name} required readOnly={ro} onChange={(e) => set({ name: e.target.value })} error={errors.name} />
        <div className="send-row">
          <SelectField label={t('sends.field.brand')} value={draft.brandId} required disabled={ro || Boolean(options.activity?.campaign.brandId)} options={options.brands.map((item) => ({ value: item.id, label: item.name }))} onChange={(e) => changeBrand(e.target.value)} error={errors.brandId} />
          <SelectField
            label={t('sends.field.template')}
            value={draft.templateId}
            required
            disabled={ro}
            placeholder={t('sends.field.templatePick')}
            options={templates.map((item) => ({ value: item.id, label: t('sends.field.templateOption', { name: item.name, version: item.version }) }))}
            onChange={(e) => set({ templateId: e.target.value })}
            error={errors.templateId ?? errors.templateVersion}
            help={templates.length === 0 ? t('sends.field.noTemplates') : t('sends.field.templateHelp')}
          />
        </div>
        {template && (
          <FactList
            facts={[
              { id: 'subject', label: t('sends.field.subject'), value: <bdi>{template.subject}</bdi> },
              { id: 'preheader', label: t('sends.field.preheader'), value: <bdi>{template.preheader}</bdi> },
            ]}
          />
        )}
        <div className="send-row">
          <TextField label={t('sends.field.fromName')} value={draft.fromName} required readOnly={ro} onChange={(e) => set({ fromName: e.target.value })} error={errors.fromName} />
          <TextField label={t('sends.field.fromLocal')} value={draft.fromLocal} required readOnly={ro} dir="ltr" onChange={(e) => set({ fromLocal: e.target.value })} error={errors.fromLocal} help={domain ? t('sends.field.fromPreview', { address: `${draft.fromLocal}@${domain.domain}` }) : undefined} />
          <SelectField
            label={t('sends.field.domain')}
            value={draft.domainId}
            required
            disabled={ro}
            options={(brand?.domains ?? []).map((item) => ({ value: item.id, label: `${item.domain} · ${t(`sends.domain.${item.status}` as 'sends.domain.verified')}` }))}
            onChange={(e) => set({ domainId: e.target.value })}
            error={errors.domainId}
            help={brand && brand.domains.length === 0 ? t('sends.field.noDomain') : undefined}
          />
        </div>
        <TextField label={t('sends.field.replyTo')} value={draft.replyTo} readOnly={ro} dir="ltr" type="email" onChange={(e) => set({ replyTo: e.target.value })} error={errors.replyTo} />
        <SelectField
          label={t('sends.field.audience')}
          value={draft.segmentId}
          required
          disabled={ro}
          placeholder={t('sends.field.audiencePick')}
          options={audiences.map((item) => ({ value: item.id, label: `${item.name} · ${t(item.kind === 'list' ? 'sends.kind.list' : 'sends.kind.segment')}` }))}
          onChange={(e) => set({ segmentId: e.target.value })}
          error={errors.segmentId}
          help={t('sends.field.audienceHelp')}
        />
        <fieldset className="send-fieldset">
          <legend>{t('sends.field.offer')}</legend>
          <div className="send-row">
            <TextField label={t('sends.field.offerCode')} value={draft.offerCode} readOnly={ro} dir="ltr" onChange={(e) => set({ offerCode: e.target.value })} error={errors['offer.offer_code']} />
            <TextField label={t('sends.field.offerEnd')} value={draft.offerEnd} readOnly={ro} onChange={(e) => set({ offerEnd: e.target.value })} error={errors['offer.offer_end_date']} />
            <TextField label={t('sends.field.storeLink')} value={draft.storeLink} readOnly={ro} dir="ltr" onChange={(e) => set({ storeLink: e.target.value })} error={errors['offer.store_link']} help={t('sends.field.storeLinkHelp')} />
          </div>
        </fieldset>
        {brand?.sandbox && <SupportBanner tone="warning" title={t('sends.sandbox.title')} text={t('sends.sandbox.text')} />}
        {!ro && (
          <div className="send-actions send-actions-end">
            <Button variant="primary" loading={busy} onClick={() => void save()}>
              {props.send ? t('sends.setup.save') : t('sends.setup.create')}
            </Button>
          </div>
        )}
      </div>
    </Card>
  );
}

/** Who gets it and why the others do not. */
export function AudienceBreakdown(props: { breakdown: Breakdown | null; grouping: Grouping }) {
  const { t } = useI18n();
  const b = props.breakdown;
  if (!b) return null;
  const n = (value: number) => formatNumber(value, props.grouping);
  const rows: [string, number][] = [
    ['sends.breakdown.noConsent', b.noConsent],
    ['sends.breakdown.suppressed', b.suppressed],
    ['sends.breakdown.sandbox', b.sandbox],
    ['sends.breakdown.unreachable', b.unreachable],
  ];
  return (
    <Card title={t('sends.breakdown.title')} titleAs="h2">
      <KpiStrip label={t('sends.breakdown.title')}>
        <KpiCard label={t('sends.breakdown.members')} value={n(b.members)} icon="team" />
        <KpiCard label={t('sends.breakdown.willSend')} value={n(b.willSend)} icon="mail" />
      </KpiStrip>
      <dl className="send-breakdown">
        {rows.map(([key, value]) => (
          <div key={key}>
            <dt>{t(key as 'sends.breakdown.noConsent')}</dt>
            <dd>{n(value)}</dd>
          </div>
        ))}
      </dl>
      <p className="send-muted">{t('sends.breakdown.note')}</p>
    </Card>
  );
}

/** Test send to chosen team members (default: me). */
function TestSend(props: { send: Send; options: SendOptions; userId: string }) {
  const { t } = useI18n();
  const toast = useToast();
  const [chosen, setChosen] = useState<string[]>([props.userId]);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ results: { email: string; sent: boolean; reasons: string[]; failure: string | null }[]; mailpitUrl: string | null } | null>(null);
  async function send() {
    setBusy(true);
    const answer = await api<NonNullable<typeof result>>(`/v1/email/sends/${props.send.id}/test`, { method: 'POST', body: { userIds: chosen } });
    setBusy(false);
    if (!answer.ok) {
      toast.show({ tone: 'error', message: answer.problem.message });
      return;
    }
    setResult(answer.data);
    const sent = answer.data.results.filter((item) => item.sent).length;
    toast.show({ tone: sent ? 'success' : 'error', message: t('sends.test.done', { sent, total: answer.data.results.length }) });
  }
  return (
    <Card title={t('sends.test.title')} titleAs="h2">
      <p className="send-muted">{t('sends.test.intro')}</p>
      <div className="send-team">
        {props.options.team.map((person) => (
          <CheckboxField
            key={person.id}
            label={t('sends.test.person', { name: person.name, email: person.email })}
            checked={chosen.includes(person.id)}
            onChange={(e) => setChosen((current) => (e.target.checked ? [...current, person.id].slice(0, 10) : current.filter((id) => id !== person.id)))}
          />
        ))}
      </div>
      <div className="send-actions">
        <Button icon="mail" loading={busy} disabled={!chosen.length} onClick={() => void send()}>
          {t('sends.test.send')}
        </Button>
        {result?.mailpitUrl && (
          <a className="btn btn-tertiary" href={result.mailpitUrl} target="_blank" rel="noreferrer">
            {t('sends.test.mailpit')}
          </a>
        )}
      </div>
      {result && (
        <ul className="send-results">
          {result.results.map((item) => (
            <li key={item.email}>
              <StatusChip tone={item.sent ? 'success' : 'error'}>{item.sent ? t('sends.test.sent') : t('sends.test.refused')}</StatusChip> <bdi dir="ltr">{item.email}</bdi>
              {!item.sent && <span className="send-muted"> {reasonText(t, [...item.reasons, ...(item.failure ? [item.failure] : [])].join(', '))}</span>}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/** Send now, or schedule in a time zone with send-time optimisation. */
function Schedule(props: { send: Send; timeZone: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const [when, setWhen] = useState<'now' | 'later'>('later');
  const [date, setDate] = useState('');
  const [time, setTime] = useState('10:00');
  const [zone, setZone] = useState(props.send.timeZone || props.timeZone);
  const [sto, setSto] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const zones = [...new Set([props.timeZone, ...ZONES])];
  async function go() {
    setConfirm(false);
    setBusy(true);
    setProblem(null);
    const result = await api<Send>(`/v1/email/sends/${props.send.id}/schedule`, { method: 'POST', body: when === 'now' ? { when } : { when, at: `${date}T${time}`, timeZone: zone, sto } });
    setBusy(false);
    if (!result.ok) {
      setProblem(result.problem);
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    toast.show({ tone: 'success', message: result.data.status === 'awaiting_approval' ? t('sends.toast.awaiting') : when === 'now' ? t('sends.toast.sending') : t('sends.toast.scheduled') });
    router.refresh();
  }
  const reasons = (problem?.details as { reasons?: string[] } | undefined)?.reasons;
  return (
    <Card title={t('sends.schedule.title')} titleAs="h2">
      <div className="send-form">
        <SegmentedControl
          label={t('sends.schedule.when')}
          value={when}
          onChange={(value) => setWhen(value as 'now' | 'later')}
          options={[
            { value: 'later', label: t('sends.schedule.later') },
            { value: 'now', label: t('sends.schedule.now') },
          ]}
        />
        {when === 'later' && (
          <>
            <div className="send-row">
              <DateField label={t('sends.schedule.date')} value={date} required onChange={(e) => setDate(e.target.value)} error={fieldErrors(problem).at} />
              <TimeField label={t('sends.schedule.time')} value={time} required onChange={(e) => setTime(e.target.value)} />
              <SelectField label={t('sends.schedule.zone')} value={zone} options={zones.map((item) => ({ value: item, label: item }))} onChange={(e) => setZone(e.target.value)} />
            </div>
            <CheckboxField label={t('sends.schedule.sto')} checked={sto} onChange={(e) => setSto(e.target.checked)} />
            <p className="send-muted">{t('sends.schedule.stoHelp')}</p>
          </>
        )}
        {reasons && <p className="send-error">{reasons.map((code) => reasonText(t, code)).join(' · ')}</p>}
        <div className="send-actions send-actions-end">
          <Button variant="primary" icon="mail" loading={busy} disabled={when === 'later' && !date} onClick={() => (when === 'now' ? setConfirm(true) : void go())}>
            {when === 'now' ? t('sends.schedule.sendNow') : t('sends.schedule.schedule')}
          </Button>
        </div>
      </div>
      <ConfirmDialog open={confirm} onCancel={() => setConfirm(false)} onConfirm={() => void go()} title={t('sends.schedule.confirmTitle')} description={t('sends.schedule.confirmText', { name: props.send.name })} confirmLabel={t('sends.schedule.sendNow')} />
    </Card>
  );
}

/** Progress of a scheduled, sending or finished send, with its recipients. */
function ProgressView(props: { send: Send; grouping: Grouping; timeZone: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const { send } = props;
  const p = send.progress;
  const n = (value: number) => formatNumber(value, props.grouping);
  const [status, setStatus] = useState('');
  const [messages, setMessages] = useState<SendMessage[] | null>(null);
  useEffect(() => {
    let live = true;
    void api<{ items: SendMessage[] }>(`/v1/email/sends/${send.id}/messages${status ? `?status=${status}` : ''}`).then((result) => {
      if (live) setMessages(result.ok ? result.data.items : []);
    });
    return () => {
      live = false;
    };
  }, [send.id, status, send.progress.sent, send.progress.skipped]);
  // While it is going out, the page refreshes itself.
  useEffect(() => {
    if (send.status !== 'sending' && send.status !== 'scheduled') return;
    const timer = setInterval(() => router.refresh(), 5000);
    return () => clearInterval(timer);
  }, [send.status, router]);
  const done = p.sent + p.failed + p.skipped + p.cancelled;
  const columns: GridColumn<SendMessage>[] = [
    { id: 'email', header: t('sends.col.email'), value: (row) => row.email, render: (row) => <bdi dir="ltr">{row.email}</bdi>, mobile: 'title', pinned: true },
    { id: 'status', header: t('sends.col.status'), value: (row) => row.status, render: (row) => <StatusChip tone={MESSAGE_TONE[row.status] ?? 'neutral'}>{t(messageStatusKey(row.status))}</StatusChip>, mobile: 'subtitle' },
    { id: 'reason', header: t('sends.col.reason'), value: (row) => row.reason ?? '', render: (row) => (row.reason ? reasonText(t, row.reason) : '–') },
    { id: 'outcome', header: t('sends.col.outcome'), value: (row) => row.outcome ?? '', render: (row) => [row.outcome ? t(outcomeKey(row.outcome)) : '', row.opened ? t('sends.outcome.opened') : '', row.clicked ? t('sends.outcome.clicked') : ''].filter(Boolean).join(' · ') || '–' },
    { id: 'when', header: t('sends.col.when'), value: (row) => row.sentAt ?? row.dueAt, render: (row) => formatDateTime(t, row.sentAt ?? row.dueAt, props.timeZone), desktopOnly: true },
    { id: 'attempts', header: t('sends.col.attempts'), value: (row) => row.attempts, align: 'end', desktopOnly: true },
  ];
  return (
    <>
      <KpiStrip label={t('sends.progress.title')}>
        <KpiCard label={t('sends.progress.recipients')} value={n(p.total)} icon="team" progress={p.total ? { value: done, max: p.total, valueText: t('sends.progress.done', { done: n(done), total: n(p.total) }) } : undefined} />
        <KpiCard label={t('sends.progress.sent')} value={n(p.sent)} icon="mail" />
        <KpiCard label={t('sends.progress.waiting')} value={n(p.queued + p.sending)} icon="clock" />
        <KpiCard label={t('sends.progress.skipped')} value={n(p.skipped)} icon="warning" />
        <KpiCard label={t('sends.progress.failed')} value={n(p.failed)} icon="error" />
      </KpiStrip>
      <Card
        title={t('sends.outcomes.title')}
        titleAs="h2"
        actions={
          send.startedAt && (
            <Link className="btn btn-outline" href={`/campaigns/sends/${send.id}/report`}>
              {t('emailReports.viewReport')}
            </Link>
          )
        }
      >
        <dl className="send-breakdown">
          {(['delivered', 'opened', 'clicked', 'bounced', 'complained', 'unsubscribed'] as const).map((key) => (
            <div key={key}>
              <dt>{t(`sends.outcome.${key}`)}</dt>
              <dd>{n(p[key])}</dd>
            </div>
          ))}
        </dl>
        <p className="send-muted">{t('sends.outcomes.note')}</p>
      </Card>
      <Card title={t('sends.recipients.title')} titleAs="h2">
        {!send.can.seeAddresses && <p className="send-muted">{t('sends.recipients.masked')}</p>}
        {send.status === 'scheduled' && <p className="send-muted">{t('sends.recipients.notYet')}</p>}
        <DataGrid
          label={t('sends.recipients.title')}
          columns={columns}
          rows={messages ?? []}
          rowKey={(row) => row.id}
          total={messages?.length ?? 0}
          filters={
            <FilterSelect
              label={t('sends.col.status')}
              value={status}
              onChange={(e) => setStatus(e.target.value)}
              options={[{ value: '', label: t('sends.recipients.all') }, ...['queued', 'sent', 'skipped', 'failed', 'cancelled'].map((value) => ({ value, label: t(messageStatusKey(value)) }))]}
            />
          }
        />
      </Card>
    </>
  );
}

/** /campaigns/sends/<id>: set-up while a draft; progress once scheduled. */
export function EmailSendPage(props: { send: Send; options: SendOptions; userId: string; timeZone: string; grouping: Grouping }) {
  const { t } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const { send } = props;
  const [cancelling, setCancelling] = useState(false);
  const [busy, setBusy] = useState(false);
  async function cancel() {
    setCancelling(false);
    setBusy(true);
    const result = await api<Send>(`/v1/email/sends/${send.id}/cancel`, { method: 'POST' });
    setBusy(false);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    toast.show({ tone: 'success', message: t('sends.toast.cancelled') });
    router.refresh();
  }
  const draft = send.status === 'draft';
  const facts = useMemo(
    () => [
      { id: 'template', label: t('sends.field.template'), value: <bdi>{t('sends.field.templateOption', { name: send.template.name, version: send.template.version })}</bdi> },
      { id: 'subject', label: t('sends.field.subject'), value: <bdi>{send.subject || '–'}</bdi> },
      { id: 'from', label: t('sends.field.from'), value: <bdi dir="ltr">{`${send.from.name} <${send.from.address}>`}</bdi> },
      { id: 'audience', label: t('sends.field.audience'), value: <bdi>{send.audience.name}</bdi> },
      { id: 'when', label: t('sends.field.when'), value: send.scheduledAt ? `${formatDateTime(t, send.scheduledAt, send.timeZone)} (${send.timeZone})` : '–' },
      { id: 'sto', label: t('sends.field.sto'), value: send.sto ? t('sends.yes') : t('sends.no') },
      ...(send.failure ? [{ id: 'failure', label: t('sends.field.failure'), value: reasonText(t, send.failure) }] : []),
    ],
    [send, t],
  );
  return (
    <>
      <PageHeader
        linkAs={Link}
        title={send.name}
        breadcrumbs={[
          { label: t('campaigns.title'), href: '/campaigns' },
          ...(send.campaign ? [{ label: send.campaign.name, href: `/campaigns/${send.campaign.id}?tab=activities` }] : []),
          { label: t('sends.list.title'), href: '/campaigns/sends' },
          { label: send.name },
        ]}
        subtitle={<StatusChip tone={SEND_TONE[send.status]}>{t(sendStatusKey(send.status))}</StatusChip>}
        actions={
          send.can.cancel && (
            <Button variant="outline" icon="close" loading={busy} onClick={() => setCancelling(true)}>
              {send.status !== 'sending' ? t('sends.cancel.schedule') : t('sends.cancel.sending')}
            </Button>
          )
        }
      />
      {!send.template.approved && <SupportBanner tone="warning" icon="error" title={t('sends.notApproved.title')} text={t('sends.notApproved.text')} />}
      {send.status === 'awaiting_approval' && <SupportBanner tone="info" icon="clock" title={t('sends.awaiting.title')} text={t('sends.awaiting.text')} />}
      {send.status === 'draft' && <DecisionNote recordType="email_send" recordId={send.id} refreshKey={send.status} />}
      {send.waitingForCampaign && <SupportBanner tone="warning" icon="clock" title={t('sends.waitingCampaign.title')} text={t('sends.waitingCampaign.text')} />}
      <div className={draft ? 'send-layout' : 'send-stack'}>
        {draft ? (
          <>
            <div className="send-stack">
              <SendSetup options={props.options} send={send} readOnly={!send.can.edit} />
            </div>
            <div className="send-stack">
              <AudienceBreakdown breakdown={send.breakdown} grouping={props.grouping} />
              {send.can.test && <TestSend send={send} options={props.options} userId={props.userId} />}
              {send.can.schedule && <Schedule send={send} timeZone={props.timeZone} />}
            </div>
          </>
        ) : (
          <>
            <Card title={t('sends.facts.title')} titleAs="h2">
              <FactList facts={facts} />
            </Card>
            {send.status === 'scheduled' && <AudienceBreakdown breakdown={send.breakdown} grouping={props.grouping} />}
            {send.status === 'scheduled' && send.can.test && <TestSend send={send} options={props.options} userId={props.userId} />}
            <ProgressView send={send} grouping={props.grouping} timeZone={props.timeZone} />
          </>
        )}
      </div>
      <ConfirmDialog
        open={cancelling}
        onCancel={() => setCancelling(false)}
        onConfirm={() => void cancel()}
        title={send.status !== 'sending' ? t('sends.cancel.schedule') : t('sends.cancel.sending')}
        description={send.status !== 'sending' ? t('sends.cancel.scheduleText') : t('sends.cancel.sendingText')}
        confirmLabel={t('sends.cancel.confirm')}
      />
    </>
  );
}
