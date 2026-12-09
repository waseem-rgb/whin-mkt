// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import { safeNext } from '@/lib/session';
import { AcceptInviteForm, AuthLayout, CodeForm, SignInForm } from './auth-forms';
import { WhinUiProviders } from './whin-ui-providers';

const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, refresh: vi.fn() }) }));

function renderIn(locale: Locale, children: React.ReactNode) {
  return render(
    <I18nProvider locale={locale} messages={MESSAGES[locale]}>
      <WhinUiProviders>{children}</WhinUiProviders>
    </I18nProvider>,
  );
}

function answer(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

describe('sign-in pages (M00-04)', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    push.mockClear();
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ['en', 'Sign in', 'Email', 'Password', 'Continue'],
    ['ar', 'تسجيل الدخول', 'البريد الإلكتروني', 'كلمة المرور', 'متابعة'],
    ['hi', 'साइन इन करें', 'ईमेल', 'पासवर्ड', 'आगे बढ़ें'],
  ] as const)('the sign-in form speaks %s', (locale, title, email, password, submit) => {
    renderIn(locale, <AuthLayout><SignInForm /></AuthLayout>);
    expect(screen.getByRole('heading', { level: 1, name: title })).toBeInTheDocument();
    expect(screen.getByLabelText(email)).toHaveAttribute('type', 'email');
    expect(screen.getByLabelText(password)).toHaveAttribute('type', 'password');
    expect(screen.getByRole('button', { name: submit })).toBeInTheDocument();
    // The language switch is on the sign-in page too.
    expect(screen.getByRole('button', { name: 'العربية' })).toBeInTheDocument();
  });

  it('checks the fields first, in the page language', () => {
    renderIn('hi', <SignInForm />);
    fireEvent.click(screen.getByRole('button', { name: 'आगे बढ़ें' }));
    expect(screen.getAllByText('यह फ़ील्ड आवश्यक है।')).toHaveLength(2);
    fireEvent.change(screen.getByLabelText('ईमेल'), { target: { value: 'not-an-email' } });
    fireEvent.click(screen.getByRole('button', { name: 'आगे बढ़ें' }));
    expect(screen.getByText('एक मान्य ईमेल पता दर्ज करें।')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('a right password sends the code and opens the code step; a wrong one says so', async () => {
    fetchMock.mockResolvedValueOnce(answer(401, { code: 'INVALID_EMAIL_OR_PASSWORD', message: 'Invalid' }));
    renderIn('en', <SignInForm next="/settings/brands" />);
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'owner@lotusretail.test' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'wrong-one' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The email or password is not right.');

    fetchMock.mockResolvedValueOnce(answer(200, { twoFactorRedirect: true })).mockResolvedValueOnce(answer(200, { status: true }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/sign-in/code?next=%2Fsettings%2Fbrands'));
    expect(fetchMock.mock.calls.map((call) => call[0])).toEqual(['/api/auth/sign-in/email', '/api/auth/sign-in/email', '/api/auth/two-factor/send-otp']);
  });

  it('the code form takes 6 digits and explains a wrong or expired code', async () => {
    renderIn('ar', <CodeForm />);
    expect(screen.getByRole('heading', { level: 1, name: 'أدخل الرمز' })).toBeInTheDocument();
    // Our alert region is for problems only; the "code sent" note is a polite status.
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getAllByRole('status').some((region) => region.textContent?.includes('أرسلنا إليك'))).toBe(true);
    expect(screen.getByText('أرسلنا إليك رمزًا من 6 أرقام بالبريد الإلكتروني.')).toBeInTheDocument();
    const field = screen.getByLabelText('الرمز المكوّن من 6 أرقام');
    expect(field).toHaveAttribute('autocomplete', 'one-time-code');
    fireEvent.change(field, { target: { value: '12a3' } });
    expect(field).toHaveValue('123');
    fireEvent.click(screen.getByRole('button', { name: 'تسجيل الدخول' }));
    expect(screen.getByText('أدخل الأرقام الستة من الرسالة.')).toBeInTheDocument();

    fetchMock.mockResolvedValueOnce(answer(401, { code: 'INVALID_CODE', message: 'Invalid code' }));
    fireEvent.change(field, { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'تسجيل الدخول' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('هذا الرمز غير صحيح.');
    fetchMock.mockResolvedValueOnce(answer(400, { code: 'OTP_HAS_EXPIRED', message: 'expired' }));
    fireEvent.click(screen.getByRole('button', { name: 'تسجيل الدخول' }));
    expect(await screen.findByText('انتهت صلاحية هذا الرمز. أرسل رمزًا جديدًا.')).toBeInTheDocument();
    // "Send a new code" waits 30 seconds after a code was sent.
    expect(screen.getByRole('button', { name: /إرسال رمز جديد بعد 30/ })).toBeDisabled();
  });

  it('the invitation page shows the company and role, and checks the new password', async () => {
    fetchMock.mockResolvedValueOnce(answer(200, { email: 'neha@lotusretail.test', companyName: 'Lotus Retail', role: 'marketing_manager', hasAccount: false }));
    renderIn('en', <AcceptInviteForm token="t" />);
    expect(await screen.findByText('You are invited to Lotus Retail as Marketing manager.')).toBeInTheDocument();
    expect(screen.getByText('At least 10 characters.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Choose a password'), { target: { value: 'short' } });
    fireEvent.click(screen.getByRole('button', { name: 'Join' }));
    expect(screen.getByText('This field is required.')).toBeInTheDocument();
    expect(screen.getByText('Use at least 10 characters.')).toBeInTheDocument();
    // One line under the password: the problem replaces the rule.
    expect(screen.queryByText('At least 10 characters.')).toBeNull();
    expect(screen.getByText('The two passwords are not the same.')).toBeInTheDocument();
  });

  it('an expired invitation says so', async () => {
    fetchMock.mockResolvedValueOnce(answer(410, { error: { code: 'invitation_expired', message: 'x', requestId: 'r' } }));
    renderIn('en', <AcceptInviteForm token="t" />);
    expect(await screen.findByRole('alert')).toHaveTextContent('This invitation has expired.');
  });

  it('after sign-in only a path on this site is followed', () => {
    expect(safeNext('/settings/users?x=1')).toBe('/settings/users?x=1');
    expect(safeNext('//evil.example')).toBe('/');
    expect(safeNext('https://evil.example')).toBe('/');
    expect(safeNext('/sign-in/code')).toBe('/');
    expect(safeNext(undefined)).toBe('/');
  });

  it('QA-03: a tab, newline or backslash cannot turn the next page into another site', () => {
    for (const next of ['/\t/evil.example', '/\n/evil.example', '/\r/evil.example/x', '/\\evil.example', '/%09/evil.example', '\t//evil.example', '/ /evil.example']) {
      const out = safeNext(next);
      expect(new URL(out, 'https://mkt.example').origin, JSON.stringify(next)).toBe('https://mkt.example');
    }
    expect(safeNext('/contacts?q=a b#top')).toBe('/contacts?q=a%20b#top');
    expect(safeNext('/\t/sign-in')).toBe('/');
  });
});
