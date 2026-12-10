// M08-01 (and every later lead source: landing pages, pop-ups, ad lead forms, directory sites,
// click-to-WhatsApp, missed calls — M08-02/03/06/07/08): THE one way a lead comes in. A source
// calls `intake(client, tenantId, input)` inside its own company transaction (WD-63):
//   1. the same lead from the same source twice (`externalRef`, e.g. an ad platform's lead id) is
//      answered with the lead already made: nothing is duplicated;
//   2. an email or phone of an erased person is held (nothing is made; WD-24);
//   3. the contact is found by email, then phone / WhatsApp, else made (source = the lead source;
//      country read from the phone). An existing contact's fields are never overwritten; the brand
//      is added to it when missing (audited). WD-89: an unconfirmed public answer (form, landing
//      page, pop-up) never reaches an existing contact: it waits for the emailed link
//      (`held_unverified`) and is then matched by the confirmed email only. WD-90: a caller limited
//      to some brands never reaches a contact of other brands (`not_visible`, audited);
//   4. the activity goes on the contact's timeline (a form answer: form_submitted);
//   5. consent: only boxes the person ticked, each recorded "given" in the ledger with the exact
//      words shown and the source (form id + version). An unticked box changes nothing. With double
//      opt-in the records wait for the emailed confirmation (`confirmConsents`);
//   6. the built-in lead (pipeline.records, ADR-0002): the open lead of this contact and brand is
//      updated, else a new one is made — with the source, UTM tags, the WHIN campaign whose UTM
//      campaign matches, and the consent basis;
//   7. the scoring hook works the contact's score out again (M08-04).
// M08-05 / M08-09: then the lead hooks run (owner rules, SLA timer, queued auto-reply — the
// pipeline registers them), and a lead that becomes MQL runs the MQL hooks (automatic hand-off).
import { Inject, Injectable } from '@nestjs/common';
import { parsePhoneNumberFromString } from 'libphonenumber-js';
import type pg from 'pg';
import { AuditService, SYSTEM } from '../audit/audit.service.js';
import { type ContactEventInput } from '../contacts/contact-events.service.js';
import { ContactEventsService } from '../contacts/contact-events.service.js';
import type { ContactLanguage, LedgerPurpose } from '../contacts/contact-input.js';
import { ConsentService } from '../contacts/consent.service.js';
import { erasedValues } from '../contacts/tombstones.js';
import { ApiError } from '../../errors/api-error.js';
import { withdrawnAfter } from './manual-person.js';

export type IntakePerson = {
  email: string | null;
  phone: string | null;
  whatsapp: string | null;
  firstName: string | null;
  lastName: string | null;
  name: string | null;
  companyName: string | null;
  city: string | null;
  language: ContactLanguage;
};

export type IntakeConsent = { purpose: LedgerPurpose; wording: string; noticeVersionId: string | null };

export type IntakeInput = {
  brandId: string;
  /** The lead source code (form, landing_page, ad_meta…): the contact's and the lead's source. */
  source: string;
  /** What the lead is called (the form's name). */
  title: string;
  /** The source's own id for this lead (ad lead id): one lead per (source, externalRef). */
  externalRef?: string | null;
  formId?: string | null;
  submissionId?: string | null;
  person: IntakePerson;
  utm: Record<string, string>;
  /**
   * M13-03 (WD-178): the ad click ids the page carried (gclid, fbclid, li_fat_id). Kept on the
   * lead for offline conversions; sent to an ad platform only with the consent the country pack asks.
   */
  clickIds?: Record<string, string>;
  /** Ticked consent boxes recorded now (none when they wait for the emailed confirmation). */
  consents: IntakeConsent[];
  /** Consent boxes were ticked but wait for the confirmation (double opt-in). */
  consentPending: boolean;
  /** Where the proof says it came from ("Form "X" v2 on https://…"). */
  proof: string;
  ledgerSource: 'form' | 'form_double_opt_in' | 'api' | 'import' | 'lead_webhook' | 'ad_lead_form' | 'lead_site' | /* M14-03: a walk-in's consent, given to event staff */ 'manual';
  /** M08-06 / M08-08: the ad that brought the lead (platform, campaign, ad set, ad, form; CTWA headline). */
  ad?: Record<string, string> | null;
  /** M08-09: with no consent given, what the source allows (default: service reply only). */
  noConsentBasis?: 'service_reply_only' | 'none';
  /** M08-09: what the person told the source (need, budget, urgency, message): for the Lead agent's line. */
  details?: LeadDetails;
  /** M08-09: the channel the lead used (its auto-reply goes back by it). */
  channel?: 'email' | 'whatsapp' | 'sms' | null;
  /** M08-09: a WHIN campaign named by the source itself (else matched by the UTM campaign). */
  campaignId?: string | null;
  /**
   * WD-89: how far the person's details can be trusted.
   *  - `trusted` (default): a signed source (webhook, ad platform, CSV): found by email, then phone.
   *  - `unverified`: typed on a public form, landing page or pop-up. An existing contact is never
   *    matched or changed: when the email or phone belongs to one, nothing is made
   *    (`held_unverified`) and the answer waits for the emailed link. Only email consent counts.
   *  - `confirmed_email`: the emailed link was confirmed: found by that email only; a phone held by
   *    another contact is not copied. Only email consent counts.
   */
  identity?: 'trusted' | 'unverified' | 'confirmed_email';
  /**
   * WD-90: a signed-in caller limited to some brands (Agency): a match outside them is refused
   * (`not_visible`): no brand added, no consent, no lead; the refusal is audited.
   */
  visibleBrandIds?: string[] | null;
  ip: string | null;
  userAgent: string | null;
  event: Pick<ContactEventInput, 'type' | 'summary' | 'channel'>;
  occurredAt: Date;
  /** M18 review R1: when the person agreed (staff-recorded consent): the ledger date; refused if they withdrew later. */
  consentAt?: Date | null;
  /** M18 review R13: the staff member who recorded the consent. */
  recordedBy?: { id: string; name: string } | null;
};

export type IntakeResult =
  | { status: 'held_erased' | 'held_unverified' | 'not_visible'; contactId: null; leadId: null; campaignId: string | null }
  | { status: 'created' | 'updated' | 'repeat'; contactId: string; contactCreated: boolean; leadId: string; leadCreated: boolean; campaignId: string | null };

type ActivityHook = (client: pg.PoolClient, tenantId: string, contactId: string, now: Date) => Promise<void>;

export type LeadDetails = { need?: string; budget?: string; urgency?: string; message?: string };
/** M08-05 / M08-09: a lead was made or got new activity (the pipeline assigns, times and answers it). */
export type LeadEvent = { leadId: string; created: boolean; contactId: string; brandId: string; source: string; /** M18-06: the address of a public answer (forms, pages), for the quality check. */ ip?: string | null };
type LeadHook = (client: pg.PoolClient, tenantId: string, lead: LeadEvent, now: Date) => Promise<void>;
/** M08-05: these leads just became MQL. */
type MqlHook = (client: pg.PoolClient, tenantId: string, leadIds: string[], now: Date) => Promise<void>;

@Injectable()
export class LeadIntakeService {
  private readonly hooks: ActivityHook[] = [];
  private readonly leadHooks: LeadHook[] = [];
  private readonly mqlHooks: MqlHook[] = [];

  constructor(
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ConsentService) private readonly consent: ConsentService,
    @Inject(ContactEventsService) private readonly events: ContactEventsService,
  ) {}

  /** Scoring (M08-04) registers here: called for the contact after every intake. */
  onActivity(hook: ActivityHook): void {
    this.hooks.push(hook);
  }

  /** The pipeline (M08-05 / M08-09) registers here: called for the lead after every intake. */
  onLead(hook: LeadHook): void {
    this.leadHooks.push(hook);
  }

  /** The pipeline registers here: leads that just became MQL (scoring calls `markedMql`). */
  onMql(hook: MqlHook): void {
    this.mqlHooks.push(hook);
  }

  async markedMql(client: pg.PoolClient, tenantId: string, leadIds: string[], now: Date): Promise<void> {
    for (const hook of this.mqlHooks) await hook(client, tenantId, leadIds, now);
  }

  async intake(client: pg.PoolClient, tenantId: string, input: IntakeInput): Promise<IntakeResult> {
    const campaignId = input.campaignId ?? (await this.campaignOf(client, input.brandId, input.utm.utm_campaign));
    if (input.externalRef) {
      const seen = await client.query<{ id: string; contact_id: string }>(`SELECT id, contact_id FROM pipeline.records WHERE source = $1 AND external_ref = $2`, [input.source, input.externalRef]);
      if (seen.rows[0]) return { status: 'repeat', contactId: seen.rows[0].contact_id, contactCreated: false, leadId: seen.rows[0].id, leadCreated: false, campaignId };
    }
    const person = input.person;
    const erased = await erasedValues(client, [
      ...(person.email ? [{ kind: 'email' as const, value: person.email }] : []),
      ...[person.phone, person.whatsapp].filter((phone): phone is string => !!phone).map((value) => ({ kind: 'phone' as const, value })),
    ]);
    if (erased.size) return { status: 'held_erased', contactId: null, leadId: null, campaignId };

    const found = await this.contactFor(client, input);
    if (found.status !== 'ok') return { status: found.status, contactId: null, leadId: null, campaignId };
    const { contactId, created: contactCreated } = found;
    await this.events.record(client, { contactId, ...input.event, occurredAt: input.occurredAt, source: input.source });
    // WD-89: a typed phone proves nothing: WhatsApp / SMS / call consent is not recorded from it.
    const consents = (input.identity ?? 'trusted') === 'trusted' ? input.consents : input.consents.filter((item) => item.purpose === 'email');
    if (input.consentAt && consents.length) {
      const later = await withdrawnAfter(client, contactId, consents.map((item) => item.purpose), input.consentAt);
      if (later.length) throw new ApiError(409, 'consent_withdrawn_later');
    }
    for (const item of consents) {
      await this.consent.record(
        client,
        {
          contactId,
          purpose: item.purpose,
          status: 'given',
          source: input.ledgerSource,
          occurredAt: input.consentAt ?? input.occurredAt,
          noticeVersionId: item.noticeVersionId,
          language: person.language,
          ip: input.ip,
          userAgent: input.userAgent?.slice(0, 500) ?? null,
          proof: `${input.proof} — "${item.wording}"`.slice(0, 1000),
          recordedBy: input.recordedBy ?? null,
        },
        input.title,
      );
    }
    const basis = consents.length ? 'consent' : input.consentPending ? 'consent_pending' : (input.noConsentBasis ?? 'service_reply_only');
    const lead = await this.leadFor(client, contactId, input, campaignId, basis);
    const publicIp = (input.identity ?? 'trusted') === 'trusted' ? null : input.ip;
    for (const hook of this.leadHooks) await hook(client, tenantId, { leadId: lead.id, created: lead.created, contactId, brandId: input.brandId, source: input.source, ip: publicIp }, input.occurredAt);
    for (const hook of this.hooks) await hook(client, tenantId, contactId, input.occurredAt);
    return { status: lead.created ? 'created' : 'updated', contactId, contactCreated, leadId: lead.id, leadCreated: lead.created, campaignId };
  }

  /**
   * Double opt-in confirmed: the consents the person ticked are recorded now (source
   * form_double_opt_in, the confirmation in the proof) and the lead's consent basis becomes "consent".
   */
  async confirmConsents(client: pg.PoolClient, tenantId: string, input: { contactId: string; leadId: string | null; consents: IntakeConsent[]; language: ContactLanguage; proof: string; label: string; ip: string | null; userAgent: string | null; now: Date }): Promise<void> {
    for (const item of input.consents) {
      await this.consent.record(
        client,
        {
          contactId: input.contactId,
          purpose: item.purpose,
          status: 'given',
          source: 'form_double_opt_in',
          noticeVersionId: item.noticeVersionId,
          language: input.language,
          ip: input.ip,
          userAgent: input.userAgent?.slice(0, 500) ?? null,
          proof: `${input.proof} — "${item.wording}" Confirmed by the link emailed to this address.`.slice(0, 1000),
          recordedBy: null,
        },
        input.label,
      );
    }
    if (input.leadId) {
      await client.query(`UPDATE pipeline.records SET consent_basis = 'consent', updated_at = $2 WHERE id = $1`, [input.leadId, input.now]);
      await this.audit.record(client, { action: 'update', actor: SYSTEM, record: { type: 'pipeline_record', id: input.leadId, label: 'lead' }, after: { consentBasis: 'consent', confirmedBy: 'email' } });
    }
    for (const hook of this.hooks) await hook(client, tenantId, input.contactId, input.now);
  }

  /** The WHIN campaign whose activity carries this UTM campaign (same brand, or a campaign for every brand). */
  private async campaignOf(client: pg.PoolClient, brandId: string, utmCampaign: string | undefined): Promise<string | null> {
    if (!utmCampaign) return null;
    const { rows } = await client.query<{ id: string }>(
      `SELECT c.id FROM campaigns.activities a JOIN campaigns.campaigns c ON c.id = a.campaign_id
        WHERE a.removed_at IS NULL AND a.utm_campaign = lower($1) AND (c.brand_id IS NULL OR c.brand_id = $2)
        ORDER BY c.brand_id NULLS LAST, a.created_at DESC LIMIT 1`,
      [utmCampaign.trim(), brandId],
    );
    return rows[0]?.id ?? null;
  }

  /**
   * The company's contact with this email, else this phone / WhatsApp; else a new one (WD-89 /
   * WD-90 decide what an unverified or brand-limited match may do).
   */
  private async contactFor(client: pg.PoolClient, input: IntakeInput, retried = false): Promise<{ status: 'ok'; contactId: string; created: boolean } | { status: 'held_unverified' | 'not_visible' }> {
    const person = input.person;
    const identity = input.identity ?? 'trusted';
    let phones = [person.phone, person.whatsapp].filter((phone): phone is string => !!phone);
    // CW-2: two first answers with the same new email or phone wait for each other here (the second
    // then finds the first one's contact instead of failing on the unique email).
    const keys = [...new Set([...(person.email ? [`email:${person.email}`] : []), ...phones.map((phone) => `phone:${phone}`)])].sort();
    for (const key of keys) await client.query(`SELECT pg_advisory_xact_lock(hashtextextended('contact-intake:' || current_setting('app.tenant_id') || ':' || $1, 0))`, [key]);
    const byPhone = identity === 'confirmed_email' ? [] : phones;
    const { rows } = await client.query<{ id: string; brand_ids: string[]; display_name: string }>(
      `SELECT id, brand_ids, display_name FROM contacts.contacts
        WHERE status = 'active' AND erased_at IS NULL AND merged_into IS NULL
          AND (($1::text IS NOT NULL AND email = $1) OR phone = ANY($2::text[]) OR whatsapp = ANY($2::text[]))
        ORDER BY (email = $1) DESC NULLS LAST, seq LIMIT 1 FOR UPDATE`,
      [person.email, byPhone],
    );
    const found = rows[0];
    if (found) {
      // WD-89: an unconfirmed public answer never reaches an existing contact.
      if (identity === 'unverified') return { status: 'held_unverified' };
      // WD-90: a caller limited to some brands may not reach a contact of other brands only.
      if (input.visibleBrandIds && !found.brand_ids.some((id) => input.visibleBrandIds!.includes(id))) {
        await this.audit.record(client, {
          action: 'refuse',
          record: { type: 'contact', id: found.id, label: found.display_name },
          after: { reason: 'contact_not_visible', brandId: input.brandId, via: `${input.source}: ${input.title}`.slice(0, 200) },
        });
        return { status: 'not_visible' };
      }
      if (!found.brand_ids.includes(input.brandId)) {
        await client.query('UPDATE contacts.contacts SET brand_ids = array_append(brand_ids, $2::uuid), updated_at = now() WHERE id = $1', [found.id, input.brandId]);
        await this.audit.record(client, {
          action: 'update',
          actor: SYSTEM,
          record: { type: 'contact', id: found.id, label: found.display_name },
          before: { brandIds: found.brand_ids.join(', ') },
          after: { brandIds: [...found.brand_ids, input.brandId].join(', '), reason: `${input.source}: ${input.title}`.slice(0, 200) },
        });
      }
      return { status: 'ok', contactId: found.id, created: false };
    }
    if (identity === 'confirmed_email' && phones.length) {
      // The phone was only typed: it is not copied when another contact already has it.
      const taken = await client.query<{ value: string }>(
        `SELECT unnest(ARRAY[phone, whatsapp]) AS value FROM contacts.contacts WHERE status = 'active' AND (phone = ANY($1::text[]) OR whatsapp = ANY($1::text[]))`,
        [phones],
      );
      const held = new Set(taken.rows.map((row) => row.value));
      phones = phones.filter((phone) => !held.has(phone));
    }
    const phone = person.phone && phones.includes(person.phone) ? person.phone : null;
    const whatsapp = person.whatsapp && phones.includes(person.whatsapp) ? person.whatsapp : null;
    const fullName = [person.firstName, person.lastName].filter(Boolean).join(' ');
    const displayName = (person.name || fullName || person.email?.split('@')[0] || person.phone || person.whatsapp || input.title).slice(0, 200);
    const phoneCountry = (phones[0] && parsePhoneNumberFromString(phones[0])?.country) || null;
    const linked = (await client.query<{ status: string }>(`SELECT status FROM integrations.connections WHERE system = 'crm'`)).rows[0]?.status === 'connected';
    // CW-2: a contact made at the same moment by another path (not through this lock): look again.
    await client.query('SAVEPOINT intake_contact');
    let created: pg.QueryResult<{ id: string }>;
    try {
      created = await client.query<{ id: string }>(
      `INSERT INTO contacts.contacts (first_name, last_name, display_name, email, phone, whatsapp, language, city, country, company_name, source, brand_ids, crm_status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, ARRAY[$12::uuid], $13) RETURNING id`,
      [
        person.firstName,
        person.lastName,
        displayName,
        person.email,
        phone,
        whatsapp,
        person.language,
        person.city,
        phoneCountry,
        person.companyName,
        input.source,
        input.brandId,
        linked ? 'pending' : 'not_linked',
      ],
      );
      await client.query('RELEASE SAVEPOINT intake_contact');
    } catch (error) {
      await client.query('ROLLBACK TO SAVEPOINT intake_contact');
      if (retried || (error as { code?: string }).code !== '23505') throw error;
      return this.contactFor(client, input, true);
    }
    const contactId = created.rows[0]!.id;
    await this.events.record(client, { contactId, type: 'created', occurredAt: input.occurredAt, source: input.source, summary: { via: input.title.slice(0, 120) } });
    await this.audit.record(client, { action: 'create', actor: SYSTEM, record: { type: 'contact', id: contactId, label: input.source }, after: { source: input.source, brandIds: input.brandId, via: input.title.slice(0, 120) } });
    return { status: 'ok', contactId, created: true };
  }

  /** The open lead of this contact in this brand (updated), else a new built-in lead. */
  private async leadFor(client: pg.PoolClient, contactId: string, input: IntakeInput, campaignId: string | null, basis: string): Promise<{ id: string; created: boolean }> {
    const open = await client.query<{ id: string; consent_basis: string }>(
      `SELECT id, consent_basis FROM pipeline.records WHERE kind = 'lead' AND contact_id = $1 AND brand_id = $2 AND status IN ('new', 'working', 'qualified') ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
      [contactId, input.brandId],
    );
    const row = open.rows[0];
    const rank = { none: -1, service_reply_only: 0, consent_pending: 1, consent: 2 } as Record<string, number>;
    if (row) {
      const newBasis = (rank[basis] ?? 0) > (rank[row.consent_basis] ?? 0) ? basis : row.consent_basis;
      await client.query(
        `UPDATE pipeline.records SET last_activity_at = $2, utm = CASE WHEN utm = '{}'::jsonb THEN $3::jsonb ELSE utm END, campaign_id = coalesce(campaign_id, $4),
           consent_basis = $5, external_ref = coalesce(external_ref, $6), details = details || $7::jsonb, channel = coalesce(channel, $8), ad = coalesce(ad, $9::jsonb),
           click_ids = $10::jsonb || click_ids,
           -- New activity: the Lead agent's texts are worked out again; a CRM lead is updated there.
           ai_line = '{}', ai_summary = '{}', crm_synced_at = CASE WHEN crm_id IS NOT NULL THEN NULL ELSE crm_synced_at END, updated_at = $2 WHERE id = $1`,
        [row.id, input.occurredAt, JSON.stringify(input.utm), campaignId, newBasis, input.externalRef ?? null, JSON.stringify(input.details ?? {}), input.channel ?? null, input.ad ? JSON.stringify(input.ad) : null, JSON.stringify(input.clickIds ?? {})],
      );
      await this.audit.record(client, {
        action: 'update',
        actor: SYSTEM,
        record: { type: 'pipeline_record', id: row.id, label: 'lead' },
        after: { activity: input.source, via: input.title.slice(0, 120), submissionId: input.submissionId ?? null, consentBasis: newBasis },
      });
      return { id: row.id, created: false };
    }
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO pipeline.records (kind, brand_id, contact_id, title, status, source, system, utm, campaign_id, form_id, submission_id, external_ref, consent_basis, last_activity_at, created_at, updated_at, details, channel, ad, click_ids)
       VALUES ('lead', $1, $2, $3, 'new', $4, 'built_in', $5, $6, $7, $8, $9, $10, $11, $11, $11, $12, $13, $14, $15) RETURNING id`,
      [input.brandId, contactId, input.title.slice(0, 200), input.source, JSON.stringify(input.utm), campaignId, input.formId ?? null, input.submissionId ?? null, input.externalRef ?? null, basis, input.occurredAt, JSON.stringify(input.details ?? {}), input.channel ?? null, input.ad ? JSON.stringify(input.ad) : null, JSON.stringify(input.clickIds ?? {})],
    );
    const id = rows[0]!.id;
    await this.audit.record(client, {
      action: 'create',
      actor: SYSTEM,
      record: { type: 'pipeline_record', id, label: 'lead' },
      after: { kind: 'lead', system: 'built_in', source: input.source, contactId, campaignId, consentBasis: basis, ...input.utm },
    });
    return { id, created: true };
  }

  /** M08-04: a contact crossed the MQL threshold and has no open lead: a built-in lead (source "score"). */
  async leadForMql(client: pg.PoolClient, input: { contactId: string; brandId: string | null; title: string; now: Date }): Promise<string | null> {
    const contact = await client.query<{ brand_ids: string[] }>('SELECT brand_ids FROM contacts.contacts WHERE id = $1', [input.contactId]);
    const brandId = input.brandId ?? contact.rows[0]?.brand_ids[0];
    if (!brandId) return null;
    const consented = await client.query(`SELECT 1 FROM contacts.consent_current WHERE contact_id = $1 AND status = 'given' AND purpose <> 'profiling'`, [input.contactId]);
    const basis = consented.rowCount ? 'consent' : 'service_reply_only';
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO pipeline.records (kind, brand_id, contact_id, title, status, source, system, consent_basis, last_activity_at, created_at, updated_at)
       VALUES ('lead', $1, $2, $3, 'new', 'score', 'built_in', $4, $5, $5, $5) RETURNING id`,
      [brandId, input.contactId, input.title.slice(0, 200), basis, input.now],
    );
    await this.audit.record(client, { action: 'create', actor: SYSTEM, record: { type: 'pipeline_record', id: rows[0]!.id, label: 'lead' }, after: { kind: 'lead', system: 'built_in', source: 'score', contactId: input.contactId, consentBasis: basis } });
    const tenantId = (await client.query<{ id: string }>(`SELECT current_setting('app.tenant_id') AS id`)).rows[0]!.id;
    for (const hook of this.leadHooks) await hook(client, tenantId, { leadId: rows[0]!.id, created: true, contactId: input.contactId, brandId, source: 'score' }, input.now);
    return rows[0]!.id;
  }
}
