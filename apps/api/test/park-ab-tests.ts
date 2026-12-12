// Test helper (M27): the A/B scheduler starts and decides every due test of a company, so a test
// file that drives it parks the tests already there (seeded, or left by other files) a hundred years
// ahead and puts them back afterwards. Used only by test files.
import { asAdmin } from './test-app.js';

export async function parkOtherTests(tenantId: string): Promise<string[]> {
  const { rows } = await asAdmin((admin) =>
    admin.query<{ id: string }>(
      `UPDATE campaigns.ab_tests SET starts_at = starts_at + interval '100 years', last_send_at = last_send_at + interval '100 years', decide_at = decide_at + interval '100 years'
        WHERE tenant_id = $1 AND status IN ('scheduled', 'running') RETURNING id`,
      [tenantId],
    ),
  );
  return rows.map((row) => row.id);
}

export async function unparkTests(ids: string[]): Promise<void> {
  await asAdmin((admin) =>
    admin.query(
      `UPDATE campaigns.ab_tests SET starts_at = starts_at - interval '100 years', last_send_at = last_send_at - interval '100 years', decide_at = decide_at - interval '100 years' WHERE id = ANY($1::uuid[])`,
      [ids],
    ),
  );
}

/**
 * The campaigns a test file made move to January 2020 once it is done, so lists ordered by start
 * date (such as Ask your data's "List all campaigns", 50 rows) still show the other files' fixtures.
 */
export async function backdateCampaigns(ids: string[]): Promise<void> {
  if (!ids.length) return;
  await asAdmin((admin) => admin.query(`UPDATE campaigns.campaigns SET starts_on = '2020-01-01', ends_on = '2020-01-31' WHERE id = ANY($1::uuid[])`, [ids]));
}
