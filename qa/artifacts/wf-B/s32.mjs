import { chromium, login, shot, log, api } from './lib.mjs';
const b = await chromium.launch({ headless: true });
const ctx = await login(b, 'manager@lotusretail.test');
const f = (await api(ctx, 'GET', '/v1/forms/c0f80000-0000-4000-8000-200000000001')).body;
console.log(JSON.stringify(f).match(/"[a-zA-Z]*(key|Key|url|Url|link|Link|embed)[a-zA-Z]*":"[^"]*"/g));
const p = await ctx.newPage(); await p.goto('http://localhost:3200/forms/c0f80000-0000-4000-8000-200000000001', { waitUntil: 'networkidle' });
const t = await p.locator('main').innerText(); console.log(t.slice(0, 1500));
await shot(p, '32-form-admin');
await b.close(); console.log(log.join('\n'));
