'use client';

import { Button, Card, CheckboxField, SupportBanner, TextField } from '@whinora/whin-ui';
import { useEffect, useState } from 'react';
import { useI18n } from '@/i18n/i18n-provider';
import type { PushPrompt } from '@/lib/push';

type Subscription = { endpoint: string; keys: { p256dh: string; auth: string } };
const STORE = 'whinmkt-push-subscription';

const b64u = (bytes: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

/**
 * On this computer the brand's push service is the mock: the browser's keys are made here with
 * WebCrypto (a P-256 key pair and a 16-byte auth secret) and the address points at the mock push
 * service, so no real push service is contacted. The private key never leaves this page.
 */
async function mockSubscription(): Promise<Subscription> {
  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const raw = await crypto.subtle.exportKey('raw', pair.publicKey);
  const auth = crypto.getRandomValues(new Uint8Array(16));
  const id = b64u(crypto.getRandomValues(new Uint8Array(12)));
  return { endpoint: `https://push.mock.example/browser/${id}`, keys: { p256dh: b64u(raw), auth: b64u(auth) } };
}

async function post(path: string, body: unknown): Promise<{ ok: boolean; message?: string; data?: Record<string, unknown> }> {
  try {
    const response = await fetch(`/api${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), cache: 'no-store' });
    if (response.ok) return { ok: true, data: ((await response.json().catch(() => null)) as Record<string, unknown> | null) ?? {} };
    const answer = (await response.json().catch(() => null)) as { error?: { message?: string } } | null;
    return { ok: false, message: answer?.error?.message };
  } catch {
    return { ok: false };
  }
}

/** The brand's subscribe prompt (M07-07, WD-58): asks first, then the email; consent goes to the ledger. */
export function PushPromptForm(props: { siteKey: string; prompt: PushPrompt }) {
  const { t } = useI18n();
  const [step, setStep] = useState<'ask' | 'details' | 'done' | 'declined' | 'unsubscribed'>('ask');
  const [email, setEmail] = useState('');
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState<string | null>(null);
  useEffect(() => {
    setSaved(window.localStorage.getItem(`${STORE}:${props.siteKey}`));
  }, [props.siteKey]);

  async function subscribe() {
    setBusy(true);
    setError('');
    const subscription = await mockSubscription();
    const result = await post(`/v1/public/push/${props.siteKey}/subscribe`, { email, language: props.prompt.language, consent: agree, subscription, page: window.location.href.split('?')[0] });
    setBusy(false);
    if (!result.ok) {
      setError(result.message ?? t('push.prompt.failed'));
      return;
    }
    window.localStorage.setItem(`${STORE}:${props.siteKey}`, subscription.endpoint);
    setSaved(subscription.endpoint);
    setStep('done');
  }

  async function unsubscribe() {
    if (!saved) return;
    setBusy(true);
    const result = await post(`/v1/public/push/${props.siteKey}/unsubscribe`, { endpoint: saved });
    setBusy(false);
    if (!result.ok) {
      setError(result.message ?? t('push.prompt.failed'));
      return;
    }
    window.localStorage.removeItem(`${STORE}:${props.siteKey}`);
    setSaved(null);
    setStep('unsubscribed');
  }

  return (
    <Card title={props.prompt.title} titleAs="h2">
      {step === 'ask' && (
        <div className="push-prompt">
          <p>{props.prompt.text}</p>
          <div className="push-prompt-actions">
            <Button variant="tertiary" onClick={() => setStep('declined')}>
              {t('push.prompt.no')}
            </Button>
            <Button variant="primary" icon="bell" onClick={() => setStep('details')}>
              {t('push.prompt.yes')}
            </Button>
          </div>
          {saved && (
            <p className="push-prompt-muted">
              {t('push.prompt.already')}{' '}
              <Button variant="link" loading={busy} onClick={() => void unsubscribe()}>
                {t('push.prompt.unsubscribe')}
              </Button>
            </p>
          )}
        </div>
      )}
      {step === 'details' && (
        <form
          className="push-prompt"
          onSubmit={(event) => {
            event.preventDefault();
            void subscribe();
          }}
        >
          <TextField label={t('push.prompt.email')} help={t('push.prompt.emailHint')} type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} dir="ltr" />
          <CheckboxField label={t('push.prompt.agree', { brand: props.prompt.brand })} checked={agree} onChange={(e) => setAgree(e.target.checked)} />
          {props.prompt.mode === 'mock' && <SupportBanner tone="info" icon="info" title={t('push.prompt.mockTitle')} text={t('push.prompt.mockText')} />}
          {error && (
            <p className="push-prompt-error" role="alert">
              {error}
            </p>
          )}
          <div className="push-prompt-actions">
            <Button variant="tertiary" onClick={() => setStep('ask')}>
              {t('push.prompt.back')}
            </Button>
            <Button variant="primary" type="submit" loading={busy} disabled={!agree || !email.trim()}>
              {t('push.prompt.subscribe')}
            </Button>
          </div>
        </form>
      )}
      {step === 'done' && (
        <div className="push-prompt">
          <p>{t('push.prompt.done', { brand: props.prompt.brand })}</p>
          <Button variant="link" loading={busy} onClick={() => void unsubscribe()}>
            {t('push.prompt.unsubscribe')}
          </Button>
        </div>
      )}
      {step === 'declined' && <p>{t('push.prompt.declined')}</p>}
      {step === 'unsubscribed' && <p>{t('push.prompt.unsubscribed', { brand: props.prompt.brand })}</p>}
      <p className="push-prompt-muted">{t('push.prompt.footer', { company: props.prompt.company })}</p>
    </Card>
  );
}

/**
 * MF-2 (double opt-in): the page the confirmation email links to. Opening it changes nothing (mail
 * scanners open links); the person presses Confirm.
 */
export function PushConfirmButton(props: { token: string }) {
  const { t } = useI18n();
  const [state, setState] = useState<{ step: 'idle' | 'busy' | 'done' | 'error'; text?: string }>({ step: 'idle' });
  if (state.step === 'done') return <p role="status">{state.text}</p>;
  return (
    <div className="push-prompt">
      {state.step === 'error' && (
        <p className="push-prompt-error" role="alert">
          {state.text}
        </p>
      )}
      <div className="push-prompt-actions">
        <Button
          variant="primary"
          icon="bell"
          loading={state.step === 'busy'}
          onClick={async () => {
            setState({ step: 'busy' });
            const result = await post(`/v1/public/push-confirm/${encodeURIComponent(props.token)}`, {});
            setState(result.ok ? { step: 'done', text: t('push.confirm.done', { brand: String(result.data?.brand ?? '') }) } : { step: 'error', text: result.message || t('push.confirm.failed') });
          }}
        >
          {t('push.confirm.button')}
        </Button>
      </div>
    </div>
  );
}
