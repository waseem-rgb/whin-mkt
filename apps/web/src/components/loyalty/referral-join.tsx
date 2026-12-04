'use client';

import { Button, CheckboxField, EmptyState, TextField } from '@whinora/whin-ui';
import { useState } from 'react';
import { useI18n } from '@/i18n/i18n-provider';
import { deviceId, type PublicReferralPage } from '@/lib/loyalty';

type Problem = { message: string; fields: Record<string, string> };

/** The friend's form on the referral page (M15-03): name, email, optional mobile, an unticked offers box. */
export function ReferralJoin(props: { code: string; page: PublicReferralPage }) {
  const { t } = useI18n();
  const [values, setValues] = useState({ firstName: '', lastName: '', email: '', phone: '', website: '' });
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const set = (key: keyof typeof values) => (event: { target: { value: string } }) => setValues({ ...values, [key]: event.target.value });

  async function join() {
    setBusy(true);
    setProblem(null);
    try {
      const response = await fetch(`/api/v1/public/referrals/${encodeURIComponent(props.code)}/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Accept-Language': props.page.language },
        body: JSON.stringify({ token: props.page.token, language: props.page.language, ...values, emailConsent: consent, device: deviceId(typeof window === 'undefined' ? null : window.localStorage) }),
        cache: 'no-store',
      });
      const body = (await response.json().catch(() => ({}))) as { error?: { message?: string; fields?: { field: string; message: string }[] } };
      if (response.ok) setDone(true);
      else setProblem({ message: body.error?.message ?? t('loyalty.public.failed'), fields: Object.fromEntries((body.error?.fields ?? []).map((field) => [field.field, field.message])) });
    } catch {
      setProblem({ message: t('loyalty.public.failed'), fields: {} });
    }
    setBusy(false);
  }

  if (done) return <EmptyState icon="success" title={t('loyalty.public.thanks')} />;
  return (
    <form
      className="public-form"
      onSubmit={(event) => {
        event.preventDefault();
        void join();
      }}
    >
      <h1>{t('loyalty.public.invited', { programme: props.page.programme })}</h1>
      <p>{t('loyalty.public.text', { points: props.page.friendPoints })}</p>
      <div className="loyalty-form">
        <TextField label={t('loyalty.public.firstName')} required autoComplete="given-name" value={values.firstName} error={problem?.fields.firstName} maxLength={80} onChange={set('firstName')} />
        <TextField label={t('loyalty.public.lastName')} autoComplete="family-name" value={values.lastName} error={problem?.fields.lastName} maxLength={80} onChange={set('lastName')} />
        <TextField label={t('loyalty.public.email')} required type="email" dir="ltr" autoComplete="email" value={values.email} error={problem?.fields.email} maxLength={254} onChange={set('email')} />
        <TextField label={t('loyalty.public.phone')} type="tel" dir="ltr" autoComplete="tel" value={values.phone} error={problem?.fields.phone} maxLength={30} onChange={set('phone')} />
      </div>
      {/* The honeypot: hidden from people, filled in by bots. */}
      <div className="public-form-trap" aria-hidden="true">
        <label>
          {t('forms.public.trap')}
          <input name="website" tabIndex={-1} autoComplete="off" value={values.website} onChange={set('website')} />
        </label>
      </div>
      <CheckboxField className="loyalty-consent" label={props.page.consentText} checked={consent} onChange={(event) => setConsent(event.target.checked)} />
      <p className="muted small">{t('loyalty.public.consentNote')}</p>
      {problem && !Object.keys(problem.fields).length && <p role="alert" className="public-form-notice">{problem.message}</p>}
      <Button type="submit" variant="primary" loading={busy}>
        {t('loyalty.public.join')}
      </Button>
    </form>
  );
}
