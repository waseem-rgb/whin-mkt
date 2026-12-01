// `pnpm db:reset`: starts this copy's local database again with fresh sample data. Drops and
// recreates ONLY the database named in DATABASE_URL (.env), then migrates and seeds. Refuses in
// production, for a database that is not WHIN-MKT's (name must start with "whinmkt") and for the
// test database. Everything people changed in that local database is lost.
import pg from 'pg';
import { databaseUrls, loadLocalEnv, resetTarget } from './db-config.ts';
import { ensureDatabase, migrate } from './migrate.ts';
import { seed } from './seed.ts';

if (import.meta.main) {
  loadLocalEnv();
  const name = resetTarget();
  const { adminUrl, appUrl } = databaseUrls();
  const password = process.env.SEED_USER_PASSWORD;
  if (!password || password.length < 10) throw new Error('SEED_USER_PASSWORD is not set (10+ characters). Copy it from .env.example into .env.');
  const maintenance = new URL(adminUrl);
  maintenance.pathname = '/postgres';
  const client = new pg.Client({ connectionString: maintenance.toString() });
  await client.connect();
  try {
    // WITH (FORCE) closes the running API's connections to it; the API reconnects by itself.
    await client.query(`DROP DATABASE IF EXISTS ${client.escapeIdentifier(name)} WITH (FORCE)`);
  } finally {
    await client.end();
  }
  console.log(`Removed the local database ${name}.`);
  await ensureDatabase(adminUrl);
  await migrate(adminUrl, appUrl, () => {});
  await seed(adminUrl, password);
  console.log(`Database ${name} is fresh: sample companies, people and Inbox requests are back.`);
}
