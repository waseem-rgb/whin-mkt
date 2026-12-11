// M13-01: the ads mocks' made-up data (sample ad accounts, campaigns and their days), steady for
// the same key, platform, brand and day. Only node:crypto (and erased type imports), so the seed
// script can load it directly and seed exactly what the mock platform would answer.
import { createHmac } from 'node:crypto';
import type { AdPlatform } from './ads-rules.js';

export type AdAccountChoice = { externalId: string; name: string; currency: string };
export type CampaignDay = { day: string; spendMinor: number; impressions: number; clicks: number; results: number };
export type PlatformCampaign = {
  externalId: string;
  name: string;
  objective: string;
  status: 'active' | 'paused' | 'removed';
  resultType: 'leads' | 'conversions' | 'clicks';
  /** A problem with this campaign's report (its days are missing). */
  error: 'report_not_ready' | null;
  /** M13-04: the campaign's daily budget on the platform (minor units of the account's currency). */
  dailyBudgetMinor: number;
  days: CampaignDay[];
};

/** LinkedIn sample accounts whose id starts like this fail every sync with a billing problem (seed, hand test). */
export const MOCK_BILLING_PREFIX = 'urn:li:sponsoredAccount:9';
export const slugOf = (text: string) =>
  text
    .normalize('NFKD')
    .replace(/[^A-Za-z0-9]+/g, '')
    .toLowerCase()
    .slice(0, 20) || 'brand';

/** The ads mocks' signing key, derived from the company-wide integrations key. */
export function adsMockKey(integrationsKey: string): Buffer {
  return Buffer.from(createHmac('sha256', integrationsKey).update('ads mock oauth v1').digest());
}

/**
 * The sample ad accounts a login sees on a platform for a brand: fixed for the same key, platform,
 * brand and currency (the seed uses the same function, so Reconnect finds the seeded accounts).
 */
export function mockAdAccounts(key: Buffer, platform: AdPlatform, hint: string, currency: string): AdAccountChoice[] {
  const base = createHmac('sha256', key).update(`${platform}:${slugOf(hint)}`).digest('hex');
  const digits = (n: number, length: number) => String(BigInt(`0x${base.slice(n * 10, n * 10 + 12)}`) % 10n ** BigInt(length)).padStart(length, '1');
  const name = hint.trim().slice(0, 60) || 'Brand';
  if (platform === 'google') {
    const id = (n: number) => {
      const d = digits(n, 10);
      return `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}`;
    };
    return [
      { externalId: id(0), name: `${name} · Search`, currency },
      { externalId: id(1), name: `${name} · Display`, currency },
      { externalId: id(2), name: `${name} · Global (USD)`, currency: 'USD' },
      // M20-08: YouTube runs through Google Ads as video campaigns.
      { externalId: id(3), name: `${name} · YouTube`, currency },
    ];
  }
  if (platform === 'tiktok') return [{ externalId: `7${digits(0, 18)}`, name: `${name} · TikTok`, currency }];
  if (platform === 'meta') return [{ externalId: `act_${digits(0, 12)}`, name, currency }, { externalId: `act_${digits(1, 12)}`, name: `${name} Offers`, currency }];
  return [
    { externalId: `urn:li:sponsoredAccount:5${digits(0, 8)}`, name: `${name} B2B`, currency },
    { externalId: `${MOCK_BILLING_PREFIX}${digits(1, 8)}`, name: `${name} (old billing)`, currency },
  ];
}

type CampaignPlan = { name: string; objective: string; status: 'active' | 'paused'; resultType: PlatformCampaign['resultType']; scale: number; error?: 'report_not_ready' };
const CAMPAIGNS: Record<AdPlatform, CampaignPlan[]> = {
  google: [
    { name: 'Search · Brand + generic', objective: 'Search', status: 'active', resultType: 'conversions', scale: 1 },
    { name: 'Performance Max · Festive', objective: 'Performance Max', status: 'active', resultType: 'conversions', scale: 1.4 },
    { name: 'Display · Remarketing', objective: 'Display', status: 'active', resultType: 'clicks', scale: 0.5, error: 'report_not_ready' },
  ],
  meta: [
    { name: 'Lead ads · Festive offer', objective: 'Leads', status: 'active', resultType: 'leads', scale: 1.2 },
    { name: 'Reels · Lights and decor', objective: 'Awareness', status: 'active', resultType: 'clicks', scale: 0.7 },
    { name: 'Catalogue · Retargeting', objective: 'Sales', status: 'paused', resultType: 'conversions', scale: 0.6 },
  ],
  linkedin: [{ name: 'B2B designers · Sponsored content', objective: 'Lead generation', status: 'active', resultType: 'leads', scale: 0.8 }],
  tiktok: [
    { name: 'Spark ads · Festive reels', objective: 'Video views', status: 'active', resultType: 'clicks', scale: 0.6 },
    { name: 'Lead generation · Instant form', objective: 'Lead generation', status: 'active', resultType: 'leads', scale: 0.5 },
  ],
};
/** M20-08: a Google Ads account named for YouTube has video campaigns (shown as YouTube). */
const YOUTUBE_CAMPAIGNS: CampaignPlan[] = [{ name: 'Video · Festive on YouTube', objective: 'Video', status: 'active', resultType: 'clicks', scale: 0.9 }];

/** M20-08: Google's video campaigns run on YouTube. */
export function channelOf(platform: string, objective: string): 'youtube' | null {
  return platform === 'google' && objective === 'Video' ? 'youtube' : null;
}

/** Whole units a typical day costs per campaign, by account currency (mock numbers only). */
const DAY_BASE: Record<string, number> = { INR: 3_000, AED: 450, USD: 120 };

/** The mock platform's campaigns of an ad account with their days from..to (inclusive). */
export function mockCampaigns(key: Buffer, platform: AdPlatform, account: { externalId: string; currency: string; name?: string }, from: string, to: string): PlatformCampaign[] {
  const base = DAY_BASE[account.currency] ?? 100;
  const plans = platform === 'google' && account.name?.endsWith('· YouTube') ? YOUTUBE_CAMPAIGNS : CAMPAIGNS[platform];
  const campaigns = plans.map((plan, index) => {
    const externalId = `${account.externalId.replace(/[^0-9]/g, '').slice(-8)}${String(index + 1).padStart(3, '0')}`;
    const days: CampaignDay[] = [];
    if (!plan.error) {
      for (let day = from; day <= to; day = nextDay(day)) {
        const seed = createHmac('sha256', key).update(`${externalId}:${day}`).digest();
        const factor = 0.6 + (seed.readUInt16BE(0) % 800) / 1000;
        const spend = plan.status === 'paused' ? 0 : Math.round(base * plan.scale * factor * 100);
        const impressions = Math.round((spend / 100) * (8 + (seed[2]! % 12)));
        const clicks = Math.round(impressions * (0.01 + (seed[3]! % 30) / 1000));
        const results = Math.round(clicks * (plan.resultType === 'clicks' ? 1 : 0.03 + (seed[4]! % 70) / 1000));
        days.push({ day, spendMinor: spend, impressions, clicks, results });
      }
    }
    return { externalId, name: plan.name, objective: plan.objective, status: plan.status, resultType: plan.resultType, error: plan.error ?? null, dailyBudgetMinor: mockDailyBudget(base, plan.scale), days };
  });
  return campaigns;
}

/** M13-04: the mock's daily budget of a campaign: 10 % over its typical day, in whole units. */
export function mockDailyBudget(base: number, scale: number): number {
  return Math.round(base * scale * 1.1) * 100;
}

function nextDay(day: string): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

