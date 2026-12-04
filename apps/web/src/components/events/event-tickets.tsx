'use client';

// M14-02: an event's tickets (types and promo codes), its orders with refunds, and the company
// details printed on receipts. M14-04: the follow-up after the event (recording and survey links,
// the thank-you / missed-you emails, "Follow up now").
import {
  Amount,
  Button,
  Card,
  CheckboxField,
  DataGrid,
  EmptyState,
  FactList,
  KpiCard,
  KpiStrip,
  Modal,
  SelectField,
  SideSheet,
  StatusChip,
  SupportBanner,
  TextAreaField,
  TextField,
  useToast,
} from '@whinora/whin-ui';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDateTime } from '@/i18n/dates';
import { amountDigits } from '@/i18n/format';
import { useI18n } from '@/i18n/i18n-provider';
import { type ApiProblem, api, fieldErrors } from '@/lib/api-client';
import {
  type EventDetail,
  type EventLanguage,
  type EventOrders,
  type EventTickets,
  groupingOf,
  keyOf,
  type Order,
  ORDER_TONE,
  type PaymentSettings,
  type PromoCode,
  type PromoInput,
  promoBodyOf,
  promoInputOf,
  type TicketInput,
  type TicketSaleState,
  type TicketType,
  ticketBodyOf,
  ticketInputOf,
} from '@/lib/events';

const SALE_TONE: Record<TicketSaleState, 'success' | 'warning' | 'neutral' | 'info' | 'error'> = { on_sale: 'success', not_yet: 'info', ended: 'neutral', sold_out: 'warning', hidden: 'neutral' };

function Money(props: { amount: string; currency: string }) {
  return <Amount value={amountDigits(props.amount, props.currency, groupingOf(props.currency))} currency={props.currency} />;
}

/** The Tickets tab: ticket types, promo codes and (events:view) the receipt details. */
export function TicketsPanel(props: { event: EventDetail }) {
  const { t } = useI18n();
  const toast = useToast();
  const event = props.event;
  const [data, setData] = useState<EventTickets | null>(null);
  const [editing, setEditing] = useState<TicketType | 'new' | null>(null);
  const [promo, setPromo] = useState<PromoCode | 'new' | null>(null);

  const load = useCallback(async () => {
    const result = await api<EventTickets>(`/v1/events/${event.id}/tickets`);
    if (result.ok) setData(result.data);
    else toast.show({ tone: 'error', message: result.problem.message });
  }, [event.id, toast]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!data) return <p className="muted">{t('events.loading')}</p>;
  const nameOf = (type: TicketType) => type.name[event.defaultLanguage] || Object.values(type.name)[0] || '';
  const paidTypes = data.ticketTypes.filter((type) => type.kind === 'paid');
  return (
    <div className="events-stack">
      {!data.providerReady && <SupportBanner title={t('events.tickets.providerNotReadyTitle')} text={t('events.tickets.providerNotReadyText')} />}
      <Card
        title={t('events.tickets.types')}
        actions={
          data.can.edit ? (
            <Button size="sm" variant="primary" onClick={() => setEditing('new')}>
              {t('events.tickets.addType')}
            </Button>
          ) : undefined
        }
      >
        <p className="muted">
          {t(data.provider === 'finance' ? 'events.tickets.providerFinance' : 'events.tickets.providerMock')}
          {data.tax ? ` ${t('events.tickets.taxIncluded', { label: data.tax.label, rate: data.tax.rate })}` : ''}
        </p>
        {data.ticketTypes.length === 0 ? (
          <EmptyState title={t('events.tickets.emptyTitle')} text={t('events.tickets.emptyText')} />
        ) : (
          <DataGrid
            label={t('events.tickets.types')}
            rows={data.ticketTypes}
            rowKey={(row) => row.id}
            columns={[
              { id: 'name', header: t('events.tickets.name'), value: nameOf, mobile: 'title' },
              { id: 'price', header: t('events.tickets.price'), value: (row) => row.price, render: (row) => (row.kind === 'free' ? t('events.tickets.free') : <Money amount={row.price} currency={row.currency} />), mobile: 'subtitle', align: 'end' },
              { id: 'sold', header: t('events.tickets.sold'), value: (row) => row.sold, render: (row) => (row.capacity ? t('events.seatsOf', { used: row.sold, capacity: row.capacity }) : String(row.sold)), mobile: true, align: 'end' },
              { id: 'state', header: t('events.tickets.state'), value: (row) => row.state, render: (row) => <StatusChip tone={SALE_TONE[row.state]}>{t(`events.tickets.sale.${keyOf(row.state)}` as MessageKey)}</StatusChip>, mobile: true },
              { id: 'window', header: t('events.tickets.window'), value: (row) => row.salesEndLocal ?? '', render: (row) => <span className="ltr">{[row.salesStartLocal, row.salesEndLocal].map((value) => value?.replace('T', ' ') ?? '…').join(' → ')}</span>, desktopOnly: true },
              {
                id: 'actions',
                header: t('events.registrations.actions'),
                value: () => '',
                render: (row) =>
                  data.can.edit ? (
                    <Button size="sm" onClick={() => setEditing(row)}>
                      {t('events.tickets.edit')}
                    </Button>
                  ) : null,
                align: 'end',
              },
            ]}
          />
        )}
      </Card>
      <Card
        title={t('events.tickets.promoCodes')}
        actions={
          data.can.edit && paidTypes.length > 0 ? (
            <Button size="sm" onClick={() => setPromo('new')}>
              {t('events.tickets.addPromo')}
            </Button>
          ) : undefined
        }
      >
        {data.promoCodes.length === 0 ? (
          <p className="muted">{t(paidTypes.length > 0 ? 'events.tickets.noPromo' : 'events.tickets.promoNeedsPaid')}</p>
        ) : (
          <DataGrid
            label={t('events.tickets.promoCodes')}
            rows={data.promoCodes}
            rowKey={(row) => row.id}
            columns={[
              { id: 'code', header: t('events.tickets.code'), value: (row) => row.code, render: (row) => <strong className="ltr">{row.code}</strong>, mobile: 'title' },
              { id: 'value', header: t('events.tickets.discount'), value: (row) => row.value, render: (row) => (row.kind === 'percent' ? <span className="ltr">{row.value}%</span> : <Money amount={row.value} currency={data.currency} />), mobile: 'subtitle' },
              { id: 'uses', header: t('events.tickets.uses'), value: (row) => row.uses, render: (row) => (row.maxUses ? t('events.seatsOf', { used: row.uses, capacity: row.maxUses }) : String(row.uses)), mobile: true, align: 'end' },
              {
                id: 'for',
                header: t('events.tickets.appliesTo'),
                value: (row) => row.ticketTypeIds.length,
                render: (row) => (row.ticketTypeIds.length === 0 ? t('events.tickets.allPaid') : row.ticketTypeIds.map((id) => nameOf(data.ticketTypes.find((type) => type.id === id) ?? data.ticketTypes[0]!)).join(', ')),
                desktopOnly: true,
              },
              { id: 'active', header: t('events.tickets.state'), value: (row) => String(row.active), render: (row) => <StatusChip tone={row.active ? 'success' : 'neutral'}>{t(row.active ? 'events.tickets.active' : 'events.tickets.inactive')}</StatusChip>, mobile: true },
              {
                id: 'actions',
                header: t('events.registrations.actions'),
                value: () => '',
                render: (row) =>
                  data.can.edit ? (
                    <Button size="sm" onClick={() => setPromo(row)}>
                      {t('events.tickets.edit')}
                    </Button>
                  ) : null,
                align: 'end',
              },
            ]}
          />
        )}
      </Card>
      <ReceiptSettingsCard />
      {editing && (
        <TicketSheet
          event={event}
          currency={data.currency}
          type={editing === 'new' ? null : editing}
          position={editing === 'new' ? data.ticketTypes.length : editing.position}
          onClose={() => setEditing(null)}
          onSaved={(next) => {
            setData(next);
            setEditing(null);
          }}
        />
      )}
      {promo && (
        <PromoSheet
          event={event}
          currency={data.currency}
          promo={promo === 'new' ? null : promo}
          types={paidTypes}
          nameOf={nameOf}
          onClose={() => setPromo(null)}
          onSaved={(next) => {
            setData(next);
            setPromo(null);
          }}
        />
      )}
    </div>
  );
}

function TicketSheet(props: { event: EventDetail; currency: string; type: TicketType | null; position: number; onClose: () => void; onSaved: (data: EventTickets) => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [input, setInput] = useState<TicketInput>(() => ticketInputOf(props.type));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const errors = fieldErrors(problem);
  const set = <K extends keyof TicketInput>(key: K, value: TicketInput[K]) => setInput((current) => ({ ...current, [key]: value }));
  const languages = props.event.languages;
  const locked = (props.type?.sold ?? 0) > 0;

  async function save() {
    setBusy(true);
    setProblem(null);
    const path = props.type ? `/v1/events/${props.event.id}/ticket-types/${props.type.id}` : `/v1/events/${props.event.id}/ticket-types`;
    const result = await api<EventTickets>(path, { method: props.type ? 'PUT' : 'POST', body: ticketBodyOf(input, props.position) });
    setBusy(false);
    if (!result.ok) {
      setProblem(result.problem);
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    toast.show({ tone: 'success', message: t('events.tickets.saved') });
    props.onSaved(result.data);
  }

  return (
    <SideSheet
      open
      onClose={props.onClose}
      title={t(props.type ? 'events.tickets.editType' : 'events.tickets.addType')}
      footer={(close) => (
        <>
          <Button onClick={close}>{t('events.tickets.cancel')}</Button>
          <Button variant="primary" loading={busy} onClick={() => void save()}>
            {t('events.tickets.save')}
          </Button>
        </>
      )}
    >
      <div className="events-stack">
        {languages.map((language: EventLanguage) => (
          <div key={language} className="events-language" lang={language} dir={language === 'ar' ? 'rtl' : 'ltr'}>
            <TextField
              label={t('events.tickets.nameIn', { language: t(`events.language.${keyOf(language)}` as MessageKey) })}
              required={language === props.event.defaultLanguage}
              value={input.name[language] ?? ''}
              error={errors[`name.${language}`]}
              maxLength={80}
              onChange={(e) => set('name', { ...input.name, [language]: e.target.value })}
            />
            <TextAreaField
              label={t('events.tickets.descriptionIn', { language: t(`events.language.${keyOf(language)}` as MessageKey) })}
              value={input.description[language] ?? ''}
              error={errors[`description.${language}`]}
              maxLength={300}
              onChange={(e) => set('description', { ...input.description, [language]: e.target.value })}
            />
          </div>
        ))}
        <SelectField
          label={t('events.tickets.kind')}
          value={input.kind}
          disabled={locked}
          error={errors.kind}
          options={(['paid', 'free'] as const).map((kind) => ({ value: kind, label: t(`events.tickets.kind.${kind}` as MessageKey) }))}
          onChange={(e) => set('kind', e.target.value as TicketInput['kind'])}
        />
        {input.kind === 'paid' && (
          <TextField
            label={t('events.tickets.priceIn', { currency: props.currency })}
            help={t('events.tickets.priceHelp')}
            inputMode="decimal"
            dir="ltr"
            required
            disabled={locked}
            value={input.price}
            error={errors.price}
            onChange={(e) => set('price', e.target.value)}
          />
        )}
        {locked && <p className="muted">{t('events.tickets.lockedHelp')}</p>}
        <TextField label={t('events.tickets.capacity')} help={t('events.tickets.capacityHelp')} type="number" inputMode="numeric" dir="ltr" min={1} value={input.capacity} error={errors.capacity} onChange={(e) => set('capacity', e.target.value)} />
        <TextField label={t('events.tickets.salesStart')} type="datetime-local" dir="ltr" value={input.salesStartLocal} error={errors.salesStartLocal} onChange={(e) => set('salesStartLocal', e.target.value)} />
        <TextField label={t('events.tickets.salesEnd')} help={t('events.tickets.salesHelp', { zone: props.event.timeZone })} type="datetime-local" dir="ltr" value={input.salesEndLocal} error={errors.salesEndLocal} onChange={(e) => set('salesEndLocal', e.target.value)} />
        <CheckboxField label={t('events.tickets.hide')} checked={input.status === 'hidden'} onChange={(e) => set('status', e.target.checked ? 'hidden' : 'active')} />
      </div>
    </SideSheet>
  );
}

function PromoSheet(props: { event: EventDetail; currency: string; promo: PromoCode | null; types: TicketType[]; nameOf: (type: TicketType) => string; onClose: () => void; onSaved: (data: EventTickets) => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [input, setInput] = useState<PromoInput>(() => promoInputOf(props.promo));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const errors = fieldErrors(problem);
  const set = <K extends keyof PromoInput>(key: K, value: PromoInput[K]) => setInput((current) => ({ ...current, [key]: value }));

  async function save() {
    setBusy(true);
    setProblem(null);
    const path = props.promo ? `/v1/events/${props.event.id}/promo-codes/${props.promo.id}` : `/v1/events/${props.event.id}/promo-codes`;
    const result = await api<EventTickets>(path, { method: props.promo ? 'PUT' : 'POST', body: promoBodyOf(input) });
    setBusy(false);
    if (!result.ok) {
      setProblem(result.problem);
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    toast.show({ tone: 'success', message: t('events.tickets.promoSaved') });
    props.onSaved(result.data);
  }

  return (
    <SideSheet
      open
      onClose={props.onClose}
      title={t(props.promo ? 'events.tickets.editPromo' : 'events.tickets.addPromo')}
      footer={(close) => (
        <>
          <Button onClick={close}>{t('events.tickets.cancel')}</Button>
          <Button variant="primary" loading={busy} onClick={() => void save()}>
            {t('events.tickets.save')}
          </Button>
        </>
      )}
    >
      <div className="events-stack">
        <TextField label={t('events.tickets.code')} help={t('events.tickets.codeHelp')} dir="ltr" required value={input.code} error={errors.code} maxLength={30} onChange={(e) => set('code', e.target.value.toUpperCase())} />
        <SelectField
          label={t('events.tickets.discountKind')}
          value={input.kind}
          options={(['percent', 'fixed'] as const).map((kind) => ({ value: kind, label: t(`events.tickets.discount.${kind}` as MessageKey, { currency: props.currency }) }))}
          onChange={(e) => set('kind', e.target.value as PromoInput['kind'])}
        />
        <TextField label={t('events.tickets.discountValue')} inputMode="decimal" dir="ltr" required value={input.value} error={errors.value} onChange={(e) => set('value', e.target.value)} />
        <fieldset className="events-inline">
          <legend>{t('events.tickets.appliesTo')}</legend>
          {props.types.map((type) => (
            <CheckboxField
              key={type.id}
              label={props.nameOf(type)}
              checked={input.ticketTypeIds.includes(type.id)}
              onChange={(e) => set('ticketTypeIds', e.target.checked ? [...input.ticketTypeIds, type.id] : input.ticketTypeIds.filter((id) => id !== type.id))}
            />
          ))}
        </fieldset>
        <p className="muted">{t('events.tickets.appliesHelp')}</p>
        {errors.ticketTypeIds && <p className="field-error">{errors.ticketTypeIds}</p>}
        <TextField label={t('events.tickets.maxUses')} type="number" inputMode="numeric" dir="ltr" min={1} value={input.maxUses} error={errors.maxUses} onChange={(e) => set('maxUses', e.target.value)} />
        <TextField label={t('events.tickets.validFrom')} type="datetime-local" dir="ltr" value={input.validFromLocal} error={errors.validFromLocal} onChange={(e) => set('validFromLocal', e.target.value)} />
        <TextField label={t('events.tickets.validUntil')} type="datetime-local" dir="ltr" value={input.validUntilLocal} error={errors.validUntilLocal} onChange={(e) => set('validUntilLocal', e.target.value)} />
        <CheckboxField label={t('events.tickets.active')} checked={input.active} onChange={(e) => set('active', e.target.checked)} />
      </div>
    </SideSheet>
  );
}

/** The company details on payment receipts (events:manage changes them). */
function ReceiptSettingsCard() {
  const { t } = useI18n();
  const toast = useToast();
  const [data, setData] = useState<PaymentSettings | null>(null);
  const [taxRegistration, setTaxRegistration] = useState('');
  const [address, setAddress] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const errors = fieldErrors(problem);

  useEffect(() => {
    void api<PaymentSettings>('/v1/events/payment-settings').then((result) => {
      if (!result.ok) return;
      setData(result.data);
      setTaxRegistration(result.data.taxRegistration ?? '');
      setAddress(result.data.address ?? '');
    });
  }, []);

  async function save() {
    setBusy(true);
    setProblem(null);
    const result = await api<PaymentSettings>('/v1/events/payment-settings', { method: 'PUT', body: { taxRegistration, address } });
    setBusy(false);
    if (!result.ok) {
      setProblem(result.problem);
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    setData(result.data);
    toast.show({ tone: 'success', message: t('events.receipts.saved') });
  }

  if (!data) return null;
  return (
    <Card title={t('events.receipts.title')}>
      <div className="events-stack">
        <p className="muted">{t('events.receipts.help')}</p>
        <FactList
          facts={[
            { id: 'legal', label: t('events.receipts.legalName'), value: data.legalName },
            { id: 'provider', label: t('events.receipts.provider'), value: t(data.provider === 'finance' ? 'events.receipts.providerFinance' : 'events.receipts.providerMock') },
            { id: 'tax', label: t('events.receipts.tax'), value: data.tax ? t('events.tickets.taxIncluded', { label: data.tax.label, rate: data.tax.rate }) : '—' },
          ]}
        />
        <p className="muted">{data.taxNote}</p>
        {/* CW7 (WD-201): the receipt company details only for events:manage. */}
        {data.canEdit && (
          <div className="events-grid-form">
            <TextField label={data.taxRegistrationLabel ?? t('events.receipts.taxRegistration')} dir="ltr" value={taxRegistration} error={errors.taxRegistration} maxLength={40} onChange={(e) => setTaxRegistration(e.target.value)} />
            <TextAreaField label={t('events.receipts.address')} value={address} error={errors.address} maxLength={500} onChange={(e) => setAddress(e.target.value)} />
          </div>
        )}
        {data.canEdit && (
          <div className="events-actions">
            <Button loading={busy} onClick={() => void save()}>
              {t('events.receipts.save')}
            </Button>
          </div>
        )}
      </div>
    </Card>
  );
}

/** The Orders tab (contacts:view): who paid what; totals with budget:view; refunds with events:manage. */
export function OrdersPanel(props: { event: EventDetail }) {
  const { t } = useI18n();
  const toast = useToast();
  const event = props.event;
  const [data, setData] = useState<EventOrders | null>(null);
  const [refunding, setRefunding] = useState<Order | null>(null);

  const load = useCallback(async () => {
    const result = await api<EventOrders>(`/v1/events/${event.id}/orders`);
    if (result.ok) setData(result.data);
    else toast.show({ tone: 'error', message: result.problem.message });
  }, [event.id, toast]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!data) return <p className="muted">{t('events.loading')}</p>;
  return (
    <div className="events-stack">
      {data.revenue && data.revenue.length > 0 && (
        <KpiStrip label={t('events.orders.revenue')}>
          {data.revenue.map((sum) => (
            <KpiCard key={sum.currency} label={t('events.orders.net', { currency: sum.currency })} value={<Money amount={sum.net} currency={sum.currency} />} unit={t('events.orders.paidRefunded', { paid: amountDigits(sum.paid, sum.currency, groupingOf(sum.currency)), refunded: amountDigits(sum.refunded, sum.currency, groupingOf(sum.currency)) })} icon="invoices" />
          ))}
          <KpiCard label={t('events.orders.count')} value={data.items.filter((item) => item.paidAt).length} icon="check" />
        </KpiStrip>
      )}
      {data.items.length === 0 ? (
        <EmptyState title={t('events.orders.emptyTitle')} text={t('events.orders.emptyText')} />
      ) : (
        <DataGrid
          label={t('events.tab.orders')}
          rows={data.items}
          rowKey={(row) => row.id}
          columns={[
            { id: 'number', header: t('events.orders.number'), value: (row) => row.number ?? '', render: (row) => <span className="ltr">{row.number ?? '—'}</span>, desktopOnly: true },
            { id: 'buyer', header: t('events.orders.buyer'), value: (row) => row.buyer, mobile: 'title', sortable: true },
            { id: 'ticket', header: t('events.orders.ticket'), value: (row) => row.ticket, render: (row) => `${row.ticket}${row.promoCode ? ` · ${row.promoCode}` : ''}`, mobile: 'subtitle' },
            { id: 'total', header: t('events.orders.total'), value: (row) => row.total, render: (row) => <Money amount={row.total} currency={row.currency} />, mobile: true, align: 'end' },
            { id: 'refunded', header: t('events.orders.refunded'), value: (row) => row.refunded, render: (row) => (Number(row.refunded) > 0 ? <Money amount={row.refunded} currency={row.currency} /> : '—'), desktopOnly: true, align: 'end' },
            { id: 'status', header: t('events.registrations.status'), value: (row) => row.status, render: (row) => <StatusChip tone={ORDER_TONE[row.status]}>{t(`events.order.${keyOf(row.status)}` as MessageKey)}</StatusChip>, mobile: true },
            { id: 'paid', header: t('events.orders.paidAt'), value: (row) => row.paidAt ?? '', render: (row) => (row.paidAt ? formatDateTime(t, row.paidAt, event.timeZone) : '—'), desktopOnly: true },
            { id: 'invoice', header: t('events.orders.invoice'), value: (row) => row.invoiceNumber ?? '', render: (row) => <span className="ltr">{row.invoiceNumber ?? '—'}</span>, desktopOnly: true },
            {
              id: 'actions',
              header: t('events.registrations.actions'),
              value: () => '',
              render: (row) =>
                data.canRefund && (row.status === 'paid' || row.status === 'partly_refunded') ? (
                  <Button size="sm" onClick={() => setRefunding(row)}>
                    {t('events.orders.refund')}
                  </Button>
                ) : null,
              align: 'end',
            },
          ]}
        />
      )}
      {!data.canRefund && data.items.length > 0 && <p className="muted">{t('events.orders.refundNeedsManage')}</p>}
      {refunding && (
        <RefundDialog
          event={event}
          order={refunding}
          onClose={() => setRefunding(null)}
          onDone={async () => {
            setRefunding(null);
            await load();
          }}
        />
      )}
    </div>
  );
}

type AfterRefund = { (): Promise<void> };

function RefundDialog(props: { event: EventDetail; order: Order; onClose: () => void; onDone: AfterRefund }) {
  const { t } = useI18n();
  const toast = useToast();
  const order = props.order;
  const left = (Number(order.total) - Number(order.refunded)).toFixed(order.total.split('.')[1]?.length ?? 2);
  const [amount, setAmount] = useState(left);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const errors = fieldErrors(problem);
  const full = amount.trim() === '' || amount.trim() === left;

  async function refund() {
    setBusy(true);
    setProblem(null);
    const result = await api<{ refunded: boolean; full: boolean }>(`/v1/events/${props.event.id}/orders/${order.id}/refund`, { method: 'POST', body: { amount: amount.trim() || null, reason } });
    setBusy(false);
    if (!result.ok) {
      setProblem(result.problem);
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    toast.show({ tone: 'success', message: t(result.data.full ? 'events.orders.refundedFull' : 'events.orders.refundedPart') });
    await props.onDone();
  }

  return (
    <Modal
      open
      onClose={props.onClose}
      title={t('events.orders.refundTitle', { name: order.buyer })}
      description={t(order.provider === 'finance' ? 'events.orders.refundFinance' : 'events.orders.refundMock')}
      footer={
        <>
          <Button onClick={props.onClose}>{t('events.tickets.cancel')}</Button>
          <Button variant="primary" loading={busy} onClick={() => void refund()}>
            {t('events.orders.refund')}
          </Button>
        </>
      }
    >
      <div className="events-stack">
        <FactList
          facts={[
            { id: 'total', label: t('events.orders.total'), value: <Money amount={order.total} currency={order.currency} /> },
            { id: 'refunded', label: t('events.orders.refunded'), value: <Money amount={order.refunded} currency={order.currency} /> },
          ]}
        />
        <TextField label={t('events.orders.amount', { currency: order.currency })} inputMode="decimal" dir="ltr" value={amount} error={errors.amount} onChange={(e) => setAmount(e.target.value)} />
        <TextAreaField label={t('events.orders.reason')} required value={reason} error={errors.reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
        <SupportBanner title={t(full ? 'events.orders.fullTitle' : 'events.orders.partTitle')} text={t(full ? 'events.orders.fullText' : 'events.orders.partText')} />
      </div>
    </Modal>
  );
}

/** The Follow-up tab (M14-04). */
export function FollowUpPanel(props: { event: EventDetail; onSaved: (event: EventDetail) => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const event = props.event;
  const [recordingUrl, setRecordingUrl] = useState(event.recordingUrl ?? '');
  const [surveyUrl, setSurveyUrl] = useState(event.surveyUrl ?? '');
  const [emails, setEmails] = useState(event.followUpEmails ?? true);
  const [busy, setBusy] = useState<'save' | 'run' | null>(null);
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const errors = fieldErrors(problem);
  const editable = event.can.edit;
  const marketing = !(recordingUrl && event.type !== 'in_person') || Boolean(surveyUrl);

  async function save() {
    setBusy('save');
    setProblem(null);
    const result = await api<EventDetail>(`/v1/events/${event.id}/follow-up`, { method: 'PUT', body: { recordingUrl: recordingUrl.trim() || null, surveyUrl: surveyUrl.trim() || null, followUpEmails: emails } });
    setBusy(null);
    if (!result.ok) {
      setProblem(result.problem);
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    props.onSaved(result.data);
    toast.show({ tone: 'success', message: t('events.followUp.saved') });
  }

  async function run() {
    setBusy('run');
    const result = await api<{ attended: number; noShows: number; emails: number; queued: number; event: EventDetail }>(`/v1/events/${event.id}/follow-up/run`, { method: 'POST' });
    setBusy(null);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    props.onSaved(result.data.event);
    const done = { attended: result.data.attended, noShows: result.data.noShows, emails: result.data.emails, queued: result.data.queued };
    // CW4: marketing follow-ups outside the promotional window wait for it.
    toast.show({ tone: 'success', message: t(result.data.queued > 0 ? 'events.followUp.doneQueued' : 'events.followUp.done', done) });
  }

  return (
    <div className="events-stack">
      {event.followUpsDoneAt ? (
        <SupportBanner title={t('events.followUp.doneTitle')} text={t('events.followUp.doneText', { time: formatDateTime(t, event.followUpsDoneAt, event.timeZone), attended: event.counts.checkedIn, noShows: event.counts.noShows ?? 0 })} />
      ) : (
        <SupportBanner title={t('events.followUp.howTitle')} text={t('events.followUp.howText')} />
      )}
      <Card title={t('events.followUp.links')}>
        <div className="events-stack">
          {event.type !== 'in_person' && (
            <TextField label={t('events.followUp.recording')} help={t('events.followUp.recordingHelp')} type="url" dir="ltr" disabled={!editable} value={recordingUrl} error={errors.recordingUrl} onChange={(e) => setRecordingUrl(e.target.value)} />
          )}
          <TextField label={t('events.followUp.survey')} help={t('events.followUp.surveyHelp')} type="url" dir="ltr" disabled={!editable} value={surveyUrl} error={errors.surveyUrl} onChange={(e) => setSurveyUrl(e.target.value)} />
          <CheckboxField label={t('events.followUp.emails')} disabled={!editable} checked={emails} onChange={(e) => setEmails(e.target.checked)} />
          <p className="muted">{t(marketing ? 'events.followUp.marketing' : 'events.followUp.transactional')}</p>
          {editable && (
            <div className="events-actions">
              <Button variant="primary" loading={busy === 'save'} onClick={() => void save()}>
                {t('events.followUp.save')}
              </Button>
            </div>
          )}
        </div>
      </Card>
      <Card title={t('events.followUp.journeysTitle')}>
        <p className="muted">{t('events.followUp.journeysText')}</p>
        <Link href="/journeys">{t('events.followUp.openJourneys')}</Link>
      </Card>
      {event.can.followUpNow && !event.followUpsDoneAt && (
        <div className="events-actions">
          <Button loading={busy === 'run'} disabled={!event.ended} onClick={() => void run()}>
            {t('events.followUp.runNow')}
          </Button>
          {!event.ended && <span className="muted">{t('events.followUp.notEnded')}</span>}
        </div>
      )}
    </div>
  );
}
