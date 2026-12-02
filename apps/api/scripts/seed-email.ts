// M06-06, M06-01: sample email set-ups (`pnpm db:seed`). Fixed ids: seeding again adds nothing and
// changes nothing a person changed. Reserved .example domains only (RFC 2606), answered by the
// local mock DNS zone, so the periodic re-check keeps the same answers on this computer.
// - Lotus Home: mock provider, domain mail.lotus-home.example verified 5 days ago (warm-up day 6),
//   sandbox off.
// - Lotus Kids: mock provider, domain mail.lotus-kids.example not verified yet (nothing in the mock
//   DNS), sandbox on.
// - Desert Bloom: an SMTP-type set-up in mock mode, domain mail.desert-bloom.example with SPF and
//   DKIM published but DMARC missing (so not verified), sandbox on.
// The records here are the adapters' own (email.test.ts checks they stay equal).
import type pg from 'pg';
import { SecretBox } from '../src/modules/integrations/secret-box.ts';

const id = (kind: number, n: number) => `e3a10000-0000-4000-8000-${kind}${String(n).padStart(11, '0')}`;
export const SEED_EMAIL = {
  lotusHomeConfig: id(1, 1),
  lotusKidsConfig: id(1, 2),
  desertConfig: id(1, 3),
  lotusHomeDomain: id(2, 1),
  lotusKidsDomain: id(2, 2),
  desertDomain: id(2, 3),
};

const MOCK_HOST = 'mock-esp.whin-mkt.example';

type Spec = { kind: string; type: 'TXT' | 'CNAME' | 'MX'; name: string; value: string; required: boolean; check: { how: string; match: string } };

/** The mock adapter's records (providers/smtp.ts mockAdapter.dnsRecords). */
export function mockRecords(domain: string): Spec[] {
  return [
    { kind: 'spf', type: 'TXT', name: domain, value: `v=spf1 include:spf.${MOCK_HOST} ~all`, required: true, check: { how: 'txt_contains', match: `include:spf.${MOCK_HOST}` } },
    { kind: 'dkim', type: 'CNAME', name: `whin1._domainkey.${domain}`, value: `whin1.dkim.${MOCK_HOST}`, required: true, check: { how: 'cname', match: `whin1.dkim.${MOCK_HOST}` } },
    { kind: 'return_path', type: 'CNAME', name: `bounces.${domain}`, value: `return.${MOCK_HOST}`, required: true, check: { how: 'cname', match: `return.${MOCK_HOST}` } },
    dmarc(domain),
  ];
}

/** The SMTP adapter's records with spfInclude unset and DKIM selector "db1". */
export function smtpRecords(domain: string): Spec[] {
  return [
    { kind: 'spf', type: 'TXT', name: domain, value: 'v=spf1 a mx ~all', required: true, check: { how: 'txt_starts', match: 'v=spf1' } },
    { kind: 'dkim', type: 'TXT', name: `db1._domainkey.${domain}`, value: 'v=DKIM1; k=rsa; p=<your server’s public key>', required: true, check: { how: 'txt_starts', match: 'v=DKIM1' } },
    dmarc(domain),
  ];
}

function dmarc(domain: string): Spec {
  return { kind: 'dmarc', type: 'TXT', name: `_dmarc.${domain}`, value: `v=DMARC1; p=none; rua=mailto:dmarc-reports@${domain}`, required: true, check: { how: 'txt_starts', match: 'v=DMARC1' } };
}

const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000);

export async function seedEmailSamples(client: pg.Client, country: 'IN' | 'AE', owner: { id: string }): Promise<void> {
  const exists = await client.query('SELECT 1 FROM email.provider_configs WHERE id = $1', [country === 'IN' ? SEED_EMAIL.lotusHomeConfig : SEED_EMAIL.desertConfig]);
  if (exists.rowCount) return;
  const tenantId = (await client.query<{ id: string }>(`SELECT current_setting('app.tenant_id') AS id`)).rows[0]!.id;
  const key = process.env.INTEGRATIONS_KEY;
  const box = key && key.length >= 32 ? new SecretBox(key) : null;
  const webhookSecret = (configId: string) => (box ? box.seal(`whsec_seed_${configId.slice(-6)}_local_only`, `${tenantId}/email/${configId}/webhook`) : null);
  const brand = async (name: string) => (await client.query<{ id: string }>('SELECT id FROM tenant.brands WHERE name = $1', [name])).rows[0]!.id;

  const addConfig = async (configId: string, brandId: string, provider: string, settings: object, sandbox: boolean, connected: boolean) => {
    await client.query(
      `INSERT INTO email.provider_configs (id, brand_id, provider, mode, settings, webhook_secret_encrypted, status, last_tested_at, per_second, per_day, ip_mode, sandbox, created_by, updated_by)
       VALUES ($1, $2, $3, 'mock', $4, $5, $6, $7, 10, 10000, 'shared', $8, $9, $9)`,
      [configId, brandId, provider, JSON.stringify(settings), webhookSecret(configId), connected ? 'connected' : 'not_connected', connected ? daysAgo(5) : null, sandbox, owner.id],
    );
  };
  const publish = async (records: Spec[]) => {
    for (const record of records) {
      await client.query('INSERT INTO email.mock_dns_records (type, name, value) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [record.type, record.name, record.value]);
    }
  };
  const addDomain = async (domainId: string, brandId: string, domain: string, provider: string, records: Spec[], published: (record: Spec) => boolean, verifiedDaysAgo: number | null) => {
    const checked = records.map((record) => ({ ...record, status: published(record) ? 'verified' : 'missing', found: published(record) ? [record.value] : [] }));
    const verified = verifiedDaysAgo !== null;
    await client.query(
      `INSERT INTO email.sending_domains (id, brand_id, domain, status, records, checked_provider, last_checked_at, verified_at, warmup, warmup_started_on, status_changed_at, created_by, updated_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, true, $9, $7, $10, $10)`,
      [domainId, brandId, domain, verified ? 'verified' : 'pending', JSON.stringify(checked), provider, daysAgo(0.1), verified ? daysAgo(verifiedDaysAgo) : null, verified ? daysAgo(verifiedDaysAgo).toISOString().slice(0, 10) : null, owner.id],
    );
  };

  if (country === 'IN') {
    const home = await brand('Lotus Home');
    const kids = await brand('Lotus Kids');
    await addConfig(SEED_EMAIL.lotusHomeConfig, home, 'mock', {}, false, true);
    await addConfig(SEED_EMAIL.lotusKidsConfig, kids, 'mock', {}, true, true);
    const homeRecords = mockRecords('mail.lotus-home.example');
    await publish(homeRecords);
    await addDomain(SEED_EMAIL.lotusHomeDomain, home, 'mail.lotus-home.example', 'mock', homeRecords, () => true, 5);
    await addDomain(SEED_EMAIL.lotusKidsDomain, kids, 'mail.lotus-kids.example', 'mock', mockRecords('mail.lotus-kids.example'), () => false, null);
  } else {
    const bloom = await brand('Desert Bloom');
    await addConfig(SEED_EMAIL.desertConfig, bloom, 'smtp', { host: 'smtp.desert-bloom.example', port: 587, secure: false, dkimSelector: 'db1' }, true, true);
    const records = smtpRecords('mail.desert-bloom.example');
    const withoutDmarc = (record: Spec) => record.kind !== 'dmarc';
    await publish(records.filter(withoutDmarc));
    await addDomain(SEED_EMAIL.desertDomain, bloom, 'mail.desert-bloom.example', 'smtp', records, withoutDmarc, null);
  }
}
