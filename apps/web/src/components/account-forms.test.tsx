// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import { isPublicPage } from '@/lib/session';
import { ChangePasswordForm, ForgotPasswordForm, ResetPasswordForm, SignUpConfirmForm, SignUpForm } from './account-forms';
import { SignInForm } from './auth-forms';
import { WhinUiProviders } from './whin-ui-providers';

const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, refresh: vi.fn() }) }));

const COUNTRIES = [
  { code: 'IN', name: { en: 'India', ar: 'الهند', hi: 'भारत' } },
  { code: 'AE', name: { en: 'United Arab Emirates', ar: 'الإمارات العربية المتحدة', hi: 'संयुक्त अरब अमीरात' } },
];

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

describe('sign-up and password pages (M00-11)', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    push.mockClear();
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it.each(['en', 'ar', 'hi'] as const)('every page speaks %s', (locale) => {
    const m = MESSAGES[locale];
    const { unmount } = renderIn(locale, <SignUpForm countries={COUNTRIES} />);
    expect(screen.getByRole('heading', { level: 1, name: m['account.signUp.title'] })).toBeInTheDocument();
    expect(screen.getByLabelText(m['account.signUp.companyName'])).toBeInTheDocument();
    expect(screen.getByRole('option', { name: COUNTRIES[0]!.name[locale] })).toBeInTheDocument();
    unmount();
    for (const [form, title] of [
      [<SignUpConfirmForm key="c" signUpId="x" />, m['account.confirm.title']],
      [<ForgotPasswordForm key="f" />, m['account.forgot.title']],
      [<ResetPasswordForm key="r" token="t" />, m['account.reset.title']],
    ] as const) {
      const view = renderIn(locale, form);
      expect(screen.getByRole('heading', { level: 1, name: title })).toBeInTheDocument();
      view.unmount();
    }
    renderIn(locale, <ChangePasswordForm />);
    expect(screen.getByLabelText(m['account.change.current'])).toHaveAttribute('type', 'password');
  });

  it('sign-up checks the fields, then sends them and opens the code step', async () => {
    renderIn('en', <SignUpForm countries={COUNTRIES} />);
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(screen.getAllByText('This field is required.').length).toBeGreaterThanOrEqual(4);
    expect(fetchMock).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('Company name'), { target: { value: 'Saffron Studio' } });
    fireEvent.change(screen.getByLabelText('Country'), { target: { value: 'IN' } });
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Meera Iyer' } });
    fireEvent.change(screen.getByLabelText('Work email'), { target: { value: 'meera@saffron.test' } });
    fireEvent.change(screen.getByLabelText('Choose a password'), { target: { value: 'Long-Enough-1' } });
    fireEvent.change(screen.getByLabelText('Repeat the password'), { target: { value: 'Long-Enough-1' } });
    fetchMock.mockResolvedValueOnce(answer(202, { signUpId: 'abc' }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/sign-up/confirm?id=abc'));
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body as string)).toEqual({
      companyName: 'Saffron Studio',
      country: 'IN',
      ownerName: 'Meera Iyer',
      email: 'meera@saffron.test',
      password: 'Long-Enough-1',
    });
  });

  it('a wrong sign-up code is explained', async () => {
    renderIn('en', <SignUpConfirmForm signUpId="abc" />);
    fireEvent.change(screen.getByLabelText('6-digit code'), { target: { value: '123456' } });
    fetchMock.mockResolvedValueOnce(answer(400, { error: { code: 'sign_up_code_wrong', message: 'x', fields: [] } }));
    fireEvent.click(screen.getByRole('button', { name: 'Create my company' }));
    expect(await screen.findByText(MESSAGES.en['account.problem.codeWrong'])).toBeInTheDocument();
  });

  it('forgot password always shows the same "if this email has an account" answer', async () => {
    renderIn('en', <ForgotPasswordForm />);
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'nobody@example.test' } });
    fetchMock.mockResolvedValueOnce(answer(202, {}));
    fireEvent.click(screen.getByRole('button', { name: 'Email me a link' }));
    expect(await screen.findByText(MESSAGES.en['account.forgot.sent'])).toBeInTheDocument();
  });

  it('a used reset link offers a new one; a good reset goes to sign-in', async () => {
    renderIn('en', <ResetPasswordForm token="tok" />);
    fireEvent.change(screen.getByLabelText('Choose a password'), { target: { value: 'Long-Enough-1' } });
    fireEvent.change(screen.getByLabelText('Repeat the password'), { target: { value: 'Long-Enough-1' } });
    fetchMock.mockResolvedValueOnce(answer(400, { error: { code: 'reset_link_invalid', message: 'x', fields: [] } }));
    fireEvent.click(screen.getByRole('button', { name: 'Save new password' }));
    expect(await screen.findByRole('link', { name: 'Ask for a new link' })).toHaveAttribute('href', '/forgot-password');
    fetchMock.mockResolvedValueOnce(answer(200, {}));
    fireEvent.click(screen.getByRole('button', { name: 'Save new password' }));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/sign-in?reset=1'));
  });

  it('change password shows a wrong current password under its field', async () => {
    renderIn('en', <ChangePasswordForm />);
    fireEvent.change(screen.getByLabelText('Current password'), { target: { value: 'old-one' } });
    fireEvent.change(screen.getByLabelText('New password'), { target: { value: 'Long-Enough-1' } });
    fireEvent.change(screen.getByLabelText('Repeat the new password'), { target: { value: 'Long-Enough-1' } });
    fetchMock.mockResolvedValueOnce(
      answer(400, { error: { code: 'validation_failed', message: 'x', fields: [{ field: 'currentPassword', code: 'wrong_password', message: 'This password is not right.' }] } }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Change password' }));
    expect(await screen.findByText('This password is not right.')).toBeInTheDocument();
    fetchMock.mockResolvedValueOnce(answer(200, {}));
    fireEvent.click(screen.getByRole('button', { name: 'Change password' }));
    expect(await screen.findByText(MESSAGES.en['account.change.done'])).toBeInTheDocument();
  });

  it('sign-in offers "Forgot password?" always and "Create an account" only when sign-up is on', () => {
    const view = renderIn('en', <SignInForm signUp />);
    expect(screen.getByRole('link', { name: 'Forgot password?' })).toHaveAttribute('href', '/forgot-password');
    expect(screen.getByRole('link', { name: 'Create an account' })).toHaveAttribute('href', '/sign-up');
    view.unmount();
    renderIn('en', <SignInForm />);
    expect(screen.queryByRole('link', { name: 'Create an account' })).toBeNull();
  });

  it('the new pages open without a session', () => {
    for (const page of ['/sign-up', '/sign-up/confirm', '/forgot-password', '/reset-password']) expect(isPublicPage(page)).toBe(true);
    expect(isPublicPage('/account/password')).toBe(false);
  });
});
