import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.DB_FILE = ':memory:';
const { createApp } = await import('../server/server.mjs');
let server, base;

before(async () => {
  server = createApp();
  await new Promise((r) => server.listen(0, r));
  base = `http://localhost:${server.address().port}`;
});
after(() => server.close());

test('health check reports ok', async () => {
  const r = await fetch(base + '/api/health');
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.status, 'ok');
  assert.equal(j.db, 'ok');
});

test('tracker API returns modules and stories', async () => {
  const j = await (await fetch(base + '/api/tracker')).json();
  assert.ok(j.modules.length >= 18);
  assert.ok(j.stories.length >= 90);
});

test('pages are served', async () => {
  for (const p of ['/', '/tracker/', '/docs.html', '/prototype/', '/css/whin-tokens.css']) {
    const r = await fetch(base + p);
    assert.equal(r.status, 200, p);
  }
});

test('docs are readable but other files are not', async () => {
  assert.equal((await fetch(base + '/raw/docs/REQUIREMENTS.md')).status, 200);
  assert.equal((await fetch(base + '/raw/package.json')).status, 403);
  assert.equal((await fetch(base + '/raw/.env')).status, 403);
});

test('path traversal is refused', async () => {
  const r = await fetch(base + '/..%2F..%2Fpackage.json');
  assert.notEqual(r.status, 200);
});
