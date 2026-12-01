// The seed runs as the database admin (no row-level security): every query names the company.
// M01-05, M01-08: sample rights requests (one overdue) and preference links for the sample contacts.
import type pg from 'pg';

const REQUESTS: { n: number; type: string; via: string; daysAgo: number; status: string; details: string }[] = [
  { n: 2, type: 'access', via: 'email', daysAgo: 35, status: 'in_progress', details: 'Asked by email for a copy of their data.' },
  { n: 3, type: 'correction', via: 'phone', daysAgo: 4, status: 'new', details: 'Called to say the city on file is wrong.' },
  { n: 4, type: 'objection', via: 'email', daysAgo: 2, status: 'new', details: 'Objects to marketing messages.' },
];

export async function seedPrivacySamples(client: pg.Client, country: 'IN' | 'AE'): Promise<void> {
  // The ids seed-contacts.ts gives the sample contacts (Desert Bloom 1…, Lotus 2…).
  const contactId = (n: number) => `c0c00000-0000-4000-8000-${country === 'IN' ? '2' : '1'}${String(n).padStart(11, '0')}`;
  // Every sample contact gets a preference link per brand (the token is made from the row id).
  await client.query(
    `INSERT INTO contacts.preference_tokens (contact_id, brand_id, sample)
     SELECT c.id, b, true FROM contacts.contacts c, unnest(c.brand_ids) AS b
      WHERE c.sample AND c.erased_at IS NULL AND c.tenant_id = current_setting('app.tenant_id')::uuid
        AND NOT EXISTS (SELECT 1 FROM contacts.preference_tokens t WHERE t.contact_id = c.id AND t.brand_id = b AND t.revoked_at IS NULL)`,
  );
  const existing = await client.query(`SELECT 1 FROM privacy.requests WHERE sample AND tenant_id = current_setting('app.tenant_id')::uuid LIMIT 1`);
  if (existing.rowCount) return;
  const days = 30;
  for (const request of REQUESTS) {
    const id = contactId(request.n);
    const found = await client.query(`SELECT 1 FROM contacts.contacts WHERE id = $1 AND tenant_id = current_setting('app.tenant_id')::uuid`, [id]);
    if (!found.rowCount) continue;
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO privacy.requests (contact_id, type, received_via, details, status, received_at, due_on, recorded_by_name, sample)
       VALUES ($1, $2, $3, $4, $5, now() - make_interval(days => $6), (now() - make_interval(days => $6))::date + $7::int, 'Sample data', true) RETURNING id`,
      [id, request.type, request.via, request.details, request.status, request.daysAgo, days],
    );
    await client.query(`INSERT INTO privacy.request_history (request_id, event, actor_name, at) VALUES ($1, 'received', 'Sample data', now() - make_interval(days => $2))`, [rows[0]!.id, request.daysAgo]);
    if (request.status === 'in_progress') await client.query(`INSERT INTO privacy.request_history (request_id, event, actor_name) VALUES ($1, 'started', 'Sample data')`, [rows[0]!.id]);
  }
}
