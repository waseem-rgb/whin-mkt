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
