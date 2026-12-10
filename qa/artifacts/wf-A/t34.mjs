import { chromium, login, shot, text, controls, logs, api } from './lib.mjs';
const b = await chromium.launch({ headless: true });
const { page: a } = await login(b, 'marketer@lotusretail.test');
await a.goto('http://localhost:3200/content/templates', { waitUntil: 'networkidle' });
await a.getByRole('button', { name: 'New template' }).click(); await a.waitForTimeout(800);
const d = a.locator('[role=dialog]');
console.log('url', a.url(), 'dialog?', await d.count());
if (await d.count()) { console.log(await d.innerText()); console.log(await d.locator('input,select,textarea,button').evaluateAll(e=>e.map(x=>x.tagName+':'+(x.labels?.[0]?.innerText||x.innerText||x.name).slice(0,40)))); }
else { console.log(await text(a)); console.log(await controls(a)); }
await shot(a, '71-content-new-dialog', false);
await b.close(); console.log(JSON.stringify(logs));
