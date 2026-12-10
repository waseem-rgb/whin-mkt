import { chromium, login, shot, text, controls, logs, api } from './lib.mjs';
import fs from 'node:fs';
const { u1, u2, u3 } = JSON.parse(fs.readFileSync('camps.json'));
const b = await chromium.launch({ headless: true });
const { page: a } = await login(b, 'marketer@lotusretail.test');
// content list row actions
await a.goto('http://localhost:3200/content/templates?q=WF-A', { waitUntil: 'networkidle' });
await a.getByLabel('Search templates').fill('WF-A'); await a.waitForTimeout(1200);
console.log('content list:', (await text(a)).split('Fr')[0].slice(-100), '\n', (await controls(a)).split('\n').filter(l=>/WF-A|Actions|Archive|menu/i.test(l)).join('\n'));
const more = a.getByRole('button', { name: /Actions|More/ }).first();
if (await more.count()) { await more.click(); await a.waitForTimeout(300); console.log('row menu:', await a.locator('[role=menu]').innerText().catch(()=>'none')); await a.keyboard.press('Escape'); }
await shot(a, '78-content-list-wfa');
// Draft with AI
await a.getByRole('button', { name: 'Draft with AI' }).click(); await a.waitForTimeout(600);
console.log('AI dialog/page:', a.url(), (await a.locator('[role=dialog]').innerText().catch(()=>'none')).replace(/\n/g,' | ').slice(0, 600));
await a.keyboard.press('Escape');
// campaign re-approval
await a.goto(u1 + '/edit', { waitUntil: 'networkidle' });
console.log('edit approved campaign:', (await text(a)).slice(0, 300).replace(/\n/g,' | '));
await a.getByRole('button', { name: 'Next' }).click(); await a.getByRole('button', { name: 'Next' }).click(); await a.getByRole('button', { name: 'Next' }).click(); await a.waitForTimeout(500);
await a.getByLabel(/Budget/).first().fill('12000'); await a.waitForTimeout(300);
console.log('save buttons:', (await controls(a)).split('\n').filter(l=>/^button/.test(l)).join(', '));
await a.getByRole('button', { name: /Save changes|Save/ }).last().click(); await a.waitForTimeout(2500); await a.waitForLoadState('networkidle');
console.log('after budget change:', a.url(), (await text(a)).slice(0, 250).replace(/\n/g,' | '));
await shot(a, '79-campaign-reapproval');
// campaign list actions
await a.goto('http://localhost:3200/campaigns', { waitUntil: 'networkidle' }); await shot(a, '80-campaign-list');
console.log('campaign list buttons:', (await controls(a)).split('\n').filter(l=>/^button|select/.test(l)).join(', ').slice(0, 800));
await a.goto('http://localhost:3200/campaigns/calendar', { waitUntil: 'networkidle' }); await shot(a, '81-campaign-calendar');
console.log('calendar:', (await text(a)).slice(0, 600).replace(/\n/g,' | '));
// running sample campaign controls (Diwali offer)
const list = await api(a, 'GET', '/campaigns?limit=100'); const dw = list.body.items?.find(c => c.name === 'Diwali offer');
if (dw) { await a.goto('http://localhost:3200/campaigns/' + dw.id, { waitUntil: 'networkidle' }); console.log('Diwali (running?) buttons as Arjun:', (await text(a)).slice(0,120).replace(/\n/g,' | '), (await controls(a)).split('\n').filter(l=>/^button|Edit/.test(l)).slice(0,6).join(', ')); }
await b.close(); console.log(JSON.stringify(logs));
