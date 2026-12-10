// M18-05 (WD-231): a lead added by hand: someone met at a shop, a fair or on a call. Staff type the
// person and the consent they gave (channels, how, when, with the exact words shown). It goes
// through the lead intake like every other lead: duplicates folded, erased people held, an Agency
// user only reaches contacts of its brands. With no consent ticked, staff choose between "reply
// to their enquiry only" and "no marketing". A lead added by hand gets no automatic reply.
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { AuditService } from '../audit/audit.service.js';
import { type ContactLanguage, CONTACT_LANGUAGES, isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { NoticesService } from '../contacts/notices.service.js';
import { CountryPacksService } from '../country-packs/country-packs.service.js';
import { can, type CompanyContext, mayUseBrand } from '../identity/session-context.js';
import { consentWording } from './form-consent.js';
import { type IntakeConsent, LeadIntakeService } from './lead-intake.service.js';
import { LeadPipelineService } from './lead-pipeline.service.js';
import { CONSENT_CHANNELS, givenLine, phoneOf, readManualPerson, text } from './manual-person.js';

const BASES = ['service_reply_only', 'none'] as const;

@Injectable()
export class ManualLeadService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(LeadIntakeService) private readonly intake: LeadIntakeService,
    @Inject(LeadPipelineService) private readonly pipeline: LeadPipelineService,
    @Inject(CountryPacksService) private readonly packs: CountryPacksService,
    @Inject(NoticesService) private readonly notices: NoticesService,
  ) {}

  private async brand(client: pg.PoolClient, company: CompanyContext, brandId: unknown): Promise<{ id: string; name: string } | null> {
    if (!isUuid(brandId) || !mayUseBrand(company, brandId as string)) return null;
    return (await client.query<{ id: string; name: string }>(`SELECT id, name FROM tenant.brands WHERE id = $1 AND status = 'active'`, [brandId])).rows[0] ?? null;
  }

  private async country(client: pg.PoolClient): Promise<string> {
    return (await client.query<{ country: string }>('SELECT country FROM tenant.companies')).rows[0]?.country ?? 'IN';
  }

  /** GET /v1/leads/manual/wording?brandId&language: the consent words per channel, read out to the person. */
  async wording(company: CompanyContext, query: Record<string, unknown>, userLanguage: ContactLanguage): Promise<Record<string, string>> {
    const language: ContactLanguage = (CONTACT_LANGUAGES as readonly unknown[]).includes(query.language) ? (query.language as ContactLanguage) : userLanguage;
    return this.database.inTenant(company.tenantId, async (client) => {
      const brand = await this.brand(client, company, query.brandId);
      if (!brand) throw ApiError.invalidFields([{ field: 'brandId', code: 'invalid_choice' }]);
      const pack = this.packs.get(await this.country(client));
      return Object.fromEntries(CONSENT_CHANNELS.map((channel) => [channel, consentWording(pack, channel, language, brand.name)]));
    });
  }

  /**
   * POST /v1/leads/manual { brandId, firstName, lastName?, email?, phone?, language?, companyName?,
   * city?, need?, ownerId?, consents?, consentHow?, consentAt?, basis? } → { leadId, contactId, status }.
   */
  async create(company: CompanyContext, body: unknown, userLanguage: ContactLanguage, now = new Date()) {
    if (!can(company, 'contacts:edit')) throw ApiError.forbidden();
    const input = objectWithOnly(body ?? {}, ['brandId', 'firstName', 'lastName', 'email', 'phone', 'language', 'companyName', 'city', 'need', 'ownerId', 'consents', 'consentHow', 'consentAt', 'basis']);
    const person = readManualPerson(input, userLanguage, now);
    const basis = (BASES as readonly unknown[]).includes(input.basis) ? (input.basis as (typeof BASES)[number]) : null;
    if (!person.consents.length && !basis) throw ApiError.invalidFields([{ field: 'basis', code: 'field_required' }]);
    const companyName = text(input.companyName, 200) || null;
    const city = text(input.city, 100) || null;
    const need = text(input.need, 1000);

    return this.database.inTenant(company.tenantId, async (client) => {
      const brand = await this.brand(client, company, input.brandId);
      if (!brand) throw ApiError.invalidFields([{ field: 'brandId', code: input.brandId ? 'invalid_choice' : 'field_required' }]);
      const country = await this.country(client);
      const phone = phoneOf(person, country);
      const pack = this.packs.get(country);
      const notice = await this.notices.currentNotice(company.tenantId, person.language, client);
      const consents: IntakeConsent[] = person.consents.map((channel) => ({ purpose: channel, wording: consentWording(pack, channel, person.language, brand.name), noticeVersionId: notice?.id ?? null }));
      const result = await this.intake.intake(client, company.tenantId, {
        brandId: brand.id,
        source: 'manual',
        title: `Added by ${company.userName}`.slice(0, 200),
        externalRef: null,
        person: { firstName: person.firstName, lastName: person.lastName, name: null, email: person.email, phone, whatsapp: null, companyName, city, language: person.language },
        utm: {},
        consents,
        consentPending: false,
        proof: `Lead added by hand by ${company.userName}.${givenLine(person)}`.slice(0, 500),
        ledgerSource: 'manual',
        identity: 'trusted',
        noConsentBasis: basis ?? 'none',
        visibleBrandIds: company.brandIds,
        ip: null,
        userAgent: null,
        event: { type: 'lead_received', channel: null, summary: { via: company.userName.slice(0, 120), source: 'manual' } },
        occurredAt: now,
        consentAt: person.consentAt,
        recordedBy: { id: company.userId, name: company.userName.slice(0, 200) },
        details: need ? { need } : undefined,
        channel: person.email ? 'email' : phone ? 'sms' : null,
      });
      if (result.status === 'held_erased') throw new ApiError(409, 'prospect_person_erased');
      if (result.status !== 'created' && result.status !== 'updated' && result.status !== 'repeat') throw new ApiError(409, 'contact_not_visible');
      // Staff are already talking to this person: no automatic reply.
      if (result.leadCreated) await client.query('UPDATE pipeline.records SET auto_reply_due_at = NULL WHERE id = $1', [result.leadId]);
      if (input.ownerId !== undefined && input.ownerId !== null && input.ownerId !== '') await this.pipeline.assignIn(client, company, result.leadId, input.ownerId, now);
      await this.audit.record(client, {
        action: 'create',
        record: { type: 'pipeline_record', id: result.leadId, label: 'lead' },
        after: { source: 'manual', brand: brand.name, contactCreated: result.contactCreated, leadCreated: result.leadCreated, consents: person.consents.join(', '), consentHow: person.how, consentAt: person.consentAt?.toISOString() ?? null, basis: person.consents.length ? 'consent' : basis },
      });
      return { leadId: result.leadId, contactId: result.contactId, status: result.status };
    });
  }
}
