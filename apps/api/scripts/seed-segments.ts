// M01-06: sample segments and a static list per company (`pnpm db:seed`). Fixed ids: seeding again
// adds nothing and changes nothing a person changed. Runs inside the company's tenant setting
// (seed.ts), but as the database admin (no row-level security): every query names the company.
// Membership is built by the API shortly after it starts (segments never built yet are
// built without "joined" timeline events).
import type pg from 'pg';

const id = (company: 'a' | 'b', n: number) => `5e900000-0000-4000-8000-${company === 'a' ? '1' : '2'}${String(n).padStart(11, '0')}`;
// Contact ids (seed-contacts.ts) number Lotus Retail (IN) as block "2" and Desert Bloom (AE) as "1",
// the other way round from the segment ids here: the list members use the contacts' own numbering.
const contactId = (country: 'IN' | 'AE', n: number) => `c0c00000-0000-4000-8000-${country === 'IN' ? '2' : '1'}${String(n).padStart(11, '0')}`;

const field = (name: string, operator: string, value?: unknown) => ({ type: 'field', field: name, operator, ...(value === undefined ? {} : { value }) });

export async function seedSegmentSamples(client: pg.Client, country: 'IN' | 'AE'): Promise<void> {
  const c = country === 'IN' ? 'a' : 'b';
  const repeatBuyers = {
    version: 1,
    root: {
      op: 'and',
      rules: [
        ...(country === 'AE' ? [field('city', 'equals', 'Dubai')] : []),
        { type: 'event', event: 'purchase', did: true, atLeast: 2 },
        { type: 'event', event: 'purchase', did: false, lastDays: 90 },
      ],
    },
  };
  const speakers = { version: 1, root: { op: 'and', rules: [field('language', 'in', [country === 'IN' ? 'hi' : 'ar']), { type: 'consent', purpose: 'whatsapp', status: 'given' }] } };
  const recent = { version: 1, root: { op: 'and', rules: [field('created_at', 'within_last_days', 45)] } };
  const samples = [
    { n: 1, name: country === 'AE' ? 'Dubai repeat buyers not in 90 days' : 'Repeat buyers not in 90 days', rules: repeatBuyers, purposes: ['email'] },
    { n: 2, name: country === 'IN' ? 'Hindi speakers with WhatsApp consent' : 'Arabic speakers with WhatsApp consent', rules: speakers, purposes: ['whatsapp'] },
    { n: 3, name: 'Recent sign-ups', rules: recent, purposes: ['email'] },
  ];
  let added = false;
  for (const sample of samples) {
    const { rowCount } = await client.query(
      `INSERT INTO segments.segments (id, kind, name, rules, marketable_for, sample) VALUES ($1, 'segment', $2, $3, $4, true) ON CONFLICT (id) DO NOTHING`,
      [id(c, sample.n), sample.name, JSON.stringify(sample.rules), sample.purposes],
    );
    added ||= Boolean(rowCount);
  }
  const list = await client.query(
    `INSERT INTO segments.segments (id, kind, name, description, marketable_for, sample) VALUES ($1, 'list', $2, $3, '{email}', true) ON CONFLICT (id) DO NOTHING`,
    [id(c, 10), 'Showroom VIP guests', 'People invited to the showroom preview evenings'],
  );
  if (list.rowCount) {
    await client.query(
      `INSERT INTO segments.list_members (list_id, contact_id) SELECT $1, c.id FROM contacts.contacts c
        WHERE c.id = ANY($2::uuid[]) AND c.tenant_id = current_setting('app.tenant_id')::uuid ON CONFLICT DO NOTHING`,
      [id(c, 10), [1, 4, 6, 9, 12, 15].map((n) => contactId(country, n))],
    );
  }
  if (added) {
    // Two older purchases (4 and 7 months ago) for some customers, so "repeat buyers not in 90 days" has members.
    // Customers (in Dubai, for Desert Bloom) with no purchase in the last 90 days.
    const { rows } = await client.query<{ id: string }>(
      `SELECT c.id FROM contacts.contacts c WHERE c.sample AND c.tenant_id = current_setting('app.tenant_id')::uuid AND ($1::text IS NULL OR c.city = $1)
          AND NOT EXISTS (SELECT 1 FROM contacts.events e WHERE e.contact_id = c.id AND e.type = 'purchase' AND e.occurred_at > now() - interval '90 days')
        ORDER BY c.seq LIMIT 6`,
      [country === 'AE' ? 'Dubai' : null],
    );
    const older = rows.map((row) => row.id);
    for (const daysAgo of [120, 210]) {
      await client.query(
        `INSERT INTO contacts.events (contact_id, type, occurred_at, summary, source, amount, currency)
         SELECT c.id, 'purchase', now() - ($2 || ' days')::interval, '{}', 'store', $3, $4 FROM contacts.contacts c
          WHERE c.id = ANY($1::uuid[]) AND c.tenant_id = current_setting('app.tenant_id')::uuid`,
        [older, String(daysAgo), country === 'IN' ? '2499.00' : '349.00', country === 'IN' ? 'INR' : 'AED'],
      );
    }
  }
  // Seeding queues every sample contact for a refresh; the first build covers them instead (no "joined" events).
  await client.query(`DELETE FROM segments.changes WHERE tenant_id = current_setting('app.tenant_id')::uuid`);
}
