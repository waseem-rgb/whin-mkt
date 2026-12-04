// M15-01, M15-02, M15-03 (`pnpm db:seed`): sample loyalty programmes.
// - Lotus Retail (India): "Lotus Rewards" (messages from Lotus Home), points from purchases
//   recorded in WHIN-MKT, 1 point per ₹100 plus 500 points on sofas, fixed expiry after 12 months
//   (warning 30 days before). Tiers Silver (from 0) and Gold (from 2,000 points in 12 months,
//   × 1.5). Every sample customer with a store purchase is a member; Aarav Sharma and Meera Joshi
//   bought sofas (Gold); three members have points from last year that expire in about two weeks.
//   Rewards: ₹500 voucher (1,000), free cushion set (2,000, 40 in stock), 10% off (3,500). Aarav
//   has an unused ₹500 code, Meera used her cushion set. Referrals: Aarav → Rohan Das (rewarded on
//   Rohan's first purchase), Kabir Singh → Riya Kapoor (flagged: same device and network, waiting
//   for review), Aarav → Neha Agarwal (signed up, no purchase yet).
// - Desert Bloom (UAE): "مكافآت ديزرت بلوم" in Arabic first, 1 point per AED 10, rolling expiry,
//   tiers فضي / ذهبي, two Arabic rewards, members from the sample purchases.
// Seeding again adds nothing.
import { createHash } from 'node:crypto';
import type pg from 'pg';
import { type EarnRule, localDate, pointsFor } from '../src/modules/loyalty/loyalty-rules.ts';

const fixed = (c: 'a' | 'b', kind: number, n: number) => `10a10000-0000-4000-8000-${c === 'a' ? '1' : '2'}${kind}${String(n).padStart(10, '0')}`;
export const SEED_LOYALTY = {
  lotusProgramme: fixed('a', 1, 1),
  silver: fixed('a', 2, 1),
  gold: fixed('a', 2, 2),
  voucher: fixed('a', 3, 1),
  cushions: fixed('a', 3, 2),
  tenOff: fixed('a', 3, 3),
  rewardedReferral: fixed('a', 4, 1),
  flaggedReferral: fixed('a', 4, 2),
  openReferral: fixed('a', 4, 3),
  desertProgramme: fixed('b', 1, 1),
};
const hex = (value: string) => createHash('sha256').update(value).digest('hex');
const codeFor = (seed: string) => {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const digest = createHash('sha256').update(seed).digest();
  return Array.from(digest.subarray(0, 10), (byte) => alphabet[byte % alphabet.length]).join('');
};

type Contact = { id: string; name: string };

export async function seedLoyaltySamples(client: pg.Client, country: 'IN' | 'AE'): Promise<void> {
  const { rows: tables } = await client.query(`SELECT to_regclass('loyalty.programmes') AS found`);
  if (!tables[0].found) return;
  const tenantId = (await client.query<{ id: string }>(`SELECT current_setting('app.tenant_id') AS id`)).rows[0]!.id;
  if ((await client.query('SELECT 1 FROM loyalty.programmes WHERE tenant_id = $1', [tenantId])).rowCount) return;
  const india = country === 'IN';
  const c = india ? 'a' : 'b';
  const brand = (await client.query<{ id: string }>(`SELECT id FROM tenant.brands WHERE name = $1 AND tenant_id = $2`, [india ? 'Lotus Home' : 'Desert Bloom', tenantId])).rows[0]?.id;
  if (!brand) return;
  const currency = india ? 'INR' : 'AED';
  const zone = india ? 'Asia/Kolkata' : 'Asia/Dubai';
  const now = (await client.query<{ now: Date }>('SELECT now() AS now')).rows[0]!.now;
  const day = 86_400_000;
  const contact = async (name: string): Promise<Contact | null> =>
    (await client.query<Contact>(`SELECT id, display_name AS name FROM contacts.contacts WHERE tenant_id = $1 AND display_name = $2 AND sample ORDER BY created_at LIMIT 1`, [tenantId, name])).rows[0] ?? null;

  // ---- programme, tiers, rules, rewards
  const programmeId = india ? SEED_LOYALTY.lotusProgramme : SEED_LOYALTY.desertProgramme;
  await client.query(
    `INSERT INTO loyalty.programmes (id, name, brand_id, source, source_since, expiry_kind, expiry_months, warn_days, tier_period_months, referrer_points, friend_points, sample, created_at)
     VALUES ($1, $2, $3, 'mkt', $4, $5, 12, 30, 12, $6, $7, true, $4)`,
    [programmeId, JSON.stringify(india ? { en: 'Lotus Rewards', hi: 'लोटस रिवॉर्ड्स' } : { ar: 'مكافآت ديزرت بلوم', en: 'Desert Bloom Rewards' }), brand, new Date(now.getTime() - 400 * day), india ? 'fixed' : 'rolling', india ? 500 : 100, india ? 250 : 50],
  );
  const silver = india ? SEED_LOYALTY.silver : fixed('b', 2, 1);
  const gold = india ? SEED_LOYALTY.gold : fixed('b', 2, 2);
  const goldAt = india ? 2000 : 500;
  await client.query(
    `INSERT INTO loyalty.tiers (id, name, min_points, multiplier, benefits, sample) VALUES ($1, $2, 0, 1, $3, true), ($4, $5, $6, 1.5, $7, true)`,
    india
      ? [silver, JSON.stringify({ en: 'Silver', hi: 'सिल्वर' }), JSON.stringify({ en: 'Birthday offer and member-only previews.', hi: 'जन्मदिन ऑफ़र और केवल सदस्यों के लिए प्रीव्यू।' }), gold, JSON.stringify({ en: 'Gold', hi: 'गोल्ड' }), goldAt, JSON.stringify({ en: '1.5× points, free delivery and a design consultation.', hi: '1.5× पॉइंट, मुफ़्त डिलीवरी और डिज़ाइन सलाह।' })]
      : [silver, JSON.stringify({ ar: 'فضي', en: 'Silver' }), JSON.stringify({ ar: 'عروض أعياد الميلاد ومعاينات للأعضاء فقط.', en: 'Birthday offers and member-only previews.' }), gold, JSON.stringify({ ar: 'ذهبي', en: 'Gold' }), goldAt, JSON.stringify({ ar: 'نقاط × 1.5 وتوصيل مجاني.', en: '1.5× points and free delivery.' })],
  );
  const amountRule = fixed(c, 5, 1);
  const productRule = fixed(c, 5, 2);
  const rules: EarnRule[] = [
    { id: amountRule, kind: 'amount', points: 1, perAmount: india ? '100' : '10', minAmount: null, maxAmount: null, matchField: null, matchText: null, multiplier: '1', active: true },
    { id: productRule, kind: 'product', points: india ? 500 : 50, perAmount: null, minAmount: null, maxAmount: null, matchField: 'category', matchText: india ? 'Sofas' : 'Majlis', multiplier: '1', active: true },
  ];
  await client.query(
    `INSERT INTO loyalty.earn_rules (id, name, kind, points, per_amount, position, sample) VALUES ($1, $2, 'amount', 1, $3, 0, true);`,
    [amountRule, india ? '1 point per ₹100' : 'نقطة لكل 10 دراهم', india ? '100' : '10'],
  );
  await client.query(`INSERT INTO loyalty.earn_rules (id, name, kind, points, match_field, match_text, position, sample) VALUES ($1, $2, 'product', $3, 'category', $4, 1, true)`, [productRule, india ? 'Sofa bonus' : 'مكافأة المجلس', india ? 500 : 50, india ? 'Sofas' : 'Majlis']);
  const rewards = india
    ? [
        [SEED_LOYALTY.voucher, { en: '₹500 voucher', hi: '₹500 वाउचर' }, 1000, 'fixed', '500', null],
        [SEED_LOYALTY.cushions, { en: 'Free cushion set', hi: 'मुफ़्त कुशन सेट' }, 2000, 'fixed', '1500', 40],
        [SEED_LOYALTY.tenOff, { en: '10% off your next order', hi: 'अगले ऑर्डर पर 10% छूट' }, 3500, 'percent', '10', null],
      ]
    : [
        [fixed('b', 3, 1), { ar: 'قسيمة بقيمة 50 درهمًا', en: 'AED 50 voucher' }, 300, 'fixed', '50', null],
        [fixed('b', 3, 2), { ar: 'خصم 10٪ على طلبك القادم', en: '10% off your next order' }, 600, 'percent', '10', null],
      ];
  for (const [index, [id, name, cost, kind, value, stock]] of rewards.entries()) {
    await client.query(`INSERT INTO loyalty.rewards (id, name, points_cost, kind, value, currency, stock, position, sample) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, true)`, [id, JSON.stringify(name), cost, kind, value, currency, stock, index]);
  }

  // ---- extra purchases: sofas (Gold) and last year's purchases whose points expire soon
  const purchase = async (who: Contact | null, daysAgo: number, order: string, amount: string, item: string, category: string) => {
    if (!who) return;
    await client.query(
      `INSERT INTO contacts.events (tenant_id, contact_id, type, occurred_at, summary, source, amount, currency) VALUES ($1, $2, 'purchase', $3, $4, 'store', $5, $6)`,
      [tenantId, who.id, new Date(now.getTime() - daysAgo * day), JSON.stringify({ order, item, category }), amount, currency],
    );
  };
  if (india) {
    await purchase(await contact('Aarav Sharma'), 40, 'LR-2026S01', '185000.00', 'Three-seater sofa', 'Sofas');
    await purchase(await contact('Meera Joshi'), 55, 'LR-2026S02', '142000.00', 'Corner sofa', 'Sofas');
    await purchase(await contact('Ananya Iyer'), 352, 'LR-2025E01', '24000.00', 'Dining chairs', 'Dining');
    await purchase(await contact('Diya Reddy'), 350, 'LR-2025E02', '18500.00', 'Bookshelf', 'Storage');
    await purchase(await contact('Pooja Menon'), 348, 'LR-2025E03', '31000.00', 'Bed frame', 'Bedroom');
  } else {
    await purchase(await contact('Fatima Al Mansoori'), 30, 'DB-2026M01', '6400.00', 'Majlis set', 'Majlis');
  }

  // ---- members and their earned points (by the rules above, as the worker would have)
  const purchases = (await client.query<{ contact_id: string; occurred_at: Date; amount: string; summary: Record<string, string> }>(
    `SELECT e.contact_id, e.occurred_at, e.amount::text, e.summary FROM contacts.events e JOIN contacts.contacts c ON c.id = e.contact_id
      WHERE e.tenant_id = $1 AND e.type = 'purchase' AND e.source = 'store' AND c.sample AND c.status = 'active' AND e.currency = $2 ORDER BY e.occurred_at`,
    [tenantId, currency],
  )).rows;
  const members = new Map<string, string>();
  let n = 0;
  for (const row of purchases) {
    let memberId = members.get(row.contact_id);
    if (!memberId) {
      n += 1;
      memberId = fixed(c, 6, n);
      await client.query(`INSERT INTO loyalty.members (id, contact_id, joined_via, joined_at, referral_code, sample) VALUES ($1, $2, 'purchase', $3, $4, true)`, [memberId, row.contact_id, row.occurred_at, codeFor(`${tenantId}:${row.contact_id}`)]);
      members.set(row.contact_id, memberId);
    }
    const { points } = pointsFor({ amount: row.amount, item: row.summary.item, category: row.summary.category }, rules, '1');
    const order = row.summary.order ?? row.summary.orderNumber;
    // Fixed expiry: the end of the local day 12 months after the purchase.
    const [y, m, d] = localDate(row.occurred_at, zone).split('-').map(Number) as [number, number, number];
    const expires = india ? new Date(Date.UTC(y, m - 1 + 12, d + 1) - 5.5 * 3_600_000) : null;
    await client.query(
      `INSERT INTO loyalty.ledger (tenant_id, member_id, kind, points, source, source_ref, idem_key, amount, currency, expires_at, multiplier, created_at, sample)
       VALUES ($1, $2, 'earn', $3, 'mkt_purchase', $4, $5, $6, $7, $8, 1, $9, true) ON CONFLICT DO NOTHING`,
      [tenantId, memberId, points, `${row.contact_id}:order:${order}`, `mkt:${row.contact_id}:order:${order}:earn`, row.amount, currency, expires, row.occurred_at],
    );
  }
  const memberOf = async (name: string) => {
    const who = await contact(name);
    return who ? { contact: who, member: members.get(who.id) ?? null } : null;
  };

  if (india) {
    // ---- redemptions
    const aarav = await memberOf('Aarav Sharma');
    const meera = await memberOf('Meera Joshi');
    if (aarav?.member) {
      const id = fixed('a', 7, 1);
      await client.query(`INSERT INTO loyalty.ledger (tenant_id, member_id, kind, points, source, source_ref, idem_key, created_at, sample) VALUES ($1, $2, 'redeem', -1000, 'redemption', $3, $4, $5, true)`, [tenantId, aarav.member, `redemption:${id}`, `redeem:${id}`, new Date(now.getTime() - 6 * day)]);
      await client.query(
        `INSERT INTO loyalty.redemptions (id, tenant_id, member_id, reward_id, points, kind, value, currency, delivery, code, status, expires_at, created_by_name, created_at, sample)
         VALUES ($1, $2, $3, $4, 1000, 'fixed', 500, 'INR', 'code', 'LOY-7HQ2KD9M', 'issued', $5, 'Arjun Mehta', $6, true)`,
        [id, tenantId, aarav.member, SEED_LOYALTY.voucher, new Date(now.getTime() + 84 * day), new Date(now.getTime() - 6 * day)],
      );
      await client.query(`INSERT INTO loyalty.messages (tenant_id, member_id, kind, key, status, created_at, sample) VALUES ($1, $2, 'reward_issued', $3, 'sent', $4, true)`, [tenantId, aarav.member, `reward:${id}`, new Date(now.getTime() - 6 * day)]);
    }
    if (meera?.member) {
      const id = fixed('a', 7, 2);
      await client.query(`INSERT INTO loyalty.ledger (tenant_id, member_id, kind, points, source, source_ref, idem_key, created_at, sample) VALUES ($1, $2, 'redeem', -2000, 'redemption', $3, $4, $5, true)`, [tenantId, meera.member, `redemption:${id}`, `redeem:${id}`, new Date(now.getTime() - 20 * day)]);
      await client.query(
        `INSERT INTO loyalty.redemptions (id, tenant_id, member_id, reward_id, points, kind, value, currency, delivery, code, status, expires_at, used_at, used_ref, created_by_name, created_at, sample)
         VALUES ($1, $2, $3, $4, 2000, 'fixed', 1500, 'INR', 'code', 'LOY-C3SN8WPA', 'used', $5, $6, 'POS-88412', 'Kavya Nair', $7, true)`,
        [id, tenantId, meera.member, SEED_LOYALTY.cushions, new Date(now.getTime() + 70 * day), new Date(now.getTime() - 18 * day), new Date(now.getTime() - 20 * day)],
      );
    }
    // ---- referrals
    const rohan = await memberOf('Rohan Das');
    if (aarav?.member && rohan?.member) {
      const first = (await client.query<{ occurred_at: Date; amount: string; order: string }>(`SELECT occurred_at, amount::text, summary->>'order' AS order FROM contacts.events WHERE contact_id = $1 AND type = 'purchase' ORDER BY occurred_at LIMIT 1`, [rohan.contact.id])).rows[0]!;
      const id = SEED_LOYALTY.rewardedReferral;
      await client.query(
        `INSERT INTO loyalty.referrals (id, tenant_id, referrer_member_id, friend_contact_id, via, status, purchase_ref, purchase_amount, purchase_currency, purchase_at, rewarded_at, device_hash, ip_hash, created_at, sample)
         VALUES ($1, $2, $3, $4, 'link', 'rewarded', $5, $6, 'INR', $7, $7, $8, $9, $10, true)`,
        [id, tenantId, aarav.member, rohan.contact.id, `${rohan.contact.id}:order:${first.order}`, first.amount, first.occurred_at, hex('device-rohan'), hex('ip-rohan'), new Date(first.occurred_at.getTime() - 5 * day)],
      );
      await client.query(`INSERT INTO loyalty.ledger (tenant_id, member_id, kind, points, source, source_ref, idem_key, created_at, sample) VALUES ($1, $2, 'referral', 500, 'referral', $3, $4, $5, true), ($1, $6, 'referral', 250, 'referral', $3, $7, $5, true)`, [tenantId, aarav.member, `referral:${id}`, `referral:${id}:referrer`, first.occurred_at, rohan.member, `referral:${id}:friend`]);
      await client.query(`INSERT INTO loyalty.messages (tenant_id, member_id, kind, key, status, created_at, sample) VALUES ($1, $2, 'referral_rewarded', $3, 'sent', $4, true)`, [tenantId, aarav.member, `referral:${id}:${aarav.member}`, first.occurred_at]);
    }
    const kabir = await memberOf('Kabir Singh');
    const riya = await memberOf('Riya Kapoor');
    if (kabir?.member && riya) {
      const first = (await client.query<{ occurred_at: Date; amount: string; order: string }>(`SELECT occurred_at, amount::text, summary->>'order' AS order FROM contacts.events WHERE contact_id = $1 AND type = 'purchase' ORDER BY occurred_at LIMIT 1`, [riya.contact.id])).rows[0];
      await client.query(
        `INSERT INTO loyalty.referrals (id, tenant_id, referrer_member_id, friend_contact_id, via, status, flags, purchase_ref, purchase_amount, purchase_currency, purchase_at, device_hash, ip_hash, created_at, sample)
         VALUES ($1, $2, $3, $4, 'link', 'flagged', '{same_device,same_network}', $5, $6, 'INR', $7, $8, $9, $10, true)`,
        [SEED_LOYALTY.flaggedReferral, tenantId, kabir.member, riya.contact.id, first ? `${riya.contact.id}:order:${first.order}` : null, first?.amount ?? null, first?.occurred_at ?? null, hex('device-kabir'), hex('ip-kabir'), new Date((first?.occurred_at ?? now).getTime() - 3 * day)],
      );
    }
    const neha = await contact('Neha Agarwal');
    if (aarav?.member && neha) {
      await client.query(`INSERT INTO loyalty.referrals (id, tenant_id, referrer_member_id, friend_contact_id, via, status, created_at, sample) VALUES ($1, $2, $3, $4, 'staff', 'signed_up', $5, true)`, [SEED_LOYALTY.openReferral, tenantId, aarav.member, neha.id, new Date(now.getTime() - 2 * day)]);
    }
    // Warnings already sent for points expiring in about two weeks.
    for (const name of ['Ananya Iyer', 'Diya Reddy']) {
      const one = await memberOf(name);
      if (one?.member) await client.query(`INSERT INTO loyalty.messages (tenant_id, member_id, kind, key, status, created_at, sample) VALUES ($1, $2, 'points_expiring', $3, 'sent', $4, true)`, [tenantId, one.member, `expiring:${one.member}:seed`, new Date(now.getTime() - day)]);
    }
  }

  // ---- tiers from points earned in the last 12 months
  await client.query(
    `UPDATE loyalty.members m SET tier_id = CASE WHEN t.points >= $2 THEN $3::uuid ELSE $4::uuid END, tier_changed_at = m.joined_at
       FROM (SELECT member_id, sum(points) AS points FROM loyalty.ledger WHERE tenant_id = $1 AND kind IN ('earn', 'referral', 'reverse') AND created_at > now() - interval '12 months' GROUP BY member_id) t
      WHERE m.id = t.member_id AND m.tenant_id = $1`,
    [tenantId, goldAt, gold, silver],
  );
  await client.query(`UPDATE loyalty.members SET tier_id = $2 WHERE tenant_id = $1 AND tier_id IS NULL`, [tenantId, silver]);
  // The worker starts after everything seeded so far (those purchases are counted above).
  await client.query(`UPDATE loyalty.programmes SET mkt_cursor = (SELECT coalesce(max(seq), 0) FROM contacts.events), daily_run_on = $2 WHERE id = $1`, [programmeId, localDate(now, zone)]);
}
