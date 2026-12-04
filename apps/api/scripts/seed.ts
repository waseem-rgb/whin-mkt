// `pnpm db:seed`: two sample companies with brands and sample people, for trying WHIN-MKT on this
// Mac (local mode has no public sign-up). Safe to run again: nothing is duplicated, and nothing a
// person changed is overwritten. Passwords come from SEED_USER_PASSWORD in .env (local only).
import pg from 'pg';
import { insertLocalUser } from '../src/modules/identity/local-users.ts';
import { hashPassword } from '../src/modules/identity/password.ts';
import { databaseUrls, loadLocalEnv, refuseInProduction } from './db-config.ts';
import { seedContactSamples } from './seed-contacts.ts';
import { seedPrivacySamples } from './seed-privacy.ts';
import { seedSegmentSamples } from './seed-segments.ts';
import { seedInboxSamples } from './seed-inbox.ts';
import { seedCampaignSamples } from './seed-campaigns.ts';
import { seedContentSamples } from './seed-content.ts';
import { seedTemplateSamples } from './seed-templates.ts';
import { seedPlanSamples } from './seed-plans.ts';
import { seedSpendSamples } from './seed-spend.ts';
import { seedEmailReportSamples, seedEmailSamples, seedSendSamples } from './seed-email.ts';
import { seedMessagingSamples, seedWhatsAppSamples, seedBroadcastSamples } from './seed-messaging.ts';
import { seedConversationPushSamples } from './seed-conversations-push.ts';
import { seedAdLeadSamples } from './seed-ad-leads.ts';
import { seedSiteRoiSamples } from './seed-sites-roi.ts';
import { seedLeadPipeline } from './seed-lead-pipeline.ts';
import { seedLeadSamples } from './seed-leads.ts';
import { SEED_PAGES, seedPageSamples } from './seed-pages.ts';
import { seedJourneySamples } from './seed-journeys.ts';
import { seedAnalyticsSamples } from './seed-analytics.ts';
import { seedReportSamples } from './seed-reports.ts';
import { seedPageAnalyticsSeo } from './seed-page-analytics-seo.ts';
import { seedTrackingSamples, syncSampleConsentedStats } from './seed-tracking.ts';
import { seedSocialSamples } from './seed-social.ts';
import { seedSocialInboxSamples } from './seed-social-inbox.ts';
import { seedAdsSamples } from './seed-ads.ts';
import { seedEventSamples } from './seed-events.ts';
import { seedLoyaltySamples } from './seed-loyalty.ts';
import { seedSurveySamples } from './seed-surveys.ts';
import { seedAutopilotSamples } from './seed-autopilot.ts';

type Role = 'owner' | 'marketing_manager' | 'marketer' | 'viewer' | 'agency';

type SampleCompany = {
  id: string;
  legalName: string;
  displayName: string;
  country: 'IN' | 'AE';
  currency: string;
  timeZone: string;
  fiscalYearStartMonth: number;
  jurisdiction: 'mainland' | null;
  numberFormat: 'lakh' | 'international';
  brands: { name: string; language: 'en' | 'ar' | 'hi' }[];
};

export const DESERT_BLOOM_ID = 'a1e00000-0000-4000-8000-000000000001';
export const LOTUS_ID = 'a1e00000-0000-4000-8000-000000000002';

export const SAMPLE_COMPANIES: SampleCompany[] = [
  {
    id: DESERT_BLOOM_ID,
    legalName: 'Desert Bloom Trading LLC',
    displayName: 'Desert Bloom',
    country: 'AE',
    currency: 'AED',
    timeZone: 'Asia/Dubai',
    fiscalYearStartMonth: 1,
    jurisdiction: 'mainland',
    numberFormat: 'international',
    brands: [{ name: 'Desert Bloom', language: 'ar' }],
  },
  {
    id: LOTUS_ID,
    legalName: 'Lotus Retail Pvt Ltd',
    displayName: 'Lotus Retail',
    country: 'IN',
    currency: 'INR',
    timeZone: 'Asia/Kolkata',
    fiscalYearStartMonth: 4,
    jurisdiction: null,
    numberFormat: 'lakh',
    brands: [
      { name: 'Lotus Home', language: 'en' },
      { name: 'Lotus Kids', language: 'hi' },
    ],
  },
];

/** A membership: company, role and, for Agency, the names of the brands they work on (M00-05). */
type SampleMembership = [string, Role] | [string, 'agency', string[]];

export const SAMPLE_USERS: { email: string; name: string; language: 'en' | 'ar' | 'hi'; memberships: SampleMembership[] }[] = [
  { email: 'owner@desertbloom.test', name: 'Layla Haddad', language: 'en', memberships: [[DESERT_BLOOM_ID, 'owner']] },
  { email: 'owner@lotusretail.test', name: 'Priya Sharma', language: 'en', memberships: [[LOTUS_ID, 'owner']] },
  { email: 'marketer@lotusretail.test', name: 'Arjun Mehta', language: 'en', memberships: [[LOTUS_ID, 'marketer']] },
  // M00-05: one sample person per role.
  { email: 'manager@lotusretail.test', name: 'Kavya Nair', language: 'en', memberships: [[LOTUS_ID, 'marketing_manager']] },
  { email: 'viewer@lotusretail.test', name: 'Rohan Gupta', language: 'en', memberships: [[LOTUS_ID, 'viewer']] },
  {
    email: 'agency@example.test',
    name: 'Sam Agency',
    language: 'en',
    memberships: [
      [DESERT_BLOOM_ID, 'agency', ['Desert Bloom']],
      // Lotus Home only: the agency does not see Lotus Kids.
      [LOTUS_ID, 'agency', ['Lotus Home']],
    ],
  },
];

/** Creates whatever of the sample data is missing. Runs each company's rows inside that company. */
export async function seed(adminUrl: string, password: string, log = console.log): Promise<void> {
  // R1 CW-6: never sample people with a known password in a production database.
  refuseInProduction('db:seed');
  const client = new pg.Client({ connectionString: adminUrl });
  await client.connect();
  try {
    const passwordHash = await hashPassword(password);
    await client.query('BEGIN');
    const userIds = new Map<string, string>();
    for (const user of SAMPLE_USERS) {
      const { rows } = await client.query<{ id: string }>('SELECT id FROM identity.users WHERE email = $1', [user.email]);
      userIds.set(user.email, rows[0]?.id ?? (await insertLocalUser(client, { ...user, passwordHash })));
    }
    for (const company of SAMPLE_COMPANIES) {
      // The same as the API's Database.inTenant: row-level security applies to these rows too.
      await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [company.id]);
      await client.query(
        `INSERT INTO tenant.companies (id, legal_name, display_name, country, currency, time_zone,
           fiscal_year_start_month, jurisdiction, number_format)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) ON CONFLICT (id) DO NOTHING`,
        [
          company.id,
          company.legalName,
          company.displayName,
          company.country,
          company.currency,
          company.timeZone,
          company.fiscalYearStartMonth,
          company.jurisdiction,
          company.numberFormat,
        ],
      );
      for (const brand of company.brands) {
        await client.query(
          `INSERT INTO tenant.brands (name, default_language) VALUES ($1, $2)
           ON CONFLICT (tenant_id, lower(name)) DO NOTHING`,
          [brand.name, brand.language],
        );
      }
      for (const user of SAMPLE_USERS) {
        for (const [companyId, role, brands] of user.memberships) {
          if (companyId !== company.id) continue;
          const { rowCount } = await client.query(
            `INSERT INTO identity.memberships (user_id, role) VALUES ($1, $2) ON CONFLICT (user_id, tenant_id) DO NOTHING`,
            [userIds.get(user.email), role],
          );
          // Only for a new membership: brands an owner changed later are never put back.
          if (rowCount && brands) {
            await client.query(
              `INSERT INTO identity.membership_brands (user_id, brand_id)
               SELECT $1, id FROM tenant.brands WHERE name = ANY($2::text[]) AND tenant_id = current_setting('app.tenant_id')::uuid`,
              [userIds.get(user.email), brands],
            );
          }
        }
      }
      // M00-08: sample approval requests in the Inbox.
      await seedInboxSamples(client, company.country, new Map(SAMPLE_USERS.map((user) => [user.email, { id: userIds.get(user.email)!, name: user.name }])));
      // M01-01, M01-03, M01-04: sample contacts, consent, timeline and privacy notices.
      const owners = SAMPLE_USERS.filter((user) => user.memberships.some(([id, role]) => id === company.id && (role === 'owner' || role === 'marketer' || role === 'marketing_manager')));
      await seedContactSamples(client, company.country, owners.map((user) => userIds.get(user.email)!));
      // M01-05, M01-08: sample rights requests (one overdue) and preference links.
      await seedPrivacySamples(client, company.country);
      // M01-06: three sample segments and a static list.
      await seedSegmentSamples(client, company.country);
      // M03-01, M03-02: a sample marketing plan (Lotus approved, Desert Bloom draft).
      const person = (email: string) => ({ id: userIds.get(email)!, name: SAMPLE_USERS.find((user) => user.email === email)!.name });
      await seedPlanSamples(client, company.country, person(company.country === 'IN' ? 'owner@lotusretail.test' : 'owner@desertbloom.test'), company.country === 'IN' ? person('manager@lotusretail.test') : null);
      await seedSpendSamples(client, company.country, person(company.country === 'IN' ? 'owner@lotusretail.test' : 'owner@desertbloom.test'));
      // M04-01, M04-04: sample campaigns (Desert Bloom's waits in the Inbox, raised by the agency).
      await seedCampaignSamples(client, company.country, person(company.country === 'IN' ? 'owner@lotusretail.test' : 'owner@desertbloom.test'), person(company.country === 'IN' ? 'marketer@lotusretail.test' : 'agency@example.test'));
      // M05-01, M05-02: sample brand kits, folders and assets (the Diwali banner is used in the Diwali offer).
      await seedContentSamples(client, company.country, person(company.country === 'IN' ? 'owner@lotusretail.test' : 'owner@desertbloom.test'));
      // M05-03, M05-04: sample templates (Lotus: Approved, Awaiting approval, Rejected, Draft; Desert Bloom: an Arabic Draft).
      await seedTemplateSamples(client, company.country, company.country === 'IN' ? { author: person('marketer@lotusretail.test'), approver: person('manager@lotusretail.test') } : { author: person('agency@example.test'), approver: null });
      // M06-06, M06-01: sample email set-ups (Lotus Home verified, Lotus Kids sandbox, Desert Bloom SMTP without DMARC).
      await seedEmailSamples(client, company.country, person(company.country === 'IN' ? 'owner@lotusretail.test' : 'owner@desertbloom.test'));
      // M06-03, M06-04: a sent and a scheduled email for Lotus Home, and suppressions of each reason.
      await seedSendSamples(client, company.country, person(company.country === 'IN' ? 'marketer@lotusretail.test' : 'owner@desertbloom.test'), company.country === 'IN' ? person('manager@lotusretail.test') : null);
      // M06-05: links, opens (some by Apple's proxy), clicks and attributed orders for the Diwali email.
      await seedEmailReportSamples(client, company.country);
      // M07-09: WhatsApp and SMS set-ups on the mock providers (Lotus Home: WhatsApp + SMS India with DLT ids; Desert Bloom: SMS UAE with AD- sender).
      await seedMessagingSamples(client, company.country, person(company.country === 'IN' ? 'owner@lotusretail.test' : 'owner@desertbloom.test'));
      // M07-01, M07-02: WhatsApp numbers (Lotus Home: two, GREEN and YELLOW; Desert Bloom: one) and templates at Meta (approved, pending, rejected; Desert Bloom: an approved Arabic one).
      await seedWhatsAppSamples(client, company.country, person(company.country === 'IN' ? 'marketer@lotusretail.test' : 'owner@desertbloom.test'), company.country === 'IN' ? person('manager@lotusretail.test') : null);
      // M07-03, M07-05, M07-06: broadcasts (Lotus Home: a sent WhatsApp broadcast with stats and its cost charged, a scheduled India promotional SMS; Desert Bloom: a UAE SMS asked for after 18:00, moved to 09:00).
      await seedBroadcastSamples(client, company.country, person(company.country === 'IN' ? 'marketer@lotusretail.test' : 'owner@desertbloom.test'));
      // M07-04, M07-07: Lotus Home conversations (inside / outside the 24-hour window, one assigned with a note and a tag, a built-in lead) and push (VAPID made now, subscribers, a sent push with stats).
      if (company.country === 'IN') await seedConversationPushSamples(client, company.country, person('owner@lotusretail.test'), person('marketer@lotusretail.test'));
      // M08-01, M08-04: forms (Lotus Home's Diwali gift enquiry with answers; Desert Bloom's Arabic showroom form), won / lost leads and a scoring model with scores, history and one MQL.
      await seedLeadSamples(client, company.country, person(company.country === 'IN' ? 'owner@lotusretail.test' : 'owner@desertbloom.test'));
      // M08-05, M08-09: the Lotus Home lead pipeline (owner rules with round robin, SLA hours, an SLA alert in the Inbox, a lead handed to WHIN-CRM's mock and accepted there, a webhook source, CSV and WhatsApp leads, auto-reply results).
      if (company.country === 'IN') await seedLeadPipeline(client, company.country, { owner: person('owner@lotusretail.test'), marketer: person('marketer@lotusretail.test'), manager: person('manager@lotusretail.test') });
      // M08-06, M08-08: Lotus Home's Meta Lead Ads connection (mock) with two leads and its health log, a click-to-WhatsApp lead, and the missed-call number +91 80000 00123 with one missed-call lead.
      if (company.country === 'IN') await seedAdLeadSamples(client, company.country, { owner: person('owner@lotusretail.test'), marketer: person('marketer@lotusretail.test'), manager: person('manager@lotusretail.test') });
      // M08-02, M08-03: landing pages (Lotus Home's Diwali gift guide, published v2 on diwali.lotus-home.example; Desert Bloom's Arabic draft) and an A/B pop-up with results.
      await seedPageSamples(client, company.country, person(company.country === 'IN' ? 'marketer@lotusretail.test' : 'owner@desertbloom.test'));
      // M08-07, M08-10, M08-08: lead sites (Lotus Home on IndiaMART by email with two leads, one won ₹72,000; Desert Bloom on Bayut with one won lead, AED 9,500), the IndiaMART subscription cost and Lotus Home's WhatsApp qualifying flow.
      await seedSiteRoiSamples(client, company.country, person(company.country === 'IN' ? 'owner@lotusretail.test' : 'owner@desertbloom.test'), person(company.country === 'IN' ? 'marketer@lotusretail.test' : 'owner@desertbloom.test'));
      // M09-02, M09-03, M09-04: Lotus Home's live "Diwali welcome" journey with four enrolments at different steps and journey settings; Desert Bloom's Arabic birthday journey in draft (with a Birthday date field).
      await seedJourneySamples(client, company.country, person(company.country === 'IN' ? 'marketer@lotusretail.test' : 'owner@desertbloom.test'));
      // M10-02, M10-03, M10-04: touchpoints the attribution models disagree on (Lotus Home: Republic Day search ad, Diwali Meta ad lead, Diwali email and WhatsApp clicks, two won deals; Desert Bloom: an AED won deal after a Ramadan Instagram ad) and campaign spend.
      await seedAnalyticsSamples(client, company.country, person(company.country === 'IN' ? 'owner@lotusretail.test' : 'owner@desertbloom.test'));
      // M11-01, M11-02, M11-03: Lotus Home's site script installed with 14 days of page views and custom events, the India cookie banner (EN/HI) and Diwali short links with clicks; Desert Bloom's Arabic banner.
      await seedTrackingSamples(client, company.country, person(company.country === 'IN' ? 'owner@lotusretail.test' : 'owner@desertbloom.test'), person(company.country === 'IN' ? 'marketer@lotusretail.test' : 'owner@desertbloom.test'));
      // M11-04, M11-05: Lotus Home's page analytics (twelve more visitors with consent, three in the last 20 minutes, newsletter sign-ups) and yesterday's SEO check of the Diwali gift guide and www.lotus-home.example / lotusretail.example (mock crawler).
      await seedPageAnalyticsSeo(client, company.country, person(company.country === 'IN' ? 'marketer@lotusretail.test' : 'owner@desertbloom.test'));
      // M11 system test CW10: Lotus Home's numbers with consent from those sample events (Overview and Pages agree).
      if (company.country === 'IN') await syncSampleConsentedStats(client, SEED_PAGES.lotusSite);
      // M10-01, M10-05: Lotus Retail's shared "Weekly overview" dashboard and one earlier Analyst weekly report per company (Lotus in English, Desert Bloom in Arabic) in the Inbox.
      await seedSocialSamples(client, company.country, company.country === 'IN' ? { owner: person('owner@lotusretail.test'), marketer: person('marketer@lotusretail.test'), manager: person('manager@lotusretail.test') } : { owner: person('owner@desertbloom.test'), marketer: person('owner@desertbloom.test'), manager: null });
      // M12-03, M12-04: Lotus Home's comments, direct messages and mentions (negative ones, one assigned, one made a lead), keywords "Lotus Home" and "Diwali sale" with a recent spike; Desert Bloom's Arabic items and keyword.
      await seedSocialInboxSamples(client, company.country, company.country === 'IN' ? { owner: person('owner@lotusretail.test'), marketer: person('marketer@lotusretail.test') } : { owner: person('owner@desertbloom.test'), marketer: person('owner@desertbloom.test') });
      // M13-01, M13-02: ad accounts with synced spend mapped to Diwali / Ramadan, an ad audience with a look-alike.
      await seedAdsSamples(client, company.country, company.country === 'IN' ? { owner: person('owner@lotusretail.test'), marketer: person('marketer@lotusretail.test') } : { owner: person('owner@desertbloom.test'), marketer: person('owner@desertbloom.test') });
      // M14-01, M14-03: Lotus Home's Diwali showroom evening (nearly full, a waitlist), a webinar and a hybrid design day happening now with check-ins; Desert Bloom's Arabic Ramadan evening.
      await seedEventSamples(client, company.country, company.country === 'IN' ? { owner: person('owner@lotusretail.test'), marketer: person('marketer@lotusretail.test') } : { owner: person('owner@desertbloom.test'), marketer: person('owner@desertbloom.test') });
      // M15-01, M15-02, M15-03: Lotus Rewards (Silver / Gold, members with balances, points expiring soon, rewards and redemptions, a rewarded and a flagged referral); Desert Bloom's Arabic programme.
      await seedLoyaltySamples(client, company.country);
      // M16-01, M16-02, M16-03: Lotus Home's Customer NPS (promoters, a passive, detractors with comments about delivery and price), Delivery CSAT and an anonymous showroom survey in draft; Desert Bloom's Arabic NPS.
      await seedSurveySamples(client, company.country, person(company.country === 'IN' ? 'owner@lotusretail.test' : 'owner@desertbloom.test'));
      // M17-01, M17-02, M17-03: this week's agent plan in the Inbox (Lotus in English with last week's outcome report; Desert Bloom in Arabic, company default Autopilot), the Lotus Owner in Autopilot mode, profiling consent for Desert Bloom's customers.
      await seedAutopilotSamples(client, company.country, person(company.country === 'IN' ? 'owner@lotusretail.test' : 'owner@desertbloom.test'));
      await seedReportSamples(client, company.country, person(company.country === 'IN' ? 'owner@lotusretail.test' : 'owner@desertbloom.test'));
    }
    await client.query('COMMIT');
    log(`Sample data ready: ${SAMPLE_COMPANIES.length} companies, ${SAMPLE_USERS.length} sign-ins (password: SEED_USER_PASSWORD in .env).`);
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    await client.end();
  }
}

if (import.meta.main) {
  loadLocalEnv();
  const password = process.env.SEED_USER_PASSWORD;
  if (!password || password.length < 10) {
    throw new Error('SEED_USER_PASSWORD is not set (10+ characters). Copy it from .env.example into .env.');
  }
  await seed(databaseUrls().adminUrl, password);
}
