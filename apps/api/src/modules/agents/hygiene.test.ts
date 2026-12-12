// M29-05 (fake AI provider), on Desert Bloom: the Data hygiene agent finds a mistyped email domain,
// an email that is not an address, a phone that is not a real number, a stale consent, a duplicate
// pair and messy names; every finding is a proposal (data change asks by default); applied fixes can
// each be undone; duplicates are never merged (the proposal opens the Duplicates review); only
// counts go to the model.
import type { INestApplication } from '@nestjs/common';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DESERT_BLOOM_ID, DESERT_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { candidatesOf } from './hygiene-agent.service.js';
import { emailProblem, PHONE_CHECK_TAG, phoneInvalid, RECONSENT_LIST, tidyName } from './hygiene-rules.js';

const tag = Math.random().toString(36).slice(2, 7);
const digits = () => String(Math.floor(1_000_000 + Math.random() * 8_999_999));
type Step = {
  kind: string;
  tool: string;
  seq: number;
  outcome: string;
  output: Record<string, unknown>;
  input: Record<string, unknown>;
  undoable: boolean;
  inboxRequestId: string | null;
};

describe('M29-05 Data hygiene agent', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let viewer: request.Agent;
  const ids: Record<string, string> = {};
  const values = { typo: '', bad: '', dup: '' };

  const runNow = async (body: Record<string, unknown> = {}) => {
    for (let attempt = 0; ; attempt++) {
      const response = await owner.post('/v1/agents/hygiene/runs').send(body);
      if (response.status === 409 && response.body.error?.code === 'agents_stopped' && attempt < 10) {
        await new Promise((resolve) => setTimeout(resolve, 500));
        continue;
      }
      expect(response.status).toBe(200);
      return response.body as { id: string; plan: unknown; steps: Step[] };
    }
  };
  const contact = async (id: string) =>
    asAdmin(async (client) => (await client.query(`SELECT email, tags, status FROM contacts.contacts WHERE id = $1`, [id])).rows[0] as { email: string | null; tags: string[]; status: string });

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, DESERT_OWNER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    values.typo = `h${tag}@gmial.com`;
    values.bad = `h${tag}-bad@nodot`;
    values.dup = `+97150${digits()}`;
    await asAdmin(async (client) => {
      const brand = (await client.query(`SELECT id FROM tenant.brands WHERE tenant_id = $1 AND status = 'active' ORDER BY created_at LIMIT 1`, [DESERT_BLOOM_ID])).rows[0].id;
      const add = async (key: string, fields: Record<string, string>) => {
        const columns = Object.keys(fields);
        ids[key] = (
          await client.query(
            `INSERT INTO contacts.contacts (tenant_id, display_name, brand_ids, ${columns.join(', ')}) VALUES ($1, $2, ARRAY[$3]::uuid[], ${columns.map((_c, i) => `$${i + 4}`).join(', ')}) RETURNING id`,
            [DESERT_BLOOM_ID, `Hygiene ${key} ${tag}`, brand, ...Object.values(fields)],
          )
        ).rows[0].id;
      };
      await add('typo', { email: values.typo });
      await add('bad', { email: values.bad });
      await add('phone', { phone: `+9100000${digits().slice(0, 5)}` });
      await add('stale', { email: `h${tag}-stale@example.com` });
      await add('dupA', { phone: values.dup });
      await add('dupB', { whatsapp: values.dup });
      await client.query(
        `INSERT INTO contacts.consent_records (tenant_id, contact_id, purpose, status, source, occurred_at) VALUES ($1, $2, 'email', 'given', 'manual', now() - interval '30 months')`,
        [DESERT_BLOOM_ID, ids.stale],
      );
      ids.list = (await client.query(`INSERT INTO segments.segments (tenant_id, kind, name) VALUES ($1, 'list', $2) RETURNING id`, [DESERT_BLOOM_ID, `Spring offer ${tag} (copy)`])).rows[0].id;
      await client.query(`DELETE FROM agents.policies WHERE tenant_id = $1 AND action_type = 'data_change'`, [DESERT_BLOOM_ID]);
    });
  });

  afterAll(async () => {
    await asAdmin(async (client) => {
      await client.query(`UPDATE inbox.requests SET status = 'withdrawn' WHERE type = 'agent.action' AND status = 'awaiting_approval' AND tenant_id = $1`, [DESERT_BLOOM_ID]);
      await client.query(`DELETE FROM agents.policies WHERE tenant_id = $1 AND action_type = 'data_change'`, [DESERT_BLOOM_ID]);
      await client.query(`UPDATE agents.settings SET stale_consent_months = 24 WHERE tenant_id = $1`, [DESERT_BLOOM_ID]);
      await client.query(`UPDATE contacts.contacts SET status = 'archived', archived_at = now() WHERE id = ANY($1::uuid[])`, [
        Object.entries(ids)
          .filter(([key]) => key !== 'list')
          .map(([, id]) => id),
      ]);
      await client.query(`UPDATE segments.segments SET status = 'archived' WHERE id = $1`, [ids.list]);
    });
    await app.close();
  });

  it('the rules (pure); only counts reach the model', () => {
    expect(emailProblem('asha@gmial.com')).toEqual({
      kind: 'typo',
      fixed: 'asha@gmail.com',
    });
    expect(emailProblem('asha@nodot')).toEqual({ kind: 'invalid' });
    expect(emailProblem('asha@gmail.com')).toBeNull();
    expect(phoneInvalid('+910000012345')).toBe(true);
    expect(phoneInvalid('+919812345678')).toBe(false);
    expect(tidyName('  Diwali   offer  ')).toBe('Diwali offer');
    expect(tidyName('Copy of Spring sale (2)')).toBe('Spring sale');
    expect(tidyName('SUMMER SALE 2026')).toBe('Summer sale 2026');
    expect(tidyName('Eid launch')).toBeNull();
    const candidates = candidatesOf({
      duplicates: 2,
      emailTypos: [{ id: 'a', from: 'x@gmial.com', to: 'x@gmail.com' }],
      badEmails: [],
      badPhones: ['b'],
      staleConsents: [],
      names: [{ kind: 'list', id: 'c', from: 'Secret (copy)', to: 'Secret' }],
    });
    expect(candidates.map((one) => one.tool)).toEqual(['hygiene.counts', 'hygiene.reviewDuplicates', 'hygiene.fixEmails', 'hygiene.tagPhones', 'hygiene.rename']);
    const shown = JSON.stringify(candidates.map((one) => [one.title, one.reason]));
    expect(shown).not.toMatch(/gmial|gmail|Secret/);
    expect(
      candidatesOf({
        duplicates: 0,
        emailTypos: [],
        badEmails: [],
        badPhones: [],
        staleConsents: [],
        names: [],
      }),
    ).toEqual([]);
  });

  it('counts, the stale-consent age and who may see or change it', async () => {
    const overview = (await owner.get('/v1/agents/hygiene').expect(200)).body;
    expect(overview).toMatchObject({
      staleConsentMonths: 24,
      canConfigure: true,
      canApply: true,
    });
    for (const key of ['duplicates', 'emailTypos', 'badEmails', 'badPhones', 'staleConsents', 'names']) expect(overview.counts[key]).toBeGreaterThanOrEqual(1);
    await viewer.get('/v1/agents/hygiene').expect(403);
    await owner.put('/v1/agents/hygiene/settings').send({ staleConsentMonths: 3 }).expect(400);
    const saved = (await owner.put('/v1/agents/hygiene/settings').send({ staleConsentMonths: 36 }).expect(200)).body;
    expect(saved.staleConsentMonths).toBe(36);
    // 30 months is not stale at 36.
    const counts = saved.counts.staleConsents;
    await owner.put('/v1/agents/hygiene/settings').send({ staleConsentMonths: 24 }).expect(200);
    expect((await owner.get('/v1/agents/hygiene').expect(200)).body.counts.staleConsents).toBe(counts + 1);
    const audit = await asAdmin(
      async (client) => (await client.query(`SELECT after FROM audit.entries WHERE tenant_id = $1 AND record_type = 'hygiene_settings' ORDER BY occurred_at DESC LIMIT 1`, [DESERT_BLOOM_ID])).rows[0],
    );
    expect(audit.after).toEqual({ staleConsentMonths: 24 });
  });

  it('every finding asks first; once allowed, each fix applies and can be undone; duplicates are never merged', async () => {
    const asked = await runNow();
    const proposals = asked.steps.filter((step) => step.kind === 'tool' && step.tool !== 'hygiene.counts');
    expect(proposals.length).toBeGreaterThanOrEqual(6);
    expect(proposals.every((step) => step.outcome === 'approval_requested' && step.inboxRequestId)).toBe(true);
    expect(JSON.stringify(asked.plan)).not.toContain(tag);
    expect((await contact(ids.typo!)).email).toBe(values.typo);

    // The company lets data changes happen on their own (again if another file just reset policies).
    let run = asked;
    for (let attempt = 0; attempt < 5; attempt++) {
      await owner.put('/v1/agents/policies/data_change').send({ decision: 'auto' }).expect(200);
      run = await runNow();
      if (run.steps.every((step) => step.outcome !== 'approval_requested')) break;
    }
    const step = (tool: string) => run.steps.find((one) => one.tool === tool)!;
    expect(step('hygiene.fixEmails')).toMatchObject({
      outcome: 'executed',
      undoable: true,
    });
    expect((await contact(ids.typo!)).email).toBe(`h${tag}@gmail.com`);
    // M29 fix #3: the step keeps no email address for the undo (contact id and the two domains only).
    const kept = await asAdmin(async (client) => (await client.query(`SELECT undo_data, output FROM ai.run_steps WHERE run_id = $1 AND seq = $2`, [run.id, step('hygiene.fixEmails').seq])).rows[0]);
    expect(JSON.stringify(kept)).not.toContain('@');
    expect(kept.undo_data.changes).toContainEqual({ id: ids.typo, fromDomain: values.typo!.split('@')[1], toDomain: 'gmail.com' });
    expect(step('hygiene.suppressEmails')).toMatchObject({
      outcome: 'executed',
      undoable: true,
    });
    const suppressed = async () =>
      asAdmin(
        async (client) => (await client.query(`SELECT count(*)::int AS n FROM email.suppressions WHERE tenant_id = $1 AND email = $2 AND lifted_at IS NULL`, [DESERT_BLOOM_ID, values.bad])).rows[0].n,
      );
    expect(await suppressed()).toBe(1);
    expect((await contact(ids.bad!)).email).toBe(values.bad);
    expect(step('hygiene.tagPhones')).toMatchObject({ outcome: 'executed' });
    expect((await contact(ids.phone!)).tags).toContain(PHONE_CHECK_TAG);
    expect(step('hygiene.askConsentAgain')).toMatchObject({
      outcome: 'executed',
    });
    const onList = async () =>
      asAdmin(
        async (client) =>
          (
            await client.query(`SELECT count(*)::int AS n FROM segments.list_members m JOIN segments.segments l ON l.id = m.list_id WHERE l.tenant_id = $1 AND l.name = $2 AND m.contact_id = $3`, [
              DESERT_BLOOM_ID,
              RECONSENT_LIST,
              ids.stale,
            ])
          ).rows[0].n,
      );
    expect(await onList()).toBe(1);
    expect(step('hygiene.reviewDuplicates')).toMatchObject({
      outcome: 'executed',
      output: { review: '/audience/duplicates', merged: 0 },
    });
    expect((await contact(ids.dupA!)).status).toBe('active');
    expect((await contact(ids.dupB!)).status).toBe('active');
    const rename = run.steps.find((one) => one.tool === 'hygiene.rename' && one.input.id === ids.list);
    expect(rename).toMatchObject({
      outcome: 'executed',
      output: { to: `Spring offer ${tag}` },
    });

    for (const tool of ['hygiene.fixEmails', 'hygiene.suppressEmails', 'hygiene.tagPhones', 'hygiene.askConsentAgain'])
      await owner.post(`/v1/agents/runs/${run.id}/steps/${step(tool).seq}/undo`).expect(200);
    await owner.post(`/v1/agents/runs/${run.id}/steps/${rename!.seq}/undo`).expect(200);
    expect((await contact(ids.typo!)).email).toBe(values.typo);
    expect(await suppressed()).toBe(0);
    expect((await contact(ids.phone!)).tags).not.toContain(PHONE_CHECK_TAG);
    expect(await onList()).toBe(0);
    const name = await asAdmin(async (client) => (await client.query(`SELECT name FROM segments.segments WHERE id = $1`, [ids.list])).rows[0].name);
    expect(name).toBe(`Spring offer ${tag} (copy)`);
    await owner.post(`/v1/agents/runs/${run.id}/steps/${step('hygiene.reviewDuplicates').seq}/undo`).expect(409);
  });
});
