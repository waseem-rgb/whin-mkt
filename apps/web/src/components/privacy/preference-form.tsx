'use client';

import { Button, Card, CheckboxField, Modal, StatusChip } from '@whinora/whin-ui';
import Link from 'next/link';
import { useState } from 'react';
import { useI18n } from '@/i18n/i18n-provider';
import { LANGUAGE_NAMES, LOCALES } from '@/i18n/locale-basics';
import { type Purpose, purposeKey } from '@/lib/contacts';
import type { PreferencePage } from '@/lib/privacy';

/** Calls the public API (no sign-in) from the person's browser: same origin, JSON. */
async function post<T>(path: string, body: unknown): Promise<{ ok: boolean; data?: T; message?: string }> {
  try {
    const response = await fetch(`/api${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), cache: 'no-store' });
    const data = await response.json().catch(() => null);
    return response.ok ? { ok: true, data } : { ok: false, message: data?.error?.message };
  } catch {
    return { ok: false };
  }
}

/** The hosted preference centre (M01-08): one switch per purpose, unsubscribe from all, rights requests. */
export function PreferenceForm(props: { token: string; page: PreferencePage }) {
  const { t } = useI18n();
  const [page, setPage] = useState(props.page);
  const [wanted, setWanted] = useState<Record<Purpose, boolean>>(() => Object.fromEntries(props.page.purposes.map((item) => [item.purpose, item.status === 'given'])) as Record<Purpose, boolean>);
  const [message, setMessage] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function save(body: unknown) {
    setBusy(true);
    const result = await post<PreferencePage>(`/v1/public/preferences/${props.token}`, { ...(body as object), language: page.language });
    setBusy(false);
    if (!result.ok || !result.data) {
      setMessage({ tone: 'error', text: result.message || t('preferences.failed') });
      return;
    }
    setPage(result.data);
    setWanted(Object.fromEntries(result.data.purposes.map((item) => [item.purpose, item.status === 'given'])) as Record<Purpose, boolean>);
    setMessage({ tone: 'success', text: t('preferences.saved') });
  }

  const [asking, setAsking] = useState<'access' | 'erasure' | null>(null);
  const sender = page.brand.name || page.companyName;

  /** M01 system test MF-4: asked only after the confirm step; the request then waits for the emailed confirmation. */
  async function ask(type: 'access' | 'erasure') {
    setBusy(true);
    const result = await post<{ status: 'awaiting_confirmation' | 'needs_identity_check' | 'already_open' }>(`/v1/public/preferences/${props.token}/requests`, { type });
    setBusy(false);
    setAsking(null);
    if (!result.ok || !result.data) {
      setMessage({ tone: 'error', text: result.message || t('preferences.failed') });
      return;
    }
    const text =
      result.data.status === 'awaiting_confirmation'
        ? t('preferences.awaitingConfirmation', { email: page.maskedEmail ?? '' })
        : result.data.status === 'needs_identity_check'
          ? t('preferences.needsIdentityCheck', { brand: sender })
          : t('preferences.alreadyOpen');
    setMessage({ tone: 'success', text });
  }

  return (
    <Card className="preference-card">
      <header className="notice-head">
        <p className="muted">{sender}</p>
        <h1>{t('preferences.title')}</h1>
        <p>{page.greetingName ? t('preferences.hello', { name: page.greetingName }) : t('preferences.helloNoName')}</p>
        {page.maskedEmail && (
          <p className="muted small">
            {t('preferences.forAddress')} <bdi dir="ltr">{page.maskedEmail}</bdi>
          </p>
        )}
      </header>
      <fieldset className="preference-list" disabled={busy}>
        <legend>{t('preferences.choose')}</legend>
        {page.purposes.map((item) => (
          <div className="preference-row" key={item.purpose}>
            <CheckboxField label={t(purposeKey(item.purpose))} checked={wanted[item.purpose]} onChange={(event) => setWanted({ ...wanted, [item.purpose]: event.target.checked })} />
            {item.status === 'objected' && <StatusChip tone="neutral">{t('preferences.objected')}</StatusChip>}
          </div>
        ))}
      </fieldset>
      {message && (
        <p className={message.tone === 'error' ? 'preference-error' : 'preference-ok'} role="status">
          {message.text}
        </p>
      )}
      <div className="import-actions">
        <Button variant="primary" disabled={busy} onClick={() => save({ purposes: wanted })}>
          {t('preferences.save')}
        </Button>
        <Button disabled={busy} onClick={() => save({ unsubscribeAll: true })}>
          {t('preferences.unsubscribeAll')}
        </Button>
      </div>
      <section className="preference-rights">
        <h2>{t('preferences.rightsTitle')}</h2>
        <p className="muted small">{t('preferences.rightsText')}</p>
        <div className="import-actions">
          <Button disabled={busy} onClick={() => setAsking('access')}>
            {t('preferences.requestAccess')}
          </Button>
          <Button disabled={busy} onClick={() => setAsking('erasure')}>
            {t('preferences.requestErasure')}
          </Button>
        </div>
      </section>
      <Modal
        open={asking !== null}
        onClose={() => setAsking(null)}
        title={t(asking === 'erasure' ? 'preferences.askErasureTitle' : 'preferences.askAccessTitle')}
        footer={
          <>
            <Button onClick={() => setAsking(null)}>{t('preferences.cancel')}</Button>
            <Button variant={asking === 'erasure' ? 'danger' : 'primary'} loading={busy} onClick={() => asking && void ask(asking)}>
              {t('preferences.askSend')}
            </Button>
          </>
        }
      >
        <p>{page.maskedEmail ? t('preferences.askEmailText', { email: page.maskedEmail }) : t('preferences.askNoEmailText', { brand: sender })}</p>
        {asking === 'erasure' && <p>{t('preferences.askErasureNote', { brand: sender })}</p>}
      </Modal>
      <nav className="notice-languages" aria-label={t('preferences.language')}>
        {page.noticeUrl && <Link href={page.noticeUrl}>{t('preferences.notice')}</Link>}
        {LOCALES.filter((language) => language !== page.language).map((language) => (
          <Link key={language} href={`/preferences/${props.token}?lang=${language}`} lang={language} hrefLang={language}>
            {LANGUAGE_NAMES[language]}
          </Link>
        ))}
      </nav>
    </Card>
  );
}

/** /unsubscribe/<token>: one button that withdraws email consent (the same as the one-click POST). */
export function UnsubscribeButton(props: { token: string }) {
  const { t } = useI18n();
  const [state, setState] = useState<'idle' | 'busy' | 'done' | 'error'>('idle');
  return state === 'done' ? (
    <p className="preference-ok" role="status">
      {t('preferences.unsubscribed')}
    </p>
  ) : (
    <>
      {state === 'error' && <p className="preference-error">{t('preferences.failed')}</p>}
      <Button
        variant="primary"
        disabled={state === 'busy'}
        onClick={async () => {
          setState('busy');
          const result = await post(`/v1/public/preferences/${props.token}`, { purposes: { email: false } });
          setState(result.ok ? 'done' : 'error');
        }}
      >
        {t('preferences.unsubscribeEmail')}
      </Button>
    </>
  );
}

/** /preferences/confirm/<token> (M01 system test MF-4): the person confirms a request made from their preference link. */
export function ConfirmRequestButton(props: { token: string }) {
  const { t } = useI18n();
  const [state, setState] = useState<{ step: 'idle' | 'busy' | 'done' | 'error'; text?: string }>({ step: 'idle' });
  return state.step === 'done' ? (
    <p className="preference-ok" role="status">
      {state.text}
    </p>
  ) : (
    <>
      {state.step === 'error' && (
        <p className="preference-error" role="alert">
          {state.text}
        </p>
      )}
      <div className="import-actions">
        <Button
          variant="primary"
          disabled={state.step === 'busy'}
          onClick={async () => {
            setState({ step: 'busy' });
            const result = await post<{ type: 'access' | 'erasure' }>(`/v1/public/privacy-confirm/${props.token}`, {});
            setState(
              result.ok && result.data
                ? { step: 'done', text: t(result.data.type === 'erasure' ? 'preferences.confirmedErasure' : 'preferences.confirmedAccess') }
                : { step: 'error', text: result.message || t('preferences.failed') },
            );
          }}
        >
          {t('preferences.confirmButton')}
        </Button>
      </div>
    </>
  );
}
