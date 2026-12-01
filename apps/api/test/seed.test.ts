// M00-04: the sample data (pnpm db:seed) can be added again and again without duplicates.
import { describe, expect, it } from 'vitest';
import { resetTarget } from '../scripts/db-config.ts';
import { seed } from '../scripts/seed.ts';
import { TEST_PASSWORD } from './sample-data.ts';
import { asAdmin } from './test-app.ts';

async function counts() {
  return asAdmin(async (admin) => {
    const { rows } = await admin.query(`SELECT
      (SELECT count(*)::int FROM identity.users WHERE email LIKE '%.test') AS users,
      (SELECT count(*)::int FROM identity.accounts) AS accounts,
      (SELECT count(*)::int FROM tenant.companies) AS companies,
      (SELECT count(*)::int FROM tenant.brands) AS brands,
      (SELECT count(*)::int FROM identity.memberships) AS memberships`);
    return rows[0];
  });
}

describe('sample data (M00-04)', () => {
  it('seeding twice adds nothing the second time', async () => {
    await seed(process.env.DATABASE_URL!, TEST_PASSWORD, () => {});
    const once = await counts();
    await seed(process.env.DATABASE_URL!, TEST_PASSWORD, () => {});
    expect(await counts()).toEqual(once);
    expect(once.companies).toBeGreaterThanOrEqual(2);
  });

  it('has the two sample companies with their brands, and passwords only as Argon2id hashes', async () => {
    const rows = await asAdmin(async (admin) => {
      await admin.query('BEGIN');
      const companies = await admin.query(
        `SELECT c.legal_name, c.country, c.currency, c.time_zone, c.fiscal_year_start_month, c.jurisdiction,
                array_agg(b.name ORDER BY b.name) AS brands
           FROM tenant.companies c JOIN tenant.brands b ON b.tenant_id = c.id
          WHERE c.legal_name IN ('Desert Bloom Trading LLC', 'Lotus Retail Pvt Ltd')
          GROUP BY c.id ORDER BY c.legal_name`,
      );
      const hashes = await admin.query(`SELECT password FROM identity.accounts`);
      await admin.query('ROLLBACK');
      return { companies: companies.rows, hashes: hashes.rows };
    });
    expect(rows.companies[0]).toMatchObject({
      legal_name: 'Desert Bloom Trading LLC',
      country: 'AE',
      currency: 'AED',
      time_zone: 'Asia/Dubai',
      fiscal_year_start_month: 1,
      jurisdiction: 'mainland',
    });
    expect(rows.companies[0].brands).toContain('Desert Bloom');
    expect(rows.companies[1]).toMatchObject({ legal_name: 'Lotus Retail Pvt Ltd', country: 'IN', currency: 'INR', time_zone: 'Asia/Kolkata' });
    expect(rows.companies[1].brands).toEqual(expect.arrayContaining(['Lotus Home', 'Lotus Kids']));
    for (const { password } of rows.hashes) expect(password).toMatch(/^\$argon2id\$/);
  });
});

describe('R1 CW-6: sample data and db:reset only for local databases', () => {
  it('the seed refuses when NODE_ENV is production', async () => {
    const before = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      await expect(seed('postgres://nobody@127.0.0.1:1/whinmkt', TEST_PASSWORD, () => {})).rejects.toThrow(/production/);
    } finally {
      process.env.NODE_ENV = before;
    }
  });

  it('db:reset only touches the whinmkt… database named in DATABASE_URL, never a test one, never in production', () => {
    const url = (name: string) => `postgres://whinmkt:pw@127.0.0.1:5434/${name}`;
    expect(resetTarget({ DATABASE_URL: url('whinmkt_c') })).toBe('whinmkt_c');
    expect(resetTarget({ NODE_ENV: 'development', DATABASE_URL: url('whinmkt') })).toBe('whinmkt');
    expect(() => resetTarget({ NODE_ENV: 'production', DATABASE_URL: url('whinmkt') })).toThrow(/production/);
    expect(() => resetTarget({ NODE_ENV: 'test', DATABASE_URL: url('whinmkt') })).toThrow(/NODE_ENV/);
    expect(() => resetTarget({ DATABASE_URL: url('whinmkt_c_test') })).toThrow(/test database/);
    expect(() => resetTarget({ DATABASE_URL: url('finance') })).toThrow(/not a WHIN-MKT/);
    expect(() => resetTarget({})).toThrow(/DATABASE_URL/);
  });
});
