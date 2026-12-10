'use client';

import {
  Button,
  buttonClass,
  Card,
  CheckboxField,
  ColumnChart,
  ConfirmDialog,
  DataGrid,
  EmptyState,
  FactList,
  KpiCard,
  KpiStrip,
  PageHeader,
  SelectField,
  StatusChip,
  SupportBanner,
  TabPanel,
  Tabs,
  TextAreaField,
  TextField,
  useToast,
} from '@whinora/whin-ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { type ApiProblem, api, fieldErrors, problemSummary } from '@/lib/api-client';
import {
  type Attendance,
  bodyOf,
  EVENT_CONSENTS,
  EVENT_LANGUAGES,
  EVENT_TYPES,
  type EventConsent,
  type EventDetail,
  type EventInput,
  type EventLanguage,
  type EventOptions,
  type EventType,
  inputOf,
  type Registration,
  STATE_TONE,
  keyOf,
} from '@/lib/events';
import { FollowUpPanel, OrdersPanel, TicketsPanel } from './event-tickets';
import { seatsText } from './events-list';

/** How often the live numbers are asked again (M14-03: polling, no socket). */
export const ATTENDANCE_POLL_MS = 10_000;

const REGISTRATION_TONE: Record<Registration['status'], 'success' | 'warning' | 'neutral' | 'info'> = { confirmed: 'success', waitlisted: 'warning', awaiting_email: 'info', pending_payment: 'info', cancelled: 'neutral' };

/** One event (M14-01, M14-03): live attendance, the event's details, its registrations and check-in staff. */
export function EventDetailView(props: { initial: EventDetail; options: EventOptions | null; timeZone: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const [event, setEvent] = useState(props.initial);
  const [tab, setTab] = useState('live');
  const [confirm, setConfirm] = useState<'publish' | 'cancel' | null>(null);
  const [busy, setBusy] = useState(false);

  async function act(path: 'publish' | 'cancel') {
    setBusy(true);
    const result = await api<EventDetail>(`/v1/events/${event.id}/${path}`, { method: 'POST' });
    setBusy(false);
    setConfirm(null);
    if (!result.ok) {
      toast.show({ tone: 'error', message: problemSummary(result.problem) });
      if (result.problem.fields.length) setTab('details');
      return;
    }
    setEvent(result.data);
    toast.show({ tone: 'success', message: t(path === 'publish' ? 'events.detail.published' : 'events.detail.cancelled') });
    router.refresh();
  }

  const tabs = [
    { id: 'live', label: t('events.tab.live') },
    { id: 'details', label: t('events.tab.details') },
    ...(event.can.seeRegistrants ? [{ id: 'registrations', label: t('events.tab.registrations'), count: event.counts.confirmed + event.counts.waitlisted }] : []),
    { id: 'tickets', label: t('events.tab.tickets') },
    ...(event.can.seeOrders ? [{ id: 'orders', label: t('events.tab.orders') }] : []),
    { id: 'followup', label: t('events.tab.followUp') },
    { id: 'staff', label: t('events.tab.staff'), count: event.staff.length },
  ];

  return (
    <div className="events-page">
      <PageHeader
        title={event.name}
        breadcrumbs={[{ label: t('events.title'), href: '/events' }]}
        linkAs={Link}
        subtitle={
          <span className="events-subtitle">
            <StatusChip tone={STATE_TONE[event.state]}>{t(`events.state.${keyOf(event.state)}` as MessageKey)}</StatusChip>
            <span>{t(`events.type.${keyOf(event.type)}` as MessageKey)}</span>
            <span>{event.brand.name}</span>
            <span>{formatDateTime(t, event.startsAt, event.timeZone)}</span>
            {event.sample && <StatusChip tone="info">{t('events.sample')}</StatusChip>}
          </span>
        }
        actions={
          <>
            {event.can.checkIn && (
              <a className={buttonClass()} href={`/checkin/${event.id}`}>
                {t('events.detail.openCheckIn')}
              </a>
            )}
            {event.publicUrl && (
              <a className={buttonClass()} href={event.publicUrl} target="_blank" rel="noopener">
                {t('events.detail.openPage')}
              </a>
            )}
            {event.can.publish && (
              <Button variant="primary" onClick={() => setConfirm('publish')}>
                {t('events.detail.publish')}
              </Button>
            )}
            {event.can.cancel && <Button onClick={() => setConfirm('cancel')}>{t('events.detail.cancelEvent')}</Button>}
          </>
        }
      />
      <Tabs id="event" label={t('events.tab.label')} items={tabs} selected={tab} onSelect={setTab} />
      <TabPanel tabsId="event" id="live" selected={tab === 'live'}>
        {tab === 'live' && <LivePanel event={event} />}
      </TabPanel>
      <TabPanel tabsId="event" id="details" selected={tab === 'details'}>
        <EventForm event={event} options={props.options} onSaved={setEvent} />
      </TabPanel>
      {event.can.seeRegistrants && (
        <TabPanel tabsId="event" id="registrations" selected={tab === 'registrations'}>
          {tab === 'registrations' && <RegistrationsPanel event={event} timeZone={props.timeZone} />}
        </TabPanel>
      )}
      <TabPanel tabsId="event" id="tickets" selected={tab === 'tickets'}>
        {tab === 'tickets' && <TicketsPanel event={event} />}
      </TabPanel>
      {event.can.seeOrders && (
        <TabPanel tabsId="event" id="orders" selected={tab === 'orders'}>
          {tab === 'orders' && <OrdersPanel event={event} />}
        </TabPanel>
      )}
      <TabPanel tabsId="event" id="followup" selected={tab === 'followup'}>
        {tab === 'followup' && <FollowUpPanel event={event} onSaved={setEvent} />}
      </TabPanel>
      <TabPanel tabsId="event" id="staff" selected={tab === 'staff'}>
        <StaffPanel event={event} onSaved={setEvent} />
      </TabPanel>
      <ConfirmDialog
        open={confirm === 'publish'}
        onCancel={() => setConfirm(null)}
        onConfirm={() => void act('publish')}
        title={t('events.detail.publishTitle')}
        description={t('events.detail.publishText')}
        confirmLabel={t('events.detail.publish')}
        busy={busy}
      />
      <ConfirmDialog
        open={confirm === 'cancel'}
        onCancel={() => setConfirm(null)}
        onConfirm={() => void act('cancel')}
        title={t('events.detail.cancelTitle')}
        description={t('events.detail.cancelText', { count: event.counts.confirmed + event.counts.waitlisted })}
        confirmLabel={t('events.detail.cancelEvent')}
        typeToConfirm={event.counts.confirmed + event.counts.waitlisted > 0 ? event.name : undefined}
        busy={busy}
      />
    </div>
  );
}

/** Live attendance (M14-03): asked again every few seconds while the tab is open and the page visible. */
function LivePanel(props: { event: EventDetail }) {
  const { t } = useI18n();
  const event = props.event;
  const [live, setLive] = useState<Attendance | null>(null);
  const [stale, setStale] = useState(false);

  const load = useCallback(async () => {
    if (document.visibilityState === 'hidden') return;
    const result = await api<Attendance>(`/v1/events/${event.id}/attendance`);
    if (result.ok) {
      setLive(result.data);
      setStale(false);
    } else setStale(true);
  }, [event.id]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), ATTENDANCE_POLL_MS);
    return () => window.clearInterval(timer);
  }, [load]);

  const counts = live?.counts ?? event.counts;
  const expected = event.type === 'online' ? counts.confirmed : counts.inPerson;
  const arrived = event.type === 'online' ? counts.checkedIn : counts.inPersonCheckedIn;
  return (
    <div className="events-stack">
      {stale && <SupportBanner title={t('events.live.staleTitle')} text={t('events.live.staleText')} />}
      <KpiStrip label={t('events.live.label')}>
        <KpiCard
          label={t('events.live.seats')}
          value={seatsText(t, { counts })}
          icon="customers"
          progress={counts.capacity ? { value: counts.seatsUsed, max: counts.capacity, valueText: seatsText(t, { counts }), tone: counts.seatsUsed >= counts.capacity ? 'warning' : 'brand' } : undefined}
        />
        <KpiCard
          label={t('events.live.checkedIn')}
          value={t('events.seatsOf', { used: arrived, capacity: expected })}
          icon="check"
          progress={expected > 0 ? { value: arrived, max: expected, valueText: t('events.seatsOf', { used: arrived, capacity: expected }) } : undefined}
        />
        <KpiCard label={t('events.live.waitlisted')} value={counts.waitlisted} icon="clock" />
        <KpiCard label={t('events.live.walkIns')} value={counts.walkIns} unit={counts.overbooked > 0 ? t('events.live.overbooked', { count: counts.overbooked }) : undefined} icon="person" />
      </KpiStrip>
      <div className="events-grid">
        <Card title={t('events.live.recent')}>
          {live && live.recent.length > 0 ? (
            <ul className="events-recent">
              {live.recent.map((entry, index) => (
                <li key={`${entry.at}-${index}`}>
                  <span>{entry.name ?? t('events.live.guest')}</span>
                  {entry.walkIn && <StatusChip tone="info">{t('events.live.walkIn')}</StatusChip>}
                  <span className="muted ltr">{formatDateTime(t, entry.at, event.timeZone)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">{t('events.live.noneYet')}</p>
          )}
          {live && <p className="muted events-updated">{t('events.live.updated', { time: formatDateTime(t, live.at, event.timeZone) })}</p>}
        </Card>
        <Card title={t('events.live.arrivals')}>
          {live && live.arrivals.length > 0 ? (
            <ColumnChart
              label={t('events.live.arrivals')}
              columns={live.arrivals.map((bin) => ({ id: bin.at, label: formatDateTime(t, bin.at, event.timeZone).split(', ').pop() ?? '', value: bin.count, valueText: String(bin.count) }))}
            />
          ) : (
            <p className="muted">{t('events.live.noneYet')}</p>
          )}
        </Card>
        <Card title={t('events.live.facts')}>
          <FactList
            facts={[
              { id: 'when', label: t('events.form.starts'), value: formatDateTime(t, event.startsAt, event.timeZone) },
              { id: 'zone', label: t('events.form.timeZone'), value: event.timeZone, ltr: true },
              { id: 'venue', label: t('events.form.venueName'), value: event.venueName ?? '' },
              { id: 'link', label: t('events.form.joinUrl'), value: event.joinUrl === 'hidden' ? t('events.form.joinHidden') : (event.joinUrl ?? ''), ltr: event.joinUrl !== 'hidden' },
              { id: 'page', label: t('events.detail.page'), value: event.publicUrl ?? t('events.detail.notPublished'), ltr: Boolean(event.publicUrl) },
              { id: 'campaign', label: t('events.list.campaign'), value: event.campaign?.name ?? '' },
              { id: 'awaiting', label: t('events.live.awaitingEmail'), value: String(counts.awaitingEmail) },
              { id: 'paying', label: t('events.live.awaitingPayment'), value: String(counts.awaitingPayment ?? 0) },
              ...(event.followUpsDoneAt ? [{ id: 'noShows', label: t('events.live.noShows'), value: String(counts.noShows ?? 0) }] : []),
            ]}
          />
        </Card>
      </div>
    </div>
  );
}

/** The event's details (draft or published; a published event's type is fixed). */
function EventForm(props: { event: EventDetail; options: EventOptions | null; onSaved: (event: EventDetail) => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const event = props.event;
  const [input, setInput] = useState<EventInput>(() => inputOf(event));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const errors = fieldErrors(problem);
  const editable = event.can.edit && props.options !== null;
  const set = <K extends keyof EventInput>(key: K, value: EventInput[K]) => setInput((current) => ({ ...current, [key]: value }));
  const campaigns = (props.options?.campaigns ?? []).filter((campaign) => campaign.brandId === null || campaign.brandId === input.brandId);

  async function save() {
    setBusy(true);
    setProblem(null);
    const result = await api<EventDetail>(`/v1/events/${event.id}`, { method: 'PUT', body: bodyOf(input) });
    setBusy(false);
    if (!result.ok) {
      setProblem(result.problem);
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    props.onSaved(result.data);
    setInput(inputOf(result.data));
    toast.show({ tone: 'success', message: t('events.form.saved') });
  }

  const toggle = <T extends string>(list: T[], value: T, on: boolean) => (on ? [...new Set([...list, value])] : list.filter((item) => item !== value));

  return (
    <div className="events-stack">
      {event.status === 'published' && editable && <SupportBanner title={t('events.form.publishedTitle')} text={t('events.form.publishedText')} />}
      <Card title={t('events.form.basics')}>
        <div className="events-grid-form">
          <TextField label={t('events.list.name')} required disabled={!editable} value={input.name} error={errors.name} maxLength={120} onChange={(e) => set('name', e.target.value)} />
          <SelectField
            label={t('events.list.type')}
            disabled={!editable || event.status === 'published'}
            value={input.type}
            error={errors.type}
            options={EVENT_TYPES.map((value) => ({ value, label: t(`events.type.${keyOf(value)}` as MessageKey) }))}
            onChange={(e) => set('type', e.target.value as EventType)}
          />
          <SelectField
            label={t('events.list.campaign')}
            disabled={!editable}
            value={input.campaignId ?? ''}
            error={errors.campaignId}
            options={[{ value: '', label: t('events.form.noCampaign') }, ...campaigns.map((campaign) => ({ value: campaign.id, label: campaign.name }))]}
            onChange={(e) => set('campaignId', e.target.value || null)}
          />
          <TextField label={t('events.form.starts')} type="datetime-local" dir="ltr" required disabled={!editable} value={input.startsLocal} error={errors.startsLocal} onChange={(e) => set('startsLocal', e.target.value)} />
          <TextField label={t('events.form.ends')} type="datetime-local" dir="ltr" required disabled={!editable} value={input.endsLocal} error={errors.endsLocal} onChange={(e) => set('endsLocal', e.target.value)} />
          <TextField label={t('events.form.timeZone')} help={t('events.form.timeZoneHelp', { zone: event.companyTimeZone })} dir="ltr" disabled={!editable} value={input.timeZone} error={errors.timeZone} onChange={(e) => set('timeZone', e.target.value)} />
        </div>
      </Card>
      <Card title={t('events.form.where')}>
        <div className="events-grid-form">
          {input.type !== 'online' && (
            <>
              <TextField label={t('events.form.venueName')} disabled={!editable} value={input.venueName} error={errors.venueName} onChange={(e) => set('venueName', e.target.value)} />
              <TextField label={t('events.form.venueAddress')} disabled={!editable} value={input.venueAddress} error={errors.venueAddress} onChange={(e) => set('venueAddress', e.target.value)} />
            </>
          )}
          {input.type !== 'in_person' && (
            <TextField
              label={t('events.form.joinUrl')}
              help={t('events.form.joinUrlHelp')}
              type="url"
              dir="ltr"
              disabled={!editable}
              value={editable ? input.joinUrl : event.joinUrl === 'hidden' ? t('events.form.joinHidden') : input.joinUrl}
              error={errors.joinUrl}
              onChange={(e) => set('joinUrl', e.target.value)}
            />
          )}
        </div>
      </Card>
      <Card title={t('events.form.places')}>
        <div className="events-grid-form">
          <TextField label={t('events.form.capacity')} help={t(input.type === 'hybrid' ? 'events.form.capacityHybrid' : 'events.form.capacityHelp')} type="number" inputMode="numeric" dir="ltr" min={1} disabled={!editable} value={input.capacity} error={errors.capacity} onChange={(e) => set('capacity', e.target.value)} />
          <CheckboxField label={t('events.form.waitlist')} disabled={!editable} checked={input.waitlist} onChange={(e) => set('waitlist', e.target.checked)} />
          <TextField label={t('events.form.opens')} type="datetime-local" dir="ltr" disabled={!editable} value={input.registrationOpensLocal} error={errors.registrationOpensLocal} onChange={(e) => set('registrationOpensLocal', e.target.value)} />
          <TextField label={t('events.form.closes')} help={t('events.form.closesHelp')} type="datetime-local" dir="ltr" disabled={!editable} value={input.registrationClosesLocal} error={errors.registrationClosesLocal} onChange={(e) => set('registrationClosesLocal', e.target.value)} />
        </div>
      </Card>
      <Card title={t('events.form.page')}>
        <div className="events-stack">
          <fieldset className="events-inline">
            <legend>{t('events.form.languages')}</legend>
            {EVENT_LANGUAGES.map((language) => (
              <CheckboxField key={language} label={t(`events.language.${keyOf(language)}` as MessageKey)} disabled={!editable} checked={input.languages.includes(language)} onChange={(e) => set('languages', toggle(input.languages, language, e.target.checked))} />
            ))}
          </fieldset>
          {errors.languages && <p className="field-error">{errors.languages}</p>}
          <SelectField
            label={t('events.form.defaultLanguage')}
            disabled={!editable}
            value={input.defaultLanguage}
            options={input.languages.map((language) => ({ value: language, label: t(`events.language.${keyOf(language)}` as MessageKey) }))}
            onChange={(e) => set('defaultLanguage', e.target.value as EventLanguage)}
          />
          {input.languages.map((language) => (
            <div key={language} className="events-language" lang={language} dir={language === 'ar' ? 'rtl' : 'ltr'}>
              <TextField
                label={t('events.form.titleIn', { language: t(`events.language.${keyOf(language)}` as MessageKey) })}
                required={language === input.defaultLanguage}
                disabled={!editable}
                value={input.title[language] ?? ''}
                error={errors[`title.${language}`]}
                onChange={(e) => set('title', { ...input.title, [language]: e.target.value })}
              />
              <TextAreaField
                label={t('events.form.descriptionIn', { language: t(`events.language.${keyOf(language)}` as MessageKey) })}
                disabled={!editable}
                value={input.description[language] ?? ''}
                error={errors[`description.${language}`]}
                maxLength={4000}
                onChange={(e) => set('description', { ...input.description, [language]: e.target.value })}
              />
            </div>
          ))}
          <fieldset className="events-inline">
            <legend>{t('events.form.consents')}</legend>
            {EVENT_CONSENTS.map((purpose) => (
              <CheckboxField key={purpose} label={t(`events.consent.${keyOf(purpose)}` as MessageKey)} disabled={!editable} checked={input.consents.includes(purpose)} onChange={(e) => set('consents', toggle<EventConsent>(input.consents, purpose, e.target.checked))} />
            ))}
          </fieldset>
          {errors.consents && <p className="field-error">{errors.consents}</p>}
          <div className="events-inline">
            <CheckboxField label={t('events.form.askPhone')} disabled={!editable} checked={input.askPhone} onChange={(e) => set('askPhone', e.target.checked)} />
            <CheckboxField label={t('events.form.askCompany')} disabled={!editable} checked={input.askCompany} onChange={(e) => set('askCompany', e.target.checked)} />
          </div>
        </div>
      </Card>
      {problem && problem.fields.length === 0 && <SupportBanner title={t('events.form.problem')} text={problem.message} />}
      {editable && (
        <div className="events-actions">
          <Button variant="primary" loading={busy} onClick={() => void save()}>
            {t('events.form.save')}
          </Button>
        </div>
      )}
    </div>
  );
}

/** Who registered (contacts:view): status, mode, check-in and the last email; the team may cancel a place. */
function RegistrationsPanel(props: { event: EventDetail; timeZone: string }) {
  const { t } = useI18n();
  const toast = useToast();
  const [rows, setRows] = useState<Registration[] | null>(null);
  const [canCancel, setCanCancel] = useState(false);
  const [canMark, setCanMark] = useState(false);
  const [cancelling, setCancelling] = useState<Registration | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const result = await api<{ items: Registration[]; canCancel: boolean; canMarkAttendance?: boolean }>(`/v1/events/${props.event.id}/registrations`);
    if (result.ok) {
      setRows(result.data.items);
      setCanCancel(result.data.canCancel);
      setCanMark(result.data.canMarkAttendance === true);
    } else toast.show({ tone: 'error', message: result.problem.message });
  }, [props.event.id, toast]);

  useEffect(() => {
    void load();
  }, [load]);

  async function cancel() {
    if (!cancelling) return;
    setBusy(true);
    const result = await api(`/v1/events/${props.event.id}/registrations/${cancelling.id}/cancel`, { method: 'POST' });
    setBusy(false);
    setCancelling(null);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    toast.show({ tone: 'success', message: t('events.registrations.cancelled') });
    await load();
  }

  /** M14-04: the team marks an online (or forgotten) guest as having come, or takes the mark back. */
  async function mark(row: Registration, attended: boolean) {
    const result = await api(`/v1/events/${props.event.id}/registrations/${row.id}/attendance`, { method: 'PUT', body: { attended } });
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    toast.show({ tone: 'success', message: t(attended ? 'events.registrations.markedAttended' : 'events.registrations.unmarked') });
    await load();
  }

  if (!rows) return <p className="muted">{t('events.loading')}</p>;
  if (rows.length === 0) return <EmptyState title={t('events.registrations.emptyTitle')} text={t('events.registrations.emptyText')} />;
  return (
    <>
      <DataGrid
        label={t('events.tab.registrations')}
        rows={rows}
        rowKey={(row) => row.id}
        columns={[
          {
            id: 'name',
            header: t('events.registrations.name'),
            value: (row) => row.name,
            render: (row) => (row.contactId ? <Link href={`/audience/${row.contactId}`}>{row.name || t('events.live.guest')}</Link> : row.name || t('events.live.guest')),
            mobile: 'title',
            sortable: true,
          },
          { id: 'email', header: t('events.registrations.email'), value: (row) => row.email ?? '', render: (row) => <span className="ltr">{row.email ?? '—'}</span>, mobile: 'subtitle' },
          {
            id: 'status',
            header: t('events.registrations.status'),
            value: (row) => t(`events.registration.${keyOf(row.status)}` as MessageKey),
            render: (row) => (
              <span className="events-chips">
                <StatusChip tone={REGISTRATION_TONE[row.status]}>{t(`events.registration.${keyOf(row.status)}` as MessageKey)}</StatusChip>
                {row.promotedAt && <StatusChip tone="info">{t('events.registrations.promoted')}</StatusChip>}
                {row.source === 'walk_in' && <StatusChip tone="info">{t('events.live.walkIn')}</StatusChip>}
                {row.overbooked && <StatusChip tone="warning">{t('events.registrations.overbooked')}</StatusChip>}
                {row.noShowAt && !row.checkedInAt && <StatusChip tone="neutral">{t('events.registrations.noShow')}</StatusChip>}
                {row.orderStatus === 'refunded' && <StatusChip tone="neutral">{t('events.order.refunded')}</StatusChip>}
              </span>
            ),
            mobile: true,
          },
          { id: 'ticket', header: t('events.orders.ticket'), value: (row) => row.ticket ?? '', render: (row) => row.ticket ?? '—', desktopOnly: true },
          { id: 'mode', header: t('events.registrations.mode'), value: (row) => t(`events.mode.${keyOf(row.mode)}` as MessageKey), desktopOnly: true },
          { id: 'checkedIn', header: t('events.list.checkedIn'), value: (row) => (row.checkedInAt ? formatDateTime(t, row.checkedInAt, props.event.timeZone) : ''), mobile: true },
          {
            id: 'email-status',
            header: t('events.registrations.lastEmail'),
            value: (row) => (row.lastEmail ? t(`events.mail.${keyOf(row.lastEmail.status)}` as MessageKey) : ''),
            render: (row) =>
              row.lastEmail ? (
                <span title={row.lastEmail.reasons.map((reason) => reason.message ?? reason.code).join(' · ')}>
                  {t(`events.mail.${keyOf(row.lastEmail.status)}` as MessageKey)} · {t(`events.mailKind.${keyOf(row.lastEmail.kind)}` as MessageKey)}
                </span>
              ) : (
                '—'
              ),
            desktopOnly: true,
          },
          {
            id: 'actions',
            header: t('events.registrations.actions'),
            value: () => '',
            render: (row) => (
              <span className="events-chips">
                {canMark && row.status === 'confirmed' && !row.checkedInAt && (
                  <Button size="sm" onClick={() => void mark(row, true)}>
                    {t('events.registrations.markAttended')}
                  </Button>
                )}
                {canMark && row.attendanceMarked && (
                  <Button size="sm" onClick={() => void mark(row, false)}>
                    {t('events.registrations.unmark')}
                  </Button>
                )}
                {canCancel && row.status !== 'cancelled' && !row.checkedInAt && row.orderStatus !== 'paid' && row.orderStatus !== 'partly_refunded' && (
                  <Button size="sm" onClick={() => setCancelling(row)}>
                    {t('events.registrations.cancel')}
                  </Button>
                )}
              </span>
            ),
            align: 'end',
          },
        ]}
      />
      <ConfirmDialog
        open={cancelling !== null}
        onCancel={() => setCancelling(null)}
        onConfirm={() => void cancel()}
        title={t('events.registrations.cancelTitle')}
        description={t('events.registrations.cancelText', { name: cancelling?.name ?? '' })}
        confirmLabel={t('events.registrations.cancel')}
        busy={busy}
      />
    </>
  );
}

/** Check-in staff (events:manage chooses; others see who it is). */
function StaffPanel(props: { event: EventDetail; onSaved: (event: EventDetail) => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const event = props.event;
  const [chosen, setChosen] = useState<string[]>(event.staff.map((person) => person.id));
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    const result = await api<EventDetail>(`/v1/events/${event.id}/staff`, { method: 'PUT', body: { userIds: chosen } });
    setBusy(false);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    props.onSaved(result.data);
    toast.show({ tone: 'success', message: t('events.staff.saved') });
  }

  return (
    <Card title={t('events.tab.staff')}>
      <div className="events-stack">
        <p className="muted">{t('events.staff.help')}</p>
        {event.can.manageStaff ? (
          <>
            <fieldset className="events-staff">
              <legend>{t('events.staff.choose')}</legend>
              {event.staffOptions.map((person) => (
                <CheckboxField
                  key={person.id}
                  label={`${person.name} · ${t(`events.role.${keyOf(person.role)}` as MessageKey)}`}
                  checked={chosen.includes(person.id)}
                  onChange={(e) => setChosen((current) => (e.target.checked ? [...current, person.id] : current.filter((id) => id !== person.id)))}
                />
              ))}
            </fieldset>
            <div className="events-actions">
              <Button variant="primary" loading={busy} onClick={() => void save()}>
                {t('events.staff.save')}
              </Button>
            </div>
          </>
        ) : event.staff.length > 0 ? (
          <ul className="events-recent">
            {event.staff.map((person) => (
              <li key={person.id}>{person.name}</li>
            ))}
          </ul>
        ) : (
          <p className="muted">{t('events.staff.none')}</p>
        )}
      </div>
    </Card>
  );
}
