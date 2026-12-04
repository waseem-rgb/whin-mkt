// M13-01, M13-02, M13-04 (`pnpm db:seed`): ad accounts, their synced campaigns and spend, and an ad audience
// (mock platforms only; the numbers are what the mock platform answers for the same days).
// - Lotus Home (India): Google Ads "Lotus Home · Search" and Meta "Lotus Home", each with the last
//   14 days synced; their festive campaigns are mapped to the Diwali offer campaign (spend in its
//   budget line), Meta's "Reels · Lights and decor" is not mapped (its spend is untagged), and
//   Google's "Display · Remarketing" shows a report error. LinkedIn "Lotus Home (old billing)"
//   fails its sync with a billing problem (and its Inbox alert). An audience "Recent sign-ups ·
//   Meta" from the Recent sign-ups segment (hashed, consent-checked) with a 1 % India look-alike.
// - Desert Bloom (UAE): one Meta account, 14 days synced, its lead ads mapped to Ramadan showroom.
// Each ad campaign has the mock platform's daily budget (M13-04 pacing).
// Tokens are random local values sealed with INTEGRATIONS_KEY. Fixed ids; seeding again adds nothing.
import { createHash, randomBytes } from 'node:crypto';
import type pg from 'pg';
import { SecretBox } from '../src/modules/integrations/secret-box.ts';
import { adsMockKey, mockAdAccounts, mockCampaigns, type PlatformCampaign } from '../src/modules/ads/ads-mock-data.ts';

const id = (c: 'a' | 'b', kind: number, n: number) => `ad510000-0000-4000-8000-${c === 'a' ? '1' : '2'}${kind}${String(n).padStart(10, '0')}`;
export const SEED_ADS = {
  google: id('a', 1, 1),
  meta: id('a', 1, 2),
  linkedin: id('a', 1, 3),
  desertMeta: id('b', 1, 1),
  audience: id('a', 2, 1),
  lookalike: id('a', 2, 2),
  linkedinRequest: id('a', 3, 1),
};
const DIWALI = 'ca400000-0000-4000-8000-100000000001';
const RAMADAN = 'ca400000-0000-4000-8000-200000000001';
const RECENT_SIGNUPS = '5e900000-0000-4000-8000-100000000003';
const PREFIX: Record<string, string> = { google: 'ya29.', meta: 'EAAB', linkedin: 'AQX' };
const SCOPES: Record<string, string[]> = {
  google: ['https://www.googleapis.com/auth/adwords'],
  meta: ['ads_read', 'ads_management', 'business_management'],
  linkedin: ['r_ads', 'r_ads_reporting', 'rw_dmp_segments'],
};
const VENDOR: Record<string, string> = { google: 'Google Ads', meta: 'Meta ads', linkedin: 'LinkedIn ads' };
type Person = { id: string; name: string };

const sha256 = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex');

export async function seedAdsSamples(client: pg.Client, country: 'IN' | 'AE', people: { owner: Person; marketer: Person }): Promise<void> {
  const { rows: tables } = await client.query(`SELECT to_regclass('ads.accounts') AS found`);
  if (!tables[0].found) return;
  const c = country === 'IN' ? 'a' : 'b';
  if ((await client.query('SELECT 1 FROM ads.accounts WHERE id = $1', [c === 'a' ? SEED_ADS.google : SEED_ADS.desertMeta])).rowCount) return;
  const tenantId = (await client.query<{ id: string }>(`SELECT current_setting('app.tenant_id') AS id`)).rows[0]!.id;
  const brandName = c === 'a' ? 'Lotus Home' : 'Desert Bloom';
  const brand = (await client.query<{ id: string }>(`SELECT id FROM tenant.brands WHERE name = $1 AND tenant_id = $2`, [brandName, tenantId])).rows[0]?.id;
  if (!brand) return;
  const company = (await client.query<{ currency: string; time_zone: string; today: string; now: Date }>(`SELECT currency, time_zone, (now() AT TIME ZONE time_zone)::date::text AS today, now() AS now FROM tenant.companies WHERE id = $1`, [tenantId])).rows[0]!;
  const currency = company.currency.trim();
  const now = company.now.getTime();
  const at = (days: number, minutes = 0) => new Date(now + days * 86_400_000 + minutes * 60_000);
  const day = (offset: number) => {
    const date = new Date(`${company.today}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + offset);
    return date.toISOString().slice(0, 10);
  };
  const from = day(-14);
  const to = day(-1);
  const integrationsKey = process.env.INTEGRATIONS_KEY;
  const box = integrationsKey && integrationsKey.length >= 32 ? new SecretBox(integrationsKey) : null;
  const seal = (value: string, context: string) => (box ? box.seal(value, context) : 'v1.unsealed.unsealed.unsealed');
  const key = adsMockKey(integrationsKey && integrationsKey.length >= 32 ? integrationsKey : 'whin-mkt local seed key, not a secret');
  const { owner } = people;

  const request = async (requestId: string, title: string, record: { id: string; label: string }, after: Record<string, string>, reasons: unknown[]) => {
    await client.query(
      `INSERT INTO inbox.requests (id, type, title, record_type, record_id, record_label, requester_type, requester_id, requester_name, agent_name, after, reasons, risk, sample)
       VALUES ($1, 'ads.account', $2, 'ad_account', $3, $4, 'agent', $5, $6, 'Ads agent', $7, $8, 'low', true) ON CONFLICT (id) DO NOTHING`,
      [requestId, title, record.id, record.label, owner.id, owner.name, JSON.stringify(after), JSON.stringify(reasons)],
    );
    await client.query(`INSERT INTO inbox.request_history (request_id, event, actor_type, actor_id, actor_name, agent_name) VALUES ($1, 'raised', 'agent', $2, $3, 'Ads agent')`, [requestId, owner.id, owner.name]);
  };

  type Seeded = { id: string; platform: 'google' | 'meta' | 'linkedin'; index: number; refresh: boolean; expires: Date; synced: boolean; mapped: (campaign: PlatformCampaign) => string | null };
  const accounts: Seeded[] =
    c === 'a'
      ? [
          { id: SEED_ADS.google, platform: 'google', index: 0, refresh: true, expires: at(0, 50), synced: true, mapped: (campaign) => (campaign.name.startsWith('Display') ? null : DIWALI) },
          { id: SEED_ADS.meta, platform: 'meta', index: 0, refresh: false, expires: at(45), synced: true, mapped: (campaign) => (campaign.name.startsWith('Reels') ? null : DIWALI) },
          { id: SEED_ADS.linkedin, platform: 'linkedin', index: 1, refresh: true, expires: at(50), synced: false, mapped: () => null },
        ]
      : [{ id: SEED_ADS.desertMeta, platform: 'meta', index: 0, refresh: false, expires: at(52), synced: true, mapped: () => RAMADAN }];

  for (const account of accounts) {
    const choice = mockAdAccounts(key, account.platform, brandName, currency)[account.index]!;
    const access = seal(`${PREFIX[account.platform]}mockseed${randomBytes(18).toString('base64url')}`, `${tenantId}/ad-account/${account.id}/access`);
    const refresh = account.refresh ? seal(`mockrefreshseed${randomBytes(18).toString('base64url')}`, `${tenantId}/ad-account/${account.id}/refresh`) : null;
    await client.query(
      `INSERT INTO ads.accounts (id, brand_id, platform, mode, external_id, name, currency, access_token_sealed, refresh_token_sealed, token_expires_at, scopes,
         sync_status, sync_error, sync_warnings, last_sync_at, last_sync_day, error_request_id, connected_by, connected_by_name, connected_at, sample)
       VALUES ($1, $2, $3, 'mock', $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15::date, $16, $17, $18, $19, true)`,
      [
        account.id, brand, account.platform, choice.externalId, choice.name, choice.currency, access, refresh, account.expires, SCOPES[account.platform],
        account.synced ? 'ok' : 'failed', account.synced ? null : 'billing_issue', account.synced ? ['unmapped_campaigns'].filter(() => account.platform === 'meta' && c === 'a') : [], at(0, -30), company.today,
        account.synced ? null : SEED_ADS.linkedinRequest, owner.id, owner.name, at(-20),
      ],
    );
    if (!account.synced) {
      await client.query(`INSERT INTO ads.sync_runs (account_id, trigger, started_at, finished_at, status, error, from_day, to_day, sample) VALUES ($1, 'daily', $2, $2, 'failed', 'billing_issue', $3, $4, true)`, [account.id, at(0, -30), from, to]);
      await request(SEED_ADS.linkedinRequest, `${choice.name} (linkedin): sync failed`, { id: account.id, label: choice.name }, { account: `${choice.name} ${choice.externalId}`, platform: 'linkedin', brand: brandName, problem: 'billing_issue' }, [
        { code: 'ads_sync_failed', params: { account: choice.name, platform: 'linkedin', problem: 'the ad account has a billing problem on the platform' } },
      ]);
      continue;
    }
    const plan = (await client.query<{ plan_id: string | null; slot_id: string | null }>('SELECT plan_id, slot_id FROM campaigns.campaigns WHERE id = $1', [DIWALI])).rows[0];
    const ramadan = (await client.query<{ plan_id: string | null; slot_id: string | null }>('SELECT plan_id, slot_id FROM campaigns.campaigns WHERE id = $1', [RAMADAN])).rows[0];
    let days = 0;
    let posted = 0;
    const campaigns = mockCampaigns(key, account.platform, { externalId: choice.externalId, currency: choice.currency }, from, to);
    for (const campaign of campaigns) {
      const mapped = account.mapped(campaign);
      const target = mapped === DIWALI ? plan : mapped === RAMADAN ? ramadan : undefined;
      const exists = mapped ? (await client.query('SELECT 1 FROM campaigns.campaigns WHERE id = $1', [mapped])).rowCount : 0;
      const campaignId = exists ? mapped : null;
      const saved = await client.query<{ id: string }>(
        `INSERT INTO ads.campaigns (account_id, external_id, name, objective, platform_status, result_type, campaign_id, mapped_by, mapped_by_name, mapped_at, sync_error, first_seen_at, last_synced_at, daily_budget, sample)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14::numeric, true) RETURNING id`,
        [account.id, campaign.externalId, campaign.name, campaign.objective, campaign.status, campaign.resultType, campaignId, campaignId ? owner.id : null, campaignId ? owner.name : null, campaignId ? at(-14) : null, campaign.error, at(-14), at(0, -30), (campaign.dailyBudgetMinor / 100).toFixed(2)],
      );
      const adCampaign = saved.rows[0]!.id;
      for (const one of campaign.days) {
        const spend = (one.spendMinor / 100).toFixed(2);
        await client.query(`INSERT INTO ads.campaign_days (ad_campaign_id, day, spend, currency, impressions, clicks, results, synced_at, sample) VALUES ($1, $2, $3::numeric, $4, $5, $6, $7, $8, true)`, [
          adCampaign, one.day, spend, choice.currency, one.impressions, one.clicks, one.results, at(0, -30),
        ]);
        days += 1;
        if (one.spendMinor <= 0 || choice.currency !== currency) continue;
        const line = campaignId && target?.plan_id && target.slot_id ? target : null;
        await client.query(
          `INSERT INTO spend.entries (entry_date, amount, currency, vendor, description, channel, plan_id, slot_id, status, campaign_id, ads_campaign_id, ads_day, created_by_name, sample)
           VALUES ($1, $2::numeric, $3, $4, $5, 'ads', $6, $7, 'actual', $8, $9, $1, 'WHIN-MKT (ads sync)', true)`,
          [one.day, spend, currency, VENDOR[account.platform], `${VENDOR[account.platform]} · ${campaign.name}`, line?.plan_id ?? null, line?.slot_id ?? null, campaignId, adCampaign],
        );
        posted += 1;
      }
    }
    await client.query(
      `INSERT INTO ads.sync_runs (account_id, trigger, started_at, finished_at, status, from_day, to_day, campaigns, days, spend_posted, warnings, sample) VALUES ($1, 'connect', $2, $2, 'ok', $3, $4, $5, $6, $7, $8, true)`,
      [account.id, at(0, -30), from, to, campaigns.length, days, posted, account.platform === 'google' ? ['campaign_errors'] : account.platform === 'meta' && c === 'a' ? ['unmapped_campaigns'] : []],
    );
    if (account.platform === 'google') await client.query(`UPDATE ads.accounts SET sync_warnings = '{campaign_errors}' WHERE id = $1`, [account.id]);
  }

  if (c !== 'a') return;
  // The audience: the Recent sign-ups segment (created in the last 45 days, email consent) on Meta.
  const segment = (await client.query<{ id: string }>('SELECT id FROM segments.segments WHERE id = $1', [RECENT_SIGNUPS])).rows[0];
  if (!segment) return;
  const { rows: members } = await client.query<{ id: string; email: string | null; phone: string | null; whatsapp: string | null; seq: number; whatsapp_ok: boolean; sms_ok: boolean }>(
    `SELECT c.id, c.email, c.phone, c.whatsapp, c.seq,
            EXISTS (SELECT 1 FROM contacts.consent_current k WHERE k.contact_id = c.id AND k.purpose = 'whatsapp' AND k.status = 'given') AS whatsapp_ok,
            EXISTS (SELECT 1 FROM contacts.consent_current k WHERE k.contact_id = c.id AND k.purpose = 'sms' AND k.status = 'given') AS sms_ok
       FROM contacts.contacts c
      WHERE c.tenant_id = $1 AND c.status = 'active' AND c.merged_into IS NULL AND c.erased_at IS NULL AND c.created_at > now() - interval '45 days' AND c.email IS NOT NULL
        AND EXISTS (SELECT 1 FROM contacts.consent_current k WHERE k.contact_id = c.id AND k.purpose = 'email' AND k.status = 'given')
      ORDER BY c.seq LIMIT 14`,
    [tenantId],
  );
  // Most of them agreed to personalised ads at the showroom (the profiling purpose); two did not.
  const agreed = members.slice(0, Math.max(0, members.length - 2));
  for (const member of agreed) {
    const has = await client.query(`SELECT 1 FROM contacts.consent_current WHERE contact_id = $1 AND purpose = 'profiling' AND status = 'given'`, [member.id]);
    if (!has.rowCount)
      await client.query(`INSERT INTO contacts.consent_records (contact_id, purpose, status, source, occurred_at, language, proof, sample) VALUES ($1, 'profiling', 'given', 'manual', $2, 'en', $3, true)`, [
        member.id,
        at(-15),
        'Sample: ticked "show me relevant offers in ads" on the Diwali showroom sign-up sheet (Lotus Home)',
      ]);
  }
  const metaAccount = (await client.query<{ external_id: string }>('SELECT external_id FROM ads.accounts WHERE id = $1', [SEED_ADS.meta])).rows[0]!;
  const platformAudience = `meta-aud-seed${sha256(metaAccount.external_id).slice(0, 8)}`;
  await client.query(
    `INSERT INTO ads.audiences (id, account_id, brand_id, kind, name, segment_id, platform_audience_id, status, auto_refresh, members, excluded_no_consent, platform_size, last_refreshed_at, last_refresh_day, created_by, created_by_name, created_at, sample)
     VALUES ($1, $2, $3, 'customer_list', 'Recent sign-ups · Meta', $4, $5, 'ready', true, $6, $7, $6, $8, $9::date, $10, $11, $12, true)`,
    [SEED_ADS.audience, SEED_ADS.meta, brand, RECENT_SIGNUPS, platformAudience, agreed.length, members.length - agreed.length, at(0, -40), company.today, people.marketer.id, people.marketer.name, at(-10)],
  );
  for (const member of agreed) {
    const email = member.email!.trim().toLowerCase();
    const digits = (member.phone ?? member.whatsapp ?? '').replace(/[\s()-]/g, '').replace(/^\+/, '');
    const phone = (member.whatsapp_ok || member.sms_ok) && /^[1-9][0-9]{6,14}$/.test(digits) ? digits : null;
    await client.query('INSERT INTO ads.audience_members (audience_id, contact_id, email_hash, phone_hash, added_at, sample) VALUES ($1, $2, $3, $4, $5, true)', [SEED_ADS.audience, member.id, sha256(email), phone ? sha256(phone) : null, at(-10)]);
  }
  await client.query(`INSERT INTO ads.audience_log (audience_id, at, kind, trigger, added, sample) VALUES ($1, $2, 'create', 'person', $3, true), ($1, $4, 'refresh', 'daily', 0, true)`, [SEED_ADS.audience, at(-10), agreed.length, at(0, -40)]);
  await client.query(
    `INSERT INTO ads.audiences (id, account_id, brand_id, kind, name, source_audience_id, lookalike_country, lookalike_percent, platform_audience_id, status, auto_refresh, platform_size, last_refreshed_at, created_by, created_by_name, created_at, sample)
     VALUES ($1, $2, $3, 'lookalike', 'Recent sign-ups · lookalike 1% IN', $4, 'IN', 1, $5, 'ready', false, 4500000, $6, $7, $8, $6, true)`,
    [SEED_ADS.lookalike, SEED_ADS.meta, brand, SEED_ADS.audience, `meta-lal-seed${sha256(metaAccount.external_id).slice(8, 16)}`, at(-9), people.marketer.id, people.marketer.name],
  );
  await client.query(`INSERT INTO ads.audience_log (audience_id, at, kind, trigger, sample) VALUES ($1, $2, 'lookalike', 'person', true)`, [SEED_ADS.lookalike, at(-9)]);
}
