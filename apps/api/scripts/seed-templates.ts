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
  if ((await client.query('SELECT 1 FROM content.items WHERE id = $1', [itemId(c, 1)])).rowCount) return;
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
  // The approved Diwali WhatsApp template is the one the Diwali broadcast used.
  if (c === 'a' && (await client.query('SELECT 1 FROM campaigns.activities WHERE id = $1', [DIWALI_WHATSAPP_ACTIVITY])).rowCount) {
    await client.query(
      `INSERT INTO content.template_usages (item_id, version, used_by_type, used_by_id, variant, campaign_id, sample, created_by) VALUES ($1, 1, 'activity', $2, '', $3, true, $4)`,
      [itemId(c, 1), DIWALI_WHATSAPP_ACTIVITY, DIWALI_CAMPAIGN, people.author.id],
    );
  }
}
