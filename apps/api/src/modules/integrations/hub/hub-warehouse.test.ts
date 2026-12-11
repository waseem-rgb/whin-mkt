// M22-07: warehouses (Snowflake, BigQuery, Databricks) on their local mocks: export, reverse ETL models, audiences.
import type { INestApplication } from '@nestjs/common';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LOTUS_ID, LOTUS_MARKETER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../../test/test-app.js';
import { runOpenSync } from '../../../../test/hub-helpers.js';
import { checkQuery, runMockQuery, statementOf } from './hub-warehouse.service.js';

describe('M22-07 warehouses', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let viewer: request.Agent;
  let marketer: request.Agent;
  let first: { id: string; email: string };

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    first = (await asAdmin((db) => db.query(`SELECT id, email FROM contacts.contacts WHERE tenant_id = $1 AND status = 'active' AND email IS NOT NULL AND erased_at IS NULL ORDER BY seq LIMIT 1`, [LOTUS_ID]))).rows[0];
    await asAdmin((db) => db.query(`INSERT INTO contacts.custom_fields (tenant_id, key, label_en, type) VALUES ($1, 'lifetime_value', 'Lifetime value', 'number'), ($1, 'churn_risk', 'Churn risk', 'number') ON CONFLICT DO NOTHING`, [LOTUS_ID]));
  }, 60_000);

  afterAll(async () => {
    await asAdmin((db) => db.query(`DELETE FROM platform.jobs WHERE type LIKE 'hub.%'`));
    await app?.close();
  });

  it('a statement must be one read-only SELECT; models are a table plus a filter with the value bound', () => {
    expect(checkQuery('select email from t')).toBe('select email from t');
    expect(checkQuery('WITH x AS (SELECT 1) SELECT * FROM x;')).toBe('WITH x AS (SELECT 1) SELECT * FROM x');
    for (const bad of ['delete from t', 'select 1; drop table t', 'select * from t -- x', 'select * from t /* x */', 'update t set a = 1', "select * from t where a = 'x'; delete from users; ", 'create table x as select 1', 'select * into backup from t', 'SELECT a INTO new_table FROM t', '']) expect(checkQuery(bad)).toBeNull();
    // A word inside a quoted value is not a write.
    expect(checkQuery("select email from t where note = 'please update me'")).not.toBeNull();
    const tables = new Map([['traits', [{ email: 'a@x.test', v: 3 }, { email: 'b@x.test', v: 9 }]]]);
    expect(runMockQuery({ table: 'traits', filter: { column: 'v', operator: '>', value: 5 } }, tables)).toEqual([{ email: 'b@x.test', v: 9 }]);
    expect(runMockQuery({ table: 'analytics.traits', filter: null }, tables)).toHaveLength(2);
    // A value is compared as a value, never read as SQL.
    expect(runMockQuery({ table: 'traits', filter: { column: 'email', operator: '=', value: "a@x.test' OR '1'='1" } }, tables)).toEqual([]);
    expect(() => runMockQuery({ table: 'missing', filter: null }, tables)).toThrow();
    // The statement for a live warehouse: names quoted, the value only as a bound parameter.
    expect(statementOf({ table: 'analytics.traits', filter: { column: 'v', operator: '>=', value: 5 } })).toBe('SELECT * FROM "analytics"."traits" WHERE "v" >= ?');
    expect(checkQuery(statementOf({ table: 'traits', filter: null }))).not.toBeNull();
  });

  it('Snowflake (keys): export people (erased as markers only) and events', async () => {
    const connected = (await owner.post('/v1/connectors/snowflake/keys').send({ mode: 'mock', values: { account: 'lotus-xy12345', user: 'WHIN_MKT', privateKey: 'mock-private-key-0001' } }).expect(200)).body;
    expect(connected).toMatchObject({ status: 'connected', credentialLast4: '0001' });
    // The first export sends the oldest-changed 1,000 people; earlier test files can leave Lotus with more,
    // so the people checked here are picked from that first batch.
    const firstBatch = (await asAdmin((db) => db.query(`SELECT id, email, erased_at, status FROM contacts.contacts WHERE tenant_id = $1 ORDER BY updated_at, id LIMIT 1000`, [LOTUS_ID]))).rows;
    const exportedPerson = firstBatch.find((row) => !row.erased_at && row.status === 'active' && row.email) ?? first;
    const erased = firstBatch.find((row) => row.erased_at);
    const run = await runOpenSync(app, LOTUS_ID, 'snowflake');
    expect(run.error).toBeNull();
    expect(run.counts!.export!.sent).toBeGreaterThan(0);
    const exported = (await asAdmin((db) => db.query(`SELECT object, data FROM integrations.hub_mock_objects WHERE tenant_id = $1 AND provider = 'snowflake' AND object LIKE 'export.%'`, [LOTUS_ID]))).rows;
    expect(exported.some((row) => row.object === 'export.contacts' && row.data.email === exportedPerson.email)).toBe(true);
    expect(exported.some((row) => row.object === 'export.events')).toBe(true);
    if (erased) expect(exported.find((row) => row.data.id === erased.id)?.data).toEqual({ id: erased.id, erased: true, updated_at: expect.any(String) });
  });

  it('a reverse ETL model sets computed traits on known people only; audited', async () => {
    const overview = (await viewer.get('/v1/connectors/snowflake/warehouse').expect(200)).body;
    expect(overview.tables).toEqual([{ name: 'customer_traits', columns: expect.arrayContaining(['email', 'lifetime_value', 'churn_risk']), rows: 6 }]);
    const body = { name: 'Customer traits', table: 'customer_traits', filter: null, matchOn: 'email', keyColumn: 'email', fieldMap: { lifetime_value: 'custom:lifetime_value', churn_risk: 'custom:churn_risk' }, everyMinutes: 1440 };
    await viewer.post('/v1/connectors/snowflake/warehouse/models').send(body).expect(403);
    const bad = (await owner.post('/v1/connectors/snowflake/warehouse/models').send({ ...body, table: 'customer_traits; delete from x', filter: { column: 'churn_risk', operator: 'like', value: 'x' }, fieldMap: { lifetime_value: 'custom:nope' } }).expect(400)).body;
    expect(bad.error.fields.map((field: { field: string }) => field.field).sort()).toEqual(['fieldMap.lifetime_value', 'filter.operator', 'table']);
    // Free query text is not taken: without a table the model is refused.
    const free = (await owner.post('/v1/connectors/snowflake/warehouse/models').send({ ...body, table: undefined, query: 'select * from customer_traits' }).expect(400)).body;
    expect(free.error.fields).toEqual([{ field: 'table', code: 'field_required', message: expect.any(String) }]);
    await owner.post('/v1/connectors/snowflake/warehouse/models').send({ ...body, filter: { column: 'churn_risk', operator: '>', value: 'high' } }).expect(400);
    const model = (await owner.post('/v1/connectors/snowflake/warehouse/models').send(body).expect(201)).body;
    expect(model).toMatchObject({ name: 'Customer traits', table: 'customer_traits', filter: null, query: 'SELECT * FROM "customer_traits"', matchOn: 'email', everyMinutes: 1440, lastRunAt: null });
    expect((await owner.post('/v1/connectors/snowflake/warehouse/models').send(body).expect(400)).body.error.fields[0].code).toBe('hub_warehouse_name_taken');
    const run = (await owner.post(`/v1/connectors/snowflake/warehouse/models/${model.id}/run`).expect(200)).body;
    // The first two rows are this company's people; four are not and are never made.
    expect(run.counts).toEqual({ received: 6, updated: 2, unchanged: 0, unmatched: 4 });
    const custom = (await asAdmin((db) => db.query(`SELECT custom FROM contacts.contacts WHERE id = $1`, [first.id]))).rows[0].custom;
    expect(custom).toMatchObject({ lifetime_value: expect.any(Number), churn_risk: 0.82 });
    expect((await owner.post(`/v1/connectors/snowflake/warehouse/models/${model.id}/run`).expect(200)).body.counts).toMatchObject({ updated: 0, unchanged: 2 });
    const audit = (await asAdmin((db) => db.query(`SELECT action FROM audit.entries WHERE tenant_id = $1 AND record_type = 'warehouse_model' ORDER BY occurred_at`, [LOTUS_ID]))).rows.map((row) => row.action);
    expect(audit).toEqual(['create', 'sync', 'sync']);
  });

  it('a warehouse audience keeps a static list in step (added, removed); needs segments:edit too', async () => {
    const body = { name: 'Likely to churn', table: 'customer_traits', filter: { column: 'churn_risk', operator: '>', value: 0.5 }, matchOn: 'email', keyColumn: 'email', everyMinutes: null };
    const audience = (await owner.post('/v1/connectors/snowflake/warehouse/audiences').send(body).expect(201)).body;
    const run = (await owner.post(`/v1/connectors/snowflake/warehouse/audiences/${audience.id}/run`).expect(200)).body;
    // churn > 0.5: rows 1 (known), 3 and 5 (not known).
    expect(run.counts).toEqual({ received: 3, matched: 1, unmatched: 2, added: 1, removed: 0 });
    const listed = (await owner.get('/v1/connectors/snowflake/warehouse').expect(200)).body.audiences[0];
    expect(listed).toMatchObject({ name: 'Likely to churn', listName: 'Likely to churn', listId: expect.any(String) });
    const members = (await asAdmin((db) => db.query(`SELECT contact_id FROM segments.list_members WHERE list_id = $1`, [listed.listId]))).rows.map((row) => row.contact_id);
    expect(members).toEqual([first.id]);
    // The warehouse changes its mind: the person leaves the list on the next run.
    await asAdmin((db) => db.query(`UPDATE integrations.hub_mock_objects SET data = data || '{"churn_risk": 0.1}' WHERE tenant_id = $1 AND provider = 'snowflake' AND external_id = 'row_1'`, [LOTUS_ID]));
    expect((await owner.post(`/v1/connectors/snowflake/warehouse/audiences/${audience.id}/run`).expect(200)).body.counts).toMatchObject({ matched: 0, removed: 1 });
    expect((await asAdmin((db) => db.query(`SELECT member_count FROM segments.segments WHERE id = $1`, [listed.listId]))).rows[0].member_count).toBe(0);
    // A marketer may manage integrations? Not without integrations:manage.
    await marketer.post(`/v1/connectors/snowflake/warehouse/audiences/${audience.id}/run`).expect(403);
  });

  it('BigQuery and Databricks connect with their own keys', async () => {
    await owner.post('/v1/connectors/bigquery/keys').send({ mode: 'mock', values: { projectId: 'lotus-analytics', serviceAccountJson: 'not json' } }).expect(400);
    expect((await owner.post('/v1/connectors/bigquery/keys').send({ mode: 'mock', values: { projectId: 'lotus-analytics', serviceAccountJson: '{"type":"service_account","private_key":"mock"}' } }).expect(200)).body.status).toBe('connected');
    expect((await owner.post('/v1/connectors/databricks/keys').send({ mode: 'mock', values: { host: 'https://lotus.cloud.databricks.com', token: 'dapi-mock-token-01' } }).expect(200)).body.status).toBe('connected');
    expect((await owner.get('/v1/connectors/databricks/warehouse').expect(200)).body.tables[0].name).toBe('customer_traits');
  });
});
