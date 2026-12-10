'use client';

import { Amount, Button, ConfirmDialog, StatusChip, SupportBanner, TextField } from '@whinora/whin-ui';
import { useRef, useState } from 'react';
import { PublicFormView } from '@/components/forms/public-form';
import type { MessageKey } from '@/i18n/catalogue';
import { amountDigits } from '@/i18n/format';
import { useI18n } from '@/i18n/i18n-provider';
import { groupingOf, keyOf, newIdempotencyKey, type PublicEventPage, type RegisterAnswer } from '@/lib/events';

/**
 * The hosted event page's registration (M14-01): the M08 public form (consent boxes, honeypot,
 * start token) sent to the event's own endpoint. A place or a waitlist spot opens the ticket page;
 * an address that must be confirmed first (WD-89) says to check the inbox.
 */
export function EventRegistration(props: { event: PublicEventPage }) {
  const { t } = useI18n();
  const event = props.event;
  const types = event.ticketTypes ?? [];
  const onSale = types.filter((type) => type.state === 'on_sale');
  const [ticketTypeId, setTicketTypeId] = useState<string>(onSale.length === 1 ? onSale[0]!.id : '');
  const [promoCode, setPromoCode] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  // M14-02: one key per attempt on this page: a double click or a retry is the same registration.
  const idempotencyKey = useRef(newIdempotencyKey());
  const chosen = types.find((type) => type.id === ticketTypeId);

  const choice =
    types.length > 0 ? (
      <fieldset className="event-ticket-choice">
        <legend>{t('events.public.chooseTicket')}</legend>
        {types.map((type) => (
          <label key={type.id} className="event-ticket-option" data-disabled={type.state !== 'on_sale' ? 'true' : undefined}>
            <input type="radio" name="ticketTypeId" value={type.id} checked={ticketTypeId === type.id} disabled={type.state !== 'on_sale'} onChange={() => setTicketTypeId(type.id)} />
            <span className="event-ticket-text">
              <strong>{type.name}</strong>
              {type.description && <span className="muted">{type.description}</span>}
            </span>
            <span className="event-ticket-price">
              {type.kind === 'free' ? t('events.tickets.free') : <Amount value={amountDigits(type.price, type.currency, groupingOf(type.currency))} currency={type.currency} />}
              {type.state !== 'on_sale' && <StatusChip tone="neutral">{t(`events.tickets.sale.${keyOf(type.state)}` as MessageKey)}</StatusChip>}
            </span>
          </label>
        ))}
        {errors.ticketTypeId && <p className="field-error">{errors.ticketTypeId}</p>}
        {event.hasPromo && chosen?.kind === 'paid' && (
          <TextField label={t('events.public.promoCode')} dir="ltr" autoComplete="off" value={promoCode} error={errors.promoCode} maxLength={30} onChange={(e) => setPromoCode(e.target.value)} />
        )}
        {chosen?.kind === 'paid' && <p className="muted">{t('events.public.payNote')}</p>}
      </fieldset>
    ) : null;

  return (
    <PublicFormView
      form={event.form}
      submitUrl={`/api/v1/public/events/${encodeURIComponent(event.key)}/register`}
      beforeFields={choice}
      extraBody={() => ({ idempotencyKey: idempotencyKey.current, ...(types.length > 0 ? { ticketTypeId: ticketTypeId || null, promoCode: promoCode.trim() || null } : {}) })}
      onFieldErrors={setErrors}
      renderDone={(raw) => {
        const answer = raw as RegisterAnswer | null;
        if (answer?.checkoutUrl) {
          // A paid ticket: to the payment page (the seat is held meanwhile).
          window.location.assign(answer.checkoutUrl);
          return <p role="status">{t('events.public.toPayment')}</p>;
        }
        if (answer?.token) {
          window.location.assign(`/e/ticket/${encodeURIComponent(answer.token)}?lang=${event.language}`);
          return <p role="status">{t(answer.status === 'waitlisted' ? 'events.public.waitlisted' : answer.status === 'pending_payment' ? 'events.public.toPayment' : 'events.public.registered')}</p>;
        }
        return (
          <div className="public-form-done" role="status">
            <p className="public-form-thanks">{t('events.public.checkEmailTitle')}</p>
            <p className="muted">{t('events.public.checkEmailText')}</p>
          </div>
        );
      }}
    />
  );
}

/** M14-02: the ticket page's "Pay now" for a seat held while the person pays. */
export function TicketPayButton(props: { token: string; language: string }) {
  const { t } = useI18n();
  const [state, setState] = useState<'ready' | 'busy' | 'failed'>('ready');
  const [message, setMessage] = useState('');

  async function pay() {
    setState('busy');
    try {
      const response = await fetch(`/api/v1/public/event-tickets/${encodeURIComponent(props.token)}/pay`, { method: 'POST', headers: { 'Accept-Language': props.language }, cache: 'no-store' });
      const answer = (await response.json().catch(() => null)) as { checkoutUrl?: string; error?: { message?: string } } | null;
      if (response.ok && answer?.checkoutUrl) {
        window.location.assign(answer.checkoutUrl);
        return;
      }
      setMessage(answer?.error?.message ?? '');
      setState('failed');
    } catch {
      setState('failed');
    }
  }

  return (
    <>
      {state === 'failed' && <SupportBanner title={t('events.public.problem')} text={message || t('events.public.failed')} />}
      <Button variant="primary" loading={state === 'busy'} onClick={() => void pay()}>
        {t('events.ticket.payNow')}
      </Button>
    </>
  );
}

/**
 * M14-02: the local mock payment pages (never in production): the mock gateway's hosted checkout
 * (pay, decline, or leave it pending) and the mock WHIN-Finance payment link. No real card is asked for.
 */
export function MockPayButtons(props: { kind: 'gateway' | 'finance'; token: string; language: string; returnUrl: string; done: boolean }) {
  const { t } = useI18n();
  const [state, setState] = useState<'ready' | 'busy' | 'failed'>('ready');
  const [message, setMessage] = useState('');

  async function send(outcome: 'success' | 'fail' | 'pending') {
    setState('busy');
    try {
      const url = props.kind === 'gateway' ? `/api/v1/public/mock-gateway/checkouts/${encodeURIComponent(props.token)}/complete` : `/api/v1/public/mock-finance/pay/${encodeURIComponent(props.token)}`;
      const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Accept-Language': props.language }, body: JSON.stringify(props.kind === 'gateway' ? { outcome } : {}), cache: 'no-store' });
      if (response.ok) {
        window.location.assign(props.returnUrl);
        return;
      }
      const answer = (await response.json().catch(() => null)) as { error?: { message?: string } } | null;
      setMessage(answer?.error?.message ?? '');
      setState('failed');
    } catch {
      setState('failed');
    }
  }

  return (
    <div className="events-stack">
      {state === 'failed' && <SupportBanner title={t('events.public.problem')} text={message || t('events.public.failed')} />}
      {props.done ? (
        <a className="btn btn-primary" href={props.returnUrl}>
          {t('events.pay.back')}
        </a>
      ) : (
        <div className="event-links">
          <Button variant="primary" loading={state === 'busy'} onClick={() => void send('success')}>
            {t('events.pay.pay')}
          </Button>
          {props.kind === 'gateway' && (
            <>
              <Button disabled={state === 'busy'} onClick={() => void send('fail')}>
                {t('events.pay.decline')}
              </Button>
              <Button disabled={state === 'busy'} onClick={() => void send('pending')}>
                {t('events.pay.pending')}
              </Button>
            </>
          )}
          <a className="btn btn-outline" href={props.returnUrl}>
            {t('events.pay.cancel')}
          </a>
        </div>
      )}
    </div>
  );
}

/** The ticket page's "I can't come" (before the event starts): the place goes to the waitlist. */
export function TicketCancelButton(props: { token: string; language: string }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<'ready' | 'busy' | 'failed'>('ready');
  const [message, setMessage] = useState('');

  async function cancel() {
    setState('busy');
    try {
      const response = await fetch(`/api/v1/public/event-tickets/${encodeURIComponent(props.token)}/cancel`, { method: 'POST', headers: { 'Accept-Language': props.language }, cache: 'no-store' });
      if (response.ok) {
        window.location.reload();
        return;
      }
      const answer = (await response.json().catch(() => null)) as { error?: { message?: string } } | null;
      setMessage(answer?.error?.message ?? '');
      setState('failed');
    } catch {
      setState('failed');
    }
    setOpen(false);
  }

  return (
    <>
      {state === 'failed' && <SupportBanner title={t('events.public.problem')} text={message || t('events.public.failed')} />}
      <Button onClick={() => setOpen(true)}>{t('events.ticket.cancel')}</Button>
      <ConfirmDialog
        open={open}
        onCancel={() => setOpen(false)}
        onConfirm={() => void cancel()}
        title={t('events.ticket.cancelTitle')}
        description={t('events.ticket.cancelText')}
        confirmLabel={t('events.ticket.cancelConfirm')}
        busy={state === 'busy'}
      />
    </>
  );
}

/** WD-89: the email link's page. Opening it changes nothing; Confirm places the registration. */
export function EventConfirmButton(props: { token: string; language: string }) {
  const { t } = useI18n();
  const [state, setState] = useState<'ready' | 'busy' | 'done' | 'failed'>('ready');
  const [message, setMessage] = useState('');

  async function confirm() {
    setState('busy');
    try {
      const response = await fetch(`/api/v1/public/event-confirm/${encodeURIComponent(props.token)}`, { method: 'POST', headers: { 'Accept-Language': props.language }, cache: 'no-store' });
      const answer = (await response.json().catch(() => null)) as { token?: string | null; language?: string; error?: { message?: string } } | null;
      if (response.ok) {
        if (answer?.token) {
          window.location.assign(`/e/ticket/${encodeURIComponent(answer.token)}?lang=${answer.language ?? props.language}`);
          return;
        }
        setState('done');
        return;
      }
      setMessage(answer?.error?.message ?? '');
      setState('failed');
    } catch {
      setState('failed');
    }
  }

  if (state === 'done') return <p role="status">{t('events.confirm.done')}</p>;
  return (
    <>
      {state === 'failed' && <SupportBanner title={t('events.public.problem')} text={message || t('events.public.failed')} />}
      <Button variant="primary" loading={state === 'busy'} onClick={() => void confirm()}>
        {t('events.confirm.button')}
      </Button>
    </>
  );
}
