// WHIN-MKT local server. Node 22+, no dependencies. Replaced by the accepted stack in story M00-02.
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { readFileSync, existsSync } from 'node:fs';
import { join, normalize, extname, sep } from 'node:path';
import { ROOT } from '../scripts/lib.mjs';
import { openDb } from './db.mjs';

const PUBLIC = join(ROOT, 'apps', 'web', 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.pdf': 'application/pdf', '.md': 'text/markdown; charset=utf-8', '.ico': 'image/x-icon' };
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));

function loadEnv() {
  const f = join(ROOT, '.env');
  if (!existsSync(f)) return;
  for (const line of readFileSync(f, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2];
  }
}

const json = (res, code, body) => { res.writeHead(code, { 'content-type': TYPES['.json'], 'cache-control': 'no-store' }); res.end(JSON.stringify(body)); };

/** Serve a file only if it stays inside `base` (no ../ escapes). */
async function sendFile(res, base, rel) {
  const file = normalize(join(base, rel));
  if (file !== base && !file.startsWith(base + sep)) return json(res, 403, { error: 'forbidden' });
  try {
    let f = file; const st = await stat(f);
    if (st.isDirectory()) f = join(f, 'index.html');
    const body = await readFile(f);
    res.writeHead(200, { 'content-type': TYPES[extname(f)] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(body);
  } catch { json(res, 404, { error: 'not found', path: rel }); }
}

export function createApp() {
  const db = openDb();
  return createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const p = decodeURIComponent(url.pathname);
    try {
      if (p === '/api/health') return json(res, 200, { status: 'ok', app: 'whin-mkt', version: pkg.version, db: db.check(), time: new Date().toISOString() });
      if (p === '/api/tracker') return json(res, 200, JSON.parse(await readFile(join(ROOT, 'tracker', 'stories.json'), 'utf8')));
      if (p.startsWith('/raw/')) { // read-only access to docs, tracker and design for the in-browser viewers
        const rel = p.slice(5);
        if (!/^(docs|tracker|design)\//.test(rel) && !['README.md', 'CLAUDE.md'].includes(rel)) return json(res, 403, { error: 'forbidden' });
        return sendFile(res, ROOT, rel);
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') return json(res, 405, { error: 'method not allowed' });
      return sendFile(res, PUBLIC, p === '/' ? 'index.html' : p.slice(1));
    } catch (e) { console.error(e); json(res, 500, { error: 'server error' }); }
  });
}

if (process.argv[1] && process.argv[1].endsWith('server.mjs')) {
  loadEnv();
  const port = Number(process.env.PORT || 5180);
  createApp().listen(port, () => {
    console.log(`WHIN-MKT running on http://localhost:${port}`);
    console.log(`  Build tracker   http://localhost:${port}/tracker/`);
    console.log(`  Docs            http://localhost:${port}/docs.html?f=docs/REQUIREMENTS.md`);
    console.log(`  Prototype       http://localhost:${port}/prototype/`);
  });
}
