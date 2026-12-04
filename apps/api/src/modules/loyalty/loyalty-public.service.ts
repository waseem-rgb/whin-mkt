// M15-03: the public referral page (/ref/<code>). No sign-in: the code names the programme (and
// nothing about the member: the page never shows who sent the link). A friend leaves their name and
// email; they become a contact through the lead intake as an unverified person (an existing contact
// is never matched or changed — WD-89), so only new people can be referred. Being sent a link is
// not consent (WD-208): the friend gets marketing email only when they tick the box themselves.
// The answer is the same whether or not a referral was made (nothing is learnt by trying).
import { Inject, Injectable } from '@nestjs/common';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { AuditService, SYSTEM } from '../audit/audit.service.js';
import { CONTACT_LANGUAGES, type ContactLanguage, objectWithOnly } from '../contacts/contact-input.js';
import { NoticesService } from '../contacts/notices.service.js';
import { CountryPacksService } from '../country-packs/country-packs.service.js';
import { consentWording } from '../leads/form-consent.js';
import { HONEYPOT, readStartToken, startToken } from '../leads/form-spam.js';
import { LeadIntakeService } from '../leads/lead-intake.service.js';
import { keyedHash, REFERRAL_CODE, textIn } from './loyalty-rules.js';
import { loadProgramme } from './loyalty-store.js';
import { LoyaltyService } from './loyalty.service.js';

const MIN_SECONDS = 3;
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,24}$/i;
const PHONE = /^\+[1-9]\d{7,14}$/;
/** A loopback or private address is our own proxy (every visitor shares it): never compared. */
const PRIVATE = /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|::1$|f[cd][0-9a-f]{2}:)/i;

@Injectable()
export class LoyaltyPublicService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(LeadIntakeService) private readonly intake: LeadIntakeService,
    @Inject(NoticesService) private readonly notices: NoticesService,
    @Inject(CountryPacksService) private readonly packs: CountryPacksService,
    @Inject(LoyaltyService) private readonly loyalty: LoyaltyService,
  ) {}

  private async tenantOf(code: unknown): Promise<{ tenantId: string; code: string }> {
    const clean = typeof code === 'string' ? code.trim().toUpperCase() : '';
    if (!REFERRAL_CODE.test(clean)) throw new ApiError(404, 'loyalty_referral_code_unknown');
    const { rows } = await this.database.pool.query<{ id: string | null }>('SELECT loyalty.company_of_code($1) AS id', [clean]);
    if (!rows[0]?.id) throw new ApiError(404, 'loyalty_referral_code_unknown');
    return { tenantId: rows[0].id, code: clean };
  }

  /** GET /v1/public/referrals/:code?lang= : what the page shows. */
  async page(code: string, lang: unknown, now = new Date()) {
    const found = await this.tenantOf(code);
    return this.database.inTenant(found.tenantId, async (client) => {
      const programme = (await loadProgramme(client))!;
      const brand = (await client.query<{ default_language: ContactLanguage }>(`SELECT default_language FROM tenant.brands WHERE id = $1`, [programme.brand_id])).rows[0]!;
      const language: ContactLanguage = (CONTACT_LANGUAGES as readonly string[]).includes(lang as string) ? (lang as ContactLanguage) : brand.default_language;
      const pack = this.packs.get(programme.country);
      return {
        language,
        brand: programme.brand_name,
        programme: textIn(programme.name, language),
        friendPoints: programme.friend_points,
        consentText: consentWording(pack, 'email', language, programme.brand_name),
        token: startToken(this.config.authSecret, `ref:${found.code}`, now),
      };
    });
  }

  /** POST /v1/public/referrals/:code/join { token, website, language, firstName, lastName, email, phone, emailConsent, device } */
  async join(code: string, body: unknown, proof: { ip: string | null; userAgent: string | null }, now = new Date()): Promise<{ status: 'thanks' }> {
    const input = objectWithOnly(body, ['token', HONEYPOT, 'language', 'firstName', 'lastName', 'email', 'phone', 'emailConsent', 'device']);
    const found = await this.tenantOf(code);
    if (typeof input[HONEYPOT] === 'string' && input[HONEYPOT].trim() !== '') return { status: 'thanks' };
    const started = readStartToken(this.config.authSecret, `ref:${found.code}`, input.token, now);
    if (!started) throw new ApiError(409, 'form_token_expired');
    if (now.getTime() - started.getTime() < MIN_SECONDS * 1000) throw new ApiError(429, 'form_too_fast');
    const problems: FieldProblem[] = [];
    const text = (value: unknown, field: string, required: boolean, max: number) => {
      const out = typeof value === 'string' ? value.trim() : '';
      if (required && !out) problems.push({ field, code: 'field_required' });
      else if (out.length > max) problems.push({ field, code: 'field_too_long' });
      return out || null;
    };
    const firstName = text(input.firstName, 'firstName', true, 80);
    const lastName = text(input.lastName, 'lastName', false, 80);
    const email = text(input.email, 'email', true, 254)?.toLowerCase() ?? null;
    if (email && !EMAIL.test(email)) problems.push({ field: 'email', code: 'field_invalid' });
    const phoneRaw = text(input.phone, 'phone', false, 30);
    const phone = phoneRaw ? phoneRaw.replace(/[\s()-]/g, '') : null;
    if (phone && !PHONE.test(phone)) problems.push({ field: 'phone', code: 'field_invalid' });
    if (input.emailConsent !== undefined && typeof input.emailConsent !== 'boolean') problems.push({ field: 'emailConsent', code: 'field_invalid' });
    const device = typeof input.device === 'string' && /^[A-Za-z0-9_-]{8,100}$/.test(input.device) ? input.device : null;
    if (problems.length) throw ApiError.invalidFields(problems);
    await this.database.inTenant(found.tenantId, async (client) => {
      const programme = (await loadProgramme(client))!;
      const brand = (await client.query<{ default_language: ContactLanguage }>(`SELECT default_language FROM tenant.brands WHERE id = $1`, [programme.brand_id])).rows[0]!;
      const language: ContactLanguage = (CONTACT_LANGUAGES as readonly string[]).includes(input.language as string) ? (input.language as ContactLanguage) : brand.default_language;
      const notice = await this.notices.currentNotice(found.tenantId, language, client);
      const result = await this.intake.intake(client, found.tenantId, {
        brandId: programme.brand_id,
        source: 'referral',
        title: 'Referral',
        person: { email, phone, whatsapp: null, firstName, lastName, name: null, companyName: null, city: null, language },
        utm: {},
        consents: input.emailConsent === true ? [{ purpose: 'email', wording: consentWording(this.packs.get(programme.country), 'email', language, programme.brand_name), noticeVersionId: notice?.id ?? null }] : [],
        consentPending: false,
        proof: `Referral page /ref/${found.code}`,
        ledgerSource: 'form',
        identity: 'unverified',
        noConsentBasis: 'none',
        ip: proof.ip,
        userAgent: proof.userAgent,
        event: { type: 'lead_received', summary: { source: 'referral' } },
        occurredAt: now,
      });
      if (result.status !== 'created' || !result.contactCreated) {
        await this.audit.record(client, { action: 'refuse', actor: SYSTEM, record: { type: 'loyalty_referral' }, after: { reason: 'existing_contact', outcome: result.status } });
        return;
      }
      const made = await this.loyalty.createReferral(client, {
        code: found.code,
        friendContactId: result.contactId,
        via: 'link',
        deviceHash: device ? keyedHash(this.config.authSecret, 'device', device) : null,
        ipHash: proof.ip && !PRIVATE.test(proof.ip) ? keyedHash(this.config.authSecret, 'ip', proof.ip) : null,
        now,
      });
      if ('refused' in made) {
        await this.audit.record(client, { action: 'refuse', actor: SYSTEM, record: { type: 'loyalty_referral' }, after: { reason: made.refused, contactId: result.contactId } });
        return;
      }
      const flags = (await client.query<{ flags: string[] }>(`SELECT flags FROM loyalty.referrals WHERE id = $1`, [made.id])).rows[0]!.flags;
      await this.audit.record(client, { action: 'create', actor: SYSTEM, record: { type: 'loyalty_referral', id: made.id }, after: { via: 'link', friendContactId: result.contactId, emailConsent: input.emailConsent === true, flags: flags.join(', ') } });
    });
    return { status: 'thanks' };
  }
}
