import { chromium, login, shot, text, controls, logs, api } from './lib.mjs';
const b = await chromium.launch({ headless: true });
const NID='c45cb6c3-9663-45e9-a8b2-7eb9a2945c92', P='http://localhost:3200/plan/'+NID;
const o = await login(b, 'owner@lotusretail.test');
const pl = await api(o.page, 'GET', '/plans/'+NID); console.log(Object.keys(pl.body));
await o.page.goto(P, { waitUntil: 'networkidle' });
const href = await o.page.getByRole('link', { name: 'Open the request' }).getAttribute('href');
await o.page.goto('http://localhost:3200'+href, { waitUntil: 'networkidle' });
await o.page.getByRole('button', { name: 'Approve' }).click(); await o.page.waitForTimeout(600);
const d = o.page.locator('[role=dialog]'); if (await d.count()) { console.log('approve dialog', await d.innerText()); await d.getByRole('button', { name: /approve/i }).last().click(); }
await o.page.waitForTimeout(1500);
console.log('after approve', (await text(o.page)).slice(0, 300));
const k = await login(b, 'manager@lotusretail.test');
await k.page.goto(P, { waitUntil: 'networkidle' });
await shot(k.page, '27-plan-approved');
console.log('== approved plan', (await text(k.page)).slice(0, 700)); console.log(await controls(k.page));
await b.close(); console.log(JSON.stringify(logs));
