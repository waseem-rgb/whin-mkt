// Database settings shared by the migrate command, the API and the tests.
import { existsSync } from 'node:fs';

/** The login role the API uses. It is created by the first migration. */
export const APP_ROLE = 'whinmkt_app';

/** Loads the repository's .env file for local development, if there is one. */
export function loadLocalEnv(): void {
  const rootEnvFile = new URL('../../../.env', import.meta.url);
  if (existsSync(rootEnvFile)) process.loadEnvFile(rootEnvFile);
}

export function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set. Copy .env.example to .env (see README).`);
  return value;
}

/** Admin connection (runs migrations) and API connection, from the environment. */
export function databaseUrls(): { adminUrl: string; appUrl: string } {
  return { adminUrl: requiredEnv('DATABASE_URL'), appUrl: requiredEnv('DATABASE_APP_URL') };
}

/** The same connections, pointing at a separate "<name>_test" database used only by tests. */
export function testDatabaseUrls(): { adminUrl: string; appUrl: string; databaseName: string } {
  const { adminUrl, appUrl } = databaseUrls();
  const databaseName = `${new URL(adminUrl).pathname.slice(1)}_test`;
  return {
    adminUrl: withDatabase(adminUrl, databaseName),
    appUrl: withDatabase(appUrl, databaseName),
    databaseName,
  };
}

function withDatabase(url: string, databaseName: string): string {
  const parsed = new URL(url);
  parsed.pathname = `/${databaseName}`;
  return parsed.toString();
}

/**
 * R1 CW-6: sample data (known passwords) never goes into a production database. The seed and
 * `pnpm db:reset` call this first.
 */
export function refuseInProduction(what: string, env: Record<string, string | undefined> = process.env): void {
  if (env.NODE_ENV === 'production') throw new Error(`${what} refused: NODE_ENV is production. Sample data is for local databases only.`);
}

/**
 * `pnpm db:reset` may only drop this copy's own local development database: NODE_ENV unset or
 * development, a database whose name starts with "whinmkt", never a test database ("…_test").
 * Returns the database name from DATABASE_URL.
 */
export function resetTarget(env: Record<string, string | undefined> = process.env): string {
  refuseInProduction('db:reset', env);
  if (env.NODE_ENV && env.NODE_ENV !== 'development') throw new Error(`db:reset refused: NODE_ENV is "${env.NODE_ENV}"; only development (or unset) is allowed.`);
  const url = env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set. Copy .env.example to .env (see README).');
  const name = decodeURIComponent(new URL(url).pathname.slice(1));
  if (!/^whinmkt[a-z0-9_]*$/.test(name)) throw new Error(`db:reset refused: "${name}" is not a WHIN-MKT local database (its name must start with whinmkt).`);
  if (/_test$/.test(name)) throw new Error(`db:reset refused: "${name}" is the test database; tests manage it themselves.`);
  return name;
}
