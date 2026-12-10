// M18-02 / M18-05 (WD-231): a person typed in by staff (a prospect who agreed, a lead added by
// hand) and the consent they gave: channels, how and when. One reader for both, so the rules stay
// the same: consent needs how and when (now or the last 30 days); email consent needs an email,
// the other channels a phone.
import type pg from 'pg';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { CONTACT_LANGUAGES, type ContactLanguage, normaliseEmail, toE164 } from '../contacts/contact-input.js';

export const CONSENT_CHANNELS = ['email', 'whatsapp', 'sms', 'calls'] as const;
export type ConsentChannel = (typeof CONSENT_CHANNELS)[number];
export const CONSENT_HOW = ['phone_call', 'in_person', 'email', 'whatsapp', 'written'] as const;
export type ConsentHow = (typeof CONSENT_HOW)[number];

export const text = (value: unknown, max: number) => (typeof value === 'string' ? value.trim().slice(0, max) : '');

export type ManualPerson = {
  firstName: string;
  lastName: string | null;
  email: string | null;
  rawPhone: string;
  language: ContactLanguage;
  consents: ConsentChannel[];
  how: ConsentHow | null;
  consentAt: Date | null;
};

/** Reads and checks what needs no database; throws the field problems. */
export function readManualPerson(input: Record<string, unknown>, userLanguage: ContactLanguage, now: Date): ManualPerson {
  const problems: FieldProblem[] = [];
  const firstName = text(input.firstName, 100);
  if (!firstName) problems.push({ field: 'firstName', code: 'field_required' });
  const lastName = text(input.lastName, 100) || null;
  const language: ContactLanguage = (CONTACT_LANGUAGES as readonly unknown[]).includes(input.language) ? (input.language as ContactLanguage) : userLanguage;
  const rawEmail = text(input.email, 254);
  const email = rawEmail ? normaliseEmail(rawEmail) : null;
  if (rawEmail && !email) problems.push({ field: 'email', code: 'invalid_email' });
  const rawPhone = text(input.phone, 40);
  const consents = (Array.isArray(input.consents) ? [...new Set(input.consents)] : []) as ConsentChannel[];
  if (input.consents !== undefined && (!Array.isArray(input.consents) || consents.some((channel) => !(CONSENT_CHANNELS as readonly unknown[]).includes(channel)))) problems.push({ field: 'consents', code: 'invalid_choice' });
  let how: ConsentHow | null = null;
  let consentAt: Date | null = null;
  if (consents.length) {
    if ((CONSENT_HOW as readonly unknown[]).includes(input.consentHow)) how = input.consentHow as ConsentHow;
    else problems.push({ field: 'consentHow', code: 'field_required' });
    consentAt = typeof input.consentAt === 'string' ? new Date(input.consentAt) : null;
    // When the person agreed: now or in the last 30 days.
    if (!consentAt || Number.isNaN(consentAt.getTime()) || consentAt.getTime() > now.getTime() + 5 * 60_000) problems.push({ field: 'consentAt', code: 'field_invalid' });
    else if (consentAt.getTime() < now.getTime() - 30 * 86_400_000) problems.push({ field: 'consentAt', code: 'consent_date_30_days' });
  }
  if (problems.length) throw ApiError.invalidFields(problems);
  return { firstName, lastName, email, rawPhone, language, consents, how, consentAt };
}

/** The phone in E.164 for the company's country, and the checks that need it; throws the field problems. */
export function phoneOf(person: ManualPerson, country: string): string | null {
  const problems: FieldProblem[] = [];
  const phone = person.rawPhone ? toE164(person.rawPhone, country) : null;
  if (person.rawPhone && !phone) problems.push({ field: 'phone', code: 'phone_invalid' });
  if (!person.email && !person.rawPhone) problems.push({ field: 'email', code: 'prospect_contact_required' });
  if (person.consents.includes('email') && !person.email) problems.push({ field: 'consents', code: 'invalid_choice' });
  if (person.consents.some((channel) => channel !== 'email') && !phone) problems.push({ field: 'consents', code: 'form_consent_needs_phone' });
  if (problems.length) throw ApiError.invalidFields(problems);
  return phone;
}

/** The proof line: who recorded it, how and when the person agreed. */
export function givenLine(person: ManualPerson): string {
  return person.consentAt && person.how ? ` Consent given by ${person.how.replace('_', ' ')} on ${person.consentAt.toISOString()}.` : '';
}

/**
 * M18 review R1/R4: the channels this contact withdrew or objected to AFTER the given time. Consent
 * recorded by staff for an earlier date must not override what the person said later.
 */
export async function withdrawnAfter(client: pg.PoolClient, contactId: string, purposes: readonly string[], at: Date): Promise<string[]> {
  if (!purposes.length) return [];
  const rows = await client.query<{ purpose: string }>(
    `SELECT DISTINCT purpose FROM contacts.consent_records WHERE contact_id = $1 AND purpose = ANY($2::text[]) AND status <> 'given' AND occurred_at > $3`,
    [contactId, purposes, at],
  );
  return rows.rows.map((row) => row.purpose);
}
