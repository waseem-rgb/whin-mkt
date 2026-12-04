// M08-04: what scoring reads from the database — the contact fields fit rules look at and the
// activity behaviour rules count. Type-only imports, so the seed script can use it too.
import type pg from 'pg';
import type { ActivityEvent, BehaviourEvent, ContactFacts } from './scoring-rules.js';

const LOOKBACK_DAYS = 730;

/** The contact fields fit rules read. */
export async function loadFacts(client: Pick<pg.PoolClient, 'query'>, contactIds: string[]): Promise<Map<string, ContactFacts>> {
  const { rows } = await client.query<{ id: string; country: string | null; city: string | null; language: string; company_name: string | null; source: string; email: string | null; tags: string[]; custom: Record<string, unknown> }>(
    `SELECT id, country, city, language, company_name, source, email, tags, custom FROM contacts.contacts WHERE id = ANY($1::uuid[])`,
    [contactIds],
  );
  return new Map(
    rows.map((row) => [
      row.id,
      {
        country: row.country,
        city: row.city,
        language: row.language,
        companyName: row.company_name,
        source: row.source,
        email: row.email,
        tags: row.tags,
        custom: Object.fromEntries(Object.entries(row.custom ?? {}).map(([key, value]) => [key, String(value)])),
      },
    ]),
  );
}

/**
 * The activity behaviour rules read, from where each module keeps it: the contact timeline (forms,
 * page visits, purchases, link clicks), email sends (human opens, clicks) and WhatsApp / SMS replies.
 * Only events up to `now` (the injected clock) count.
 */
export async function loadActivity(client: Pick<pg.PoolClient, 'query'>, contactIds: string[], now: Date): Promise<Map<string, ActivityEvent[]>> {
  const since = new Date(now.getTime() - LOOKBACK_DAYS * 86_400_000);
  const { rows } = await client.query<{ contact_id: string; type: BehaviourEvent; at: Date }>(
    `SELECT contact_id, type, at FROM (
        SELECT contact_id, CASE
            WHEN type IN ('form_submitted', 'page_visit', 'purchase', 'event_attended', 'event_no_show') THEN type
            WHEN type = 'message_opened' AND channel = 'email' THEN 'email_opened'
            WHEN type = 'message_clicked' AND channel = 'email' THEN 'email_clicked'
            WHEN type = 'message_clicked' THEN 'link_clicked' END AS type, occurred_at AS at
          FROM contacts.events WHERE contact_id = ANY($1::uuid[]) AND occurred_at > $2 AND occurred_at <= $3
        UNION ALL
        SELECT contact_id, 'email_opened', human_opened_at FROM email.send_messages WHERE contact_id = ANY($1::uuid[]) AND human_opened_at > $2 AND human_opened_at <= $3
        UNION ALL
        SELECT contact_id, 'email_clicked', clicked_at FROM email.send_messages WHERE contact_id = ANY($1::uuid[]) AND clicked_at > $2 AND clicked_at <= $3
        UNION ALL
        SELECT contact_id, channel || '_reply', received_at FROM messaging.inbound_messages WHERE contact_id = ANY($1::uuid[]) AND received_at > $2 AND received_at <= $3
      ) e WHERE type IS NOT NULL`,
    [contactIds, since, now],
  );
  const out = new Map<string, ActivityEvent[]>();
  for (const row of rows) {
    const list = out.get(row.contact_id) ?? [];
    list.push({ type: row.type, at: row.at });
    out.set(row.contact_id, list);
  }
  return out;
}
