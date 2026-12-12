// M29-02 (fake AI provider), on Desert Bloom's practice Meta account: the Optimisation agent's
// rules; a run pauses a losing practice ad campaign (kept paused through the sync, undoable), moves
// budget from the weakest to the strongest campaign (total unchanged, undoable) and rewrites a
// subject that looks like a past low-open one as a new Draft version (undoable); pause, budget change
// and content change ask by default; the schedule (agents:configure, audited) and the loop.
import type { INestApplication } from '@nestjs/common';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DESERT_OWNER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { AgentLoopService } from './loop.service.js';
import { budgetShift, likeness, losers, rewriteSubject, weakSubjects } from './optimiser-rules.js';

const tag = Math.random().toString(36).slice(2, 7);
const ACCOUNT = 'ad510000-0000-4000-8000-210000000001';

describe('M29-02 Optimisation agent', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let desertId = '';
  let brandId = '';
  const ids: Record<string, string> = {};
  const sends: string[] = [];

  /** A run, again when another file has just switched Desert Bloom's agents off for a moment. */
  const runNow = async (body: Record<string, unknown> = {}) => {
    for (let attempt = 0; ; attempt++) {
      const response = await owner.post('/v1/agents/optimiser/runs').send(body);
      if (response.status === 409 && response.body.error?.code === 'agents_stopped' && attempt < 10) {
        await new Promise((resolve) => setTimeout(resolve, 500));
        continue;
      }
      expect(response.status).toBe(200);
      return response.body;
    }
  };
  const budget = async (id: string) => asAdmin(async (client) => (await client.query(`SELECT daily_budget::text AS b, platform_status AS s FROM ads.campaigns WHERE id = $1`, [id])).rows[0] as { b: string; s: string });

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, DESERT_OWNER);
    await asAdmin(async (client) => {
      desertId = (await client.query(`SELECT id FROM tenant.companies WHERE display_name ILIKE 'Desert%' LIMIT 1`)).rows[0].id;
      brandId = (await client.query(`SELECT brand_id FROM ads.accounts WHERE id = $1`, [ACCOUNT])).rows[0].brand_id;
      const today = (await client.query(`SELECT (now() AT TIME ZONE time_zone)::date::text AS day FROM tenant.companies WHERE id = $1`, [desertId])).rows[0].day;
      const ad = async (key: string, daily: number, spend: number, results: number) => {
        ids[key] = (
          await client.query(`INSERT INTO ads.campaigns (tenant_id, account_id, external_id, name, objective, platform_status, result_type, daily_budget, last_synced_at) VALUES ($1, $2, $3, $4, 'Leads', 'active', 'leads', $5, now()) RETURNING id`, [
            desertId,
            ACCOUNT,
            `opt${tag}${key}`,
            `Opt ${key} ${tag}`,
            daily,
          ])
        ).rows[0].id;
        for (let day = 1; day <= 3; day++)
          await client.query(`INSERT INTO ads.campaign_days (tenant_id, ad_campaign_id, day, spend, currency, impressions, clicks, results) VALUES ($1, $2, $3::date - $4::int, $5, 'AED', 1000, 20, $6)`, [desertId, ids[key], today, day, spend / 3, day === 1 ? results : 0]);
      };
      await ad('loser', 400, 900, 0);
      await ad('star', 300, 30, 60);
      await ad('weak', 500, 300, 30);
      // The star has a spend cap (its WHIN campaign's budget and end), so pacing lets it go up.
      const me = (await client.query(`SELECT u.id, u.name FROM identity.users u WHERE u.email = $1`, [DESERT_OWNER])).rows[0];
      ids.whin = (
        await client.query(
          `INSERT INTO campaigns.campaigns (tenant_id, brand_id, name, objective, currency, budget, starts_on, ends_on, status, owner_id, owner_name) VALUES ($1, $2, $3, 'leads', 'AED', 100000, $4::date - 5, $4::date + 25, 'running', $5, $6) RETURNING id`,
          [desertId, brandId, `Opt whin ${tag}`, today, me.id, me.name],
        )
      ).rows[0].id;
      await client.query(`UPDATE ads.campaigns SET campaign_id = $2 WHERE id = ANY($1::uuid[])`, [[ids.star, ids.weak], ids.whin]);
      await client.query(`DELETE FROM ai.agent_settings WHERE tenant_id = $1 AND agent = 'optimiser'`, [desertId]);
      await client.query(`DELETE FROM agents.policies WHERE tenant_id = $1`, [desertId]);
    });
    // A subject that was opened by few people, and a planned email whose subject looks like it.
    const template = async (subject: string) =>
      (await owner.post('/v1/templates').send({ brandId, name: `Opt ${subject} ${tag}`, channel: 'email', language: 'en', category: 'promotional', body: { subject, preheader: '', body: 'Our new collection is here.' } }).expect(201)).body.id as string;
    ids.pastTemplate = await template('MEGA SALE today only');
    ids.plannedTemplate = await template(`MEGA SALE this weekend ${tag}`);
    await asAdmin(async (client) => {
      const segment = (await client.query(`SELECT id FROM segments.segments WHERE tenant_id = $1 LIMIT 1`, [desertId])).rows[0].id;
      const send = async (templateId: string, status: string, subject: string) =>
        (
          await client.query(
            `INSERT INTO email.sends (tenant_id, brand_id, name, template_id, template_version, language, category, domain_id, from_local, from_name, segment_id, subject, status, scheduled_at)
             VALUES ($1, $2, $3, $4, 1, 'en', 'promotional', 'e3a10000-0000-4000-8000-200000000003', 'news', 'Desert Bloom', $5, $6, $7, $8) RETURNING id`,
            [desertId, brandId, `Opt send ${tag}`, templateId, segment, subject, status, status === 'draft' ? null : new Date()],
          )
        ).rows[0].id as string;
      const past = await send(ids.pastTemplate!, 'sent', 'MEGA SALE today only');
      sends.push(past, await send(ids.plannedTemplate!, 'draft', ''));
      for (let n = 0; n < 60; n++)
        await client.query(`INSERT INTO email.send_messages (tenant_id, send_id, brand_id, email, status, due_at, sent_at, opened_at) VALUES ($1, $2, $3, $4, 'sent', now(), now(), $5)`, [desertId, past, brandId, `opt${tag}-${n}@example.test`, n < 3 ? new Date() : null]);
    });
  });

  afterAll(async () => {
    await asAdmin(async (client) => {
      await client.query(`DELETE FROM email.send_messages WHERE send_id = ANY($1::uuid[])`, [sends]);
      await client.query(`UPDATE email.sends SET status = 'cancelled' WHERE id = ANY($1::uuid[]) AND status = 'draft'`, [sends]);
      await client.query(`UPDATE ads.campaigns SET platform_status = 'removed', agent_paused_at = NULL, campaign_id = NULL WHERE id = ANY($1::uuid[])`, [[ids.loser, ids.star, ids.weak]]);
      await client.query(`UPDATE campaigns.campaigns SET status = 'archived' WHERE id = $1`, [ids.whin]);
      await client.query(`DELETE FROM agents.schedules WHERE tenant_id = $1`, [desertId]);
      await client.query(`DELETE FROM agents.policies WHERE tenant_id = $1`, [desertId]);
      await client.query(`UPDATE inbox.requests SET status = 'withdrawn' WHERE type = 'agent.action' AND status = 'awaiting_approval' AND tenant_id = $1`, [desertId]);
    });
    await app.close();
  });

  it('the rules (pure)', () => {
    const fig = (id: string, dailyCents: number | null, spend7Cents: number, results7: number) => ({ id, name: id, dailyCents, spend7Cents, results7 });
    const campaigns = [fig('a', 10_000, 10_000, 10), fig('b', 10_000, 10_000, 8), fig('c', 10_000, 10_000, 1), fig('d', 5_000, 3_000, 0), fig('e', 5_000, 0, 0)];
    expect(losers(campaigns).map((one) => `${one.id}:${one.why}`)).toEqual(['d:no_results', 'c:costly']);
    expect(budgetShift(campaigns, 20)).toMatchObject({ from: { id: 'c' }, to: { id: 'a' }, amountCents: 2_000 });
    expect(budgetShift(campaigns.map((one) => ({ ...one, raisable: one.id !== 'a' })), 20)).toMatchObject({ from: { id: 'c' }, to: { id: 'b' } });
    expect(budgetShift([fig('a', 10_000, 100, 1)], 20)).toBeNull();
    expect(likeness('Mega sale this weekend', 'MEGA SALE today only')).toBe(0.5);
    expect(rewriteSubject('MEGA SALE!!! Everything must go this weekend at our showroom in Dubai')).toBe('{{first_name|There}}, mega Sale! Everything must go this weekend');
    expect(weakSubjects([{ sendId: 's', templateId: 't', name: 'n', subject: 'Mega sale this weekend', status: 'draft' }], [{ subject: 'MEGA SALE today only', sent: 60, opened: 3 }, { subject: 'Mega sale', sent: 10, opened: 0 }])).toMatchObject([{ like: 'MEGA SALE today only', likeOpenRate: 0.05 }]);
  });

  it('pauses the loser, moves budget, rewrites the subject — each asks first, then can be undone', async () => {
    const before = { loser: await budget(ids.loser!), star: await budget(ids.star!) };
    const sim = await runNow({ simulation: true });
    const proposed = sim.steps.filter((step: { kind: string }) => step.kind === 'tool');
    const pause = proposed.find((step: { tool: string; input: { adCampaignId?: string } }) => step.tool === 'ads.pausePractice' && step.input.adCampaignId === ids.loser);
    expect(pause).toMatchObject({ outcome: 'dry_run', output: { decision: 'ask' } });
    const shift = proposed.find((step: { tool: string }) => step.tool === 'ads.shiftBudget');
    expect(shift.input).toMatchObject({ fromId: ids.weak, toId: ids.star });
    expect(proposed.find((step: { tool: string; input: { templateId?: string } }) => step.tool === 'content.rewriteSubject' && step.input.templateId === ids.plannedTemplate)).toMatchObject({ output: { decision: 'ask' } });
    expect(await budget(ids.loser!)).toEqual(before.loser);

    // Let the agent act on its own for these three kinds, then run for real.
    for (const type of ['pause', 'budget_change', 'content_change']) await owner.put(`/v1/agents/policies/${type}`).send({ decision: 'auto' }).expect(200);
    const run = await runNow();
    const steps = run.steps.filter((step: { kind: string }) => step.kind === 'tool');
    const paused = steps.find((step: { tool: string; input: { adCampaignId?: string } }) => step.tool === 'ads.pausePractice' && step.input.adCampaignId === ids.loser);
    expect(paused).toMatchObject({ outcome: 'executed', undoable: true, reason: expect.stringContaining('no result') });
    expect((await budget(ids.loser!)).s).toBe('paused');
    const moved = steps.find((step: { tool: string }) => step.tool === 'ads.shiftBudget');
    expect(moved).toMatchObject({ outcome: 'executed' });
    const fromBefore = Number(moved.output.from.before);
    const total = (a: { before: string; after: string }, b: { before: string; after: string }) => [Number(a.before) + Number(b.before), Number(a.after) + Number(b.after)];
    const [was, now] = total(moved.output.from, moved.output.to);
    expect(now).toBe(was);
    expect(Number(moved.output.from.after)).toBeLessThan(fromBefore);
    const rewrite = steps.find((step: { tool: string; input: { templateId?: string } }) => step.tool === 'content.rewriteSubject' && step.input.templateId === ids.plannedTemplate);
    expect(rewrite).toMatchObject({ outcome: 'executed', output: { after: expect.stringContaining('{{first_name|There}}') } });
    const version = await asAdmin(async (client) => (await client.query(`SELECT version, status, body->>'subject' AS subject FROM content.item_versions WHERE item_id = $1 ORDER BY version DESC LIMIT 1`, [ids.plannedTemplate])).rows[0]);
    expect(version).toMatchObject({ status: 'draft', subject: rewrite.output.after });

    // The practice sync keeps an agent-paused campaign paused.
    await asAdmin((client) => client.query(`UPDATE ads.campaigns SET platform_status = CASE WHEN agent_paused_at IS NOT NULL THEN platform_status ELSE 'active' END WHERE id = $1`, [ids.loser]));
    expect((await budget(ids.loser!)).s).toBe('paused');

    // Undo each (every pause, so seeded campaigns are as they were).
    for (const step of steps.filter((one: { tool: string; outcome: string }) => one.tool === 'ads.pausePractice' && one.outcome === 'executed')) await owner.post(`/v1/agents/runs/${run.id}/steps/${step.seq}/undo`).expect(200);
    expect((await budget(ids.loser!)).s).toBe('active');
    await owner.post(`/v1/agents/runs/${run.id}/steps/${moved.seq}/undo`).expect(200);
    expect(Number((await budget(moved.output.from.id)).b)).toBe(Number(moved.output.from.before));
    expect(Number((await budget(ids.star!)).b)).toBe(Number(moved.output.to.before));
    await owner.post(`/v1/agents/runs/${run.id}/steps/${rewrite.seq}/undo`).expect(200);
    const back = await asAdmin(async (client) => (await client.query(`SELECT body->>'subject' AS subject FROM content.item_versions WHERE item_id = $1 ORDER BY version DESC LIMIT 1`, [ids.plannedTemplate])).rows[0]);
    expect(back.subject).toBe(`MEGA SALE this weekend ${tag}`);
    expect(run.steps.some((step: { tool: string | null }) => step.tool?.includes('send'))).toBe(false);
  });

  it('runs on its schedule (agents:configure, audited)', async () => {
    const loop = app.get(AgentLoopService);
    // Back to the default policies: the scheduled run asks first (nothing changes on its own).
    await asAdmin((client) => client.query(`DELETE FROM agents.policies WHERE tenant_id = $1`, [desertId]));
    expect((await owner.get('/v1/agents/loops').expect(200)).body.items.find((item: { agent: string }) => item.agent === 'optimiser')).toMatchObject({ schedule: { enabled: false, everyHours: 24 } });
    await owner.put('/v1/agents/optimiser/schedule').send({ enabled: true, everyHours: 3 }).expect(400);
    await owner.put('/v1/agents/campaign/schedule').send({ enabled: true }).expect(404);
    const view = (await owner.put('/v1/agents/optimiser/schedule').send({ enabled: true, everyHours: 12 }).expect(200)).body;
    expect(view.items.find((item: { agent: string }) => item.agent === 'optimiser').schedule).toMatchObject({ enabled: true, everyHours: 12, runAs: expect.any(String) });
    for (let attempt = 0; attempt < 10; attempt++) {
      await loop.runDue();
      const row = await asAdmin(async (client) => (await client.query(`SELECT last_run_id, last_error FROM agents.schedules WHERE tenant_id = $1 AND agent = 'optimiser'`, [desertId])).rows[0]);
      if (row.last_run_id) break;
      await asAdmin((client) => client.query(`UPDATE agents.schedules SET last_run_at = NULL WHERE tenant_id = $1 AND agent = 'optimiser'`, [desertId]));
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    const schedule = await asAdmin(async (client) => (await client.query(`SELECT last_run_id, last_run_at FROM agents.schedules WHERE tenant_id = $1 AND agent = 'optimiser'`, [desertId])).rows[0]);
    expect(schedule.last_run_id).toBeTruthy();
    const run = (await owner.get(`/v1/agents/runs/${schedule.last_run_id}`).expect(200)).body;
    expect(run).toMatchObject({ agent: 'optimiser', trigger: 'loop', simulation: false });
    expect(run.steps.filter((step: { kind: string; outcome: string }) => step.kind === 'tool' && step.outcome === 'executed')).toEqual([]);
    // Not due again until its hours have passed.
    const before = schedule.last_run_id;
    await loop.runDue();
    expect((await asAdmin(async (client) => (await client.query(`SELECT last_run_id FROM agents.schedules WHERE tenant_id = $1 AND agent = 'optimiser'`, [desertId])).rows[0])).last_run_id).toBe(before);
    const audit = await asAdmin(async (client) => (await client.query(`SELECT after FROM audit.entries WHERE tenant_id = $1 AND record_type = 'agent_schedule' ORDER BY occurred_at DESC LIMIT 1`, [desertId])).rows[0]);
    expect(audit.after).toMatchObject({ enabled: true, everyHours: 12 });
    await owner.put('/v1/agents/optimiser/schedule').send({ enabled: false }).expect(200);
  });
});
