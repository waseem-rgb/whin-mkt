import { chromium, login, shot, log, api } from './lib.mjs';
const b = await chromium.launch({ headless: true });
const ctx = await login(b, 'manager@lotusretail.test');
const asha = '8259dbb7-4567-4b82-8a6f-3e2c40513221';
const pl = await api(ctx, 'POST', `/v1/contacts/${asha}/preference-link/copy`, {});
const cust = await b.newContext({ viewport: { width: 390, height: 844 } }); const cp = await cust.newPage();
cp.on('response', (r) => { if (r.status() >= 400) log.push(`[cust ${r.status()}] ${r.url()}`); });
await cp.goto(pl.body.preferencesUrl, { waitUntil: 'networkidle' });
await shot(cp, '10-pref-centre-390');
console.log('PREF PAGE', (await cp.locator('body').innerText()).slice(0, 1500));
await cp.goto(pl.body.unsubscribeUrl, { waitUntil: 'networkidle' });
await shot(cp, '10-unsub-390');
console.log('UNSUB PAGE', (await cp.locator('body').innerText()).slice(0, 800));
console.log('BTNS', (await cp.locator('button').allInnerTexts()).join(' | '));
const btn = cp.getByRole('button').filter({ hasText: /unsubscribe|confirm|stop/i }).first();
if (await btn.count()) { await btn.click(); await cp.waitForTimeout(1500); await shot(cp, '10-unsub-done-390'); console.log('AFTER', (await cp.locator('body').innerText()).slice(0, 600)); }
const cons = await api(ctx, 'GET', `/v1/contacts/${asha}/consent`);
console.log('consent now', JSON.stringify(cons.body).slice(0, 600));
await b.close(); console.log(log.join('\n'));
