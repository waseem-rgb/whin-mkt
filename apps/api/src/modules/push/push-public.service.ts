// M07-07: the subscribe prompt of a brand's site (no sign-in: the public site key names the brand).
// The person is asked first, in the brand's words (WD-58): only after "Yes" does the browser ask its
// own permission and hand over a subscription. With it come the person's email and their language.
// M07 fix round 1 (MF-2, WD-61): double opt-in by email. An email typed on a public page proves
// nothing, so the subscribe call only stores the subscription WAITING (push.signups) and sends a
// single-use confirmation link (24 hours, only a keyed hash stored) to that address. Nothing about
// any contact changes and no consent is recorded until the link is confirmed; then, in one
// transaction:
//   - the contact: the company's contact with that email (the brand added to it, audited as a
//     contact update), else a new one of the brand (source "push_prompt");
//   - push consent "given" in the consent ledger (source push_double_opt_in, with the page, the
//     device, the words shown and the confirmation as proof);
//   - the subscription (endpoint and keys), linked to that consent record.
// Unsubscribing (the same prompt, or the browser saying the subscription is gone) withdraws push
// consent in the ledger, stops the subscription and drops a confirmation still waiting.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type pg from 'pg';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { AuditService, SYSTEM } from '../audit/audit.service.js';
import { CONTACT_LANGUAGES, type ContactLanguage, objectWithOnly } from '../contacts/contact-input.js';
import { ConsentService } from '../contacts/consent.service.js';
import { buildEmail, type EmailMessage, MAILER, type Mailer } from '../identity/mailer.js';
import { b64ToUuid, uuidToB64 } from '../privacy/preferences.service.js';
import { isP256Point } from './push-crypto.js';
import type { SettingsRow } from './push-settings.service.js';

/** How long a push confirmation link works. */
export const PUSH_CONFIRM_HOURS = 24;

const NO_COMPANY = '00000000-0000-0000-0000-000000000000';
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,63}$/;
const SITE_KEY = /^pk_[A-Za-z0-9_-]{16,40}$/;

/** The default words of the prompt (a brand may write its own in Settings › Channels › Push). */
export const DEFAULT_PROMPT: Record<ContactLanguage, { title: string; text: string }> = {
  en: { title: 'Get our offers as notifications?', text: '{brand} would like to send you offers and news as notifications on this device. You can turn them off at any time.' },
  ar: { title: 'هل تريد تلقي عروضنا كإشعارات؟', text: 'تود {brand} إرسال العروض والأخبار إليك كإشعارات على هذا الجهاز. يمكنك إيقافها في أي وقت.' },
  hi: { title: 'क्या आप हमारे ऑफ़र सूचनाओं के रूप में पाना चाहेंगे?', text: '{brand} इस डिवाइस पर आपको ऑफ़र और ख़बरें सूचनाओं के रूप में भेजना चाहता है। आप इन्हें कभी भी बंद कर सकते हैं।' },
};

type Found = { settings: SettingsRow; brandName: string; companyName: string };

@Injectable()
export class PushPublicService {
  private readonly logger = new Logger('PushPublicService');

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ConsentService) private readonly consent: ConsentService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(MAILER) private readonly mailer: Mailer,
  ) {}

  /** The brand and company of a site key (only a set-up with a VAPID key answers). */
  private async find(siteKey: string): Promise<Found> {
    if (!SITE_KEY.test(siteKey)) throw new ApiError(404, 'push_site_unknown');
    const settings = await this.database.inTenant(NO_COMPANY, async (client) => {
      await client.query(`SELECT set_config('app.push_site_key', $1, true)`, [siteKey]);
      return (await client.query<SettingsRow>('SELECT * FROM push.settings WHERE site_key = $1', [siteKey])).rows[0] ?? null;
    });
    if (!settings?.vapid_public_key) throw new ApiError(404, 'push_site_unknown');
    const names = await this.database.inTenant(settings.tenant_id, async (client) =>
      (await client.query<{ brand: string; company: string }>(`SELECT b.name AS brand, c.display_name AS company FROM tenant.brands b JOIN tenant.companies c ON c.id = b.tenant_id WHERE b.id = $1 AND b.status = 'active'`, [settings.brand_id])).rows[0],
    );
    if (!names) throw new ApiError(404, 'push_site_unknown');
    return { settings, brandName: names.brand, companyName: names.company };
  }

  private wordsOf(found: Found, language: ContactLanguage): { title: string; text: string } {
    const own = found.settings.prompt[language] ?? {};
    const fallback = DEFAULT_PROMPT[language];
    return { title: own.title ?? fallback.title, text: (own.text ?? fallback.text).replaceAll('{brand}', found.brandName) };
  }

  /** GET /v1/public/push/:siteKey?lang=: what the prompt shows and the application server key. */
  async prompt(siteKey: string, lang: unknown) {
    const found = await this.find(siteKey);
    const language: ContactLanguage = (CONTACT_LANGUAGES as readonly unknown[]).includes(lang) ? (lang as ContactLanguage) : 'en';
    return { brand: found.brandName, company: found.companyName, language, ...this.wordsOf(found, language), vapidPublicKey: found.settings.vapid_public_key, mode: found.settings.mode };
  }

  /**
   * POST /v1/public/push/:siteKey/subscribe { email, language, consent: true, subscription: { endpoint, keys: { p256dh, auth } }, page? }.
   */
  async subscribe(siteKey: string, body: unknown, proof: { ip: string | null; userAgent: string | null }, now = new Date()) {
    const input = objectWithOnly(body, ['email', 'language', 'consent', 'subscription', 'page']);
    const problems: FieldProblem[] = [];
    const email = typeof input.email === 'string' ? input.email.trim().toLowerCase() : '';
    if (!EMAIL.test(email) || email.length > 254) problems.push({ field: 'email', code: 'invalid_email' });
    if (input.consent !== true) problems.push({ field: 'consent', code: 'field_required' });
    const language: ContactLanguage = (CONTACT_LANGUAGES as readonly unknown[]).includes(input.language) ? (input.language as ContactLanguage) : 'en';
    const subscription = input.subscription && typeof input.subscription === 'object' ? (input.subscription as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } }) : null;
    const endpoint = typeof subscription?.endpoint === 'string' ? subscription.endpoint : '';
    if (!/^https:\/\/[^\s<>"]+$/.test(endpoint) || endpoint.length > 1000) problems.push({ field: 'subscription.endpoint', code: 'field_invalid' });
    const p256dh = subscription?.keys?.p256dh;
    const auth = subscription?.keys?.auth;
    if (!isP256Point(p256dh)) problems.push({ field: 'subscription.keys.p256dh', code: 'field_invalid' });
    if (typeof auth !== 'string' || !/^[A-Za-z0-9_-]{16,32}$/.test(auth)) problems.push({ field: 'subscription.keys.auth', code: 'field_invalid' });
    const page = typeof input.page === 'string' && /^https?:\/\/[^\s<>"]{1,300}$/.test(input.page) ? input.page : null;
    if (problems.length) throw ApiError.invalidFields(problems);
    const found = await this.find(siteKey);
    const words = this.wordsOf(found, language);
    const tenantId = found.settings.tenant_id;
    // MF-2: stored waiting; the same answer whoever the email belongs to (it says nothing about anyone).
    const confirmation = await this.database.inTenant(tenantId, async (client) => {
      await client.query(`UPDATE push.signups SET status = 'replaced', confirm_hash = NULL WHERE brand_id = $1 AND endpoint = $2 AND status = 'pending'`, [found.settings.brand_id, endpoint]);
      const secret = randomBytes(24).toString('base64url');
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO push.signups (brand_id, email, language, platform, endpoint, p256dh, auth, proof, ip, user_agent, confirm_expires_at)
         VALUES ($1, $2, $3, 'web', $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
        [
          found.settings.brand_id,
          email,
          language,
          endpoint,
          p256dh,
          auth,
          `Push subscribe prompt (${found.brandName})${page ? ` on ${page}` : ''}: "${words.title}" — ${words.text}`.slice(0, 1000),
          proof.ip?.slice(0, 100) ?? null,
          proof.userAgent?.slice(0, 500) ?? null,
          new Date(now.getTime() + PUSH_CONFIRM_HOURS * 3_600_000),
        ],
      );
      const signupId = rows[0]!.id;
      await client.query('UPDATE push.signups SET confirm_hash = $2 WHERE id = $1', [signupId, this.confirmHash(signupId, secret)]);
      await this.audit.record(client, { action: 'create', actor: SYSTEM, record: { type: 'push_signup', id: signupId, label: found.brandName }, after: { platform: 'web', status: 'pending', confirmation: 'email' } });
      const token = `${uuidToB64(tenantId)}.${uuidToB64(signupId)}.${secret}`;
      const url = `${this.config.webOrigin.replace(/\/+$/, '')}/push-subscribe/confirm/${token}?lang=${language}`;
      return buildEmail('push_confirm', email, language, { brand: found.brandName }, url);
    });
    await this.sendEmail(confirmation);
    return { subscribed: false, pending: true, brand: found.brandName };
  }

  private confirmHash(signupId: string, secret: string): string {
    return createHmac('sha256', this.config.authSecret).update(`push-confirm:${signupId}:${secret}`).digest('hex');
  }

  /** Sent after the transaction committed; a failure is logged, never shown (the person can subscribe again). */
  private async sendEmail(email: EmailMessage): Promise<void> {
    await this.mailer.send(email).catch((error: Error) => this.logger.warn(`Push confirmation email failed: ${error.message.split('\n')[0]}`));
  }

  /**
   * POST /v1/public/push-confirm/:token — the person opened the emailed link and pressed "Confirm".
   * Only now: the contact (linked or created, the brand added and audited), push consent with proof,
   * and the subscription.
   */
  async confirm(token: string, proof: { ip: string | null; userAgent: string | null }, now = new Date()) {
    const invalid = () => new ApiError(404, 'push_confirm_invalid');
    if (typeof token !== 'string' || token.length > 120) throw invalid();
    const [tenant, signup, secret, extra] = token.split('.');
    const tenantId = tenant ? b64ToUuid(tenant) : null;
    const signupId = signup ? b64ToUuid(signup) : null;
    if (extra !== undefined || !tenantId || !signupId || !secret || !/^[A-Za-z0-9_-]{32}$/.test(secret)) throw invalid();
    return this.database.inTenant(tenantId, async (client) => {
      const { rows } = await client.query<{ id: string; brand_id: string; email: string; language: ContactLanguage; platform: string; endpoint: string; p256dh: string | null; auth: string | null; proof: string; ip: string | null; user_agent: string | null; status: string; confirm_hash: string | null; confirm_expires_at: Date | null; brand: string | null }>(
        `SELECT s.*, (SELECT name FROM tenant.brands b WHERE b.id = s.brand_id AND b.status = 'active') AS brand FROM push.signups s WHERE s.id = $1 FOR UPDATE`,
        [signupId],
      );
      const row = rows[0];
      const given = Buffer.from(this.confirmHash(signupId, secret));
      if (!row || row.status !== 'pending' || !row.confirm_hash || !row.confirm_expires_at || row.confirm_expires_at.getTime() <= now.getTime() || !row.brand) throw invalid();
      if (!timingSafeEqual(Buffer.from(row.confirm_hash), given)) throw invalid();
      const contactId = await this.contactFor(client, row.brand_id, row.brand, row.email, row.language);
      const consentId = await this.consent.record(
        client,
        {
          contactId,
          purpose: 'push',
          status: 'given',
          source: 'push_double_opt_in',
          language: row.language,
          ip: proof.ip ?? row.ip,
          userAgent: (proof.userAgent ?? row.user_agent)?.slice(0, 500) ?? null,
          proof: `${row.proof} Confirmed by the link emailed to this address.`.slice(0, 1000),
          recordedBy: null,
        },
        'push',
      );
      const subscription = await client.query<{ id: string }>(
        `INSERT INTO push.subscriptions (brand_id, contact_id, platform, endpoint, p256dh, auth, status, language, consent_record_id)
         VALUES ($1, $2, $3, $4, $5, $6, 'active', $7, $8)
         ON CONFLICT (tenant_id, brand_id, endpoint) DO UPDATE SET contact_id = EXCLUDED.contact_id, p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth, status = 'active',
           language = EXCLUDED.language, consent_record_id = EXCLUDED.consent_record_id, subscribed_at = now(), unsubscribed_at = NULL
         RETURNING id`,
        [row.brand_id, contactId, row.platform, row.endpoint, row.p256dh, row.auth, row.language, consentId],
      );
      const subscriptionId = subscription.rows[0]!.id;
      await client.query(`UPDATE push.signups SET status = 'confirmed', confirmed_at = $2, confirm_hash = NULL, subscription_id = $3 WHERE id = $1`, [row.id, now, subscriptionId]);
      await this.audit.record(client, { action: 'create', actor: SYSTEM, record: { type: 'push_subscription', id: subscriptionId, label: row.brand }, after: { contactId, platform: row.platform, consent: 'given', confirmedBy: 'email' } });
      return { confirmed: true, brand: row.brand };
    });
  }

  /** POST /v1/public/push/:siteKey/unsubscribe { endpoint }: stops it and withdraws push consent. */
  async unsubscribe(siteKey: string, body: unknown, proof: { ip: string | null; userAgent: string | null }) {
    const { endpoint } = objectWithOnly(body, ['endpoint']);
    if (typeof endpoint !== 'string' || !/^https:\/\/[^\s<>"]+$/.test(endpoint) || endpoint.length > 1000) throw ApiError.invalidFields([{ field: 'endpoint', code: 'field_invalid' }]);
    const found = await this.find(siteKey);
    return this.database.inTenant(found.settings.tenant_id, async (client) => {
      const { rows } = await client.query<{ id: string; contact_id: string; language: ContactLanguage | null }>(
        `UPDATE push.subscriptions SET status = 'unsubscribed', unsubscribed_at = now() WHERE brand_id = $1 AND endpoint = $2 AND status = 'active' RETURNING id, contact_id, language`,
        [found.settings.brand_id, endpoint],
      );
      // A confirmation still waiting for this device is dropped too.
      await client.query(`UPDATE push.signups SET status = 'replaced', confirm_hash = NULL WHERE brand_id = $1 AND endpoint = $2 AND status = 'pending'`, [found.settings.brand_id, endpoint]);
      const row = rows[0];
      // Unknown or already stopped: the same answer (the address alone says nothing about anyone).
      if (!row) return { unsubscribed: true };
      await withdraw(this.consent, client, row.contact_id, row.language, proof, `Unsubscribed in the push prompt (${found.brandName})`);
      await this.audit.record(client, { action: 'withdraw', actor: SYSTEM, record: { type: 'push_subscription', id: row.id, label: found.brandName }, after: { contactId: row.contact_id, consent: 'withdrawn' } });
      return { unsubscribed: true };
    });
  }

  /**
   * After the email was confirmed: the company's contact with this email (the brand added to it,
   * audited), or a new one of the brand.
   */
  private async contactFor(client: pg.PoolClient, brandId: string, brandName: string, email: string, language: ContactLanguage): Promise<string> {
    const existing = await client.query<{ id: string; brand_ids: string[]; display_name: string }>(
      `SELECT id, brand_ids, display_name FROM contacts.contacts WHERE email = $1 AND status = 'active' AND erased_at IS NULL AND merged_into IS NULL ORDER BY seq LIMIT 1 FOR UPDATE`,
      [email],
    );
    const found = existing.rows[0];
    if (found) {
      if (!found.brand_ids.includes(brandId)) {
        await client.query('UPDATE contacts.contacts SET brand_ids = array_append(brand_ids, $2::uuid), updated_at = now() WHERE id = $1', [found.id, brandId]);
        await this.audit.record(client, {
          action: 'update',
          actor: SYSTEM,
          record: { type: 'contact', id: found.id, label: found.display_name },
          before: { brandIds: found.brand_ids.join(', ') },
          after: { brandIds: [...found.brand_ids, brandId].join(', '), reason: `push sign-up confirmed by email (${brandName})` },
        });
      }
      return found.id;
    }
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO contacts.contacts (display_name, email, language, brand_ids, source) VALUES ($1, $2, $3, ARRAY[$4::uuid], 'push_prompt') RETURNING id`,
      [email.split('@')[0]!.slice(0, 200) || email, email, language, brandId],
    );
    await this.audit.record(client, { action: 'create', actor: SYSTEM, record: { type: 'contact', id: rows[0]!.id, label: 'push_prompt' }, after: { source: 'push_prompt', brandIds: brandId, confirmedBy: 'email' } });
    return rows[0]!.id;
  }
}

/** Push consent withdrawn in the ledger (unless it is already not given). */
export async function withdraw(consent: ConsentService, client: pg.PoolClient, contactId: string, language: ContactLanguage | null, proof: { ip: string | null; userAgent: string | null }, text: string): Promise<void> {
  const current = await client.query<{ status: string }>(`SELECT status FROM contacts.consent_current WHERE contact_id = $1 AND purpose = 'push'`, [contactId]);
  if (current.rows[0]?.status !== 'given') return;
  await consent.record(client, { contactId, purpose: 'push', status: 'withdrawn', source: 'push_prompt', language, ip: proof.ip, userAgent: proof.userAgent?.slice(0, 500) ?? null, proof: text.slice(0, 1000), recordedBy: null }, 'push');
}
