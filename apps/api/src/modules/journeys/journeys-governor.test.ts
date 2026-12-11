// M20 fix round 1 (review issues 3 and 4): the Send Governor and the journey, loyalty senders.
// - "Test with a contact" only looks (stage check) for email and push: nothing goes into the ledger.
// - A journey push or email step is admitted under the step's own reference; a provider failure
//   gives the place back and the retry reuses the same reference (counted once when it goes).
// - The loyalty email (as the lead auto-reply, survey and event mail) gives its place back when
//   the provider fails.
import type { INestApplication } from '@nestjs/common';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { LOTUS_ID, LOTUS_OWNER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { SendsService } from '../email/sends.service.js';
import { permissionsOf } from '../identity/permissions.js';
import { LoyaltyMailService } from '../loyalty/loyalty-mail.service.js';
import { PUSH_DELIVERY, type PushDelivery } from '../push/push-delivery.js';
import { JourneyEngine } from './journey-engine.js';
import { JourneysService } from './journeys.service.js';

const unique = () => Math.random().toString(36).slice(2, 8);
const PROMO = 'e3a10000-0000-4000-8000-400000000001'; // Lotus Home, "Winter sale preview email (EN)", promotional
/** 11:30 in Kolkata on a coming day: inside India's promotional window and outside quiet hours. */
const noonIst = (daysAhead: number) => {
  const at = new Date();
  at.setUTCDate(at.getUTCDate() + daysAhead);
  at.setUTCHours(6, 0, 0, 0);
  return at;
};

describe('M20 fix round 1: the Send Governor for journeys, previews and other senders', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let engine: JourneyEngine;
  let home: string;
  let ownerId: string;
  const journeys: string[] = [];
  const contacts: string[] = [];

  const company = () => ({ tenantId: LOTUS_ID, role: 'owner' as const, userId: ownerId, userName: 'Owner', permissions: permissionsOf('owner'), brandIds: null });
  const tick = (at: Date) => engine.runCompany(LOTUS_ID, at, { journeyIds: journeys });
  const createLive = async (nodes: { id: string; type: string; config: Record<string, unknown> }[]) => {
    const definition = {
      trigger: { kind: 'manual' },
      entry: { reEntry: 'after_exit' },
      start: nodes[0]!.id,
      nodes: nodes.map((node, index) => ({ position: { x: 0, y: index * 120 }, ...node })),
      edges: nodes.slice(1).map((node, index) => ({ from: nodes[index]!.id, to: node.id })),
    };
    const made = await owner.post('/v1/journeys').send({ brandId: home, name: `Governor ${unique()}`, definition });
    if (made.status !== 201) throw new Error(`create failed: ${JSON.stringify(made.body)}`);
    journeys.push(made.body.id);
    await owner.post(`/v1/journeys/${made.body.id}/activate`).expect(200);
    return made.body.id as string;
  };
  const person = async () => {
    const created = (await owner.post('/v1/contacts').send({ firstName: `Gov${unique()}`, lastName: 'Test', email: `gov-${unique()}@journeys-governor.example`, brandIds: [home], language: 'en' }).expect(201)).body;
    contacts.push(created.id);
    await owner.post(`/v1/contacts/${created.id}/consent`).send({ purpose: 'email', status: 'given' }).expect(201);
    // Push consent comes from the browser's subscription (not a person's form).
    await asAdmin((admin) => admin.query(`INSERT INTO contacts.consent_records (tenant_id, contact_id, purpose, status, source, occurred_at) VALUES ($1, $2, 'push', 'given', 'form', now() - interval '1 day')`, [LOTUS_ID, created.id]));
    await asAdmin((admin) => admin.query(`INSERT INTO push.subscriptions (tenant_id, brand_id, contact_id, platform, endpoint) VALUES ($1, $2, $3, 'web', $4)`, [LOTUS_ID, home, created.id, `https://push.mock.example/${created.id}`]));
    return created.id as string;
  };
  const ledgerOf = (contactId: string) =>
    asAdmin(async (admin) => (await admin.query<{ ref: string; channel: string; decision: string }>('SELECT ref, channel, decision FROM channels.governor_ledger WHERE contact_id = $1 ORDER BY id', [contactId])).rows);
  const enrol = async (journeyId: string, contactId: string) => (await owner.post(`/v1/journeys/${journeyId}/enrolments`).send({ contactId }).expect(201)).body.enrolmentId as string;
  const stepOf = async (enrolmentId: string, nodeId: string) =>
    asAdmin(async (admin) => (await admin.query<{ id: string; status: string; outcome: string | null }>('SELECT id, status, outcome FROM journeys.steps WHERE enrolment_id = $1 AND node_id = $2', [enrolmentId, nodeId])).rows[0]!);

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    engine = app.get(JourneyEngine);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    await asAdmin(async (admin) => {
      home = (await admin.query<{ id: string }>(`SELECT id FROM tenant.brands WHERE tenant_id = $1 AND name = 'Lotus Home'`, [LOTUS_ID])).rows[0]!.id;
      ownerId = (await admin.query<{ id: string }>('SELECT id FROM identity.users WHERE email = $1', [LOTUS_OWNER])).rows[0]!.id;
    });
  }, 60_000);

  afterAll(async () => {
    vi.restoreAllMocks();
    await asAdmin(async (admin) => {
      await admin.query('DELETE FROM journeys.messages WHERE journey_id = ANY($1::uuid[])', [journeys]);
      await admin.query('DELETE FROM journeys.step_effects WHERE step_id IN (SELECT id FROM journeys.steps WHERE journey_id = ANY($1::uuid[]))', [journeys]);
      await admin.query('DELETE FROM journeys.trigger_log WHERE journey_id = ANY($1::uuid[])', [journeys]);
      await admin.query('DELETE FROM journeys.steps WHERE journey_id = ANY($1::uuid[])', [journeys]);
      await admin.query('DELETE FROM journeys.enrolments WHERE journey_id = ANY($1::uuid[])', [journeys]);
      await admin.query('DELETE FROM journeys.events WHERE contact_id = ANY($1::uuid[])', [contacts]);
      await admin.query('DELETE FROM journeys.versions WHERE journey_id = ANY($1::uuid[])', [journeys]);
      await admin.query('DELETE FROM journeys.journeys WHERE id = ANY($1::uuid[])', [journeys]);
      await admin.query('DELETE FROM push.subscriptions WHERE contact_id = ANY($1::uuid[])', [contacts]);
      await admin.query('DELETE FROM loyalty.messages WHERE member_id IN (SELECT id FROM loyalty.members WHERE contact_id = ANY($1::uuid[]))', [contacts]);
      await admin.query('DELETE FROM loyalty.members WHERE contact_id = ANY($1::uuid[])', [contacts]);
      await admin.query('DELETE FROM channels.governor_ledger WHERE contact_id = ANY($1::uuid[])', [contacts]);
      await admin.query(`UPDATE contacts.contacts SET status = 'archived' WHERE id = ANY($1::uuid[])`, [contacts]);
    });
    await app?.close();
  });

  it('issue 3: "Test with a contact" for an email and a push step adds nothing to the Governor’s ledger', async () => {
    const journey = await createLive([
      { id: 'mail', type: 'send_email', config: { templateId: PROMO } },
      { id: 'push', type: 'send_push', config: { title: 'Winter sale', body: 'Up to 40% off', category: 'promotional' } },
    ]);
    const contact = await person();
    const result = await app.get(JourneysService).test(company(), journey, { contactId: contact }, 'en', noonIst(1));
    // Both steps reached the guard (nothing skipped before it).
    expect(result.path.map((step: { nodeId: string; result: string }) => [step.nodeId, step.result.startsWith('would_')])).toEqual([
      ['mail', true],
      ['push', true],
    ]);
    expect(result.path.map((step: { result: string }) => step.result)).not.toContain('would_be_skipped');
    expect(await ledgerOf(contact)).toEqual([]);
  });

  it('issue 4: a journey push that fails gives its place back; the retry reuses the step’s reference and counts once', async () => {
    const journey = await createLive([{ id: 'push', type: 'send_push', config: { title: 'Winter sale', body: 'Up to 40% off', category: 'promotional' } }]);
    const contact = await person();
    const enrolment = await enrol(journey, contact);
    const delivery = app.get<PushDelivery>(PUSH_DELIVERY);
    const failing = vi.spyOn(delivery, 'mock').mockResolvedValue({ ok: false, failure: 'provider_unreachable' });
    const at = noonIst(2);
    await tick(at);
    const step = await stepOf(enrolment, 'push');
    expect(step.outcome).toBe('provider_unreachable');
    // The place was given back (nothing admitted stays for a message that did not go).
    expect((await ledgerOf(contact)).filter((row) => row.decision === 'allow')).toEqual([]);
    failing.mockRestore();
    await tick(new Date(at.getTime() + 24 * 60 * 60_000 - 60_000));
    expect((await stepOf(enrolment, 'push')).status).toBe('done');
    expect((await ledgerOf(contact)).filter((row) => row.decision === 'allow')).toEqual([{ ref: `journey-push:${step.id}`, channel: 'push', decision: 'allow' }]);
  });

  it('issue 4: a journey email the provider refuses gives its place back', async () => {
    const journey = await createLive([{ id: 'mail', type: 'send_email', config: { templateId: PROMO } }]);
    const contact = await person();
    const enrolment = await enrol(journey, contact);
    const failing = vi.spyOn(app.get(SendsService), 'deliver').mockResolvedValue({ messageId: null, failure: 'provider_rejected' });
    let calls = 0;
    try {
      await tick(noonIst(3));
    } finally {
      calls = failing.mock.calls.length;
      failing.mockRestore();
    }
    expect(calls).toBeGreaterThan(0);
    const step = await stepOf(enrolment, 'mail');
    expect(step.outcome).toBe('provider_rejected');
    expect((await ledgerOf(contact)).filter((row) => row.decision === 'allow')).toEqual([]);
  });

  it('issue 4: a loyalty email the provider refuses gives its place back', async () => {
    // A member of its own (the sample members may be changed by other suites).
    const contactId = await person();
    const member = await asAdmin(
      async (admin) => (await admin.query<{ id: string; contact_id: string }>(`INSERT INTO loyalty.members (tenant_id, contact_id, joined_via) VALUES ($1, $2, 'manual') RETURNING id, contact_id`, [LOTUS_ID, contactId])).rows[0],
    );
    expect(member).toBeDefined();
    const at = new Date(noonIst(4).getTime() + Math.floor(Math.random() * 1000));
    const before = await asAdmin(async (admin) => (await admin.query(`SELECT 1 FROM channels.governor_ledger WHERE contact_id = $1 AND decided_at = $2`, [member!.contact_id, at])).rowCount);
    expect(before).toBe(0);
    const deliver = vi.spyOn(app.get(SendsService), 'deliver').mockResolvedValue({ messageId: null, failure: 'provider_rejected' });
    const key = `governor-test:${unique()}`;
    let calls = 0;
    try {
      expect(await app.get(LoyaltyMailService).send(LOTUS_ID, member!.id, 'points_expiring', key, { points: 10, date: '2027-01-01' }, at)).toBe('failed');
    } finally {
      calls = deliver.mock.calls.length;
      deliver.mockRestore();
      await asAdmin((admin) => admin.query('DELETE FROM loyalty.messages WHERE key = $1', [key]));
    }
    expect(calls).toBeGreaterThan(0);
    const left = await asAdmin(async (admin) => (await admin.query(`SELECT decision FROM channels.governor_ledger WHERE contact_id = $1 AND decided_at = $2 AND decision = 'allow'`, [member!.contact_id, at])).rows);
    expect(left).toEqual([]);
  });
});
