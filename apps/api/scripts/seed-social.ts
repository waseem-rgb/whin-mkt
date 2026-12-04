// M12-01, M12-02 (`pnpm db:seed`): connected social accounts and posts (mock networks only).
// - Lotus Home (India): Instagram @lotushome (only Arjun Mehta and Kavya Nair may post), Facebook page
//   lotushome (access ends in 5 days: "Expiring soon"), X @lotushome (short token that refreshes) and
//   LinkedIn "Lotus Home" (access ended 2 days ago: "Needs reconnect", with its Inbox alert). Posts:
//   six published Instagram posts of the last two months (the brand's own best times come from
//   them), "Diwali lights reel" published on Instagram and Facebook, "Year-end sale carousel"
//   approved and scheduled, "Designer spotlight" waiting for approval in the Inbox, "Diwali gift
//   guide" a draft with a link, and "Diwali store hours" failed on LinkedIn (its Inbox alert) — most
//   of them on the Diwali offer campaign.
// - Desert Bloom (UAE): an Arabic Instagram account and an Arabic draft for the Ramadan campaign.
// Tokens are random local values sealed with INTEGRATIONS_KEY. Fixed ids; seeding again adds nothing.
import { randomBytes } from 'node:crypto';
import type pg from 'pg';
import { SecretBox } from '../src/modules/integrations/secret-box.ts';
import { mockExternalIds, mockKey } from '../src/modules/social/social-mock-ids.ts';

const id = (c: 'a' | 'b', kind: number, n: number) => `50c10000-0000-4000-8000-${c === 'a' ? '1' : '2'}${kind}${String(n).padStart(10, '0')}`;
export const SEED_SOCIAL = {
  instagram: id('a', 1, 1),
  facebook: id('a', 1, 2),
  x: id('a', 1, 3),
  linkedin: id('a', 1, 4),
  desertInstagram: id('b', 1, 1),
  reel: id('a', 2, 1),
  carousel: id('a', 2, 2),
  spotlight: id('a', 2, 3),
  giftGuide: id('a', 2, 4),
  storeHours: id('a', 2, 5),
  desertDraft: id('b', 2, 1),
  spotlightRequest: id('a', 3, 1),
  linkedinRequest: id('a', 3, 2),
  storeHoursRequest: id('a', 3, 3),
};
const DIWALI = 'ca400000-0000-4000-8000-100000000001';
const RAMADAN = 'ca400000-0000-4000-8000-200000000001';
const DIWALI_BANNER = 'a55e0000-0000-4000-8000-100000000004';
const DIYA_PATTERN = 'a55e0000-0000-4000-8000-100000000005';
const LANTERNS = 'a55e0000-0000-4000-8000-200000000003';
const PREFIX: Record<string, string> = { facebook: 'EAAG', instagram: 'IGQV', linkedin: 'AQV', x: 'xoxm', youtube: 'ya29.' };
const SCOPES: Record<string, string[]> = {
  facebook: ['pages_show_list', 'pages_read_engagement', 'pages_manage_posts'],
  instagram: ['instagram_basic', 'instagram_content_publish', 'pages_show_list'],
  linkedin: ['w_organization_social', 'r_organization_social', 'rw_organization_admin'],
  x: ['tweet.read', 'tweet.write', 'users.read', 'offline.access'],
};
type Person = { id: string; name: string };

export async function seedSocialSamples(client: pg.Client, country: 'IN' | 'AE', people: { owner: Person; marketer: Person; manager: Person | null }): Promise<void> {
  const { rows: tables } = await client.query(`SELECT to_regclass('social.accounts') AS found`);
  if (!tables[0].found) return;
  const c = country === 'IN' ? 'a' : 'b';
  if ((await client.query('SELECT 1 FROM social.accounts WHERE id = $1', [c === 'a' ? SEED_SOCIAL.instagram : SEED_SOCIAL.desertInstagram])).rowCount) return;
  const tenantId = (await client.query<{ id: string }>(`SELECT current_setting('app.tenant_id') AS id`)).rows[0]!.id;
  const brandName = c === 'a' ? 'Lotus Home' : 'Desert Bloom';
  const brand = (await client.query<{ id: string }>(`SELECT id FROM tenant.brands WHERE name = $1 AND tenant_id = $2`, [brandName, tenantId])).rows[0]?.id;
  if (!brand) return;
  const now = (await client.query<{ now: Date }>('SELECT now() AS now')).rows[0]!.now.getTime();
  const at = (days: number, hours = 0) => new Date(now + days * 86_400_000 + hours * 3_600_000);
  const key = process.env.INTEGRATIONS_KEY;
  const box = key && key.length >= 32 ? new SecretBox(key) : null;
  const seal = (value: string, context: string) => (box ? box.seal(value, context) : 'v1.unsealed.unsealed.unsealed');
  // The mock network's own id for this brand's first sample account, so Reconnect finds the same account.
  const externalOf = (network: 'facebook' | 'instagram' | 'linkedin' | 'x', fallback: string) => (key && key.length >= 32 ? mockExternalIds(mockKey(key), network, brandName)[0] : fallback);
  const { owner, marketer } = people;
  const manager = people.manager ?? owner;
  const has = async (assetId: string) => ((await client.query('SELECT 1 FROM content.assets WHERE id = $1', [assetId])).rowCount ?? 0) > 0;

  type Account = { id: string; network: string; externalId: string; handle: string; name: string; language: string; status: string; reason: string | null; expires: Date; refresh: boolean; access: 'all' | 'listed' };
  const accounts: Account[] =
    c === 'a'
      ? [
          { id: SEED_SOCIAL.instagram, network: 'instagram', externalId: externalOf('instagram', '1784000000001'), handle: '@lotushome', name: 'Lotus Home', language: 'en', status: 'connected', reason: null, expires: at(40), refresh: false, access: 'listed' },
          { id: SEED_SOCIAL.facebook, network: 'facebook', externalId: externalOf('facebook', '1040000000001'), handle: 'lotushome', name: 'Lotus Home', language: 'en', status: 'connected', reason: null, expires: at(5), refresh: false, access: 'all' },
          { id: SEED_SOCIAL.x, network: 'x', externalId: externalOf('x', '1500000000001'), handle: '@lotushome', name: 'Lotus Home', language: 'en', status: 'connected', reason: null, expires: at(0, 1.5), refresh: true, access: 'all' },
          { id: SEED_SOCIAL.linkedin, network: 'linkedin', externalId: externalOf('linkedin', 'urn:li:organization:1000000001'), handle: 'lotushome', name: 'Lotus Home', language: 'en', status: 'needs_reconnect', reason: 'token_expired', expires: at(-2), refresh: false, access: 'all' },
        ]
      : [{ id: SEED_SOCIAL.desertInstagram, network: 'instagram', externalId: externalOf('instagram', '1784000000901'), handle: '@desertbloom.ae', name: 'ديزرت بلوم', language: 'ar', status: 'connected', reason: null, expires: at(52), refresh: false, access: 'all' }];
  for (const account of accounts) {
    const access = seal(`${PREFIX[account.network]}mockseed${randomBytes(18).toString('base64url')}`, `${tenantId}/social-account/${account.id}/access`);
    const refresh = account.refresh ? seal(`mockrefreshseed${randomBytes(18).toString('base64url')}`, `${tenantId}/social-account/${account.id}/refresh`) : null;
    await client.query(
      `INSERT INTO social.accounts (id, brand_id, network, mode, external_id, handle, display_name, language, status, status_reason, access_token_sealed, refresh_token_sealed, token_expires_at, scopes, post_access, connected_by, connected_by_name, connected_at, sample)
       VALUES ($1, $2, $3, 'mock', $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, true)`,
      [account.id, brand, account.network, account.externalId, account.handle, account.name, account.language, account.status, account.reason, access, refresh, account.expires, SCOPES[account.network], account.access, owner.id, owner.name, at(-60)],
    );
  }
  const request = async (requestId: string, type: string, title: string, record: { type: string; id: string; label: string }, by: { agent: string | null; person: Person }, after: Record<string, string>, reasons: unknown[], risk: string) => {
    await client.query(
      `INSERT INTO inbox.requests (id, type, title, record_type, record_id, record_label, requester_type, requester_id, requester_name, agent_name, after, reasons, risk, sample)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, true) ON CONFLICT (id) DO NOTHING`,
      [requestId, type, title, record.type, record.id, record.label, by.agent ? 'agent' : 'user', by.person.id, by.person.name, by.agent, JSON.stringify(after), JSON.stringify(reasons), risk],
    );
    await client.query(`INSERT INTO inbox.request_history (request_id, event, actor_type, actor_id, actor_name, agent_name) VALUES ($1, 'raised', $2, $3, $4, $5)`, [requestId, by.agent ? 'agent' : 'user', by.person.id, by.person.name, by.agent]);
  };

  if (c === 'b') {
    await client.query(
      `INSERT INTO social.posts (id, brand_id, campaign_id, name, base_text, asset_ids, status, scheduled_at, sample, created_by, created_by_name, updated_by, edited_by)
       VALUES ($1, $2, $3, 'أمسيات رمضان في المعرض', $4, $5, 'draft', $6, true, $7, $8, $7, ARRAY[$7]::uuid[])`,
      [SEED_SOCIAL.desertDraft, brand, RAMADAN, 'أمسيات رمضان في معرضنا في دبي: عروض خاصة بعد الإفطار. احجز زيارتك الآن.', (await has(LANTERNS)) ? [LANTERNS] : [], new Date('2027-02-20T17:00:00Z'), owner.id, owner.name],
    );
    await client.query(`INSERT INTO social.post_targets (post_id, account_id, network, sample) VALUES ($1, $2, 'instagram', true)`, [SEED_SOCIAL.desertDraft, SEED_SOCIAL.desertInstagram]);
    if (await has(LANTERNS)) await client.query(`INSERT INTO content.asset_usages (asset_id, used_by_type, used_by_id, slot, created_by) VALUES ($1, 'social_post', $2, 'media', $3) ON CONFLICT DO NOTHING`, [LANTERNS, SEED_SOCIAL.desertDraft, owner.id]);
    return;
  }

  // ---- Lotus Home: who may post to Instagram, and the LinkedIn reconnect alert ----
  for (const person of [marketer, manager]) await client.query('INSERT INTO social.account_posters (account_id, user_id, added_by) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [SEED_SOCIAL.instagram, person.id, owner.id]);
  const expiredOn = at(-2).toISOString().slice(0, 10);
  await request(
    SEED_SOCIAL.linkedinRequest,
    'social.token',
    'Lotus Home (linkedin): reconnect needed',
    { type: 'social_account', id: SEED_SOCIAL.linkedin, label: 'Lotus Home' },
    { agent: 'Social & inbox agent', person: owner },
    { account: 'Lotus Home lotushome', network: 'linkedin', brand: 'Lotus Home', expires: expiredOn },
    [{ code: 'social_token_expired', params: { account: 'Lotus Home', network: 'linkedin' } }],
    'low',
  );
  await client.query('UPDATE social.accounts SET reconnect_request_id = $2 WHERE id = $1', [SEED_SOCIAL.linkedin, SEED_SOCIAL.linkedinRequest]);

  const media = [(await has(DIWALI_BANNER)) ? DIWALI_BANNER : null, (await has(DIYA_PATTERN)) ? DIYA_PATTERN : null].filter((item): item is string => item !== null);
  type Post = { id: string; name: string; text: string; campaign: string | null; status: string; when: Date; assets: string[]; link?: string; targets: { account: string; network: string; status: string; published?: Date; reach?: number; engagement?: number; text?: string; error?: string; attempts?: number }[]; submitted?: Person; decided?: Person; request?: string };
  const history: Post[] = [
    [-58, 19, 'Festive cushion covers', 1800, 92],
    [-51, 19, 'Monsoon home care tips', 1500, 70],
    [-44, 13, 'New dining sets', 1200, 31],
    [-37, 19, 'Weekend decor ideas', 2100, 118],
    [-23, 12, 'Customer home tour', 1650, 64],
    [-16, 19, 'Diwali lights preview', 2400, 151],
  ].map(([days, hour, name, reach, engagement], index) => {
    // Published at a whole local hour (IST = UTC+5:30).
    const when = new Date(at(Number(days)).toISOString().slice(0, 10) + `T${String(Number(hour) - 6).padStart(2, '0')}:30:00Z`);
    return {
      id: id('a', 4, index + 1),
      name: String(name),
      text: `${name} at Lotus Home. #LotusHome`,
      campaign: index === 5 ? DIWALI : null,
      status: 'published',
      when,
      assets: media.slice(0, 1),
      targets: [{ account: SEED_SOCIAL.instagram, network: 'instagram', status: 'published', published: when, reach: Number(reach), engagement: Number(engagement) }],
      submitted: marketer,
      decided: manager,
    };
  });
  const posts: Post[] = [
    ...history,
    {
      id: SEED_SOCIAL.reel,
      name: 'Diwali lights reel',
      text: 'Light up every corner this Diwali. Fairy lights, diyas and lanterns now in store. #DiwaliAtLotus',
      campaign: DIWALI,
      status: 'published',
      when: at(-2, -3),
      assets: media.slice(0, 1),
      targets: [
        { account: SEED_SOCIAL.instagram, network: 'instagram', status: 'published', published: at(-2, -3), reach: 3200, engagement: 212 },
        { account: SEED_SOCIAL.facebook, network: 'facebook', status: 'published', published: at(-2, -3), reach: 1900, engagement: 77 },
      ],
      submitted: marketer,
      decided: manager,
    },
    {
      id: SEED_SOCIAL.carousel,
      name: 'Year-end sale carousel',
      text: 'Year-end sale: up to 40% off sofas and dining sets until 31 December, in all Lotus Home stores.',
      campaign: DIWALI,
      status: 'scheduled',
      when: at(4, 0),
      assets: media,
      targets: [
        { account: SEED_SOCIAL.instagram, network: 'instagram', status: 'pending' },
        { account: SEED_SOCIAL.facebook, network: 'facebook', status: 'pending' },
        { account: SEED_SOCIAL.x, network: 'x', status: 'pending', text: 'Year-end sale: up to 40% off sofas and dining sets till 31 Dec. #LotusHome' },
      ],
      submitted: marketer,
      decided: manager,
    },
    {
      id: SEED_SOCIAL.spotlight,
      name: 'Designer spotlight',
      text: 'Meet Ananya, the designer behind our new Diwali collection: handmade brass and warm cotton.',
      campaign: DIWALI,
      status: 'awaiting_approval',
      when: at(2, 0),
      assets: media.slice(0, 1),
      targets: [
        { account: SEED_SOCIAL.facebook, network: 'facebook', status: 'pending' },
        { account: SEED_SOCIAL.x, network: 'x', status: 'pending' },
      ],
      submitted: marketer,
      request: SEED_SOCIAL.spotlightRequest,
    },
    {
      id: SEED_SOCIAL.giftGuide,
      name: 'Diwali gift guide',
      text: 'Our Diwali gift guide: 20 gifts for every home, all under ₹2,000. {link}',
      campaign: DIWALI,
      status: 'draft',
      when: at(6, 0),
      assets: media.slice(1),
      link: 'https://www.lotus-home.example/diwali-gifts',
      targets: [
        { account: SEED_SOCIAL.instagram, network: 'instagram', status: 'pending' },
        { account: SEED_SOCIAL.x, network: 'x', status: 'pending' },
      ],
    },
    {
      id: SEED_SOCIAL.storeHours,
      name: 'Diwali store hours',
      text: 'Our stores stay open until 10 pm through Diwali week. See you soon!',
      campaign: DIWALI,
      status: 'failed',
      when: at(-1, -2),
      assets: [],
      targets: [
        { account: SEED_SOCIAL.facebook, network: 'facebook', status: 'published', published: at(-1, -2), reach: 980, engagement: 22 },
        { account: SEED_SOCIAL.linkedin, network: 'linkedin', status: 'failed', error: 'token_expired', attempts: 1 },
      ],
      submitted: marketer,
      decided: manager,
      request: SEED_SOCIAL.storeHoursRequest,
    },
  ];
  for (const post of posts) {
    const decided = post.decided ?? null;
    await client.query(
      `INSERT INTO social.posts (id, brand_id, campaign_id, name, base_text, link_url, asset_ids, status, scheduled_at, published_at, inbox_request_id, submitted_by, submitted_by_name, submitted_at,
         decided_by, decided_by_name, decided_at, sample, created_by, created_by_name, created_at, updated_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, true, $18, $19, $20, $18)`,
      [
        post.id, brand, post.campaign, post.name, post.text, post.link ?? null, post.assets, post.status, post.when, post.status === 'published' ? post.when : null,
        post.status === 'awaiting_approval' ? post.request : null, post.submitted?.id ?? null, post.submitted?.name ?? null, post.submitted ? new Date(post.when.getTime() - 3 * 86_400_000) : null,
        decided?.id ?? null, decided?.name ?? null, decided ? new Date(post.when.getTime() - 2 * 86_400_000) : null, (post.submitted ?? marketer).id, (post.submitted ?? marketer).name, new Date(Math.min(post.when.getTime(), now) - 4 * 86_400_000),
      ],
    );
    for (const target of post.targets) {
      const external = target.status === 'published' ? `${post.id.slice(-6)}${target.network.slice(0, 2)}` : null;
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO social.post_targets (post_id, account_id, network, text, status, attempts, last_error, external_id, external_url, published_at, reach, engagement, sample)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, true) RETURNING id`,
        [
          post.id, target.account, target.network, target.text ?? null, target.status, target.status === 'published' ? 1 : (target.attempts ?? 0), target.error ?? null, external,
          external ? `https://${target.network}.mock.example/lotushome/posts/${external}` : null, target.published ?? null, target.reach ?? null, target.engagement ?? null,
        ],
      );
      if (target.status === 'failed' && post.request) await client.query('UPDATE social.post_targets SET failure_request_id = $2 WHERE id = $1', [rows[0]!.id, post.request]);
    }
    for (const assetId of post.assets) await client.query(`INSERT INTO content.asset_usages (asset_id, used_by_type, used_by_id, slot, created_by) VALUES ($1, 'social_post', $2, 'media', $3) ON CONFLICT DO NOTHING`, [assetId, post.id, marketer.id]);
  }
  // Not yet approved: their writer may not approve them (WD-163). Approved ones go out for their sender.
  await client.query(`UPDATE social.posts SET edited_by = ARRAY[created_by] WHERE brand_id = $1 AND sample AND status IN ('draft', 'rejected', 'awaiting_approval') AND created_by IS NOT NULL`, [brand]);
  await client.query(`UPDATE social.posts SET publish_by = submitted_by WHERE brand_id = $1 AND sample AND submitted_by IS NOT NULL`, [brand]);
  await request(
    SEED_SOCIAL.spotlightRequest,
    'social.post',
    'Designer spotlight',
    { type: 'social_post', id: SEED_SOCIAL.spotlight, label: 'Designer spotlight' },
    { agent: null, person: marketer },
    { name: 'Designer spotlight', brand: 'Lotus Home', campaign: 'Diwali offer', accounts: 'Lotus Home (facebook), Lotus Home (x)', when: at(2, 0).toISOString(), text: posts.find((post) => post.id === SEED_SOCIAL.spotlight)!.text, warnings: '0' },
    [{ code: 'social_always' }],
    'normal',
  );
  await request(
    SEED_SOCIAL.storeHoursRequest,
    'social.publish-failed',
    'Diwali store hours: not published on linkedin',
    { type: 'social_post', id: SEED_SOCIAL.storeHours, label: 'Diwali store hours' },
    { agent: 'Social & inbox agent', person: marketer },
    { post: 'Diwali store hours', account: 'Lotus Home lotushome', network: 'linkedin', tries: '1' },
    [{ code: 'social_publish_reconnect', params: { post: 'Diwali store hours', account: 'Lotus Home', network: 'linkedin' } }],
    'low',
  );
}
