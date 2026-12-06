import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

const { createApp } = await import('./server.mjs');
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
});

test('tracker API returns modules and stories', async () => {
  const j = await (await fetch(base + '/api/tracker')).json();
  assert.ok(j.modules.length >= 18);
  assert.ok(j.stories.length >= 90);
});

test('pages are served', async () => {
  for (const p of ['/', '/tracker/', '/guide/', '/docs.html', '/prototype/', '/css/whin-tokens.css']) {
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

test('encoded path tricks cannot read files outside docs, tracker and design', async () => {
  for (const p of ['/raw/docs%2F..%2F.env', '/raw/docs%2F..%2Fapps%2Fapi%2Fsrc%2Fconfig.ts', '/raw/docs/..%2F.env', '/raw/docs%5C..%5C.env', '/raw/%2e%2e/.env', '/raw/docs/%E0%A4%A']) {
    const r = await fetch(base + p);
    assert.ok([400, 403, 404].includes(r.status), `${p} -> ${r.status}`);
    const body = await r.text();
    assert.ok(!body.includes('DATABASE_URL') && !body.includes('loadConfig'), `${p} leaked a file`);
  }
  assert.equal((await fetch(base + '/raw/README.md')).status, 200);
  assert.equal((await fetch(base + '/raw/tracker/stories.json')).status, 200);
});
