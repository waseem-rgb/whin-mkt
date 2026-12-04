// @vitest-environment jsdom
// M15 screens: the Loyalty home in Arabic (right to left, KPIs, members), the Viewer's read-only
// view without members, the referral page's form (no consent unless ticked, the device id sent,
// the thank-you), and the contact card's balance.
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { I18nProvider } from '@/i18n/i18n-provider';
import type { Locale } from '@/i18n/locale-basics';
import { deviceId, type LoyaltyOverview, type MemberRow, type ReferralReport, signedPoints, textIn } from '@/lib/loyalty';
import { WhinUiProviders } from '../whin-ui-providers';
import { ContactLoyaltyCard } from './contact-loyalty';
import { LoyaltyHome } from './loyalty-home';
import { ReferralJoin } from './referral-join';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => '/loyalty' }));

function renderIn(locale: Locale, children: ReactNode) {
  return render(
    <I18nProvider locale={locale} messages={MESSAGES[locale]}>
      <WhinUiProviders>{children}</WhinUiProviders>
    </I18nProvider>,
  );
}

const overview: LoyaltyOverview = {
  programme: {
    id: 'p1',
    name: { ar: 'مكافآت ديزرت بلوم', en: 'Desert Bloom Rewards' },
    status: 'active',
    brand: { id: 'b1', name: 'Desert Bloom' },
    source: 'mkt',
    sourceSince: '2026-01-01T00:00:00.000Z',
    expiryKind: 'rolling',
    expiryMonths: 12,
    warnDays: 30,
    tierPeriodMonths: 12,
    referral: { enabled: true, referrerPoints: 100, friendPoints: 50, refundDays: 14, dailyLimit: 5, yearlyCap: 20 },
    currency: 'AED',
    timeZone: 'Asia/Dubai',
    lastDailyRun: null,
  },
  financeConnected: false,
  brands: [{ id: 'b1', name: 'Desert Bloom', defaultLanguage: 'ar' }],
  can: { edit: true, manage: true, seeMembers: true, seeMoney: true },
  kpis: { members: 2, active: 1, outstanding: 340, issued: 120, redeemed: 0, rewarded: 0, flagged: 0 },
  tiers: [
    { id: 't1', name: { ar: 'فضي', en: 'Silver' }, minPoints: 0, multiplier: '1.00', benefits: {}, members: 1 },
    { id: 't2', name: { ar: 'ذهبي', en: 'Gold' }, minPoints: 500, multiplier: '1.50', benefits: { ar: 'توصيل مجاني' }, members: 1 },
  ],
  rules: [{ id: 'r1', name: 'نقطة لكل 10 دراهم', kind: 'amount', points: 1, perAmount: '10.00', minAmount: null, maxAmount: null, matchField: null, matchText: null, multiplier: '1.00', active: true }],
  rewards: [{ id: 'w1', name: { ar: 'قسيمة 50 درهمًا', en: 'AED 50 voucher' }, description: {}, pointsCost: 300, kind: 'fixed', value: '50.00', currency: 'AED', stock: null, stockLeft: null, validFrom: null, validUntil: null, codeValidDays: 90, minTierId: null, status: 'active', state: 'active', redeemed: 0 }],
};
const members: MemberRow[] = [
  { id: 'm1', contactId: 'c1', name: 'فاطمة المنصوري', email: 'f@example.ae', status: 'active', tierId: 't2', joinedAt: '2026-10-01T00:00:00.000Z', balance: 640, expiringSoon: null, lastActivityAt: '2026-11-01T00:00:00.000Z' },
];
const report: ReferralReport = { totals: { all: 0, signedUp: 0, purchased: 0, rewarded: 0, flagged: 0, rejected: 0, reversed: 0, pointsGiven: 0, conversion: 0 }, revenue: [], topReferrers: [], items: [], can: { review: true, record: true } };

describe('Loyalty screens (M15)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('helpers: signed points, text in a language, a stable device id', () => {
    expect(signedPoints(120)).toBe('+120');
    expect(signedPoints(-40)).toBe('−40');
    expect(textIn({ ar: 'فضي', en: 'Silver' }, 'hi')).toBe('Silver');
    const store = new Map<string, string>();
    const storage = { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => void store.set(key, value) };
    const first = deviceId(storage);
    expect(first).toMatch(/^[0-9a-f]{32}$/);
    expect(deviceId(storage)).toBe(first);
    expect(deviceId(null)).toBeNull();
  });

  it('the Loyalty home in Arabic: the programme name, KPIs and members with their tier', () => {
    renderIn('ar', <LoyaltyHome overview={overview} members={members} referrals={report} grouping="international" />);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('مكافآت ديزرت بلوم');
    expect(screen.getAllByText(MESSAGES.ar['loyalty.kpi.members']).length).toBeGreaterThan(0);
    expect(screen.getAllByText('فاطمة المنصوري').length).toBeGreaterThan(0);
    expect(screen.getAllByText('ذهبي').length).toBeGreaterThan(0);
    expect(screen.getByText(MESSAGES.ar['loyalty.runNow'])).toBeTruthy();
  });

  it('without contacts:view the members are not listed; without manage no Run now', () => {
    renderIn('en', <LoyaltyHome overview={{ ...overview, can: { edit: false, manage: false, seeMembers: false, seeMoney: true } }} members={null} referrals={report} grouping="international" />);
    expect(screen.getByText(MESSAGES.en['loyalty.members.noAccess'])).toBeTruthy();
    expect(screen.queryByText(MESSAGES.en['loyalty.runNow'])).toBeNull();
  });

  it('the referral page: the box is not ticked, the device id goes with the form, then thank you', async () => {
    const calls: { url: string; body: Record<string, unknown> }[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, body: JSON.parse(String(init.body)) });
      return new Response(JSON.stringify({ status: 'thanks' }), { status: 200 });
    }));
    renderIn('en', <ReferralJoin code="ABCDEFGHJK" page={{ language: 'en', brand: 'Lotus Home', programme: 'Lotus Rewards', friendPoints: 250, consentText: 'I agree to receive offers by email from Lotus Home', token: 'tok' }} />);
    expect(screen.getByRole('heading').textContent).toContain('Lotus Rewards');
    expect((screen.getByLabelText('I agree to receive offers by email from Lotus Home') as HTMLInputElement).checked).toBe(false);
    fireEvent.change(screen.getByLabelText(new RegExp(MESSAGES.en['loyalty.public.firstName'])), { target: { value: 'Kiran' } });
    fireEvent.change(screen.getByLabelText(new RegExp(MESSAGES.en['loyalty.public.email'])), { target: { value: 'kiran@example.in' } });
    fireEvent.click(screen.getByRole('button', { name: MESSAGES.en['loyalty.public.join'] }));
    await waitFor(() => expect(screen.getByText(MESSAGES.en['loyalty.public.thanks'])).toBeTruthy());
    expect(calls[0]!.url).toBe('/api/v1/public/referrals/ABCDEFGHJK/join');
    expect(calls[0]!.body).toMatchObject({ firstName: 'Kiran', email: 'kiran@example.in', emailConsent: false, token: 'tok', website: '' });
    expect(String(calls[0]!.body.device)).toMatch(/^[0-9a-f]{32}$/);
  });

  it('the contact card: balance and tier, or enrol', () => {
    const { unmount } = renderIn('en', <ContactLoyaltyCard contactId="c1" grouping="lakh" active data={{ programme: { name: { en: 'Lotus Rewards' } }, member: { id: 'm1', status: 'active', balance: 123456, tier: { id: 't2', name: { en: 'Gold' } }, referralCode: 'ABCDEFGHJK', joinedAt: '2026-01-01T00:00:00Z' } }} />);
    expect(screen.getByText('1,23,456')).toBeTruthy();
    expect(screen.getByText('Gold')).toBeTruthy();
    unmount();
    renderIn('en', <ContactLoyaltyCard contactId="c1" grouping="lakh" active data={{ programme: { name: { en: 'Lotus Rewards' } }, member: null, canEnrol: true }} />);
    expect(screen.getByRole('button', { name: MESSAGES.en['loyalty.contact.enrol'] })).toBeTruthy();
  });
});
