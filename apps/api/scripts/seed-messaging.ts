// M07-09: sample WhatsApp and SMS set-ups (`pnpm db:seed`). Fixed ids: seeding again adds nothing
// and changes nothing a person changed. Mock providers only (nothing leaves this computer); fake
// numbers and DLT ids.
// - Lotus Home: WhatsApp on the mock (display number +91 22 5555 0100), Meta-like marketing rate;
//   SMS (India) on the mock with DLT entity and header ids, sender LOTUSH, DLT rates.
// - Desert Bloom: SMS (UAE) on the mock with the AD- sender name AD-DESERT.
// Each set-up is "connected" (tested 2 days ago).
import type pg from 'pg';
import { SecretBox } from '../src/modules/integrations/secret-box.ts';

const id = (n: number) => `e7a10000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const SEED_MESSAGING = {
  lotusWhatsApp: id(1),
  lotusSms: id(2),
  desertSms: id(3),
};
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
