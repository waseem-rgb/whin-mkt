// M05-03, M05-04: sample templates and their approval (`pnpm db:seed`). Fixed ids: seeding again
// adds nothing. Lotus Retail (Lotus Home): a Diwali WhatsApp template Approved and used by the
// "Diwali offer broadcast" activity, a Republic Day email Awaiting approval (in the Inbox, raised by
// Arjun for Kavya or Priya), a Diwali SMS in Hindi Rejected with a reason and a comment thread, a
// Holi WhatsApp Draft. Desert Bloom: an Arabic Ramadan WhatsApp template, a Draft.
import type pg from 'pg';
import { starterByKey } from '../src/modules/content/starter-templates.ts';

type Person = { id: string; name: string };
const itemId = (c: 'a' | 'b', n: number) => `7e3a0000-0000-4000-8000-${c === 'a' ? '1' : '2'}${String(n).padStart(11, '0')}`;
const requestId = (c: 'a' | 'b', n: number) => `7e3b0000-0000-4000-8000-${c === 'a' ? '1' : '2'}${String(n).padStart(11, '0')}`;
const DIWALI_CAMPAIGN = 'ca400000-0000-4000-8000-100000000001';
const DIWALI_WHATSAPP_ACTIVITY = 'ac700000-0000-4000-8000-100000000001';

type Sample = {
  n: number;
  brand: string;
  name: string;
  starter: string;
  status: 'draft' | 'awaiting_approval' | 'approved' | 'rejected';
  submittedAt?: string;
  decidedAt?: string;
  reason?: string;
  at: string;
  comments?: { by: 'author' | 'approver'; text: string; at: string; reply?: boolean }[];
};

export async function seedTemplateSamples(client: pg.Client, country: 'IN' | 'AE', people: { author: Person; approver: Person | null }): Promise<void> {
  const { rows: tables } = await client.query(`SELECT to_regclass('content.items') AS found`);
  if (!tables[0].found) return;
  const c = country === 'IN' ? 'a' : 'b';
  if ((await client.query('SELECT 1 FROM content.items WHERE id = $1', [itemId(c, 1)])).rowCount) {
    await seedBlockEmails(client, c, people.author);
    return;
  }
  const brand = async (name: string) => (await client.query<{ id: string }>(`SELECT id FROM tenant.brands WHERE name = $1 AND tenant_id = current_setting('app.tenant_id')::uuid`, [name])).rows[0]?.id ?? null;
  const samples: Sample[] =
    c === 'a'
      ? [
          {
            n: 1, brand: 'Lotus Home', name: 'Diwali WhatsApp greeting (EN)', starter: 'in-diwali-whatsapp-en', status: 'approved', at: '2026-10-24T06:00:00Z', submittedAt: '2026-10-24T06:30:00Z', decidedAt: '2026-10-25T04:45:00Z',
            comments: [{ by: 'approver', text: 'Warm greeting and the offer is clear. Approved for the Diwali broadcast.', at: '2026-10-25T04:44:00Z' }],
          },
          { n: 2, brand: 'Lotus Home', name: 'Republic Day sale email (EN)', starter: 'in-republic-day-email-en', status: 'awaiting_approval', at: '2026-12-01T05:00:00Z', submittedAt: '2026-12-01T05:10:00Z' },
          {
            n: 3, brand: 'Lotus Home', name: 'Diwali reminder SMS (HI)', starter: 'in-diwali-sms-hi', status: 'rejected', at: '2026-10-27T07:00:00Z', submittedAt: '2026-10-27T07:05:00Z', decidedAt: '2026-10-27T10:00:00Z',
            reason: 'Please write the brand name as "Lotus Home" in English letters too, so people recognise the sender, and save a new version.',
            comments: [
              { by: 'approver', text: 'The DLT header shows LOTUSH, so people may not connect it with the Hindi brand name.', at: '2026-10-27T09:58:00Z' },
              { by: 'author', text: 'Understood, I will add "Lotus Home" in English in the next version.', at: '2026-10-27T11:15:00Z', reply: true },
            ],
          },
          { n: 4, brand: 'Lotus Home', name: 'Holi WhatsApp (EN)', starter: 'in-holi-whatsapp-en', status: 'draft', at: '2026-11-30T08:00:00Z' },
        ]
      : [{ n: 1, brand: 'Desert Bloom', name: 'رمضان كريم · واتساب', starter: 'ae-ramadan-whatsapp-ar', status: 'draft', at: '2026-11-28T09:00:00Z' }];

  for (const sample of samples) {
    const starter = starterByKey(sample.starter)!;
    const brandId = await brand(sample.brand);
    if (!brandId) continue;
    const id = itemId(c, sample.n);
    const { author, approver } = people;
    await client.query(
      `INSERT INTO content.items (id, kind, brand_id, name, channel, language, category, season, starter_key, sample, created_by, created_by_name, created_at, updated_by, updated_at)
       VALUES ($1, 'template', $2, $3, $4, $5, $6, $7, $8, true, $9, $10, $11, $9, $11)`,
      [id, brandId, sample.name, starter.channel, starter.language, starter.category, starter.season, starter.key, author.id, author.name, sample.at],
    );
    const submitted = sample.status !== 'draft';
    const decided = sample.status === 'approved' || sample.status === 'rejected';
    const request = submitted ? requestId(c, sample.n) : null;
    await client.query(
      `INSERT INTO content.item_versions (item_id, version, body, status, submitted_by, submitted_by_name, submitted_at, decided_by, decided_by_name, decided_at, decision_reason, inbox_request_id, sample, created_by, created_by_name, created_at)
       VALUES ($1, 1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, true, $12, $13, $14)`,
      [
        id, JSON.stringify(starter.body), sample.status, submitted ? author.id : null, submitted ? author.name : null, sample.submittedAt ?? null,
        decided ? approver!.id : null, decided ? approver!.name : null, sample.decidedAt ?? null, sample.reason ?? null, request, author.id, author.name, sample.at,
      ],
    );
    if (request) {
      const status = sample.status === 'awaiting_approval' ? 'awaiting_approval' : sample.status;
      await client.query(
        `INSERT INTO inbox.requests (id, type, title, record_type, record_id, record_label, requester_type, requester_id, requester_name, after, reasons, risk, status, decided_by, decided_by_name, decided_at, requested_at, sample)
         VALUES ($1, 'content.approval', $2, 'content_item', $3, $4, 'user', $5, $6, $7, $8, 'normal', $9, $10, $11, $12, $13, true)`,
        [
          request, `${sample.name} · v1`, id, `${sample.brand} · ${sample.name} · v1`, author.id, author.name,
          JSON.stringify({ name: sample.name, brand: sample.brand, channel: starter.channel, language: starter.language, version: 1, warnings: null, changed: null }),
          JSON.stringify([{ code: 'content_always' }]), status, decided ? approver!.id : null, decided ? approver!.name : null, sample.decidedAt ?? null, sample.submittedAt,
        ],
      );
      await client.query(`INSERT INTO inbox.request_history (request_id, event, actor_type, actor_id, actor_name, occurred_at) VALUES ($1, 'raised', 'user', $2, $3, $4)`, [request, author.id, author.name, sample.submittedAt]);
      if (decided) {
        await client.query(`INSERT INTO inbox.request_history (request_id, event, actor_type, actor_id, actor_name, comment, occurred_at) VALUES ($1, $2, 'user', $3, $4, $5, $6)`, [request, sample.status, approver!.id, approver!.name, sample.reason ?? null, sample.decidedAt]);
      }
    }
    let parent: string | null = null;
    for (const comment of sample.comments ?? []) {
      const by = comment.by === 'author' ? author : approver!;
      const inserted: pg.QueryResult<{ id: string }> = await client.query<{ id: string }>(
        `INSERT INTO content.comments (item_id, version, parent_id, body, author_id, author_name, sample, created_at) VALUES ($1, 1, $2, $3, $4, $5, true, $6) RETURNING id`,
        [id, comment.reply ? parent : null, comment.text, by.id, by.name, comment.at],
      );
      if (!comment.reply) parent = inserted.rows[0]!.id;
    }
  }
  await seedBlockEmails(client, c, people.author);
  // The approved Diwali WhatsApp template is the one the Diwali broadcast used.
  if (c === 'a' && (await client.query('SELECT 1 FROM campaigns.activities WHERE id = $1', [DIWALI_WHATSAPP_ACTIVITY])).rowCount) {
    await client.query(
      `INSERT INTO content.template_usages (item_id, version, used_by_type, used_by_id, variant, campaign_id, sample, created_by) VALUES ($1, 1, 'activity', $2, '', $3, true, $4)`,
      [itemId(c, 1), DIWALI_WHATSAPP_ACTIVITY, DIWALI_CAMPAIGN, people.author.id],
    );
  }
}

// ------------------------------------------------------------ M06-02: emails built from blocks

const assetId = (c: 'a' | 'b', n: number) => `a55e0000-0000-4000-8000-${c === 'a' ? '1' : '2'}${String(n).padStart(11, '0')}`;

/**
 * M06-02: one block-built email per company, a Draft. Lotus Home (EN): a festive gift guide with a
 * banner, two products side by side, a button, social links and the brand kit footer. Desert Bloom
 * (AR, right to left): a Ramadan collection. The HTML is rendered by the API at the first save
 * (the seed cannot run the renderer), so the stored html stays empty for these samples.
 */
async function seedBlockEmails(client: pg.Client, c: 'a' | 'b', author: Person): Promise<void> {
  const n = c === 'a' ? 5 : 2;
  const id = itemId(c, n);
  if ((await client.query('SELECT 1 FROM content.items WHERE id = $1', [id])).rowCount) return;
  const brandName = c === 'a' ? 'Lotus Home' : 'Desert Bloom';
  const brandId = (await client.query<{ id: string }>(`SELECT id FROM tenant.brands WHERE name = $1 AND tenant_id = current_setting('app.tenant_id')::uuid`, [brandName])).rows[0]?.id;
  if (!brandId) return;
  const hasAssets = Boolean((await client.query('SELECT 1 FROM content.assets WHERE id = $1', [assetId(c, c === 'a' ? 4 : 3)])).rowCount);
  const image = (n: number, url: string) => (hasAssets ? { assetId: assetId(c, n), url: null } : { assetId: null, url });
  const sample =
    c === 'a'
      ? {
          name: 'Festive gift guide · email builder (EN)',
          language: 'en',
          season: 'diwali',
          subject: 'Gifts for every home, {{first_name|friend}}',
          preheader: 'Hand-picked lamps, linens and more from Lotus Home.',
          blocks: [
            { id: 'heading', type: 'text', style: 'heading', text: 'Gifts for every home', align: 'start' },
            { id: 'intro', type: 'text', style: 'body', text: 'Hello {{first_name|there}},\n\nOur **festive gift guide** is here. A few favourites:\n- Hand-painted brass diyas\n- Soft cotton cushion covers\n- Gift wrapping on every order\n\nUse code **{{offer_code}}** until {{offer_end_date}}.', align: 'start' },
            { id: 'banner', type: 'image', ...image(4, 'https://images.lotus-home.example/diwali-banner.jpg'), alt: 'Lotus Home festive banner with glowing lamps', href: '{{store_link}}', size: 'full', align: 'center' },
            {
              id: 'products',
              type: 'columns',
              columns: [
                { blocks: [{ id: 'p1', type: 'product', name: 'Brass diya set', ...(hasAssets ? { assetId: assetId(c, 5), imageUrl: null } : { assetId: null, imageUrl: 'https://images.lotus-home.example/diya.jpg' }), alt: 'Set of four brass diyas', price: '1499', currency: 'INR', url: '{{store_link}}', buttonLabel: 'View' }] },
                { blocks: [{ id: 'p2', type: 'product', name: 'Cotton cushion covers', ...(hasAssets ? { assetId: assetId(c, 3), imageUrl: null } : { assetId: null, imageUrl: 'https://images.lotus-home.example/cushion.jpg' }), alt: 'Two cotton cushion covers', price: '899.50', currency: 'INR', url: '{{store_link}}', buttonLabel: 'View' }] },
              ],
            },
            { id: 'cta', type: 'button', label: 'Shop the gift guide', url: '{{store_link}}', colour: null, textColour: null, align: 'center' },
            { id: 'rule', type: 'divider' },
            { id: 'social', type: 'social', links: [{ network: 'instagram', url: 'https://instagram.example/lotushome' }, { network: 'facebook', url: 'https://facebook.example/lotushome' }], align: 'center' },
            { id: 'footer', type: 'footer', preferences: true },
          ],
          body: 'Gifts for every home\n\nHello {{first_name|there}},\n\nOur festive gift guide is here. A few favourites:\n- Hand-painted brass diyas\n- Soft cotton cushion covers\n- Gift wrapping on every order\n\nUse code {{offer_code}} until {{offer_end_date}}.\n\nBrass diya set · ₹1,499.00\n\nView\n\nCotton cushion covers · ₹899.50\n\nView\n\nShop the gift guide',
          assets: hasAssets ? [assetId(c, 4), assetId(c, 5), assetId(c, 3)] : [],
        }
      : {
          name: 'مجموعة رمضان · منشئ البريد (AR)',
          language: 'ar',
          season: 'ramadan',
          subject: 'رمضان كريم يا {{first_name|صديقنا}}',
          preheader: 'فوانيس وهدايا لبيت دافئ في الشهر الكريم.',
          blocks: [
            { id: 'heading', type: 'text', style: 'heading', text: 'رمضان كريم', align: 'start' },
            { id: 'intro', type: 'text', style: 'body', text: 'مرحبًا {{first_name|بك}}،\n\nنتمنى لك ولعائلتك شهرًا مباركًا. اخترنا لك **مجموعة رمضان** لتزيين البيت وتقديم الهدايا:\n- فوانيس نحاسية مصنوعة يدويًا\n- أطقم ضيافة للإفطار مع العائلة\n\nاستخدم الرمز **{{offer_code}}** حتى {{offer_end_date}}.', align: 'start' },
            { id: 'banner', type: 'image', ...image(3, 'https://images.desert-bloom.example/ramadan.jpg'), alt: 'فوانيس رمضان مضيئة', href: '{{store_link}}', size: 'full', align: 'center' },
            {
              id: 'products',
              type: 'columns',
              columns: [
                { blocks: [{ id: 'p1', type: 'product', name: 'فانوس نحاسي', ...(hasAssets ? { assetId: assetId(c, 3), imageUrl: null } : { assetId: null, imageUrl: 'https://images.desert-bloom.example/lantern.jpg' }), alt: 'فانوس نحاسي مضيء', price: '149', currency: 'AED', url: '{{store_link}}', buttonLabel: 'عرض' }] },
                { blocks: [{ id: 'p2', type: 'product', name: 'طقم ضيافة', ...(hasAssets ? { assetId: assetId(c, 2), imageUrl: null } : { assetId: null, imageUrl: 'https://images.desert-bloom.example/set.jpg' }), alt: 'طقم ضيافة من ستة فناجين', price: '220.00', currency: 'AED', url: '{{store_link}}', buttonLabel: 'عرض' }] },
              ],
            },
            { id: 'cta', type: 'button', label: 'تسوّق مجموعة رمضان', url: '{{store_link}}', colour: null, textColour: null, align: 'center' },
            { id: 'social', type: 'social', links: [{ network: 'instagram', url: 'https://instagram.example/desertbloom' }, { network: 'whatsapp', url: 'https://wa.example/971500000000' }], align: 'center' },
            { id: 'footer', type: 'footer', preferences: false },
          ],
          body: 'رمضان كريم\n\nمرحبًا {{first_name|بك}}،\n\nنتمنى لك ولعائلتك شهرًا مباركًا. اخترنا لك مجموعة رمضان لتزيين البيت وتقديم الهدايا:\n- فوانيس نحاسية مصنوعة يدويًا\n- أطقم ضيافة للإفطار مع العائلة\n\nاستخدم الرمز {{offer_code}} حتى {{offer_end_date}}.\n\nفانوس نحاسي · ‏149.00 د.إ.‏\n\nعرض\n\nطقم ضيافة · ‏220.00 د.إ.‏\n\nعرض\n\nتسوّق مجموعة رمضان',
          assets: hasAssets ? [assetId(c, 3), assetId(c, 2)] : [],
        };
  const at = c === 'a' ? '2026-12-02T06:00:00Z' : '2026-12-02T08:00:00Z';
  await client.query(
    `INSERT INTO content.items (id, kind, brand_id, name, channel, language, category, season, sample, created_by, created_by_name, created_at, updated_by, updated_at)
     VALUES ($1, 'template', $2, $3, 'email', $4, 'promotional', $5, true, $6, $7, $8, $6, $8)`,
    [id, brandId, sample.name, sample.language, sample.season, author.id, author.name, at],
  );
  const body = { subject: sample.subject, preheader: sample.preheader, body: sample.body, blocks: { schema: 'whin.email-blocks', version: 1, blocks: sample.blocks } };
  await client.query(`INSERT INTO content.item_versions (item_id, version, body, sample, created_by, created_by_name, created_at) VALUES ($1, 1, $2, true, $3, $4, $5)`, [id, JSON.stringify(body), author.id, author.name, at]);
  for (const asset of sample.assets) {
    await client.query(`INSERT INTO content.asset_usages (asset_id, used_by_type, used_by_id, slot, created_by) VALUES ($1, 'template', $2, 'email_image', $3) ON CONFLICT DO NOTHING`, [asset, id, author.id]);
  }
}
