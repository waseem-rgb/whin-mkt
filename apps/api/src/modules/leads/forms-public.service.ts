// M08-01: the public side of a form (no sign-in: the public key names the form). The hosted page
// /f/<key> and the embed code both show it; it always shows the latest published version.
//   GET  /v1/public/forms/:key?lang=      what the page shows (fields, consent boxes with the
//                                         country pack's words, the notice link) and a start token
//   POST /v1/public/forms/:key/submit     an answer: spam checks (form-spam.ts), the answer checked
//                                         against the version, then the lead intake
//   POST /v1/public/form-confirm/:token   the emailed double opt-in link was confirmed
import { formReceipt } from './form-receipt.js';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type pg from 'pg';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { AuditService, SYSTEM } from '../audit/audit.service.js';
import { CONTACT_LANGUAGES, type ContactLanguage, objectWithOnly } from '../contacts/contact-input.js';
import { NoticesService } from '../contacts/notices.service.js';
import { CountryPacksService } from '../country-packs/country-packs.service.js';
import { buildEmail, type EmailMessage, MAILER, type Mailer } from '../identity/mailer.js';
import { b64ToUuid, uuidToB64 } from '../privacy/preferences.service.js';
import { channelName, consentWording, noticeLinkText } from './form-consent.js';
import { type FormDefinition, checkAnswers, leadDetailsFrom, readTracking, textIn } from './form-rules.js';
import { CAPTCHA_VERIFIER, type CaptchaVerifier, checkProofOfWork, DUPLICATE_WINDOW_MS, fingerprint, HONEYPOT, POW_BITS, readStartToken, startToken } from './form-spam.js';
import { type IntakeConsent, type IntakeInput, LeadIntakeService } from './lead-intake.service.js';

/** How long a double opt-in link works. */
export const FORM_CONFIRM_DAYS = 7;
const NO_COMPANY = '00000000-0000-0000-0000-000000000000';
const FORM_KEY = /^fm_[A-Za-z0-9_-]{16,40}$/;

type FoundForm = {
  id: string;
  tenant_id: string;
  brand_id: string;
  brand_name: string;
  name: string;
  public_key: string;
  status: string;
  published_version: number;
  definition: FormDefinition;
  country: string;
  campaign_id: string | null;
};

export type PublicForm = {
  key: string;
  brand: string;
  language: ContactLanguage;
  languages: ContactLanguage[];
  direction: 'ltr' | 'rtl';
  closed: boolean;
  title: string;
  intro: string;
  submitLabel: string;
  fields: { key: string; type: string; label: string; help: string; required: boolean; options: { value: string; label: string }[]; minLength: number | null; maxLength: number | null; min: number | null; max: number | null; defaultCountry: string | null }[];
  consents: { purpose: string; text: string }[];
  notice: { text: string; url: string | null };
  token: string;
  challenge: { kind: 'none' | 'proof_of_work'; bits: number };
  captcha: 'none' | 'hcaptcha' | 'turnstile';
  minSeconds: number;
};

type Proof = { ip: string | null; userAgent: string | null };

/**
 * M08-02 / M08-03: what a landing page or pop-up says about an answer sent from it: the lead source
 * ("landing_page"), the lead's title, the proof line, and what to do once the lead is in (count the
 * conversion, put the visit on the contact's timeline). Registered by the pages module.
 */
export type ViaResult = {
  source?: string;
  title?: string;
  proof?: string;
  after?: (client: pg.PoolClient, outcome: { contactId: string | null; leadId: string | null }) => Promise<void>;
};
/** The form, and the browser that sent the answer (M27 fix round 1: page tests count a visitor's own arm). */
export type ViaFound = { tenantId: string; brandId: string; formId: string; visitor?: { ip: string | null; userAgent: string | null } };
export type ViaResolver = (client: pg.PoolClient, found: ViaFound, via: string, now: Date) => Promise<ViaResult | null>;

@Injectable()
export class FormsPublicService {
  private readonly logger = new Logger('FormsPublic');
  private readonly viaResolvers: ViaResolver[] = [];

  /** M08-02: the pages module tells answers from its pages and pop-ups apart; M18-02: prospects from their invitation links. */
  onVia(resolver: ViaResolver): void {
    this.viaResolvers.push(resolver);
  }

  /** The first resolver that knows this `via` answers it. */
  private async resolveVia(client: pg.PoolClient, found: ViaFound, via: string, now: Date): Promise<ViaResult | null> {
    for (const resolver of this.viaResolvers) {
      const result = await resolver(client, found, via, now);
      if (result) return result;
    }
    return null;
  }

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(CountryPacksService) private readonly packs: CountryPacksService,
    @Inject(NoticesService) private readonly notices: NoticesService,
    @Inject(LeadIntakeService) private readonly intake: LeadIntakeService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(MAILER) private readonly mailer: Mailer,
    @Inject(CAPTCHA_VERIFIER) private readonly captcha: CaptchaVerifier,
  ) {}

  /** The published form of a key (a draft or archived form is "not found"). */
  private async find(key: string): Promise<FoundForm> {
    if (typeof key !== 'string' || !FORM_KEY.test(key)) throw new ApiError(404, 'form_unknown');
    const form = await this.database.inTenant(NO_COMPANY, async (client) => {
      await client.query(`SELECT set_config('app.form_key', $1, true)`, [key]);
      return (await client.query<{ id: string; tenant_id: string }>(`SELECT id, tenant_id FROM forms.forms WHERE public_key = $1 AND status IN ('live', 'paused')`, [key])).rows[0] ?? null;
    });
    if (!form) throw new ApiError(404, 'form_unknown');
    const found = await this.database.inTenant(form.tenant_id, async (client) => {
      const { rows } = await client.query<FoundForm>(
        `SELECT f.id, f.tenant_id, f.brand_id, b.name AS brand_name, f.name, f.public_key, f.status, f.published_version, v.definition, c.country, f.campaign_id
           FROM forms.forms f JOIN tenant.brands b ON b.id = f.brand_id AND b.status = 'active' JOIN tenant.companies c ON c.id = f.tenant_id
           JOIN forms.versions v ON v.form_id = f.id AND v.version = f.published_version
          WHERE f.id = $1`,
        [form.id],
      );
      return rows[0] ?? null;
    });
    if (!found) throw new ApiError(404, 'form_unknown');
    return found;
  }

  private languageOf(definition: FormDefinition, lang: unknown): ContactLanguage {
    return (definition.languages as unknown[]).includes(lang) ? (lang as ContactLanguage) : definition.defaultLanguage;
  }

  /** GET /v1/public/forms/:key?lang= */
  async form(key: string, lang: unknown, now = new Date()): Promise<PublicForm> {
    const found = await this.find(key);
    const definition = found.definition;
    const language = this.languageOf(definition, lang);
    const fallback = definition.defaultLanguage;
    const pack = this.packs.get(found.country);
    const notice = await this.notices.currentNotice(found.tenant_id, language);
    return {
      key,
      brand: found.brand_name,
      language,
      languages: definition.languages,
      direction: language === 'ar' ? 'rtl' : 'ltr',
      closed: found.status !== 'live',
      title: textIn(definition.title, language, fallback),
      intro: textIn(definition.intro, language, fallback),
      submitLabel: textIn(definition.submitLabel, language, fallback),
      fields: definition.fields
        .filter((field) => field.type !== 'hidden')
        .map((field) => ({
          key: field.key,
          type: field.type,
          label: textIn(field.label, language, fallback),
          help: textIn(field.help, language, fallback),
          required: field.required,
          options: (field.options ?? []).map((option) => ({ value: option.value, label: textIn(option.label, language, fallback) || option.value })),
          minLength: field.minLength ?? null,
          maxLength: field.maxLength ?? null,
          min: field.min ?? null,
          max: field.max ?? null,
          defaultCountry: field.type === 'phone' ? (field.defaultCountry ?? found.country) : null,
        })),
      consents: definition.consents.map((purpose) => ({ purpose, text: consentWording(pack, purpose, language, found.brand_name) })),
      notice: { text: noticeLinkText(pack, language), url: notice?.url ?? null },
      token: startToken(this.config.authSecret, key, now),
      challenge: { kind: definition.spam.challenge, bits: definition.spam.challenge === 'proof_of_work' ? POW_BITS : 0 },
      captcha: definition.spam.captcha,
      minSeconds: definition.spam.minSeconds,
    };
  }

  /** POST /v1/public/forms/:key/submit { token, nonce?, captcha?, website?, language, answers, consents, tracking } */
  async submit(key: string, body: unknown, proof: Proof, now = new Date()) {
    const input = objectWithOnly(body, ['token', 'nonce', 'captcha', HONEYPOT, 'language', 'answers', 'consents', 'tracking']);
    const found = await this.find(key);
    if (found.status !== 'live') throw new ApiError(409, 'form_closed');
    const definition = found.definition;
    const language = this.languageOf(definition, input.language);
    const thankYou = definition.thankYou.kind === 'redirect' ? { kind: 'redirect' as const, url: definition.thankYou.url } : { kind: 'message' as const, message: textIn(definition.thankYou.message, language, definition.defaultLanguage) };
    const quietly = async (reason: 'honeypot') => {
      await this.store(found, { status: 'spam', spam_reason: reason, language, proof });
      return { received: true, thankYou, confirmByEmail: false };
    };
    // 1. The honeypot: answered as if all went well (a bot learns nothing).
    if (typeof input[HONEYPOT] === 'string' && input[HONEYPOT].trim() !== '') return quietly('honeypot');
    // 2. The start token: ours, for this form, not older than a day, and not too fast.
    const started = readStartToken(this.config.authSecret, key, input.token, now);
    if (!started) {
      await this.store(found, { status: 'spam', spam_reason: 'token', language, proof });
      throw new ApiError(409, 'form_token_expired');
    }
    if (now.getTime() - started.getTime() < definition.spam.minSeconds * 1000) {
      await this.store(found, { status: 'spam', spam_reason: 'too_fast', language, proof });
      throw new ApiError(429, 'form_too_fast');
    }
    // 3. Proof of work and the captcha check, when the form asks for them.
    if (definition.spam.challenge === 'proof_of_work' && !checkProofOfWork(input.token as string, input.nonce)) {
      await this.store(found, { status: 'spam', spam_reason: 'challenge', language, proof });
      throw new ApiError(400, 'form_challenge_failed');
    }
    if (definition.spam.captcha !== 'none' && !(await this.captcha.verify(definition.spam.captcha, input.captcha, proof.ip))) {
      await this.store(found, { status: 'spam', spam_reason: 'captcha', language, proof });
      throw new ApiError(400, 'form_captcha_failed');
    }
    // 4. The answers against the published version.
    const checked = checkAnswers(definition, input.answers, found.country);
    const ticked = Array.isArray(input.consents) ? [...new Set(input.consents)] : [];
    if (input.consents !== undefined && (!Array.isArray(input.consents) || ticked.some((purpose) => !(definition.consents as unknown[]).includes(purpose)))) checked.problems.push({ field: 'consents', code: 'invalid_choice' });
    if (checked.problems.length) throw ApiError.invalidFields(checked.problems);
    const tracking = readTracking(input.tracking);
    const pack = this.packs.get(found.country);
    const notice = await this.notices.currentNotice(found.tenant_id, language);
    const consents: IntakeConsent[] = (ticked as string[]).map((purpose) => ({ purpose: purpose as IntakeConsent['purpose'], wording: consentWording(pack, purpose, language, found.brand_name), noticeVersionId: notice?.id ?? null }));
    // WD-89: only the email address can be confirmed (by the emailed link). WhatsApp, SMS and call
    // consent ticked next to a typed phone is kept on the answer but not recorded in the ledger.
    const emailConsents = consents.filter((consent) => consent.purpose === 'email');
    const email = checked.person.email;
    const doubleOptIn = definition.doubleOptIn && emailConsents.length > 0 && !!email;
    const print = fingerprint(this.config.authSecret, found.id, { ...checked.answers, consents: ticked.sort() });

    const outcome = await this.database.inTenant(found.tenant_id, async (client) => {
      // 5. The same answers again within 10 minutes count once.
      const repeat = await client.query(`SELECT 1 FROM forms.submissions WHERE form_id = $1 AND fingerprint = $2 AND status = 'received' AND received_at > $3`, [found.id, print, new Date(now.getTime() - DUPLICATE_WINDOW_MS)]);
      if (repeat.rowCount) {
        await this.insert(client, found, { status: 'duplicate', language, proof, now });
        return { email: null as EmailMessage | null, duplicate: true, linked: null as string | null };
      }
      const submissionId = await this.insert(client, found, {
        status: 'received',
        language,
        proof,
        now,
        answers: checked.answers,
        utm: tracking.utm,
        page: tracking.page,
        referrer: tracking.referrer,
        consents,
        consentStatus: emailConsents.length ? (doubleOptIn ? 'pending' : 'recorded') : 'none',
        fingerprint: print,
      });
      const via = tracking.via ? await this.resolveVia(client, { tenantId: found.tenant_id, brandId: found.brand_id, formId: found.id, visitor: { ip: proof.ip, userAgent: proof.userAgent } }, tracking.via, now) : null;
      const where = via?.proof ? ` on ${via.proof}` : tracking.page ? ` on ${tracking.page}` : '';
      const intakeInput: IntakeInput = {
        brandId: found.brand_id,
        source: via?.source ?? 'form',
        title: via?.title ? `${via.title} · ${found.name}`.slice(0, 200) : found.name,
        formId: found.id,
        submissionId,
        person: { ...checked.person, language },
        utm: tracking.utm,
        clickIds: tracking.clickIds,
        // The answers the person typed (budget, message…) and the form's own campaign show on the lead.
        details: leadDetailsFrom(found.definition, checked.answers, language),
        ...(found.campaign_id ? { campaignId: found.campaign_id } : {}),
        consents: doubleOptIn ? [] : emailConsents,
        consentPending: doubleOptIn,
        proof: `Form "${found.name}" (${found.id}) version ${found.published_version}${where}`.slice(0, 500),
        ledgerSource: 'form',
        identity: 'unverified',
        ip: proof.ip,
        userAgent: proof.userAgent,
        event: { type: 'form_submitted', summary: { form: found.name.slice(0, 120), /* M09-02: journeys match the form */ formId: found.id, version: found.published_version, ...(tracking.utm.utm_campaign ? { utmCampaign: tracking.utm.utm_campaign } : {}) } },
        occurredAt: now,
      };
      const result = await this.intake.intake(client, found.tenant_id, intakeInput);
      // WD-89: the email or phone belongs to a contact we already have: nothing of theirs is touched
      // (no brand, no lead, no reply). The answer waits here for the emailed link, or stays not linked.
      const held = result.status === 'held_unverified';
      if (result.status === 'held_erased') {
        await client.query(`UPDATE forms.submissions SET status = 'held_erased', consent_status = 'none' WHERE id = $1`, [submissionId]);
      } else if (held) {
        await client.query(`UPDATE forms.submissions SET link_status = $2, held_intake = $3, consent_status = $4 WHERE id = $1`, [
          submissionId,
          email ? 'awaiting_confirmation' : 'not_linked',
          JSON.stringify({ ...intakeInput, occurredAt: undefined }),
          email && emailConsents.length ? 'pending' : 'none',
        ]);
      } else {
        await client.query(`UPDATE forms.submissions SET contact_id = $2, lead_id = $3, campaign_id = $4 WHERE id = $1`, [submissionId, result.contactId, result.leadId, result.campaignId]);
      }
      if (via?.after) await via.after(client, { contactId: result.contactId, leadId: result.leadId });
      // M11-01: an answer linked to a contact gets a receipt the brand's site script may hand in.
      const linked = !held && result.status !== 'held_erased' && result.contactId ? submissionId : null;
      const confirmBy = held ? (email ? 'email' : 'none') : doubleOptIn ? 'email' : 'none';
      await this.audit.record(client, {
        action: 'create',
        actor: SYSTEM,
        record: { type: 'form_submission', id: submissionId, label: found.name },
        after: {
          formId: found.id,
          version: found.published_version,
          outcome: result.status,
          contactCreated: 'contactCreated' in result && result.contactCreated,
          leadId: result.leadId,
          consents: ticked.join(', '),
          consentsNotRecorded: consents.filter((consent) => consent.purpose !== 'email').map((consent) => consent.purpose).join(', '),
          consentConfirmation: confirmBy,
          ...tracking.utm,
        },
      });
      if (confirmBy !== 'email' || result.status === 'held_erased') return { email: null, duplicate: false, linked };
      const secret = randomBytes(24).toString('base64url');
      await client.query(`UPDATE forms.submissions SET confirm_email = $2, confirm_hash = $3, confirm_expires_at = $4 WHERE id = $1`, [
        submissionId,
        email,
        this.confirmHash(submissionId, secret),
        new Date(now.getTime() + FORM_CONFIRM_DAYS * 86_400_000),
      ]);
      const token = `${uuidToB64(found.tenant_id)}.${uuidToB64(submissionId)}.${secret}`;
      const url = `${this.config.webOrigin}/f/confirm/${token}?lang=${language}`;
      // Consent ticked: "may send you offers by email"; otherwise only "confirm your enquiry".
      if (emailConsents.length) return { email: buildEmail('form_confirm', email!, language, { brand: found.brand_name, form: found.name, channels: channelName(pack, 'email', language) }, url), duplicate: false, linked };
      return { email: buildEmail('form_confirm_enquiry', email!, language, { brand: found.brand_name, form: found.name }, url), duplicate: false, linked };
    });
    if (outcome.email) await this.mailer.send(outcome.email).catch((error: Error) => this.logger.warn(`Form confirmation email failed: ${error.message.split('\n')[0]}`));
    return { received: true, thankYou, confirmByEmail: !!outcome.email, ...(outcome.linked ? { receipt: formReceipt(this.config.authSecret, found.tenant_id, outcome.linked, now) } : {}) };
  }

  private confirmHash(submissionId: string, secret: string): string {
    return createHmac('sha256', this.config.authSecret).update(`form-confirm:${submissionId}:${secret}`).digest('hex');
  }

  /** A spam or duplicate count (no answers kept), in its own transaction. */
  private async store(found: FoundForm, values: { status: 'spam'; spam_reason: string; language: ContactLanguage; proof: Proof }): Promise<void> {
    await this.database.inTenant(found.tenant_id, (client) =>
      client.query(`INSERT INTO forms.submissions (form_id, version, brand_id, status, spam_reason, language, ip) VALUES ($1, $2, $3, $4, $5, $6, $7)`, [
        found.id,
        found.published_version,
        found.brand_id,
        values.status,
        values.spam_reason,
        values.language,
        values.proof.ip?.slice(0, 100) ?? null,
      ]),
    );
  }

  private async insert(
    client: pg.PoolClient,
    found: FoundForm,
    values: { status: 'received' | 'duplicate'; language: ContactLanguage; proof: Proof; now: Date; answers?: Record<string, unknown>; utm?: Record<string, string>; page?: string | null; referrer?: string | null; consents?: IntakeConsent[]; consentStatus?: string; fingerprint?: string },
  ): Promise<string> {
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO forms.submissions (form_id, version, brand_id, status, language, answers, utm, page, referrer, consents, consent_status, fingerprint, ip, user_agent, received_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15) RETURNING id`,
      [
        found.id,
        found.published_version,
        found.brand_id,
        values.status,
        values.language,
        JSON.stringify(values.answers ?? {}),
        JSON.stringify(values.utm ?? {}),
        values.page ?? null,
        values.referrer ?? null,
        JSON.stringify(values.consents ?? []),
        values.consentStatus ?? 'none',
        values.fingerprint ?? null,
        values.proof.ip?.slice(0, 100) ?? null,
        values.proof.userAgent?.slice(0, 500) ?? null,
        values.now,
      ],
    );
    return rows[0]!.id;
  }

  /**
   * POST /v1/public/form-confirm/:token: the person pressed "Confirm" on the emailed link's page.
   * WD-89: the contact is the one with the confirmed email (or a new one); only email consent is
   * recorded. An answer that was waiting (`awaiting_confirmation`) goes through the lead intake now.
   */
  async confirm(token: string, proof: Proof, now = new Date()) {
    const invalid = () => new ApiError(404, 'form_confirm_invalid');
    if (typeof token !== 'string' || token.length > 120) throw invalid();
    const [tenant, submission, secret, extra] = token.split('.');
    const tenantId = tenant ? b64ToUuid(tenant) : null;
    const submissionId = submission ? b64ToUuid(submission) : null;
    if (extra !== undefined || !tenantId || !submissionId || !secret || !/^[A-Za-z0-9_-]{32}$/.test(secret)) throw invalid();
    return this.database.inTenant(tenantId, async (client) => {
      const { rows } = await client.query<{
        id: string;
        form_name: string;
        brand_name: string;
        version: number;
        language: ContactLanguage;
        consents: IntakeConsent[];
        consent_status: string;
        link_status: string;
        held_intake: Omit<IntakeInput, 'occurredAt'> | null;
        confirm_email: string | null;
        confirm_hash: string | null;
        confirm_expires_at: Date | null;
        contact_id: string | null;
        lead_id: string | null;
        page: string | null;
        form_id: string;
      }>(
        `SELECT s.id, f.name AS form_name, b.name AS brand_name, s.version, s.language, s.consents, s.consent_status, s.link_status, s.held_intake, s.confirm_email, s.confirm_hash, s.confirm_expires_at,
                s.contact_id, s.lead_id, s.page, s.form_id
           FROM forms.submissions s JOIN forms.forms f ON f.id = s.form_id JOIN tenant.brands b ON b.id = s.brand_id WHERE s.id = $1 FOR UPDATE OF s`,
        [submissionId],
      );
      const row = rows[0];
      const waiting = row?.link_status === 'awaiting_confirmation' || row?.consent_status === 'pending';
      if (!row || !waiting || !row.confirm_email || !row.confirm_hash || !row.confirm_expires_at || row.confirm_expires_at.getTime() <= now.getTime()) throw invalid();
      if (!timingSafeEqual(Buffer.from(row.confirm_hash), Buffer.from(this.confirmHash(submissionId, secret)))) throw invalid();
      const language = (CONTACT_LANGUAGES as readonly string[]).includes(row.language) ? row.language : 'en';
      const emailConsents = row.consents.filter((consent) => consent.purpose === 'email');
      const baseProof = `Form "${row.form_name}" (${row.form_id}) version ${row.version}${row.page ? ` on ${row.page}` : ''}`.slice(0, 500);

      if (row.link_status === 'awaiting_confirmation') {
        if (!row.held_intake) throw invalid();
        const held = row.held_intake;
        const result = await this.intake.intake(client, tenantId, {
          ...held,
          person: { ...held.person, email: row.confirm_email },
          consents: emailConsents,
          consentPending: false,
          identity: 'confirmed_email',
          ledgerSource: 'form_double_opt_in',
          proof: `${held.proof} Confirmed by the link emailed to this address.`.slice(0, 600),
          ip: proof.ip ?? held.ip,
          userAgent: proof.userAgent ?? held.userAgent,
          occurredAt: now,
        });
        if (result.status === 'held_erased') {
          await client.query(`UPDATE forms.submissions SET status = 'held_erased', link_status = 'not_linked', consent_status = 'none', held_intake = NULL, confirm_hash = NULL WHERE id = $1`, [row.id]);
        } else if (result.status === 'held_unverified' || result.status === 'not_visible') {
          throw invalid();
        } else {
          await client.query(
            `UPDATE forms.submissions SET contact_id = $2, lead_id = $3, campaign_id = $4, link_status = 'linked', held_intake = NULL, confirm_hash = NULL, confirmed_at = $5,
               consent_status = CASE WHEN consent_status = 'pending' THEN 'confirmed' ELSE consent_status END WHERE id = $1`,
            [row.id, result.contactId, result.leadId, result.campaignId, now],
          );
        }
        await this.audit.record(client, {
          action: 'update',
          actor: SYSTEM,
          record: { type: 'form_submission', id: row.id, label: row.form_name },
          after: { linkStatus: 'linked', confirmedBy: 'email', outcome: result.status, leadId: result.leadId, consents: emailConsents.map((c) => c.purpose).join(', ') },
        });
        return { confirmed: true, brand: row.brand_name, language: row.language };
      }

      // The answer made a new contact when it came in; the consent is recorded for whoever holds the
      // confirmed address now.
      const owner = await client.query<{ id: string }>(`SELECT id FROM contacts.contacts WHERE email = $1 AND status = 'active' AND erased_at IS NULL AND merged_into IS NULL`, [row.confirm_email]);
      const contactId = owner.rows[0]?.id;
      if (!contactId) throw invalid();
      await this.intake.confirmConsents(client, tenantId, {
        contactId,
        leadId: contactId === row.contact_id ? row.lead_id : null,
        consents: emailConsents,
        language,
        proof: baseProof,
        label: row.form_name,
        ip: proof.ip,
        userAgent: proof.userAgent,
        now,
      });
      await client.query(`UPDATE forms.submissions SET consent_status = 'confirmed', confirmed_at = $2, confirm_hash = NULL WHERE id = $1`, [row.id, now]);
      await this.audit.record(client, { action: 'update', actor: SYSTEM, record: { type: 'form_submission', id: row.id, label: row.form_name }, after: { consentStatus: 'confirmed', consents: emailConsents.map((c) => c.purpose).join(', ') } });
      return { confirmed: true, brand: row.brand_name, language: row.language };
    });
  }
}
