import { chromium, login, shot, text, controls, logs, api } from './lib.mjs';
const b = await chromium.launch({ headless: true });
const { page: a } = await login(b, 'marketer@lotusretail.test');
await a.goto('http://localhost:3200/campaigns/broadcasts', { waitUntil: 'networkidle' });
const links = (await controls(a)).split('\n').filter(l => /WF-A/.test(l)); console.log('list:', links);
const href = links[0]?.match(/-> (\S+)/)?.[1];
await a.goto('http://localhost:3200' + href, { waitUntil: 'networkidle' });
await shot(a, '83-wa-draft-page');
console.log((await text(a)).slice(0, 1800).replace(/\n/g,' | '));
console.log((await controls(a)).split('\n').filter(l=>/button|input\[(text|time)/.test(l)).join(', '));
const date = a.getByRole('textbox', { name: /^Date/ });
if (await date.count()) { await date.fill('2026-12-12'); await a.locator('main input[type=time]').fill('23:30').catch(()=>{}); }
const sch = a.getByRole('button', { name: /^Schedule/ });
if (await sch.count()) { await sch.click(); await a.waitForTimeout(600); const d = a.locator('[role=dialog]'); if (await d.count()) { console.log('dialog:', (await d.innerText()).replace(/\n/g,' | ')); await d.getByRole('button').last().click(); } await a.waitForTimeout(2000); }
await shot(a, '84-wa-after-schedule');
console.log('after schedule:', (await text(a)).slice(0, 1500).replace(/\n/g,' | '));
const cancel = a.getByRole('button', { name: /Cancel/ }).first();
if (await cancel.count()) { await cancel.click(); await a.waitForTimeout(500); const d = a.locator('[role=dialog]'); if (await d.count()) await d.getByRole('button', { name: /Yes/ }).click(); await a.waitForTimeout(1500); console.log('after cancel:', (await text(a)).slice(0, 200).replace(/\n/g,' | ')); }
console.log(JSON.stringify(logs));
await b.close();
