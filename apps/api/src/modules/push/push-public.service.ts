// M07-07: the subscribe prompt of a brand's site (no sign-in: the public site key names the brand).
// The person is asked first, in the brand's words (WD-58): only after "Yes" does the browser ask its
// own permission and hand over a subscription. With it come the person's email (to know who they
// are) and their language; then, in one transaction:
//   - the contact (an existing one of the company with that email, else a new one of the brand,
//     source "push_prompt"),
//   - push consent "given" in the consent ledger (source push_prompt, with the page, device and the
//     words shown as proof),
//   - the subscription (endpoint and keys), linked to that consent record.
// Unsubscribing (the same prompt, or the browser saying the subscription is gone) withdraws push
// consent in the ledger and stops the subscription.
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { AuditService, SYSTEM } from '../audit/audit.service.js';
import { CONTACT_LANGUAGES, type ContactLanguage, objectWithOnly } from '../contacts/contact-input.js';
import { ConsentService } from '../contacts/consent.service.js';
import { isP256Point } from './push-crypto.js';
import type { SettingsRow } from './push-settings.service.js';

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
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ConsentService) private readonly consent: ConsentService,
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
  async subscribe(siteKey: string, body: unknown, proof: { ip: string | null; userAgent: string | null }) {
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
    return this.database.inTenant(found.settings.tenant_id, async (client) => {
      const contactId = await this.contactFor(client, found.settings.brand_id, email, language);
      const consentId = await this.consent.record(
        client,
        {
          contactId,
          purpose: 'push',
          status: 'given',
          source: 'push_prompt',
          language,
          ip: proof.ip,
          userAgent: proof.userAgent?.slice(0, 500) ?? null,
          proof: `Push subscribe prompt (${found.brandName})${page ? ` on ${page}` : ''}: "${words.title}" — ${words.text}`.slice(0, 1000),
          recordedBy: null,
        },
        'push',
      );
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO push.subscriptions (brand_id, contact_id, platform, endpoint, p256dh, auth, status, language, consent_record_id)
         VALUES ($1, $2, 'web', $3, $4, $5, 'active', $6, $7)
         ON CONFLICT (tenant_id, brand_id, endpoint) DO UPDATE SET contact_id = EXCLUDED.contact_id, p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth, status = 'active',
           language = EXCLUDED.language, consent_record_id = EXCLUDED.consent_record_id, subscribed_at = now(), unsubscribed_at = NULL
         RETURNING id`,
        [found.settings.brand_id, contactId, endpoint, p256dh, auth, language, consentId],
      );
      await this.audit.record(client, { action: 'create', actor: SYSTEM, record: { type: 'push_subscription', id: rows[0]!.id, label: found.brandName }, after: { contactId, platform: 'web', consent: 'given' } });
      return { subscribed: true, brand: found.brandName };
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
      const row = rows[0];
      // Unknown or already stopped: the same answer (the address alone says nothing about anyone).
      if (!row) return { unsubscribed: true };
      await withdraw(this.consent, client, row.contact_id, row.language, proof, `Unsubscribed in the push prompt (${found.brandName})`);
      await this.audit.record(client, { action: 'withdraw', actor: SYSTEM, record: { type: 'push_subscription', id: row.id, label: found.brandName }, after: { contactId: row.contact_id, consent: 'withdrawn' } });
      return { unsubscribed: true };
    });
  }

  /** The company's contact with this email (added to the brand), or a new one of the brand. */
  private async contactFor(client: pg.PoolClient, brandId: string, email: string, language: ContactLanguage): Promise<string> {
    const existing = await client.query<{ id: string; brand_ids: string[] }>(`SELECT id, brand_ids FROM contacts.contacts WHERE email = $1 AND status = 'active' AND erased_at IS NULL AND merged_into IS NULL LIMIT 1 FOR UPDATE`, [email]);
    const found = existing.rows[0];
    if (found) {
      if (!found.brand_ids.includes(brandId)) await client.query('UPDATE contacts.contacts SET brand_ids = array_append(brand_ids, $2::uuid), updated_at = now() WHERE id = $1', [found.id, brandId]);
      return found.id;
    }
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO contacts.contacts (display_name, email, language, brand_ids, source) VALUES ($1, $2, $3, ARRAY[$4::uuid], 'push_prompt') RETURNING id`,
      [email.split('@')[0]!.slice(0, 200) || email, email, language, brandId],
    );
    await this.audit.record(client, { action: 'create', actor: SYSTEM, record: { type: 'contact', id: rows[0]!.id, label: 'push_prompt' }, after: { source: 'push_prompt' } });
    return rows[0]!.id;
  }
}

/** Push consent withdrawn in the ledger (unless it is already not given). */
export async function withdraw(consent: ConsentService, client: pg.PoolClient, contactId: string, language: ContactLanguage | null, proof: { ip: string | null; userAgent: string | null }, text: string): Promise<void> {
  const current = await client.query<{ status: string }>(`SELECT status FROM contacts.consent_current WHERE contact_id = $1 AND purpose = 'push'`, [contactId]);
  if (current.rows[0]?.status !== 'given') return;
  await consent.record(client, { contactId, purpose: 'push', status: 'withdrawn', source: 'push_prompt', language, ip: proof.ip, userAgent: proof.userAgent?.slice(0, 500) ?? null, proof: text.slice(0, 1000), recordedBy: null }, 'push');
}
