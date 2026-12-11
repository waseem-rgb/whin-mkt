// M26: what the engine knows about people when it decides, read in one query per call: language and
// city always; the M24 predictions and segment memberships only with profiling consent (WD-350).
import type pg from 'pg';
import { PROFILING_GIVEN } from '../predictive/predictive.service.js';
import { anonymous, type Language, LANGUAGES, type PersonContext, productKey } from './personal-rules.js';

type Row = {
  id: string;
  language: string;
  city: string | null;
  profiling: boolean;
  clv_band: PersonContext['clvBand'];
  discount_band: PersonContext['discountBand'];
  favourite_product: string | null;
  affinity: Array<{ product?: string }> | null;
  best_channel: PersonContext['bestChannel'];
  next_purchase_status: PersonContext['nextPurchase'];
  segments: string[] | null;
};

const asLanguage = (value: string | null | undefined): Language => ((LANGUAGES as readonly string[]).includes(value ?? '') ? (value as Language) : 'en');

/** The people's contexts (a person missing, erased, merged or archived is not in the map). */
export async function loadPeople(client: pg.PoolClient, ids: string[]): Promise<Map<string, PersonContext>> {
  const out = new Map<string, PersonContext>();
  if (!ids.length) return out;
  const { rows } = await client.query<Row>(
    `SELECT c.id, c.language, c.city, ${PROFILING_GIVEN} AS profiling,
            v.clv_band, v.discount_band, v.favourite_product, v.affinity, v.best_channel, v.next_purchase_status,
            ARRAY(SELECT m.segment_id::text FROM segments.memberships m WHERE m.contact_id = c.id UNION SELECT l.list_id::text FROM segments.list_members l WHERE l.contact_id = c.id LIMIT 500) AS segments
       FROM contacts.contacts c LEFT JOIN predict.customer_values v ON v.contact_id = c.id
      WHERE c.id = ANY($1::uuid[]) AND c.status = 'active' AND c.erased_at IS NULL AND c.merged_into IS NULL`,
    [ids],
  );
  for (const row of rows) {
    const base = anonymous(asLanguage(row.language));
    if (!row.profiling) {
      out.set(row.id, { ...base, contactId: row.id, city: row.city });
      continue;
    }
    out.set(row.id, {
      contactId: row.id,
      profiling: true,
      language: base.language,
      city: row.city,
      clvBand: row.clv_band,
      discountBand: row.discount_band,
      favourite: row.favourite_product,
      affinity: (row.affinity ?? []).map((item) => (typeof item?.product === 'string' ? productKey(item.product) : '')).filter(Boolean),
      bestChannel: row.best_channel,
      nextPurchase: row.next_purchase_status,
      segments: row.segments ?? [],
    });
  }
  return out;
}

export async function loadPerson(client: pg.PoolClient, id: string): Promise<PersonContext | null> {
  return (await loadPeople(client, [id])).get(id) ?? null;
}
