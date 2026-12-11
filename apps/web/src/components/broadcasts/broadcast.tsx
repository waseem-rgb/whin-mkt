'use client';

import { DecisionNote } from '@/components/inbox/decision-note';
import {
  Button,
  Card,
  ConfirmDialog,
  DataGrid,
  DateField,
  EmptyState,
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
import { useEffect, useState } from 'react';
import { formatDateTime } from '@/i18n/dates';
import { formatNumber, type Grouping } from '@/i18n/format';
import { useI18n } from '@/i18n/i18n-provider';
import type { Translate } from '@/i18n/translate';
import { type ApiProblem, api, fieldErrors } from '@/lib/api-client';
import {
  BROADCAST_TONE,
  type Broadcast,
  type BroadcastChannel,
  type BroadcastOptions,
  type BroadcastRecipient,
  type BroadcastReport,
  type BroadcastSummary,
  broadcastStatusKey,
  categoryKey,
  channelKey,
  deliveryKey,
  headerTypeKey,
  messageMoney,
  RECIPIENT_TONE,
  reasonCodeKey,
  recipientStatusKey,
} from '@/lib/broadcasts';

const MOVED_CODES = ['outside_promotional_window', 'outside_recipient_window', 'governor_quiet_hours'];
const ZONES = ['Asia/Kolkata', 'Asia/Dubai', 'Asia/Riyadh', 'Europe/London', 'UTC'];

/** A reason code in words (the code itself when there is no sentence for it). */
function reasonWords(t: Translate, code: string): string {
  return code
    .split(/,\s*/)
    .map((part) => {
      const key = reasonCodeKey(part);
      const text = t(key);
      return text === key ? part : text;
    })
    .join(' · ');
}

// ---------------------------------------------------------------- the list

/** Campaigns › WhatsApp and SMS: every broadcast with its state and how far it got. */
export function BroadcastList(props: { items: BroadcastSummary[]; canSend: boolean; timeZone: string; grouping: Grouping }) {
  const { t } = useI18n();
  const [channel, setChannel] = useState('');
  const rows = props.items.filter((item) => !channel || item.channel === channel);
  const columns: GridColumn<BroadcastSummary>[] = [
    { id: 'name', header: t('broadcasts.col.name'), value: (row) => row.name, render: (row) => <Link href={`/campaigns/broadcasts/${row.id}`}>{row.name}</Link>, mobile: 'title', pinned: true },
    { id: 'status', header: t('broadcasts.col.status'), value: (row) => row.status, render: (row) => <StatusChip tone={BROADCAST_TONE[row.status]}>{t(broadcastStatusKey(row.status))}</StatusChip>, mobile: 'subtitle' },
    { id: 'channel', header: t('broadcasts.col.channel'), value: (row) => row.channel, render: (row) => t(channelKey(row.channel)) },
    { id: 'brand', header: t('broadcasts.col.brand'), value: (row) => row.brand.name, desktopOnly: true },
    { id: 'campaign', header: t('broadcasts.col.campaign'), value: (row) => row.campaign?.name ?? '', render: (row) => (row.campaign ? <Link href={`/campaigns/${row.campaign.id}?tab=activities`}>{row.campaign.name}</Link> : t('broadcasts.standalone')), desktopOnly: true },
    { id: 'when', header: t('broadcasts.col.when'), value: (row) => row.scheduledAt ?? '', render: (row) => (row.scheduledAt ? formatDateTime(t, row.scheduledAt, row.timeZone || props.timeZone) : '–') },
    { id: 'estimate', header: t('broadcasts.col.estimate'), value: (row) => row.estimate?.[0]?.amount ?? '', render: (row) => (row.estimate?.length ? <bdi dir="ltr">{row.estimate.map((line) => messageMoney(line.amount, line.currency)).join(' + ')}</bdi> : '–'), desktopOnly: true },
    { id: 'sent', header: t('broadcasts.col.sent'), value: (row) => row.sent, render: (row) => t('broadcasts.list.sentOf', { sent: formatNumber(row.sent, props.grouping), total: formatNumber(row.total, props.grouping) }), align: 'end' },
  ];
  return (
    <>
      <PageHeader
        linkAs={Link}
        title={t('broadcasts.list.title')}
        breadcrumbs={[{ label: t('campaigns.title'), href: '/campaigns' }, { label: t('broadcasts.list.title') }]}
        actions={
          props.canSend && (
            <>
              <Link className="btn btn-outline" href="/campaigns/broadcasts/new?channel=sms">
                {t('broadcasts.list.newSms')}
              </Link>
              <Link className="btn btn-primary" href="/campaigns/broadcasts/new?channel=whatsapp">
                {t('broadcasts.list.newWhatsApp')}
              </Link>
            </>
          )
        }
      />
      {props.items.length === 0 ? (
        <EmptyState title={t('broadcasts.list.empty')} text={t('broadcasts.list.emptyText')} />
      ) : (
        <DataGrid
          label={t('broadcasts.list.title')}
          columns={columns}
          rows={rows}
          rowKey={(row) => row.id}
          total={rows.length}
          filters={
            <FilterSelect
              label={t('broadcasts.col.channel')}
              value={channel}
              onChange={(e) => setChannel(e.target.value)}
              options={[
                { value: '', label: t('broadcasts.list.allChannels') },
                { value: 'whatsapp', label: t('broadcasts.channel.whatsapp') },
                { value: 'sms', label: t('broadcasts.channel.sms') },
              ]}
            />
          }
        />
      )}
    </>
  );
}

// ---------------------------------------------------------------- the set-up

type Draft = { name: string; brandId: string; templateId: string; numberId: string; sender: string; category: string; segmentId: string; offerCode: string; offerEnd: string; storeLink: string };

function initialDraft(options: BroadcastOptions, channel: BroadcastChannel, broadcast: Broadcast | null): Draft {
  if (broadcast) {
    return {
      name: broadcast.name,
      brandId: broadcast.brand.id,
      templateId: broadcast.template.id,
      numberId: broadcast.number?.id ?? '',
      sender: broadcast.sender ?? '',
      category: broadcast.category,
      segmentId: broadcast.audience.id,
      offerCode: broadcast.offer.offer_code ?? '',
      offerEnd: broadcast.offer.offer_end_date ?? '',
      storeLink: broadcast.offer.store_link ?? '',
    };
  }
  const activity = options.activity;
  const brandId = activity?.campaign.brandId ?? options.brands[0]?.id ?? '';
  const brand = options.brands.find((item) => item.id === brandId);
  const template = options.templates.find((item) => item.id === activity?.templateId) ?? options.templates.find((item) => item.brandId === brandId && item.channel === channel);
  const segment = options.audiences.find((item) => activity?.campaign.segmentIds.includes(item.id) && (item.brandId === null || item.brandId === brandId));
  const category = channel === 'sms' ? (template?.category === 'transactional' ? 'transactional' : 'promotional') : 'marketing';
  const sender = brand?.sms.senders.find((item) => item.type === (category === 'transactional' ? 'transactional' : 'promotional'))?.name ?? brand?.sms.senders[0]?.name ?? '';
  return {
    name: activity?.name ?? '',
    brandId,
    templateId: template?.id ?? '',
    numberId: (brand?.whatsapp.numbers.find((item) => item.isDefault) ?? brand?.whatsapp.numbers[0])?.id ?? '',
    sender,
    category,
    segmentId: segment?.id ?? '',
    offerCode: '',
    offerEnd: '',
    storeLink: '',
  };
}

/** The set-up form: new (POST) or a draft (PATCH). */
export function BroadcastSetup(props: { options: BroadcastOptions; channel: BroadcastChannel; broadcast: Broadcast | null; readOnly: boolean }) {
  const { t } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const { options, channel } = props;
  const [draft, setDraft] = useState<Draft>(() => initialDraft(options, channel, props.broadcast));
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const [busy, setBusy] = useState(false);
  const errors = fieldErrors(problem);
  const set = (change: Partial<Draft>) => setDraft((current) => ({ ...current, ...change }));
  const brand = options.brands.find((item) => item.id === draft.brandId);
  const templates = options.templates.filter((item) => item.brandId === draft.brandId && item.channel === channel);
  const template = options.templates.find((item) => item.id === draft.templateId);
  const audiences = options.audiences.filter((item) => item.brandId === null || item.brandId === draft.brandId);
  const india = options.country === 'IN';
  const ro = props.readOnly;

  function changeBrand(brandId: string) {
    const next = options.brands.find((item) => item.id === brandId);
    set({
      brandId,
      templateId: options.templates.find((item) => item.brandId === brandId && item.channel === channel)?.id ?? '',
      numberId: (next?.whatsapp.numbers.find((item) => item.isDefault) ?? next?.whatsapp.numbers[0])?.id ?? '',
      sender: next?.sms.senders[0]?.name ?? '',
      segmentId: '',
    });
  }

  async function save() {
    setBusy(true);
    setProblem(null);
    const body = {
      ...(props.broadcast ? {} : { channel, ...(options.activity ? { activityId: options.activity.id } : {}) }),
      name: draft.name,
      brandId: draft.brandId,
      templateId: draft.templateId,
      segmentId: draft.segmentId,
      ...(channel === 'whatsapp' ? { numberId: draft.numberId } : { sender: draft.sender, category: draft.category }),
      offer: { offer_code: draft.offerCode, offer_end_date: draft.offerEnd, store_link: draft.storeLink },
    };
    const result = props.broadcast ? await api<Broadcast>(`/v1/messaging/broadcasts/${props.broadcast.id}`, { method: 'PATCH', body }) : await api<Broadcast>('/v1/messaging/broadcasts', { method: 'POST', body });
    if (!result.ok) {
      setBusy(false);
      setProblem(result.problem);
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    toast.show({ tone: 'success', message: t('broadcasts.toast.saved') });
    // A new draft opens on its own page; the button stays busy until it does, so it is not made twice.
    if (props.broadcast) {
      setBusy(false);
      router.refresh();
    } else router.push(`/campaigns/broadcasts/${result.data.id}`);
  }

  const notConfigured = brand && !(channel === 'whatsapp' ? brand.whatsapp.configured : brand.sms.configured);
  return (
    <Card title={t(channel === 'whatsapp' ? 'broadcasts.setup.titleWhatsApp' : 'broadcasts.setup.titleSms')} titleAs="h2">
      <div className="send-form">
        {options.activity && <p className="send-muted">{t('broadcasts.setup.fromActivity', { activity: options.activity.name, campaign: options.activity.campaign.name })}</p>}
        <TextField label={t('broadcasts.field.name')} value={draft.name} required readOnly={ro} onChange={(e) => set({ name: e.target.value })} error={errors.name} />
        <div className="send-row">
          <SelectField label={t('broadcasts.field.brand')} value={draft.brandId} required disabled={ro || Boolean(options.activity?.campaign.brandId)} options={options.brands.map((item) => ({ value: item.id, label: item.name }))} onChange={(e) => changeBrand(e.target.value)} error={errors.brandId} />
          {channel === 'whatsapp' ? (
            <SelectField
              label={t('broadcasts.field.number')}
              value={draft.numberId}
              required
              disabled={ro}
              placeholder={t('broadcasts.field.numberPick')}
              options={(brand?.whatsapp.numbers ?? []).map((item) => ({ value: item.id, label: `${item.displayPhone} · ${item.displayName}` }))}
              onChange={(e) => set({ numberId: e.target.value })}
              error={errors.numberId}
              help={brand && brand.whatsapp.numbers.length === 0 ? t('broadcasts.field.noNumber') : undefined}
            />
          ) : (
            <>
              <SelectField
                label={t('broadcasts.field.category')}
                value={draft.category}
                required
                disabled={ro}
                options={options.categories.sms.map((item) => ({ value: item, label: t(categoryKey(item)) }))}
                onChange={(e) => set({ category: e.target.value })}
                error={errors.category}
              />
              <SelectField
                label={t('broadcasts.field.sender')}
                value={draft.sender}
                required
                disabled={ro}
                placeholder={t('broadcasts.field.senderPick')}
                options={(brand?.sms.senders ?? []).map((item) => ({ value: item.name, label: `${item.name} · ${t(headerTypeKey(item.type))}` }))}
                onChange={(e) => set({ sender: e.target.value })}
                error={errors.sender}
                help={options.country === 'AE' ? t('broadcasts.field.senderHelpAe') : india ? t('broadcasts.field.senderHelpIn') : undefined}
              />
            </>
          )}
        </div>
        <SelectField
          label={t('broadcasts.field.template')}
          value={draft.templateId}
          required
          disabled={ro}
          placeholder={t('broadcasts.field.templatePick')}
          options={templates.map((item) => ({ value: item.id, label: t('broadcasts.field.templateOption', { name: item.name, version: item.version }) }))}
          onChange={(e) => set({ templateId: e.target.value })}
          error={errors.templateId}
          help={templates.length === 0 ? t('broadcasts.field.noTemplates') : t('broadcasts.field.templateHelp')}
        />
        {template && (
          <FactList
            facts={[
              { id: 'text', label: t('broadcasts.field.text'), value: <bdi>{template.text ?? '–'}</bdi> },
              ...(channel === 'whatsapp'
                ? [
                    { id: 'meta', label: t('broadcasts.field.meta'), value: template.meta ? t('broadcasts.meta.state', { name: template.meta.name, status: t(`broadcasts.metaStatus.${template.meta.status}` as 'broadcasts.metaStatus.approved') }) : t('broadcasts.meta.none') },
                    { id: 'category', label: t('broadcasts.field.metaCategory'), value: template.whatsappCategory ? t(categoryKey(template.whatsappCategory)) : '–' },
                  ]
                : india
                  ? [{ id: 'dlt', label: t('broadcasts.field.dlt'), value: template.dltTemplateId ? <bdi dir="ltr">{template.dltTemplateId}</bdi> : t('broadcasts.dlt.missing') }]
                  : []),
            ]}
          />
        )}
        <SelectField
          label={t('broadcasts.field.audience')}
          value={draft.segmentId}
          required
          disabled={ro}
          placeholder={t('broadcasts.field.audiencePick')}
          options={audiences.map((item) => ({ value: item.id, label: `${item.name} · ${t(item.kind === 'list' ? 'broadcasts.kind.list' : 'broadcasts.kind.segment')}` }))}
          onChange={(e) => set({ segmentId: e.target.value })}
          error={errors.segmentId}
          help={t('broadcasts.field.audienceHelp')}
        />
        <fieldset className="send-fieldset">
          <legend>{t('broadcasts.field.offer')}</legend>
          <div className="send-row">
            <TextField label={t('broadcasts.field.offerCode')} value={draft.offerCode} readOnly={ro} dir="ltr" onChange={(e) => set({ offerCode: e.target.value })} error={errors['offer.offer_code']} />
            <TextField label={t('broadcasts.field.offerEnd')} value={draft.offerEnd} readOnly={ro} onChange={(e) => set({ offerEnd: e.target.value })} error={errors['offer.offer_end_date']} />
            <TextField label={t('broadcasts.field.storeLink')} value={draft.storeLink} readOnly={ro} dir="ltr" onChange={(e) => set({ storeLink: e.target.value })} error={errors['offer.store_link']} help={channel === 'sms' && india ? t('broadcasts.field.storeLinkHelpDlt') : t('broadcasts.field.storeLinkHelp')} />
          </div>
        </fieldset>
        {notConfigured && <SupportBanner tone="warning" title={t('broadcasts.notConfigured.title')} text={t('broadcasts.notConfigured.text')} />}
        {!ro && (
          <div className="send-actions send-actions-end">
            <Button variant="primary" loading={busy} onClick={() => void save()}>
              {props.broadcast ? t('broadcasts.setup.save') : t('broadcasts.setup.create')}
            </Button>
          </div>
        )}
      </div>
    </Card>
  );
}

// ---------------------------------------------------------------- audience, cost and budget

/** Who gets it and why the others do not (the Compliance guard's reasons, in the person's language). */
function AudienceCard(props: { broadcast: Broadcast; grouping: Grouping }) {
  const { t, locale } = useI18n();
  const b = props.broadcast.breakdown;
  if (!b) return null;
  const n = (value: number) => formatNumber(value, props.grouping);
  const rows: [string, number][] = (
    [
      ['broadcasts.breakdown.noConsent', b.noConsent],
      ['broadcasts.breakdown.notThisBrand', b.notThisBrand],
      ['broadcasts.breakdown.noNumber', b.noNumber],
      ['broadcasts.breakdown.dnd', b.dnd],
      ['broadcasts.breakdown.sender', b.sender],
      ['broadcasts.breakdown.template', b.template],
      ['broadcasts.breakdown.optOut', b.optOut],
      ['broadcasts.breakdown.window', b.window],
      ['broadcasts.breakdown.other', b.other],
    ] as [string, number][]
  ).filter(([, value], index) => value > 0 || index < 2);
  // The promotional window moves people (the banner above says when); it does not leave them out.
  const reasons = props.broadcast.compliance?.reasons.filter((reason) => reason.outcome === 'block' && !MOVED_CODES.includes(reason.code)) ?? [];
  return (
    <Card title={t('broadcasts.breakdown.title')} titleAs="h2">
      <KpiStrip label={t('broadcasts.breakdown.title')}>
        <KpiCard label={t('broadcasts.breakdown.members')} value={n(b.members)} icon="team" />
        <KpiCard label={t('broadcasts.breakdown.willSend')} value={n(b.willSend)} icon="comment" />
        {b.moved > 0 && <KpiCard label={t('broadcasts.breakdown.moved')} value={n(b.moved)} icon="clock" />}
      </KpiStrip>
      <dl className="send-breakdown">
        {rows.map(([key, value]) => (
          <div key={key}>
            <dt>{t(key as 'broadcasts.breakdown.noConsent')}</dt>
            <dd>{n(value)}</dd>
          </div>
        ))}
      </dl>
      {reasons.length > 0 && (
        <ul className="broadcast-reasons">
          {reasons.map((reason) => (
            <li key={reason.code}>
              <StatusChip tone="error">{n(reason.count)}</StatusChip> {reason.text[locale] ?? reason.text.en}
            </li>
          ))}
        </ul>
      )}
      <p className="send-muted">{t('broadcasts.breakdown.note')}</p>
    </Card>
  );
}

/** The cost estimate per currency, its source, and the campaign's money left (WD-51). */
function CostCard(props: { broadcast: Broadcast; timeZone: string }) {
  const { t } = useI18n();
  const { estimate, budget, channel } = props.broadcast;
  if (!estimate) return null;
  const sourceKey = `broadcasts.cost.source.${estimate.source.replace(/_/g, '-')}` as 'broadcasts.cost.source.none';
  return (
    <Card title={props.broadcast.status === 'draft' ? t('broadcasts.cost.title') : t('broadcasts.cost.titleFixed')} titleAs="h2">
      <FactList
        facts={[
          {
            id: 'estimate',
            label: t('broadcasts.cost.estimate'),
            value: estimate.lines.length ? <bdi dir="ltr">{estimate.lines.map((line) => messageMoney(line.amount, line.currency)).join(' + ')}</bdi> : t('broadcasts.cost.nothing'),
          },
          { id: 'messages', label: channel === 'sms' ? t('broadcasts.cost.parts') : t('broadcasts.cost.messages'), value: channel === 'sms' ? t('broadcasts.cost.partsValue', { recipients: estimate.recipients, parts: estimate.parts }) : String(estimate.recipients) },
          { id: 'source', label: t('broadcasts.cost.sourceLabel'), value: t(sourceKey) },
          ...(estimate.rateCardSyncedAt ? [{ id: 'synced', label: t('broadcasts.cost.synced'), value: formatDateTime(t, estimate.rateCardSyncedAt, props.timeZone) }] : []),
          ...(budget?.budget ? [{ id: 'budget', label: t('broadcasts.cost.budget'), value: <bdi dir="ltr">{messageMoney(budget.budget, budget.currency)}</bdi> }] : []),
          ...(budget?.remaining ? [{ id: 'remaining', label: t('broadcasts.cost.remaining'), value: <bdi dir="ltr">{messageMoney(budget.remaining, budget.currency)}</bdi> }] : []),
        ]}
      />
      {estimate.unpriced > 0 && <p className="send-muted">{t('broadcasts.cost.unpriced', { count: estimate.unpriced })}</p>}
      {budget?.status === 'over' && props.broadcast.status === 'draft' && <SupportBanner tone="warning" icon="error" title={t('broadcasts.cost.overTitle')} text={t('broadcasts.cost.overText', { campaign: budget.campaign?.name ?? '' })} />}
      {budget?.status === 'no_budget' && <p className="send-muted">{budget.campaign ? t('broadcasts.cost.noBudget') : t('broadcasts.cost.standalone')}</p>}
      {budget && budget.otherCurrencies.length > 0 && <p className="send-muted">{t('broadcasts.cost.otherCurrencies', { currencies: budget.otherCurrencies.join(', ') })}</p>}
      <p className="send-muted">{channel === 'whatsapp' ? t('broadcasts.cost.noteWhatsApp') : t('broadcasts.cost.noteSms')}</p>
    </Card>
  );
}

/** The message as it will go out (sample person); UAE promotional SMS: the opt-out line added. */
function PreviewCard(props: { broadcast: Broadcast }) {
  const { t } = useI18n();
  const preview = props.broadcast.preview;
  if (!preview) return null;
  return (
    <Card title={t('broadcasts.preview.title')} titleAs="h2">
      <p className="broadcast-bubble">
        <bdi>{preview.text}</bdi>
      </p>
      {preview.optOutAdded && <p className="send-muted">{t('broadcasts.preview.optOutAdded')}</p>}
      {props.broadcast.channel === 'sms' && props.broadcast.country === 'IN' && props.broadcast.template.dlt.text && (
        <p className="send-muted">
          {t('broadcasts.preview.dltRegistered')} <bdi dir="ltr">{props.broadcast.template.dlt.text}</bdi>
        </p>
      )}
    </Card>
  );
}

/** The promotional window: when the start (or some people) moved to its next opening. */
function WindowBanner(props: { broadcast: Broadcast }) {
  const { t } = useI18n();
  const w = props.broadcast.window;
  if (!w) return null;
  const first = formatDateTime(t, w.first, w.timeZone);
  return (
    <SupportBanner
      tone="info"
      icon="clock"
      title={t('broadcasts.window.title', { count: w.moved })}
      text={t('broadcasts.window.text', { start: w.start ?? '', end: w.end ?? '', zone: w.timeZone, first })}
    />
  );
}

/** Send now, or at a time in a time zone. */
function ScheduleCard(props: { broadcast: Broadcast; timeZone: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const [when, setWhen] = useState<'now' | 'later'>('later');
  const [date, setDate] = useState('');
  const [time, setTime] = useState('11:00');
  const [zone, setZone] = useState(props.broadcast.timeZone || props.timeZone);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const zones = [...new Set([props.timeZone, ...ZONES])];
  const over = props.broadcast.budget?.status === 'over';
  async function go() {
    setConfirm(false);
    setBusy(true);
    setProblem(null);
    const result = await api<Broadcast>(`/v1/messaging/broadcasts/${props.broadcast.id}/schedule`, { method: 'POST', body: when === 'now' ? { when } : { when, at: `${date}T${time}`, timeZone: zone } });
    setBusy(false);
    if (!result.ok) {
      setProblem(result.problem);
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    const moved = result.data.window ? t('broadcasts.toast.moved', { when: formatDateTime(t, result.data.window.first, result.data.window.timeZone) }) : null;
    toast.show({ tone: 'success', message: result.data.status === 'awaiting_approval' ? t('broadcasts.toast.awaiting') : (moved ?? (when === 'now' ? t('broadcasts.toast.sending') : t('broadcasts.toast.scheduled'))) });
    router.refresh();
  }
  return (
    <Card title={t('broadcasts.schedule.title')} titleAs="h2">
      <div className="send-form">
        <SegmentedControl
          label={t('broadcasts.schedule.when')}
          value={when}
          onChange={(value) => setWhen(value as 'now' | 'later')}
          options={[
            { value: 'later', label: t('broadcasts.schedule.later') },
            { value: 'now', label: t('broadcasts.schedule.now') },
          ]}
        />
        {when === 'later' && (
          <div className="send-row">
            <DateField label={t('broadcasts.schedule.date')} value={date} required onChange={(e) => setDate(e.target.value)} error={fieldErrors(problem).at} />
            <TimeField label={t('broadcasts.schedule.time')} value={time} required onChange={(e) => setTime(e.target.value)} />
            <SelectField label={t('broadcasts.schedule.zone')} value={zone} options={zones.map((item) => ({ value: item, label: item }))} onChange={(e) => setZone(e.target.value)} />
          </div>
        )}
        <p className="send-muted">{t('broadcasts.schedule.windowHelp')}</p>
        <div className="send-actions send-actions-end">
          <Button variant="primary" icon="comment" loading={busy} disabled={over || (when === 'later' && !date)} onClick={() => (when === 'now' ? setConfirm(true) : void go())}>
            {when === 'now' ? t('broadcasts.schedule.sendNow') : t('broadcasts.schedule.schedule')}
          </Button>
        </div>
      </div>
      <ConfirmDialog
        open={confirm}
        onCancel={() => setConfirm(false)}
        onConfirm={() => void go()}
        title={t('broadcasts.schedule.confirmTitle')}
        description={t('broadcasts.schedule.confirmText', { name: props.broadcast.name, count: props.broadcast.breakdown?.willSend ?? 0 })}
        confirmLabel={t('broadcasts.schedule.sendNow')}
      />
    </Card>
  );
}

// ---------------------------------------------------------------- progress and report

function ProgressView(props: { broadcast: Broadcast; grouping: Grouping; timeZone: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const { broadcast } = props;
  const p = broadcast.progress;
  const n = (value: number) => formatNumber(value, props.grouping);
  const [status, setStatus] = useState('');
  const [rows, setRows] = useState<BroadcastRecipient[] | null>(null);
  const [report, setReport] = useState<BroadcastReport | null>(null);
  useEffect(() => {
    let live = true;
    void api<{ items: BroadcastRecipient[] }>(`/v1/messaging/broadcasts/${broadcast.id}/recipients${status ? `?status=${status}` : ''}`).then((result) => {
      if (live) setRows(result.ok ? result.data.items : []);
    });
    return () => {
      live = false;
    };
  }, [broadcast.id, status, p.sent, p.skipped]);
  useEffect(() => {
    if (!broadcast.startedAt) return;
    let live = true;
    void api<BroadcastReport>(`/v1/messaging/broadcasts/${broadcast.id}/report`).then((result) => {
      if (live && result.ok) setReport(result.data);
    });
    return () => {
      live = false;
    };
  }, [broadcast.id, broadcast.startedAt, p.sent]);
  useEffect(() => {
    if (broadcast.status !== 'sending' && broadcast.status !== 'scheduled') return;
    const timer = setInterval(() => router.refresh(), 5000);
    return () => clearInterval(timer);
  }, [broadcast.status, router]);
  const done = p.sent + p.failed + p.skipped + p.cancelled;
  const columns: GridColumn<BroadcastRecipient>[] = [
    { id: 'phone', header: t('broadcasts.col.phone'), value: (row) => row.phone, render: (row) => <bdi dir="ltr">{row.phone || '–'}</bdi>, mobile: 'title', pinned: true },
    { id: 'status', header: t('broadcasts.col.status'), value: (row) => row.status, render: (row) => <StatusChip tone={RECIPIENT_TONE[row.status] ?? 'neutral'}>{t(recipientStatusKey(row.status))}</StatusChip>, mobile: 'subtitle' },
    { id: 'delivery', header: t('broadcasts.col.delivery'), value: (row) => row.delivery ?? '', render: (row) => [row.delivery ? t(deliveryKey(row.delivery)) : '', row.clicked ? t('broadcasts.stat.clicked') : '', row.replied ? t('broadcasts.stat.replied') : '', row.optedOut ? t('broadcasts.stat.optedOut') : ''].filter(Boolean).join(' · ') || '–' },
    { id: 'reason', header: t('broadcasts.col.reason'), value: (row) => row.reason ?? '', render: (row) => (row.reason ? reasonWords(t, row.reason) : '–'), desktopOnly: true },
    { id: 'when', header: t('broadcasts.col.when'), value: (row) => row.sentAt ?? row.dueAt, render: (row) => `${formatDateTime(t, row.sentAt ?? row.dueAt, props.timeZone)}${row.moved ? ` · ${t('broadcasts.recipient.moved')}` : ''}`, desktopOnly: true },
    { id: 'cost', header: t('broadcasts.col.cost'), value: (row) => row.cost?.amount ?? '', render: (row) => (row.cost ? <bdi dir="ltr">{messageMoney(row.cost.amount, row.cost.currency)}</bdi> : '–'), align: 'end', desktopOnly: true },
  ];
  return (
    <>
      <KpiStrip label={t('broadcasts.progress.title')}>
        <KpiCard label={t('broadcasts.progress.recipients')} value={n(p.total)} icon="team" progress={p.total ? { value: done, max: p.total, valueText: t('broadcasts.progress.done', { done: n(done), total: n(p.total) }) } : undefined} />
        <KpiCard label={t('broadcasts.stat.sent')} value={n(p.sent)} icon="comment" />
        <KpiCard label={t('broadcasts.stat.delivered')} value={n(p.delivered)} icon="check" />
        <KpiCard label={t('broadcasts.stat.read')} value={n(p.read)} icon="view" />
        <KpiCard label={t('broadcasts.stat.failed')} value={n(p.failed + p.undelivered)} icon="error" />
      </KpiStrip>
      <Card
        title={t('broadcasts.report.title')}
        titleAs="h2"
        actions={
          broadcast.can.export &&
          broadcast.startedAt && (
            <a className="btn btn-outline" href={`/api/v1/messaging/broadcasts/${broadcast.id}/report.csv`} download>
              {t('broadcasts.report.csv')}
            </a>
          )
        }
      >
        <dl className="send-breakdown">
          {(['skipped', 'waiting', 'clicked', 'replied', 'optedOut', 'moved'] as const).map((key) => (
            <div key={key}>
              <dt>{t(`broadcasts.stat.${key}`)}</dt>
              <dd>{n(key === 'waiting' ? p.queued + p.sending : p[key])}</dd>
            </div>
          ))}
        </dl>
        {report && (
          <FactList
            facts={[
              { id: 'estimate', label: t('broadcasts.report.estimate'), value: report.estimate?.lines.length ? <bdi dir="ltr">{report.estimate.lines.map((line) => messageMoney(line.amount, line.currency)).join(' + ')}</bdi> : '–' },
              { id: 'actual', label: t('broadcasts.report.actual'), value: report.actual.length ? <bdi dir="ltr">{report.actual.map((line) => messageMoney(line.amount, line.currency)).join(' + ')}</bdi> : '–' },
              {
                id: 'spend',
                label: t('broadcasts.report.spend'),
                value: report.spend ? t('broadcasts.report.spendValue', { amount: messageMoney(report.spend.amount, report.spend.currency), campaign: broadcast.campaign?.name ?? '' }) : broadcast.campaign ? t('broadcasts.report.spendNotYet') : t('broadcasts.report.spendStandalone'),
              },
            ]}
          />
        )}
        {report && report.reasons.length > 0 && (
          <ul className="broadcast-reasons">
            {report.reasons.map((item) => (
              <li key={`${item.status}-${item.reason}`}>
                <StatusChip tone={RECIPIENT_TONE[item.status] ?? 'neutral'}>{n(item.count)}</StatusChip> {reasonWords(t, item.reason)}
              </li>
            ))}
          </ul>
        )}
        <p className="send-muted">{t('broadcasts.report.note')}</p>
      </Card>
      <Card title={t('broadcasts.recipients.title')} titleAs="h2">
        {!broadcast.can.seeNumbers && <p className="send-muted">{t('broadcasts.recipients.masked')}</p>}
        {broadcast.status === 'scheduled' && <p className="send-muted">{t('broadcasts.recipients.notYet')}</p>}
        <DataGrid
          label={t('broadcasts.recipients.title')}
          columns={columns}
          rows={rows ?? []}
          rowKey={(row) => row.id}
          total={rows?.length ?? 0}
          filters={
            <FilterSelect
              label={t('broadcasts.col.status')}
              value={status}
              onChange={(e) => setStatus(e.target.value)}
              options={[{ value: '', label: t('broadcasts.recipients.all') }, ...['queued', 'sent', 'skipped', 'failed', 'cancelled'].map((value) => ({ value, label: t(recipientStatusKey(value)) }))]}
            />
          }
        />
      </Card>
    </>
  );
}

/** /campaigns/broadcasts/new: the set-up form for a channel. */
export function NewBroadcast(props: { options: BroadcastOptions; channel: BroadcastChannel }) {
  const { t } = useI18n();
  const activity = props.options.activity;
  const title = props.channel === 'whatsapp' ? t('broadcasts.new.titleWhatsApp') : t('broadcasts.new.titleSms');
  return (
    <>
      <PageHeader
        linkAs={Link}
        title={title}
        breadcrumbs={[
          { label: t('campaigns.title'), href: '/campaigns' },
          ...(activity ? [{ label: activity.campaign.name, href: `/campaigns/${activity.campaign.id}?tab=activities` }] : []),
          { label: t('broadcasts.list.title'), href: '/campaigns/broadcasts' },
          { label: title },
        ]}
      />
      <div className="send-stack">
        <BroadcastSetup options={props.options} channel={props.channel} broadcast={null} readOnly={false} />
      </div>
    </>
  );
}

/** /campaigns/broadcasts/<id>: set-up, audience, cost and schedule while a draft; then progress and report. */
export function BroadcastPage(props: { broadcast: Broadcast; options: BroadcastOptions; timeZone: string; grouping: Grouping }) {
  const { t } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const { broadcast } = props;
  const [cancelling, setCancelling] = useState(false);
  const [busy, setBusy] = useState(false);
  async function cancel() {
    setCancelling(false);
    setBusy(true);
    const result = await api<Broadcast>(`/v1/messaging/broadcasts/${broadcast.id}/cancel`, { method: 'POST' });
    setBusy(false);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    toast.show({ tone: 'success', message: t('broadcasts.toast.cancelled') });
    router.refresh();
  }
  // A draft is edited only by people who may send; everyone else reads its facts.
  const draft = broadcast.status === 'draft' && broadcast.can.edit;
  const pending = broadcast.status === 'scheduled' || broadcast.status === 'awaiting_approval' || broadcast.status === 'draft';
  const facts = [
    { id: 'channel', label: t('broadcasts.col.channel'), value: `${t(channelKey(broadcast.channel))} · ${t(categoryKey(broadcast.category))}` },
    { id: 'template', label: t('broadcasts.field.template'), value: <bdi>{t('broadcasts.field.templateOption', { name: broadcast.template.name, version: broadcast.template.version })}</bdi> },
    broadcast.channel === 'whatsapp'
      ? { id: 'number', label: t('broadcasts.field.number'), value: <bdi dir="ltr">{broadcast.number?.displayPhone ?? '–'}</bdi> }
      : { id: 'sender', label: t('broadcasts.field.sender'), value: <bdi dir="ltr">{`${broadcast.sender ?? '–'}${broadcast.senderType ? ` · ${t(headerTypeKey(broadcast.senderType))}` : ''}`}</bdi> },
    ...(broadcast.channel === 'sms' && broadcast.country === 'IN' ? [{ id: 'dlt', label: t('broadcasts.field.dlt'), value: <bdi dir="ltr">{broadcast.template.dlt.templateId ?? t('broadcasts.dlt.missing')}</bdi> }] : []),
    ...(broadcast.channel === 'sms' && broadcast.country === 'AE' ? [{ id: 'entity', label: t('broadcasts.field.localEntity'), value: broadcast.localEntity ? t('broadcasts.entity.state', { name: broadcast.localEntity.entityName, status: t(`broadcasts.entity.${broadcast.localEntity.status.replace('_', '-')}` as 'broadcasts.entity.verified') }) : t('broadcasts.entity.none') }] : []),
    { id: 'audience', label: t('broadcasts.field.audience'), value: <bdi>{broadcast.audience.name ?? '–'}</bdi> },
    ...(broadcast.requestedAt && broadcast.scheduledAt && broadcast.requestedAt !== broadcast.scheduledAt
      ? [{ id: 'asked', label: t('broadcasts.field.asked'), value: `${formatDateTime(t, broadcast.requestedAt, broadcast.timeZone)} (${broadcast.timeZone})` }]
      : []),
    { id: 'when', label: t('broadcasts.field.when'), value: broadcast.scheduledAt ? `${formatDateTime(t, broadcast.scheduledAt, broadcast.timeZone)} (${broadcast.timeZone})` : '–' },
    ...(broadcast.failure ? [{ id: 'failure', label: t('broadcasts.field.failure'), value: reasonWords(t, broadcast.failure) }] : []),
  ];
  return (
    <>
      <PageHeader
        linkAs={Link}
        title={broadcast.name}
        breadcrumbs={[
          { label: t('campaigns.title'), href: '/campaigns' },
          ...(broadcast.campaign ? [{ label: broadcast.campaign.name, href: `/campaigns/${broadcast.campaign.id}?tab=activities` }] : []),
          { label: t('broadcasts.list.title'), href: '/campaigns/broadcasts' },
          { label: broadcast.name },
        ]}
        subtitle={<StatusChip tone={BROADCAST_TONE[broadcast.status]}>{t(broadcastStatusKey(broadcast.status))}</StatusChip>}
        actions={
          broadcast.can.cancel && (
            <Button variant="outline" icon="close" loading={busy} onClick={() => setCancelling(true)}>
              {broadcast.status !== 'sending' ? t('broadcasts.cancel.schedule') : t('broadcasts.cancel.sending')}
            </Button>
          )
        }
      />
      {!broadcast.template.approved && <SupportBanner tone="warning" icon="error" title={t('broadcasts.notApproved.title')} text={t('broadcasts.notApproved.text')} />}
      {broadcast.channel === 'whatsapp' && broadcast.template.meta?.status !== 'approved' && <SupportBanner tone="warning" icon="error" title={t('broadcasts.notAtMeta.title')} text={t('broadcasts.notAtMeta.text')} />}
      {broadcast.channel === 'sms' && broadcast.country === 'IN' && !broadcast.template.dlt.templateId && <SupportBanner tone="warning" icon="error" title={t('broadcasts.dlt.missingTitle')} text={t('broadcasts.dlt.missingText')} />}
      {broadcast.status === 'awaiting_approval' && <SupportBanner tone="info" icon="clock" title={t('broadcasts.awaiting.title')} text={t('broadcasts.awaiting.text')} />}
      {broadcast.status === 'draft' && <DecisionNote recordType="messaging_broadcast" recordId={broadcast.id} refreshKey={broadcast.status} />}
      {broadcast.waitingForCampaign && <SupportBanner tone="warning" icon="clock" title={t('broadcasts.waitingCampaign.title')} text={t('broadcasts.waitingCampaign.text')} />}
      <WindowBanner broadcast={broadcast} />
      <div className={draft ? 'send-layout' : 'send-stack'}>
        {draft ? (
          <>
            <div className="send-stack">
              <BroadcastSetup options={props.options} channel={broadcast.channel} broadcast={broadcast} readOnly={!broadcast.can.edit} />
              <PreviewCard broadcast={broadcast} />
            </div>
            <div className="send-stack">
              <AudienceCard broadcast={broadcast} grouping={props.grouping} />
              <CostCard broadcast={broadcast} timeZone={props.timeZone} />
              {broadcast.can.schedule && <ScheduleCard broadcast={broadcast} timeZone={props.timeZone} />}
            </div>
          </>
        ) : (
          <>
            <div className="send-layout">
              <Card title={t('broadcasts.facts.title')} titleAs="h2">
                <FactList facts={facts} />
              </Card>
              <CostCard broadcast={broadcast} timeZone={props.timeZone} />
            </div>
            {pending && <AudienceCard broadcast={broadcast} grouping={props.grouping} />}
            {pending && <PreviewCard broadcast={broadcast} />}
            {broadcast.status !== 'draft' && <ProgressView broadcast={broadcast} grouping={props.grouping} timeZone={props.timeZone} />}
          </>
        )}
      </div>
      <ConfirmDialog
        open={cancelling}
        onCancel={() => setCancelling(false)}
        onConfirm={() => void cancel()}
        title={broadcast.status !== 'sending' ? t('broadcasts.cancel.schedule') : t('broadcasts.cancel.sending')}
        description={broadcast.status !== 'sending' ? t('broadcasts.cancel.scheduleText') : t('broadcasts.cancel.sendingText')}
        confirmLabel={t('broadcasts.cancel.confirm')}
      />
    </>
  );
}
