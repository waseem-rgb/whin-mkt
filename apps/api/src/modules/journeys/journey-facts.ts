// M09-04: what branches and goals know about a contact, read when the step runs (never cached):
// contact fields and the company's own fields, tags, current consent per purpose, the highest lead
// score, and the events seen since the contact entered the journey (from the journey outbox): only
// the journey's brand's events and events of no brand (purchases, WHIN-Finance / WHIN-CRM; CW-8).
import type pg from 'pg';
import { type ContactFacts, eventKindOf } from './journey-definition.js';

export async function loadFacts(client: Pick<pg.PoolClient, 'query'>, contactId: string, since: Date, brandId: string): Promise<ContactFacts> {
  const contact = (
    await client.query<{ city: string | null; country: string | null; language: string; company_name: string | null; source: string; tags: string[]; custom: Record<string, unknown> }>(
      'SELECT city, country, language, company_name, source, tags, custom FROM contacts.contacts WHERE id = $1',
      [contactId],
    )
  ).rows[0];
  const consents = await client.query<{ purpose: string; status: string }>('SELECT purpose, status FROM contacts.consent_current WHERE contact_id = $1', [contactId]);
  const score = await client.query<{ score: number | null }>('SELECT max(score)::int AS score FROM scoring.scores WHERE contact_id = $1', [contactId]);
  // M24-07: the person's predictions, only with profiling consent given.
  const prediction = await client.query<{ clv_band: string | null; discount_band: string | null; best_channel: string | null; next_purchase_status: string | null; in_days: number | null }>(
    `SELECT v.clv_band, v.discount_band, v.best_channel, v.next_purchase_status, (v.next_purchase_on - (now() AT TIME ZONE 'UTC')::date)::int AS in_days
       FROM predict.customer_values v WHERE v.contact_id = $1
        AND coalesce((SELECT r.status FROM contacts.consent_records r WHERE r.contact_id = v.contact_id AND r.purpose = 'profiling' ORDER BY r.occurred_at DESC, r.seq DESC LIMIT 1) = 'given', false)`,
    [contactId],
  );
  const events = await client.query<{ type: string }>('SELECT DISTINCT type FROM journeys.events WHERE contact_id = $1 AND occurred_at >= $2 AND (brand_id IS NULL OR brand_id = $3)', [contactId, since, brandId]);
  const fields: Record<string, string | null> = {
    city: contact?.city ?? null,
    country: contact?.country ?? null,
    language: contact?.language ?? null,
    company_name: contact?.company_name ?? null,
    source: contact?.source ?? null,
  };
  for (const [key, value] of Object.entries(contact?.custom ?? {})) fields[`custom.${key}`] = value === null || value === undefined ? null : String(value);
  return {
    fields,
    tags: contact?.tags ?? [],
    consents: Object.fromEntries(consents.rows.map((row) => [row.purpose, row.status])),
    score: score.rows[0]?.score ?? 0,
    predictions: prediction.rows[0]
      ? { clvBand: prediction.rows[0].clv_band, discountBand: prediction.rows[0].discount_band, bestChannel: prediction.rows[0].best_channel, nextStatus: prediction.rows[0].next_purchase_status, nextInDays: prediction.rows[0].in_days }
      : null,
    events: new Set(events.rows.map((row) => eventKindOf(row.type)).filter((kind): kind is NonNullable<typeof kind> => kind !== null)),
  };
}
