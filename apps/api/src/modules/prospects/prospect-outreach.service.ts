// M18-02 (WD-230, WD-231): working prospects one at a time, and turning those who agree into leads.
//  - detail: the business (read from Google now), its calls and invitation links, and the call
//    check: a mobile number in a country whose pack has a do-not-call register (India's NCPR,
//    the UAE's DNCR) must be checked by the caller before the call is logged.
//  - calls: one row per call with its outcome; the outcome moves the status.
//  - invite: a personal link to one published form of the prospect's brand. A submission from it
//    goes through the lead intake with source business_finder and converts the prospect.
//  - convert: staff record the person who agreed (name, email/phone) and the consent they gave
//    (channel, how, when); the lead intake makes the contact, the consent records and the lead.
//  - Nothing here sends anything. There is no bulk action on prospects.
import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { parsePhoneNumberFromString } from 'libphonenumber-js';
import type pg from 'pg';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { AuditService, SYSTEM } from '../audit/audit.service.js';
import { CONTACT_LANGUAGES, type ContactLanguage, isUuid, normaliseEmail, objectWithOnly, toE164 } from '../contacts/contact-input.js';
import { NoticesService } from '../contacts/notices.service.js';
import { CountryPacksService } from '../country-packs/country-packs.service.js';
import { can, type CompanyContext } from '../identity/session-context.js';
import { consentWording } from '../leads/form-consent.js';
import { FormsPublicService, type ViaResult } from '../leads/forms-public.service.js';
import { type IntakeConsent, LeadIntakeService } from '../leads/lead-intake.service.js';
import { MockPlacesClient, type Place } from './places-provider.js';
import { PLACES_CLIENT, type ProspectStatus } from './prospects.service.js';
import type { PlacesClient } from './places-provider.js';

export const CALL_OUTCOMES = ['no_answer', 'busy', 'call_back', 'interested', 'not_interested', 'do_not_contact', 'wrong_number'] as const;
export type CallOutcome = (typeof CALL_OUTCOMES)[number];
/** Statuses a person may set by hand (converted only comes from a lead). */
const HAND_STATUSES = ['new', 'contacted', 'interested', 'not_interested', 'do_not_contact'] as const;
export const CONSENT_CHANNELS = ['email', 'whatsapp', 'sms', 'calls'] as const;
export const CONSENT_HOW = ['phone_call', 'in_person', 'email', 'whatsapp', 'written'] as const;

export type CallCheck = { registries: { id: string; name: string }[]; mobile: boolean } | null;
export type ProspectDetail = {
  id: string;
  placeId: string;
  provider: 'google' | 'mock';
  brand: { id: string; name: string } | null;
  campaign: { id: string; name: string } | null;
  owner: { id: string; name: string } | null;
  status: ProspectStatus;
  leadId: string | null;
  notes: string | null;
  searchText: string | null;
  createdAt: string;
  place: Place | null;
  callCheck: CallCheck;
  calls: { id: string; outcome: CallOutcome; note: string | null; registryChecked: boolean; by: string; at: string }[];
  invites: { id: string; form: { id: string; name: string }; by: string; at: string; usedAt: string | null; leadId: string | null }[];
  /** The consent words for each channel, as the person would read them (the company's country pack). */
  consentWording: Record<string, string>;
  canEdit: boolean;
};

type PlaceRow = {
  id: string;
  brand_id: string | null;
  brand_name: string | null;
  place_id: string;
  provider: 'google' | 'mock';
  campaign_id: string | null;
  campaign_name: string | null;
  owner_id: string | null;
  owner_name: string | null;
  status: ProspectStatus;
  lead_id: string | null;
  notes: string | null;
  search_text: string | null;
  created_at: Date;
};

const tokenHash = (secret: string) => createHash('sha256').update(secret).digest('hex');
const text = (value: unknown, max: number) => (typeof value === 'string' ? value.trim().slice(0, max) : '');

@Injectable()
export class ProspectOutreachService implements OnModuleInit {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(PLACES_CLIENT) private readonly places: PlacesClient | null,
    @Inject(CountryPacksService) private readonly packs: CountryPacksService,
    @Inject(NoticesService) private readonly notices: NoticesService,
    @Inject(LeadIntakeService) private readonly intake: LeadIntakeService,
    @Inject(FormsPublicService) private readonly forms: FormsPublicService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  onModuleInit(): void {
    this.forms.onVia((client, found, via, now) => this.resolveInvite(client, found, via, now));
  }

  /** The prospect (brand-scoped for Agency members), locked when asked. */
  private async row(client: pg.PoolClient, company: CompanyContext, id: string, lock = false): Promise<PlaceRow> {
    if (!isUuid(id)) throw ApiError.notFound();
    const row = (
      await client.query<PlaceRow>(
        `SELECT p.id, p.brand_id, b.name AS brand_name, p.place_id, p.provider, p.campaign_id, c.name AS campaign_name, p.owner_id, u.name AS owner_name,
                p.status, p.lead_id, p.notes, p.search_text, p.created_at
           FROM prospects.places p
           LEFT JOIN tenant.brands b ON b.id = p.brand_id
           LEFT JOIN campaigns.campaigns c ON c.id = p.campaign_id
           LEFT JOIN identity.users u ON u.id = p.owner_id
          WHERE p.id = $1 ${lock ? 'FOR UPDATE OF p' : ''}`,
        [id],
      )
    ).rows[0];
    if (!row || (company.brandIds !== null && (!row.brand_id || !company.brandIds.includes(row.brand_id)))) throw ApiError.notFound();
    return row;
  }

  private async country(client: pg.PoolClient): Promise<string> {
    return (await client.query<{ country: string }>('SELECT country FROM tenant.companies')).rows[0]?.country ?? 'IN';
  }

  /** The business as Google has it now (the practice finder for mock_ ids). */
  private async placeOf(row: Pick<PlaceRow, 'place_id' | 'provider'>, language: string): Promise<Place | null> {
    const reader = this.places?.provider === row.provider ? this.places : row.provider === 'mock' && this.places ? new MockPlacesClient() : null;
    if (!reader) return null;
    return (await reader.details([row.place_id], language).catch(() => new Map<string, Place>())).get(row.place_id) ?? null;
  }

  /**
   * WD-231: a number in a country whose pack names a do-not-call register (India's NCPR, the UAE's
   * DNCR, both covering landlines and mobiles) must be checked by the caller first.
   */
  callCheckFor(country: string, phone: string | null): CallCheck {
    if (!phone) return null;
    const registries = this.packs.get(country).dndRegistries ?? [];
    if (!registries.length) return null;
    const parsed = parsePhoneNumberFromString(phone, country as never);
    // Only numbers of the company's own country (a foreign number is under another register).
    if (!parsed || parsed.countryCallingCode !== this.callingCode(country)) return null;
    const type = parsed.getType();
    return { registries: registries.map((item) => ({ id: item.id, name: item.name })), mobile: type === 'MOBILE' || type === 'FIXED_LINE_OR_MOBILE' };
  }

  private callingCode(country: string): string {
    return country === 'AE' ? '971' : country === 'IN' ? '91' : '';
  }

  /** GET /v1/prospects/:id */
  async detail(company: CompanyContext, id: string, language: ContactLanguage): Promise<ProspectDetail> {
    const { row, calls, invites, country } = await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id);
      const calls = (
        await client.query<{ id: string; outcome: CallOutcome; note: string | null; registry_checked: boolean; by: string | null; created_at: Date }>(
          `SELECT k.id, k.outcome, k.note, k.registry_checked, u.name AS by, k.created_at FROM prospects.calls k LEFT JOIN identity.users u ON u.id = k.user_id
            WHERE k.prospect_id = $1 ORDER BY k.created_at DESC LIMIT 100`,
          [id],
        )
      ).rows;
      const invites = (
        await client.query<{ id: string; form_id: string; form_name: string; by: string | null; created_at: Date; used_at: Date | null; lead_id: string | null }>(
          `SELECT i.id, i.form_id, f.name AS form_name, u.name AS by, i.created_at, i.used_at, i.lead_id FROM prospects.invites i
             JOIN forms.forms f ON f.id = i.form_id LEFT JOIN identity.users u ON u.id = i.created_by
            WHERE i.prospect_id = $1 ORDER BY i.created_at DESC LIMIT 50`,
          [id],
        )
      ).rows;
      return { row, calls, invites, country: await this.country(client) };
    });
    const place = await this.placeOf(row, language);
    const pack = this.packs.get(country);
    const brand = row.brand_name ?? '';
    return {
      id: row.id,
      placeId: row.place_id,
      provider: row.provider,
      brand: row.brand_id ? { id: row.brand_id, name: brand } : null,
      campaign: row.campaign_id ? { id: row.campaign_id, name: row.campaign_name ?? '' } : null,
      owner: row.owner_id ? { id: row.owner_id, name: row.owner_name ?? '' } : null,
      status: row.status,
      leadId: row.lead_id,
      notes: row.notes,
      searchText: row.search_text,
      createdAt: row.created_at.toISOString(),
      place,
      callCheck: this.callCheckFor(country, place?.phone ?? null),
      calls: calls.map((call) => ({ id: call.id, outcome: call.outcome, note: call.note, registryChecked: call.registry_checked, by: call.by ?? '', at: call.created_at.toISOString() })),
      invites: invites.map((invite) => ({ id: invite.id, form: { id: invite.form_id, name: invite.form_name }, by: invite.by ?? '', at: invite.created_at.toISOString(), usedAt: invite.used_at?.toISOString() ?? null, leadId: invite.lead_id })),
      consentWording: Object.fromEntries(CONSENT_CHANNELS.map((channel) => [channel, consentWording(pack, channel, language, brand)])),
      canEdit: can(company, 'campaigns:edit'),
    };
  }

  /** PATCH /v1/prospects/:id { status?, notes?, ownerId? } */
  async update(company: CompanyContext, id: string, body: unknown): Promise<{ status: ProspectStatus }> {
    if (!can(company, 'campaigns:edit')) throw ApiError.forbidden();
    const input = objectWithOnly(body ?? {}, ['status', 'notes', 'ownerId']);
    const problems: FieldProblem[] = [];
    if (input.status !== undefined && !(HAND_STATUSES as readonly unknown[]).includes(input.status)) problems.push({ field: 'status', code: 'invalid_choice' });
    if (input.notes !== undefined && input.notes !== null && (typeof input.notes !== 'string' || input.notes.length > 2000)) problems.push({ field: 'notes', code: 'field_too_long' });
    if (input.ownerId !== undefined && !isUuid(input.ownerId)) problems.push({ field: 'ownerId', code: 'field_invalid' });
    if (problems.length) throw ApiError.invalidFields(problems);
    return this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id, true);
      if (row.status === 'converted') throw new ApiError(409, 'prospect_converted');
      // WD-231: "Do not contact" is kept: a person who asked not to be contacted is not reopened.
      if (row.status === 'do_not_contact' && input.status !== undefined && input.status !== 'do_not_contact') throw new ApiError(409, 'prospect_do_not_contact');
      if (input.ownerId !== undefined && !(await client.query(`SELECT 1 FROM identity.memberships WHERE user_id = $1 AND role <> 'viewer'`, [input.ownerId])).rowCount) throw ApiError.invalidFields([{ field: 'ownerId', code: 'field_invalid' }]);
      const status = (input.status as ProspectStatus | undefined) ?? row.status;
      const notes = input.notes === undefined ? row.notes : (input.notes as string | null)?.trim() || null;
      const ownerId = (input.ownerId as string | undefined) ?? row.owner_id;
      await client.query('UPDATE prospects.places SET status = $2, notes = $3, owner_id = $4, updated_at = now() WHERE id = $1', [id, status, notes, ownerId]);
      await this.audit.record(client, {
        action: 'update',
        record: { type: 'prospect', id, label: row.search_text ?? row.place_id },
        before: { status: row.status, ownerId: row.owner_id, notes: row.notes },
        after: { status, ownerId, notes },
      });
      return { status };
    });
  }

  /** POST /v1/prospects/:id/calls { outcome, note?, registryChecked? } → logs one call. */
  async logCall(company: CompanyContext, id: string, body: unknown, language: ContactLanguage): Promise<{ id: string; status: ProspectStatus }> {
    if (!can(company, 'campaigns:edit')) throw ApiError.forbidden();
    const input = objectWithOnly(body ?? {}, ['outcome', 'note', 'registryChecked']);
    const problems: FieldProblem[] = [];
    if (!(CALL_OUTCOMES as readonly unknown[]).includes(input.outcome)) problems.push({ field: 'outcome', code: 'field_required' });
    const note = text(input.note, 1001);
    if (note.length > 1000) problems.push({ field: 'note', code: 'field_too_long' });
    if (problems.length) throw ApiError.invalidFields(problems);
    const outcome = input.outcome as CallOutcome;
    const registryChecked = input.registryChecked === true;
    const row = await this.database.inTenant(company.tenantId, (client) => this.row(client, company, id));
    if (row.status === 'converted') throw new ApiError(409, 'prospect_converted');
    if (row.status === 'do_not_contact') throw new ApiError(409, 'prospect_do_not_contact');
    // The number is read from Google now (outside the transaction: a network call).
    const place = await this.placeOf(row, language);
    return this.database.inTenant(company.tenantId, async (client) => {
      const locked = await this.row(client, company, id, true);
      if (locked.status === 'converted') throw new ApiError(409, 'prospect_converted');
      if (locked.status === 'do_not_contact') throw new ApiError(409, 'prospect_do_not_contact');
      const check = this.callCheckFor(await this.country(client), place?.phone ?? null);
      // WD-231: a call to a mobile number in a country with a do-not-call register is logged only
      // after the caller confirms they checked the number is not registered.
      if (check && !registryChecked && outcome !== 'do_not_contact') throw ApiError.invalidFields([{ field: 'registryChecked', code: 'prospect_registry_check_required' }]);
      const callId = (
        await client.query<{ id: string }>('INSERT INTO prospects.calls (prospect_id, outcome, note, registry_checked, user_id) VALUES ($1, $2, $3, $4, $5) RETURNING id', [id, outcome, note || null, registryChecked, company.userId])
      ).rows[0]!.id;
      const status: ProspectStatus =
        outcome === 'interested' || outcome === 'not_interested' || outcome === 'do_not_contact' ? outcome : locked.status === 'new' ? 'contacted' : locked.status;
      if (status !== locked.status) await client.query('UPDATE prospects.places SET status = $2, updated_at = now() WHERE id = $1', [id, status]);
      await this.audit.record(client, {
        action: 'create',
        record: { type: 'prospect', id, label: locked.search_text ?? locked.place_id },
        after: { call: outcome, registryChecked, statusBefore: locked.status, status },
      });
      return { id: callId, status };
    });
  }

  /** POST /v1/prospects/:id/invite { formId } → a personal link to one form (shown once). */
  async invite(company: CompanyContext, id: string, body: unknown): Promise<{ url: string }> {
    if (!can(company, 'campaigns:edit')) throw ApiError.forbidden();
    const input = objectWithOnly(body ?? {}, ['formId']);
    if (!isUuid(input.formId)) throw ApiError.invalidFields([{ field: 'formId', code: 'field_required' }]);
    return this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id, true);
      if (row.status === 'converted') throw new ApiError(409, 'prospect_converted');
      if (row.status === 'do_not_contact') throw new ApiError(409, 'prospect_do_not_contact');
      const form = (await client.query<{ id: string; name: string; brand_id: string; public_key: string }>(`SELECT id, name, brand_id, public_key FROM forms.forms WHERE id = $1 AND status = 'live'`, [input.formId])).rows[0];
      // The form belongs to the prospect's brand (Agency: one of theirs).
      if (!form || (row.brand_id && form.brand_id !== row.brand_id) || (company.brandIds !== null && !company.brandIds.includes(form.brand_id))) throw ApiError.invalidFields([{ field: 'formId', code: 'field_invalid' }]);
      const secret = randomBytes(24).toString('base64url');
      const inviteId = (await client.query<{ id: string }>('INSERT INTO prospects.invites (prospect_id, form_id, token_hash, created_by) VALUES ($1, $2, $3, $4) RETURNING id', [id, form.id, tokenHash(secret), company.userId])).rows[0]!.id;
      await this.audit.record(client, { action: 'create', record: { type: 'prospect', id, label: row.search_text ?? row.place_id }, after: { invite: inviteId, formId: form.id, form: form.name } });
      return { url: `${this.config.webOrigin}/f/${form.public_key}?via=pr_${secret}` };
    });
  }

  /** A form answer sent from an invitation link (via=pr_…): the lead's source, and the conversion once the lead is in. */
  async resolveInvite(client: pg.PoolClient, found: { tenantId: string; brandId: string; formId: string }, via: string, now: Date): Promise<ViaResult | null> {
    if (!via.startsWith('pr_')) return null;
    const invite = (
      await client.query<{ id: string; prospect_id: string; status: ProspectStatus; search_text: string | null; place_id: string; by: string | null }>(
        `SELECT i.id, i.prospect_id, p.status, p.search_text, p.place_id, u.name AS by FROM prospects.invites i
           JOIN prospects.places p ON p.id = i.prospect_id LEFT JOIN identity.users u ON u.id = i.created_by
          WHERE i.token_hash = $1 AND i.form_id = $2 AND i.tenant_id = $3`,
        [tokenHash(via.slice(3)), found.formId, found.tenantId],
      )
    ).rows[0];
    if (!invite) return null;
    return {
      source: 'business_finder',
      title: 'Business finder',
      proof: `Invitation link from the business finder (prospect ${invite.prospect_id}), shared by ${invite.by ?? 'a team member'}`,
      after: async (inner, outcome) => {
        if (!outcome.leadId) return;
        await inner.query('UPDATE prospects.invites SET used_at = $2, lead_id = $3 WHERE id = $1 AND used_at IS NULL', [invite.id, now, outcome.leadId]);
        // The person filled the form in themselves: the prospect became a lead (even after "do not contact").
        if (invite.status === 'converted') return;
        await inner.query(`UPDATE prospects.places SET status = 'converted', lead_id = $2, updated_at = now() WHERE id = $1`, [invite.prospect_id, outcome.leadId]);
        await this.audit.record(inner, { action: 'update', actor: SYSTEM, record: { type: 'prospect', id: invite.prospect_id, label: invite.search_text ?? invite.place_id }, before: { status: invite.status }, after: { status: 'converted', leadId: outcome.leadId, via: 'invite' } });
      },
    };
  }

  /**
   * POST /v1/prospects/:id/convert { firstName, lastName?, email?, phone?, language?, consents: [channel],
   * consentHow, consentAt } → the person who agreed becomes a lead (source business_finder).
   */
  async convert(company: CompanyContext, id: string, body: unknown, userLanguage: ContactLanguage, now = new Date()): Promise<{ leadId: string; contactId: string }> {
    if (!can(company, 'campaigns:edit')) throw ApiError.forbidden();
    const input = objectWithOnly(body ?? {}, ['firstName', 'lastName', 'email', 'phone', 'language', 'consents', 'consentHow', 'consentAt', 'brandId']);
    const problems: FieldProblem[] = [];
    const firstName = text(input.firstName, 100);
    if (!firstName) problems.push({ field: 'firstName', code: 'field_required' });
    const lastName = text(input.lastName, 100) || null;
    const language: ContactLanguage = (CONTACT_LANGUAGES as readonly unknown[]).includes(input.language) ? (input.language as ContactLanguage) : userLanguage;
    const rawEmail = text(input.email, 254);
    const email = rawEmail ? normaliseEmail(rawEmail) : null;
    if (rawEmail && !email) problems.push({ field: 'email', code: 'invalid_email' });
    const rawPhone = text(input.phone, 40);
    const consents = Array.isArray(input.consents) ? [...new Set(input.consents)] : [];
    if (input.consents !== undefined && (!Array.isArray(input.consents) || consents.some((channel) => !(CONSENT_CHANNELS as readonly unknown[]).includes(channel)))) problems.push({ field: 'consents', code: 'invalid_choice' });
    const how = input.consentHow;
    let consentAt: Date | null = null;
    if (consents.length) {
      if (!(CONSENT_HOW as readonly unknown[]).includes(how)) problems.push({ field: 'consentHow', code: 'field_required' });
      consentAt = typeof input.consentAt === 'string' ? new Date(input.consentAt) : null;
      // When the person agreed: now or in the last 30 days.
      if (!consentAt || Number.isNaN(consentAt.getTime()) || consentAt.getTime() > now.getTime() + 5 * 60_000 || consentAt.getTime() < now.getTime() - 30 * 86_400_000) problems.push({ field: 'consentAt', code: 'field_invalid' });
    }
    if (problems.length) throw ApiError.invalidFields(problems);

    return this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, company, id, true);
      if (row.status === 'converted') throw new ApiError(409, 'prospect_converted');
      if (row.status === 'do_not_contact') throw new ApiError(409, 'prospect_do_not_contact');
      // A prospect saved without a brand gets one now (the lead belongs to a brand).
      let brandId = row.brand_id;
      let brandName = row.brand_name;
      if (!brandId) {
        const chosen = isUuid(input.brandId) ? (await client.query<{ id: string; name: string }>(`SELECT id, name FROM tenant.brands WHERE id = $1 AND status = 'active'`, [input.brandId])).rows[0] : undefined;
        if (!chosen) throw ApiError.invalidFields([{ field: 'brandId', code: input.brandId ? 'field_invalid' : 'field_required' }]);
        brandId = chosen.id;
        brandName = chosen.name;
      }
      const country = await this.country(client);
      const phone = rawPhone ? toE164(rawPhone, country) : null;
      if (rawPhone && !phone) problems.push({ field: 'phone', code: 'phone_invalid' });
      if (!email && !rawPhone) problems.push({ field: 'email', code: 'prospect_contact_required' });
      if (consents.includes('email') && !email) problems.push({ field: 'consents', code: 'invalid_choice' });
      if (consents.some((channel) => channel !== 'email') && !phone) problems.push({ field: 'consents', code: 'form_consent_needs_phone' });
      if (problems.length) throw ApiError.invalidFields(problems);
      const pack = this.packs.get(country);
      const notice = await this.notices.currentNotice(company.tenantId, language, client);
      const brand = brandName ?? '';
      const intakeConsents: IntakeConsent[] = (consents as string[]).map((channel) => ({ purpose: channel as IntakeConsent['purpose'], wording: consentWording(pack, channel, language, brand), noticeVersionId: notice?.id ?? null }));
      const given = consentAt ? ` Consent given by ${String(how).replace('_', ' ')} on ${consentAt.toISOString()}.` : '';
      const result = await this.intake.intake(client, company.tenantId, {
        brandId,
        source: 'business_finder',
        title: 'Business finder',
        externalRef: `prospect:${row.id}`,
        person: { firstName, lastName, name: null, email, phone, whatsapp: null, companyName: null, city: null, language },
        utm: {},
        consents: intakeConsents,
        consentPending: false,
        proof: `Prospect ${row.id} from the business finder, recorded by ${company.userName}.${given}`.slice(0, 500),
        ledgerSource: 'manual',
        identity: 'trusted',
        noConsentBasis: 'none',
        visibleBrandIds: company.brandIds,
        campaignId: row.campaign_id,
        ip: null,
        userAgent: null,
        event: { type: 'lead_received', channel: null, summary: { via: 'Business finder', source: 'business_finder' } },
        occurredAt: now,
      });
      if (result.status === 'held_erased') throw new ApiError(409, 'prospect_person_erased');
      if (result.status !== 'created' && result.status !== 'updated' && result.status !== 'repeat') throw new ApiError(409, 'contact_not_visible');
      await client.query(`UPDATE prospects.places SET status = 'converted', lead_id = $2, brand_id = $3, updated_at = now() WHERE id = $1`, [id, result.leadId, brandId]);
      await this.audit.record(client, {
        action: 'update',
        record: { type: 'prospect', id, label: row.search_text ?? row.place_id },
        before: { status: row.status },
        after: { status: 'converted', leadId: result.leadId, contactCreated: result.contactCreated, consents: (consents as string[]).join(', '), consentHow: consents.length ? String(how) : null, consentAt: consentAt?.toISOString() ?? null },
      });
      return { leadId: result.leadId, contactId: result.contactId };
    });
  }
}
