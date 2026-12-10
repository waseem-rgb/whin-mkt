import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire('/Users/waseem/Projects/whinora-marketing/whin-mkt/apps/api/package.json');
export const { chromium } = require('playwright-core');
export const DIR = '/Users/waseem/Projects/whinora-marketing/whin-mkt/qa/artifacts/wf-B';
export const WEB = 'http://localhost:3200';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export { sleep };
async function latestCode(email, after) {
  for (let i = 0; i < 30; i++) {
    const r = await fetch(`http://localhost:8026/api/v1/search?query=${encodeURIComponent('to:' + email + ' subject:"sign-in code"')}&limit=5`).then((r) => r.json());
    const m = (r.messages || []).find((m) => new Date(m.Created).getTime() > after - 2000);
    if (m) { const c = m.Subject.match(/(\d{6})/); if (c) return c[1]; }
    await sleep(700);
  }
  throw new Error('no code for ' + email);
}
export async function login(browser, email, { width = 1440 } = {}) {
  const st = `${DIR}/state/${email}.json`;
  const opts = { viewport: { width, height: width === 390 ? 844 : 900 } };
  if (fs.existsSync(st)) {
    const ctx = await browser.newContext({ ...opts, storageState: st });
    const p = await ctx.newPage();
    await p.goto(WEB + '/', { waitUntil: 'networkidle' });
    if (!p.url().includes('sign-in')) { await p.close(); return wire(ctx); }
    await ctx.close();
  }
  const ctx = await browser.newContext(opts);
  const p = await ctx.newPage();
  await p.goto(WEB + '/sign-in', { waitUntil: 'networkidle' });
  await p.fill('input[type=email]', email);
  await p.fill('input[type=password]', 'Whin-Mkt-Local-2026');
  const t0 = Date.now();
  await p.locator('form button[type=submit]').first().click();
  await p.waitForURL(/code/, { timeout: 15000 });
  const code = await latestCode(email, t0);
  await p.fill('input[autocomplete=one-time-code]', code);
  const btn = p.locator('form button[type=submit]').first();
  if (await btn.isVisible().catch(() => false)) await btn.click().catch(() => {});
  await p.waitForURL((u) => !u.pathname.includes('sign-in'), { timeout: 15000 });
  await ctx.storageState({ path: st });
  await p.close();
  return wire(ctx);
}
export const log = [];
function wire(ctx) {
  ctx.on('page', (page) => {
    page.on('console', (m) => { if (m.type() === 'error') log.push(`[console] ${page.url()} ${m.text().slice(0, 200)}`); });
    page.on('pageerror', (e) => log.push(`[pageerror] ${page.url()} ${e.message.slice(0, 200)}`));
    page.on('response', (r) => { if (r.status() >= 400 && !r.url().includes('_next')) log.push(`[${r.status()}] ${r.request().method()} ${r.url()}`); });
  });
  return ctx;
}
export async function shot(page, name, full = true) { await page.waitForTimeout(600); await page.screenshot({ path: `${DIR}/${name}.png`, fullPage: full }); }
export async function text(page) { return (await page.locator('main').innerText().catch(() => page.locator('body').innerText())).replace(/\n{2,}/g, '\n').slice(0, 3000); }
// API via page context (cookies)
export async function api(ctx, method, path, body, company) {
  if (!ctx._co) { const s = await ctx.request.get(WEB + '/api/v1/session'); ctx._co = (await s.json()).company?.id; }
  const r = await ctx.request.fetch(WEB + '/api' + path, { method, data: body, headers: { 'content-type': 'application/json', 'x-company-id': company || ctx._co, origin: WEB } });
  let j; try { j = await r.json(); } catch { j = await r.text(); }
  return { status: r.status(), body: j };
}
