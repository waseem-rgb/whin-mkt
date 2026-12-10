import { chromium, login, shot, log, api } from './lib.mjs';
const b = await chromium.launch({ headless: true });
const ctx = await login(b, 'manager@lotusretail.test');
const LID = '9cf1a3d3-1067-4598-a646-0a7d66f64fb3';
const p = await ctx.newPage();
p.on('request', (r) => { if (r.url().includes('/move')) console.log('BODY', r.postData()); });
p.on('response', async (r) => { if (r.url().includes('/move')) console.log('RESP', r.status(), (await r.text()).slice(0, 300)); });
await p.goto('http://localhost:3200/leads/' + LID, { waitUntil: 'networkidle' });
await p.getByRole('button', { name: 'Mark won' }).click(); await p.waitForTimeout(700);
const d = p.locator('dialog[open], [role=dialog]').last();
console.log('currency options', await d.locator('select').evaluateAll((s) => s.map((x) => [x.value, [...x.options].map((o) => o.value).join(',')])));
await d.getByLabel('Amount').fill('25000.50');
await d.getByRole('button', { name: 'Mark won' }).click(); await p.waitForTimeout(1500);
await shot(p, '38-won', false);
console.log((await p.locator('main').innerText()).slice(0, 120).replace(/\n/g, ' | '), (await p.locator('[role=status],[role=alert]').allInnerTexts()).join('/'));
// empty amount
await b.close(); console.log(log.join('\n'));
