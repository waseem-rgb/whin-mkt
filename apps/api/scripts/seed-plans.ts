// M03-01, M03-02: sample marketing plans (`pnpm db:seed`). Fixed ids: seeding again adds nothing and
// changes nothing a person changed. Runs inside the company's tenant setting (seed.ts) as the admin.
// Lotus Retail: FY 2026-27 plan, INR 12,00,000, approved. Desert Bloom: Q1 2027, AED 60,000, draft
// ("300 leads for the Dubai showroom"), with AED 15,000 still to allocate.
import type pg from 'pg';

const id = (kind: number, company: 'a' | 'b', n = 0) => `91a00000-0000-4000-8000-${kind}${company === 'a' ? '1' : '2'}${String(n).padStart(10, '0')}`;

type Person = { id: string; name: string };

export async function seedPlanSamples(client: pg.Client, country: 'IN' | 'AE', owner: Person, manager: Person | null): Promise<void> {
  const c = country === 'IN' ? 'a' : 'b';
  const planId = id(1, c);
  const versionId = id(2, c);
  const exists = await client.query('SELECT 1 FROM planning.plans WHERE id = $1', [planId]);
  if (exists.rowCount) return;
  const lotus = country === 'IN';
  const author = manager ?? owner;
  const plan = lotus
    ? { name: 'FY 2026-27 marketing plan', type: 'year', starts: '2026-04-01', ends: '2027-03-31', currency: 'INR', total: '1200000', status: 'approved' }
    : { name: '300 leads for the Dubai showroom', type: 'quarter', starts: '2027-01-01', ends: '2027-03-31', currency: 'AED', total: '60000', status: 'draft' };
  await client.query(
    `INSERT INTO planning.plans (id, name, period_type, starts_on, ends_on, status, currency, owner_id, owner_name, approved_at, sample, created_by, updated_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, true, $8, $8)`,
    [planId, plan.name, plan.type, plan.starts, plan.ends, plan.status, plan.currency, author.id, author.name, lotus ? '2026-04-02T05:30:00Z' : null],
  );
  await client.query(
    `INSERT INTO planning.plan_versions (id, plan_id, number, status, total_amount, created_by, submitted_at, decided_at, decided_by)
     VALUES ($1, $2, 1, $3, $4, $5, $6, $6, $7)`,
    [versionId, planId, lotus ? 'approved' : 'draft', plan.total, author.id, lotus ? '2026-04-02T05:00:00Z' : null, lotus ? owner.id : null],
  );
  await client.query('UPDATE planning.plans SET current_version_id = $2 WHERE id = $1', [planId, versionId]);
  const goals = lotus
    ? [
        ['leads', '300', '2027-03-31'],
        ['revenue', '2500000', '2027-03-31'],
      ]
    : [
        ['leads', '300', '2027-03-31'],
        ['won_deals', '40', '2027-03-31'],
      ];
  for (const [position, [metric, target, date]] of goals.entries()) {
    await client.query(`INSERT INTO planning.goals (id, version_id, position, metric, target_value, target_date) VALUES ($1, $2, $3, $4, $5, $6)`, [
      id(3, c, position),
      versionId,
      position,
      metric,
      target,
      date,
    ]);
  }
  const lines = lotus
    ? [
        ['Q3', 'Diwali offer', 'email', '150000'],
        ['Q3', 'Diwali offer', 'whatsapp', '200000'],
        ['Q3', 'Diwali offer', 'ads', '250000'],
        ['Q4', 'Republic Day sale', 'email', '100000'],
        ['Q4', 'Republic Day sale', 'whatsapp', '150000'],
        ['Q4', 'Republic Day sale', 'ads', '350000'],
      ]
    : [
        ['Q1', 'Showroom opening', 'ads', '25000'],
        ['Q1', 'Showroom opening', 'whatsapp', '10000'],
        ['Q1', 'Dubai Shopping Festival', 'email', '10000'],
      ];
  for (const [position, [period, campaign, channel, amount]] of lines.entries()) {
    await client.query(`INSERT INTO planning.budget_lines (id, version_id, position, period, campaign_name, channel, amount) VALUES ($1, $2, $3, $4, $5, $6, $7)`, [
      id(4, c, position),
      versionId,
      position,
      period,
      campaign,
      channel,
      amount,
    ]);
  }
  await client.query(`INSERT INTO planning.history (plan_id, version_number, event, after, actor_id, actor_name, occurred_at) VALUES ($1, 1, 'created', $2, $3, $4, $5)`, [
    planId,
    JSON.stringify({ name: plan.name, total: plan.total }),
    author.id,
    author.name,
    lotus ? '2026-04-01T06:00:00Z' : '2026-11-28T08:00:00Z',
  ]);
  if (lotus) {
    await client.query(`INSERT INTO planning.history (plan_id, version_number, event, after, actor_id, actor_name, occurred_at) VALUES ($1, 1, 'approved', $2, $3, $4, '2026-04-02T05:30:00Z')`, [
      planId,
      JSON.stringify({ total: plan.total }),
      owner.id,
      owner.name,
    ]);
  }
}
