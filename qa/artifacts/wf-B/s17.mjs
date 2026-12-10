import { chromium, login, shot, log, api } from './lib.mjs';
const b = await chromium.launch({ headless: true });
const ctx = await login(b, 'manager@lotusretail.test');
const p = await ctx.newPage();
const body = async () => (await p.locator('main').innerText()).replace(/^[\s\S]*?Website tracking\n/, '').slice(0, 1000);
const reqs = (await api(ctx, 'GET', '/v1/privacy/requests')).body.items;
const r8 = reqs.find((r) => r.number === 8);
await p.goto(`http://localhost:3200/settings/privacy-requests/${r8.id}`, { waitUntil: 'networkidle' });
await p.getByRole('button', { name: 'Erase personal data' }).click(); const d = p.locator('dialog[open], [role=dialog]').last();
await d.locator('input').fill('ERASE'); await d.getByRole('button', { name: 'Erase personal data' }).click(); await p.waitForTimeout(2000);
await shot(p, '17-r8-erased'); console.log('R8 AFTER', await body());
const c = await api(ctx, 'GET', `/v1/contacts/${r8.contact.id}`); console.log('erased contact', c.status, JSON.stringify(c.body).slice(0, 300));
// manual request + reject
await p.goto('http://localhost:3200/settings/privacy-requests', { waitUntil: 'networkidle' });
await p.getByRole('button', { name: 'Record a request' }).click(); await p.waitForTimeout(800);
const d2 = p.locator('dialog[open], [role=dialog]').last();
console.log('RECORD DLG', (await d2.innerText()).slice(0, 800));
await shot(p, '17-record-request', false);
await b.close(); console.log(log.join('\n'));
