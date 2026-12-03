// M07-09: sample WhatsApp and SMS set-ups (`pnpm db:seed`). Fixed ids: seeding again adds nothing
// and changes nothing a person changed. Mock providers only (nothing leaves this computer); fake
// numbers and DLT ids.
// - Lotus Home: WhatsApp on the mock (display number +91 22 5555 0100), Meta-like marketing rate;
//   SMS (India) on the mock with DLT entity and header ids, sender LOTUSH, DLT rates.
// - Desert Bloom: SMS (UAE) on the mock with the AD- sender name AD-DESERT.
// Each set-up is "connected" (tested 2 days ago).
// M07-01, M07-02 (seedWhatsAppSamples): WhatsApp numbers and templates at Meta (mock).
// - Lotus Home: two numbers — +91 22 5555 0100 (default, quality GREEN) and +91 22 5555 0101
//   (quality YELLOW); templates at Meta: the Diwali greeting approved (marketing, "Stop offers"
//   button), an order-shipped update pending (utility), a payment reminder rejected with Meta's reason.
// - Desert Bloom: WhatsApp on the mock, one number +971 4 555 0100 (GREEN) and an Arabic Eid
//   greeting approved at Meta.
import type pg from 'pg';
import { SecretBox } from '../src/modules/integrations/secret-box.ts';

const id = (n: number) => `e7a10000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const SEED_MESSAGING = {
  lotusWhatsApp: id(1),
  lotusSms: id(2),
  desertSms: id(3),
  desertWhatsApp: id(4),
  lotusNumber: id(11),
  lotusNumber2: id(12),
  desertNumber: id(13),
  lotusDiwaliAtMeta: id(21),
  lotusShippedAtMeta: id(22),
  lotusReminderAtMeta: id(23),
  desertEidAtMeta: id(24),
};
const templateId = (c: '1' | '2', n: number) => `7e3a0000-0000-4000-8000-${c}${String(n).padStart(11, '0')}`;
export const SEED_WHATSAPP_TEMPLATES = { lotusDiwali: templateId('1', 1), lotusShipped: templateId('1', 6), lotusReminder: templateId('1', 7), desertEid: templateId('2', 3) };
export const SEED_WABA = { lotus: '102290129340398', desert: '102290129340777' };
export const SEED_DLT = { entityId: '1101000000000012345', headerId: '1105000000000067890', templateId: '1107000000000011111' };

const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000);

export async function seedMessagingSamples(client: pg.Client, country: 'IN' | 'AE', owner: { id: string }): Promise<void> {
  const first = country === 'IN' ? SEED_MESSAGING.lotusWhatsApp : SEED_MESSAGING.desertSms;
  if ((await client.query('SELECT 1 FROM messaging.provider_configs WHERE id = $1', [first])).rowCount) return;
  const tenantId = (await client.query<{ id: string }>(`SELECT current_setting('app.tenant_id') AS id`)).rows[0]!.id;
  const key = process.env.INTEGRATIONS_KEY;
  const box = key && key.length >= 32 ? new SecretBox(key) : null;
  const brand = async (name: string) => (await client.query<{ id: string }>('SELECT id FROM tenant.brands WHERE name = $1 AND tenant_id = $2', [name, tenantId])).rows[0]!.id;

  const add = async (configId: string, brandId: string, channel: 'whatsapp' | 'sms', sender: object, rates: [string, string, string, string][]) => {
    await client.query(
      `INSERT INTO messaging.channel_settings (brand_id, channel, sender, created_by, updated_by) VALUES ($1, $2, $3, $4, $4) ON CONFLICT DO NOTHING`,
      [brandId, channel, JSON.stringify(sender), owner.id],
    );
    const secret = box ? box.seal(`whsec_seed_${configId.slice(-6)}_local_only`, `${tenantId}/messaging/${configId}/webhook`) : null;
    await client.query(
      `INSERT INTO messaging.provider_configs (id, brand_id, channel, role, provider, mode, webhook_secret_encrypted, status, last_tested_at, created_by, updated_by)
       VALUES ($1, $2, $3, 'primary', 'mock', 'mock', $4, 'connected', $5, $6, $6)`,
      [configId, brandId, channel, secret, daysAgo(2), owner.id],
    );
    for (const [rateCountry, category, price, currency] of rates) {
      await client.query('INSERT INTO messaging.provider_rates (config_id, country, category, price, currency) VALUES ($1, $2, $3, $4::numeric, $5)', [configId, rateCountry, category, price, currency]);
    }
  };

  if (country === 'IN') {
    const home = await brand('Lotus Home');
    await add(SEED_MESSAGING.lotusWhatsApp, home, 'whatsapp', { displayNumber: '+912255550100' }, [
      ['IN', 'marketing', '0.8631', 'INR'],
      ['IN', 'utility', '0.1150', 'INR'],
      ['IN', 'authentication', '0.1150', 'INR'],
    ]);
    await add(SEED_MESSAGING.lotusSms, home, 'sms', { senderId: 'LOTUSH', dltEntityId: SEED_DLT.entityId, dltHeaderId: SEED_DLT.headerId }, [
      ['IN', 'promotional', '0.1800', 'INR'],
      ['IN', 'service-explicit', '0.1600', 'INR'],
      ['IN', 'service-implicit', '0.1400', 'INR'],
      ['IN', 'transactional', '0.1400', 'INR'],
    ]);
  } else {
    const desert = await brand('Desert Bloom');
    await add(SEED_MESSAGING.desertSms, desert, 'sms', { senderId: 'AD-DESERT' }, [
      ['AE', 'promotional', '0.1450', 'AED'],
      ['AE', 'transactional', '0.1100', 'AED'],
    ]);
  }
}

const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000);

/** M07-01, M07-02: WhatsApp numbers and templates at Meta (mock). Runs after the templates (seed-templates.ts). */
export async function seedWhatsAppSamples(client: pg.Client, country: 'IN' | 'AE', owner: { id: string; name: string }, approver: { id: string; name: string } | null): Promise<void> {
  const first = country === 'IN' ? SEED_MESSAGING.lotusNumber : SEED_MESSAGING.desertNumber;
  if ((await client.query('SELECT 1 FROM messaging.whatsapp_numbers WHERE id = $1', [first])).rowCount) return;
  const tenantId = (await client.query<{ id: string }>(`SELECT current_setting('app.tenant_id') AS id`)).rows[0]!.id;
  const key = process.env.INTEGRATIONS_KEY;
  const box = key && key.length >= 32 ? new SecretBox(key) : null;
  const brandId = async (name: string) => (await client.query<{ id: string }>('SELECT id FROM tenant.brands WHERE name = $1 AND tenant_id = $2', [name, tenantId])).rows[0]!.id;

  if (country === 'AE') {
    const desert = await brandId('Desert Bloom');
    const secret = box ? box.seal('whsec_seed_000004_local_only', `${tenantId}/messaging/${SEED_MESSAGING.desertWhatsApp}/webhook`) : null;
    await client.query(`INSERT INTO messaging.channel_settings (brand_id, channel, sender, created_by, updated_by) VALUES ($1, 'whatsapp', $2, $3, $3) ON CONFLICT DO NOTHING`, [desert, JSON.stringify({ displayNumber: '+97145550100' }), owner.id]);
    await client.query(
      `INSERT INTO messaging.provider_configs (id, brand_id, channel, role, provider, mode, webhook_secret_encrypted, status, last_tested_at, created_by, updated_by)
       VALUES ($1, $2, 'whatsapp', 'primary', 'mock', 'mock', $3, 'connected', $4, $5, $5) ON CONFLICT DO NOTHING`,
      [SEED_MESSAGING.desertWhatsApp, desert, secret, daysAgo(2), owner.id],
    );
    for (const [category, price] of [['marketing', '0.1600'], ['utility', '0.0600'], ['authentication', '0.0600']]) {
      await client.query('INSERT INTO messaging.provider_rates (config_id, country, category, price, currency) VALUES ($1, $2, $3, $4::numeric, $5) ON CONFLICT DO NOTHING', [SEED_MESSAGING.desertWhatsApp, 'AE', category, price, 'AED']);
    }
  }

  const addNumber = async (n: { id: string; brand: string; config: string; waba: string; pnid: string; phone: string; name: string; business: string; quality: string; limit: string; isDefault: boolean; webhookHours: number }) => {
    const token = `mock_seed_token_${n.id.slice(-4)}`;
    await client.query(
      `INSERT INTO messaging.whatsapp_numbers (id, brand_id, config_id, mode, business_name, waba_id, phone_number_id, display_phone, display_name, display_name_status, quality_rating, messaging_limit,
                                              is_default, token_encrypted, token_last4, token_valid, last_checked_at, last_webhook_at, sample, created_by, updated_by, created_at)
       VALUES ($1, $2, $3, 'mock', $4, $5, $6, $7, $8, 'approved', $9, $10, $11, $12, $13, true, $14, $15, true, $16, $16, $17)`,
      [n.id, await brandId(n.brand), n.config, n.business, n.waba, n.pnid, n.phone, n.name, n.quality, n.limit, n.isDefault, box ? box.seal(token, `${tenantId}/messaging/whatsapp-number/${n.id}/token`) : null, box ? token.slice(-4) : null, hoursAgo(1), hoursAgo(n.webhookHours), owner.id, daysAgo(20)],
    );
  };

  // Approved WhatsApp templates (internally) to go with the Meta submissions.
  const addTemplate = async (t: { id: string; brand: string; name: string; language: string; category: 'promotional' | 'transactional'; whatsappCategory: string; body: object; at: string }) => {
    if ((await client.query('SELECT 1 FROM content.items WHERE id = $1', [t.id])).rowCount) return;
    await client.query(
      `INSERT INTO content.items (id, kind, brand_id, name, channel, language, category, whatsapp_category, sample, created_by, created_by_name, created_at, updated_by, updated_at)
       VALUES ($1, 'template', $2, $3, 'whatsapp', $4, $5, $6, true, $7, $8, $9, $7, $9)`,
      [t.id, await brandId(t.brand), t.name, t.language, t.category, t.whatsappCategory, owner.id, owner.name, t.at],
    );
    const decider = approver ?? owner;
    await client.query(
      `INSERT INTO content.item_versions (item_id, version, body, status, submitted_by, submitted_by_name, submitted_at, decided_by, decided_by_name, decided_at, sample, created_by, created_by_name, created_at)
       VALUES ($1, 1, $2, 'approved', $3, $4, $5, $6, $7, $5, true, $3, $4, $5)`,
      [t.id, JSON.stringify(t.body), owner.id, owner.name, t.at, decider.id, decider.name],
    );
  };

  const addSubmission = async (s: { id: string; item: string; brand: string; number: string; waba: string; name: string; language: string; category: string; status: string; reason: string | null; metaId: string; components: object[]; mapping: object; optOut: boolean; at: string }) => {
    if (!(await client.query('SELECT 1 FROM content.items WHERE id = $1', [s.item])).rowCount) return;
    await client.query(
      `INSERT INTO messaging.whatsapp_template_submissions (id, item_id, version, brand_id, number_id, mode, waba_id, meta_name, language, category, meta_category, meta_template_id, components, mapping,
                                                           has_opt_out_button, status, reason, status_changed_at, last_synced_at, sample, submitted_by, submitted_by_name, submitted_at)
       VALUES ($1, $2, 1, $3, $4, 'mock', $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $16, true, $17, $18, $16)`,
      [s.id, s.item, await brandId(s.brand), s.number, s.waba, s.name, s.language, s.category, s.status === 'pending' ? null : s.category, s.metaId, JSON.stringify(s.components), JSON.stringify(s.mapping), s.optOut, s.status, s.reason, s.at, owner.id, owner.name],
    );
  };

  if (country === 'IN') {
    await addNumber({ id: SEED_MESSAGING.lotusNumber, brand: 'Lotus Home', config: SEED_MESSAGING.lotusWhatsApp, waba: SEED_WABA.lotus, pnid: 'mock-pn-lotus-0100', phone: '+912255550100', name: 'Lotus Home', business: 'Lotus Retail Pvt Ltd', quality: 'GREEN', limit: 'TIER_10K', isDefault: true, webhookHours: 1 });
    await addNumber({ id: SEED_MESSAGING.lotusNumber2, brand: 'Lotus Home', config: SEED_MESSAGING.lotusWhatsApp, waba: SEED_WABA.lotus, pnid: 'mock-pn-lotus-0101', phone: '+912255550101', name: 'Lotus Home Care', business: 'Lotus Retail Pvt Ltd', quality: 'YELLOW', limit: 'TIER_1K', isDefault: false, webhookHours: 3 });
    await addTemplate({
      id: SEED_WHATSAPP_TEMPLATES.lotusShipped, brand: 'Lotus Home', name: 'Order shipped (EN)', language: 'en', category: 'transactional', whatsappCategory: 'utility', at: '2026-11-20T06:00:00Z',
      body: { header: 'Your order is on its way', body: 'Hello {{first_name|there}}, your Lotus Home order has been shipped and will reach {{city}} soon. Track it any time from your account.', footer: 'Lotus Home customer care', buttons: [{ type: 'url', text: 'Track order', url: 'https://lotus-home.example/orders' }] },
    });
    await addTemplate({
      id: SEED_WHATSAPP_TEMPLATES.lotusReminder, brand: 'Lotus Home', name: 'Payment reminder (EN)', language: 'en', category: 'transactional', whatsappCategory: 'utility', at: '2026-11-22T06:00:00Z',
      body: { header: '', body: 'Hello {{first_name|there}}, a gentle reminder that your Lotus Home payment is due. Pay now and get code {{offer_code}} for your next visit.', footer: '', buttons: [{ type: 'url', text: 'Pay now', url: 'https://lotus-home.example/pay' }] },
    });
    const home = { brand: 'Lotus Home', number: SEED_MESSAGING.lotusNumber, waba: SEED_WABA.lotus };
    await addSubmission({
      ...home, id: SEED_MESSAGING.lotusDiwaliAtMeta, item: SEED_WHATSAPP_TEMPLATES.lotusDiwali, name: 'diwali_whatsapp_greeting_en', language: 'en', category: 'marketing', status: 'approved', reason: null, metaId: '1081000000000001', optOut: true, at: '2026-10-25T06:00:00Z',
      components: [
        { type: 'HEADER', format: 'TEXT', text: 'Happy Diwali from {{1}}', example: { header_text: ['Lotus Home'] } },
        { type: 'BODY', text: 'Hello {{1}}, may this Diwali fill your home with light and sweetness. Our festive collection of lamps, decor and gifts is ready for you. Use code {{2}} for a little extra joy until {{3}}. Happy Diwali!', example: { body_text: [['Sam', 'FEST20', '15 December']] } },
        { type: 'FOOTER', text: 'Reply with Stop offers to opt out' },
        { type: 'BUTTONS', buttons: [{ type: 'URL', text: 'See the collection', url: 'https://example.com/shop' }, { type: 'QUICK_REPLY', text: 'Stop offers' }] },
      ],
      mapping: { header: [{ position: 1, variable: 'brand_name' }], body: [{ position: 1, variable: 'first_name' }, { position: 2, variable: 'offer_code' }, { position: 3, variable: 'offer_end_date' }] },
    });
    await addSubmission({
      ...home, id: SEED_MESSAGING.lotusShippedAtMeta, item: SEED_WHATSAPP_TEMPLATES.lotusShipped, name: 'order_shipped_en', language: 'en', category: 'utility', status: 'pending', reason: null, metaId: '1081000000000002', optOut: false, at: hoursAgo(5).toISOString(),
      components: [
        { type: 'HEADER', format: 'TEXT', text: 'Your order is on its way' },
        { type: 'BODY', text: 'Hello {{1}}, your Lotus Home order has been shipped and will reach {{2}} soon. Track it any time from your account.', example: { body_text: [['Sam', 'Mumbai']] } },
        { type: 'FOOTER', text: 'Lotus Home customer care' },
        { type: 'BUTTONS', buttons: [{ type: 'URL', text: 'Track order', url: 'https://lotus-home.example/orders' }] },
      ],
      mapping: { header: [], body: [{ position: 1, variable: 'first_name' }, { position: 2, variable: 'city' }] },
    });
    await addSubmission({
      ...home, id: SEED_MESSAGING.lotusReminderAtMeta, item: SEED_WHATSAPP_TEMPLATES.lotusReminder, name: 'payment_reminder_en', language: 'en', category: 'utility', status: 'rejected',
      reason: 'INCORRECT_CATEGORY: the message offers a discount code, so Meta files it as marketing. Remove the offer or submit it as a marketing template.', metaId: '1081000000000003', optOut: false, at: '2026-11-23T06:00:00Z',
      components: [
        { type: 'BODY', text: 'Hello {{1}}, a gentle reminder that your Lotus Home payment is due. Pay now and get code {{2}} for your next visit.', example: { body_text: [['Sam', 'FEST20']] } },
        { type: 'BUTTONS', buttons: [{ type: 'URL', text: 'Pay now', url: 'https://lotus-home.example/pay' }] },
      ],
      mapping: { header: [], body: [{ position: 1, variable: 'first_name' }, { position: 2, variable: 'offer_code' }] },
    });
  } else {
    await addNumber({ id: SEED_MESSAGING.desertNumber, brand: 'Desert Bloom', config: SEED_MESSAGING.desertWhatsApp, waba: SEED_WABA.desert, pnid: 'mock-pn-desert-0100', phone: '+97145550100', name: 'Desert Bloom', business: 'Desert Bloom Trading LLC', quality: 'GREEN', limit: 'TIER_1K', isDefault: true, webhookHours: 2 });
    await addTemplate({
      id: SEED_WHATSAPP_TEMPLATES.desertEid, brand: 'Desert Bloom', name: 'عيد مبارك · واتساب', language: 'ar', category: 'promotional', whatsappCategory: 'marketing', at: '2026-11-25T08:00:00Z',
      body: { header: 'عيد مبارك من {{brand_name}}', body: 'مرحبًا {{first_name|بك}}، كل عام وأنتم بخير. جهّزنا لك هدايا العيد لكل البيت. استخدم الرمز {{offer_code}} حتى {{offer_end_date}}. عيد سعيد!', footer: 'لإيقاف العروض اضغط إيقاف العروض', buttons: [{ type: 'url', text: 'تصفّح الهدايا', url: 'https://desert-bloom.example/eid' }, { type: 'quick_reply', text: 'إيقاف العروض', url: '' }] },
    });
    await addSubmission({
      id: SEED_MESSAGING.desertEidAtMeta, item: SEED_WHATSAPP_TEMPLATES.desertEid, brand: 'Desert Bloom', number: SEED_MESSAGING.desertNumber, waba: SEED_WABA.desert, name: 'eid_greeting_ar', language: 'ar', category: 'marketing', status: 'approved', reason: null, metaId: '1081000000000004', optOut: true, at: '2026-11-26T08:00:00Z',
      components: [
        { type: 'HEADER', format: 'TEXT', text: 'عيد مبارك من {{1}}', example: { header_text: ['Desert Bloom'] } },
        { type: 'BODY', text: 'مرحبًا {{1}}، كل عام وأنتم بخير. جهّزنا لك هدايا العيد لكل البيت. استخدم الرمز {{2}} حتى {{3}}. عيد سعيد!', example: { body_text: [['سارة', 'FEST20', '15 ديسمبر']] } },
        { type: 'FOOTER', text: 'لإيقاف العروض اضغط إيقاف العروض' },
        { type: 'BUTTONS', buttons: [{ type: 'URL', text: 'تصفّح الهدايا', url: 'https://desert-bloom.example/eid' }, { type: 'QUICK_REPLY', text: 'إيقاف العروض' }] },
      ],
      mapping: { header: [{ position: 1, variable: 'brand_name' }], body: [{ position: 1, variable: 'first_name' }, { position: 2, variable: 'offer_code' }, { position: 3, variable: 'offer_end_date' }] },
    });
  }
}
