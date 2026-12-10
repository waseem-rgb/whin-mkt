import { chromium, login, shot, text, controls, logs, api } from './lib.mjs';
import fs from 'node:fs';
const { u1 } = JSON.parse(fs.readFileSync('camps.json'));
const S = fs.readFileSync('send.txt','utf8');
const b = await chromium.launch({ headless: true });
// mobile
const { page: m, ctx } = await login(b, 'manager@lotusretail.test');
await m.setViewportSize({ width: 390, height: 844 });
for (const [n, u] of [['90-m-plan', 'http://localhost:3200/plan/c45cb6c3-9663-45e9-a8b2-7eb9a2945c92'], ['91-m-inbox', 'http://localhost:3200/inbox'], ['92-m-campaign', u1], ['93-m-send', S], ['94-m-plan-new', 'http://localhost:3200/plan/new']]) {
  await m.goto(u, { waitUntil: 'networkidle' });
  const ov = await m.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  const wide = await m.evaluate(() => [...document.querySelectorAll('main *')].filter(e => e.getBoundingClientRect().right > window.innerWidth + 2 && getComputedStyle(e).position !== 'fixed').slice(0, 3).map(e => e.tagName + '.' + (e.className?.toString?.() || '').slice(0, 30)));
  console.log(n, 'overflow', ov, wide); await shot(m, n);
}
// Sam: switch to Lotus
const { page: s } = await login(b, 'agency@example.test');
const sw = await api(s, 'PUT', '/session/company', { companyId: (await api(s, 'GET', '/session')).body?.companies?.find?.(c => /Lotus/.test(c.name))?.id });
console.log('switch', sw.status);
for (const p of ['/plan', '/campaigns', '/content/templates', '/campaigns/sends', '/inbox']) {
  await s.goto('http://localhost:3200' + p, { waitUntil: 'networkidle' });
  console.log('Sam', p, ':', (await text(s)).slice(0, 220).replace(/\n/g, ' | '));
}
await shot(s, '95-sam-inbox');
// cleanup: cancel scheduled send, restore marketer limit
const { page: a } = await login(b, 'marketer@lotusretail.test');
await a.goto(S, { waitUntil: 'networkidle' });
const c = a.getByRole('button', { name: /^Cancel the schedule/ });
if (await c.count()) { await c.click(); await a.locator('[role=dialog]').getByRole('button', { name: 'Yes, cancel' }).click(); await a.waitForTimeout(1500); }
console.log('send now:', (await text(a)).split('\n').slice(3, 5).join(' '));
const { page: o } = await login(b, 'owner@lotusretail.test');
await o.goto('http://localhost:3200/settings/roles', { waitUntil: 'networkidle' });
await o.getByRole('button', { name: 'Actions for Marketer' }).click(); await o.getByText('Edit limits').click(); await o.waitForTimeout(400);
const d = o.locator('[role=dialog]'); await d.locator('input[type=text]').first().fill('5000'); await d.getByRole('button', { name: 'Save' }).click(); await o.waitForTimeout(1200);
await o.reload({ waitUntil: 'networkidle' }); const t = await text(o); console.log('limits now:', t.slice(t.indexOf('Marketing manager\t'), t.indexOf('Marketing manager\t') + 120).replace(/\n/g,' | '));
console.log('campaign rules:', await o.getByLabel('Every campaign needs approval').isChecked(), await o.getByLabel('Approval when the audience is over').inputValue(), await o.getByLabel(/budget is over/).inputValue());
console.log(JSON.stringify(logs));
await b.close();
