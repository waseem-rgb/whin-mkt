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
    events: new Set(events.rows.map((row) => eventKindOf(row.type)).filter((kind): kind is NonNullable<typeof kind> => kind !== null)),
  };
}
