'use client';

import { Button, Card, SelectField, TextField } from '@whinora/whin-ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { AuthMessage, MIN_PASSWORD_LENGTH } from '@/components/auth-forms';
import type { MessageKey } from '@/i18n/catalogue';
import { useI18n } from '@/i18n/i18n-provider';
import { isLocale, localeCookie } from '@/i18n/locale-basics';
import { api, type ApiProblem, fieldErrors } from '@/lib/api-client';
import { THEME_COOKIE } from '@/lib/appearance';
import type { SessionInfo } from '@/lib/session';

// M00-11: company sign-up, forgot / reset password (sign-in layout) and change password (app).

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const CODE = /^\d{6}$/;

type Errors = Record<string, string | undefined>;
export type SignUpCountry = { code: string; name: Record<string, string> };

const PROBLEMS: Record<string, MessageKey> = {
  sign_up_code_wrong: 'account.problem.codeWrong',
  sign_up_code_expired: 'account.problem.codeExpired',
  sign_up_code_used_up: 'account.problem.codeUsedUp',
  reset_link_invalid: 'account.problem.linkInvalid',
  reset_link_expired: 'account.problem.linkExpired',
  reset_admin_use_cli: 'account.problem.adminUseCli',
  conflict: 'account.problem.emailTaken',
  too_many_requests: 'auth.problem.tooManyAttempts',
  network: 'auth.problem.network',
};

function problemKey(problem: ApiProblem): MessageKey {
  if (problem.status === 429) return 'auth.problem.tooManyAttempts';
  return PROBLEMS[problem.code] ?? 'auth.problem.unknown';
}

/** The new-password pair, checked as the API checks it. */
function newPasswordErrors(t: ReturnType<typeof useI18n>['t'], password: string, repeat: string): Errors {
  return {
    password: password.length >= MIN_PASSWORD_LENGTH ? undefined : t('auth.field.passwordShort'),
    repeat: repeat === password ? undefined : t('auth.field.passwordMismatch'),
  };
}

const hasErrors = (errors: Errors) => Object.values(errors).some(Boolean);

/** Step 1: the company and its owner. A code is emailed; nothing is created yet. */
/** Hosted test site: sign-up switched off by the platform admin. */
export function SignUpClosed() {
  const { t } = useI18n();
  return (
    <div className="signin-form">
      <h1>{t('account.signUp.closedTitle')}</h1>
      <AuthMessage tone="info">{t('account.signUp.closedText')}</AuthMessage>
      <Link href="/sign-in">{t('account.signUp.signIn')}</Link>
    </div>
  );
}

export function SignUpForm(props: { countries: SignUpCountry[] }) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const [form, setForm] = useState({ companyName: '', country: '', ownerName: '', email: '', password: '', repeat: '' });
  const [errors, setErrors] = useState<Errors>({});
  const [problem, setProblem] = useState<MessageKey | null>(null);
  const [busy, setBusy] = useState(false);
  // The honeypot (hosted test site): people never see or fill it; a bot that does creates nothing.
  const [trap, setTrap] = useState('');
  const set = (field: keyof typeof form, value: string) => setForm((current) => ({ ...current, [field]: value }));

  async function submit(event: FormEvent) {
    event.preventDefault();
    const required = (value: string) => (value.trim() ? undefined : t('auth.field.required'));
    const found: Errors = {
      companyName: required(form.companyName),
      country: required(form.country),
      ownerName: required(form.ownerName),
      email: !form.email.trim() ? t('auth.field.required') : EMAIL.test(form.email.trim()) ? undefined : t('auth.field.emailInvalid'),
      ...newPasswordErrors(t, form.password, form.repeat),
    };
    setErrors(found);
    setProblem(null);
    if (hasErrors(found)) return;
    setBusy(true);
    const result = await api<{ signUpId: string }>('/v1/sign-up', {
      method: 'POST',
      body: {
        companyName: form.companyName.trim(),
        country: form.country,
        ownerName: form.ownerName.trim(),
        email: form.email.trim(),
        password: form.password,
        ...(trap ? { website: trap } : {}),
      },
    });
    if (!result.ok) {
      setErrors(fieldErrors(result.problem));
      if (!result.problem.fields.length) setProblem(problemKey(result.problem));
      setBusy(false);
      return;
    }
    router.push(`/sign-up/confirm?id=${encodeURIComponent(result.data.signUpId)}`);
  }

  return (
    <form className="signin-form" noValidate onSubmit={(event) => void submit(event)}>
      <h1>{t('account.signUp.title')}</h1>
      <p className="signin-sub">{t('account.signUp.subtitle')}</p>
      {problem && <AuthMessage tone="error">{t(problem)}</AuthMessage>}
      <div className="signup-trap" aria-hidden="true">
        <input type="text" name="website" tabIndex={-1} autoComplete="off" value={trap} onChange={(event) => setTrap(event.target.value)} />
      </div>
      <TextField
        label={t('account.signUp.companyName')}
        help={errors.companyName ? undefined : t('account.signUp.companyNameHelp')}
        autoComplete="organization"
        maxLength={120}
        value={form.companyName}
        error={errors.companyName}
        onChange={(event) => set('companyName', event.target.value)}
      />
      <SelectField
        label={t('account.signUp.country')}
        help={errors.country ? undefined : t('account.signUp.countryHelp')}
        placeholder={t('account.signUp.countryChoose')}
        value={form.country}
        error={errors.country}
        options={props.countries.map((country) => ({ value: country.code, label: country.name[locale] ?? country.name.en ?? country.code }))}
        onChange={(event) => set('country', event.target.value)}
      />
      <TextField
        label={t('account.signUp.ownerName')}
        autoComplete="name"
        maxLength={120}
        value={form.ownerName}
        error={errors.ownerName}
        onChange={(event) => set('ownerName', event.target.value)}
      />
      <TextField
        label={t('account.signUp.email')}
        type="email"
        autoComplete="email"
        inputMode="email"
        dir="ltr"
        value={form.email}
        error={errors.email}
        onChange={(event) => set('email', event.target.value)}
      />
      <TextField
        label={t('auth.field.newPassword')}
        type="password"
        autoComplete="new-password"
        help={errors.password ? undefined : t('auth.field.passwordHelp')}
        value={form.password}
        error={errors.password}
        onChange={(event) => set('password', event.target.value)}
      />
      <TextField
        label={t('auth.field.repeatPassword')}
        type="password"
        autoComplete="new-password"
        value={form.repeat}
        error={errors.repeat}
        onChange={(event) => set('repeat', event.target.value)}
      />
      <Button type="submit" variant="primary" block loading={busy}>
        {t('account.signUp.submit')}
      </Button>
      <p className="signin-switch">
        {t('account.signUp.haveAccount')} <Link href="/sign-in">{t('account.signUp.signIn')}</Link>
      </p>
    </form>
  );
}

/** After the company exists: the device's language and theme follow the person's saved ones. */
async function adoptPersonalSettings(): Promise<void> {
  const session = await api<SessionInfo>('/v1/session');
  if (!session.ok) return;
  const { language, theme } = session.data.user;
  if (isLocale(language)) document.cookie = localeCookie(language);
  document.cookie = `${THEME_COOKIE}=${theme}; path=/; max-age=${60 * 60 * 24 * 365}; samesite=lax`;
}

/** Step 2: the emailed code creates the company and signs the owner in. */
export function SignUpConfirmForm(props: { signUpId: string }) {
  const { t } = useI18n();
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [problem, setProblem] = useState<MessageKey | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setProblem(null);
    if (!CODE.test(code)) {
      setError(t('auth.field.codeInvalid'));
      return;
    }
    setError(undefined);
    setBusy(true);
    const result = await api('/v1/sign-up/confirm', { method: 'POST', body: { signUpId: props.signUpId, code } });
    if (!result.ok) {
      setProblem(problemKey(result.problem));
      setBusy(false);
      return;
    }
    await adoptPersonalSettings();
    window.location.assign('/');
  }

  const startAgain = problem === 'account.problem.codeExpired' || problem === 'account.problem.codeUsedUp';
  return (
    <form className="signin-form" noValidate onSubmit={(event) => void submit(event)}>
      <h1>{t('account.confirm.title')}</h1>
      <p className="signin-sub">{t('account.confirm.subtitle')}</p>
      <AuthMessage tone="info">{t('account.confirm.existing')}</AuthMessage>
      {problem && <AuthMessage tone="error">{t(problem)}</AuthMessage>}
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
      <Button type="submit" variant="primary" block loading={busy} disabled={startAgain}>
        {t('account.confirm.submit')}
      </Button>
      <p className="signin-switch">
        <Link href="/sign-up">{t('account.confirm.startAgain')}</Link>
      </p>
    </form>
  );
}

/** Forgot password: the same answer whether or not the email has an account. */
export function ForgotPasswordForm() {
  const { t } = useI18n();
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [problem, setProblem] = useState<MessageKey | null>(null);
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const found = !email.trim() ? t('auth.field.required') : EMAIL.test(email.trim()) ? undefined : t('auth.field.emailInvalid');
    setError(found);
    setProblem(null);
    if (found) return;
    setBusy(true);
    const result = await api('/v1/password/forgot', { method: 'POST', body: { email: email.trim() } });
    setBusy(false);
    if (result.ok) setSent(true);
    else setProblem(problemKey(result.problem));
  }

  return (
    <form className="signin-form" noValidate onSubmit={(event) => void submit(event)}>
      <h1>{t('account.forgot.title')}</h1>
      <p className="signin-sub">{t('account.forgot.subtitle')}</p>
      {sent && <AuthMessage tone="success">{t('account.forgot.sent')}</AuthMessage>}
      {problem && <AuthMessage tone="error">{t(problem)}</AuthMessage>}
      <TextField
        label={t('auth.field.email')}
        type="email"
        autoComplete="username"
        inputMode="email"
        dir="ltr"
        value={email}
        error={error}
        onChange={(event) => setEmail(event.target.value)}
      />
      <Button type="submit" variant="primary" block loading={busy}>
        {t('account.forgot.submit')}
      </Button>
      <p className="signin-switch">
        <Link href="/sign-in">{t('account.forgot.back')}</Link>
      </p>
    </form>
  );
}

/** The emailed link: a new password; then every session is signed out and the person signs in. */
export function ResetPasswordForm(props: { token: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  // A platform admin's reset also needs their authenticator code (the API asks for it).
  const [needsTotp, setNeedsTotp] = useState(false);
  const [totpCode, setTotpCode] = useState('');
  const [errors, setErrors] = useState<Errors>({});
  const [problem, setProblem] = useState<MessageKey | null>(props.token ? null : 'account.problem.linkInvalid');
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const found = newPasswordErrors(t, password, repeat);
    setErrors(found);
    setProblem(null);
    if (hasErrors(found)) return;
    setBusy(true);
    const result = await api('/v1/password/reset', { method: 'POST', body: { token: props.token, password, ...(needsTotp ? { totpCode } : {}) } });
    if (!result.ok) {
      if (result.problem.code === 'reset_totp_required') {
        setNeedsTotp(true);
        // The first time the field appears it needs no error, just its help text.
        setErrors(needsTotp ? fieldErrors(result.problem) : {});
        setBusy(false);
        return;
      }
      setErrors(fieldErrors(result.problem));
      if (!result.problem.fields.length) setProblem(problemKey(result.problem));
      setBusy(false);
      return;
    }
    router.push('/sign-in?reset=1');
  }

  const badLink = problem === 'account.problem.linkInvalid' || problem === 'account.problem.linkExpired';
  return (
    <form className="signin-form" noValidate onSubmit={(event) => void submit(event)}>
      <h1>{t('account.reset.title')}</h1>
      <p className="signin-sub">{t('account.reset.subtitle')}</p>
      {problem && (
        <AuthMessage tone="error">
          {t(problem)}
          {badLink && (
            <>
              {' '}
              <Link href="/forgot-password">{t('account.reset.newLink')}</Link>
            </>
          )}
        </AuthMessage>
      )}
      <TextField
        label={t('auth.field.newPassword')}
        type="password"
        autoComplete="new-password"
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
      {needsTotp && (
        <TextField
          label={t('account.reset.totp')}
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          help={errors.totpCode ? undefined : t('account.reset.totpHelp')}
          value={totpCode}
          error={errors.totpCode}
          onChange={(event) => setTotpCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
        />
      )}
      <Button type="submit" variant="primary" block loading={busy}>
        {t('account.reset.submit')}
      </Button>
      <p className="signin-switch">
        <Link href="/sign-in">{t('account.forgot.back')}</Link>
      </p>
    </form>
  );
}

/** A signed-in person's own password (avatar menu → Change password). */
export function ChangePasswordForm() {
  const { t } = useI18n();
  const [form, setForm] = useState({ current: '', password: '', repeat: '' });
  const [errors, setErrors] = useState<Errors>({});
  const [problem, setProblem] = useState<MessageKey | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const set = (field: keyof typeof form, value: string) => setForm((current) => ({ ...current, [field]: value }));

  async function submit(event: FormEvent) {
    event.preventDefault();
    const found: Errors = { current: form.current ? undefined : t('auth.field.required'), ...newPasswordErrors(t, form.password, form.repeat) };
    setErrors(found);
    setProblem(null);
    setDone(false);
    if (hasErrors(found)) return;
    setBusy(true);
    const result = await api('/v1/me/password', { method: 'PUT', body: { currentPassword: form.current, newPassword: form.password } });
    setBusy(false);
    if (!result.ok) {
      const fields = fieldErrors(result.problem);
      setErrors({ current: fields.currentPassword, password: fields.newPassword });
      if (!result.problem.fields.length) setProblem(problemKey(result.problem));
      return;
    }
    setForm({ current: '', password: '', repeat: '' });
    setDone(true);
  }

  return (
    <form className="account-password" noValidate onSubmit={(event) => void submit(event)}>
      <Card title={t('account.change.cardTitle')} icon="lock">
        <div className="account-fields">
        <p className="muted">{t('account.change.subtitle')}</p>
        {done && <AuthMessage tone="success">{t('account.change.done')}</AuthMessage>}
        {problem && <AuthMessage tone="error">{t(problem)}</AuthMessage>}
        <TextField
          label={t('account.change.current')}
          type="password"
          autoComplete="current-password"
          value={form.current}
          error={errors.current}
          onChange={(event) => set('current', event.target.value)}
        />
        <TextField
          label={t('account.change.new')}
          type="password"
          autoComplete="new-password"
          help={errors.password ? undefined : t('auth.field.passwordHelp')}
          value={form.password}
          error={errors.password}
          onChange={(event) => set('password', event.target.value)}
        />
        <TextField
          label={t('account.change.repeat')}
          type="password"
          autoComplete="new-password"
          value={form.repeat}
          error={errors.repeat}
          onChange={(event) => set('repeat', event.target.value)}
        />
        <div>
          <Button type="submit" variant="primary" loading={busy}>
            {t('account.change.submit')}
          </Button>
        </div>
        </div>
      </Card>
    </form>
  );
}
