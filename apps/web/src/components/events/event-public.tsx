'use client';

import { Button, ConfirmDialog, SupportBanner } from '@whinora/whin-ui';
import { useState } from 'react';
import { PublicFormView } from '@/components/forms/public-form';
import { useI18n } from '@/i18n/i18n-provider';
import type { PublicEventPage, RegisterAnswer } from '@/lib/events';

/**
 * The hosted event page's registration (M14-01): the M08 public form (consent boxes, honeypot,
 * start token) sent to the event's own endpoint. A place or a waitlist spot opens the ticket page;
 * an address that must be confirmed first (WD-89) says to check the inbox.
 */
export function EventRegistration(props: { event: PublicEventPage }) {
  const { t } = useI18n();
  const event = props.event;
  return (
    <PublicFormView
      form={event.form}
      submitUrl={`/api/v1/public/events/${encodeURIComponent(event.key)}/register`}
      renderDone={(raw) => {
        const answer = raw as RegisterAnswer | null;
        if (answer?.token) {
          window.location.assign(`/e/ticket/${encodeURIComponent(answer.token)}?lang=${event.language}`);
          return <p role="status">{t(answer.status === 'waitlisted' ? 'events.public.waitlisted' : 'events.public.registered')}</p>;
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
        confirmLabel={t('events.ticket.cancel')}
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
