// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import { LanguageSwitch } from './language-switch';

const refresh = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));

describe('language switch (M00-06)', () => {
  beforeEach(() => {
    refresh.mockClear();
    document.cookie = 'whinmkt-locale=; max-age=0; path=/';
  });

  it('offers each language in its own words, with the current one pressed', () => {
    render(
      <I18nProvider locale="ar" messages={MESSAGES.ar}>
        <LanguageSwitch />
      </I18nProvider>,
    );
    expect(screen.getByRole('group', { name: 'اللغة' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'العربية' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'English' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: 'हिन्दी' })).toBeInTheDocument();
  });

  it('remembers the choice on this device and redraws the page', () => {
    render(
      <I18nProvider locale="en" messages={MESSAGES.en}>
        <LanguageSwitch />
      </I18nProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'हिन्दी' }));
    expect(document.cookie).toContain('whinmkt-locale=hi');
    expect(refresh).toHaveBeenCalledOnce();
  });

  it('signed in, the choice is also saved on the person before the page is redrawn (M00-04)', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    render(
      <I18nProvider locale="en" messages={MESSAGES.en}>
        <LanguageSwitch save />
      </I18nProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'العربية' }));
    await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
    expect(fetchMock).toHaveBeenCalledWith('/api/v1/me/preferences', expect.objectContaining({ method: 'PUT', body: '{"language":"ar"}' }));
    expect(document.cookie).toContain('whinmkt-locale=ar');
    vi.unstubAllGlobals();
  });
});
