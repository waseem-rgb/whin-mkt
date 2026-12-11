import type { INestApplication } from '@nestjs/common';
import type request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DESERT_BLOOM_ID, DESERT_OWNER, LOTUS_ID, LOTUS_MANAGER, LOTUS_MARKETER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { Database } from '../../database/database.js';
import type { RaiseInput, Requester } from './inbox-types.js';
import { InboxService } from './inbox.service.js';
import { SAMPLE_AGENT_PROPOSAL } from './sample-agent-proposal.js';

type Person = { id: string; name: string };

async function personOf(email: string): Promise<Person> {
  return asAdmin(async (admin) => (await admin.query('SELECT id, name FROM identity.users WHERE email = $1', [email])).rows[0]);
}

function auditOf(recordId: string) {
  return asAdmin(async (admin) => (await admin.query('SELECT * FROM audit.entries WHERE record_id = $1 ORDER BY seq', [recordId])).rows);
}

describe('Inbox and approvals (M00-08)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let manager: request.Agent;
  let marketer: request.Agent;
  let viewer: request.Agent;
  let desertOwner: request.Agent;
  let priya: Person;
  let kavya: Person;
  let arjun: Person;

  /** Raises a request in Lotus Retail, as a module would inside its own transaction. */
  function raise(by: Requester, input: Partial<RaiseInput> = {}, tenantId = LOTUS_ID): Promise<string> {
    return app.get(Database).inTenant(tenantId, (client) =>
      app.get(InboxService).raise(client, {
        type: SAMPLE_AGENT_PROPOSAL,
        title: `Test request ${Math.random().toString(36).slice(2, 8)}`,
        record: { type: 'campaign', label: 'Test campaign' },
        requestedBy: by,
        before: { subject: 'Old' },
        after: { subject: 'New' },
        reasons: [{ code: 'audience_over_limit', params: { audience: 120000, limit: 5000 } }],
        ...input,
      }),
    );
  }
  const asPerson = (person: Person): Requester => ({ type: 'user', ...person });
  const agentFor = (person: Person, agentName = 'Strategist'): Requester => ({ type: 'agent', agentName, onBehalfOf: person });

  const waitingIds = async (agent: request.Agent) => ((await agent.get('/v1/inbox').expect(200)).body.items as { id: string }[]).map((item) => item.id);
  const count = async (agent: request.Agent) => (await agent.get('/v1/inbox/count').expect(200)).body.count as number;

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    manager = await signedIn(app, mailer, LOTUS_MANAGER);
    marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    desertOwner = await signedIn(app, mailer, DESERT_OWNER);
    [priya, kavya, arjun] = await Promise.all([personOf(LOTUS_OWNER), personOf(LOTUS_MANAGER), personOf(LOTUS_MARKETER)]);
  });
  afterAll(async () => {
    await app.close();
  });
  beforeEach(resetSignInLimits);

  describe('a request: before/after, reasons and history', () => {
    it('is raised with before and after, reasons in the reader’s words (lakh grouping) and a "raised" history entry, audited', async () => {
      const id = await raise(asPerson(arjun), { audienceSize: 120000, before: { subject: 'Old', apiKey: 'sk-live-123' }, after: { subject: 'New', apiKey: 'sk-live-456' } });
      const detail = (await owner.get(`/v1/inbox/${id}`).expect(200)).body;
      expect(detail).toMatchObject({
        status: 'awaiting_approval',
        typeName: 'Sample request',
        requestedBy: { type: 'user', id: arjun.id, name: arjun.name, agentName: null },
        audienceSize: 120000,
        risk: 'normal',
        sample: false,
        before: { subject: 'Old', apiKey: '[hidden]' },
        after: { subject: 'New', apiKey: '[hidden]' },
      });
      expect(detail.fields).toContainEqual({ key: 'subject', label: 'Subject', before: 'Old', after: 'New' });
      expect(detail.reasons[0].text).toBe('Reaches 1,20,000 people: over the requester’s audience limit of 5,000.');
      expect(detail.history).toEqual([expect.objectContaining({ event: 'raised', actor: expect.objectContaining({ name: arjun.name }), comment: null })]);
      const entries = await auditOf(id);
      expect(entries).toHaveLength(1);
      expect(entries[0]).toMatchObject({ action: 'create', record_type: 'approval_request', actor_type: 'user', actor_id: arjun.id });
    });

    it('reasons come in the person’s language', async () => {
      const id = await raise(asPerson(arjun), { reasons: [{ code: 'contacts_customers' }] });
      await owner.put('/v1/me/preferences').send({ language: 'ar' }).expect(200);
      try {
        const detail = (await owner.get(`/v1/inbox/${id}`).expect(200)).body;
        expect(detail.reasons[0].text).toBe('يتواصل مع العملاء.');
        expect(detail.typeName).toBe('طلب نموذجي');
      } finally {
        await owner.put('/v1/me/preferences').send({ language: 'en' }).expect(200);
      }
    });

    it('refuses a type that is not registered (a programming mistake)', async () => {
      await expect(raise(asPerson(arjun), { type: 'nobody.registered' })).rejects.toThrow(/not registered/);
    });
  });

  describe('Approve, Send back (comment required), Reject', () => {
    it('approve: the type applies it, status Approved, history and audit; a double click changes nothing', async () => {
      const id = await raise(asPerson(arjun));
      const first = (await owner.post(`/v1/inbox/${id}/approve`).send({}).expect(200)).body;
      expect(first).toMatchObject({ status: 'approved', decidedBy: { id: priya.id, name: priya.name } });
      expect(first.appliedAt).not.toBeNull();
      const again = (await owner.post(`/v1/inbox/${id}/approve`).send({}).expect(200)).body;
      expect(again.status).toBe('approved');
      expect(again.history.filter((entry: { event: string }) => entry.event === 'approved')).toHaveLength(1);
      expect((await auditOf(id)).map((entry) => entry.action)).toEqual(['create', 'approve']);
      // Two clicks at the same moment: one decision.
      const id2 = await raise(asPerson(arjun));
      const both = await Promise.all([owner.post(`/v1/inbox/${id2}/approve`).send({}), owner.post(`/v1/inbox/${id2}/approve`).send({})]);
      expect(both.map((answer) => answer.status)).toEqual([200, 200]);
      expect((await auditOf(id2)).map((entry) => entry.action)).toEqual(['create', 'approve']);
    });

    it('send back needs a comment; the requester resubmits; then reject (comment optional); every step in history and audit', async () => {
      const id = await raise(asPerson(arjun));
      const missing = await manager.post(`/v1/inbox/${id}/send-back`).send({ comment: '   ' }).expect(400);
      expect(missing.body.error.fields).toEqual([expect.objectContaining({ field: 'comment', code: 'field_required' })]);
      await manager.post(`/v1/inbox/${id}/send-back`).send({}).expect(400);
      const sent = (await manager.post(`/v1/inbox/${id}/send-back`).send({ comment: 'Use a smaller segment' }).expect(200)).body;
      expect(sent.status).toBe('sent_back');
      // Only the requester resubmits.
      expect((await owner.post(`/v1/inbox/${id}/resubmit`).send({}).expect(403)).body.error.code).toBe('not_requester');
      const mine = (await marketer.get(`/v1/inbox/${id}`).expect(200)).body;
      expect(mine.can).toMatchObject({ resubmit: true, withdraw: true, approve: false, sendBack: false, reject: false });
      const back = (await marketer.post(`/v1/inbox/${id}/resubmit`).send({ comment: 'Now 4,000 people' }).expect(200)).body;
      expect(back).toMatchObject({ status: 'awaiting_approval', decidedBy: null });
      const rejected = (await owner.post(`/v1/inbox/${id}/reject`).send({}).expect(200)).body;
      expect(rejected.status).toBe('rejected');
      expect(rejected.history.map((entry: { event: string; comment: string | null }) => [entry.event, entry.comment])).toEqual([
        ['raised', null],
        ['sent_back', 'Use a smaller segment'],
        ['resubmitted', 'Now 4,000 people'],
        ['rejected', null],
      ]);
      expect((await auditOf(id)).map((entry) => [entry.action, entry.after?.status])).toEqual([
        ['create', 'awaiting_approval'],
        ['send_back', 'sent_back'],
        ['resubmit', 'awaiting_approval'],
        ['reject', 'rejected'],
      ]);
    });

    it('a request no longer awaiting approval is refused (approve, send back, reject)', async () => {
      const id = await raise(asPerson(arjun));
      await owner.post(`/v1/inbox/${id}/reject`).send({ comment: 'Not now' }).expect(200);
      for (const action of ['approve', 'send-back', 'reject']) {
        const answer = await manager.post(`/v1/inbox/${id}/${action}`).send({ comment: 'x' }).expect(409);
        expect(answer.body.error.code).toBe('request_not_awaiting');
      }
      // The owner changing their own decision is refused too.
      expect((await owner.post(`/v1/inbox/${id}/approve`).send({}).expect(409)).body.error.code).toBe('request_not_awaiting');
    });

    it('withdraw: only by the requester, while open; afterwards nobody decides it', async () => {
      const id = await raise(asPerson(arjun));
      expect((await manager.post(`/v1/inbox/${id}/withdraw`).send({}).expect(403)).body.error.code).toBe('not_requester');
      const withdrawn = (await marketer.post(`/v1/inbox/${id}/withdraw`).send({ comment: 'Plans changed' }).expect(200)).body;
      expect(withdrawn.status).toBe('withdrawn');
      await marketer.post(`/v1/inbox/${id}/withdraw`).send({}).expect(200);
      expect((await owner.post(`/v1/inbox/${id}/approve`).send({}).expect(409)).body.error.code).toBe('request_not_awaiting');
      expect((await auditOf(id)).map((entry) => entry.action)).toEqual(['create', 'withdraw']);
    });

    it('a comment over 2,000 characters and unknown body fields are refused', async () => {
      const id = await raise(asPerson(arjun));
      await owner.post(`/v1/inbox/${id}/send-back`).send({ comment: 'x'.repeat(2001) }).expect(400);
      await owner.post(`/v1/inbox/${id}/approve`).send({ status: 'approved' }).expect(400);
    });
  });

  describe('nobody approves their own request (R-ROLE-3)', () => {
    it('the manager cannot decide what she raised; the owner can', async () => {
      const id = await raise(asPerson(kavya));
      const detail = (await manager.get(`/v1/inbox/${id}`).expect(200)).body;
      expect(detail.can).toMatchObject({ approve: false, sendBack: false, reject: false, withdraw: true });
      expect(detail.approveBlocker).toBe('own_request');
      for (const action of ['approve', 'send-back', 'reject']) {
        expect((await manager.post(`/v1/inbox/${id}/${action}`).send({ comment: 'x' }).expect(403)).body.error.code).toBe('own_request');
      }
      expect(await waitingIds(manager)).not.toContain(id);
      expect(await waitingIds(owner)).toContain(id);
      await owner.post(`/v1/inbox/${id}/approve`).send({}).expect(200);
    });

    it('working decision: an agent’s proposal on behalf of a person may be decided by that person', async () => {
      const id = await raise(agentFor(kavya, 'Content'), { confidence: '0.84', audienceSize: 1000 });
      const detail = (await manager.get(`/v1/inbox/${id}`).expect(200)).body;
      expect(detail).toMatchObject({ requestedBy: { type: 'agent', id: kavya.id, agentName: 'Content' }, confidence: '0.84', approveBlocker: null });
      expect(detail.can.approve).toBe(true);
      expect(detail.history[0].actor).toMatchObject({ type: 'agent', agentName: 'Content', name: kavya.name });
      expect(await waitingIds(manager)).toContain(id);
      // Raised by her agent: also "raised by me" (she may withdraw it).
      expect(((await manager.get('/v1/inbox?view=raised').expect(200)).body.items as { id: string }[]).map((item) => item.id)).toContain(id);
      await manager.post(`/v1/inbox/${id}/approve`).send({}).expect(200);
      const entries = await auditOf(id);
      expect(entries[0]).toMatchObject({ action: 'create', actor_type: 'agent', agent_name: 'Content', actor_id: kavya.id });
      expect(entries[1]).toMatchObject({ action: 'approve', actor_type: 'user', actor_id: kavya.id });
    });

    it('people without approvals:decide (marketer, viewer) cannot decide anything', async () => {
      const id = await raise(agentFor(arjun));
      expect((await marketer.get(`/v1/inbox/${id}`).expect(200)).body.can.approve).toBe(false);
      await marketer.post(`/v1/inbox/${id}/approve`).send({}).expect(403);
      await viewer.post(`/v1/inbox/${id}/reject`).send({}).expect(403);
      // Nothing to decide; only notices addressed to him may wait (M25 fix round 1).
      expect(((await marketer.get('/v1/inbox').expect(200)).body.items as { notice: boolean }[]).every((item) => item.notice)).toBe(true);
    });
  });

  describe('approval limits (R-ROLE-2)', () => {
    it('a manager whose own limit is too low cannot approve, but may send back or reject; the owner (no limit) can approve', async () => {
      const id = await raise(agentFor(priya, 'Ads'), { audienceSize: 60000, spend: '250000.50', risk: 'high' });
      const detail = (await manager.get(`/v1/inbox/${id}`).expect(200)).body;
      expect(detail).toMatchObject({ approveBlocker: 'over_limit', spend: { amount: '250000.5', currency: 'INR' } });
      expect(detail.can).toMatchObject({ approve: false, sendBack: true, reject: true });
      expect((await manager.post(`/v1/inbox/${id}/approve`).send({}).expect(403)).body.error.code).toBe('approval_over_limit');
      expect(await waitingIds(manager)).not.toContain(id);
      expect(await waitingIds(owner)).toContain(id);
      expect((await owner.post(`/v1/inbox/${id}/approve`).send({}).expect(200)).body.status).toBe('approved');
    });

    it('a spend over the manager’s limit alone is enough to stop her approving', async () => {
      const id = await raise(asPerson(arjun), { spend: '100000.01' });
      expect((await manager.post(`/v1/inbox/${id}/approve`).send({}).expect(403)).body.error.code).toBe('approval_over_limit');
      const within = await raise(asPerson(arjun), { spend: '100000' });
      await manager.post(`/v1/inbox/${within}/approve`).send({}).expect(200);
    });
  });

  describe('Approve selected', () => {
    it('approves only low-risk requests; the others come back refused with a reason', async () => {
      const low1 = await raise(agentFor(arjun, 'Content'), { risk: 'low' });
      const low2 = await raise(agentFor(arjun, 'Content'), { risk: 'low' });
      const normal = await raise(agentFor(arjun, 'Content'));
      const answer = (await owner.post('/v1/inbox/bulk-approve').send({ ids: [low1, low2, normal] }).expect(200)).body;
      expect(answer.approved.sort()).toEqual([low1, low2].sort());
      expect(answer.refused).toEqual([{ id: normal, code: 'not_low_risk', message: 'Only low-risk requests can be approved together. Open this one to decide it.' }]);
      expect((await owner.get(`/v1/inbox/${normal}`).expect(200)).body.status).toBe('awaiting_approval');
      await owner.post('/v1/inbox/bulk-approve').send({ ids: [] }).expect(400);
      await marketer.post('/v1/inbox/bulk-approve').send({ ids: [low1] }).expect(403);
    });

    it('in bulk, the own-request rule still applies', async () => {
      const own = await raise(asPerson(kavya), { risk: 'low' });
      const answer = (await manager.post('/v1/inbox/bulk-approve').send({ ids: [own] }).expect(200)).body;
      expect(answer).toMatchObject({ approved: [], refused: [{ id: own, code: 'own_request' }] });
    });
  });

  describe('the Inbox count and lists', () => {
    it('the count is what waits for each person and equals their "Waiting for me" list', async () => {
      const ownerBefore = await count(owner);
      const managerBefore = await count(manager);
      await raise(asPerson(kavya));
      expect(await count(owner)).toBe(ownerBefore + 1);
      expect(await count(manager)).toBe(managerBefore);
      for (const agent of [owner, manager, marketer, viewer]) {
        const page = (await agent.get('/v1/inbox?limit=200').expect(200)).body;
        expect(page.counts.waiting).toBe(await count(agent));
        expect(page.items).toHaveLength(Math.min(page.counts.waiting, 200));
      }
    });

    it('raised by me, all, status and type filters, oldest first; others see only their own requests', async () => {
      const id = await raise(asPerson(arjun));
      const raised = (await marketer.get('/v1/inbox?view=raised&status=awaiting_approval').expect(200)).body;
      expect(raised.items.map((item: { id: string }) => item.id)).toContain(id);
      expect(raised.items.every((item: { requestedBy: { id: string } }) => item.requestedBy.id === arjun.id)).toBe(true);
      const all = (await marketer.get('/v1/inbox?view=all').expect(200)).body;
      // Besides his own requests, only notices addressed to him (M25 fix round 1: e.g. anomaly alerts).
      expect(all.items.every((item: { requestedBy: { id: string }; notice: boolean }) => item.requestedBy.id === arjun.id || item.notice)).toBe(true);
      const oldest = (await owner.get(`/v1/inbox?view=all&type=${SAMPLE_AGENT_PROPOSAL}&sort=oldest&limit=1`).expect(200)).body;
      expect(oldest.items[0].sample).toBe(true);
      expect(oldest.types).toContainEqual({ code: SAMPLE_AGENT_PROPOSAL, name: 'Sample request' });
      await owner.get('/v1/inbox?view=everything').expect(400);
      await owner.get('/v1/inbox?status=done').expect(400);
      // Someone else's request is not visible to a person without approvals:decide.
      const managers = await raise(asPerson(kavya));
      await marketer.get(`/v1/inbox/${managers}`).expect(404);
      await viewer.get(`/v1/inbox/${managers}`).expect(404);
    });

    it('the sample requests are seeded for both companies and marked as samples', async () => {
      // M05-04: the sample content approvals (seed-templates.ts) are samples of their own type.
      const lotus = (await owner.get('/v1/inbox?view=all&limit=200').expect(200)).body.items.filter((item: { sample: boolean; type: string }) => item.sample && item.type !== 'content.approval' && item.type !== 'lead.sla-breach' && item.type !== 'analytics.weekly-report' && !item.type.startsWith('social.') && !item.type.startsWith('ads.') && !item.type.startsWith('autopilot.'));
      expect(lotus).toHaveLength(4);
      expect(lotus.map((item: { requestedBy: { agentName: string | null } }) => item.requestedBy.agentName).sort()).toEqual(['Ads', 'Content', 'Strategist', null].sort());
      // M04-04: Desert Bloom's sample campaign approval is a sample too; the M00-08 samples are the rest.
      const desert = (await desertOwner.get('/v1/inbox?view=all').expect(200)).body.items.filter((item: { sample: boolean; type: string }) => item.sample && item.type !== 'campaign.approval' && item.type !== 'analytics.weekly-report' && !item.type.startsWith('autopilot.'));
      expect(desert).toHaveLength(4);
      // Money in each company's own currency.
      expect(lotus.find((item: { spend: unknown }) => item.spend).spend).toEqual({ amount: '150000', currency: 'INR' });
      expect(desert.find((item: { spend: unknown }) => item.spend).spend).toEqual({ amount: '2000', currency: 'AED' });
      // The marketer's own sample: he cannot decide it; the owner and manager can.
      const arjuns = lotus.find((item: { requestedBy: { id: string; type: string } }) => item.requestedBy.type === 'user')!;
      expect(arjuns.requestedBy.id).toBe(arjun.id);
      expect((await marketer.get(`/v1/inbox/${arjuns.id}`).expect(200)).body.can.approve).toBe(false);
      expect((await manager.get(`/v1/inbox/${arjuns.id}`).expect(200)).body.can.approve).toBe(true);
    });
  });

  describe('company isolation', () => {
    it('Desert Bloom never sees or decides Lotus Retail’s requests', async () => {
      const id = await raise(asPerson(arjun));
      await desertOwner.get(`/v1/inbox/${id}`).expect(404);
      await desertOwner.post(`/v1/inbox/${id}/approve`).send({}).expect(404);
      const answer = (await desertOwner.post('/v1/inbox/bulk-approve').send({ ids: [id] }).expect(200)).body;
      expect(answer.refused).toEqual([expect.objectContaining({ id, code: 'not_found' })]);
      const all = (await desertOwner.get('/v1/inbox?view=all&limit=200').expect(200)).body.items as { id: string }[];
      expect(all.map((item) => item.id)).not.toContain(id);
      expect((await owner.get(`/v1/inbox/${id}`).expect(200)).body.status).toBe('awaiting_approval');
      // Rows are kept apart by the database too.
      const rows = await app.get(Database).inTenant(DESERT_BLOOM_ID, async (client) => (await client.query('SELECT id FROM inbox.requests WHERE id = $1', [id])).rows);
      expect(rows).toEqual([]);
      await owner.get('/v1/inbox/not-a-uuid').expect(404);
    });
  });
});
