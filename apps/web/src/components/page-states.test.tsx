// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import { WhinUiProviders } from './whin-ui-providers';
import { NotFoundState, PageErrorState, PageLoadingState } from './page-states';

const notFound = vi.fn(() => {
  throw new Error('NEXT_HTTP_ERROR_FALLBACK;404');
});
vi.mock('next/navigation', () => ({ notFound: () => notFound(), useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => '/' }));
const serverGet = vi.fn();
vi.mock('@/lib/request-context', () => ({
  serverGet: (path: string) => serverGet(path),
  loadSession: async () => ({ status: 'signed-in', session: { company: { numberFormat: 'lakh', timeZone: 'Asia/Kolkata' } } }),
}));

function renderIn(locale: Locale, children: ReactNode) {
  return render(
    <I18nProvider locale={locale} messages={MESSAGES[locale]}>
      <WhinUiProviders>{children}</WhinUiProviders>
    </I18nProvider>,
  );
}

describe('page states (R3 #1, #3)', () => {
  it('an Inbox request the API answers 404 for shows the not-found page, not a server error', async () => {
    serverGet.mockResolvedValueOnce(null);
    const { default: InboxRequestPage } = await import('@/app/(app)/inbox/[id]/page');
    await expect(InboxRequestPage({ params: Promise.resolve({ id: 'b0b00000-0000-4000-8000-000000000201' }) })).rejects.toThrow('404');
    expect(notFound).toHaveBeenCalled();
  });

  it('not found: translated title and a link back to Home (Arabic)', () => {
    renderIn('ar', <NotFoundState standalone />);
    expect(screen.getByRole('heading', { level: 1, name: MESSAGES.ar['page.notFoundTitle'] })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: MESSAGES.ar['page.backHome'] })).toHaveAttribute('href', '/');
    expect(screen.getByRole('main')).toBeInTheDocument();
  });

  it('error: translated text and Try again calls reset (Hindi); inside the shell no second <main>', () => {
    const reset = vi.fn();
    renderIn('hi', <PageErrorState reset={reset} />);
    expect(screen.getByRole('heading', { name: MESSAGES.hi['page.errorTitle'] })).toBeInTheDocument();
    screen.getByRole('button', { name: MESSAGES.hi['page.tryAgain'] }).click();
    expect(reset).toHaveBeenCalled();
    expect(screen.queryByRole('main')).toBeNull();
  });

  it('loading: a skeleton that says it is loading', () => {
    renderIn('en', <PageLoadingState />);
    expect(screen.getAllByRole('status').length).toBeGreaterThan(0);
  });
});
