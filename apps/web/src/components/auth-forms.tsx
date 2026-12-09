'use client';

import { Button, Icon, ReadOnlyField, TextField, TONE_ICONS } from '@whinora/whin-ui';
import { MktLogo } from '@whinora/whin-ui/mkt';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type FormEvent, type ReactNode, useEffect, useState } from 'react';
import { LanguageSwitch } from '@/components/language-switch';
import type { MessageKey } from '@/i18n/catalogue';
import { useI18n } from '@/i18n/i18n-provider';
import { isLocale, localeCookie } from '@/i18n/locale-basics';
import { api, type ApiProblem, fieldErrors } from '@/lib/api-client';
import { THEME_COOKIE } from '@/lib/appearance';
import { type RoleKey, roleLabelKey, safeNext, type SessionInfo } from '@/lib/session';

/** Passwords: as the API checks them (apps/api password.ts). */
export const MIN_PASSWORD_LENGTH = 10;
const CODE = /^\d{6}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
/** "Send a new code" is offered again after this many seconds. */
const RESEND_SECONDS = 30;

/** The handbook sign-in layout: brand-dark panel beside one card, the language switch on top. */
export function AuthLayout({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  return (
    <div className="signin-page">
      <aside className="signin-panel" aria-label={t('auth.panel.label')}>
        <MktLogo />
        <div className="signin-panel-text">
          <p className="display">{t('auth.panel.title')}</p>
          <p>{t('auth.panel.text')}</p>
        </div>
        <p className="signin-panel-foot">{t('auth.panel.foot')}</p>
      </aside>
      <main id="main" className="signin-main">
        <div className="signin-bar">
          <MktLogo brand className="signin-phone-logo" />
          <LanguageSwitch />
        </div>
        <section className="card signin-card">{children}</section>
      </main>
    </div>
  );
}

/** A form-level message: tone icon + words (never colour alone), announced. */
export function AuthMessage(props: { tone: 'error' | 'success' | 'info'; children: ReactNode }) {
  return (
    <p className={`signin-message tone-${props.tone}`} role={props.tone === 'error' ? 'alert' : 'status'}>
      <Icon name={TONE_ICONS[props.tone]} size={18} />
      <span>{props.children}</span>
    </p>
  );
}

/** Better Auth's answer codes, in the person's language. */
const SIGN_IN_PROBLEMS: Record<string, MessageKey> = {
  INVALID_EMAIL_OR_PASSWORD: 'auth.problem.wrongPassword',
  TOO_MANY_ATTEMPTS: 'auth.problem.tooManyAttempts',
  too_many_requests: 'auth.problem.tooManyAttempts',
  INVALID_CODE: 'auth.problem.wrongCode',
  OTP_HAS_EXPIRED: 'auth.problem.codeExpired',
  TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE: 'auth.problem.tooManyCodes',
  INVALID_TWO_FACTOR_COOKIE: 'auth.problem.startAgain',
  COMPANY_DISABLED: 'auth.problem.companyDisabled',
  network: 'auth.problem.network',
};

function problemKey(problem: ApiProblem): MessageKey {
  if (problem.status === 429) return 'auth.problem.tooManyAttempts';
  return SIGN_IN_PROBLEMS[problem.code] ?? 'auth.problem.unknown';
}

/** Step 1: email and password. A right password sends a code by email and opens step 2. */
export function SignInForm(props: { next?: string; email?: string; accepted?: string; reset?: boolean; signUp?: boolean }) {
  const { t } = useI18n();
  const router = useRouter();
  const [email, setEmail] = useState(props.email ?? '');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<{ email?: string; password?: string }>({});
  const [problem, setProblem] = useState<MessageKey | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const found = {
      email: !email.trim() ? t('auth.field.required') : EMAIL.test(email.trim()) ? undefined : t('auth.field.emailInvalid'),
      password: password ? undefined : t('auth.field.required'),
    };
    setErrors(found);
    setProblem(null);
    if (found.email || found.password) return;
    setBusy(true);
    const first = await api<{ twoFactorRedirect?: boolean }>('/auth/sign-in/email', {
      method: 'POST',
      body: { email: email.trim(), password },
    });
    if (!first.ok) {
      setProblem(problemKey(first.problem));
      setBusy(false);
      return;
    }
    // Every local sign-in has a second step: a 6-digit code by email.
    const sent = await api('/auth/two-factor/send-otp', { method: 'POST', body: {} });
    if (!sent.ok) {
      setProblem(problemKey(sent.problem));
      setBusy(false);
      return;
    }
    const next = safeNext(props.next);
    router.push(next === '/' ? '/sign-in/code' : `/sign-in/code?next=${encodeURIComponent(next)}`);
  }

  return (
    <form className="signin-form" noValidate onSubmit={(event) => void submit(event)}>
      <h1>{t('auth.signIn.title')}</h1>
      <p className="signin-sub">{t('auth.signIn.subtitle')}</p>
      {props.accepted && <AuthMessage tone="success">{t('auth.signIn.accepted', { company: props.accepted })}</AuthMessage>}
      {props.reset && <AuthMessage tone="success">{t('account.signIn.passwordReset')}</AuthMessage>}
      {problem && <AuthMessage tone="error">{t(problem)}</AuthMessage>}
      <TextField
        label={t('auth.field.email')}
        type="email"
        autoComplete="username"
        inputMode="email"
        dir="ltr"
        value={email}
        error={errors.email}
        onChange={(event) => setEmail(event.target.value)}
      />
      <TextField
        label={t('auth.field.password')}
        type="password"
        autoComplete="current-password"
        value={password}
        error={errors.password}
        onChange={(event) => setPassword(event.target.value)}
      />
      <Button type="submit" variant="primary" block loading={busy}>
        {t('auth.signIn.submit')}
      </Button>
      {/* M00-11: forgot password, and sign-up when it is switched on. */}
      <p className="signin-switch">
        <Link href="/forgot-password">{t('account.signIn.forgot')}</Link>
      </p>
      {props.signUp && (
        <p className="signin-switch">
          {t('account.signIn.noAccount')} <Link href="/sign-up">{t('account.signIn.create')}</Link>
        </p>
      )}
      <p className="signin-help">{t('auth.signIn.sso')}</p>
    </form>
  );
}

/** After signing in: the device's language and theme follow the person's saved ones. */
async function adoptPersonalSettings(): Promise<void> {
  const session = await api<SessionInfo>('/v1/session');
  if (!session.ok) return;
  const { language, theme } = session.data.user;
  if (isLocale(language)) document.cookie = localeCookie(language);
  document.cookie = `${THEME_COOKIE}=${theme}; path=/; max-age=${60 * 60 * 24 * 365}; samesite=lax`;
}

/** Step 2: the 6-digit code from the email (10 minutes, once, 5 tries). */
export function CodeForm(props: { next?: string }) {
  const { t } = useI18n();
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [problem, setProblem] = useState<MessageKey | null>(null);
  const [notice, setNotice] = useState<MessageKey | null>('auth.code.sent');
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(RESEND_SECONDS);

  useEffect(() => {
    if (wait <= 0) return;
    const timer = setTimeout(() => setWait((seconds) => seconds - 1), 1000);
    return () => clearTimeout(timer);
  }, [wait]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const entered = code.replace(/\s/g, '');
    setProblem(null);
    if (!CODE.test(entered)) {
      setError(t('auth.field.codeInvalid'));
      return;
    }
    setError(undefined);
    setBusy(true);
    const result = await api('/auth/two-factor/verify-otp', { method: 'POST', body: { code: entered } });
    if (!result.ok) {
      setProblem(problemKey(result.problem));
      setNotice(null);
      setBusy(false);
      return;
    }
    await adoptPersonalSettings();
    // A full load: the whole app opens in the person's language and theme.
    window.location.assign(safeNext(props.next));
  }

  async function resend() {
    setProblem(null);
    const result = await api('/auth/two-factor/send-otp', { method: 'POST', body: {} });
    if (result.ok) {
      setNotice('auth.code.resent');
      setCode('');
      setWait(RESEND_SECONDS);
    } else {
      setProblem(problemKey(result.problem));
    }
  }

  const mustStartAgain = problem === 'auth.problem.startAgain';
  return (
    <form className="signin-form" noValidate onSubmit={(event) => void submit(event)}>
      <h1>{t('auth.code.title')}</h1>
      <p className="signin-sub">{t('auth.code.subtitle')}</p>
      {notice && <AuthMessage tone="info">{t(notice)}</AuthMessage>}
      {problem && (
        <AuthMessage tone="error">
          {t(problem)}
          {mustStartAgain && (
            <>
              {' '}
              <Link href="/sign-in">{t('auth.code.startAgain')}</Link>
            </>
          )}
        </AuthMessage>
      )}
      <TextField
        label={t('auth.field.code')}
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={6}
        dir="ltr"
        className="signin-code"
        value={code}
        error={error}
        onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
      />
      <Button type="submit" variant="primary" block loading={busy}>
        {t('auth.code.submit')}
      </Button>
      <p className="signin-switch stacked">
        <Button variant="link" disabled={wait > 0} onClick={() => void resend()}>
          {wait > 0 ? t('auth.code.resendIn', { seconds: wait }) : t('auth.code.resend')}
        </Button>
        <Link href="/sign-in">{t('auth.code.back')}</Link>
      </p>
    </form>
  );
}

type Preview = { email: string; companyName: string; role: RoleKey; hasAccount: boolean };

const INVITE_PROBLEMS: Record<string, MessageKey> = {
  invitation_invalid: 'auth.invite.invalid',
  invitation_expired: 'auth.invite.expired',
  invitation_used: 'auth.invite.used',
};

/** Accepting an invitation: choose a name and password (or confirm yours), then sign in. */
export function AcceptInviteForm(props: { token: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const [preview, setPreview] = useState<Preview | null>(null);
  const [problem, setProblem] = useState<MessageKey | null>(null);
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!props.token) {
      setProblem('auth.invite.invalid');
      return;
    }
    void api<Preview>(`/v1/invitation?token=${encodeURIComponent(props.token)}`).then((result) => {
      if (result.ok) setPreview(result.data);
      else setProblem(INVITE_PROBLEMS[result.problem.code] ?? 'auth.problem.unknown');
    });
  }, [props.token]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!preview) return;
    const found: Record<string, string | undefined> = preview.hasAccount
      ? { password: password ? undefined : t('auth.field.required') }
      : {
          name: name.trim() ? undefined : t('auth.field.required'),
          password: password.length >= MIN_PASSWORD_LENGTH ? undefined : t('auth.field.passwordShort'),
          repeat: repeat === password ? undefined : t('auth.field.passwordMismatch'),
        };
    setErrors(found);
    setProblem(null);
    if (Object.values(found).some(Boolean)) return;
    setBusy(true);
    const result = await api('/v1/invitation/accept', {
      method: 'POST',
      body: { token: props.token, password, ...(preview.hasAccount ? {} : { name: name.trim() }) },
    });
    if (!result.ok) {
      setErrors(fieldErrors(result.problem));
      if (!result.problem.fields.length) setProblem(INVITE_PROBLEMS[result.problem.code] ?? 'auth.problem.unknown');
      setBusy(false);
      return;
    }
    const query = new URLSearchParams({ email: preview.email, accepted: preview.companyName });
    router.push(`/sign-in?${query.toString()}`);
  }

  if (!preview) {
    return (
      <div className="signin-form">
        <h1>{t('auth.invite.title')}</h1>
        {problem ? (
          <>
            <AuthMessage tone="error">{t(problem)}</AuthMessage>
            <p className="signin-switch">
              <Link href="/sign-in">{t('auth.invite.goSignIn')}</Link>
            </p>
          </>
        ) : (
          <p className="signin-sub">{t('auth.invite.loading')}</p>
        )}
      </div>
    );
  }

  return (
    <form className="signin-form" noValidate onSubmit={(event) => void submit(event)}>
      <h1>{t('auth.invite.title')}</h1>
      <p className="signin-sub">
        {t('auth.invite.subtitle', { company: preview.companyName, role: t(roleLabelKey(preview.role)) })}
      </p>
      {problem && <AuthMessage tone="error">{t(problem)}</AuthMessage>}
      <ReadOnlyField label={t('auth.field.email')} value={preview.email} ltr />
      {preview.hasAccount ? (
        <>
          <AuthMessage tone="info">{t('auth.invite.hasAccount')}</AuthMessage>
          <TextField
            label={t('auth.field.password')}
            type="password"
            autoComplete="current-password"
            value={password}
            error={errors.password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </>
      ) : (
        <>
          <TextField
            label={t('auth.field.name')}
            autoComplete="name"
            value={name}
            error={errors.name}
            onChange={(event) => setName(event.target.value)}
          />
          <TextField
            label={t('auth.field.newPassword')}
            type="password"
            autoComplete="new-password"
            // One line at a time: the rule, or the problem with it.
            help={errors.password ? undefined : t('auth.field.passwordHelp')}
            value={password}
            error={errors.password}
            onChange={(event) => setPassword(event.target.value)}
          />
          <TextField
            label={t('auth.field.repeatPassword')}
            type="password"
            autoComplete="new-password"
            value={repeat}
            error={errors.repeat}
            onChange={(event) => setRepeat(event.target.value)}
          />
        </>
      )}
      <Button type="submit" variant="primary" block loading={busy}>
        {t('auth.invite.submit')}
      </Button>
    </form>
  );
}
