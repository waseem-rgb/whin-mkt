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

// ---------------------------------------------------------------------------------------------
// M07-03, M07-05, M07-06 (seedBroadcastSamples): broadcasts. Runs after seedWhatsAppSamples.
// - Lotus Home (India): the SMS set-up gets its DLT headers (LOTUSH transactional, LOTUSH-P
//   promotional) and an approved "Diwali sale SMS (EN)" with its DLT template id and registered
//   wording; the WhatsApp rate card is synced (mock); a SENT WhatsApp broadcast of the Diwali
//   greeting (Diwali offer campaign, its WhatsApp activity) to six people: delivered, read, one
//   failed, one skipped (DND), two clicks, one reply, one opt-out, its actual cost charged to the
//   campaign as a spend entry; and a SCHEDULED promotional SMS tomorrow 11:00 IST.
// - Desert Bloom (UAE): SMS senders AD-DESERT (promotional) and DESERTBLOOM (transactional), a
//   verified local entity (mock), an approved "Weekend offer SMS (EN)" without opt-out words (the
//   pack's line is added when sent), and a promotional SMS asked for tomorrow 19:30 Dubai time:
//   after 18:00, so it is shown moved to the next opening, 09:00 the day after.
export const SEED_BROADCASTS = { lotusWhatsApp: id(31), lotusSms: id(32), desertSms: id(33), lotusSmsTemplate: id(41), desertSmsTemplate: id(42) };
export const SEED_DLT_PROMO = { headerId: '1105000000000067891', templateId: '1107000000000022222' };
export const SEED_LOTUS_SMS_DLT_TEXT = 'Hi {#var#}, Diwali sale at Lotus Home: 20% off with code {#var#}. Shop {#var#} -LOTUSH';

/** The instant a wall-clock time has in a zone with a fixed offset (IST +05:30, GST +04:00). */
function zoned(dayOffset: number, hhmm: string, offsetMinutes: number): Date {
  const local = new Date(Date.now() + offsetMinutes * 60_000);
  const day = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + dayOffset));
  const [h, m] = hhmm.split(':').map(Number);
  return new Date(day.getTime() + (h! * 60 + m!) * 60_000 - offsetMinutes * 60_000);
}

export async function seedBroadcastSamples(client: pg.Client, country: 'IN' | 'AE', owner: { id: string; name: string }): Promise<void> {
  const first = country === 'IN' ? SEED_BROADCASTS.lotusWhatsApp : SEED_BROADCASTS.desertSms;
  if ((await client.query('SELECT 1 FROM messaging.broadcasts WHERE id = $1', [first])).rowCount) return;
  const brandId = async (name: string) => (await client.query<{ id: string }>(`SELECT id FROM tenant.brands WHERE name = $1 AND tenant_id = current_setting('app.tenant_id')::uuid`, [name])).rows[0]?.id ?? null;
  const smsTemplate = async (t: { id: string; brand: string; name: string; body: string; dlt: { id: string; text: string } | null }) => {
    const brand = await brandId(t.brand);
    if (!brand || (await client.query('SELECT 1 FROM content.items WHERE id = $1', [t.id])).rowCount) return;
    await client.query(
      `INSERT INTO content.items (id, kind, brand_id, name, channel, language, category, dlt_template_id, dlt_template_text, sample, created_by, created_by_name, created_at, updated_by, updated_at)
       VALUES ($1, 'template', $2, $3, 'sms', 'en', 'promotional', $4, $5, true, $6, $7, now() - interval '6 days', $6, now() - interval '6 days')`,
      [t.id, brand, t.name, t.dlt?.id ?? null, t.dlt?.text ?? null, owner.id, owner.name],
    );
    await client.query(
      `INSERT INTO content.item_versions (item_id, version, body, status, submitted_by, submitted_by_name, submitted_at, decided_by, decided_by_name, decided_at, sample, created_by, created_by_name, created_at)
       VALUES ($1, 1, $2, 'approved', $3, $4, now() - interval '6 days', $3, $4, now() - interval '5 days', true, $3, $4, now() - interval '6 days')`,
      [t.id, JSON.stringify({ body: t.body }), owner.id, owner.name],
    );
  };

  if (country === 'IN') {
    const home = await brandId('Lotus Home');
    if (!home) return;
    await client.query(
      `UPDATE messaging.channel_settings SET sender = sender || $2::jsonb WHERE brand_id = $1 AND channel = 'sms' AND NOT (sender ? 'headers')`,
      [home, JSON.stringify({ headers: [{ name: 'LOTUSH', type: 'transactional', dltHeaderId: SEED_DLT.headerId }, { name: 'LOTUSH-P', type: 'promotional', dltHeaderId: SEED_DLT_PROMO.headerId }] })],
    );
    await smsTemplate({ id: SEED_BROADCASTS.lotusSmsTemplate, brand: 'Lotus Home', name: 'Diwali sale SMS (EN)', body: 'Hi {{first_name|there}}, Diwali sale at Lotus Home: 20% off with code {{offer_code}}. Shop {{store_link}} -LOTUSH', dlt: { id: SEED_DLT_PROMO.templateId, text: SEED_LOTUS_SMS_DLT_TEXT } });
    // The WhatsApp rate card, synced (mock) a day ago.
    for (const [rateCountry, category, price, currency] of [
      ['IN', 'marketing', '0.8631', 'INR'], ['IN', 'utility', '0.1150', 'INR'], ['IN', 'authentication', '0.1150', 'INR'], ['IN', 'service', '0.0000', 'INR'],
      ['AE', 'marketing', '0.1600', 'AED'], ['AE', 'utility', '0.0600', 'AED'], ['AE', 'authentication', '0.0600', 'AED'], ['AE', 'service', '0.0000', 'AED'],
    ]) {
      await client.query(
        `INSERT INTO messaging.rate_card (channel, country, category, price, currency, effective_from, source, synced_at, synced_by) VALUES ('whatsapp', $1, $2, $3::numeric, $4, '2026-01-01', 'mock', now() - interval '1 day', $5) ON CONFLICT DO NOTHING`,
        [rateCountry, category, price, currency, owner.id],
      );
    }

    // The sent WhatsApp broadcast (Diwali offer campaign, its WhatsApp activity).
    const campaign = 'ca400000-0000-4000-8000-100000000001';
    const activity = 'ac700000-0000-4000-8000-100000000001';
    const hasCampaign = (await client.query('SELECT 1 FROM campaigns.campaigns WHERE id = $1', [campaign])).rowCount;
    const hasActivity = (await client.query('SELECT 1 FROM campaigns.activities WHERE id = $1', [activity])).rowCount;
    const segment = '5e900000-0000-4000-8000-100000000002';
    const offer = { offer_code: 'FEST20', offer_end_date: '15 December', store_link: 'https://lotus-home.example/diwali' };
    const sentAt = zoned(-3, '11:00', 330);
    const people = (
      await client.query<{ id: string; phone: string }>(
        `SELECT c.id, coalesce(c.whatsapp, c.phone) AS phone FROM contacts.contacts c
          WHERE c.sample AND c.tenant_id = current_setting('app.tenant_id')::uuid AND $1::uuid = ANY(c.brand_ids) AND coalesce(c.whatsapp, c.phone) IS NOT NULL AND c.status = 'active'
            AND EXISTS (SELECT 1 FROM contacts.consent_current x WHERE x.contact_id = c.id AND x.purpose = 'whatsapp' AND x.status = 'given')
          ORDER BY c.seq LIMIT 6`,
        [home],
      )
    ).rows;
    await client.query(
      `INSERT INTO messaging.broadcasts (id, brand_id, channel, campaign_id, activity_id, name, template_id, template_version, language, category, number_id, segment_id, offer_values, status,
                                         requested_at, scheduled_at, time_zone, estimate, audience, started_at, finished_at, sample, created_by, created_by_name, updated_by, created_at)
       VALUES ($1, $2, 'whatsapp', $3, $4, 'Diwali greeting broadcast', $5, 1, 'en', 'marketing', $6, $7, $8, 'sent', $9, $9, 'Asia/Kolkata', $10, $11, $9, $9::timestamptz + interval '2 minutes', true, $12, $13, $12, $9::timestamptz - interval '1 day')`,
      [
        SEED_BROADCASTS.lotusWhatsApp, home, hasCampaign ? campaign : null, hasCampaign && hasActivity ? activity : null, SEED_WHATSAPP_TEMPLATES.lotusDiwali, SEED_MESSAGING.lotusNumber, segment, JSON.stringify(offer), sentAt,
        JSON.stringify({ lines: [{ currency: 'INR', amount: (people.length * 0.8631).toFixed(4), messages: people.length }], unpriced: 0, recipients: people.length, parts: people.length, source: 'meta_rate_card', rateCardSyncedAt: null }),
        JSON.stringify({ members: people.length + 2, noConsent: 2, notThisBrand: 0, noNumber: 0, dnd: 0, sender: 0, template: 0, optOut: 0, window: 0, other: 0, willSend: people.length, moved: 0 }),
        owner.id, owner.name,
      ],
    );
    const link = (await client.query<{ id: string }>(`INSERT INTO messaging.broadcast_links (broadcast_id, url, created_at) VALUES ($1, $2, $3) RETURNING id`, [SEED_BROADCASTS.lotusWhatsApp, offer.store_link, sentAt])).rows[0]!.id;
    const outcomes = ['read', 'read', 'delivered', 'delivered', 'failed', 'skipped'] as const;
    const compliance = (decision: string, reasons: object[]) => JSON.stringify({ decision, pack: 'IN', stage: 'send', at: sentAt.toISOString(), checkedAt: sentAt.toISOString(), dnd: null, reasons });
    for (const [index, person] of people.entries()) {
      const outcome = outcomes[index] ?? 'delivered';
      const at = new Date(sentAt.getTime() + index * 1000);
      if (outcome === 'skipped') {
        await client.query(
          `INSERT INTO messaging.broadcast_recipients (broadcast_id, brand_id, contact_id, phone, country, status, reason, due_at, attempts, sample, created_at)
           VALUES ($1, $2, $3, $4, 'IN', 'skipped', 'consent_withdrawn', $5, 1, true, $5)`,
          [SEED_BROADCASTS.lotusWhatsApp, home, person.id, person.phone, at],
        );
        continue;
      }
      const message = (
        await client.query<{ id: string }>(
          `INSERT INTO messaging.messages (brand_id, channel, kind, category, contact_id, to_phone, campaign_id, status, compliance, config_id, provider, attempts, provider_message_id, failure, cost, currency, broadcast_id, created_at, updated_at)
           VALUES ($1, 'whatsapp', 'campaign', 'marketing', $2, $3, $4, $5, $6, $7, 'mock', $8, $9, $10, 0.8631, 'INR', $11, $12::timestamptz, $12::timestamptz + interval '1 minute') RETURNING id`,
          [home, person.id, person.phone, hasCampaign ? campaign : null, outcome, compliance('allow', []), SEED_MESSAGING.lotusWhatsApp, JSON.stringify([{ provider: 'mock', role: 'primary', mode: 'mock', result: 'sent' }]), `mock.seed-broadcast-${index}`, outcome === 'failed' ? 'provider_reported_failure' : null, SEED_BROADCASTS.lotusWhatsApp, at],
        )
      ).rows[0]!.id;
      const recipient = (
        await client.query<{ id: string }>(
          `INSERT INTO messaging.broadcast_recipients (broadcast_id, brand_id, contact_id, phone, country, status, due_at, attempts, sent_at, message_id, cost, currency, clicked_at, sample, created_at)
           VALUES ($1, $2, $3, $4, 'IN', 'sent', $5, 1, $5, $6, 0.8631, 'INR', $7, true, $5) RETURNING id`,
          [SEED_BROADCASTS.lotusWhatsApp, home, person.id, person.phone, at, message, index < 2 ? new Date(at.getTime() + 20 * 60_000) : null],
        )
      ).rows[0]!.id;
      if (index < 2) await client.query(`INSERT INTO messaging.broadcast_clicks (broadcast_id, recipient_id, link_id, clicked_at, sample) VALUES ($1, $2, $3, $4, true)`, [SEED_BROADCASTS.lotusWhatsApp, recipient, link, new Date(at.getTime() + 20 * 60_000)]);
      // A reply (to the first) and an opt-out button press (from the third).
      if (index === 0 || index === 2) {
        const event = (
          await client.query<{ id: string }>(
            `INSERT INTO messaging.provider_events (config_id, provider, event_id, type, phone, provider_message_id, keyword, outcome, occurred_at, received_at)
             VALUES ($1, 'mock', $2, 'inbound', $3, $4, $5, $6, $7, $7) RETURNING id`,
            [SEED_MESSAGING.lotusWhatsApp, `seed-broadcast-reply-${index}`, person.phone, `mock.seed-in-${index}`, index === 2 ? 'stop' : null, index === 2 ? 'opted_out' : 'stored', new Date(at.getTime() + 45 * 60_000)],
          )
        ).rows[0]!.id;
        await client.query(
          `INSERT INTO messaging.inbound_messages (brand_id, channel, config_id, number_id, event_id, provider_message_id, from_phone, contact_id, kind, text, button_payload, reply_to_message_id, keyword, received_at)
           VALUES ($1, 'whatsapp', $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
          [home, SEED_MESSAGING.lotusWhatsApp, SEED_MESSAGING.lotusNumber, event, `mock.seed-in-${index}`, person.phone, person.id, index === 2 ? 'button' : 'text', index === 2 ? 'Stop offers' : 'Thank you! Do you deliver to Pune before Diwali?', index === 2 ? 'WHIN_OPT_OUT' : null, message, index === 2 ? 'stop' : null, new Date(at.getTime() + 45 * 60_000)],
        );
      }
    }
    // The actual cost, charged to the campaign (one spend entry for the broadcast).
    const sent = people.filter((_, index) => (outcomes[index] ?? 'delivered') !== 'skipped').length;
    if (hasCampaign && sent > 0) {
      const slot = (await client.query<{ plan_id: string | null; slot_id: string | null }>('SELECT plan_id, slot_id FROM campaigns.campaigns WHERE id = $1', [campaign])).rows[0]!;
      await client.query(
        `INSERT INTO spend.entries (entry_date, amount, currency, vendor, description, channel, plan_id, slot_id, status, campaign_id, broadcast_id, sample, created_by_name)
         VALUES (($1::timestamptz AT TIME ZONE 'Asia/Kolkata')::date, $2::numeric, 'INR', 'WhatsApp messages', $3, 'whatsapp', $4, $5, 'actual', $6, $7, true, 'WHIN-MKT')`,
        [sentAt, (sent * 0.8631).toFixed(4), `WhatsApp broadcast "Diwali greeting broadcast": ${sent} messages`, slot.slot_id ? slot.plan_id : null, slot.slot_id, campaign, SEED_BROADCASTS.lotusWhatsApp],
      );
    }

    // A small list of Lotus Home people with SMS consent (one allowed, one on the mock NCPR list).
    const smsList = '5e900000-0000-4000-8000-100000000011';
    await client.query(
      `INSERT INTO segments.segments (id, kind, name, description, brand_id, marketable_for, member_count, sample) VALUES ($1, 'list', 'Diwali SMS guests', 'Showroom guests who asked for SMS offers', $2, '{sms}', 2, true) ON CONFLICT (id) DO NOTHING`,
      [smsList, home],
    );
    await client.query(
      `INSERT INTO segments.list_members (list_id, contact_id) SELECT $1, c.id FROM contacts.contacts c WHERE c.id = ANY($2::uuid[]) ON CONFLICT DO NOTHING`,
      [smsList, ['c0c00000-0000-4000-8000-200000000010', 'c0c00000-0000-4000-8000-200000000022']],
    );
    // The scheduled India promotional SMS: tomorrow 11:00 IST (inside the 10:00–21:00 window).
    const at = zoned(1, '11:00', 330);
    await client.query(
      `INSERT INTO messaging.broadcasts (id, brand_id, channel, name, template_id, template_version, language, category, sender, segment_id, offer_values, status, requested_at, scheduled_at, time_zone, estimate, sample, created_by, created_by_name, updated_by)
       VALUES ($1, $2, 'sms', 'Diwali sale SMS to showroom guests', $3, 1, 'en', 'promotional', 'LOTUSH-P', $4, $5, 'scheduled', $6, $6, 'Asia/Kolkata', $7, true, $8, $9, $8)`,
      [
        SEED_BROADCASTS.lotusSms, home, SEED_BROADCASTS.lotusSmsTemplate, smsList, JSON.stringify({ offer_code: 'DIWALI20', store_link: 'https://lotus.example/diwali' }), at,
        JSON.stringify({ lines: [{ currency: 'INR', amount: '0.1800', messages: 1 }], unpriced: 0, recipients: 1, parts: 1, source: 'provider_rate', rateCardSyncedAt: null }),
        owner.id, owner.name,
      ],
    );
  } else {
    const desert = await brandId('Desert Bloom');
    if (!desert) return;
    await client.query(
      `UPDATE messaging.channel_settings SET sender = sender || $2::jsonb WHERE brand_id = $1 AND channel = 'sms' AND NOT (sender ? 'headers')`,
      [desert, JSON.stringify({ headers: [{ name: 'AD-DESERT', type: 'promotional', /* M20-03 */ registration: { status: 'approved', changedAt: new Date(Date.now() - 20 * 86_400_000).toISOString(), reason: null, source: 'practice' } }, { name: 'DESERTBLOOM', type: 'transactional' }], localEntity: { entityName: 'Desert Bloom Trading LLC', tradeLicence: 'DED-1234567', status: 'verified', checkedAt: new Date(Date.now() - 2 * 86_400_000).toISOString() } })],
    );
    await smsTemplate({ id: SEED_BROADCASTS.desertSmsTemplate, brand: 'Desert Bloom', name: 'Weekend offer SMS (EN)', body: 'Weekend offer at Desert Bloom: 15% off home decor with code {{offer_code}} until {{offer_end_date}}.', dlt: null });
    // Asked for tomorrow 19:30 Dubai time: after 18:00 (WD-15), so it starts at 09:00 the day after.
    const requested = zoned(1, '19:30', 240);
    const opening = zoned(2, '09:00', 240);
    await client.query(
      `INSERT INTO messaging.broadcasts (id, brand_id, channel, name, template_id, template_version, language, category, sender, segment_id, offer_values, status, requested_at, scheduled_at, time_zone, estimate, sample, created_by, created_by_name, updated_by)
       VALUES ($1, $2, 'sms', 'Weekend offer SMS', $3, 1, 'en', 'promotional', 'AD-DESERT', $4, $5, 'scheduled', $6, $7, 'Asia/Dubai', $8, true, $9, $10, $9)`,
      [
        SEED_BROADCASTS.desertSms, desert, SEED_BROADCASTS.desertSmsTemplate, '5e900000-0000-4000-8000-200000000003', JSON.stringify({ offer_code: 'WEEKEND15', offer_end_date: 'Sunday' }), requested, opening,
        JSON.stringify({ lines: [{ currency: 'AED', amount: '0.1450', messages: 1 }], unpriced: 0, recipients: 1, parts: 1, source: 'provider_rate', rateCardSyncedAt: null }),
        owner.id, owner.name,
      ],
    );
  }
}
