// M23 review fix: an erasure blanks what may still name the person in studio text. Kit briefs and
// names, variant masters and image prompts are masked when stored (emails, phone numbers, known
// contact names), so this is the backstop for what masking could not know at the time (a contact
// added later, a number written in another way): the person's email, phone numbers and full name
// are replaced by "[erased]" in kits, variant sets and studio media (name, spec, alt text).
import type pg from 'pg';

export const ERASED_TEXT = '[erased]';

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** The needle as it appears inside JSON text (jsonb::text). */
const inJson = (value: string) => JSON.stringify(value).slice(1, -1);

/** The values to blank: email, phones (as stored and without the +), a full name of two words or more. */
export function erasureNeedles(person: { email: string | null; phone: string | null; whatsapp: string | null; displayName?: string | null }): string[] {
  const out = new Set<string>();
  if (person.email && person.email.length >= 5) out.add(person.email);
  for (const phone of [person.phone, person.whatsapp]) {
    if (!phone) continue;
    const digits = phone.replace(/\D/g, '');
    if (digits.length >= 7) {
      out.add(phone);
      out.add(digits);
    }
  }
  const name = person.displayName?.trim().replace(/\s+/g, ' ');
  if (name && name.length >= 5 && name.includes(' ') && name !== 'erased') out.add(name);
  return [...out];
}

/** Replaces every needle (any letter case) in the studio's stored text. Returns the rows changed. */
export async function eraseFromStudio(client: pg.PoolClient, needles: string[]): Promise<number> {
  let changed = 0;
  for (const needle of needles) {
    const plain = escapeRegex(needle);
    const json = escapeRegex(inJson(needle));
    const kits = await client.query(
      `UPDATE studio.kits SET name = left(regexp_replace(name, $1, $3, 'gi'), 120), brief = regexp_replace(brief::text, $2, $3, 'gi')::jsonb
        WHERE name ~* $1 OR brief::text ~* $2`,
      [plain, json, ERASED_TEXT],
    );
    const sets = await client.query(
      `UPDATE studio.variant_sets SET name = left(regexp_replace(name, $1, $3, 'gi'), 120), master = left(regexp_replace(master, $1, $3, 'gi'), 600),
              facts = regexp_replace(facts::text, $2, $3, 'gi')::jsonb
        WHERE name ~* $1 OR master ~* $1 OR facts::text ~* $2`,
      [plain, json, ERASED_TEXT],
    );
    const media = await client.query(
      `UPDATE studio.media SET name = left(regexp_replace(name, $1, $3, 'gi'), 120), spec = regexp_replace(spec::text, $2, $3, 'gi')::jsonb,
              alt = CASE WHEN alt IS NULL THEN NULL ELSE regexp_replace(alt::text, $2, $3, 'gi')::jsonb END,
              alt_previous = CASE WHEN alt_previous IS NULL THEN NULL ELSE regexp_replace(alt_previous::text, $2, $3, 'gi')::jsonb END
        WHERE name ~* $1 OR spec::text ~* $2 OR coalesce(alt::text, '') ~* $2 OR coalesce(alt_previous::text, '') ~* $2`,
      [plain, json, ERASED_TEXT],
    );
    changed += (kits.rowCount ?? 0) + (sets.rowCount ?? 0) + (media.rowCount ?? 0);
  }
  return changed;
}
