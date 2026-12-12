// M27-05: always-on holdout groups. Pure: the same people stay in (raising the share keeps them),
// the settings' input, and what a period's figures say (not enough data, proven only when the 95%
// interval is above zero). Over the API: company:edit changes them (audited), campaigns:view reads,
// a brand-limited person sees only their brands; the Compliance guard blocks holdout people from
// marketing messages only (company-wide, and per brand when the message's brand is known); a share
// change starts a new period; the results count the people and buyers on each side; erased people drop out.
import type { INestApplication } from '@nestjs/common';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AGENCY, LOTUS_ID, LOTUS_MANAGER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { ComplianceGuardService } from '../compliance/compliance-guard.service.js';
import { inHoldout, readHoldout, readHoldoutInput } from './holdout-rules.js';

const unique = () => Math.random().toString(36).slice(2, 8);

describe('M27-05 holdout rules', () => {
  it('the same people stay in; a bigger share keeps everyone already in; about the share', () => {
    const h = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const people = Array.from({ length: 4000 }, (_, i) => `p${i}`);
    const at5 = people.filter((p) => inHoldout(h, p, 5));
    const at10 = people.filter((p) => inHoldout(h, p, 10));
    expect(at5.every((p) => at10.includes(p))).toBe(true);
    expect(at5.length).toBeGreaterThan(140);
    expect(at5.length).toBeLessThan(260);
    expect(people.filter((p) => inHoldout(h, p, 5))).toEqual(at5);
  });

  it('reads the settings: on/off and 1–20 % in 0.1 steps; anything else refused', () => {
    const ok: { field: string; code: string }[] = [];
    expect(readHoldoutInput({ enabled: true, share: '7.5' }, ok as never)).toEqual({ enabled: true, share: 7.5 });
    expect(ok).toEqual([]);
    const bad: { field: string; code: string }[] = [];
    readHoldoutInput({ enabled: 'yes', share: 25, extra: 1 }, bad as never);
    expect(bad.map((p) => `${p.field}:${p.code}`)).toEqual(['extra:field_invalid', 'enabled:field_invalid', 'share:holdout_share_invalid']);
    const fine: { field: string; code: string }[] = [];
    readHoldoutInput({ share: 0.5 }, fine as never);
    readHoldoutInput({ share: 5.25 }, fine as never);
    expect(fine.map((p) => p.code)).toEqual(['holdout_share_invalid', 'holdout_share_invalid']);
  });

  it('what a period says: not enough data with what is missing; proven only when the interval is above zero', () => {
    const few = readHoldout({ people: 40, buyers: 2, revenue: 100 }, { people: 900, buyers: 90, revenue: 9000 });
    expect(few).toMatchObject({ enough: false, verdict: 'not_enough', difference: null, missing: { holdoutPeople: 60, restPeople: 0, holdoutBuyers: 8, restBuyers: 0 } });
    const proven = readHoldout({ people: 1000, buyers: 50, revenue: 50_000 }, { people: 19_000, buyers: 1520, revenue: 1_900_000 });
    expect(proven.verdict).toBe('proven');
    expect(proven.difference!.low).toBeGreaterThan(0);
    expect(proven.lift).toBeCloseTo(0.6, 5);
    expect(proven.holdout).toMatchObject({ rate: 0.05, revenuePerPerson: 50 });
    expect(proven.rest.revenuePerPerson).toBe(100);
    const unclear = readHoldout({ people: 1000, buyers: 50, revenue: 0 }, { people: 1000, buyers: 55, revenue: 0 });
    expect(unclear.verdict).toBe('no_proof');
  });
});

describe('M27-05 holdouts over the API', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let manager: request.Agent;
  let viewer: request.Agent;
  let agency: request.Agent;
  let home: string;
  let kids: string;
  const people: string[] = [];

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    manager = await signedIn(app, mailer, LOTUS_MANAGER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    agency = await signedIn(app, mailer, AGENCY);
    await agency.put('/v1/session/company').send({ companyId: LOTUS_ID }).expect(200);
    const brands = (await owner.get('/v1/brands').expect(200)).body.items as { id: string; name: string }[];
    home = brands.find((brand) => brand.name === 'Lotus Home')!.id;
    kids = brands.find((brand) => brand.name === 'Lotus Kids')!.id;
    for (let index = 0; index < 40; index += 1) {
      const firstName = `Ho${unique()}`;
      const id = (await owner.post('/v1/contacts').send({ firstName, email: `${firstName.toLowerCase()}@example.in`, brandIds: [home] }).expect(201)).body.id as string;
      await owner.post(`/v1/contacts/${id}/consent`).send({ purpose: 'email', status: 'given' }).expect(201);
      people.push(id);
    }
  }, 120_000);
  afterAll(async () => {
    // Other test files share this company: every holdout goes off again.
    await asAdmin((admin) => admin.query(`UPDATE experiments.holdouts SET enabled = false WHERE tenant_id = $1`, [LOTUS_ID]));
    await app?.close();
  });

  it('reading needs campaigns:view, changing needs company:edit; a brand-limited person sees only their brands', async () => {
    const seen = (await viewer.get('/v1/experiments/holdouts').expect(200)).body;
    expect(seen.can.edit).toBe(false);
    expect(seen.items[0]).toMatchObject({ scope: 'company', enabled: false, share: 5, periods: [] });
    expect(seen.items.filter((item: { scope: string }) => item.scope === 'brand').length).toBeGreaterThanOrEqual(2);
    await viewer.put('/v1/experiments/holdouts/company').send({ enabled: true }).expect(403);
    const limited = (await agency.get('/v1/experiments/holdouts').expect(200)).body;
    expect(limited.items.map((item: { scope: string; brandName: string }) => `${item.scope}:${item.brandName}`)).toEqual(['brand:Lotus Home']);
    await agency.put('/v1/experiments/holdouts/company').send({ enabled: true }).expect((r) => expect([403, 404]).toContain(r.status));
    await manager.put(`/v1/experiments/holdouts/brands/${kids}`).send({ share: 30 }).expect(400);
    await manager.put('/v1/experiments/holdouts/brands/not-a-brand').send({ enabled: true }).expect(404);
  });

  it('the guard holds the company-wide holdout out of marketing only; a share change starts a new period; audited', async () => {
    // The company-wide holdout may exist already (off): another file's route check may have saved it.
    const auditFrom = Number((await asAdmin((admin) => admin.query(`SELECT coalesce(max(seq), 0) AS seq FROM audit.entries`))).rows[0].seq);
    const on = (await manager.put('/v1/experiments/holdouts/company').send({ enabled: true, share: 20 }).expect(200)).body;
    const company = on.items.find((item: { scope: string }) => item.scope === 'company');
    expect(company).toMatchObject({ enabled: true, share: 20 });
    expect(company.periods).toHaveLength(1);
    const holdoutId = (await asAdmin((admin) => admin.query(`SELECT id FROM experiments.holdouts WHERE tenant_id = $1 AND brand_id IS NULL`, [LOTUS_ID]))).rows[0].id as string;
    const held = people.filter((id) => inHoldout(holdoutId, id, 20));
    expect(held.length).toBeGreaterThan(0);
    expect(held.length).toBeLessThan(people.length);

    const guard = app.get(ComplianceGuardService);
    const promo = await guard.checkMany(LOTUS_ID, { channel: 'email', category: 'promotional', stage: 'schedule', brandId: home }, people.map((contactId) => ({ contactId })));
    people.forEach((id, index) => {
      const codes = promo[index]!.reasons.map((r) => r.code);
      expect(codes.includes('holdout')).toBe(held.includes(id));
    });
    const blocked = promo[people.indexOf(held[0]!)]!;
    expect(blocked.decision).toBe('block');
    expect(blocked.reasons.find((r) => r.code === 'holdout')!.message).toMatch(/holdout group/);
    const service = await guard.checkMany(LOTUS_ID, { channel: 'email', category: 'transactional', stage: 'schedule' }, held.map((contactId) => ({ contactId })));
    expect(service.every((result) => !result.reasons.some((r) => r.code === 'holdout'))).toBe(true);
    // Fix round 1: every marketing category is held out — WhatsApp 'marketing' and India SMS
    // 'service-explicit' too; service and transactional ones still go.
    const heldCodes = async (channel: 'whatsapp' | 'sms', category: 'marketing' | 'service-explicit' | 'service' | 'transactional') =>
      (await guard.checkMany(LOTUS_ID, { channel, category, stage: 'schedule', brandId: home }, held.map((contactId) => ({ contactId })))).map((result) => ({
        held: result.reasons.some((r) => r.code === 'holdout'),
        decision: result.decision,
      }));
    for (const [channel, category] of [['whatsapp', 'marketing'], ['sms', 'service-explicit']] as const) {
      const results = await heldCodes(channel, category);
      expect(results.every((result) => result.held && result.decision === 'block')).toBe(true);
    }
    for (const [channel, category] of [['sms', 'service'], ['whatsapp', 'transactional'], ['sms', 'transactional']] as const) {
      expect((await heldCodes(channel, category)).some((result) => result.held)).toBe(false);
    }

    // The same share again: still one period; a new share: a new one.
    await manager.put('/v1/experiments/holdouts/company').send({ share: 20 }).expect(200);
    const changed = (await manager.put('/v1/experiments/holdouts/company').send({ share: 10 }).expect(200)).body.items.find((item: { scope: string }) => item.scope === 'company');
    expect(changed.periods).toHaveLength(2);
    expect(changed.periods[1].endedAt).not.toBeNull();
    expect(changed.periods[0]).toMatchObject({ share: 10, endedAt: null });
    await manager.put('/v1/experiments/holdouts/company').send({ enabled: false }).expect(200);
    // Since this test began: on at 20 %, the new share 10 % (the same share again changed nothing), off.
    const audit = (await asAdmin((admin) => admin.query(`SELECT after FROM audit.entries WHERE record_type = 'holdout' AND record_id = $1 AND seq > $2 ORDER BY seq`, [holdoutId, auditFrom]))).rows as { after: Record<string, unknown> }[];
    expect(audit.map((entry) => `${entry.after.enabled ?? '-'}:${entry.after.share ?? '-'}:${entry.after.newPeriod ?? false}`)).toEqual(['true:20:true', '-:10:true', 'false:-:false']);
    const off = await guard.checkMany(LOTUS_ID, { channel: 'email', category: 'promotional', stage: 'schedule' }, held.map((contactId) => ({ contactId })));
    expect(off.every((result) => !result.reasons.some((r) => r.code === 'holdout'))).toBe(true);
  });

  it('a brand holdout applies to that brand’s messages; the results count people and buyers on each side; erased people drop out', async () => {
    const answer = (await manager.put(`/v1/experiments/holdouts/brands/${home}`).send({ enabled: true, share: 20 }).expect(200)).body;
    const brand = answer.items.find((item: { brandId: string }) => item.brandId === home);
    expect(brand).toMatchObject({ scope: 'brand', enabled: true, share: 20 });
    const holdoutId = (await asAdmin((admin) => admin.query(`SELECT id FROM experiments.holdouts WHERE tenant_id = $1 AND brand_id = $2`, [LOTUS_ID, home]))).rows[0].id as string;
    const held = people.filter((id) => inHoldout(holdoutId, id, 20));
    const guard = app.get(ComplianceGuardService);
    const forHome = await guard.checkMany(LOTUS_ID, { channel: 'email', category: 'promotional', stage: 'schedule', brandId: home }, held.map((contactId) => ({ contactId })));
    expect(forHome.every((result) => result.reasons.some((r) => r.code === 'holdout'))).toBe(true);
    const forKids = await guard.checkMany(LOTUS_ID, { channel: 'email', category: 'promotional', stage: 'schedule', brandId: kids }, held.map((contactId) => ({ contactId })));
    expect(forKids.every((result) => !result.reasons.some((r) => r.code === 'holdout'))).toBe(true);

    // Purchases after the period started: two held-out buyers, three others.
    const rest = people.filter((id) => !held.includes(id));
    const buyers = [...held.slice(0, 2), ...rest.slice(0, 3)];
    for (const id of buyers) await asAdmin((admin) => admin.query(`INSERT INTO contacts.events (tenant_id, contact_id, type, occurred_at, amount, currency, source, summary) VALUES ($1, $2, 'purchase', now() + interval '1 second', 1000, 'INR', 'manual', '{}')`, [LOTUS_ID, id]));
    await new Promise((resolve) => setTimeout(resolve, 1200));
    const read = async () => (await viewer.get('/v1/experiments/holdouts').expect(200)).body.items.find((item: { brandId: string }) => item.brandId === home).periods[0];
    const before = await read();
    expect(before.holdout.buyers).toBe(2);
    expect(before.rest.buyers).toBeGreaterThanOrEqual(3);
    expect(before.holdout.people).toBeGreaterThanOrEqual(held.length);
    expect(before.verdict).toBe('not_enough');
    expect(before.missing.holdoutBuyers).toBe(8);
    expect(before.holdout.revenuePerPerson).toBeGreaterThan(0);
    // Erasing a held-out buyer removes them from the counts.
    await asAdmin((admin) => admin.query(`UPDATE contacts.contacts SET erased_at = now() WHERE id = $1`, [held[0]]));
    const after = await read();
    expect(after.holdout.people).toBe(before.holdout.people - 1);
    expect(after.holdout.buyers).toBe(1);
  });

  it('fix round 1: the page reads the newest 12 periods only, in one pass; each period still splits its own share', async () => {
    await manager.put(`/v1/experiments/holdouts/brands/${kids}`).send({ enabled: true, share: 1 }).expect(200);
    for (let share = 2; share <= 15; share += 1) await manager.put(`/v1/experiments/holdouts/brands/${kids}`).send({ share }).expect(200);
    const item = (await viewer.get('/v1/experiments/holdouts').expect(200)).body.items.find((entry: { brandId: string }) => entry.brandId === kids);
    expect(item.periods).toHaveLength(12);
    expect(item.olderPeriods).toBe(3);
    expect(item.periods.map((period: { share: number }) => period.share)).toEqual([15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4]);
    const holdoutId = (await asAdmin((admin) => admin.query(`SELECT id FROM experiments.holdouts WHERE tenant_id = $1 AND brand_id = $2`, [LOTUS_ID, kids]))).rows[0].id as string;
    const kidsPeople = (await asAdmin((admin) => admin.query(`SELECT id FROM contacts.contacts WHERE tenant_id = $1 AND status = 'active' AND erased_at IS NULL AND merged_into IS NULL AND $2::uuid = ANY(brand_ids)`, [LOTUS_ID, kids]))).rows.map((row) => row.id as string);
    for (const period of item.periods as { share: number; holdout: { people: number }; rest: { people: number } }[]) {
      expect(period.holdout.people + period.rest.people).toBe(kidsPeople.length);
      expect(period.holdout.people).toBe(kidsPeople.filter((id) => inHoldout(holdoutId, id, period.share)).length);
    }
    await manager.put(`/v1/experiments/holdouts/brands/${kids}`).send({ enabled: false }).expect(200);
  });
});
