'use client';

import { Button, Card, DateField, FactList, FilterSelect, Modal, PageHeader, SegmentedControl, StatusChip, useToast } from '@whinora/whin-ui';
import { type CalendarDay, type CalendarEntry, CalendarGrid } from '@whinora/whin-ui/mkt';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDate, monthName } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';
import { addDays, type CalendarActivity, type CalendarCampaign, type CalendarData, type CalendarPost, type CalendarQuery, type CalendarView, calendarHref, daysBetween, overlaps, type Holiday, rangeOf, shiftLocal, stepDate, weekdayOf } from '@/lib/calendar';
import { ACTIVITY_HUE, ACTIVITY_TONE, ACTIVITY_TYPES, activityStatusKey, activityTypeKey, CAMPAIGN_TONE, campaignStatusKey } from '@/lib/campaigns';
import { codePart, POST_TONES, type PostStatus } from '@/lib/social';
import { localTimeText } from './campaign-activities';

type Selected = { kind: 'activity'; activity: CalendarActivity } | { kind: 'post'; post: CalendarPost } | { kind: 'campaign'; campaign: CalendarCampaign } | { kind: 'holiday'; holiday: Holiday };
type PendingMove = { campaign: CalendarCampaign; days: number; reapproval: boolean; startsOn: string; endsOn: string };

/** M04-03: the marketing calendar — month, week and list views, filters in the URL, holidays, clashes, empty weeks, moving and ICS. */
export function MarketingCalendar(props: { data: CalendarData; query: CalendarQuery & { view: CalendarView; date: string }; campaigns: { id: string; name: string }[]; brands: { id: string; name: string }[] }) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const { data, query } = props;
  const range = rangeOf(query.view, query.date);
  const [selected, setSelected] = useState<Selected | null>(null);
  const [pending, setPending] = useState<PendingMove | null>(null);
  const [busy, setBusy] = useState(false);
  const [moveTo, setMoveTo] = useState('');
  const go = (change: Partial<CalendarQuery>) => router.push(calendarHref({ ...query, ...change }));
  const day = (date: string) => formatDate(t, date, 'UTC');
  const holidayName = (holiday: Holiday) => holiday.name[locale] ?? holiday.name.en ?? holiday.id;
  const holidayText = (holiday: Holiday) => (holiday.approximate ? t('calendar.approximate', { name: holidayName(holiday) }) : holidayName(holiday));
  const typeName = (type: string) => t(activityTypeKey(type));
  const clashOf = new Map<string, string[]>();
  for (const clash of data.clashes) clashOf.set(clash.date, [...(clashOf.get(clash.date) ?? []), t('calendar.clash', { n: String(clash.count), channel: typeName(clash.type) })]);
  const clashed = new Set(data.clashes.flatMap((clash) => clash.activityIds));
  const quiet = new Set(data.emptyWeeks.flatMap((monday) => Array.from({ length: 7 }, (_, i) => addDays(monday, i))));

  const title = query.view === 'week' ? t('campaigns.dateRange', { from: day(range.from), to: day(range.to) }) : `${monthName(t, Number(range.monthStart.slice(5, 7)))} ${range.monthStart.slice(0, 4)}`;
  const weekdays = Array.from({ length: 7 }, (_, i) => t(`calendar.weekday.${i + 1}` as 'calendar.weekday.1'));

  const postStatus = (status: string) => t(`social.status.${codePart(status)}` as MessageKey);
  const networkName = (network: string) => t(`social.network.${network}` as MessageKey);
  const postItems: CalendarEntry[] = (data.posts ?? []).map((post) => ({
    id: `post:${post.id}`,
    label: post.name,
    prefix: post.at.slice(11, 16),
    startsOn: post.on,
    endsOn: post.on,
    hue: ACTIVITY_HUE.social,
    draggable: false,
    description: [t('calendar.socialPost'), post.networks.map(networkName).join(', '), post.campaign?.name ?? '', postStatus(post.status)].filter(Boolean).join(' · '),
  }));
  const activityItems: CalendarEntry[] = data.activities.map((activity) => ({
    id: activity.id,
    label: activity.name,
    prefix: activity.startsAt.slice(11, 16),
    startsOn: activity.startsOn,
    endsOn: activity.endsOn,
    hue: ACTIVITY_HUE[activity.type],
    draggable: activity.can.move,
    flagged: clashed.has(activity.id),
    description: [typeName(activity.type), activity.campaignName, t(activityStatusKey(activity.status)), clashed.has(activity.id) ? t('calendar.inClash') : ''].filter(Boolean).join(' · '),
  }));
  // M14-01: events at their start (in the company's zone); opening one goes to the event.
  const eventItems: CalendarEntry[] = (data.events ?? []).map((event) => ({
    id: `event:${event.id}`,
    label: event.name,
    prefix: event.at.slice(11, 16),
    startsOn: event.on,
    endsOn: event.endsAt.slice(0, 10) < event.on ? event.on : event.endsAt.slice(0, 10),
    hue: ACTIVITY_HUE.event,
    draggable: false,
    description: [t('calendar.eventItem'), t(`events.type.${codePart(event.type)}` as MessageKey), event.brandName, event.campaign?.name ?? '', t(`events.state.${codePart(event.status)}` as MessageKey)].filter(Boolean).join(' · '),
  }));
  const items = [...activityItems, ...postItems, ...eventItems];
  const seasons = data.holidays.filter((holiday) => holiday.endsOn > holiday.startsOn);
  const spans: CalendarEntry[] = [
    ...data.campaigns.map((campaign) => ({
      id: `campaign:${campaign.id}`,
      label: campaign.name,
      startsOn: campaign.startsOn,
      endsOn: campaign.endsOn,
      draggable: campaign.can.move,
      description: [t('calendar.campaign'), t(campaignStatusKey(campaign.status)), campaign.brandName ?? ''].filter(Boolean).join(' · '),
    })),
    ...seasons.map((holiday) => ({ id: `holiday:${holiday.id}`, label: holidayText(holiday), startsOn: holiday.startsOn, endsOn: holiday.endsOn, hue: 'slate' as const, description: t(`calendar.kind.${holiday.kind}` as 'calendar.kind.season') })),
  ];
  const dayInfo = (date: string): CalendarDay => ({
    marks: data.holidays.filter((holiday) => holiday.endsOn === holiday.startsOn && holiday.startsOn === date).map((holiday) => ({ id: holiday.id, text: holidayText(holiday), title: t(`calendar.kind.${holiday.kind}` as 'calendar.kind.season') })),
    alert: clashOf.get(date)?.join(' · '),
    quiet: quiet.has(date),
  });

  function open(entry: CalendarEntry, kind: 'span' | 'item') {
    setMoveTo('');
    if (kind === 'item') {
      if (entry.id.startsWith('event:')) {
        router.push(`/events/${entry.id.slice('event:'.length)}`);
        return;
      }
      if (entry.id.startsWith('post:')) {
        const post = data.posts?.find((one) => entry.id === `post:${one.id}`);
        if (post) setSelected({ kind: 'post', post });
        return;
      }
      const activity = data.activities.find((one) => one.id === entry.id);
      if (activity) setSelected({ kind: 'activity', activity });
      return;
    }
    const [what, id] = entry.id.split(/:(.+)/);
    if (what === 'campaign') {
      const campaign = data.campaigns.find((one) => one.id === id);
      if (campaign) setSelected({ kind: 'campaign', campaign });
    } else {
      const holiday = data.holidays.find((one) => one.id === id);
      if (holiday) setSelected({ kind: 'holiday', holiday });
    }
  }

  async function moveActivity(activity: CalendarActivity, toDate: string) {
    const days = daysBetween(activity.startsOn, toDate);
    if (!days) return;
    if (!activity.can.move) {
      toast.show({ tone: 'error', message: t('calendar.cannotMove') });
      return;
    }
    setBusy(true);
    const result = await api(`/v1/campaigns/${activity.campaignId}/activities/${activity.id}`, { method: 'PATCH', body: { startsAt: shiftLocal(activity.startsAt, days), endsAt: shiftLocal(activity.endsAt, days) } });
    setBusy(false);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message || t('calendar.loadFailed') });
      return;
    }
    setSelected(null);
    toast.show({ tone: 'success', message: t('calendar.moved', { name: activity.name, date: day(toDate) }) });
    router.refresh();
  }

  /** A campaign move: first a dry run, then a confirm that says whether it goes back for approval. */
  async function askCampaignMove(campaign: CalendarCampaign, toDate: string) {
    const days = daysBetween(campaign.startsOn, toDate);
    if (!days) return;
    if (!campaign.can.move) {
      toast.show({ tone: 'error', message: t(campaign.status === 'awaiting_approval' ? 'calendar.cannotMoveWaiting' : 'calendar.cannotMove') });
      return;
    }
    setBusy(true);
    const result = await api<{ startsOn: string; endsOn: string; reapproval: boolean }>(`/v1/campaigns/${campaign.id}/reschedule`, { method: 'POST', body: { shiftDays: days, dryRun: true } });
    setBusy(false);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message || t('calendar.loadFailed') });
      return;
    }
    setSelected(null);
    setPending({ campaign, days, ...result.data });
  }

  async function confirmCampaignMove() {
    if (!pending) return;
    setBusy(true);
    const result = await api<{ status: string }>(`/v1/campaigns/${pending.campaign.id}/reschedule`, { method: 'POST', body: { shiftDays: pending.days } });
    setBusy(false);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message || t('calendar.loadFailed') });
      return;
    }
    toast.show({ tone: 'success', message: result.data.status === 'awaiting_approval' ? t('calendar.sentForApproval', { name: pending.campaign.name }) : t('calendar.moved', { name: pending.campaign.name, date: day(pending.startsOn) }) });
    setPending(null);
    router.refresh();
  }

  function onMove(entry: CalendarEntry, kind: 'span' | 'item', toDate: string) {
    if (kind === 'item') {
      if (entry.id.startsWith('post:')) return;
      const activity = data.activities.find((one) => one.id === entry.id);
      if (activity) void moveActivity(activity, toDate);
      return;
    }
    const [what, id] = entry.id.split(/:(.+)/);
    const campaign = what === 'campaign' ? data.campaigns.find((one) => one.id === id) : undefined;
    if (campaign) void askCampaignMove(campaign, toDate);
  }

  async function downloadIcs() {
    const params = new URLSearchParams({ from: data.from, to: data.to });
    for (const key of ['channel', 'brand', 'campaign'] as const) if (query[key]) params.set(key, query[key]!);
    try {
      const response = await fetch(`/api/v1/calendar/export?${params.toString()}`, { cache: 'no-store' });
      if (!response.ok) throw new Error(String(response.status));
      const file = /filename="([^"]+)"/.exec(response.headers.get('content-disposition') ?? '')?.[1] ?? 'marketing-calendar.ics';
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = file;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      toast.show({ tone: 'error', message: t('calendar.loadFailed') });
    }
  }

  const grid = (variant: 'month' | 'week') => (
    <CalendarGrid
      label={title}
      variant={variant}
      days={range.days}
      weekdays={weekdays}
      today={data.today}
      outside={(date) => variant === 'month' && (date < range.monthStart || date > range.monthEnd)}
      dayNumber={(date) => (variant === 'week' ? day(date) : String(Number(date.slice(8, 10))))}
      dayLabel={(date) => [t(`calendar.weekdayLong.${weekdayOf(date)}` as 'calendar.weekdayLong.1'), day(date), date === data.today ? t('calendar.today') : ''].filter(Boolean).join(', ')}
      spans={spans}
      items={items}
      dayInfo={dayInfo}
      onOpen={open}
      onMove={data.can.edit ? onMove : undefined}
      moreLabel={(n) => t('calendar.more', { n: String(n) })}
      dragHint={t('calendar.dragHint')}
      emptyDay={<span className="campaign-muted">{t('calendar.nothing')}</span>}
    />
  );

  return (
    <>
      <PageHeader
        linkAs={Link}
        title={t('calendar.title')}
        subtitle={t('calendar.subtitle', { tz: data.timeZone })}
        breadcrumbs={[{ label: t('campaigns.title'), href: '/campaigns' }, { label: t('calendar.title') }]}
        actions={
          <Button icon="export" onClick={() => void downloadIcs()}>
            {t('calendar.downloadIcs')}
          </Button>
        }
      />
      <Card className="calendar-toolbar">
        <div className="calendar-nav">
          <Button icon="prev" aria-label={t('calendar.previous')} onClick={() => go({ date: stepDate(query.view, query.date, -1) })}>
            {t('calendar.previousShort')}
          </Button>
          <Button onClick={() => go({ date: undefined })}>{t('calendar.today')}</Button>
          <Button trailingIcon="next" aria-label={t('calendar.next')} onClick={() => go({ date: stepDate(query.view, query.date, 1) })}>
            {t('calendar.nextShort')}
          </Button>
          <h2 className="h2 calendar-title" aria-live="polite">
            {title}
          </h2>
        </div>
        <SegmentedControl
          label={t('calendar.view')}
          value={query.view}
          options={(['month', 'week', 'agenda'] as const).map((view) => ({ value: view, label: t(`calendar.view.${view}` as const) }))}
          onChange={(view) => go({ view: view === 'month' ? undefined : view })}
        />
        <div className="calendar-filters">
          <FilterSelect label={t('calendar.filter.channel')} value={query.channel ?? ''} options={[{ value: '', label: t('calendar.filter.anyChannel') }, ...ACTIVITY_TYPES.map((type) => ({ value: type, label: typeName(type) }))]} onChange={(e) => go({ channel: e.target.value || undefined })} />
          <FilterSelect label={t('calendar.filter.brand')} value={query.brand ?? ''} options={[{ value: '', label: t('calendar.filter.anyBrand') }, ...props.brands.map((brand) => ({ value: brand.id, label: brand.name }))]} onChange={(e) => go({ brand: e.target.value || undefined })} />
          <FilterSelect label={t('calendar.filter.campaign')} value={query.campaign ?? ''} options={[{ value: '', label: t('calendar.filter.anyCampaign') }, ...props.campaigns.map((campaign) => ({ value: campaign.id, label: campaign.name }))]} onChange={(e) => go({ campaign: e.target.value || undefined })} />
          {(query.channel || query.brand || query.campaign) && (
            <Button variant="tertiary" onClick={() => go({ channel: undefined, brand: undefined, campaign: undefined })}>
              {t('calendar.filter.clear')}
            </Button>
          )}
        </div>
      </Card>
      <ul className="calendar-legend" aria-label={t('calendar.legend')}>
        <li>{t('calendar.legendClash', { n: String(data.rules.clashOver) })}</li>
        <li>{t('calendar.legendQuiet')}</li>
        <li>{t('calendar.legendHolidays', { country: t(data.country === 'AE' ? 'calendar.country.ae' : 'calendar.country.in') })}</li>
        {data.can.edit && <li>{t('calendar.legendMove')}</li>}
      </ul>
      {query.view !== 'agenda' && <div className="calendar-grid-wrap">{grid(query.view)}</div>}
      <div className={query.view === 'agenda' ? 'calendar-agenda-wrap is-chosen' : 'calendar-agenda-wrap'}>
        <Agenda data={data} days={query.view === 'week' ? range.days : range.days.filter((date) => date >= range.monthStart && date <= range.monthEnd)} quiet={quiet} clashes={clashOf} holidayText={holidayText} onOpen={(entry, kind) => open(entry, kind)} items={items} spans={spans} />
      </div>
      <Modal
        open={selected !== null}
        onClose={() => setSelected(null)}
        title={selected?.kind === 'activity' ? selected.activity.name : selected?.kind === 'post' ? selected.post.name : selected?.kind === 'campaign' ? selected.campaign.name : selected ? holidayText(selected.holiday) : ''}
        footer={<Button onClick={() => setSelected(null)}>{t('calendar.close')}</Button>}
      >
        {selected?.kind === 'activity' && (
          <>
            <FactList
              facts={[
                { id: 'type', label: t('calendar.fact.channel'), value: typeName(selected.activity.type) },
                { id: 'status', label: t('calendar.fact.status'), value: <StatusChip tone={ACTIVITY_TONE[selected.activity.status]}>{t(activityStatusKey(selected.activity.status))}</StatusChip> },
                { id: 'when', label: t('calendar.fact.when'), value: t('campaigns.dateRange', { from: localTimeText(t, selected.activity.startsAt), to: localTimeText(t, selected.activity.endsAt) }) },
                { id: 'campaign', label: t('calendar.campaign'), value: <Link href={`/campaigns/${selected.activity.campaignId}?tab=activities`}><bdi>{selected.activity.campaignName}</bdi></Link> },
                { id: 'brand', label: t('calendar.fact.brand'), value: selected.activity.brandName ?? t('campaigns.allBrands') },
                { id: 'owner', label: t('calendar.fact.owner'), value: selected.activity.owner.name },
              ]}
            />
            {selected.activity.can.move ? (
              <MoveControls busy={busy} date={selected.activity.startsOn} moveTo={moveTo} setMoveTo={setMoveTo} onMove={(date) => void moveActivity(selected.activity, date)} note={t('calendar.moveActivityNote')} />
            ) : (
              <p className="campaign-muted">{t('calendar.readOnly')}</p>
            )}
          </>
        )}
        {selected?.kind === 'post' && (
          <FactList
            facts={[
              { id: 'type', label: t('calendar.fact.channel'), value: selected.post.networks.map(networkName).join(', ') || t('calendar.socialPost') },
              { id: 'status', label: t('calendar.fact.status'), value: <StatusChip tone={POST_TONES[selected.post.status as PostStatus] ?? 'neutral'}>{postStatus(selected.post.status)}</StatusChip> },
              { id: 'when', label: t('calendar.fact.when'), value: localTimeText(t, selected.post.at) },
              { id: 'campaign', label: t('calendar.campaign'), value: selected.post.campaign ? <Link href={`/campaigns/${selected.post.campaign.id}`}><bdi>{selected.post.campaign.name}</bdi></Link> : t('calendar.noCampaign') },
              { id: 'brand', label: t('calendar.fact.brand'), value: selected.post.brandName },
              { id: 'open', label: t('calendar.socialPost'), value: <Link href={`/social/posts/${selected.post.id}`}>{t('calendar.openPost')}</Link> },
            ]}
          />
        )}
        {selected?.kind === 'campaign' && (
          <>
            <FactList
              facts={[
                { id: 'status', label: t('calendar.fact.status'), value: <StatusChip tone={CAMPAIGN_TONE[selected.campaign.status]}>{t(campaignStatusKey(selected.campaign.status))}</StatusChip> },
                { id: 'dates', label: t('calendar.fact.when'), value: t('campaigns.dateRange', { from: day(selected.campaign.startsOn), to: day(selected.campaign.endsOn) }) },
                { id: 'brand', label: t('calendar.fact.brand'), value: selected.campaign.brandName ?? t('campaigns.allBrands') },
                { id: 'open', label: t('calendar.campaign'), value: <Link href={`/campaigns/${selected.campaign.id}`}>{t('calendar.openCampaign')}</Link> },
              ]}
            />
            {selected.campaign.can.move ? (
              <MoveControls busy={busy} date={selected.campaign.startsOn} moveTo={moveTo} setMoveTo={setMoveTo} onMove={(date) => void askCampaignMove(selected.campaign, date)} note={t('calendar.moveCampaignNote')} />
            ) : (
              <p className="campaign-muted">{t(selected.campaign.status === 'awaiting_approval' ? 'calendar.cannotMoveWaiting' : data.can.edit ? 'calendar.cannotMove' : 'calendar.readOnly')}</p>
            )}
          </>
        )}
        {selected?.kind === 'holiday' && (
          <p>
            {t('campaigns.dateRange', { from: day(selected.holiday.startsOn), to: day(selected.holiday.endsOn) })} · {t(`calendar.kind.${selected.holiday.kind}` as 'calendar.kind.season')}
            {selected.holiday.approximate && <> · {t('calendar.approximateNote')}</>}
          </p>
        )}
      </Modal>
      <Modal
        open={pending !== null}
        onClose={() => setPending(null)}
        title={t('calendar.confirmTitle')}
        icon={pending?.reapproval ? 'warning' : undefined}
        footer={
          <>
            <Button onClick={() => setPending(null)}>{t('calendar.cancel')}</Button>
            <Button variant="primary" loading={busy} onClick={() => void confirmCampaignMove()}>
              {pending?.reapproval ? t('calendar.confirmSend') : t('calendar.confirmMove')}
            </Button>
          </>
        }
      >
        {pending && (
          <>
            <p>{t('calendar.confirmText', { name: pending.campaign.name, from: day(pending.startsOn), to: day(pending.endsOn) })}</p>
            <p className={pending.reapproval ? 'campaign-banner' : 'campaign-muted'}>{t(pending.reapproval ? 'calendar.confirmReapproval' : 'calendar.confirmNoApproval')}</p>
          </>
        )}
      </Modal>
    </>
  );
}

/** The keyboard (and phone) way to move: a day earlier or later, or to a chosen date. */
function MoveControls(props: { busy: boolean; date: string; moveTo: string; setMoveTo: (value: string) => void; onMove: (date: string) => void; note: string }) {
  const { t } = useI18n();
  return (
    <div className="calendar-move">
      <p className="campaign-muted">{props.note}</p>
      <div className="campaign-actions">
        <Button disabled={props.busy} onClick={() => props.onMove(addDays(props.date, -1))}>
          {t('calendar.dayEarlier')}
        </Button>
        <Button disabled={props.busy} onClick={() => props.onMove(addDays(props.date, 1))}>
          {t('calendar.dayLater')}
        </Button>
      </div>
      <div className="campaign-row">
        <DateField label={t('calendar.moveTo')} value={props.moveTo} onChange={(e) => props.setMoveTo(e.target.value)} />
        <Button variant="primary" disabled={props.busy || !props.moveTo} onClick={() => props.onMove(props.moveTo)}>
          {t('calendar.move')}
        </Button>
      </div>
    </div>
  );
}

/** The list view (and the phone view of month and week): day by day. */
function Agenda(props: { data: CalendarData; days: string[]; quiet: Set<string>; clashes: Map<string, string[]>; holidayText: (holiday: Holiday) => string; items: CalendarEntry[]; spans: CalendarEntry[]; onOpen: (entry: CalendarEntry, kind: 'span' | 'item') => void }) {
  const { t } = useI18n();
  const day = (date: string) => formatDate(t, date, 'UTC');
  const first = props.days[0] ?? '';
  const last = props.days[props.days.length - 1] ?? '';
  const spans = props.spans.filter((span) => overlaps(span, first, last));
  const rows = props.days
    .map((date) => ({
      date,
      items: props.items.filter((item) => item.startsOn === date || (date === first && overlaps(item, date, date))),
      holidays: props.data.holidays.filter((holiday) => holiday.startsOn === holiday.endsOn && holiday.startsOn === date),
      clash: props.clashes.get(date),
    }))
    .filter((row) => row.items.length || row.holidays.length || row.clash);
  const quietWeeks = props.data.emptyWeeks.filter((monday) => monday >= first && monday <= last);
  return (
    <Card className="calendar-agenda" title={t('calendar.view.agenda')}>
      {spans.length > 0 && (
        <ul className="calendar-agenda-spans" aria-label={t('calendar.spans')}>
          {spans.map((span) => (
            <li key={span.id}>
              <button type="button" className={span.hue ? `calendar-agenda-item hue-${span.hue}` : 'calendar-agenda-item calendar-agenda-campaign'} onClick={() => props.onOpen(span, 'span')}>
                <bdi>{span.label}</bdi>
                <span className="campaign-muted">{t('campaigns.dateRange', { from: day(span.startsOn), to: day(span.endsOn) })}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {rows.length === 0 && <p className="campaign-muted">{t('calendar.nothingInRange')}</p>}
      <ol className="calendar-agenda-days">
        {rows.map((row) => (
          <li key={row.date} className={row.date === props.data.today ? 'is-today' : undefined}>
            <h3 className="h3">
              {t('calendar.dayHeading', { weekday: t(`calendar.weekdayLong.${weekdayOf(row.date)}` as 'calendar.weekdayLong.1'), date: day(row.date) })}
            </h3>
            {row.holidays.map((holiday) => (
              <span key={holiday.id} className="mkt-cal-mark">
                {props.holidayText(holiday)}
              </span>
            ))}
            {row.clash && <span className="mkt-cal-alert">{row.clash.join(' · ')}</span>}
            <ul>
              {row.items.map((item) => (
                <li key={item.id}>
                  <button type="button" className={`calendar-agenda-item hue-${item.hue ?? 'slate'}${item.flagged ? ' is-flagged' : ''}`} onClick={() => props.onOpen(item, 'item')}>
                    <span className="num ltr">{item.prefix}</span>
                    <bdi>{item.label}</bdi>
                    <span className="calendar-agenda-meta">{item.description}</span>
                  </button>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ol>
      {quietWeeks.length > 0 && (
        <p className="campaign-banner">{t('calendar.quietWeeks', { weeks: quietWeeks.map((monday) => day(monday)).join(', ') })}</p>
      )}
    </Card>
  );
}
