// @vitest-environment jsdom
// M08-01 / M08-04 screens: the public form (consent boxes unticked, honeypot, tracking, errors in the
// form's language), the embeddable-page policy, the browser's proof of work, and the contact score card.
import { createHash } from 'node:crypto';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import { contentSecurityPolicy, isEmbeddablePage } from '@/lib/csp';
import { type PublicForm, solveProofOfWork, trackingFrom } from '@/lib/forms';
import { ContactScoreCard } from '../scoring/contact-score';
import { WhinUiProviders } from '../whin-ui-providers';
import { PublicFormView } from './public-form';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => '/forms' }));

function renderIn(locale: Locale, children: ReactNode) {
  return render(
    <I18nProvider locale={locale} messages={MESSAGES[locale]}>
      <WhinUiProviders>{children}</WhinUiProviders>
    </I18nProvider>,
  );
}

const form = (change: Partial<PublicForm> = {}): PublicForm => ({
  key: 'fm_lotushome_diwali_0001',
  brand: 'Lotus Home',
  language: 'en',
  languages: ['en', 'hi'],
  direction: 'ltr',
  closed: false,
  title: 'Diwali gift enquiry',
  intro: '',
  submitLabel: 'Send enquiry',
  fields: [
    { key: 'name', type: 'text', label: 'Your name', help: '', required: true, options: [], minLength: null, maxLength: null, min: null, max: null, defaultCountry: null },
    { key: 'email', type: 'email', label: 'Email', help: '', required: true, options: [], minLength: null, maxLength: null, min: null, max: null, defaultCountry: null },
  ],
  consents: [
    { purpose: 'email', text: 'Yes, Lotus Home may email me offers.' },
    { purpose: 'whatsapp', text: 'Yes, Lotus Home may send me offers on WhatsApp.' },
  ],
  notice: { text: 'How we use your data', url: 'http://localhost:3220/privacy/x' },
  token: 'tok',
  challenge: { kind: 'none', bits: 0 },
  captcha: 'none',
  minSeconds: 0,
  ...change,
});

const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('Public form (M08-01)', () => {
  beforeEach(() => vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} }));
  afterEach(() => vi.unstubAllGlobals());

  it('one unticked box per consent purpose, the notice link, a hidden honeypot', () => {
    renderIn('en', <PublicFormView form={form()} />);
    const boxes = screen.getAllByRole('checkbox');
    expect(boxes).toHaveLength(2);
    for (const box of boxes) expect((box as HTMLInputElement).checked).toBe(false);
    expect(screen.getByRole('link', { name: 'How we use your data' }).getAttribute('href')).toBe('http://localhost:3220/privacy/x');
    expect(document.querySelector('.public-form-trap')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('sends the answers, only the ticked purposes and the tracking; shows the thank-you and the email note', async () => {
    window.history.replaceState(null, '', '/f/fm_lotushome_diwali_0001?utm_source=google&utm_campaign=diwali-offer');
    const fetchMock = vi.fn(async () => answer(201, { received: true, thankYou: { kind: 'message', message: 'Thank you!' }, confirmByEmail: true }));
    vi.stubGlobal('fetch', fetchMock);
    renderIn('en', <PublicFormView form={form()} />);
    fireEvent.change(screen.getByLabelText(/Your name/), { target: { value: 'Asha' } });
    fireEvent.change(screen.getByLabelText(/^Email/), { target: { value: 'asha@example.in' } });
    fireEvent.click(screen.getByLabelText('Yes, Lotus Home may email me offers.'));
    fireEvent.click(screen.getByRole('button', { name: 'Send enquiry' }));
    await screen.findByText('Thank you!');
    expect(screen.getByText(MESSAGES.en['forms.public.checkEmail'])).toBeTruthy();
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/v1/public/forms/fm_lotushome_diwali_0001/submit');
    const body = JSON.parse(String(init.body));
    expect(body).toMatchObject({ token: 'tok', website: '', language: 'en', answers: { name: 'Asha', email: 'asha@example.in' }, consents: ['email'] });
    expect(body.tracking).toMatchObject({ utm_source: 'google', utm_campaign: 'diwali-offer' });
  });

  it('shows the API’s field errors under the fields (in the form’s language)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => answer(400, { error: { code: 'validation_failed', message: 'कुछ जवाब ठीक नहीं हैं।', fields: [{ field: 'answers.email', code: 'invalid_email', message: 'मान्य ईमेल लिखें।' }] } })));
    renderIn('hi', <PublicFormView form={form({ language: 'hi' })} />);
    fireEvent.click(screen.getByRole('button', { name: 'Send enquiry' }));
    await screen.findByText('मान्य ईमेल लिखें।');
    expect(screen.getByText('कुछ जवाब ठीक नहीं हैं।')).toBeTruthy();
  });

  it('a closed form says so; the preview never sends', () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { unmount } = renderIn('en', <PublicFormView form={form({ closed: true })} />);
    expect(screen.getByText(MESSAGES.en['forms.public.closedTitle'])).toBeTruthy();
    unmount();
    renderIn('en', <PublicFormView form={form()} preview />);
    expect((screen.getByRole('button', { name: 'Send enquiry' }) as HTMLButtonElement).disabled).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('tracking keeps the UTM tags; the embedding page and referrer passed by embed.js win', () => {
    expect(trackingFrom(new URLSearchParams('utm_source=ig&utm_medium=social&x=1'), 'https://h.example/f/k', 'https://r.example/')).toEqual({ utm_source: 'ig', utm_medium: 'social', page: 'https://h.example/f/k', referrer: 'https://r.example/' });
    expect(trackingFrom(new URLSearchParams('embed=1&page=https://lotushome.example/diwali&ref=https://google.example/'), 'https://h.example/f/k', '')).toEqual({ page: 'https://lotushome.example/diwali', referrer: 'https://google.example/' });
  });

  it('the browser proof of work finds a number the API accepts (same SHA-256 rule)', async () => {
    const digest = async (data: Uint8Array) => new Uint8Array(createHash('sha256').update(data).digest()).buffer;
    const nonce = await solveProofOfWork('token', 8, digest);
    expect(createHash('sha256').update(`token:${nonce}`).digest()[0]).toBe(0);
  });

  it('only the public form pages may be framed by other sites', () => {
    expect(isEmbeddablePage('/f/fm_lotushome_diwali_0001')).toBe(true);
    expect(isEmbeddablePage('/f/confirm/abc')).toBe(false);
    expect(isEmbeddablePage('/forms')).toBe(false);
    expect(contentSecurityPolicy({ nonce: 'n', development: false, embeddable: true })).toContain('frame-ancestors *');
    expect(contentSecurityPolicy({ nonce: 'n', development: false })).toContain("frame-ancestors 'self'");
  });
});

describe('Contact lead score (M08-04)', () => {
  it('shows the score, MQL and each change with its rule, before and after (Arabic)', () => {
    renderIn(
      'ar',
      <ContactScoreCard
        timeZone="Asia/Dubai"
        items={[{ model: { id: 'm1', name: 'Lead score', brand: null, mqlThreshold: 50 }, score: 58, mql: true, mqlAt: '2026-12-01T10:00:00Z', computedAt: '2026-12-01T10:00:00Z', parts: [{ ruleId: 'form', label: 'Sent a form', points: 25 }] }]}
        history={[
          { id: 'h1', model: { id: 'm1', name: 'Lead score' }, before: 40, after: 58, changes: [{ ruleId: 'form', label: 'Sent a form', before: 7, after: 25 }], trigger: 'activity', becameMql: true, occurredAt: '2026-12-01T10:00:00Z' },
          { id: 'h2', model: { id: 'm1', name: 'Lead score' }, before: 45, after: 40, changes: [], trigger: 'decay', becameMql: false, occurredAt: '2026-11-28T10:00:00Z' },
        ]}
      />,
    );
    expect(screen.getByText('58')).toBeTruthy();
    expect(screen.getByText(MESSAGES.ar['scoring.contact.mql'])).toBeTruthy();
    expect(screen.getByText(MESSAGES.ar['scoring.contact.becameMql'])).toBeTruthy();
    expect(screen.getByText(/Sent a form: من \+7 إلى \+25/)).toBeTruthy();
    expect(screen.getByText(MESSAGES.ar['scoring.trigger.decay'], { exact: false })).toBeTruthy();
  });

  it('without a model it links to the settings page', async () => {
    renderIn('en', <ContactScoreCard timeZone="UTC" items={[]} history={[]} />);
    await waitFor(() => expect(screen.getByRole('link', { name: MESSAGES.en['scoring.contact.setUp'] }).getAttribute('href')).toBe('/settings/lead-scoring'));
  });
});
