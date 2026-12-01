import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AGENCY, DESERT_BLOOM_ID, DESERT_OWNER, LOTUS_ID, LOTUS_MARKETER, LOTUS_OWNER, TEST_PASSWORD } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, enterCode, ORIGIN, RecordingMailer, resetSignInLimits, sendCode, signedIn, startSignIn } from '../../../test/test-app.js';
import { Database } from '../../database/database.js';
import { csvCell } from './audit-csv.js';
import { changedFields, hideSecrets } from './audit-values.js';
import { asAgent, AuditService } from './audit.service.js';
import { runWithRequestContext } from './request-context.js';

type Row = {
  tenant_id: string;
  actor_type: string;
  actor_id: string | null;
  actor_name: string | null;
  agent_name: string | null;
  action: string;
  record_type: string;
  record_id: string | null;
  record_label: string | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  request_id: string | null;
  client_address: string | null;
};

/** Every entry about one record, oldest first, read as the database admin. */
function entriesOf(recordId: string): Promise<Row[]> {
  return asAdmin(async (admin) => (await admin.query<Row>('SELECT * FROM audit.entries WHERE record_id = $1 ORDER BY seq', [recordId])).rows);
}

async function countAll(): Promise<number> {
  return asAdmin(async (admin) => Number((await admin.query('SELECT count(*) FROM audit.entries')).rows[0].count));
}

async function userIdOf(email: string): Promise<string> {
  return asAdmin(async (admin) => (await admin.query('SELECT id FROM identity.users WHERE email = $1', [email])).rows[0].id);
}

const unique = () => Math.random().toString(36).slice(2, 8);

describe('audit log (M00-09)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let marketer: request.Agent;
  let desertOwner: request.Agent;
  let priyaId: string;

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    desertOwner = await signedIn(app, mailer, DESERT_OWNER);
    priyaId = await userIdOf(LOTUS_OWNER);
  });
  afterAll(async () => {
    await app.close();
    // Brands can't be deleted in the app; other test files expect only the sample brands.
    await asAdmin((admin) => admin.query(`DELETE FROM tenant.brands WHERE name ~ '^(Audit Brand|Taken|Other|=HYPERLINK)'`));
  });
  beforeEach(resetSignInLimits);

  describe('every change is recorded once, with who, when, before and after', () => {
    it('company edit: only the changed fields, the person, the request id and the address', async () => {
      const response = await owner.patch('/v1/company').send({ displayName: 'Lotus Retail Audited' }).expect(200);
      await owner.patch('/v1/company').send({ displayName: 'Lotus Retail' }).expect(200);
      const entries = (await entriesOf(LOTUS_ID)).slice(-2);
      expect(entries).toHaveLength(2);
      expect(entries[0]).toMatchObject({
        tenant_id: LOTUS_ID,
        actor_type: 'user',
        actor_id: priyaId,
        actor_name: 'Priya Sharma',
        agent_name: null,
        action: 'update',
        record_type: 'company',
        record_label: 'Lotus Retail Audited',
        before: { displayName: 'Lotus Retail' },
        after: { displayName: 'Lotus Retail Audited' },
        request_id: response.headers['x-request-id'],
      });
      expect(entries[0]!.client_address).toMatch(/^[0-9a-f.:]+$/);
    });

    it('an edit that changes nothing, and a refused edit, leave no entry', async () => {
      const before = await countAll();
      await owner.patch('/v1/company').send({ displayName: 'Lotus Retail' }).expect(200);
      await owner.patch('/v1/company').send({ legalName: '' }).expect(400);
      await marketer.patch('/v1/company').send({ displayName: 'Hacked' }).expect(403);
      expect(await countAll()).toBe(before);
    });

    it('brands: create, rename, archive and restore are one entry each', async () => {
      const name = `Audit Brand ${unique()}`;
      const created = await owner.post('/v1/brands').send({ name, defaultLanguage: 'hi' }).expect(201);
      const id = created.body.id as string;
      await owner.patch(`/v1/brands/${id}`).send({ name: `${name} 2` }).expect(200);
      await owner.patch(`/v1/brands/${id}`).send({ status: 'archived' }).expect(200);
      await owner.patch(`/v1/brands/${id}`).send({ status: 'active' }).expect(200);
      const entries = await entriesOf(id);
      expect(entries.map((entry) => [entry.action, entry.before, entry.after])).toEqual([
        ['create', null, { name, defaultLanguage: 'hi', status: 'active' }],
        ['update', { name }, { name: `${name} 2` }],
        ['archive', { status: 'active' }, { status: 'archived' }],
        ['restore', { status: 'archived' }, { status: 'active' }],
      ]);
      expect(entries.every((entry) => entry.record_type === 'brand' && entry.actor_name === 'Priya Sharma')).toBe(true);
    });

    it('a failed write (rolled back) leaves no entry', async () => {
      const name = `Taken ${unique()}`;
      const first = await owner.post('/v1/brands').send({ name }).expect(201);
      const second = await owner.post('/v1/brands').send({ name: `Other ${unique()}` }).expect(201);
      const before = await countAll();
      // The rename fails in the database (name taken): nothing is saved, the entry neither.
      await owner.patch(`/v1/brands/${second.body.id}`).send({ name }).expect(400);
      await owner.post('/v1/brands').send({ name }).expect(400);
      expect(await countAll()).toBe(before);
      expect(await entriesOf(first.body.id)).toHaveLength(1);

      // An entry recorded inside a transaction that then fails is rolled back with it.
      const audit = app.get(AuditService);
      await expect(
        app.get(Database).inTenant(LOTUS_ID, async (client) => {
          await audit.record(client, { action: 'update', record: { type: 'brand', id: 'rolled-back' }, after: { name: 'x' } });
          throw new Error('the change failed');
        }),
      ).rejects.toThrow('the change failed');
      expect(await entriesOf('rolled-back')).toHaveLength(0);
    });

    it('invitations: create, resend, cancel; accept adds the person, the membership and the acceptance', async () => {
      const email = `audit.${unique()}@lotusretail.test`;
      const created = await owner.post('/v1/invitations').send({ email, role: 'viewer' }).expect(201);
      const id = created.body.id as string;
      await owner.post(`/v1/invitations/${id}/resend`).expect(201);
      await owner.delete(`/v1/invitations/${id}`).expect(204);
      const entries = await entriesOf(id);
      expect(entries.map((entry) => entry.action)).toEqual(['create', 'send', 'cancel']);
      expect(entries[0]!.after).toMatchObject({ role: 'viewer', email: `${email[0]}***@lotusretail.test` });
      expect(entries[2]).toMatchObject({ before: { status: 'pending' }, after: { status: 'cancelled' } });
      // No full email address and no link token in the log (personal data, secrets).
      const text = JSON.stringify(entries);
      expect(text).not.toContain(email);
      expect(text).not.toContain(mailer.tokenFor(email).split('.')[1]);

      const newcomer = `audit.new.${unique()}@lotusretail.test`;
      const invited = await owner.post('/v1/invitations').send({ email: newcomer, role: 'marketer' }).expect(201);
      await request(app.getHttpServer())
        .post('/v1/invitation/accept')
        .set('Origin', ORIGIN)
        .send({ token: mailer.tokenFor(newcomer), name: 'Kiran Audit', password: 'A-good-password-1' })
        .expect(200);
      const userId = await userIdOf(newcomer);
      const accepted = await entriesOf(invited.body.id);
      expect(accepted.map((entry) => entry.action)).toEqual(['create', 'accept']);
      expect(accepted[1]).toMatchObject({ actor_type: 'user', actor_id: userId, actor_name: 'Kiran Audit', after: { status: 'accepted' } });
      const aboutPerson = await entriesOf(userId);
      expect(aboutPerson.map((entry) => [entry.record_type, entry.action, entry.after])).toEqual([
        ['user', 'create', { name: 'Kiran Audit', language: 'en' }],
        ['membership', 'create', { role: 'marketer' }],
      ]);
      expect(JSON.stringify(aboutPerson)).not.toContain('A-good-password-1');
    });
  });

  describe('sign-in, failed sign-in and sign-out are security events', () => {
    it('recorded for the person in each of their companies; never the password or the code', async () => {
      const agencyId = await userIdOf(AGENCY);
      const before = (await entriesOf(agencyId)).length;
      await startSignIn(request.agent(app.getHttpServer()), AGENCY, 'Wrong-Password-1').expect(401);

      const agent = request.agent(app.getHttpServer());
      await startSignIn(agent, AGENCY).expect(200);
      await sendCode(agent).expect(200);
      await enterCode(agent, '000000').expect((response) => expect(response.status).toBeGreaterThanOrEqual(400));
      const code = mailer.codeFor(AGENCY);
      await enterCode(agent, code).expect(200);
      await agent.post('/auth/sign-out').set('Origin', ORIGIN).send({}).expect(200);

      const entries = (await entriesOf(agencyId)).slice(before);
      const seen = entries.map((entry) => [entry.tenant_id, entry.action, entry.after]);
      for (const tenant of [LOTUS_ID, DESERT_BLOOM_ID]) {
        expect(seen.filter(([company]) => company === tenant)).toEqual([
          [tenant, 'sign_in_failed', { step: 'password' }],
          [tenant, 'sign_in_failed', { step: 'code' }],
          [tenant, 'sign_in', null],
          [tenant, 'sign_out', null],
        ]);
      }
      expect(entries.every((entry) => entry.actor_id === agencyId && entry.actor_name === 'Sam Agency' && entry.record_type === 'user')).toBe(true);
      expect(entries.every((entry) => entry.request_id && entry.client_address)).toBe(true);
      const text = JSON.stringify(entries);
      expect(text).not.toContain('Wrong-Password-1');
      expect(text).not.toContain(TEST_PASSWORD);
      expect(text).not.toContain(code);
    });

    it('an unknown email leaves no entry (there is no company to hold it)', async () => {
      const before = await countAll();
      await startSignIn(request.agent(app.getHttpServer()), 'nobody@nowhere.test', 'Whatever-1').expect(401);
      expect(await countAll()).toBe(before);
    });
  });

  describe('agents, secrets and the API for later stories', () => {
    it('an agent action carries the agent name and the person it acted for', async () => {
      const audit = app.get(AuditService);
      const recordId = `campaign-${unique()}`;
      await app.get(Database).inTenant(LOTUS_ID, (client) =>
        audit.record(client, {
          action: 'send',
          record: { type: 'brand', id: recordId, label: 'Diwali offer' },
          after: { recipients: 1200 },
          actor: asAgent('Campaign assistant', { id: priyaId, name: 'Priya Sharma' }),
        }),
      );
      const [entry] = await entriesOf(recordId);
      expect(entry).toMatchObject({ actor_type: 'agent', agent_name: 'Campaign assistant', actor_id: priyaId, actor_name: 'Priya Sharma' });
      const listed = await owner.get('/v1/audit').query({ recordId }).expect(200);
      expect(listed.body.items[0].actor).toEqual({ type: 'agent', id: priyaId, name: 'Priya Sharma', agentName: 'Campaign assistant' });
      expect(() => asAgent('  ', { id: priyaId, name: 'Priya Sharma' })).toThrow();
    });

    it('outside a request the system is the actor', async () => {
      const recordId = `system-${unique()}`;
      await runWithRequestContext({ person: null, requestId: null, clientAddress: null }, () =>
        app.get(Database).inTenant(LOTUS_ID, (client) => app.get(AuditService).record(client, { action: 'update', record: { type: 'company', id: recordId }, after: { a: 1 } })),
      );
      expect((await entriesOf(recordId))[0]).toMatchObject({ actor_type: 'system', actor_id: null, actor_name: null });
    });

    it('passwords, tokens, codes, keys and fields marked sensitive are hidden', async () => {
      expect(hideSecrets({ password: 'x', nested: { apiKey: 'k', name: 'n' }, list: [{ token: 't' }], phone: '+91' }, ['phone'])).toEqual({
        password: '[hidden]',
        nested: { apiKey: '[hidden]', name: 'n' },
        list: [{ token: '[hidden]' }],
        phone: '[hidden]',
      });
      expect(changedFields({ a: 1, b: 2 }, { a: 1, b: 3 })).toEqual({ before: { b: 2 }, after: { b: 3 } });
      // The database refuses an unhidden secret even if the API forgot it.
      await expect(
        asAdmin((admin) =>
          admin.query(
            `INSERT INTO audit.entries (tenant_id, actor_type, action, record_type, after) VALUES ($1, 'system', 'update', 'user', '{"password":"plain"}')`,
            [LOTUS_ID],
          ),
        ),
      ).rejects.toThrow(/entries_no_secrets/);
    });
  });

  describe('reading the log', () => {
    it('filters by who, record, action and dates in the company’s time zone; pages by cursor', async () => {
      const recordId = `filter-${unique()}`;
      // 2026-11-30 19:00 UTC is 1 December 00:30 in India (Asia/Kolkata).
      await asAdmin((admin) =>
        admin.query(
          `INSERT INTO audit.entries (tenant_id, occurred_at, actor_type, actor_id, actor_name, action, record_type, record_id)
           VALUES ($1, '2026-11-30T18:00:00Z', 'user', $2, 'Priya Sharma', 'create', 'brand', $3),
                  ($1, '2026-11-30T19:00:00Z', 'user', $2, 'Priya Sharma', 'update', 'brand', $3)`,
          [LOTUS_ID, priyaId, recordId],
        ),
      );
      const list = (query: Record<string, string>) => owner.get('/v1/audit').query({ recordType: 'brand', recordId, ...query }).expect(200);
      expect((await list({})).body.items.map((item: { action: string }) => item.action)).toEqual(['update', 'create']);
      expect((await list({})).body.timeZone).toBe('Asia/Kolkata');
      expect((await list({ from: '2026-12-01', to: '2026-12-01' })).body.items.map((item: { action: string }) => item.action)).toEqual(['update']);
      expect((await list({ from: '2026-11-30', to: '2026-11-30' })).body.items.map((item: { action: string }) => item.action)).toEqual(['create']);
      expect((await list({ action: 'create' })).body.items).toHaveLength(1);
      expect((await list({ actorId: priyaId })).body.items).toHaveLength(2);
      expect((await list({ actorId: await userIdOf(LOTUS_MARKETER) })).body.items).toHaveLength(0);

      const first = await list({ limit: '1' });
      expect(first.body.items).toHaveLength(1);
      expect(first.body.nextCursor).toEqual(expect.any(String));
      const second = await list({ limit: '1', cursor: first.body.nextCursor });
      expect(second.body.items[0].action).toBe('create');
      expect(second.body.nextCursor).toBeNull();

      const actors = await owner.get('/v1/audit/actors').expect(200);
      expect(actors.body.items).toContainEqual({ id: priyaId, name: 'Priya Sharma' });
    });

    it('checks the filters', async () => {
      const response = await owner
        .get('/v1/audit')
        .query({ from: '2026-13-01', actorId: 'me', action: 'DROP TABLE', limit: '999' })
        .expect(400);
      expect(response.body.error.fields.map((field: { field: string }) => field.field)).toEqual(['limit']);
      const fields = await owner.get('/v1/audit').query({ from: '2026-12-31', to: '2026-12-01', actorId: 'me', action: 'DROP TABLE' }).expect(400);
      expect(fields.body.error.fields.map((field: { field: string; code: string }) => [field.field, field.code])).toEqual([
        ['to', 'date_range_reversed'],
        ['actorId', 'field_invalid'],
        ['action', 'invalid_choice'],
      ]);
      await owner.get('/v1/audit').query({ cursor: 'bm90LWEtbnVtYmVy' }).expect(400);
    });

    it('exports CSV: UTF-8 with BOM, Arabic and Hindi intact, formulas defused; the export is logged', async () => {
      const name = `=HYPERLINK("http://evil.test","زهرة") ${unique()}`;
      const created = await owner.post('/v1/brands').send({ name }).expect(201);
      const response = await owner
        .get('/v1/audit/export.csv')
        .query({ recordType: 'brand', recordId: created.body.id })
        .set('Accept-Language', 'hi')
        .buffer(true)
        .parse((res, done) => {
          const chunks: Buffer[] = [];
          res.on('data', (chunk: Buffer) => chunks.push(chunk));
          res.on('end', () => done(null, Buffer.concat(chunks).toString('utf8')));
        })
        .expect(200);
      expect(response.headers['content-type']).toBe('text/csv; charset=utf-8');
      expect(response.headers['content-disposition']).toMatch(/^attachment; filename="audit-log-\d{4}-\d{2}-\d{2}\.csv"$/);
      const text = response.body as string;
      expect(text.startsWith('﻿"समय (UTC)","समय (Asia/Kolkata)"')).toBe(true);
      const lines = text.slice(1).trim().split('\r\n');
      expect(lines).toHaveLength(2);
      expect(lines[1]).toContain(`"'${name.replace(/"/g, '""')}"`);
      expect(lines[1]).toContain('زهرة');
      expect(csvCell('+1')).toBe(`"'+1"`);
      expect(csvCell('-2')).toBe(`"'-2"`);
      expect(csvCell('@x')).toBe(`"'@x"`);
      expect(csvCell('plain')).toBe('"plain"');

      const exports = await owner.get('/v1/audit').query({ action: 'export', limit: '1' }).expect(200);
      expect(exports.body.items[0]).toMatchObject({ record: { type: 'audit_log' }, after: { format: 'csv', rows: 1, recordType: 'brand' } });
    });
  });

  describe('who may read it, and nobody may change it', () => {
    it('a marketer gets 403 on the log, its people and the export', async () => {
      await marketer.get('/v1/audit').expect(403);
      await marketer.get('/v1/audit/actors').expect(403);
      await marketer.get('/v1/audit/export.csv').expect(403);
      await request(app.getHttpServer()).get('/v1/audit').expect(401);
    });

    it('each company sees only its own entries (Lotus never sees Desert Bloom’s)', async () => {
      await desertOwner.patch('/v1/company').send({ displayName: 'Desert Bloom Audited' }).expect(200);
      await desertOwner.patch('/v1/company').send({ displayName: 'Desert Bloom' }).expect(200);
      const lotus = await owner.get('/v1/audit').query({ recordId: DESERT_BLOOM_ID }).expect(200);
      expect(lotus.body.items).toEqual([]);
      const desert = await desertOwner.get('/v1/audit').query({ limit: '200' }).expect(200);
      expect(desert.body.items.length).toBeGreaterThan(0);
      expect(desert.body.items.some((item: { record: { id: string } }) => item.record.id === LOTUS_ID)).toBe(false);
      expect(desert.body.items.some((item: { actor: { name: string } }) => item.actor.name === 'Priya Sharma')).toBe(false);
      // The API's role can't write into another company's log either.
      await expect(
        app.get(Database).inTenant(LOTUS_ID, (client) =>
          client.query(`INSERT INTO audit.entries (tenant_id, actor_type, action, record_type) VALUES ($1, 'system', 'update', 'company')`, [DESERT_BLOOM_ID]),
        ),
      ).rejects.toThrow(/row-level security/);
    });

    it('is append-only: the API role may not change or delete; the trigger refuses even the admin', async () => {
      const database = app.get(Database);
      await expect(database.inTenant(LOTUS_ID, (client) => client.query(`UPDATE audit.entries SET action = 'delete'`))).rejects.toThrow(/permission denied/);
      await expect(database.inTenant(LOTUS_ID, (client) => client.query('DELETE FROM audit.entries'))).rejects.toThrow(/permission denied/);
      const before = await countAll();
      await expect(asAdmin((admin) => admin.query(`UPDATE audit.entries SET action = 'delete'`))).rejects.toThrow(/append-only/);
      await expect(asAdmin((admin) => admin.query('DELETE FROM audit.entries'))).rejects.toThrow(/append-only/);
      await expect(asAdmin((admin) => admin.query('TRUNCATE audit.entries'))).rejects.toThrow(/append-only/);
      expect(await countAll()).toBe(before);
    });
  });
});
