// M22-08: Slack and Teams on their local mocks: linking with a one-time code, alerts to a channel,
// and approvals from a button as the linked person, under the Inbox's own rules.
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Database } from '../../../database/database.js';
import { InboxService } from '../../inbox/inbox.service.js';
import { SAMPLE_AGENT_PROPOSAL } from '../../inbox/sample-agent-proposal.js';
import { LOTUS_ID, LOTUS_MANAGER, LOTUS_MARKETER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../../test/test-app.js';
import { connectOAuth } from '../../../../test/hub-helpers.js';
import { chatBody, HubChatService } from './hub-chat.service.js';
import { HubService } from './hub.service.js';
import { signatureHeaders } from './signatures.js';

describe('M22-08 Slack and Teams', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let marketer: request.Agent;
  let viewer: request.Agent;
  let manager: request.Agent;
  let marketerUser: { id: string; name: string };
  let ownerUser: { id: string; name: string };

  /** Sends what Slack or Teams would send, signed with the connection's secret, through the public webhook. */
  function fromChat(provider: 'slack' | 'teams', chatUserId: string, input: { text?: string; decision?: 'approve' | 'reject'; token?: string }, signWith?: string, at = new Date()) {
    const prepare = async () => {
      const row = (await asAdmin((db) => db.query(`SELECT id, webhook_secret_encrypted FROM integrations.hub_connections WHERE tenant_id = $1 AND provider = $2`, [LOTUS_ID, provider]))).rows[0];
      const secret = signWith ?? app.get(HubService).box.open(row.webhook_secret_encrypted, `${LOTUS_ID}/hub:${provider}/webhook`);
      const { raw, contentType } = chatBody(provider, chatUserId, input.text ?? '', input.decision ? { decision: input.decision, token: input.token! } : null, at);
      const path = `/v1/public/connector-webhooks/${row.id}`;
      const call = request(app.getHttpServer()).post(path).set('content-type', contentType);
      for (const [name, value] of Object.entries(signatureHeaders(provider, secret, raw, { method: 'POST', url: path }, at))) call.set(name, value);
      // Wrapped: a supertest call is "thenable", so returning it bare would send it here.
      return { send: () => call.send(raw) };
    };
    return { expect: async (status: number) => (await prepare()).send().expect(status) };
  }

  const lastReply = async (provider: string, to: string) =>
    (await asAdmin((db) => db.query(`SELECT data->>'text' AS text FROM integrations.hub_mock_objects WHERE tenant_id = $1 AND provider = $2 AND object = 'messages' AND data->>'to' = $3 ORDER BY seq DESC LIMIT 1`, [LOTUS_ID, provider, to]))).rows[0]?.text as string | undefined;

  const raise = (title: string) =>
    app.get(Database).inTenant(LOTUS_ID, (client) =>
      app.get(InboxService).raise(client, { type: SAMPLE_AGENT_PROPOSAL, title, record: { type: 'campaign', label: 'Chat test campaign' }, requestedBy: { type: 'user', ...marketerUser }, before: { subject: 'Old' }, after: { subject: 'New' } }),
    );

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    manager = await signedIn(app, mailer, LOTUS_MANAGER);
    const users = (await asAdmin((db) => db.query(`SELECT id, name, email FROM identity.users WHERE email = ANY($1::text[])`, [[LOTUS_OWNER, LOTUS_MARKETER]]))).rows;
    ownerUser = users.find((one) => one.email === LOTUS_OWNER)!;
    marketerUser = users.find((one) => one.email === LOTUS_MARKETER)!;
    ownerUser = { id: ownerUser.id, name: ownerUser.name };
    marketerUser = { id: marketerUser.id, name: marketerUser.name };
  }, 60_000);

  afterAll(async () => {
    await asAdmin((db) => db.query(`DELETE FROM platform.jobs WHERE type LIKE 'hub.%'`));
    await app?.close();
  });

  it('connects Slack; only integrations:manage picks the channel and alerts', async () => {
    expect((await connectOAuth(owner, 'slack')).status).toBe('connected');
    expect((await viewer.get('/v1/connectors/slack/chat').expect(200)).body).toMatchObject({ settings: { channel: null, approvals: true, syncFailures: true }, links: [], linked: false });
    await marketer.put('/v1/connectors/slack/chat/settings').send({ channel: '#approvals', approvals: true, syncFailures: true }).expect(403);
    const bad = (await owner.put('/v1/connectors/slack/chat/settings').send({ channel: 'no<script>', approvals: 'yes', syncFailures: true }).expect(400)).body;
    expect(bad.error.fields.map((field: { field: string }) => field.field).sort()).toEqual(['approvals', 'channel']);
    const saved = (await owner.put('/v1/connectors/slack/chat/settings').send({ channel: '#marketing-approvals', approvals: true, syncFailures: true }).expect(200)).body;
    expect(saved.settings).toEqual({ channel: '#marketing-approvals', approvals: true, syncFailures: true, insights: true });
    await owner.get('/v1/connectors/hubspot/chat').expect(404);
  });

  it('links a chat user with a one-time code (once, kept only as a hash)', async () => {
    const { code, expiresAt } = (await marketer.post('/v1/connectors/slack/chat/link-code').expect(200)).body;
    expect(code).toMatch(/^[A-Z2-9]{8}$/);
    expect(Date.parse(expiresAt)).toBeGreaterThan(Date.now());
    const stored = (await asAdmin((db) => db.query(`SELECT code_hash FROM integrations.chat_link_codes WHERE tenant_id = $1`, [LOTUS_ID]))).rows;
    expect(JSON.stringify(stored)).not.toContain(code);

    expect((await fromChat('slack', 'U0MARKETER', { text: `link ${code.toLowerCase()}` }).expect(200)).body).toEqual({ received: true, duplicate: false });
    expect(await lastReply('slack', 'U0MARKETER')).toContain(marketerUser.name);
    // The same code a second time (another chat user): refused.
    await fromChat('slack', 'U0SOMEONE', { text: `link ${code}` }).expect(200);
    expect(await lastReply('slack', 'U0SOMEONE')).toMatch(/wrong or has expired/);

    const ownerCode = (await owner.post('/v1/connectors/slack/chat/link-code').expect(200)).body.code;
    await fromChat('slack', 'U0OWNER', { text: `/whin link ${ownerCode}` }).expect(200);
    const view = (await owner.get('/v1/connectors/slack/chat').expect(200)).body;
    expect(view.linked).toBe(true);
    // Both are listed, but only one's own chat user id is shown.
    expect(view.links.map((link: { userName: string; chatUserId: string | null; mine: boolean }) => [link.userName, link.chatUserId, link.mine]).sort()).toEqual([[marketerUser.name, null, false], [ownerUser.name, 'U0OWNER', true]].sort());
    expect((await marketer.get('/v1/connectors/slack/chat').expect(200)).body).toMatchObject({ linked: true, messages: [] });
    const audit = (await asAdmin((db) => db.query(`SELECT actor_id FROM audit.entries WHERE tenant_id = $1 AND record_type = 'chat_link' AND action = 'create'`, [LOTUS_ID]))).rows.map((row) => row.actor_id);
    expect(audit.sort()).toEqual([marketerUser.id, ownerUser.id].sort());
  });

  it('a wrong or old Slack signature is refused', async () => {
    await fromChat('slack', 'U0OWNER', { text: 'help' }, 'not-the-secret').expect(401);
    const old = (await fromChat('slack', 'U0OWNER', { text: 'help' }, undefined, new Date(Date.now() - 20 * 60_000)).expect(401)).body;
    expect(old.error.code).toBe('webhook_signature_expired');
  });

  it('a new approval request goes to the channel; a button decides only as someone allowed in the app', async () => {
    const id = await raise('Chat approval: festive offer');
    expect((await owner.post('/v1/connectors/slack/chat/alerts-now').expect(200)).body).toEqual({ sent: 1 });
    // Sent once.
    expect((await owner.post('/v1/connectors/slack/chat/alerts-now').expect(200)).body).toEqual({ sent: 0 });
    const card = (await asAdmin((db) => db.query(`SELECT data FROM integrations.hub_mock_objects WHERE tenant_id = $1 AND provider = 'slack' AND object = 'messages' AND external_id = $2`, [LOTUS_ID, `msg_approval_${id}`]))).rows[0].data;
    expect(card).toMatchObject({ kind: 'approval', channel: '#marketing-approvals' });
    expect(card.text).toContain('Chat approval: festive offer');
    const approve = card.actions.find((action: { decision: string }) => action.decision === 'approve').token as string;
    const reject = card.actions.find((action: { decision: string }) => action.decision === 'reject').token as string;

    // Not linked: nothing happens.
    await fromChat('slack', 'U0STRANGER', { decision: 'approve', token: approve }).expect(200);
    expect(await lastReply('slack', 'U0STRANGER')).toMatch(/Link your account first/);
    // The marketer may not approve campaigns in the app, so not from Slack either.
    await fromChat('slack', 'U0MARKETER', { decision: 'approve', token: approve }).expect(200);
    expect(await lastReply('slack', 'U0MARKETER')).toMatch(/^Not done:/);
    await fromChat('slack', 'U0MARKETER', { decision: 'reject', token: reject }).expect(200);
    expect(await lastReply('slack', 'U0MARKETER')).toMatch(/^Not done:/);
    // A changed token, or the approve token used as "reject": refused.
    await fromChat('slack', 'U0OWNER', { decision: 'approve', token: `${approve.split('.')[0]}x.${approve.split('.')[1]}` }).expect(200);
    expect(await lastReply('slack', 'U0OWNER')).toMatch(/expired/);
    await fromChat('slack', 'U0OWNER', { decision: 'reject', token: approve }).expect(200);
    expect(await lastReply('slack', 'U0OWNER')).toMatch(/expired/);
    let status = (await asAdmin((db) => db.query(`SELECT status, decided_by FROM inbox.requests WHERE id = $1`, [id]))).rows[0];
    expect(status).toEqual({ status: 'awaiting_approval', decided_by: null });

    // The owner may: approved as the owner, with the Inbox's history and audit.
    await fromChat('slack', 'U0OWNER', { decision: 'approve', token: approve }).expect(200);
    expect(await lastReply('slack', 'U0OWNER')).toBe('Approved: Chat approval: festive offer');
    status = (await asAdmin((db) => db.query(`SELECT status, decided_by FROM inbox.requests WHERE id = $1`, [id]))).rows[0];
    expect(status).toEqual({ status: 'approved', decided_by: ownerUser.id });
    const audit = (await asAdmin((db) => db.query(`SELECT actor_id FROM audit.entries WHERE tenant_id = $1 AND record_type = 'approval_request' AND record_id = $2 AND action = 'approve'`, [LOTUS_ID, id]))).rows;
    expect(audit).toEqual([{ actor_id: ownerUser.id }]);
    const history = (await asAdmin((db) => db.query(`SELECT comment FROM inbox.request_history WHERE request_id = $1 AND event = 'approved'`, [id]))).rows;
    expect(history).toEqual([{ comment: 'From Slack' }]);
  });

  it('a failed sync is sent to the channel', async () => {
    const connection = (await asAdmin((db) => db.query(`SELECT id FROM integrations.hub_connections WHERE tenant_id = $1 AND provider = 'slack'`, [LOTUS_ID]))).rows[0].id;
    const run = (await asAdmin((db) => db.query(`INSERT INTO integrations.hub_sync_runs (tenant_id, connection_id, trigger, status, error_code, finished_at) VALUES ($1, $2, 'manual', 'failed', 'credential_refused', now() + interval '1 second') RETURNING id`, [LOTUS_ID, connection]))).rows[0].id;
    expect((await app.get(HubChatService).deliverAll(new Date())).valueOf()).toBeGreaterThanOrEqual(1);
    const sent = (await asAdmin((db) => db.query(`SELECT data FROM integrations.hub_mock_objects WHERE tenant_id = $1 AND provider = 'slack' AND external_id = $2`, [LOTUS_ID, `msg_sync_failed_${run}`]))).rows[0].data;
    expect(sent.text).toBe('Slack sync failed (credential_refused). Open Settings › Connectors in WHIN-MKT.');
  });

  it('Teams: link and reject from a card, as the linked person', async () => {
    expect((await connectOAuth(owner, 'teams')).status).toBe('connected');
    await owner.put('/v1/connectors/teams/chat/settings').send({ channel: 'Marketing', approvals: true, syncFailures: false }).expect(200);
    const code = (await owner.post('/v1/connectors/teams/chat/link-code').expect(200)).body.code;
    await fromChat('teams', '29:owner-teams', { text: `link ${code}` }).expect(200);
    expect(await lastReply('teams', '29:owner-teams')).toContain(ownerUser.name);
    await fromChat('teams', '29:owner-teams', { text: 'link 23456789' }, 'wrong').expect(401);
    const id = await raise('Chat approval: Teams offer');
    expect((await owner.post('/v1/connectors/teams/chat/alerts-now').expect(200)).body).toEqual({ sent: 1 });
    const card = (await asAdmin((db) => db.query(`SELECT data FROM integrations.hub_mock_objects WHERE tenant_id = $1 AND provider = 'teams' AND external_id = $2`, [LOTUS_ID, `msg_approval_${id}`]))).rows[0].data;
    const reject = card.actions.find((action: { decision: string }) => action.decision === 'reject').token as string;
    // A Slack button does not work in Teams (each token names its connection).
    const slackCard = await raise('Chat approval: Slack only');
    await owner.post('/v1/connectors/slack/chat/alerts-now').expect(200);
    const slackToken = (await asAdmin((db) => db.query(`SELECT data FROM integrations.hub_mock_objects WHERE tenant_id = $1 AND provider = 'slack' AND external_id = $2`, [LOTUS_ID, `msg_approval_${slackCard}`]))).rows[0].data.actions[1].token;
    await fromChat('teams', '29:owner-teams', { decision: 'reject', token: slackToken }).expect(200);
    expect(await lastReply('teams', '29:owner-teams')).toMatch(/expired/);
    await fromChat('teams', '29:owner-teams', { decision: 'reject', token: reject }).expect(200);
    expect(await lastReply('teams', '29:owner-teams')).toBe('Rejected: Chat approval: Teams offer');
    expect((await asAdmin((db) => db.query(`SELECT status FROM inbox.requests WHERE id = $1`, [id]))).rows[0].status).toBe('rejected');
  });

  it('/whin inbox: the count of requests waiting for the linked person; unlinked people are refused', async () => {
    const id = await raise('Chat approval: inbox count');
    const expected = (await owner.get('/v1/inbox/count').expect(200)).body;
    await fromChat('slack', 'U0OWNER', { text: '/whin inbox' }).expect(200);
    expect(await lastReply('slack', 'U0OWNER')).toBe(`Waiting for your decision: ${expected.count ?? expected}. Open the Inbox in WHIN-MKT to see them.`);
    // The marketer may not decide campaign approvals: none wait for them.
    await fromChat('slack', 'U0MARKETER', { text: 'inbox' }).expect(200);
    expect(await lastReply('slack', 'U0MARKETER')).toMatch(/^Waiting for your decision: 0\./);
    await fromChat('slack', 'U0STRANGER', { text: 'inbox' }).expect(200);
    expect(await lastReply('slack', 'U0STRANGER')).toMatch(/Link your account first/);
    await fromChat('slack', 'U0STRANGER', { text: 'help' }).expect(200);
    expect(await lastReply('slack', 'U0STRANGER')).toMatch(/\/whin inbox/);
    await app.get(Database).inTenant(LOTUS_ID, (client) => app.get(InboxService).withdrawByModule(client, id, { type: 'user', ...marketerUser }));
  });

  it('insight alerts go to the channel once; money figures are not posted', async () => {
    const [leads, spend] = (await asAdmin((db) => db.query(
      `INSERT INTO insights.anomalies (tenant_id, metric, currency, day, value, median, low, high, score, direction) VALUES
         ($1, 'leads', '', '2020-01-02', 20, 4, 2, 6, 5, 'up'), ($1, 'spend', 'INR', '2020-01-02', 90000, 10000, 8000, 12000, 6, 'up') RETURNING id`,
      [LOTUS_ID],
    ))).rows.map((row) => row.id as string);
    expect((await owner.post('/v1/connectors/slack/chat/alerts-now').expect(200)).body).toEqual({ sent: 2 });
    expect((await owner.post('/v1/connectors/slack/chat/alerts-now').expect(200)).body).toEqual({ sent: 0 });
    const text = async (about: string) => (await asAdmin((db) => db.query(`SELECT data->>'text' AS text FROM integrations.hub_mock_objects WHERE tenant_id = $1 AND provider = 'slack' AND external_id = $2`, [LOTUS_ID, `msg_insight_${about}`]))).rows[0]?.text as string;
    expect(await text(leads!)).toBe('Insight alert: Leads on 2020-01-02: 20, usually 2 – 6 (higher than usual). Open Insights in WHIN-MKT.');
    const money = await text(spend!);
    expect(money).toMatch(/^Insight alert: Unusual .*\(INR\) on 2020-01-02 \(higher than usual\)\./);
    expect(money).not.toMatch(/90|12|8,000|8000/);
    // Turned off: nothing more is posted.
    await owner.put('/v1/connectors/slack/chat/settings').send({ channel: '#marketing-approvals', approvals: true, syncFailures: true, insights: false }).expect(200);
    await asAdmin((db) => db.query(`INSERT INTO insights.anomalies (tenant_id, metric, currency, day, value, median, low, high, score, direction) VALUES ($1, 'leads', '', '2020-01-03', 20, 4, 2, 6, 5, 'up')`, [LOTUS_ID]));
    expect((await owner.post('/v1/connectors/slack/chat/alerts-now').expect(200)).body).toEqual({ sent: 0 });
    await owner.put('/v1/connectors/slack/chat/settings').send({ channel: '#marketing-approvals', approvals: true, syncFailures: true, insights: true }).expect(200);
  });

  it('the practice workspace never lets a manager act as another linked person', async () => {
    const id = await raise('Chat approval: not as the owner');
    await owner.post('/v1/connectors/slack/chat/alerts-now').expect(200);
    const card = (await asAdmin((db) => db.query(`SELECT external_id FROM integrations.hub_mock_objects WHERE tenant_id = $1 AND provider = 'slack' AND external_id = $2`, [LOTUS_ID, `msg_approval_${id}`]))).rows[0];
    expect(card).toBeDefined();
    // The manager (integrations:manage) does not even see the owner's chat user id…
    const seen = (await manager.get('/v1/connectors/slack/chat').expect(200)).body.links;
    expect(seen.map((link: { chatUserId: string | null }) => link.chatUserId)).toEqual([null, null]);
    // …and typing or clicking as it (or as another unlinked id) is refused.
    for (const body of [{ chatUserId: 'U0OWNER', messageId: card.external_id, decision: 'approve' }, { chatUserId: 'U0OWNER', text: 'inbox' }, { chatUserId: 'U0OWNER', text: 'link ABCD2345' }, { chatUserId: 'U0NOBODY', messageId: card.external_id, decision: 'approve' }]) {
      expect((await manager.post('/v1/connectors/slack/mock/chat').send(body).expect(403)).body.error.code).toBe('hub_chat_user_not_yours');
    }
    expect((await asAdmin((db) => db.query(`SELECT status FROM inbox.requests WHERE id = $1`, [id]))).rows[0].status).toBe('awaiting_approval');
    // The owner may click as their own link.
    expect((await owner.post('/v1/connectors/slack/mock/chat').send({ chatUserId: 'U0OWNER', messageId: card.external_id, decision: 'approve' }).expect(200)).body.reply).toBe('Approved: Chat approval: not as the owner');
  });

  it('the practice workspace: type as a chat user; unlink (own link, or with integrations:manage)', async () => {
    const help = (await owner.post('/v1/connectors/slack/mock/chat').send({ chatUserId: 'U0PRACTICE', text: 'hello' }).expect(200)).body;
    expect(help.reply).toMatch(/\/whin link/);
    await marketer.post('/v1/connectors/slack/mock/chat').send({ chatUserId: 'U0PRACTICE', text: 'hello' }).expect(403);
    const view = (await owner.get('/v1/connectors/slack/chat').expect(200)).body;
    expect(view.messages.length).toBeGreaterThan(0);
    const ownerLink = view.links.find((link: { mine: boolean }) => link.mine);
    const marketerLink = view.links.find((link: { userName: string }) => link.userName === marketerUser.name);
    await viewer.delete(`/v1/connectors/slack/chat/links/${ownerLink.id}`).expect(403);
    await marketer.delete(`/v1/connectors/slack/chat/links/${marketerLink.id}`).expect(200);
    await owner.delete(`/v1/connectors/slack/chat/links/${ownerLink.id}`).expect(200);
    expect((await owner.get('/v1/connectors/slack/chat').expect(200)).body.links).toEqual([]);
    expect((await asAdmin((db) => db.query(`SELECT count(*)::int AS n FROM audit.entries WHERE tenant_id = $1 AND record_type = 'chat_link' AND action = 'delete'`, [LOTUS_ID]))).rows[0].n).toBe(2);
  });
});
