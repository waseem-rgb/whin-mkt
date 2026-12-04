'use client';

import { Button, DataGrid, EmptyState, KpiCard, KpiStrip, Modal, PageHeader, SelectField, StatusChip, TextField } from '@whinora/whin-ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import type { Translate } from '@/i18n/translate';
import { type ApiProblem, api, fieldErrors } from '@/lib/api-client';
import { EVENT_TYPES, type EventDetail, type EventList, type EventOptions, type EventSummary, type EventType, STATE_TONE, keyOf } from '@/lib/events';

/** "18 of 30" (or "18" with no limit). */
export function seatsText(t: Translate, event: Pick<EventSummary, 'counts'>): string {
  return event.counts.capacity === null ? String(event.counts.seatsUsed) : t('events.seatsOf', { used: event.counts.seatsUsed, capacity: event.counts.capacity });
}

/** Events (M14-01): the person's brands' events with registrations, waitlist and check-ins; New event. */
export function EventsList(props: { list: EventList; options: EventOptions | null; timeZone: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const options = props.options;
  const [brandId, setBrandId] = useState(options?.brands[0]?.id ?? '');
  const [name, setName] = useState('');
  const [type, setType] = useState<EventType>('in_person');
  const [startsLocal, setStartsLocal] = useState('');
  const [endsLocal, setEndsLocal] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const errors = fieldErrors(problem);
  const { items, kpis } = props.list;

  async function create() {
    setBusy(true);
    setProblem(null);
    const brand = options?.brands.find((one) => one.id === brandId);
    const language = brand?.defaultLanguage ?? 'en';
    const result = await api<EventDetail>('/v1/events', {
      method: 'POST',
      body: { brandId, name, type, startsLocal, endsLocal, languages: [language], defaultLanguage: language, title: { [language]: name } },
    });
    setBusy(false);
    if (!result.ok) {
      setProblem(result.problem);
      return;
    }
    router.push(`/events/${result.data.id}`);
  }

  const newButton = props.list.canCreate && options && options.brands.length > 0 && (
    <Button variant="primary" icon="add" onClick={() => setOpen(true)}>
      {t('events.list.new')}
    </Button>
  );

  return (
    <>
      <PageHeader title={t('events.title')} subtitle={t('events.subtitle')} count={items.length} actions={newButton} />
      <KpiStrip label={t('events.kpi.label')}>
        <KpiCard label={t('events.kpi.upcoming')} value={kpis.upcoming} icon="calendar" />
        <KpiCard label={t('events.kpi.registrations')} value={kpis.registrations} icon="customers" />
        <KpiCard label={t('events.kpi.waitlisted')} value={kpis.waitlisted} icon="clock" />
        <KpiCard
          label={t('events.kpi.lastCheckIn')}
          value={kpis.lastCheckInRate ? t('events.percent', { value: kpis.lastCheckInRate.rate }) : '—'}
          unit={kpis.lastCheckInRate?.event}
          icon="check"
        />
      </KpiStrip>
      {items.length === 0 ? (
        <EmptyState title={t('events.list.emptyTitle')} text={t('events.list.emptyText')} />
      ) : (
        <DataGrid
          label={t('events.title')}
          rows={items}
          rowKey={(row) => row.id}
          onRowOpen={(row) => router.push(`/events/${row.id}`)}
          columns={[
            { id: 'name', header: t('events.list.name'), value: (row) => row.name, render: (row) => <Link href={`/events/${row.id}`}>{row.name}</Link>, mobile: 'title', sortable: true },
            { id: 'when', header: t('events.list.when'), value: (row) => row.startsAt, render: (row) => formatDateTime(t, row.startsAt, row.timeZone), mobile: 'subtitle', sortable: true },
            { id: 'brand', header: t('events.list.brand'), value: (row) => row.brand.name, sortable: true, desktopOnly: true },
            { id: 'type', header: t('events.list.type'), value: (row) => t(`events.type.${keyOf(row.type)}` as MessageKey), desktopOnly: true },
            {
              id: 'state',
              header: t('events.list.state'),
              value: (row) => t(`events.state.${keyOf(row.state)}` as MessageKey),
              render: (row) => <StatusChip tone={STATE_TONE[row.state]}>{t(`events.state.${keyOf(row.state)}` as MessageKey)}</StatusChip>,
              mobile: true,
            },
            { id: 'seats', header: t('events.list.seats'), value: (row) => row.counts.seatsUsed, render: (row) => <span className="ltr">{seatsText(t, row)}</span>, align: 'end', mobile: true },
            { id: 'waitlisted', header: t('events.list.waitlisted'), value: (row) => row.counts.waitlisted, align: 'end', sortable: true },
            { id: 'checkedIn', header: t('events.list.checkedIn'), value: (row) => row.counts.checkedIn, align: 'end', sortable: true, desktopOnly: true },
            { id: 'campaign', header: t('events.list.campaign'), value: (row) => row.campaign?.name ?? '', desktopOnly: true },
          ]}
        />
      )}
      {options && (
        <Modal
          open={open}
          onClose={() => setOpen(false)}
          title={t('events.list.new')}
          footer={
            <>
              <Button onClick={() => setOpen(false)}>{t('events.cancel')}</Button>
              <Button variant="primary" loading={busy} onClick={() => void create()}>
                {t('events.list.create')}
              </Button>
            </>
          }
        >
          <div className="events-stack">
            <SelectField label={t('events.list.brand')} required value={brandId} error={errors.brandId} options={options.brands.map((brand) => ({ value: brand.id, label: brand.name }))} onChange={(event) => setBrandId(event.target.value)} />
            <TextField label={t('events.list.name')} required value={name} error={errors.name} maxLength={120} onChange={(event) => setName(event.target.value)} />
            <SelectField
              label={t('events.list.type')}
              value={type}
              error={errors.type}
              options={EVENT_TYPES.map((value) => ({ value, label: t(`events.type.${keyOf(value)}` as MessageKey) }))}
              onChange={(event) => setType(event.target.value as EventType)}
            />
            <TextField label={t('events.form.starts')} type="datetime-local" dir="ltr" required value={startsLocal} error={errors.startsLocal} onChange={(event) => setStartsLocal(event.target.value)} />
            <TextField label={t('events.form.ends')} type="datetime-local" dir="ltr" required value={endsLocal} error={errors.endsLocal} onChange={(event) => setEndsLocal(event.target.value)} />
            <p className="muted">{t('events.list.createHelp', { zone: options.timeZone })}</p>
          </div>
        </Modal>
      )}
    </>
  );
}
