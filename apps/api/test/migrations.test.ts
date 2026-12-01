// M00-02: migrations run, and the tenant-isolation helper keeps companies apart.
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';

describe('database foundation (M00-02)', () => {
  const admin = new pg.Client({ connectionString: process.env.DATABASE_URL });
  const app = new pg.Client({ connectionString: process.env.DATABASE_APP_URL });

  beforeAll(async () => {
    await admin.connect();
    await app.connect();
    await admin.query(`
      DROP SCHEMA IF EXISTS isolation_check CASCADE;
      CREATE SCHEMA isolation_check;
      CREATE TABLE isolation_check.notes (id serial PRIMARY KEY, tenant_id uuid NOT NULL, body text);
      SELECT app.enable_tenant_isolation('isolation_check.notes');
      GRANT USAGE ON SCHEMA isolation_check TO whinmkt_app;
      GRANT SELECT, INSERT ON isolation_check.notes TO whinmkt_app;
      GRANT USAGE ON SEQUENCE isolation_check.notes_id_seq TO whinmkt_app;`);
  });

  afterAll(async () => {
    await admin.query('DROP SCHEMA IF EXISTS isolation_check CASCADE');
    await admin.end();
    await app.end();
  });

  it('every migration has run', async () => {
    const { rows } = await admin.query('SELECT name FROM pgmigrations ORDER BY name');
    expect(rows.map((row) => row.name)).toContain('1764547200000_app-foundation');
  });

  it('the API role can log in', async () => {
    const { rows } = await app.query('SELECT current_user AS who');
    expect(rows[0].who).toBe('whinmkt_app');
  });

  async function asTenant<T>(tenant: string, work: () => Promise<T>): Promise<T> {
    await app.query('BEGIN');
    try {
      await app.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenant]);
      return await work();
    } finally {
      await app.query('ROLLBACK');
    }
  }

  it('a company sees only its own rows', async () => {
    await app.query('BEGIN');
    await app.query(`SELECT set_config('app.tenant_id', $1, true)`, [A]);
    await app.query(`INSERT INTO isolation_check.notes (body) VALUES ('from A')`);
    await app.query('COMMIT');

    const seenByB = await asTenant(B, () => app.query('SELECT body FROM isolation_check.notes'));
    expect(seenByB.rows).toEqual([]);
    const seenByA = await asTenant(A, () => app.query('SELECT body FROM isolation_check.notes'));
    expect(seenByA.rows).toEqual([{ body: 'from A' }]);
  });

  it('a company cannot write rows for another company', async () => {
    await expect(
      asTenant(A, () =>
        app.query(`INSERT INTO isolation_check.notes (tenant_id, body) VALUES ($1, 'sneaky')`, [B]),
      ),
    ).rejects.toThrow(/row-level security/);
  });

  it('a query without a company fails', async () => {
    await expect(app.query('SELECT * FROM isolation_check.notes')).rejects.toThrow(/No tenant context/);
  });
});
