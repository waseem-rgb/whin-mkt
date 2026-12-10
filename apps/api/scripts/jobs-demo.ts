// M19-02 hand test: adds two demo jobs to the local job queue (never on a live site): one that
// works and one that fails on purpose (2 tries), so the platform admin's Jobs page can be tried.
//
//   pnpm --filter @whin-mkt/api jobs:demo
//
// Uses DATABASE_URL (the migration login).
import pg from 'pg';
import { databaseUrls, loadLocalEnv } from './db-config.ts';

loadLocalEnv();
if (process.env.NODE_ENV === 'production') {
  console.error('jobs:demo is for local testing only.');
  process.exit(1);
}
const client = new pg.Client({ connectionString: databaseUrls().adminUrl });
await client.connect();
try {
  const company = (await client.query<{ id: string }>(`SELECT id FROM tenant.companies ORDER BY created_at LIMIT 1`)).rows[0]?.id ?? null;
  await client.query(
    `INSERT INTO platform.jobs (tenant_id, type, payload, max_attempts) VALUES ($1, 'platform.demo', '{"fail": false}', 2), ($1, 'platform.demo', '{"fail": true}', 2)`,
    [company],
  );
  console.log('Added 2 demo jobs (one works, one fails after 2 tries). Open Platform admin › Jobs.');
} finally {
  await client.end();
}
