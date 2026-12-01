// Before the tests: rebuild the test database from scratch and apply every migration, so each run
// starts from the same clean state. Development data is never touched.
import pg from 'pg';
import { loadLocalEnv, requiredEnv, testDatabaseUrls } from '../scripts/db-config.ts';
import { migrate } from '../scripts/migrate.ts';

export default async function setup(): Promise<void> {
  loadLocalEnv();
  const { adminUrl, appUrl, databaseName } = testDatabaseUrls();
  await recreateDatabase(requiredEnv('DATABASE_URL'), databaseName);
  await migrate(adminUrl, appUrl, () => {});
}

async function recreateDatabase(adminUrl: string, databaseName: string): Promise<void> {
  if (!databaseName.endsWith('_test')) {
    throw new Error(`Refusing to recreate "${databaseName}": not a test database`);
  }
  const client = new pg.Client({ connectionString: adminUrl });
  await client.connect();
  try {
    const name = client.escapeIdentifier(databaseName);
    await client.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await client.query(`CREATE DATABASE ${name}`);
  } finally {
    await client.end();
  }
}
