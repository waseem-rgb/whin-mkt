// M13 system test fix round (MF1, CW5): where synced ad spend goes, and which hand-made spend
// entries are the same bill (WD-183). Plain functions on a database client, so the sync, the
// accounts screen, pacing and the seed all use the same rules.
//  - The budget line of a WHIN campaign's ad spend: the campaign's "ads" channel line of its plan
//    (same campaign name as the line the campaign is tied to; the same period first), else the line
//    it is tied to (its slot).
//  - A hand-made actual "ads" entry whose vendor names the platform is the same bill as an ad
//    campaign's synced days of that month when it is on one of the WHIN campaign's lines (any of its
//    ads lines or its slot line), or tagged to the WHIN campaign itself without a line, or when it
//    names the ad account (its id or name, in the vendor or description). Nothing else hides synced
//    days (an untagged "Google Ads" bill no longer hides every Google account).
import type pg from 'pg';
// Type imports only: the seed loads this file as it is (node strips the types).
import type { PlatformRules } from './ads-rules.js';

/** The platform's vendor words and synced vendor (PLATFORM_RULES[platform], passed in). */
export type VendorRules = Pick<PlatformRules, 'vendor' | 'vendorWords'>;
const monthOf = (day: string) => day.slice(0, 7);
const vendorNames = (vendor: string, rules: VendorRules) => rules.vendorWords.some((word) => vendor.toLowerCase().includes(word));

type Client = Pick<pg.ClientBase, 'query'>;

export type SpendLines = {
  planId: string;
  /** The line the WHIN campaign is tied to (its slot). */
  slotId: string;
  /** The campaign's "ads" channel lines in the plan's version in force. */
  adsSlotIds: string[];
  /** Where its synced spend goes: the first ads line, else the slot line. */
  postSlotId: string;
};

/** The budget lines of a WHIN campaign's ad spend (null: the campaign is not tied to a budget line). */
export async function campaignSpendLines(client: Client, campaignId: string): Promise<SpendLines | null> {
  const campaign = (await client.query<{ plan_id: string | null; slot_id: string | null }>('SELECT plan_id, slot_id FROM campaigns.campaigns WHERE id = $1 AND tenant_id = app.current_tenant_id()', [campaignId])).rows[0];
  if (!campaign?.plan_id || !campaign.slot_id) return null;
  const { rows } = await client.query<{ slot_id: string }>(
    `SELECT l.slot_id FROM planning.plans p
       JOIN planning.budget_lines own ON own.version_id = p.current_version_id AND NOT own.removed AND own.slot_id = $2
       JOIN planning.budget_lines l ON l.version_id = p.current_version_id AND NOT l.removed AND l.channel = 'ads' AND lower(btrim(l.campaign_name)) = lower(btrim(own.campaign_name))
      WHERE p.id = $1 AND p.tenant_id = app.current_tenant_id()
      ORDER BY (l.slot_id = own.slot_id) DESC, (l.period = own.period) DESC, l.position`,
    [campaign.plan_id, campaign.slot_id],
  );
  const adsSlotIds = rows.map((row) => row.slot_id);
  return { planId: campaign.plan_id, slotId: campaign.slot_id, adsSlotIds, postSlotId: adsSlotIds[0] ?? campaign.slot_id };
}

export type HandEntry = { id: string; entryDate: string; month: string; vendor: string; amount: string; currency: string; why: 'line' | 'campaign' | 'account' };

/** Whether a vendor or description names this ad account (its id, digits only or as written, or its name). */
export function namesAccount(text: string, account: { externalId: string; name: string }): boolean {
  const lower = text.toLowerCase();
  const flat = lower.replace(/[^a-z0-9]/g, '');
  const id = account.externalId.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (id.length >= 5 && flat.includes(id)) return true;
  const name = account.name.trim().toLowerCase();
  return name.length >= 4 && lower.includes(name);
}

/**
 * The hand-made spend entries that are the same bill as an ad campaign's synced days (WD-183), with
 * why: on the WHIN campaign's lines, tagged to the WHIN campaign, or naming the ad account.
 */
export async function coveringHandEntries(
  client: Client,
  platform: VendorRules,
  account: { externalId: string; name: string },
  campaignId: string | null,
  lines: SpendLines | null,
): Promise<HandEntry[]> {
  const slots = lines ? [...new Set([lines.slotId, ...lines.adsSlotIds])] : [];
  const { rows } = await client.query<{ id: string; entry_date: string; vendor: string; description: string; amount: string; currency: string; plan_id: string | null; slot_id: string | null; campaign_id: string | null }>(
    `SELECT id, entry_date::text, vendor, description, amount::text, currency::text, plan_id, slot_id, campaign_id FROM spend.entries
      WHERE tenant_id = app.current_tenant_id() AND NOT removed AND status = 'actual' AND channel = 'ads' AND ads_campaign_id IS NULL AND broadcast_id IS NULL
        AND lower(vendor) LIKE ANY ($1::text[])
      ORDER BY entry_date, created_at`,
    [platform.vendorWords.map((word) => `%${word}%`)],
  );
  const out: HandEntry[] = [];
  for (const row of rows) {
    if (!vendorNames(row.vendor, platform)) continue;
    const onLine = lines !== null && row.plan_id === lines.planId && row.slot_id !== null && slots.includes(row.slot_id);
    const onCampaign = campaignId !== null && row.campaign_id === campaignId && row.plan_id === null;
    const why = onLine ? 'line' : onCampaign ? 'campaign' : namesAccount(`${row.vendor} ${row.description}`, account) ? 'account' : null;
    if (why) out.push({ id: row.id, entryDate: row.entry_date, month: monthOf(row.entry_date), vendor: row.vendor, amount: row.amount, currency: row.currency.trim(), why });
  }
  return out;
}

export type AdCampaignRef = { id: string; name: string; campaign_id: string | null };

/**
 * Brings an ad campaign's synced spend entries in step with its days from `from` on (all days when
 * null): one actual entry per day with spend, of the mapped WHIN campaign and its ads budget line.
 * Days of a month with a hand-made entry for the same bill (WD-183) are left out (kept, marked
 * removed). Returns how many days are posted and left out.
 */
export async function postAdSpend(
  client: Client,
  platform: VendorRules,
  account: { externalId: string; name: string },
  campaign: AdCampaignRef,
  currency: string,
  from: string | null,
): Promise<{ posted: number; notPosted: number; amount: string }> {
  const lines = campaign.campaign_id ? await campaignSpendLines(client, campaign.campaign_id) : null;
  const covered = new Set((await coveringHandEntries(client, platform, account, campaign.campaign_id, lines)).map((entry) => entry.month));
  const target = lines ? { planId: lines.planId, slotId: lines.postSlotId } : null;
  const { rows: days } = await client.query<{ day: string; spend: string; currency: string; entry_id: string | null; amount: string | null; removed: boolean | null; plan_id: string | null; slot_id: string | null; entry_campaign: string | null }>(
    `SELECT d.day::text, d.spend::text, d.currency::text, e.id AS entry_id, e.amount::text, e.removed, e.plan_id, e.slot_id, e.campaign_id AS entry_campaign
       FROM ads.campaign_days d LEFT JOIN spend.entries e ON e.ads_campaign_id = d.ad_campaign_id AND e.ads_day = d.day
      WHERE d.ad_campaign_id = $1 AND ($2::date IS NULL OR d.day >= $2::date) ORDER BY d.day`,
    // Whole months, so a month entered by hand is left out (or put back) for every one of its days.
    [campaign.id, from === null ? null : `${monthOf(from)}-01`],
  );
  const vendor = platform.vendor;
  const description = `${vendor} · ${campaign.name}`.slice(0, 500);
  let posted = 0;
  let notPosted = 0;
  let total = 0;
  for (const day of days) {
    const want = Number(day.spend) > 0 && day.currency.trim() === currency && !covered.has(monthOf(day.day));
    if (Number(day.spend) > 0 && covered.has(monthOf(day.day))) notPosted += 1;
    // Mapped: the WHIN campaign's ads line. Unmapped: a line a person tagged it to stays; the line it
    // had from an earlier mapping (the entry still names that campaign) goes with the mapping.
    const fromMapping = day.entry_campaign !== null;
    const planId = campaign.campaign_id ? (target?.planId ?? null) : fromMapping ? null : (day.plan_id ?? null);
    const slotId = campaign.campaign_id ? (target?.slotId ?? null) : fromMapping ? null : (day.slot_id ?? null);
    if (!day.entry_id) {
      // A day held back by a hand entry is kept too, marked removed (it shows as left out and comes back when the entry goes).
      const held = !want && Number(day.spend) > 0 && day.currency.trim() === currency;
      if (!want && !held) continue;
      await client.query(
        `INSERT INTO spend.entries (entry_date, amount, currency, vendor, description, channel, plan_id, slot_id, status, campaign_id, ads_campaign_id, ads_day, created_by_name, removed)
         VALUES ($1, $2::numeric, $3, $4, $5, 'ads', $6, $7, 'actual', $8, $9, $1, 'WHIN-MKT (ads sync)', $10)`,
        [day.day, day.spend, currency, vendor, description, planId, slotId, campaign.campaign_id, campaign.id, held],
      );
      if (held) continue;
      posted += 1;
      total += Number(day.spend);
      continue;
    }
    if (!want) {
      // Left out (but kept on the mapping's campaign and line, so it comes back in the right place).
      if (!day.removed || day.entry_campaign !== campaign.campaign_id || day.plan_id !== planId || day.slot_id !== slotId)
        await client.query('UPDATE spend.entries SET removed = true, campaign_id = $2, plan_id = $3, slot_id = $4, updated_at = now() WHERE id = $1', [day.entry_id, campaign.campaign_id, planId, slotId]);
      continue;
    }
    const same = !day.removed && day.amount !== null && Number(day.amount) === Number(day.spend) && day.entry_campaign === campaign.campaign_id && day.plan_id === planId && day.slot_id === slotId;
    if (!same)
      await client.query(`UPDATE spend.entries SET amount = $2::numeric, removed = false, campaign_id = $3, plan_id = $4, slot_id = $5, description = $6, updated_at = now() WHERE id = $1`, [
        day.entry_id,
        day.spend,
        campaign.campaign_id,
        planId,
        slotId,
        description,
      ]);
    posted += 1;
    total += Number(day.spend);
  }
  return { posted, notPosted, amount: total.toFixed(2) };
}
