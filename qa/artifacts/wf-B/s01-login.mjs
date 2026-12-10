import { chromium, login, shot, text, api, log } from './lib.mjs';
const b = await chromium.launch({ headless: true });
for (const e of ['owner@lotusretail.test','manager@lotusretail.test','marketer@lotusretail.test','viewer@lotusretail.test','agency@example.test']) {
  try { const ctx = await login(b, e); const r = await api(ctx, 'GET', '/v1/session'); console.log(e, r.status, JSON.stringify(r.body).slice(0, 300)); await ctx.close(); } catch (err) { console.log(e, 'ERR', err.message); }
}
const ctx = await login(b, 'manager@lotusretail.test');
const p = await ctx.newPage(); await p.goto('http://localhost:3200/', { waitUntil: 'networkidle' });
await shot(p, '00-home-manager', false);
console.log(await p.locator('nav').first().innerText());
await b.close(); console.log(log.join('\n'));
