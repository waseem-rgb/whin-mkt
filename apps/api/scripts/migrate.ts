// `pnpm db:migrate`: applies the SQL files in apps/api/migrations that have not run yet,
// then gives the API's login role (whinmkt_app) its password from DATABASE_APP_URL.
import { fileURLToPath } from 'node:url';
import { runner } from 'node-pg-migrate';
import pg from 'pg';
import { APP_ROLE, databaseUrls, loadLocalEnv } from './db-config.ts';

const MIGRATIONS_DIR = fileURLToPath(new URL('../migrations', import.meta.url));

/** Creates the database named in `adminUrl` if it does not exist yet (each builder copy has its own). */
export async function ensureDatabase(adminUrl: string): Promise<void> {
  const target = new URL(adminUrl);
  const name = decodeURIComponent(target.pathname.slice(1));
  const maintenance = new URL(adminUrl);
  maintenance.pathname = '/postgres';
  const client = new pg.Client({ connectionString: maintenance.toString() });
  await client.connect();
  try {
    const { rowCount } = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [name]);
    if (!rowCount) await client.query(`CREATE DATABASE ${client.escapeIdentifier(name)}`);
  } finally {
    await client.end();
  }
}

export async function migrate(adminUrl: string, appUrl: string, log = console.log): Promise<void> {
  await runner({
    databaseUrl: adminUrl,
    dir: MIGRATIONS_DIR,
    direction: 'up',
    migrationsTable: 'pgmigrations',
    singleTransaction: true,
    // Parallel builders: migrations from different branches can reach main in any order. Each
    // migration only adds its own tables or columns, so their order between branches doesn't matter.
    checkOrder: false,
    // Only real migrations, named like 1764547200000_app-foundation.sql (skips Finder "… 2.sql" copies).
    ignorePattern: String.raw`(?!\d+_[a-z0-9-]+\.sql$).*`,
    log,
  });
  await setAppRolePassword(adminUrl, appUrl);
}

async function setAppRolePassword(adminUrl: string, appUrl: string): Promise<void> {
  const { username, password } = new URL(appUrl);
  if (username !== APP_ROLE || !password) {
    throw new Error(`DATABASE_APP_URL must log in as ${APP_ROLE} with a password.`);
  }
  const client = new pg.Client({ connectionString: adminUrl });
  await client.connect();
  try {
    const literal = client.escapeLiteral(decodeURIComponent(password));
    await client.query(`ALTER ROLE ${APP_ROLE} PASSWORD ${literal}`);
  } finally {
    await client.end();
  }
}

if (import.meta.main) {
  loadLocalEnv();
  const { adminUrl, appUrl } = databaseUrls();
  await ensureDatabase(adminUrl);
  await migrate(adminUrl, appUrl);
  console.log('Database is up to date.');
}
